// The thing under a point of the page: by what is drawn of it, and small things in a hand by a little more than that.

import * as THREE from 'three';
import type { Id } from '../../../shared/model.ts';
import type { Table3D as Table } from '../stage3d.ts';
import type { Batches } from './batch.ts';
import type { Bodies } from './bodies.ts';
import { pickAt } from './pick.ts';
import { isSeen } from './pose.ts';
import { handPicked } from './traits/jjk/held.ts';
import type { ObjectHit } from './types.ts';

export interface PickerHost {
  table: Table;
  batches: Batches;
  bodies: Bodies;
  /** The box of a thing as drawn now, world metres. */
  boxOf(id: Id): THREE.Box3 | null;
  /** The debris a ray meets. */
  debris(ray: THREE.Ray): Id | null;
}

/** `ObjectsLayer.pick`. */
export function createPicker({ table: { ctx, store }, batches, bodies, boxOf, debris }: PickerHost): (clientX: number, clientY: number) => ObjectHit | null {
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  return (clientX, clientY) => {
    const rect = ctx.renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, ctx.rig.camera);
    raycaster.camera = ctx.rig.camera;
    const targets: THREE.Object3D[] = [...batches.meshes(), ...bodies.alone()];
    // only what this ray asks: the objects moved since the last frame, not the whole scene on every pointer move
    for (const t of targets) t.updateWorldMatrix(true, true);
    const face = ctx.pickFace(clientX, clientY);
    const exact = pickAt({
      raycaster,
      targets,
      batches,
      face,
      pieces: ctx.pieces,
      debris,
    });
    const exactView = exact === null ? undefined : store.object(exact.id);
    if (exactView !== undefined && exactView.view !== 'absent' && handPicked(exactView)) return exact;
    // Small shared props remain easy to select in a holder's hand: the visible ball gets at least a 12 px radius.
    // This only widens interaction, never its support or collision geometry, and never reaches through a nearer wall.
    let near: ObjectHit | null = null;
    let distance = Infinity;
    for (const v of store.objects()) {
      if (!isSeen(v) || !handPicked(v) || v.wreck !== null) continue;
      const box = boxOf(v.id);
      if (box === null || box.isEmpty()) continue;
      const center = box.getCenter(new THREE.Vector3());
      if (!ctx.shownAt(center.y)) continue;
      const radius = Math.max(0.2, box.getSize(new THREE.Vector3()).length() / 2);
      const projected = center.clone().project(ctx.rig.camera);
      if (projected.z < -1 || projected.z > 1) continue;
      const edge = center.clone().add(new THREE.Vector3(radius, 0, 0)).project(ctx.rig.camera);
      const pixels = Math.max(12, Math.abs(edge.x - projected.x) * rect.width / 2);
      if (Math.hypot(clientX - (rect.left + (projected.x + 1) * rect.width / 2), clientY - (rect.top + (1 - projected.y) * rect.height / 2)) > pixels) continue;
      const d = center.distanceTo(raycaster.ray.origin);
      if (face && face.point.distanceTo(raycaster.ray.origin) < d - radius) continue;
      if (exact && exact.point.distanceTo(raycaster.ray.origin) < d - radius) continue;
      if (d >= distance) continue;
      distance = d;
      near = { id: v.id, point: center, normal: raycaster.ray.direction.clone().negate() };
    }
    return near ?? exact;
  };
}
