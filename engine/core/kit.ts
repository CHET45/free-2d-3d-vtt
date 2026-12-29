import * as THREE from 'three';
import { boxSteps, mergeSteps, normalSteps, plainSteps, sphereSteps, transformSteps, unindexSteps, weldSteps } from './geometry-steps.ts';
import { accelerateSteps } from './ray-tree.ts';
import { drain } from './steps.ts';

/** One add() call after build(): its tag, the merged mesh it went into, its vertices there, its box. */
export interface BatchPart {
  tag: string | null; mesh: THREE.Mesh;
  /**
   * First vertex and number of vertices in the merged geometry: the part's own, used by no other part. A mesh of
   * untagged parts only is indexed (its corners welded, `cornersOf`), any other is not.
   */
  start: number; count: number;
  /** First triangle and number of triangles in the merged geometry (a ray's `faceIndex`). */
  faceStart: number; faceCount: number;
  /** Box of the part in the batch's frame. */
  box: THREE.Box3;
  /** Box of the geometry before its matrix, and the matrix it was added with: what a footprint that follows a turned part is made from (10.6). */
  local: THREE.Box3; matrix: THREE.Matrix4;
  /** The geometry was a cylinder standing on its base (`CylinderGeometry`): its footprint is a disc. */
  round: boolean;
  /** It blocks sight: the fog of war takes its triangles (`Kit.sight` was on when it was added). */
  sight: boolean;
  /** What the mesh of a model is called (`Kit.model`), empty for everything else. */
  name: string;
}

interface Pending {
  g: THREE.BufferGeometry;
  tag: string | null;
  local: THREE.Box3;
  matrix: THREE.Matrix4;
  round: boolean;
  sight: boolean;
  name: string;
  seq: number;
}

/** What a material reads of a mesh besides position, normal and uv, and the numbers per vertex. */
function extrasOf(material: THREE.Material): Array<[name: 'color' | 'uv1', size: number]> {
  const out: Array<[name: 'color' | 'uv1', size: number]> = [];
  if (material.vertexColors) out.push(['color', 4]);
  if (Object.values(material).some((v) => v instanceof THREE.Texture && v.channel === 1)) out.push(['uv1', 2]);
  return out;
}

let calls = 0;
const callOrder = new WeakMap<BatchPart, number>();
const meshParts = new WeakMap<THREE.Object3D, readonly BatchPart[]>();

/** The parts merged into a mesh that a StaticBatch built, in vertex order; undefined for any other mesh. */
export function batchParts(mesh: THREE.Object3D): readonly BatchPart[] | undefined {
  return meshParts.get(mesh);
}

/** The part a face of a merged mesh (a ray's `faceIndex`) belongs to; undefined for any other mesh. */
export function partOfFace(mesh: THREE.Object3D, face: number): BatchPart | undefined {
  const parts = meshParts.get(mesh);
  let lo = 0;
  let hi = (parts?.length ?? 0) - 1;
  while (parts && lo <= hi) {
    const mid = (lo + hi) >> 1;
    const p = parts[mid];
    if (face < p.faceStart) hi = mid - 1;
    else if (face >= p.faceStart + p.faceCount) lo = mid + 1;
    else return p;
  }
  return undefined;
}

/** The vertex of each corner of the part's triangles, in order: its index range, or its vertex range when unindexed. */
export function cornersOf(part: BatchPart): ArrayLike<number> {
  const index = part.mesh.geometry.index;
  if (index) return (index.array as Uint32Array | Uint16Array).subarray(part.faceStart * 3, (part.faceStart + part.faceCount) * 3);
  return Array.from({ length: part.faceCount * 3 }, (_, i) => part.faceStart * 3 + i);
}

/** When the add() of this part was called, counted over every batch: a piece spans several batches and keeps its kit calls in the order they were made. */
export function partOrder(part: BatchPart): number {
  return callOrder.get(part) ?? 0;
}

/**
 * A cylinder (or cone) that stands on its base. Distances are taken from the geometry's own axis, not from the
 * centre of its box: three puts the first vertex of a ring on +z, so with an odd number of segments the box is off
 * the axis. One its maker laid over or moved off the axis has vertices beyond its radius.
 */
function standingCylinder(geometry: THREE.BufferGeometry, g: THREE.BufferGeometry): boolean {
  if (!(geometry instanceof THREE.CylinderGeometry)) return false;
  const radius = Math.max(geometry.parameters.radiusTop, geometry.parameters.radiusBottom);
  const p = g.attributes.position;
  let far = 0;
  for (let i = 0; i < p.count; i++) far = Math.max(far, Math.hypot(p.getX(i), p.getZ(i)));
  return far <= radius * (1 + 1e-5) + 1e-9;
}

