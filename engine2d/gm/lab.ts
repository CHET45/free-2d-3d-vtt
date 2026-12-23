// The stage of the GM's «Способности» on a 2D page: a cast built on this page by the server's own rule and played by
// this page's effects alone, on a clock the preview holds. Without a figurine chosen it stands plain discs in the
// middle of the view: a caster, and targets where the ability wants them. Nothing is sent.

import type { CastEvent } from '../../shared/protocol.ts';
import type { AbilityLab, LabAbility, LabHandle } from '../../engine/gm/table/abilities/lab.ts';
import type { Table } from '../../engine/table/table.ts';
import { prepareCast } from '../../shared/fx/cast.ts';
import type { CastToken } from '../../shared/hooks.ts';
import type { Issue } from '../../shared/issue.ts';
import type { Ability, Id } from '../../shared/model.ts';
import { FT } from '../../shared/units.ts';
import type { App2d } from '../app.ts';
import type { View } from '../view.ts';
import type { TokenLayer2d } from '../tokens/layer.ts';
import { castToken, formAim, frameOf, type FormFigure } from '../fx/form.ts';
import type { Fx2d, LocalCast2d } from '../fx/runtime.ts';
import { heard, t } from '../../shared/i18n.ts';

const RADIUS = 0.6;
const MAX_DISTANCE_FT = 40;
const DEFAULT_DISTANCE_FT = 15;
/** Stand-ins of an area stand this far from its middle, metres. */
const SPREAD = 1.6;
const CASTER = 'lab-caster';
/** A strip of the map narrower than this shows nothing, CSS pixels. */
const MIN_ROOM = 200;
const COLORS = { caster: '#e3e6ea', target: '#9aa1ab' } as const;

/** The caster and its targets round `mid`: the caster on the left looking right, one target, or three round an area. */
export function standInsFor(a: Pick<Ability, 'target' | 'range'>, mid: { x: number; z: number }): FormFigure[] {
  const self = a.target.kind === 'self';
  const d = self ? 0 : Math.min(MAX_DISTANCE_FT, a.range ?? DEFAULT_DISTANCE_FT) * FT;
  const at = (id: Id, x: number, z: number, ry: number): FormFigure => ({ id, p: [x, 0, z], ry, r: RADIUS });
  const [from, to] = [mid.x - d / 2, mid.x + d / 2];
  const out = [at(CASTER, from, mid.z, Math.PI / 2)];
  if (a.target.area) {
    for (const [i, turn] of [0, 2.1, 4.2].entries()) out.push(at(`lab-${i + 1}`, to + Math.cos(turn) * SPREAD, mid.z + Math.sin(turn) * SPREAD, -Math.PI / 2));
  } else if (a.target.kind === 'token') {
    out.push(at('lab-1', to, mid.z, -Math.PI / 2));
  }
  return out;
}

export function createLab2d(table: Pick<Table<App2d>, 'ctx' | 'store' | 'clock'>, fx: Pick<Fx2d, 'playManual' | 'setStandIns'>, tokens: Pick<TokenLayer2d, 'at' | 'facing' | 'radius'>): AbilityLab {
  const { ctx, store } = table;
  let stand: FormFigure[] = [];
  /** The GM's own view, given back once the stand-ins go. */
  let before: View | null = null;
  let mid = { x: 0, z: 0 };
  /** What covers the left of the screen, CSS pixels. */
  let left = 0;
  let current: LocalCast2d | null = null;
  let plays = 0;

  const figure = (id: Id): FormFigure | null => {
    const s = stand.find((f) => f.id === id);
    if (s) return s;
    const t = store.token(id);
    if (!t) return null;
    const at = tokens.at(id);
    return { id, p: at ? [at[0], t.p[1], at[1]] : t.p, ry: tokens.facing(id), r: tokens.radius(id) };
  };
  /** What the console and the catalogue leave of the screen; the catalogue is let over the map on a narrow one. */
  const room = (): { x: number; y: number; w: number; h: number } => {
    const r = ctx.room();
    return r.w - left > MIN_ROOM ? { ...r, x: left, w: r.w - left } : r;
  };
  /** The cast in that part. */
  const frame = (ev: CastEvent): void => {
    const r = room();
    const v = frameOf(ev, r);
    const { w, h } = ctx.screen();
    const at = (scale: number): View => ({ scale, x: v.x + (w / 2 - r.x - r.w / 2) / scale, z: v.z + (h / 2 - r.y - r.h / 2) / scale });
    ctx.setView(at(v.scale));
    // the map goes no smaller than whole on the screen: the same middle at the scale it took
    const took = ctx.view().scale;
    if (took !== v.scale) ctx.setView(at(took));
  };
  const stopCurrent = (): void => {
    const h = current;
    current = null;
    h?.stop();
  };

  return {
    stage(a, o = {}) {
      stopCurrent();
      left = o.left ?? 0;
      if (o.caster !== undefined) {
        stand = [];
        fx.setStandIns([]);
        return;
      }
      if (before === null) {
        before = ctx.view();
        const r = room();
        const [x, z] = ctx.toMap(r.x + r.w / 2, r.y + r.h / 2);
        mid = { x: Math.min(ctx.size.w, Math.max(0, x)), z: Math.min(ctx.size.h, Math.max(0, z)) };
      }
      stand = standInsFor(a, mid);
      fx.setStandIns(stand.map((f) => ({ id: f.id, x: f.p[0], z: f.p[2], r: f.r, ry: f.ry, color: f.id === CASTER ? COLORS.caster : COLORS.target })));
    },
    play(a: LabAbility, o = {}): LabHandle {
      const caster = o.caster ?? CASTER;
      const from = figure(caster);
      if (!from) throw new Error(t`нет фигурки «${caster}»`);
      const ability: Ability = { ...a, description: '', source: null, gmNotes: '', cost: '', status: 'draft', remarks: [] };
      const token = (id: Id): CastToken | null => {
        const f = figure(id);
        return f ? castToken(f, id === caster ? (o.casterName ?? t('Персонаж')) : (store.nameOf(id) || id)) : null;
      };
      const issues: Issue[] = [];
      const plan = prepareCast({
        ability,
        request: { ability: a.id, caster, aim: o.aim ?? formAim(a, from, stand), dry: true },
        gm: true,
        by: '',
        token,
        now: table.clock.now(),
        id: `lab-${++plays}`,
        seed: 1,
      }, '/aim', issues);
      if (plan === null) throw new Error(issues.map((i) => heard(i.msg)).join('; ') || t('показ не собрался'));
      stopCurrent();
      const h = fx.playManual(plan.event, { rate: o.rate, loop: o.loop, sound: o.sound });
      current = h;
      if (o.caster === undefined) frame(plan.event);
      return h;
    },
    get current() {
      return current;
    },
    clear() {
      stopCurrent();
      if (stand.length === 0) return;
      stand = [];
      fx.setStandIns([]);
      if (before) ctx.setView(before, true);
      before = null;
    },
  };
}
