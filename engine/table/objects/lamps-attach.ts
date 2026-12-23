// The burning lamps of the table (the behaviour «Свет») for lamps.ts: where each stands as it is drawn now, in a hand
// or on its way too, on the floors shown. A lamp the players do not see gives the GM no light either.

import type { ObjectView } from '../../../shared/view.ts';
import type { Table3D as Table } from '../stage3d.ts';
import { createLamps, type Lamp } from './lamps.ts';
import type { ObjectLayerCore } from './layer.ts';

/** The highest a flame of a zone burns over its floor, metres. */
const ZONE_FLAME = 0.8;

export interface LampLayer {
  /** Something of the table changed: the lamps are gathered anew in the next frame. */
  stale(): void;
  /** `moved`: the object layer drew something elsewhere this frame. */
  tick(dt: number, moved: boolean): boolean;
  stats(): { drawn: number; shining: number };
  dispose(): void;
}

export function attachLamps(table: Table, core: Pick<ObjectLayerCore, 'flameOf'>): LampLayer {
  const { ctx, store } = table;
  // nothing is lit for a table without lamps
  let lamps: ReturnType<typeof createLamps> | null = null;
  let stale = true;
  const lampOf = (v: ObjectView): Lamp | null => {
    if (v.view === 'absent' || (v.view === 'gm' && v.hidden)) return null;
    const light = v.traits?.light;
    if (!light?.on) return null;
    if (v.body.kind === 'zone') {
      if (!ctx.shownAt(v.p[1])) return null;
      const [x, floor, z] = v.p;
      return { id: v.id, at: [x, floor + Math.min(ZONE_FLAME, Math.max(0.2, v.body.h / 2)), z], floor, r: light.r, tone: light.tone };
    }
    const flame = core.flameOf(v.id);
    return flame && { id: v.id, ...flame, r: light.r, tone: light.tone };
  };
  const gather = (): Lamp[] => store.objects().map(lampOf).filter((l) => l !== null);
  const start = (): ReturnType<typeof createLamps> => {
    const lit = createLamps(ctx.scene);
    lit.setLights(ctx.quality?.get().lights ?? true);
    if (ctx.lights?.day?.mix) lit.setTime(ctx.lights.day.mix);
    return lit;
  };
  const offs = [
    ctx.quality?.onChange((s) => {
      lamps?.setLights(s.lights);
      ctx.markDirty();
    }),
    ctx.lights?.day?.onMix((mix) => lamps?.setTime(mix)),
  ];
  return {
    stale: () => void (stale = true),
    tick(dt, moved) {
      if (stale || (moved && lamps !== null)) {
        stale = false;
        const list = gather();
        if (list.length > 0) lamps ??= start();
        lamps?.set(list);
      }
      const eye = ctx.rig?.controls?.target;
      return lamps?.tick(dt, eye?.x ?? 0, eye?.z ?? 0) ?? false;
    },
    stats: () => lamps?.stats() ?? { drawn: 0, shining: 0 },
    dispose() {
      for (const off of offs) off?.();
      lamps?.dispose();
      lamps = null;
    },
  };
}
