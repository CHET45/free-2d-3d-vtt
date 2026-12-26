// engine/core/ray-tree.ts
// A bounding-volume tree over the triangles of one big static mesh (a merged batch), so a ray tests only the
// triangles in the boxes it crosses instead of every triangle of the mesh. `accelerate(mesh)` builds it once, from the
// geometry as it is then, and gives the mesh a `raycast` with the same intersections as three's `Mesh.raycast`
// (distance, point, face, faceIndex, uv, normal, barycoord), in another order (the raycaster sorts them).
//
// The boxes are those of the triangles as built. A triangle moved later must stay inside them or become degenerate
// (scene-pieces collapses a hidden part's range onto one vertex: such a triangle is never hit) until it is moved back.
// A geometry with groups, morph targets, a draw range or another vertex count keeps three's own raycast.

import * as THREE from 'three';
import { drain } from './steps.ts';

/** Triangles per leaf at most. */
const LEAF = 8;
/** Triangles gone through in one step. */
const EACH = 32_768;

export interface RayTree {
  /** Per node: min x, y, z, max x, y, z. */
  bounds: Float32Array;
  /** Per node: [first, count, 0] of a leaf in `tris` (count > 0), [left, right, 0]… of an inner node: see `leaf`. */
  nodes: Uint32Array;
  /** Per node: 1 for a leaf. */
  leaf: Uint8Array;
  /** Triangle numbers in leaf order. */
  tris: Uint32Array;
  /** Triangles in the tree. */
  count: number;
}

/** Builds the tree of a geometry's triangles (indexed or not), splitting at the middle of the centroids' longest side. */
export function buildRayTree(geometry: THREE.BufferGeometry): RayTree {
  return drain(rayTreeSteps(geometry));
}

/** buildRayTree in steps (engine/core/steps.ts). */
export function* rayTreeSteps(geometry: THREE.BufferGeometry): Generator<void, RayTree, void> {
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const index = geometry.index;
  const n = Math.floor((index ? index.count : pos.count) / 3);
  // per triangle: its box and centroid
  const tb = new Float32Array(n * 6);
  const cen = new Float32Array(n * 3);
  for (let t = 0; t < n; t++) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let k = 0; k < 3; k++) {
      const v = index ? index.getX(t * 3 + k) : t * 3 + k;
      const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    const o = t * 6;
    tb[o] = x0; tb[o + 1] = y0; tb[o + 2] = z0; tb[o + 3] = x1; tb[o + 4] = y1; tb[o + 5] = z1;
    cen[t * 3] = (x0 + x1) / 2;
    cen[t * 3 + 1] = (y0 + y1) / 2;
    cen[t * 3 + 2] = (z0 + z1) / 2;
    if (t % EACH === EACH - 1) yield;
  }
  const tris = new Uint32Array(n);
  for (let t = 0; t < n; t++) tris[t] = t;
  // a binary tree with leaves of at least one triangle has fewer than 2n nodes
  const most = Math.max(1, 2 * n);
  const bounds = new Float32Array(most * 6);
  const nodes = new Uint32Array(most * 2);
  const leaf = new Uint8Array(most);
  let size = 0;
  const stack: number[] = [];
  if (n > 0) stack.push(size++, 0, n);
  let passed = 0;
  while (stack.length) {
    const count = stack.pop() as number;
    const first = stack.pop() as number;
    const node = stack.pop() as number;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    let cx0 = Infinity, cy0 = Infinity, cz0 = Infinity, cx1 = -Infinity, cy1 = -Infinity, cz1 = -Infinity;
    for (let i = first; i < first + count; i++) {
      const t = tris[i];
      const o = t * 6;
      if (tb[o] < x0) x0 = tb[o];
      if (tb[o + 1] < y0) y0 = tb[o + 1];
      if (tb[o + 2] < z0) z0 = tb[o + 2];
      if (tb[o + 3] > x1) x1 = tb[o + 3];
      if (tb[o + 4] > y1) y1 = tb[o + 4];
      if (tb[o + 5] > z1) z1 = tb[o + 5];
      const c = t * 3;
      if (cen[c] < cx0) cx0 = cen[c];
      if (cen[c] > cx1) cx1 = cen[c];
      if (cen[c + 1] < cy0) cy0 = cen[c + 1];
      if (cen[c + 1] > cy1) cy1 = cen[c + 1];
      if (cen[c + 2] < cz0) cz0 = cen[c + 2];
      if (cen[c + 2] > cz1) cz1 = cen[c + 2];
      if (++passed % EACH === 0) yield;
    }
    const b = node * 6;
    bounds[b] = x0; bounds[b + 1] = y0; bounds[b + 2] = z0; bounds[b + 3] = x1; bounds[b + 4] = y1; bounds[b + 5] = z1;
    if (count <= LEAF) {
      leaf[node] = 1;
      nodes[node * 2] = first;
      nodes[node * 2 + 1] = count;
      continue;
    }
    const sx = cx1 - cx0, sy = cy1 - cy0, sz = cz1 - cz0;
    const axis = sx >= sy && sx >= sz ? 0 : sy >= sz ? 1 : 2;
    const mid = axis === 0 ? (cx0 + cx1) / 2 : axis === 1 ? (cy0 + cy1) / 2 : (cz0 + cz1) / 2;
    let i = first;
    let j = first + count - 1;
    while (i <= j) {
      if (cen[tris[i] * 3 + axis] < mid) i++;
      else {
        const s = tris[i];
        tris[i] = tris[j];
        tris[j] = s;
        j--;
      }
      if (++passed % EACH === 0) yield;
    }
    let left = i - first;
    // every centroid on one side (a pile of equal triangles): halve by count
    if (left === 0 || left === count) left = count >> 1;
    const l = size++;
    const r = size++;
    nodes[node * 2] = l;
    nodes[node * 2 + 1] = r;
    stack.push(l, first, left, r, first + left, count - left);
  }
  return { bounds, nodes, leaf, tris, count: n };
}