/**
 * Collects static geometry and merges it per material, so the architecture
 * costs a handful of draw calls instead of thousands.
 */
export class StaticBatch {
  private readonly buckets = new Map<THREE.Material, Pending[]>();
  /** Whether build() welds a material's mesh, when a split kept the decision of the batch it came from. */
  private readonly weldAs = new Map<THREE.Material, boolean>();
  /** Filled by build(): one entry per add() call, in call order per material. */
  readonly parts: BatchPart[] = [];

  /** `tag` names the piece this geometry belongs to; `sight`: it blocks sight (see BatchPart.sight). */
  add(geometry: THREE.BufferGeometry, material: THREE.Material, matrix: THREE.Matrix4, tag: string | null = null, sight = true): void {
    drain(this.addSteps(geometry, material, matrix, tag, sight));
  }

  /** add() in steps: a model of a level may be one mesh of a million triangles. */
  *addSteps(geometry: THREE.BufferGeometry, material: THREE.Material, matrix: THREE.Matrix4, tag: string | null, sight: boolean, name = ''): Generator<void, void, void> {
    // its place among the calls is that of the call, however long its steps take
    const seq = calls++;
    const g = geometry.index ? yield* unindexSteps(geometry) : geometry.clone();
    const extras = extrasOf(material);
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv' && !extras.some(([e]) => e === name)) g.deleteAttribute(name);
    }
    // the parts of one material merge only when all of them have the same
    for (const [name, size] of extras) g.setAttribute(name, yield* plainSteps(g.attributes[name], g.attributes.position.count, size));
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    if (!g.attributes.normal) yield* normalSteps(g);
    g.clearGroups();
    const local = yield* boxSteps(g.attributes.position);
    const round = standingCylinder(geometry, g);
    yield* transformSteps(g, matrix);
    let list = this.buckets.get(material);
    if (!list) this.buckets.set(material, (list = []));
    list.push({ g, tag, local, matrix: matrix.clone(), round, sight, name, seq });
  }

  /**
   * Before build(): moves the geometry that `route` gives a key, judged by its box in the batch's frame, into a new
   * batch per key. The calls of one tag go together, judged by their joined box, so a piece is never split. Order
   * and call order are kept. `keepWeld`: each material's mesh is welded as it would have been in this batch whole (a
   * part's vertices stay exactly as they were, whichever batch it lands in).
   */
  split(route: (box: THREE.Box3) => string | null, o: { keepWeld?: boolean } = {}): Map<string, StaticBatch> {
    const boxOf = (p: Pending) => new THREE.Box3().setFromBufferAttribute(p.g.attributes.position as THREE.BufferAttribute);
    const tagBoxes = new Map<string, THREE.Box3>();
    for (const list of this.buckets.values()) {
      for (const p of list) {
        if (p.tag === null) continue;
        const had = tagBoxes.get(p.tag);
        if (had) had.union(boxOf(p));
        else tagBoxes.set(p.tag, boxOf(p));
      }
    }
    const tagKeys = new Map([...tagBoxes].map(([tag, box]) => [tag, route(box)]));
    const out = new Map<string, StaticBatch>();
    for (const [material, list] of this.buckets) {
      const weld = this.weldAs.get(material) ?? list.every((p) => p.tag === null);
      if (o.keepWeld) this.weldAs.set(material, weld);
      const keep: Pending[] = [];
      for (const p of list) {
        const key = p.tag === null ? route(boxOf(p)) : tagKeys.get(p.tag) ?? null;
        if (key === null) {
          keep.push(p);
          continue;
        }
        let batch = out.get(key);
        if (!batch) out.set(key, (batch = new StaticBatch()));
        let into = batch.buckets.get(material);
        if (!into) batch.buckets.set(material, (into = []));
        if (o.keepWeld) batch.weldAs.set(material, weld);
        into.push(p);
      }
      if (keep.length) this.buckets.set(material, keep);
      else this.buckets.delete(material);
    }
    return out;
  }

  /** Triangles added so far (before build()). */
  triangles(): number {
    let n = 0;
    for (const list of this.buckets.values()) for (const p of list) n += Math.floor((p.g.index ? p.g.index.count : p.g.attributes.position.count) / 3);
    return n;
  }

  build(name: string, o: { castShadow?: boolean; receiveShadow?: boolean } = {}): THREE.Group {
    return drain(this.steps(name, o));
  }

  /** build() in steps, a few milliseconds each however large a mesh is (engine/core/steps.ts). */
  *steps(name: string, { castShadow = true, receiveShadow = true } = {}): Generator<void, THREE.Group, void> {
    const group = new THREE.Group();
    group.name = name;
    for (const [material, pending] of this.buckets) {
      // a mesh of untagged parts only is welded part by part: a box has 24 vertices, not 36, and a part's corners still
      // name only its own vertices. Tagged parts stay unindexed for the code that lifts, hides and copies them
      const weld = this.weldAs.get(material) ?? pending.every((p) => p.tag === null);
      if (weld) {
        for (const p of pending) {
          const welded = yield* weldSteps(p.g);
          p.g.dispose();
          p.g = welded;
          yield;
        }
      }
      const geoms = pending.map((p) => p.g);
      const merged = yield* mergeSteps(geoms);
      if (!merged) {
        geoms.forEach((g) => g.dispose());
        continue;
      }
      yield;
      yield* sphereSteps(merged);
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = castShadow && !material.transparent;
      mesh.receiveShadow = receiveShadow;
      mesh.matrixAutoUpdate = false;
      // rays (pointer, floor, camera) test only the triangles in the boxes they cross
      yield* accelerateSteps(mesh);
      yield;
      group.add(mesh);
      // mergeGeometries concatenates its input in order, so a part's range is the running sum of the counts before it
      let start = 0;
      let faceStart = 0;
      const own: BatchPart[] = [];
      for (const p of pending) {
        const position = p.g.attributes.position as THREE.BufferAttribute;
        const count = position.count;
        const faceCount = Math.floor((p.g.index ? p.g.index.count : count) / 3);
        const part: BatchPart = {
          tag: p.tag, mesh, start, count, faceStart, faceCount,
          box: yield* boxSteps(position),
          local: p.local, matrix: p.matrix, round: p.round, sight: p.sight, name: p.name,
        };
        callOrder.set(part, p.seq);
        this.parts.push(part);
        own.push(part);
        start += count;
        faceStart += faceCount;
        p.g.dispose();
      }
      meshParts.set(mesh, own);
      yield;
    }
    this.buckets.clear();
    return group;
  }
}

