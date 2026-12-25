// Where a point the scene declared inside a thing (`b.lamp`, `b.sound` within `b.object`) is now: the thing may stand as
// built, be moved, swung or carried by the table, or not be there for this viewer at all.

import * as THREE from 'three';
import type { Table3D } from './stage3d.ts';

/** Its world point, a fresh vector; null while its thing is hidden, broken or gone. `at`: as built, `key`: the thing. */
export function anchorNow({ ctx, store }: Pick<Table3D, 'ctx' | 'store'>, at: THREE.Vector3, key: string | null): THREE.Vector3 | null {
  if (key === null) return at.clone();
  const v = store.object(key);
  if (v && (v.view === 'absent' || v.wreck !== null || (v.view === 'gm' && (v.hidden || v.gone)))) return null;
  const state = ctx.pieces.state(key);
  if (state === 'hidden') return null;
  if (state === 'merged') return at.clone();
  const piece = ctx.pieces.get(key);
  // a lifted piece gives the same groups again; their frame is the piece's own, from its pivot
  const group = ctx.pieces.lift(key)?.group;
  if (!piece || !group) return at.clone();
  group.updateWorldMatrix(true, false);
  return at.clone().sub(piece.pivot).applyMatrix4(group.matrixWorld);
}
