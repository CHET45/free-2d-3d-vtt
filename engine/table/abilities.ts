// The abilities of a 3D page in one call: the fx runtime, aiming, casting and the lab, wired to the table through the
// common control (ability-control.ts).
// Public code: the GM page hands the returned layer to its abilities tab itself.
import * as THREE from 'three';
import type { Id } from '../../shared/model.ts';
import { installFxDebug } from '../fx/debug.ts';
import { fxHostFromApp } from '../fx/host.ts';
import { createFx, type FxRuntime } from '../fx/index.ts';
import { createLab, type FxLab } from '../fx/lab.ts';
import { createLasting, type LastingEffect, type LastingLayer } from '../fx/lasting.ts';
import { lookAtPoint } from '../net/marks.ts';
import { edgeShift, openStage } from '../stage-keys.ts';
import { createAiming, type Aiming, type AimingDeps } from './aiming.ts';
import { mountAbilityControl } from './ability-control.ts';
import { attachCasting, type Casting } from './casts.ts';
import { objectsLayer } from './objects/attach.ts';
import type { AimThing } from './aiming.ts';
import type { Table3D as Table } from './stage3d.ts';
import { isSeen, type Seen } from './objects/pose.ts';
import { cameraAhead, gridWay, screenOf } from './tokens/screen.ts';
import { tokenLayer } from './tokens/attach.ts';
import { hintsNow } from '../settings/hints.ts';
import { sceneWalls } from './scene-sight.ts';
import { FT } from '../../shared/units.ts';
import { castMarks } from '../../shared/objects/traits/jjk/read.ts';

export interface AbilitiesLayer {
  readonly fx: FxRuntime;
  readonly aiming: Aiming;
  readonly casting: Casting;
  readonly lab: FxLab;
  /** The lasting effects of the figurines of this page. */
  readonly lasting: LastingLayer;
  dispose(): void;
}

/** Every lasting effect the figurines of this page carry, as the lasting layer plays them. */
export function lastingOf(tokens: Iterable<{ id: Id; effects?: ReadonlyArray<Omit<LastingEffect, 'token'>> }>): LastingEffect[] {
  const out: LastingEffect[] = [];
  for (const t of tokens) {
    for (const e of t.effects ?? []) {
      const one: LastingEffect = { id: e.id, token: t.id, block: e.block, color: e.color, t0: e.t0, seed: e.seed };
      if (e.palette !== undefined) one.palette = e.palette;
      out.push(one);
    }
  }
  return out;
}


