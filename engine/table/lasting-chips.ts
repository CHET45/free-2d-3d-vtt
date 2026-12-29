// The chips of lasting effects under the figurines on a 3D page: the rows of lasting-rows.ts (common to both clients),
// placed under the feet on drawn frames only.

import * as THREE from 'three';
import { mountLastingRows, type Disc } from './lasting-rows.ts';
import type { Table3D as Table } from './stage3d.ts';
import { tokenLayer } from './tokens/attach.ts';

export interface LastingChips { refresh(): void; dispose(): void }

/** Pixels under the feet the row of chips starts. */
const DROP_PX = 10;

export function attachLastingChips(table: Table): LastingChips {
  const { ctx } = table;
  const rows = mountLastingRows(table, ctx.ui.labelLayer, () => ctx.markDirty());
  const feet = new THREE.Vector3();
  const v = new THREE.Vector3();
  const side = new THREE.Vector3();

  /** The figurines to be seen, a disc about the middle of each: a row on a television lies on no neighbour. */
  const faces = (width: number, height: number): Disc[] => {
    const { camera } = ctx.rig;
    const out: Disc[] = [];
    for (const h of tokenLayer(ctx)?.manager.handles() ?? []) {
      if (!h.visible) continue;
      v.copy(h.anchor('chest', feet)).project(camera);
      if (v.z >= 1) continue;
      side.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(h.radius).add(feet).project(camera);
      out.push({ id: h.id, x: (v.x * 0.5 + 0.5) * width, y: (-v.y * 0.5 + 0.5) * height, r: Math.abs(side.x - v.x) * 0.5 * width });
    }
    return out;
  };

  // a stand-in app of a test may have no frames: the chips are then written and never placed
  const offFrame = ctx.addFrame?.({
    place(width, height) {
      const manager = tokenLayer(ctx)?.manager;
      const camera = ctx.rig.camera;
      rows.place((id) => {
        const h = manager?.handle(id) ?? null;
        // of one without a name here nothing by it tells the place, but to who leads it
        if (h === null || !h.visible || !(manager!.named(id) || table.store.canCast(id))) return null;
        h.feet(feet);
        v.copy(feet).project(camera);
        if (!(v.z < 1 && Math.abs(v.x) <= 1.05 && Math.abs(v.y) <= 1.05)) return null;
        // how wide it stands on the screen: a row steps aside by so much at most
        side.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(h.radius).add(feet).project(camera);
        return [(v.x * 0.5 + 0.5) * width, (-v.y * 0.5 + 0.5) * height + DROP_PX, Math.abs(side.x - v.x) * 0.5 * width];
      }, rows.short ? manager?.plates() : undefined, rows.short ? faces(width, height) : undefined);
    },
    shadows: false,
  }) ?? (() => {});

  return {
    refresh: rows.paint,
    dispose() {
      offFrame();
      rows.dispose();
    },
  };
}
