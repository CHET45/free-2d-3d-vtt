// Which object is under a screen point: the batches by the ranges of their faces, the objects drawn alone, the props
// of the scene file through the face pick, and the debris; and the tip that names it.

import * as THREE from 'three';
import type { Id } from '../../../shared/model.ts';
import type { FaceHit, ScenePieces } from '../../scene-pieces.ts';
import type { Batches } from './batch.ts';
import type { ObjectHit } from './types.ts';
import { t } from '../../../shared/i18n.ts';

/** How much nearer the face of the scene must be than the object to stand in front of it. */
const FRONT_EPS = 1e-3;
/** Where a debris hit lies when the face pick found nothing under it. */
const GROUND = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

/** The key of a prop of the scene file (a thing) a face belongs to: merged by its range, lifted by its group. */
export function pieceOfFace(face: FaceHit, pieces: Pick<ScenePieces, 'pieceAt' | 'get'>): Id | null {
  const merged = pieces.pieceAt(face.object, face.faceIndex);
  if (merged !== null) return merged;
  for (let o: THREE.Object3D | null = face.object; o; o = o.parent) {
    if (!o.name.startsWith('piece-')) continue;
    const key = o.name.slice('piece-'.length);
    const kind = pieces.get(key)?.kind;
    return kind === 'thing' ? key : null;
  }
  return null;
}

const shown = (o: THREE.Object3D): boolean => {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
};

/** The object an intersection names: a batch by its ranges, anything else by the `objectId` of itself or a parent. */
export function ownerOf(hit: THREE.Intersection, batches: Pick<Batches, 'ownerAt'>): Id | null {
  if (hit.faceIndex != null) {
    const id = batches.ownerAt(hit.object, hit.faceIndex);
    if (id !== null) return id;
  }
  for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
    const id = o.userData.objectId;
    if (typeof id === 'string') return id;
  }
  return null;
}

export interface PickInput {
  /** Aimed through the screen point. */
  raycaster: THREE.Raycaster;
  /** Batch meshes and groups of objects drawn alone; only the visible ones count. */
  targets: readonly THREE.Object3D[];
  batches: Pick<Batches, 'ownerAt'>;
  /** The face pick of the app at the same point. */
  face: FaceHit | null;
  pieces: Pick<ScenePieces, 'pieceAt' | 'get'>;
  /** A wreck piece under the ray; asked when no object is hit, before the props and the faces of the scene. */
  debris(ray: THREE.Ray): Id | null;
}

/** The front-most object: the nearer of an object hit and a prop of the scene, a nearer face of the scene hiding an object behind it; without an object hit, debris before the props. */
export function pickAt(i: PickInput): ObjectHit | null {
  const visible = i.targets.filter(shown);
  let best: ObjectHit | null = null;
  let bestDist = Infinity;
  for (const hit of i.raycaster.intersectObjects(visible, true)) {
    if (!shown(hit.object)) continue;
    const id = ownerOf(hit, i.batches);
    if (id === null) continue;
    const normal = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
    best = { id, point: hit.point.clone(), normal };
    bestDist = hit.distance;
    break;
  }
  const face = i.face !== null && i.raycaster.ray.origin.distanceTo(i.face.point) < bestDist - FRONT_EPS ? i.face : null;
  if (best && !face) return best;
  if (!best) {
    // the face pick finds the floor or the prop the rubble lies on, so rubble comes first, and that face stands in for its point
    const id = i.debris(i.raycaster.ray);
    if (id !== null) {
      if (face) return { id, point: face.point.clone(), normal: face.normal.clone() };
      const point = i.raycaster.ray.intersectPlane(GROUND, new THREE.Vector3()) ?? i.raycaster.ray.at(1, new THREE.Vector3());
      return { id, point, normal: new THREE.Vector3(0, 1, 0) };
    }
  }
  if (!face) return null;
  const key = pieceOfFace(face, i.pieces);
  return key !== null ? { id: key, point: face.point.clone(), normal: face.normal.clone() } : null;
}

export interface TipFacts {
  name: string;
  wear: 0 | 1 | 2;
  destroyed: boolean;
  /** The view says `hidden`: only the game master's page knows it. */
  hidden: boolean;
  /** A model drawn as its stand-in: it failed to load, or the page's budget for models is spent. */
  model: 'failed' | 'over' | null;
}

/** «{название}», with the state, the reason of a stand-in and « · скрыт» appended. */
export function hoverTip(f: TipFacts): string {
  let tip = f.name;
  if (f.destroyed) tip += t(' · разрушено');
  else if (f.wear > 0) tip += t(' · повреждено');
  if (f.model === 'failed') tip += t(' · модель не загрузилась');
  else if (f.model === 'over') tip += t(' · упрощено');
  if (f.hidden) tip += t(' · скрыт');
  return tip;
}
