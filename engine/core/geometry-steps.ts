// What three does with a geometry in one go, in steps (engine/core/steps.ts): one mesh of a level may hold two million
// triangles, and a page that welds or turns it in one step stands still for seconds. The results are three's own, number
// for number (geometry-steps.test.ts); a small geometry goes to three as it is.

import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

type Attribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
type Steps<T> = Generator<void, T, void>;

/** Points gone through in one step: a few milliseconds of the heaviest work here. */
export const EACH = 16_384;
/** Numbers copied in one step: a copy is far cheaper than any reckoning. */
const COPY = 1_000_000;

/** An attribute whose array is its own numbers, one point after the other. */
const own = (a: Attribute): a is THREE.BufferAttribute => !(a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute;
const simple = (g: THREE.BufferGeometry): boolean =>
  Object.values(g.attributes).every((a) => own(a as Attribute)) && Object.keys(g.morphAttributes).length === 0;

/** The points `from`..`to` of an attribute over the same memory. */
const view = (a: THREE.BufferAttribute, from: number, to: number): THREE.BufferAttribute =>
  new THREE.BufferAttribute(a.array.subarray(from * a.itemSize, to * a.itemSize), a.itemSize, a.normalized);

/** `geometry.toNonIndexed()`. */
export function* unindexSteps(g: THREE.BufferGeometry): Steps<THREE.BufferGeometry> {
  const index = g.index;
  if (!index || index.count <= EACH || !simple(g)) return g.toNonIndexed();
  const at = index.array;
  const out = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes as Record<string, THREE.BufferAttribute>)) {
    const size = a.itemSize;
    const from = a.array;
    const to = new (from.constructor as Float32ArrayConstructor)(index.count * size);
    for (let i = 0; i < index.count;) {
      for (const end = Math.min(index.count, i + EACH * 4); i < end; i++) for (let k = 0; k < size; k++) to[i * size + k] = from[at[i] * size + k];
      yield;
    }
    out.setAttribute(name, new THREE.BufferAttribute(to, size, a.normalized));
  }
  return out;
}

/** `geometry.applyMatrix4(matrix)` of a geometry with positions and perhaps normals. */
export function* transformSteps(g: THREE.BufferGeometry, matrix: THREE.Matrix4): Steps<void> {
  const { position, normal } = g.attributes as { position: Attribute; normal?: Attribute };
  if (position.count <= EACH || !own(position) || (normal && !own(normal)) || g.attributes.tangent) {
    g.applyMatrix4(matrix);
    return;
  }
  const turn = new THREE.Matrix3().getNormalMatrix(matrix);
  for (let i = 0; i < position.count; i += EACH) {
    const end = Math.min(position.count, i + EACH);
    view(position, i, end).applyMatrix4(matrix);
    if (normal) view(normal, i, end).applyNormalMatrix(turn);
    yield;
  }
  position.needsUpdate = true;
  if (normal) normal.needsUpdate = true;
  g.boundingBox = null;
  g.boundingSphere = null;
}

/** `geometry.computeVertexNormals()` of a geometry without an index: each triangle has its own points. */
export function* normalSteps(g: THREE.BufferGeometry): Steps<void> {
  const position = g.attributes.position as Attribute;
  if (position.count <= EACH || !own(position)) return g.computeVertexNormals();
  const normal = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3);
  const step = EACH - (EACH % 3);
  for (let i = 0; i < position.count; i += step) {
    const end = Math.min(position.count, i + step);
    const part = new THREE.BufferGeometry().setAttribute('position', view(position, i, end)).setAttribute('normal', view(normal, i, end));
    part.computeVertexNormals();
    yield;
  }
  g.setAttribute('normal', normal);
}

/** The box of the points. */
export function* boxSteps(a: Attribute): Steps<THREE.Box3> {
  const box = new THREE.Box3();
  if (a.count <= EACH || !own(a)) return box.setFromBufferAttribute(a as THREE.BufferAttribute);
  const part = new THREE.Box3();
  for (let i = 0; i < a.count; i += EACH) {
    box.union(part.setFromBufferAttribute(view(a, i, Math.min(a.count, i + EACH))));
    yield;
  }
  return box;
}

/** `geometry.computeBoundingSphere()`. */
export function* sphereSteps(g: THREE.BufferGeometry): Steps<void> {
  const position = g.attributes.position as Attribute;
  if (position.count <= EACH) return g.computeBoundingSphere();
  const center = (yield* boxSteps(position)).getCenter(new THREE.Vector3());
  const v = new THREE.Vector3();
  let far = 0;
  for (let i = 0; i < position.count; i++) {
    far = Math.max(far, center.distanceToSquared(v.fromBufferAttribute(position, i)));
    if (i % EACH === EACH - 1) yield;
  }
  g.boundingSphere = new THREE.Sphere(center, Math.sqrt(far));
}

/** Points that are the same to four digits after the point, all their numbers. */
const WELD = 1e4;

