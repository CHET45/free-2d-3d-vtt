// Resting objects as few draw calls: one merged mesh with a colour per vertex per level, material kind and `walk`,
// a second one of the same kind for heavy shapes, and the ghost kind for what players do not get. A batch is rebuilt
// by copying the kept geometries of its objects; nothing is built again, and an object that stayed as it was is copied
// from the batch before, already in its place.

import * as THREE from 'three';
import type { Id, PartMat } from '../../../shared/model.ts';
import { simpleKey } from '../../world/simple-shading.ts';
import { HEAVY_VERTS } from './budget.ts';
import { shapeVerts } from './shapes.ts';
import type { ShapeMesh } from './types.ts';

export type BatchKind = PartMat | 'ghost';

/** The colour factor of wear 0, 1 and 2: darkened by 12 % and by 28 %. */
export const WEAR_DARK: readonly [number, number, number] = [1, 0.88, 0.72];
/** How much of the cracks pattern shows at wear 0, 1 and 2: none, sparse, dense. */
export const WEAR_CRACKS: readonly [number, number, number] = [0, 0.45, 1];
/** Opacity of a hidden object on the game master's page. */
export const GHOST_OPACITY = 0.45;

export interface BatchEntry {
  id: Id;
  level: string;
  walk: boolean;
  /** Hidden from players: drawn in the ghost kind on the game master's page. */
  ghost: boolean;
  wear: 0 | 1 | 2;
  /** The object's pose in the frame of its container. */
  matrix: THREE.Matrix4;
  /** The kept geometry of its shape; the same array while the body stays the same. */
  meshes: readonly ShapeMesh[];
}

export interface BatchHost {
  /** The group the batches of a level and `walk` go under. */
  container(level: string, walk: boolean): THREE.Object3D;
  material(kind: BatchKind): THREE.Material;
}

export interface Batches {
  set(e: BatchEntry): void;
  remove(id: Id): void;
  has(id: Id): boolean;
  /** Rebuilds every batch that changed since the last call, each once; true when anything was rebuilt. */
  flush(): boolean;
  meshes(): THREE.Mesh[];
  /** The object a face of a batch mesh belongs to; null for any other mesh or a face past the ranges. */
  ownerAt(mesh: THREE.Object3D, faceIndex: number): Id | null;
  stats(): { batches: number; vertices: number; rebuilds: number };
  dispose(): void;
}

/** The vertices of one object in a batch, as `e` had it. */
interface Range { id: Id; start: number; count: number; e: BatchEntry }
interface Bucket { key: string; level: string; walk: boolean; kind: BatchKind; heavy: boolean; mesh: THREE.Mesh | null; ranges: Range[] }
interface Held { e: BatchEntry; heavy: boolean; keys: string[] }

const keyOf = (level: string, kind: BatchKind, walk: boolean, heavy: boolean) => `${level}|${kind}|${walk ? 1 : 0}|${heavy ? 1 : 0}`;
const casts = (kind: BatchKind) => kind !== 'glass' && kind !== 'ghost';

function sameEntry(a: BatchEntry, b: BatchEntry): boolean {
  return a.meshes === b.meshes && a.level === b.level && a.walk === b.walk && a.ghost === b.ghost && a.wear === b.wear && a.matrix.equals(b.matrix);
}

