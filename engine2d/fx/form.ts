// The ?fx= form of a 2D page, as the 3D page has it: a dry cast of an ability by the figurines on the map,
// held at one moment, for a screenshot. Nothing is sent: the cast is built here by the server's own rule (prepareCast)
// and played by this page's effects alone. The GM page only, which holds every ability with its fx.
//
//   /gm/?debug&fx=<id>&t=<event|seconds>[&caster=<figurine>][&count=<targets>][&distance=<feet>][&seed=<n>]
//
// The caster is the one named, else the selected figurine, else the first on the map; the targets are the figurines
// nearest to it; a point lies `distance` feet ahead towards the nearest one. <body data-fx> says how far it got:
// loading, playing, held or error (`window.__fx2dForm` tells why).

import { aimData, solveAim, type AimFigure } from '../../engine/table/state/aim.ts';
import type { Table } from '../../engine/table/table.ts';
import { prepareCast } from '../../shared/fx/cast.ts';
import { compileFx, parseRef, type Timeline } from '../../shared/fx/compile.ts';
import type { CastToken } from '../../shared/hooks.ts';
import type { Issue } from '../../shared/issue.ts';
import type { Ability, Id, Vec3 } from '../../shared/model.ts';
import type { AimData, CastEvent } from '../../shared/protocol.ts';
import { FT } from '../../shared/units.ts';
import type { App2d } from '../app.ts';
import type { TokenLayer2d } from '../tokens/layer.ts';
import type { Fx2d } from './runtime.ts';
import { t } from '../../shared/i18n.ts';

/** How long the form waits for the table and the ability. */
const WAIT_MS = 15_000;
const POLL_MS = 200;
const FRAME_FALLBACK_MS = 250;
const DEFAULT_DISTANCE_FT = 15;
const MAX_DISTANCE_FT = 40;
/** A figurine on a map has no height worth the name; the cast's anchors want one. */
const HEIGHT = 1.7;

export interface FormFigure { id: Id; p: Vec3; ry: number; r: number }

/** A figurine as a cast sees it. */
export const castToken = (f: FormFigure, name: string, hidden = false): CastToken => ({ id: f.id, p: f.p, ry: f.ry, h: HEIGHT, r: f.r, hidden, name });

export interface FormOptions { count?: number; distanceFt?: number }

/**
 * The aim of a dry cast by `caster` among `figures`: a figurine target is the nearest, a point lies ahead towards it;
 * an area takes every figurine it touches, as a cast would. `count`: how many of the nearest a figurine's aim lists.
 */
export function formAim(a: Pick<Ability, 'target' | 'range'>, caster: FormFigure, figures: readonly FormFigure[], o: FormOptions = {}): AimData {
  const others = figures
    .filter((f) => f.id !== caster.id)
    .map((f) => ({ f, d: Math.hypot(f.p[0] - caster.p[0], f.p[2] - caster.p[2]) }))
    .sort((x, y) => x.d - y.d)
    .map(({ f }) => f);
  const listed: AimFigure[] = others.slice(0, Math.max(1, o.count ?? 1)).map((f) => ({ id: f.id, p: f.p, r: f.r }));
  const kind = a.target.kind;
  let picked: AimFigure | null = null;
  let ground: Vec3 | null = null;
  if (kind === 'token') {
    if (listed.length === 0) throw new Error(t('для показа нужна фигурка-цель рядом с заклинателем'));
    picked = listed[0];
  } else if (kind === 'point' || kind === 'direction') {
    const dFt = o.distanceFt ?? (a.range !== null ? Math.min(a.range, MAX_DISTANCE_FT) : DEFAULT_DISTANCE_FT);
    const towards = others[0];
    const dir = towards ? Math.atan2(towards.p[0] - caster.p[0], towards.p[2] - caster.p[2]) : caster.ry;
    ground = [caster.p[0] + Math.sin(dir) * dFt * FT, caster.p[1], caster.p[2] + Math.cos(dir) * dFt * FT];
  }
  const all: AimFigure[] = others.map((f) => ({ id: f.id, p: f.p, r: f.r }));
  const input = { target: a.target, range: a.range, caster: { id: caster.id, p: caster.p, r: caster.r, ry: caster.ry }, picked, ground, others: kind === 'token' ? listed : all };
  const sol = solveAim(input);
  return aimData(input, sol, sol.dest);
}

/** A moment of the effect: seconds, or an event such as "shot.hit+0.05". */
export function formTime(one: string, marks: Timeline['marks']): number {
  const s = one.trim();
  if (s !== '' && Number.isFinite(Number(s))) return Number(s);
  const ref = parseRef(s);
  const mark = ref ? marks[ref.id] : undefined;
  const at = ref && mark ? mark[ref.event] : null;
  if (!ref || at === null || at === undefined) throw new Error(t`нет события «${one}»; есть: ${Object.keys(marks).join(', ') || t('никаких')}`);
  return at + ref.shift;
}