/** Box geometry whose UVs are measured in metres, so tiled textures keep their scale. */
export function metricBox(w: number, h: number, d: number): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  // Face order: +x, -x, +y, -y, +z, -z (4 vertices each).
  const dims: Array<[number, number]> = [
    [d, h], [d, h], [w, d], [w, d], [w, h], [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, uv.getX(i) * dims[f][0], uv.getY(i) * dims[f][1]);
    }
  }
  return g;
}

const tmpObj = new THREE.Object3D();

function localMatrix(x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): THREE.Matrix4 {
  tmpObj.position.set(x, y, z);
  tmpObj.rotation.set(rx, ry, rz, 'YXZ');
  tmpObj.scale.set(1, 1, 1);
  tmpObj.updateMatrix();
  return tmpObj.matrix.clone();
}

/** Transform-stack helper for authoring static props in local coordinates. */
export class Kit {
  batch: StaticBatch;
  /** While set, everything added carries this tag. */
  tag: string | null = null;
  /**
   * While true, everything added blocks sight: the fog of war takes its triangles. On by default for every kit (a
   * level's, the roof, the scenery, a scene's own), so a scene that says nothing hides too much, never too little;
   * what lets the view through (railings, cables, lamps, bottles) is built inside `sighted(() => …, false)`. Things of
   * `b.object` never count: their states hide or free the view instead.
   */
  sight = true;
  private readonly stack: THREE.Matrix4[] = [new THREE.Matrix4()];

  constructor(batch: StaticBatch) {
    this.batch = batch;
  }

  private get top(): THREE.Matrix4 {
    return this.stack[this.stack.length - 1];
  }

  push(x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): this {
    this.stack.push(this.top.clone().multiply(localMatrix(x, y, z, ry, rx, rz)));
    return this;
  }

  pop(): this {
    if (this.stack.length > 1) this.stack.pop();
    return this;
  }

  /** Runs `build` with `sight` set to `on` (default true), then sets it back: `sighted(() => …, false)` lets the view through what it adds. */
  sighted(build: (k: this) => void, on = true): this {
    const before = this.sight;
    this.sight = on;
    try {
      build(this);
    } finally {
      this.sight = before;
    }
    return this;
  }

  add(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0): this {
    this.batch.add(geometry, material, this.top.clone().multiply(localMatrix(x, y, z, ry, rx, rz)), this.tag, this.sight);
    return this;
  }

  /**
   * Every mesh under `object` (a model of `b.asset`, or a group of the scene's own) with its materials, the object's own
   * zero at (x, y, z), turned by `ry`, `scale` times as big. Only the shapes are taken: no lights, no lines, no animation.
   */
  model(object: THREE.Object3D, x = 0, y = 0, z = 0, ry = 0, scale = 1): this {
    drain(this.modelSteps(object, x, y, z, ry, scale));
    return this;
  }