/** Whether a ray (origin, inverse direction) crosses the box of a node no farther than `far`. */
function crosses(b: Float32Array, o: number, ox: number, oy: number, oz: number, ix: number, iy: number, iz: number, far: number): boolean {
  let t0 = ((ix >= 0 ? b[o] : b[o + 3]) - ox) * ix;
  let t1 = ((ix >= 0 ? b[o + 3] : b[o]) - ox) * ix;
  const ty0 = ((iy >= 0 ? b[o + 1] : b[o + 4]) - oy) * iy;
  const ty1 = ((iy >= 0 ? b[o + 4] : b[o + 1]) - oy) * iy;
  if (t0 > ty1 || ty0 > t1) return false;
  if (ty0 > t0 || t0 !== t0) t0 = ty0;
  if (ty1 < t1 || t1 !== t1) t1 = ty1;
  const tz0 = ((iz >= 0 ? b[o + 2] : b[o + 5]) - oz) * iz;
  const tz1 = ((iz >= 0 ? b[o + 5] : b[o + 2]) - oz) * iz;
  if (t0 > tz1 || tz0 > t1) return false;
  if (tz0 > t0 || t0 !== t0) t0 = tz0;
  if (tz1 < t1 || t1 !== t1) t1 = tz1;
  return t1 >= 0 && t0 <= far;
}

const trees = new WeakMap<THREE.BufferGeometry, { tree: RayTree; vertices: number }>();
const _inverse = new THREE.Matrix4();
const _ray = new THREE.Ray();
const _sphere = new THREE.Sphere();
const _sphereHit = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _point = new THREE.Vector3();
const _world = new THREE.Vector3();

/** The tree of a mesh `accelerate` gave one; undefined otherwise. */
export function rayTreeOf(mesh: THREE.Mesh): RayTree | undefined {
  return trees.get(mesh.geometry)?.tree;
}

function plain(geometry: THREE.BufferGeometry): boolean {
  return geometry.groups.length === 0 && Object.keys(geometry.morphAttributes).length === 0
    && geometry.drawRange.start === 0 && geometry.drawRange.count === Infinity;
}

