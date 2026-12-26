// Everything about a cast that needs no socket and no disk: the server plugs prepareCast in as the hook `cast`,
// and the GM's local preview calls it on its own screen's positions.
import type { AreaSpec, TargetSpec } from '../ability.ts';
import { isId } from '../ids.ts';
import type { CastInput, CastPlan, CastToken } from '../hooks.ts';
import type { Issue } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import type { AbilityChoice, Id, Vec3 } from '../model.ts';
import type { AimData, CastEvent, CastFigure } from '../protocol.ts';
import { compileFx, isRecord } from './compile.ts';
import { along, aimPoint, inArea, landing, reachFt, resolveArea } from './geometry.ts';
import { castFx } from './ops.ts';

/** Closer than this on the ground, the aim gives the caster no direction to turn to. */
const SAME_SPOT = 0.05;
/** Feet beyond the range that still count as within it: the ring is drawn, not measured. */
const RANGE_SLACK = 0.5;
/**
 * Metres a player's page may differ from the table: a figurine it aimed at was still on its way there. Past that the table
 * believes its own places, not the request.
 */
const PAGE_SLACK = 1.5;

function vec(v: unknown): Vec3 | null {
  if (!Array.isArray(v) || v.length !== 3) return null;
  if (!v.every((x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= LIMITS.world)) return null;
  return [v[0], v[1], v[2]];
}

/** The largest size of an area a choice may grow it to, feet: what the aim and the timeline take. */
const AREA_MAX: Record<AreaSpec['shape'], number> = { circle: 120, cone: 120, line: 300, rect: 120 };

/**
 * The target as a cast with `spend` points of its choice aims it: the area grows by `choice.area`
 * feet for each point (a circle's radius, the length of the other shapes), at most what an area may be.
 */
export function scaledTarget(t: TargetSpec, choice: AbilityChoice | null | undefined, spend: number): TargetSpec {
  const area = t.area ?? null;
  const per = choice?.area ?? 0;
  if (area === null || per <= 0 || spend <= 0) return t;
  const grow = (n: number) => Math.min(AREA_MAX[area.shape], Math.round((n + per * spend) * 100) / 100);
  const next: AreaSpec = area.shape === 'circle' ? { ...area, radius: grow(area.radius) } : { ...area, length: grow(area.length) };
  return { ...t, area: next };
}

/** Why an aim does not fit the target, and which of its keys is wrong ('' for the whole aim); null when it fits. */
function aimProblem(aim: unknown, t: TargetSpec): [key: string, msg: string] | null {
  if (!isRecord(aim)) return ['', 'the aim is not an object'];
  for (const key of Object.keys(aim)) if (!['token', 'point', 'targets', 'dest', 'object'].includes(key)) return [key, `unknown key "${key}" in the aim`];
  for (const key of ['token', 'point', 'targets', 'dest']) if (!Object.hasOwn(aim, key)) return [key, `the aim has no "${key}"`];
  if (Object.hasOwn(aim, 'object')) {
    if (t.kind !== 'token' || t.objects === undefined) return ['object', 'this ability aims at no thing; object must be left out'];
    if (typeof aim.object !== 'string' || !isId(aim.object)) return ['object', 'object must be the id of the aimed thing'];
    if (aim.token !== null) return ['token', 'an aim at a thing picks no figurine; token must be null'];
  } else if (t.kind === 'token') {
    if (typeof aim.token !== 'string' || !isId(aim.token)) return ['token', 'kind "token" needs the id of the picked figurine'];
  } else if (aim.token !== null) return ['token', `kind "${t.kind}" picks no figurine; token must be null`];
  if (t.kind === 'point' || t.kind === 'direction') {
    if (vec(aim.point) === null) return ['point', `kind "${t.kind}" needs a point: three finite numbers within ${LIMITS.world} m`];
  } else if (aim.point !== null) return ['point', `kind "${t.kind}" aims at no point; point must be null`];
  const targets = aim.targets;
  if (!Array.isArray(targets) || !targets.every((id) => typeof id === 'string' && isId(id))) return ['targets', 'targets must be a list of figurine ids'];
  if (targets.length > LIMITS.castTargets) return ['targets', `${targets.length} targets; at most ${LIMITS.castTargets}`];
  if (new Set(targets).size !== targets.length) return ['targets', 'a target is listed twice'];
  if ((t.relocate ?? 'none') === 'caster') {
    if (vec(aim.dest) === null) return ['dest', 'the ability moves the caster: dest must be three finite numbers within the world'];
  } else if (aim.dest !== null) return ['dest', 'the ability does not move the caster; dest must be null'];
  return null;
}

/** Shape of an aim for this target: ids, finite vectors within 2000 m, at most LIMITS.castTargets distinct targets, `dest` exactly when the ability relocates. */
export function checkAim(aim: unknown, target: TargetSpec): AimData | null {
  if (aimProblem(aim, target) !== null) return null;
  const a = aim as Record<string, unknown>;
  const out: AimData = { token: a.token as Id | null, point: vec(a.point), targets: [...(a.targets as Id[])], dest: vec(a.dest) };
  if (typeof a.object === 'string') out.object = a.object;
  return out;
}

/**
 * Where a relocated caster lands. The page only says how high the floor is under the spot, which it has the scene for; a
 * request with another spot lands where the aim itself leads.
 */
function landingOf(caster: CastToken, point: Vec3, picked: CastToken | null, dest: Vec3, gm: boolean): Vec3 {
  if (gm) return dest;
  const own = landing(caster.p, caster.r, point, picked?.r ?? null);
  const near = Math.hypot(dest[0] - own[0], dest[2] - own[2]) <= PAGE_SLACK && dest[1] <= own[1] + PAGE_SLACK;
  return near ? dest : own;
}

/** Out of the players' copy: hidden by the GM, or by his fog drawn by hand from the players the cast goes to. */
const unseen = (t: CastToken): boolean => t.hidden || t.fogged === true;

const figure = (t: CastToken): CastFigure => ({ token: t.id, p: [t.p[0], t.p[1], t.p[2]], ry: t.ry, h: t.h, r: t.r });

/** The hook `cast`. Pushes issues and returns null when the cast cannot be made; the server drops the `gm` part for players. */
export function prepareCast(input: CastInput, path: string, out: Issue[]): CastPlan | null {
  const { ability, request, gm } = input;
  const spend = Math.max(0, request.spend ?? ability.choice?.min ?? 0);
  const target = scaledTarget(ability.target, ability.choice, spend);
  const refuse = (key: string, msg: string): null => {
    const where = key === '' ? path : `${path}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`;
    out.push({ path: where, code: 'target', msg, level: 'error' });
    return null;
  };

  const problem = aimProblem(request.aim, target);
  if (problem !== null) return refuse(problem[0], problem[1]);
  const aim = checkAim(request.aim, target) as AimData;
  const caster = input.token(request.caster);
  if (caster === null) return refuse('', `no figurine "${request.caster}" on the scene`);

  let picked: CastToken | null = null;
  let thing: Vec3 | null = null;
  let thingHidden = false;
  if (aim.object !== undefined) {
    const o = input.thing?.(aim.object) ?? null;
    if (o === null || (o.hidden && !gm)) return refuse('object', `no thing "${aim.object}" to aim at`);
    if (target.objects === 'cursed' && !o.cursed) return refuse('object', `"${aim.object}" holds no cursed energy`);
    thing = o.p;
    thingHidden = o.hidden;
  } else if (target.kind === 'token') {
    picked = input.token(aim.token as Id);
    if (picked === null || (picked.hidden && !gm)) return refuse('token', `no figurine "${aim.token}" to aim at`);
  }

  const point = aimPoint(target, caster.p, picked !== null ? picked.p : (thing ?? aim.point), caster.ry);
  const area = resolveArea(target, caster.p, point, caster.ry);
  const shown: CastToken[] = [];
  const hidden: CastToken[] = [];
  if (picked !== null && unseen(picked)) hidden.push(picked);
  if (area !== null) {
    const found: CastToken[] = [];
    for (const id of aim.targets) {
      if (id === caster.id || id === picked?.id) continue;
      const t = input.token(id);
      if (t === null || (t.hidden && !gm) || found.some((f) => f.id === id)) continue;
      if (!gm && !inArea(area, t.p, t.r + PAGE_SLACK)) continue;
      found.push(t);
    }
    const order = (a: CastToken, b: CastToken) => along(area, a.p) - along(area, b.p) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    shown.push(...found.filter((t) => !unseen(t)).sort(order));
    hidden.push(...found.filter(unseen).sort(order));
  }
  const pickedShown = picked !== null && !unseen(picked);
  const targets = (pickedShown ? [picked as CastToken, ...shown] : shown).slice(0, LIMITS.castTargets);

  const dx = point[0] - caster.p[0];
  const dz = point[2] - caster.p[2];
  const face = Math.hypot(dx, dz) > SAME_SPOT ? Math.atan2(dx, dz) : null;
  const move = (target.relocate ?? 'none') === 'caster' && aim.dest !== null ? { from: [...caster.p] as Vec3, to: landingOf(caster, point, picked, aim.dest, gm) } : null;
  const fx = castFx(ability.fx, { name: ability.name, caster: caster.name });
  const dur = compileFx(fx, { target, main: ability.icon.color, targets: targets.length, seed: input.seed }).duration;
  let over: number | null = null;
  if (ability.range !== null) {
    const beyond = reachFt(target, caster, point, picked) - ability.range;
    if (beyond > RANGE_SLACK) over = beyond;
  }
  const committed = !(gm && request.dry === true);
  const commit = committed && (move !== null || face !== null) ? { token: caster.id, p: move ? move.to : null, ry: face } : null;
  const audience: 'all' | 'gm' = caster.hidden || (picked !== null && picked.hidden) || thingHidden ? 'gm' : 'all';

  const event: CastEvent = {
    id: input.id,
    at: input.now + LIMITS.castLeadMs,
    dur,
    seed: input.seed,
    by: input.by,
    name: ability.name,
    icon: { glyph: ability.icon.glyph, color: ability.icon.color },
    kind: target.kind,
    area: target.area ? { ...target.area } : null,
    caster: figure(caster),
    targets: targets.map(figure),
    picked: pickedShown,
    point,
    face,
    move,
    committed,
    fx,
    gm: { ability: ability.id, audience, over, ...(over === null || ability.range === null ? {} : { range: ability.range }), hidden: hidden.slice(0, LIMITS.castTargets).map(figure) },
  };
  return { event, audience, commit };
}
