// The burning lamps of the table (the behaviour «Свет») and those the scene declares (`b.lamp` with a look) for lamps.ts:
// where each stands as it is drawn now, in a hand or on its way too, on the floors shown. A lamp the players do not see
// gives the GM no light either, and one of the scene stays dark where the fog of war was never lifted.

import type { ObjectView } from '../../../shared/view.ts';
import type { AppContext } from '../../app.ts';
import { sceneFogOf, type SceneFog } from '../../scene-fog/attach.ts';
import { anchorNow } from '../scene-anchor.ts';
import type { Table3D as Table } from '../stage3d.ts';
import { createLamps, type Lamp } from './lamps.ts';
import type { ObjectLayerCore } from './layer.ts';

/** The highest a flame of a zone burns over its floor, metres. */
const ZONE_FLAME = 0.8;
/** A lamp this little over the floor of its room stands on it (a hearth, a step): its light lies on that floor, metres. */
const SAME_FLOOR = 0.3;

/** A lamp of the scene, with what of it never changes. */
interface SceneLamp { of: AppContext['built']['lamps'][number]; id: string; floor: number; room: Array<[number, number]> | null }

const holds = (ring: ReadonlyArray<readonly [number, number]>, x: number, z: number): boolean => {
  let is = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[j];
    if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) is = !is;
  }
  return is;
};

/** The lamps of the scene that shine by themselves, each with the floor under it and the walls round it. */
function sceneLamps(ctx: AppContext): SceneLamp[] {
  const { lamps = [], rooms = [], origin } = ctx.built;
  return lamps.filter((l) => l.look !== undefined).map((of, i) => {
    const { at } = of;
    let floor = ctx.groundBelow(at, 0, { feet: true })?.y ?? at.y;
    let room: SceneLamp['room'] = null;
    for (const r of rooms) {
      if (r.floor === null || floor < r.floor.y - SAME_FLOOR || floor > r.floor.y + SAME_FLOOR) continue;
      const ring = r.floor.outline.map(([x, z]): [number, number] => [x + origin.x, z + origin.z]);
      if (!holds(ring, at.x, at.z)) continue;
      floor = r.floor.y;
      room = ring;
    }
    return { of, id: `scene:${i}`, floor, room };
  });
}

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
  const own = sceneLamps(ctx);
  let fog: SceneFog | undefined;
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
  const ownLampOf = ({ of, id, floor, room }: SceneLamp): Lamp | null => {
    const at = anchorNow(table, of.at, of.key);
    if (at === null || !ctx.shownAt(at.y) || fog?.unexplored(at)) return null;
    const { color, power, flicker } = of.look!;
    const here = room !== null && holds(room, at.x, at.z) ? { room } : {};
    return { id, at: [at.x, at.y, at.z], floor: floor + at.y - of.at.y, r: of.r, tone: 'fire', color, power, flicker, ...here };
  };
  const gather = (): Lamp[] => [...store.objects().map(lampOf), ...own.map(ownLampOf)].filter((l) => l !== null);
  const start = (): ReturnType<typeof createLamps> => {
    const lit = createLamps(ctx.scene, { ready: own.length > 0, grown: (root) => fog?.dims(root) });
    lit.setLights(ctx.quality?.get().lights ?? true);
    if (ctx.lights?.day?.mix) lit.setTime(ctx.lights.day.mix);
    return lit;
  };
  // the lights of the scene's own lamps are there for the first picture: another number of lights compiles everything again
  if (own.length > 0) lamps = start();
  const offs = [
    ctx.quality?.onChange((s) => {
      lamps?.setLights(s.lights);
      ctx.markDirty();
    }),
    ctx.lights?.day?.onMix((mix) => lamps?.setTime(mix)),
  ];
  /** The page of the game master puts its fog up after the things. */
  const findFog = (): void => {
    fog = sceneFogOf(ctx);
    if (fog === undefined) return;
    offs.push(fog.onChange(() => void (stale = true)));
    fog.dims(lamps!.root);
    stale = true;
  };
  return {
    stale: () => void (stale = true),
    tick(dt, moved) {
      if (stale || (moved && lamps !== null)) {
        stale = false;
        const list = gather();
        if (list.length > 0) lamps ??= start();
        lamps?.set(list);
      }
      if (lamps !== null && fog === undefined) findFog();
      lamps?.setMotion(ctx.state?.motion !== false);
      const eye = ctx.rig?.controls?.target;
      return lamps?.tick(dt, eye?.x ?? 0, eye?.z ?? 0, ctx.rig?.camera) ?? false;
    },
    stats: () => lamps?.stats() ?? { drawn: 0, shining: 0 },
    dispose() {
      for (const off of offs) off?.();
      lamps?.dispose();
      lamps = null;
    },
  };
}