function treeRaycast(this: THREE.Mesh, raycaster: THREE.Raycaster, intersects: THREE.Intersection[]): void {
  const geometry = this.geometry;
  const material = this.material as THREE.Material | THREE.Material[] | undefined;
  const held = trees.get(geometry);
  const pos = geometry.attributes.position as THREE.BufferAttribute | undefined;
  if (!held || !pos || held.vertices !== pos.count || Array.isArray(material) || !plain(geometry)) {
    THREE.Mesh.prototype.raycast.call(this, raycaster, intersects);
    return;
  }
  if (material === undefined) return;
  const matrixWorld = this.matrixWorld;
  // the same early outs as Mesh.raycast: the bounding sphere in the world, within near and far
  if (geometry.boundingSphere === null) geometry.computeBoundingSphere();
  _sphere.copy(geometry.boundingSphere!).applyMatrix4(matrixWorld);
  _ray.copy(raycaster.ray).recast(raycaster.near);
  if (!_sphere.containsPoint(_ray.origin)) {
    if (_ray.intersectSphere(_sphere, _sphereHit) === null) return;
    if (_ray.origin.distanceToSquared(_sphereHit) > (raycaster.far - raycaster.near) ** 2) return;
  }
  _inverse.copy(matrixWorld).invert();
  _ray.copy(raycaster.ray).applyMatrix4(_inverse);
  const { bounds, nodes, leaf, tris } = held.tree;
  if (held.tree.count === 0) return;
  const index = geometry.index;
  const uv = geometry.attributes.uv as THREE.BufferAttribute | undefined;
  const uv1 = geometry.attributes.uv1 as THREE.BufferAttribute | undefined;
  const normal = geometry.attributes.normal as THREE.BufferAttribute | undefined;
  const side = material.side;
  const { x: ox, y: oy, z: oz } = _ray.origin;
  const ix = 1 / _ray.direction.x, iy = 1 / _ray.direction.y, iz = 1 / _ray.direction.z;
  // the boxes prune by direction only; near and far are judged per triangle in the world, as Mesh.raycast does
  const far = Infinity;
  const stack = [0];
  while (stack.length) {
    const node = stack.pop() as number;
    if (!crosses(bounds, node * 6, ox, oy, oz, ix, iy, iz, far)) continue;
    if (leaf[node] === 0) {
      stack.push(nodes[node * 2], nodes[node * 2 + 1]);
      continue;
    }
    const first = nodes[node * 2];
    const end = first + nodes[node * 2 + 1];
    for (let i = first; i < end; i++) {
      const t = tris[i];
      const a = index ? index.getX(t * 3) : t * 3;
      const b = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const c = index ? index.getX(t * 3 + 2) : t * 3 + 2;
      _a.fromBufferAttribute(pos, a);
      _b.fromBufferAttribute(pos, b);
      _c.fromBufferAttribute(pos, c);
      const hit = side === THREE.BackSide
        ? _ray.intersectTriangle(_c, _b, _a, true, _point)
        : _ray.intersectTriangle(_a, _b, _c, side === THREE.FrontSide, _point);
      if (hit === null) continue;
      _world.copy(_point).applyMatrix4(matrixWorld);
      const distance = raycaster.ray.origin.distanceTo(_world);
      if (distance < raycaster.near || distance > raycaster.far) continue;
      const barycoord = new THREE.Vector3();
      THREE.Triangle.getBarycoord(_point, _a, _b, _c, barycoord);
      const out: THREE.Intersection = { distance, point: _world.clone(), object: this, faceIndex: t, barycoord };
      if (uv) out.uv = THREE.Triangle.getInterpolatedAttribute(uv, a, b, c, barycoord, new THREE.Vector2()) as THREE.Vector2;
      if (uv1) out.uv1 = THREE.Triangle.getInterpolatedAttribute(uv1, a, b, c, barycoord, new THREE.Vector2()) as THREE.Vector2;
      if (normal) {
        out.normal = THREE.Triangle.getInterpolatedAttribute(normal, a, b, c, barycoord, new THREE.Vector3()) as THREE.Vector3;
        if (out.normal.dot(_ray.direction) > 0) out.normal.multiplyScalar(-1);
      }
      const face = { a, b, c, normal: new THREE.Vector3(), materialIndex: 0 };
      THREE.Triangle.getNormal(_a, _b, _c, face.normal);
      out.face = face;
      intersects.push(out);
    }
  }
}

/** Builds the tree of the mesh's geometry as it is now and makes the mesh's rays use it. */
export function accelerate(mesh: THREE.Mesh): void {
  drain(accelerateSteps(mesh));
}

/** accelerate in steps (engine/core/steps.ts). */
export function* accelerateSteps(mesh: THREE.Mesh): Generator<void, void, void> {
  const pos = mesh.geometry.attributes.position as THREE.BufferAttribute | undefined;
  if (!pos || !plain(mesh.geometry)) return;
  trees.set(mesh.geometry, { tree: yield* rayTreeSteps(mesh.geometry), vertices: pos.count });
  mesh.raycast = treeRaycast;
}
