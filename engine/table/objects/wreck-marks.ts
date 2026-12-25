// The marks of things destroyed without debris: their footprints, dark on the ground.

import * as THREE from 'three';
import type { Id } from '../../../shared/model.ts';
import type { ObjectView } from '../../../shared/view.ts';
import type { AppContext } from '../../app.ts';
import { footprintOf } from './footprints.ts';
import { flatGeometry, MARK_LIFT, outlinesOf } from './ground.ts';

const MARK_OPACITY = 0.6;
const MARK_COLOR = 0x3a332c;

export interface Marks {
  /** The mark of a thing as the view has it; none unless `wanted`. */
  sync(id: Id, v: ObjectView | undefined, wanted: boolean): void;
  drop(id: Id): void;
  /** Only the marks of these stay. */
  keep(ids: ReadonlySet<Id>): void;
  /** After a level switch. */
  refresh(): void;
  dispose(): void;
}

/** `cracks`: a painted pattern over them. `root`: the group they lie in, at the scene's origin. */
export function createMarks(ctx: AppContext, root: THREE.Group, cracks: THREE.Texture | null): Marks {
  const marks = new Map<Id, { key: string; mesh: THREE.Mesh }>();
  const material = new THREE.MeshBasicMaterial({ color: MARK_COLOR, transparent: true, opacity: MARK_OPACITY, depthWrite: false });
  if (cracks) {
    const map = cracks.clone();
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.needsUpdate = true;
    material.map = map;
  }
  const drop = (id: Id) => {
    const m = marks.get(id);
    if (!m) return;
    m.mesh.removeFromParent();
    m.mesh.geometry.dispose();
    marks.delete(id);
    // flat on the ground: it casts nothing
    ctx.redraw();
  };
  return {
    drop,
    sync(id, v, wanted) {
      if (!wanted) return drop(id);
      const list = footprintOf(id, v, ctx.pieces);
      if (!list.length) return drop(id);
      const y = Math.min(...list.map((b) => b.y0)) + MARK_LIFT;
      const key = JSON.stringify(list);
      const was = marks.get(id);
      if (was && was.key === key) return;
      drop(id);
      const mesh = new THREE.Mesh(flatGeometry(outlinesOf(list), y, ctx.built.origin), material);
      mesh.name = `object-mark-${id}`;
      mesh.renderOrder = 1;
      mesh.userData.markY = y;
      mesh.visible = ctx.shownAt(y);
      root.add(mesh);
      marks.set(id, { key, mesh });
      ctx.redraw();
    },
    keep(ids) {
      for (const id of [...marks.keys()]) if (!ids.has(id)) drop(id);
    },
    refresh() {
      for (const m of marks.values()) m.mesh.visible = ctx.shownAt(m.mesh.userData.markY as number);
    },
    dispose() {
      for (const id of [...marks.keys()]) drop(id);
      material.map?.dispose();
      material.dispose();
    },
  };
}