export function createBatches(host: BatchHost): Batches {
  const held = new Map<Id, Held>();
  const buckets = new Map<string, Bucket>();
  const dirty = new Set<string>();
  const byMesh = new Map<THREE.Object3D, Bucket>();
  let rebuilds = 0;

  const keysOf = (e: BatchEntry, heavy: boolean): string[] => {
    const kinds = new Set<BatchKind>(e.ghost ? ['ghost'] : e.meshes.map((m) => m.mat));
    return [...kinds].map((k) => keyOf(e.level, k, e.walk, heavy));
  };
  const bucketOf = (key: string, e: BatchEntry, heavy: boolean): Bucket => {
    let b = buckets.get(key);
    if (!b) {
      const kind = key.split('|')[1] as BatchKind;
      b = { key, level: e.level, walk: e.walk, kind, heavy, mesh: null, ranges: [] };
      buckets.set(key, b);
    }
    return b;
  };

  const rebuild = (b: Bucket): void => {
    rebuilds++;
    const members: Held[] = [];
    for (const h of held.values()) if (h.keys.includes(b.key)) members.push(h);
    const drawn = (h: Held): readonly ShapeMesh[] => (b.kind === 'ghost' ? h.e.meshes : h.e.meshes.filter((m) => m.mat === b.kind));
    const vertices = (m: ShapeMesh): number => m.geometry.getAttribute('position').count;
    const total = members.reduce((s, h) => s + drawn(h).reduce((n, m) => n + vertices(m), 0), 0);
    const before = new Map(b.ranges.map((r) => [r.id, r]));
    const old = (['position', 'normal', 'color', 'wear'] as const).map((name) => b.mesh?.geometry.getAttribute(name).array as Float32Array | undefined);
    if (b.mesh) {
      b.mesh.removeFromParent();
      b.mesh.geometry.dispose();
      byMesh.delete(b.mesh);
      b.mesh = null;
    }
    b.ranges = [];
    if (total === 0) {
      buckets.delete(b.key);
      return;
    }
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const col = new Float32Array(total * 3);
    const wear = new Float32Array(total);
    const v = new THREE.Vector3();
    const normal = new THREE.Matrix3();
    let o = 0;
    for (const h of members) {
      const { e } = h;
      const start = o;
      const same = before.get(e.id);
      if (same !== undefined && same.e === e) {
        [pos, nor, col, wear].forEach((to, k) => {
          const size = k === 3 ? 1 : 3;
          to.set((old[k] as Float32Array).subarray(same.start * size, (same.start + same.count) * size), o * size);
        });
        o += same.count;
      } else {
        normal.getNormalMatrix(e.matrix);
        const dark = WEAR_DARK[e.wear];
        const cracks = WEAR_CRACKS[e.wear];
        for (const m of drawn(h)) {
          const p = m.geometry.getAttribute('position');
          const n = m.geometry.getAttribute('normal');
          const c = m.geometry.getAttribute('color');
          for (let i = 0; i < p.count; i++) {
            v.fromBufferAttribute(p, i).applyMatrix4(e.matrix);
            pos[(o + i) * 3] = v.x;
            pos[(o + i) * 3 + 1] = v.y;
            pos[(o + i) * 3 + 2] = v.z;
            v.fromBufferAttribute(n, i).applyMatrix3(normal).normalize();
            nor[(o + i) * 3] = v.x;
            nor[(o + i) * 3 + 1] = v.y;
            nor[(o + i) * 3 + 2] = v.z;
            col[(o + i) * 3] = c.getX(i) * dark;
            col[(o + i) * 3 + 1] = c.getY(i) * dark;
            col[(o + i) * 3 + 2] = c.getZ(i) * dark;
            wear[o + i] = cracks;
          }
          o += p.count;
        }
      }
      if (o > start) b.ranges.push({ id: e.id, start, count: o - start, e });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('wear', new THREE.BufferAttribute(wear, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    const mesh = new THREE.Mesh(g, host.material(b.kind));
    mesh.name = `objects-${b.kind}${b.heavy ? '-heavy' : ''}`;
    mesh.castShadow = casts(b.kind);
    mesh.receiveShadow = b.kind !== 'glow';
    mesh.userData = { level: b.level, walk: b.walk, kind: b.kind, heavy: b.heavy };
    host.container(b.level, b.walk).add(mesh);
    b.mesh = mesh;
    byMesh.set(mesh, b);
  };

  const drop = (h: Held) => {
    for (const k of h.keys) dirty.add(k);
  };

  return {
    set(e) {
      const before = held.get(e.id);
      if (before && sameEntry(before.e, e)) return;
      if (before) drop(before);
      const heavy = before && before.e.meshes === e.meshes ? before.heavy : shapeVerts(e.meshes) > HEAVY_VERTS;
      const keys = keysOf(e, heavy);
      for (const k of keys) bucketOf(k, e, heavy);
      const h: Held = { e: { ...e, matrix: e.matrix.clone() }, heavy, keys };
      held.set(e.id, h);
      drop(h);
    },
    remove(id) {
      const h = held.get(id);
      if (!h) return;
      held.delete(id);
      drop(h);
    },
    has: (id) => held.has(id),
    flush() {
      if (dirty.size === 0) return false;
      for (const k of dirty) {
        const b = buckets.get(k);
        if (b) rebuild(b);
      }
      dirty.clear();
      return true;
    },
    meshes: () => [...buckets.values()].flatMap((b) => (b.mesh ? [b.mesh] : [])),
    ownerAt(mesh, faceIndex) {
      const b = byMesh.get(mesh);
      if (!b) return null;
      const v = faceIndex * 3;
      let lo = 0;
      let hi = b.ranges.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const r = b.ranges[mid];
        if (v < r.start) hi = mid - 1;
        else if (v >= r.start + r.count) lo = mid + 1;
        else return r.id;
      }
      return null;
    },
    stats() {
      let vertices = 0;
      let count = 0;
      for (const b of buckets.values()) {
        if (!b.mesh) continue;
        count++;
        vertices += b.mesh.geometry.getAttribute('position').count;
      }
      return { batches: count, vertices, rebuilds };
    },
    dispose() {
      for (const b of buckets.values()) {
        if (!b.mesh) continue;
        b.mesh.removeFromParent();
        b.mesh.geometry.dispose();
      }
      buckets.clear();
      byMesh.clear();
      held.clear();
      dirty.clear();
    },
  };
}

// ── materials ────────────────────────────────────────────────────────────────

export interface ObjectMaterials {
  /** The material of a batch kind. */
  material(kind: BatchKind): THREE.Material;
  /** The material of an object drawn alone: its colours are not baked, so the wear darkens the material instead. */
  alone(kind: BatchKind, wear: 0 | 1 | 2): THREE.Material;
  dispose(): void;
}

/** World metres per repeat of the cracks pattern. */
const CRACKS_SCALE = 0.7;

/**
 * The cracks: a vertex weight `wear` (a uniform for an object drawn alone) and the pattern sampled by world position,
 * darkening the colour along its lines. Applied only when the page has the pattern.
 */
function crack(material: THREE.Material, map: THREE.Texture, uniformWear: number | null): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.objCracks = { value: map };
    const weight = uniformWear === null ? 'attribute float wear;' : `const float wear = ${uniformWear.toFixed(3)};`;
    shader.vertexShader = `${weight}\nvarying float vObjWear;\nvarying vec3 vObjPos;\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvObjWear = wear;\nvObjPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    );
    shader.fragmentShader = `uniform sampler2D objCracks;\nvarying float vObjWear;\nvarying vec3 vObjPos;\n${shader.fragmentShader}`.replace(
      '#include <color_fragment>',
      `#include <color_fragment>\nif (vObjWear > 0.0) {\n  float objLine = texture2D(objCracks, vObjPos.xz / ${CRACKS_SCALE.toFixed(2)} + vec2(vObjPos.y / ${CRACKS_SCALE.toFixed(2)})).r;\n  diffuseColor.rgb *= 1.0 - 0.8 * objLine * vObjWear;\n}`,
    );
  };
  material.customProgramCacheKey = () => `obj-cracks-${uniformWear === null ? 'v' : uniformWear}${simpleKey(material)}`;
}