/** `mergeVertices(geometry)` of a geometry without an index. The points are told apart by their numbers, not by texts of them. */
export function* weldSteps(g: THREE.BufferGeometry): Steps<THREE.BufferGeometry> {
  const { count } = g.attributes.position;
  if (count <= 256 || g.index || !simple(g) || Object.values(g.attributes).some((a) => a.normalized)) return mergeVertices(g);
  const from = Object.values(g.attributes as Record<string, THREE.BufferAttribute>).map((a) => ({ array: a.array, size: a.itemSize }));
  const numbers = from.reduce((n, a) => n + a.size, 0);
  const row = new Float64Array(numbers);
  /** The point of the geometry each welded point was made of, and the welded point of each corner. */
  const first = new Uint32Array(count);
  const index = new Uint32Array(count);
  let slots = 1024;
  while (slots < count * 2) slots *= 2;
  /** Open addressing: one more than the welded point; 0: free. */
  const table = new Uint32Array(slots);
  const same = (point: number): boolean => {
    let j = 0;
    for (const { array, size } of from) {
      for (let k = 0; k < size; k++, j++) {
        const x = Math.trunc(array[point * size + k] * WELD + 0.5);
        if (x !== row[j] && !(Number.isNaN(x) && Number.isNaN(row[j]))) return false;
      }
    }
    return true;
  };
  let welded = 0;
  for (let i = 0; i < count; i++) {
    let j = 0;
    let hash = 0;
    for (const { array, size } of from) {
      for (let k = 0; k < size; k++, j++) {
        const x = Math.trunc(array[i * size + k] * WELD + 0.5);
        row[j] = x;
        hash = Math.imul(hash ^ (x | 0), 0x9e3779b1);
        hash ^= hash >>> 15;
      }
    }
    let slot = hash & (slots - 1);
    while (table[slot] !== 0 && !same(first[table[slot] - 1])) slot = (slot + 1) & (slots - 1);
    if (table[slot] === 0) {
      first[welded] = i;
      table[slot] = ++welded;
    }
    index[i] = table[slot] - 1;
    if (i % EACH === EACH - 1) yield;
  }
  const out = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes as Record<string, THREE.BufferAttribute>)) {
    const { array, itemSize: size } = a;
    const to = new (array.constructor as Float32ArrayConstructor)(welded * size);
    for (let i = 0; i < welded; i++) {
      for (let k = 0; k < size; k++) to[i * size + k] = array[first[i] * size + k];
      if (i % (EACH * 4) === EACH * 4 - 1) yield;
    }
    out.setAttribute(name, new THREE.BufferAttribute(to, size));
  }
  out.setIndex(indexOf(index, welded));
  return out;
}

/** An index over `points` points, as narrow as three makes it. */
const indexOf = (index: Uint32Array, points: number): THREE.BufferAttribute => new THREE.BufferAttribute(points > 65_535 ? index : Uint16Array.from(index), 1);

/** `mergeGeometries(geometries)`; null when they do not go together. */
export function* mergeSteps(all: THREE.BufferGeometry[]): Steps<THREE.BufferGeometry | null> {
  const [a] = all;
  const names = Object.keys(a.attributes);
  const alike = all.every((g) => simple(g) && (g.index === null) === (a.index === null) && Object.keys(g.attributes).length === names.length && names.every((name) => {
    const [x, y] = [a.attributes[name], g.attributes[name]] as Array<THREE.BufferAttribute | undefined>;
    return x && y && x.array.constructor === y.array.constructor && x.itemSize === y.itemSize && x.normalized === y.normalized;
  }));
  // three says in the console what does not match
  if (!alike) return mergeGeometries(all, false);
  const points = all.reduce((n, g) => n + g.attributes.position.count, 0);
  const out = new THREE.BufferGeometry();
  let copied = 0;
  for (const name of names) {
    const { itemSize, normalized, array } = a.attributes[name] as THREE.BufferAttribute;
    const to = new (array.constructor as Float32ArrayConstructor)(points * itemSize);
    let at = 0;
    for (const g of all) {
      const from = (g.attributes[name] as THREE.BufferAttribute).array;
      to.set(from as Float32Array, at);
      at += from.length;
      copied += from.length;
      if (copied < COPY) continue;
      copied = 0;
      yield;
    }
    out.setAttribute(name, new THREE.BufferAttribute(to, itemSize, normalized));
  }
  if (a.index) {
    const index = new Uint32Array(all.reduce((n, g) => n + g.index!.count, 0));
    let at = 0;
    let before = 0;
    for (const g of all) {
      const from = g.index!.array;
      for (let i = 0; i < from.length; i++) {
        index[at++] = from[i] + before;
        if (at % COPY === 0) yield;
      }
      before += g.attributes.position.count;
    }
    out.setIndex(indexOf(index, points));
  }
  return out;
}

/** An attribute as plain numbers, `size` per vertex: a file may keep it packed, interleaved or without the last of them, which is then 1. */
export function* plainSteps(from: Attribute | undefined, count: number, size: number): Steps<THREE.BufferAttribute> {
  const out = new Float32Array(count * size);
  if (size === 4) out.fill(1);
  if (!from) return new THREE.BufferAttribute(out, size);
  if (own(from) && !from.normalized && from.array instanceof Float32Array) {
    const { array, itemSize } = from;
    const n = Math.min(size, itemSize);
    if (itemSize === size) out.set(array.subarray(0, count * size));
    else {
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < n; k++) out[i * size + k] = array[i * itemSize + k];
        if (i % (EACH * 4) === EACH * 4 - 1) yield;
      }
    }
  } else {
    const n = Math.min(size, from.itemSize);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < n; k++) out[i * size + k] = from.getComponent(i, k);
      if (i % EACH === EACH - 1) yield;
    }
  }
  return new THREE.BufferAttribute(out, size);
}
