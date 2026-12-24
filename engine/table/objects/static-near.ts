// The triangles of what stands still inside a box, world metres, for the physics of a break: the scene as it is built,
// without what is away, and the solid things of the table.

import * as THREE from 'three';
import type { Id } from '../../../shared/model.ts';
import type { AppContext } from '../../app.ts';
import type { Bodies } from './bodies.ts';
import type { Groups } from './groups.ts';
import type { Props } from './props.ts';

export interface StillHost { ctx: AppContext; groups: Groups; props: Props; bodies: Bodies }

/** `ObjectsLayer.staticNear`. */
export function staticNear({ ctx, groups, props, bodies }: StillHost, box: THREE.Box3, q: { hidden: boolean; without?: readonly Id[] }): Float32Array {
  const without = new Set(q.without ?? []);
  const out: number[] = [];
  const skip = new Set<THREE.Object3D>([...groups.all(), ...props.lifted((key, ghost) => without.has(key) || (!q.hidden && ghost))]);
  const named = new Set([...without].flatMap((k) => [`piece-${k}`, `piece-${k}-upper`, `surface-${k}`]));
  const partsOf = new Map<THREE.Object3D, Array<{ start: number; count: number; tag: string | null }>>();
  for (const b of ctx.built.batches) {
    for (const p of b.parts) {
      let list = partsOf.get(p.mesh);
      if (!list) partsOf.set(p.mesh, (list = []));
      list.push(p);
    }
  }
  for (const list of partsOf.values()) list.sort((a, b) => a.start - b.start);
  const leftOut = (mesh: THREE.Object3D, vertex: number, face: number): boolean => {
    if (without.size === 0) return false;
    const list = partsOf.get(mesh);
    if (!list) return false;
    let lo = 0;
    let hi = list.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const p = list[mid];
      if (vertex < p.start) hi = mid - 1;
      else if (vertex >= p.start + p.count) lo = mid + 1;
      else {
        if (p.tag !== null) return without.has(p.tag.replace(/#f\d+$/, ''));
        const claimed = ctx.pieces.pieceAt(mesh, face);
        return claimed !== null && without.has(claimed);
      }
    }
    return false;
  };
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const tri = new THREE.Box3();
  const push = () => {
    if (a.equals(b) && b.equals(c)) return;
    tri.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c);
    if (!tri.intersectsBox(box)) return;
    out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };
  const walk = (obj: THREE.Object3D) => {
    if (skip.has(obj) || named.has(obj.name)) return;
    if (obj instanceof THREE.Mesh && !ctx.built.skip.includes(obj)) {
      const mat = obj.material as THREE.Material | THREE.Material[];
      const visible = Array.isArray(mat) ? mat.some((m) => m.visible) : mat.visible;
      const pos = obj.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (visible && pos) {
        obj.updateWorldMatrix(true, false);
        const index = obj.geometry.index;
        const n = index ? index.count : pos.count;
        for (let i = 0; i + 2 < n; i += 3) {
          const ia = index ? index.getX(i) : i;
          const ib = index ? index.getX(i + 1) : i + 1;
          const ic = index ? index.getX(i + 2) : i + 2;
          if (leftOut(obj, ia, i / 3)) continue;
          a.fromBufferAttribute(pos, ia).applyMatrix4(obj.matrixWorld);
          b.fromBufferAttribute(pos, ib).applyMatrix4(obj.matrixWorld);
          c.fromBufferAttribute(pos, ic).applyMatrix4(obj.matrixWorld);
          push();
        }
      }
    }
    for (const child of obj.children) walk(child);
  };
  for (const l of ctx.built.levels) walk(l.group);
  walk(ctx.built.scenery);
  for (const { meshes, matrix: m } of bodies.standing({ hidden: q.hidden, without })) {
    for (const mesh of meshes) {
      const pos = mesh.geometry.getAttribute('position');
      for (let i = 0; i + 2 < pos.count; i += 3) {
        a.fromBufferAttribute(pos, i).applyMatrix4(m);
        b.fromBufferAttribute(pos, i + 1).applyMatrix4(m);
        c.fromBufferAttribute(pos, i + 2).applyMatrix4(m);
        push();
      }
    }
  }
  return new Float32Array(out);
}