function materialOf(kind: BatchKind): THREE.Material {
  switch (kind) {
    case 'matte':
      return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
    case 'metal':
      return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.8 });
    case 'glass':
      return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.1, metalness: 0, transparent: true, opacity: 0.35, depthWrite: false });
    case 'glow':
      return new THREE.MeshBasicMaterial({ vertexColors: true });
    case 'ghost':
      return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, transparent: true, opacity: GHOST_OPACITY, depthWrite: false });
  }
}

export function createObjectMaterials(o: { pattern?(name: string): THREE.Texture | null }): ObjectMaterials {
  const source = o.pattern?.('cracks') ?? null;
  // the runtime's own texture stays as it is: a clone with its own wrapping
  const map = source ? source.clone() : null;
  if (map) {
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.needsUpdate = true;
  }
  const batch = new Map<BatchKind, THREE.Material>();
  const alone = new Map<string, THREE.Material>();
  return {
    material(kind) {
      let m = batch.get(kind);
      if (!m) {
        m = materialOf(kind);
        if (map && kind !== 'ghost') crack(m, map, null);
        batch.set(kind, m);
      }
      return m;
    },
    alone(kind, wear) {
      const k = `${kind}|${wear}`;
      let m = alone.get(k);
      if (!m) {
        m = materialOf(kind);
        (m as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial).color.setScalar(WEAR_DARK[wear]);
        if (map && wear > 0) crack(m, map, WEAR_CRACKS[wear]);
        alone.set(k, m);
      }
      return m;
    },
    dispose() {
      for (const m of batch.values()) m.dispose();
      for (const m of alone.values()) m.dispose();
      batch.clear();
      alone.clear();
      map?.dispose();
    },
  };
}
