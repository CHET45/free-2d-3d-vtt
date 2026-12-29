// The storeys of a level (`SceneDef.storeys`) on its page: which of them is looked at, by the state and the buttons of the
// flat maps' floors (engine/floors). All of them stand in the scene from the start, and what is on which its height
// alone says, so a figurine on the stairs of the model comes to the next one by itself, and its player's screen with it.

import * as THREE from 'three';
import { createFloors, type Floors } from '../floors/core.ts';
import { followOwn } from '../floors/follow.ts';
import { mountFloorSwitcher } from '../floors/switcher.ts';
import { lookAtPoint } from '../net/marks.ts';
import { onTv } from '../net/player-key.ts';
import type { Table3D } from '../table/stage3d.ts';
import { veilOf } from './veil.ts';
import { walkedOf } from './walked.ts';
import type { LevelFloor, LevelPage } from '../../shared/level.ts';

/** Once per page; null: the level is one storey. */
export function mountLevelFloors(table: Table3D, { level }: Pick<LevelPage, 'level'>): Floors | null {
  const { ctx, store } = table;
  if (!level.floors) return null;
  const [ground, ...over]: LevelFloor[] = level.floors;
  const floors = createFloors({ places: [], image: '' }, ground.name);
  const heightOf = (i: number): number => ctx.built.levels[i].def.y;
  floors.take({
    ...(ground.name ? { ground: ground.name } : {}),
    floors: over.map((f, i) => ({ id: f.id, name: f.name ?? '', y: heightOf(i + 1), places: [], image: '', picture: { w: 0, h: 0 } })),
  });
  // where the figurines enter
  floors.show(floors.of(ctx.spawnPoint().y));
  const buttons = mountFloorSwitcher(ctx.ui.hud, floors, ctx.input, { held: () => ctx.rig.isLocked() || ctx.input.dragging() });
  const veil = veilOf(level.floors.map((_, i) => heightOf(i)), (p) => ctx.groundBelow(p, 0));
  ctx.storeys.lead({
    go(i) {
      if (!ctx.input.dragging()) floors.show(i);
    },
    // the model itself hides what stands under its floors, but for what is drawn over it, and ends where it ends
    covered: () => false,
    veiled: (p) => veil(p, ctx.rig.camera.position, floors.at()),
    floorEnd: () => Infinity,
    walkedAt: walkedOf(ctx).heightAt,
  });
  const look = (): void => ctx.storeys.show(floors.at());
  floors.onChange(look);
  look();
  if (table.role !== 'gm' && !onTv()) {
    followOwn(table, floors, (p) => {
      if (!ctx.rig.isLocked()) lookAtPoint(ctx, new THREE.Vector3(...p), false);
    });
  }
  store.wire.on('mark', (m: { p: readonly number[] }) => buttons.hint(floors.of(m.p[1])));
  return floors;
}