/** Called once per page inside AppOptions.extend, after attachTokens. */
export function attachAbilities(table: Table): AbilitiesLayer {
  const ctx = table.ctx;
  const tokens = tokenLayer(ctx);
  if (!tokens) throw new Error('attachAbilities needs the token layer: call attachTokens first');

  const host = fxHostFromApp(ctx, { actors: tokens.manager, clock: table.clock });
  const fx = createFx(host);
  // These two are the only registrations of the runtime and of aiming, after the token layer's, so that the
  // poses the runtime writes land in the pose frame the token layer has just opened.
  const offFx = ctx.addFrame(fx);
  /** The thing under the pointer for an ability that may aim at one: the middle of its bottom as drawn now. */
  const pickThing = (x: number, y: number): AimThing | null => {
    const layer = objectsLayer(ctx);
    const hit = layer?.pick(x, y) ?? null;
    const v = hit ? table.store.object(hit.id) : undefined;
    if (!layer || !hit || !v || v.view === 'absent') return null;
    return thingOf(v, layer.boxOf(hit.id)) ?? { id: hit.id, p: [hit.point.x, hit.point.y, hit.point.z], r: 0.3, ...castMarks(v), held: v.carrier?.kind === 'token' };
  };
  const thingOf = (v: Seen, box: THREE.Box3 | null): AimThing | null => (box === null || box.isEmpty() ? null : {
    id: v.id,
    p: [(box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2],
    r: Math.max(0.1, Math.min(box.max.x - box.min.x, box.max.z - box.min.z) / 2),
    ...castMarks(v),
    held: v.carrier?.kind === 'token',
  });
  const { store } = table;
  const keys: AimingDeps['keys'] = {
    things() {
      const layer = objectsLayer(ctx);
      const drawn = (v: Seen): boolean => v.body.kind !== 'zone' && (v.wreck ?? null) === null && !(v.view === 'gm' && v.gone);
      return layer === null ? [] : [...store.objects()].filter((v) => isSeen(v) && drawn(v)).flatMap((v) => {
        const box = layer.boxOf(v.id);
        const at = box && ctx.shownAt((box.min.y + box.max.y) / 2) ? thingOf(v as Seen, box) : null;
        return at ? [at] : [];
      });
    },
    name(id) {
      const v = store.object(id);
      return store.nameOf(id) || (isSeen(v) ? v.name : '');
    },
    up: () => gridWay(cameraAhead(ctx.rig.camera)),
    // only a floor that is drawn, as under the pointer
    floor(p) {
      const g = ctx.groundBelow(new THREE.Vector3(...p), undefined, { shown: true });
      return g ? [g.x, g.y, g.z] : null;
    },
    show(p, id) {
      const at = new THREE.Vector3(...p);
      const rect = ctx.renderer.domElement.getBoundingClientRect();
      const [x, y] = screenOf(at, rect, ctx.rig.camera);
      const behind = at.applyMatrix4(ctx.rig.camera.matrixWorldInverse).z >= 0;
      if (behind || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
        if (id !== null) table.focusToken(id);
        else lookAtPoint(ctx, new THREE.Vector3(...p), table.role === 'gm');
        return;
      }
      const [dx, dy] = edgeShift(x, y, openStage({ x: rect.left, y: rect.top, w: rect.width, h: rect.height }, ctx.ui.shell.dock.width()));
      if (dx !== 0 || dy !== 0) ctx.rig.nudge(dx, dy);
    },
  };
  // the cover of each target while aiming, when this screen keeps the hint on (engine/settings/hints.ts)
  const walls = () => (hintsNow().cover ? sceneWalls(ctx) : null);
  // a figurine standing high on a flat map (its raised view): the range counts it, and only there, as on the server
  const lift = (id: string): number => (ctx.def.flat ? (table.store.token(id)?.height ?? 0) * FT : 0);
  const aiming = createAiming(host, fx.prims, { pickThing, walls, lift, keys, caster: (id) => (table.role === 'gm' ? table.store.nameOf(id) : null) });
  const offAim = ctx.addFrame(aiming);
  const casting = attachCasting({ wire: table.store.wire, fx, clock: table.clock, toast: table.toast, name: (id) => table.store.ability(id)?.name ?? id, gm: table.role === 'gm' });
  const lab = createLab(host, fx, { frame: (position, target) => void ctx.rig.flyTo({ position, target }, true, true) });
  // lasting effects: additive light over figurines, so their frames reuse the cached shadow map
  const lasting = createLasting(host, { decor: () => ctx.state.motion !== false });
  const offLasting = ctx.addFrame({ tick: () => lasting.tick(), shadows: false });
  const feedLasting = (): void => lasting.set(lastingOf(table.store.tokens()));
  const offTokens = table.store.on('tokens', feedLasting);
  feedLasting();
  const control = mountAbilityControl(table, { aiming, casting, audio: fx.audio });
  let disposed = false;

  installFxDebug({ lab, fx });

  return {
    fx,
    aiming,
    casting,
    lab,
    lasting,
    dispose() {
      if (disposed) return;
      disposed = true;
      control.dispose();
      offTokens();
      offLasting();
      lasting.dispose();
      offAim();
      offFx();
      aiming.dispose();
      casting.dispose();
      lab.clear();
      fx.dispose();
    },
  };
}
