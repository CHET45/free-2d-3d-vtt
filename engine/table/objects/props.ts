// The things and walls of the scene file on this page: a piece lies in the merged meshes of the scene until its record
// moves, wears, hides or swings it; then it is lifted out of them, or not drawn at all.

import * as THREE from 'three';
import type { Id } from '../../../shared/model.ts';
import type { MechOffset } from '../../../shared/objects/mech.ts';
import type { ObjectView } from '../../../shared/view.ts';
import type { AppContext } from '../../app.ts';
import type { Lifted } from '../../scene-pieces.ts';
import type { Moves } from './moves.ts';
import { isIdentity, isSeen, mechanismOf, mechMatrix, UP, type Pose } from './pose.ts';
import { restyle, unstyle, type Restyle } from './restyle.ts';
import type { Marks } from './wreck-marks.ts';

interface PieceState extends Restyle {
  key: Id;
  look: string;
  lifted: Lifted | null;
  base: THREE.Vector3 | null;
  ghost: boolean;
}

export type Props = ReturnType<typeof createProps>;

export function createProps(ctx: AppContext, moves: Moves, marks: Pick<Marks, 'sync'>) {
  const pieceStates = new Map<Id, PieceState>();
  const pieceState = (key: Id): PieceState => {
    let st = pieceStates.get(key);
    if (!st) {
      st = { key, look: '', lifted: null, base: null, ghost: false, originals: new Map(), clones: [] };
      pieceStates.set(key, st);
    }
    return st;
  };
  /** A lifted piece casts into the moving map: gone or changed, that map alone is drawn anew. The merged meshes tell of themselves (scene-pieces.ts). */
  const liftedChanged = () => ctx.markShadows();
  const settlePiece = (st: PieceState) => {
    if (st.lifted) liftedChanged();
    unstyle(st);
    if (ctx.pieces.state(st.key) !== 'merged') ctx.pieces.settle(st.key);
    st.lifted = null;
    st.base = null;
    st.look = '';
    st.ghost = false;
  };
  const hidePiece = (st: PieceState) => {
    if (st.lifted) liftedChanged();
    unstyle(st);
    if (ctx.pieces.state(st.key) !== 'hidden') ctx.pieces.hide(st.key);
    st.lifted = null;
    st.base = null;
    st.look = '';
    st.ghost = false;
  };
  const at = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), scale: new THREE.Vector3() };
  const liftPiece = (st: PieceState, ghost: boolean, wear: 0 | 1 | 2, pose: Pose | null, mech: MechOffset | null = null) => {
    const noShadow = ctx.device.weak && !ctx.state.quality;
    const look = `${ghost}|${wear}|${noShadow}`;
    const lifted = st.lifted && ctx.pieces.state(st.key) === 'lifted' ? st.lifted : ctx.pieces.lift(st.key);
    if (!lifted) return;
    const fresh = st.lifted !== lifted;
    if (fresh) {
      unstyle(st);
      st.base = lifted.group.position.clone();
    }
    st.lifted = lifted;
    st.ghost = ghost;
    const base = st.base ?? lifted.group.position;
    // the group's frame is the piece's own, from its pivot: the displacement of the record, then the mechanism inside it
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(base.x + (pose?.p[0] ?? 0), base.y + (pose?.p[1] ?? 0), base.z + (pose?.p[2] ?? 0)),
      new THREE.Quaternion().setFromAxisAngle(UP, pose?.ry ?? 0),
      new THREE.Vector3().setScalar(pose?.s ?? 1),
    );
    if (mech) m.multiply(mechMatrix(mech));
    const { position, quaternion, scale } = lifted.group;
    m.decompose(at.position, at.quaternion, at.scale);
    if (fresh || !position.equals(at.position) || !quaternion.equals(at.quaternion) || !scale.equals(at.scale)) {
      position.copy(at.position);
      quaternion.copy(at.quaternion);
      scale.copy(at.scale);
      liftedChanged();
    }
    if (!fresh && st.look === look) return;
    st.look = look;
    liftedChanged();
    restyle(st, [lifted.group, lifted.upper], ghost, wear, noShadow);
  };
  const forgetPiece = (key: Id) => {
    const st = pieceStates.get(key);
    moves.drop(key);
    if (!st) return;
    settlePiece(st);
    pieceStates.delete(key);
  };

  return {
    has: (id: Id): boolean => pieceStates.has(id),
    /** A piece as the store holds it now. */
    sync(v: ObjectView): void {
      // out of the moving set first: every early return below (orphan, absent, gone, destroyed) leaves it out, and only
      // `track` at the end puts back a piece whose move or swing still runs
      moves.drop(v.id);
      const st = pieceState(v.id);
      const piece = ctx.pieces.get(v.id);
      if (!piece || !ctx.pieces.fits(v.id, v.body)) {
        // an orphan: whatever this page did to the piece is undone, and nothing more is done
        settlePiece(st);
        marks.sync(v.id, v, false);
        return;
      }
      const surface = piece.kind === 'wall' || piece.kind === 'floor';
      if (!isSeen(v)) {
        hidePiece(st);
        marks.sync(v.id, v, false);
        return;
      }
      const ghost = v.view === 'gm' && v.hidden;
      const gone = v.view === 'gm' && v.gone;
      if (gone || v.wreck !== null) {
        hidePiece(st);
        marks.sync(v.id, v, !gone && v.wreck !== null && v.wreck.pieces.length === 0);
        return;
      }
      marks.sync(v.id, v, false);
      moves.track(v.id, surface ? null : v);
      const at = moves.pose(v);
      const moved = !surface && (at.p[0] !== 0 || at.p[1] !== 0 || at.p[2] !== 0 || at.ry !== 0 || at.s !== 1 || moves.travels(v));
      const mech = surface ? null : mechanismOf(v);
      const off = mech ? moves.offset(mech) : null;
      const away = off !== null && (!isIdentity(off) || moves.swings(mech));
      if (ghost || v.wear > 0 || moved || away) liftPiece(st, ghost, v.wear, moved ? at : null, away ? off : null);
      else settlePiece(st);
    },
    /** Its record is gone: the piece is again as the scene built it. */
    forget: forgetPiece,
    /** Only these have a record: every other piece is again as the scene built it. */
    keep(ids: ReadonlySet<Id>): void {
      for (const id of [...pieceStates.keys()]) if (!ids.has(id)) forgetPiece(id);
    },
    /** Box of a piece while it is lifted, world metres. */
    liftedBox(id: Id): THREE.Box3 | null {
      const lifted = pieceStates.get(id)?.lifted;
      if (!lifted) return null;
      lifted.group.updateWorldMatrix(true, true);
      const box = new THREE.Box3().setFromObject(lifted.group);
      if (lifted.upper) box.union(new THREE.Box3().setFromObject(lifted.upper));
      return box.isEmpty() ? null : box;
    },
    /** The groups of the lifted pieces that `of` names; `ghost`: the players do not see it. */
    lifted(of: (key: Id, ghost: boolean) => boolean): THREE.Object3D[] {
      return [...pieceStates.values()].flatMap((st) => (st.lifted && of(st.key, st.ghost) ? [st.lifted.group, ...(st.lifted.upper ? [st.lifted.upper] : [])] : []));
    },
    clear(): void {
      for (const key of [...pieceStates.keys()]) forgetPiece(key);
    },
  };
}
