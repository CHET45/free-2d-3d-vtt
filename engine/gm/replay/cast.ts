// A cast of the chronicle played again: the event every screen plays, rebuilt with the server's own planner
// (`prepareCast`) from what the line says — the caster where it stood, the figurines it reached, the aimed point — and
// from the ability as it is now. A line without a seed (an old file) takes one from its id, so a replay plays the same.

import type { Ability } from '../../../shared/model.ts';
import type { ChronicleBody } from '../../../shared/chronicle.ts';
import { prepareCast } from '../../../shared/fx/cast.ts';
import type { CastToken } from '../../../shared/hooks.ts';
import type { Issue } from '../../../shared/issue.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { Id, Vec3 } from '../../../shared/model.ts';
import type { AimData, CastEvent } from '../../../shared/protocol.ts';

type CastLine = Extract<ChronicleBody, { kind: 'cast' }>;

/** FNV-1a of the cast's id: the seed of a line that has none. */
export function seedOf(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface ReplayCastInput {
  line: CastLine;
  ability: Ability;
  /** A figurine as the replay's table holds it at the cast (height and base radius from its look); null: none. */
  token(id: Id): CastToken | null;
  /** The page's clock, ms: the cast starts at once. */
  now: number;
  /** Where a cast that moves its caster took it, when the line does not say: the move that followed it. */
  dest?: Vec3 | null;
  /** The id of the event on the page; the line's own by default. */
  id?: Id;
}

/** The event to play, or null when the ability cannot be aimed this way any more (its target changed since). */
export function replayCast(o: ReplayCastInput): CastEvent | null {
  const { line, ability } = o;
  const t = ability.target;
  const reached = [...line.targets, ...line.unseen].map((f) => f.token).filter((id) => id !== line.caster.token);
  const picked = t.kind === 'token' ? (reached[0] ?? null) : null;
  // an aim at a thing of the scene: the chronicle keeps only its point
  const atThing = t.kind === 'token' && picked === null && t.objects !== undefined;
  const aim: AimData = {
    token: atThing ? null : picked,
    point: t.kind === 'point' || t.kind === 'direction' ? [...line.point] as Vec3 : null,
    targets: [...new Set(reached)].slice(0, LIMITS.castTargets),
    dest: (t.relocate ?? 'none') === 'caster' ? [...(line.dest ?? o.dest ?? line.point)] as Vec3 : null,
  };
  if (atThing) aim.object = 'replay-thing';
  if (t.kind === 'token' && !atThing && picked === null) return null;
  const caster = o.token(line.caster.token);
  if (!caster) return null;
  // the caster as it stood when it cast, not where the replay's last frame left it
  const castAt: CastToken = { ...caster, p: [...line.caster.p] as Vec3 };
  const issues: Issue[] = [];
  const plan = prepareCast({
    ability,
    request: { ability: ability.id, caster: castAt.id, aim },
    gm: true,
    by: '',
    token: (id) => (id === castAt.id ? castAt : o.token(id)),
    thing: () => ({ id: 'replay-thing', p: [...line.point] as Vec3, hidden: false, cursed: true, name: '' }),
    now: o.now,
    id: o.id ?? line.id,
    seed: line.seed ?? seedOf(line.id),
  }, '/aim', issues);
  if (!plan) return null;
  const ev = plan.event;
  // the evening's facing and landing when the line knows them
  if (typeof line.face === 'number') ev.face = line.face;
  if (line.dest && ev.move) ev.move = { from: ev.move.from, to: [...line.dest] as Vec3 };
  ev.gm = { ability: ability.id, audience: line.audience, over: line.over, hidden: ev.gm?.hidden ?? [] };
  return ev;
}
