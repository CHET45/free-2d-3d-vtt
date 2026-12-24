// A translucent copy of a body, for placing, dragging and the tools.

import * as THREE from 'three';
import type { ObjectBody } from '../../../shared/model.ts';
import { areaOutline } from '../../../shared/objects/zones.ts';
import { GHOST_OPACITY } from './batch.ts';
import { MARK_LIFT } from './ground.ts';
import { buildShape } from './shapes.ts';

/** The caller adds, moves and disposes it. `weak`: as this device draws the thing itself. */
export function ghostOf(body: Extract<ObjectBody, { kind: 'shape' | 'zone' }>, weak: boolean): { object: THREE.Object3D; dispose(): void } {
  const group = new THREE.Group();
  group.name = 'object-ghost';
  const geometries: THREE.BufferGeometry[] = [];
  const material = new THREE.MeshBasicMaterial({ vertexColors: body.kind === 'shape', transparent: true, opacity: GHOST_OPACITY, depthWrite: false });
  if (body.kind === 'shape') {
    for (const m of buildShape(body.shape, { weak })) {
      geometries.push(m.geometry);
      group.add(new THREE.Mesh(m.geometry, material));
    }
  } else {
    material.color.set(body.color);
    material.side = THREE.DoubleSide;
    const ring = areaOutline(body.area);
    const flat = new THREE.ShapeGeometry(new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z))));
    flat.rotateX(-Math.PI / 2);
    flat.translate(0, MARK_LIFT, 0);
    geometries.push(flat);
    group.add(new THREE.Mesh(flat, material));
  }
  return {
    object: group,
    dispose() {
      group.removeFromParent();
      for (const g of geometries) g.dispose();
      material.dispose();
    },
  };
}