  /** model() in steps, for a `build` that is a generator: `yield* b.kit().modelSteps(…)`. */
  *modelSteps(object: THREE.Object3D, x = 0, y = 0, z = 0, ry = 0, scale = 1): Generator<void, void, void> {
    if (!(scale > 0 && Number.isFinite(scale))) throw new Error(`Kit.model: scale above 0 (${scale})`);
    object.updateWorldMatrix(true, true);
    const from = new THREE.Matrix4().makeScale(scale, scale, scale);
    if (object.parent) from.multiply(object.parent.matrixWorld.clone().invert());
    const base = this.top.clone().multiply(localMatrix(x, y, z, ry));
    // what the kit is set to when the call is made, not what it is by the last of the steps
    const { batch, tag, sight } = this;
    const meshes: THREE.Mesh[] = [];
    object.traverse((o) => {
      if (o instanceof THREE.Mesh && o.geometry.attributes.position) meshes.push(o);
    });
    if (meshes.length === 0) throw new Error(`Kit.model: no mesh in "${object.name}"`);
    for (const o of meshes) {
      const whole = from.clone().multiply(o.matrixWorld);
      if (Math.abs(whole.determinant()) < 1e-12) continue;
      const source = o.geometry as THREE.BufferGeometry;
      const count = source.attributes.position.count;
      if (Array.isArray(o.material)) throw new Error(`Kit.model: "${o.name}" has several materials: give each its own mesh`);
      const material = o.material as THREE.Material;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', yield* plainSteps(source.attributes.position, count, 3));
      if (source.attributes.normal) g.setAttribute('normal', yield* plainSteps(source.attributes.normal, count, 3));
      if (source.attributes.uv) g.setAttribute('uv', yield* plainSteps(source.attributes.uv, count, 2));
      for (const [name] of extrasOf(material)) if (source.attributes[name]) g.setAttribute(name, source.attributes[name]);
      const corners = new Uint32Array(source.index ? source.index.count : count);
      if (source.index) corners.set(source.index.array.subarray(0, corners.length));
      else for (let i = 0; i < count; i++) corners[i] = i;
      // a mirrored node turns its faces inside out: their corners go the other way round
      if (whole.determinant() < 0) {
        for (let i = 0; i + 2 < corners.length; i += 3) {
          const next = corners[i + 1];
          corners[i + 1] = corners[i + 2];
          corners[i + 2] = next;
        }
      }
      g.setIndex(new THREE.BufferAttribute(corners, 1));
      // the size and the slant go into the shape, the place and the turn stay a matrix without them, as in every other call
      const [p, q, s] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
      whole.decompose(p, q, s);
      const rigid = new THREE.Matrix4().compose(p, q.normalize(), s.set(1, 1, 1));
      yield* transformSteps(g, rigid.clone().invert().multiply(whole));
      yield* batch.addSteps(g, material, base.clone().multiply(rigid), tag, sight, o.name);
      g.dispose();
      yield;
    }
  }

  /** Box centred at (x, y, z). */
  box(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): this {
    const g = metricBox(w, h, d);
    this.add(g, mat, x, y, z, ry, rx, rz);
    g.dispose();
    return this;
  }

  /** Box resting on y (bottom face at y). */
  block(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, ry = 0): this {
    return this.box(w, h, d, mat, x, y + h / 2, z, ry);
  }

  /** Axis-aligned box from min to max corner. */
  span(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: THREE.Material): this {
    return this.box(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0), mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  }

  /** Vertical cylinder resting on y. */
  cyl(rTop: number, rBottom: number, h: number, mat: THREE.Material, x: number, y: number, z: number, seg = 12): this {
    const g = new THREE.CylinderGeometry(rTop, rBottom, h, seg);
    this.add(g, mat, x, y + h / 2, z);
    g.dispose();
    return this;
  }

  /** Cylinder between two points. */
  rod(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material, seg = 8): this {
    const len = a.distanceTo(b);
    const g = new THREE.CylinderGeometry(r, r, len, seg);
    const dir = b.clone().sub(a).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    const m = new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
    this.batch.add(g, mat, this.top.clone().multiply(m), this.tag, this.sight);
    g.dispose();
    return this;
  }
}

export function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, shadows = true): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  m.castShadow = shadows;
  m.receiveShadow = shadows;
  return m;
}

/** Horizontal plane (facing up) whose UVs are in metres, centred at the origin. */
export function metricPlane(w: number, d: number): THREE.PlaneGeometry {
  const g = new THREE.PlaneGeometry(w, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * d);
  g.rotateX(-Math.PI / 2);
  return g;
}
