// The footprints of one object as this page holds it, as if it were solid: what the layer's `footprint` answers and
// what the blocking builds its list from, so the two never disagree. Rotation as three's `rotation.y`.

import type { Id, Vec3 } from '../../../shared/model.ts';
import { partBlockers, shapeBlockers, sideBlockers, zoneBlockers } from '../../../shared/objects/blockers.ts';
import { restPose } from '../../../shared/objects/mech.ts';
import { objectPoseAt } from '../../../shared/objects/carry.ts';
import type { CarryRead } from '../../../shared/objects/carry.ts';
import { motionRuns, poseAt } from '../../../shared/objects/motion.ts';
import type { Blocker, SideShape } from '../../../shared/objects/blockers.ts';
import type { ObjectView } from '../../../shared/view.ts';
import type { RoomSide, ScenePieces } from '../../scene-pieces.ts';

/** A side of a room as the collision rule reads it. */
export function sideShapeOf(side: RoomSide): SideShape {
  return {
    origin: [side.origin.x, side.origin.y, side.origin.z],
    ry: side.ry,
    len: side.len,
    height: side.height,
    t: side.t,
    openings: side.openings.map((o) => ({ ...o })),
  };
}

/** The side of a room under this key, or null. */
export function sideOf(pieces: Pick<ScenePieces, 'rooms'>, key: string): RoomSide | null {
  for (const r of pieces.rooms()) for (const s of r.sides) if (s.key === key) return s;
  return null;
}

/**
 * The view standing where its timed move has it at the server moment `now`, or, carried, where its carrier has it
 * then (`carry` given); the view itself when nothing runs.
 */
function posedAt<V extends Extract<ObjectView, { p: Vec3 }>>(view: V, now: number | undefined, carry?: CarryRead): V {
  if (now !== undefined && carry !== undefined && view.carrier !== undefined) {
    const at = objectPoseAt(carry, view, now);
    return at === null ? view : { ...view, p: at.p, ry: at.ry };
  }
  if (now === undefined || !motionRuns(view.motion, now)) return view;
  const at = poseAt(view, now);
  return { ...view, p: at.p, ry: at.ry };
}

/**
 * The footprints of the object `id` as if it were solid, hidden, destroyed or not, a mechanism in its end state: `view` is what the store holds for
 * it (undefined: no record, a piece of the page's own build). `now`: a server moment; an object whose timed move runs
 * then stands where the move has it (before its start, at the start). Without `now`, every object stands at its end. A shape and a zone follow their pose; a piece of kind
 * thing the footprints of its parts moved by its displacement; a side of a room its solid,
 * in place; a floor nothing. A record of a piece that does not fit its key in this build counts as no record (4.3),
 * and an absent view gives the piece as built.
 */
export function footprintOf(id: Id, view: ObjectView | undefined, pieces: Pick<ScenePieces, 'get' | 'rooms' | 'fits'>, now?: number, carry?: CarryRead): Blocker[] {
  if (view && view.view !== 'absent') {
    const v = posedAt(view, now, carry);
    if (v.body.kind === 'zone') return zoneBlockers(id, v.body, v.p, v.ry, v.s);
    if (v.body.kind === 'shape') {
      const at = restPose(v);
      return shapeBlockers(id, v.body.shape, at.p, at.ry, at.s, v.walk);
    }
  }
  if (view && view.body.kind !== 'piece') return [];
  const piece = pieces.get(id);
  if (!piece) return [];
  const record = view && pieces.fits(id, view.body) && view.view !== 'absent' ? view : null;
  if (piece.kind === 'floor') return [];
  if (piece.kind === 'wall') {
    const side = sideOf(pieces, id);
    return side ? sideBlockers(id, sideShapeOf(side)) : [];
  }
  const pivot: Vec3 = [piece.pivot.x, piece.pivot.y, piece.pivot.z];
  const walk = record ? record.walk : (piece.def?.walk ?? false);
  // a mechanism stands as its end state puts it: an open door aside, a raised gate up
  const at = record ? restPose(posedAt(record, now, carry)) : { p: [0, 0, 0] as Vec3, ry: 0, s: 1 };
  return partBlockers(id, piece.parts.map((x) => x.foot), pivot, at.p, at.ry, at.s, walk);
}
