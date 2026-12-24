// Flat shapes on the ground: the outlines of footprints and what lies along them.

import * as THREE from 'three';
import type { Vec2 } from '../../../shared/model.ts';
import type { Blocker } from '../../../shared/objects/blockers.ts';

/** Metres above its floor a flat mark lies. */
export const MARK_LIFT = 0.02;

/** Ground [x, z] outlines of footprints, as the rule turns them. */
export function outlinesOf(list: readonly Blocker[]): Vec2[][] {
  return list.map((b) => {
    if (b.kind === 'poly') return b.pts.map(([x, z]): Vec2 => [x, z]);
    if (b.kind === 'disc') return Array.from({ length: 32 }, (_, i): Vec2 => [b.c[0] + b.r * Math.cos((i / 32) * Math.PI * 2), b.c[1] + b.r * Math.sin((i / 32) * Math.PI * 2)]);
    const c = Math.cos(b.ry);
    const s = Math.sin(b.ry);
    return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([u, v]): Vec2 => {
      const x = u * b.half[0];
      const z = v * b.half[1];
      return [b.c[0] + x * c + z * s, b.c[1] - x * s + z * c];
    });
  });
}

/** Flat polygons on the ground of the world, lying at `y`, in the frame of a group at `origin`. */
export function flatGeometry(rings: readonly Vec2[][], y: number, origin: THREE.Vector3): THREE.BufferGeometry {
  const parts = rings.filter((r) => r.length >= 3).map((ring) => {
    const g = new THREE.ShapeGeometry(new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x - origin.x, -(z - origin.z)))));
    g.rotateX(-Math.PI / 2);
    g.translate(0, y - origin.y, 0);
    return g.index !== null ? g.toNonIndexed() : g;
  });
  const total = parts.reduce((s, g) => s + g.getAttribute('position').count, 0);
  const pos = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let o = 0;
  for (const g of parts) {
    pos.set(g.getAttribute('position').array as Float32Array, o * 3);
    uv.set(g.getAttribute('uv').array as Float32Array, o * 2);
    o += g.getAttribute('position').count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeVertexNormals();
  return out;
}