/** The timeline a 2D page plays for a cast, as fx/runtime.ts compiles it: for its events. */
export function castTimeline(ev: CastEvent): Timeline {
  return compileFx(ev.fx, {
    target: { kind: ev.kind, area: ev.area, relocate: ev.move ? 'caster' : 'none' },
    main: ev.icon.color,
    targets: ev.targets.length,
    extra: ev.gm?.hidden.length ?? 0,
    seed: ev.seed,
  });
}

/** Pixels per metre the framing never goes past: a single figurine would fill the screen. */
const MAX_SCALE = 120;

/** A view of the cast: the caster, its targets and its point inside the middle half of the screen. */
export function frameOf(ev: CastEvent, screen: { w: number; h: number }): { x: number; z: number; scale: number } {
  const pts = [ev.caster.p, ev.point, ...ev.targets.map((t) => t.p), ...(ev.move ? [ev.move.to] : [])];
  const xs = pts.map((p) => p[0]);
  const zs = pts.map((p) => p[2]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  // a metre and a half round each end: a figurine's disc and what plays about it
  const w = x1 - x0 + 3;
  const h = z1 - z0 + 3;
  return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, scale: Math.min(MAX_SCALE, (screen.w * 0.5) / w, (screen.h * 0.5) / h) };
}

const setMarker = (state: 'loading' | 'playing' | 'held' | 'error'): void => {
  document.body.dataset.fx = state;
};

/** Runs the form when the address asks for it (`?fx=`), on the GM page. */
export function runFx2dForm(table: Table<App2d>, fx: Fx2d, tokens: TokenLayer2d): void {
  const params = new URLSearchParams(location.search);
  const id = params.get('fx');
  if (id === null || table.role !== 'gm') return;
  const report = { id, state: 'loading', why: '' as string, event: null as CastEvent | null, t: null as number | null };
  (window as unknown as { __fx2dForm?: unknown }).__fx2dForm = report;
  setMarker('loading');
  const num = (key: string): number | undefined => {
    const v = params.get(key);
    return v === null || v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Number(v);
  };
  const fail = (why: string): void => {
    report.state = 'error';
    report.why = why;
    setMarker('error');
  };

  const { store } = table;
  const started = Date.now();
  const timer = window.setInterval(() => {
    const view = store.ability(id);
    const ready = store.phase() === 'ready' && store.tokens().length > 0 && view !== undefined;
    if (!ready) {
      if (Date.now() - started > WAIT_MS) {
        window.clearInterval(timer);
        fail(view === undefined ? t`нет способности «${id}»` : t('на карте нет фигурок'));
      }
      return;
    }
    window.clearInterval(timer);
    if (view.view !== 'gm') return fail(t('форма показывает способности только на странице ведущего'));
    try {
      play(view);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
  }, POLL_MS);

  function play(ability: Ability): void {
    const figure = (tid: Id): FormFigure | null => {
      const t = store.token(tid);
      if (!t) return null;
      const at = tokens.at(tid);
      return { id: tid, p: at ? [at[0], t.p[1], at[1]] : t.p, ry: tokens.facing(tid), r: tokens.radius(tid) };
    };
    const figures = store.tokens().map((t) => figure(t.id)).filter((f): f is FormFigure => f !== null);
    const casterId = params.get('caster') ?? store.selection() ?? figures[0]?.id;
    const caster = casterId ? figures.find((f) => f.id === casterId) : undefined;
    if (!caster) throw new Error(t`нет фигурки «${casterId ?? ''}»`);
    const aim = formAim(ability, caster, figures, { count: num('count'), distanceFt: num('distance') });
    const token = (tid: Id): CastToken | null => {
      const f = figure(tid);
      const t = store.token(tid);
      if (!f || !t) return null;
      return castToken(f, t.label ?? store.char(t.char)?.name ?? tid, t.hidden);
    };
    const issues: Issue[] = [];
    const plan = prepareCast({
      ability,
      request: { ability: ability.id, caster: caster.id, aim, dry: true },
      gm: true,
      by: '',
      token,
      now: table.clock.now(),
      id: `form-${ability.id}`,
      seed: num('seed') ?? 1,
    }, '/aim', issues);
    if (plan === null) throw new Error(issues.map((i) => i.msg).join('; ') || t('каст не собрался'));
    const one = params.get('t');
    const time = one !== null && one.trim() !== '' ? formTime(one, castTimeline(plan.event).marks) : null;
    report.event = plan.event;
    report.t = time;
    if (time !== null) fx.hold(time);
    fx.playLocal(plan.event);
    table.ctx.setView(frameOf(plan.event, table.ctx.screen()));
    // two frames: the moment asked for is on screen; a page that draws none (a hidden tab) answers all the same
    let said = false;
    const say = (): void => {
      if (said) return;
      said = true;
      report.state = time !== null ? 'held' : 'playing';
      setMarker(time !== null ? 'held' : 'playing');
    };
    window.setTimeout(say, FRAME_FALLBACK_MS);
    requestAnimationFrame(() => requestAnimationFrame(say));
  }
}
