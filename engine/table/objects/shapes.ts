// The geometry of an object whose shape is its own: plain, non-indexed geometries with a position, a normal and a
// colour per vertex, one per material kind, in the object's frame (metres, y up, the origin in the middle of the base,
// the front along +Z). Public: the object layer, the ghosts of the tools and the pieces of a break build from it.

import * as THREE from 'three';
import type { PartMat, ShapePart, ShapeSpec, Vec3 } from '../../../shared/model.ts';
import type { ShapeMesh } from './types.ts';

/** Sides of a cylinder part, and the segments of a ball around and from pole to pole. */
const CYL_SIDES = 12;
const BALL_AROUND = 12;
const BALL_DOWN = 8;
/** A model's stand-in box per metre of its height. */
const STAND_IN_WIDTH = 0.6;
/** Rings of the half sphere that rounds each end of a tube. */
const CAP_RINGS = 4;

export interface ShapeOptions {
  /** A device the engine calls weak: a coarser tube. */
  weak?: boolean;
}

const ORDER: readonly PartMat[] = ['matte', 'metal', 'glass', 'glow'];

/** Only what a batch copies: positions, normals and colours, without an index. */
function plain(g: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const flat = g.index !== null ? g.toNonIndexed() : g;
  if (flat !== g) g.dispose();
  if (!flat.getAttribute('normal')) flat.computeVertexNormals();
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', flat.getAttribute('position'));
  out.setAttribute('normal', flat.getAttribute('normal'));
  const n = flat.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  flat.dispose();
  return out;
}

/** One geometry out of several of the same material. */
function join(list: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (list.length === 1) return list[0];
  const names = ['position', 'normal', 'color'] as const;
  const total = list.reduce((s, g) => s + g.getAttribute('position').count, 0);
  const out = new THREE.BufferGeometry();
  for (const name of names) {
    const data = new Float32Array(total * 3);
    let o = 0;
    for (const g of list) {
      const a = g.getAttribute(name);
      data.set(a.array as Float32Array, o);
      o += a.count * 3;
    }
    out.setAttribute(name, new THREE.BufferAttribute(data, 3));
  }
  for (const g of list) g.dispose();
  return out;
}

function partGeometry(p: ShapePart): THREE.BufferGeometry {
  const [x, y, z] = p.at;
  if (p.kind === 'box') {
    const g = new THREE.BoxGeometry(p.size[0], p.size[1], p.size[2]);
    g.translate(0, p.size[1] / 2, 0);
    if (p.ry) g.rotateY(p.ry);
    g.translate(x, y, z);
    return g;
  }
  if (p.kind === 'cyl') {
    const g = new THREE.CylinderGeometry(p.top ?? p.r, p.r, p.h, CYL_SIDES);
    g.translate(x, y + p.h / 2, z);
    return g;
  }
  const g = new THREE.SphereGeometry(p.r, BALL_AROUND, BALL_DOWN);
  g.translate(x, y, z);
  return g;
}

const UP = new THREE.Vector3(0, 1, 0);

/** A half sphere at `at`, its pole along `dir`. */
function cap(at: THREE.Vector3, dir: THREE.Vector3, r: number, sides: number): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(r, sides, CAP_RINGS, 0, Math.PI * 2, 0, Math.PI / 2);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir));
  g.translate(at.x, at.y, at.z);
  return g;
}

function tubeGeometry(pts: readonly Vec3[], r: number, weak: boolean): THREE.BufferGeometry[] {
  const points = pts.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  const n = points.length;
  const sides = weak ? 6 : 8;
  const curve: THREE.Curve<THREE.Vector3> = n === 2
    ? new THREE.LineCurve3(points[0], points[1])
    : new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const segments = n === 2 ? 1 : weak ? Math.min(3 * (n - 1), 96) : Math.min(6 * (n - 1), 192);
  const body = new THREE.TubeGeometry(curve, segments, r, sides, false);
  const start = curve.getTangent(0).negate().normalize();
  const end = curve.getTangent(1).normalize();
  return [body, cap(points[0], start, r, sides), cap(points[n - 1], end, r, sides)];
}

function prismGeometry(shape: Extract<ShapeSpec, { kind: 'prism' }>): THREE.BufferGeometry {
  if (shape.axis === 'z') {
    const outline = new THREE.Shape(shape.outline.map(([x, y]) => new THREE.Vector2(x, y)));
    return new THREE.ExtrudeGeometry(outline, { depth: shape.h, bevelEnabled: false });
  }
  // as slab() of engine/room.ts: drawn over [x, -z], pulled up and stood on its base
  const outline = new THREE.Shape(shape.outline.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(outline, { depth: shape.h, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  return g;
}

/**
 * The geometry of a shape: one entry per material kind it uses, in the order matte, metal, glass, glow. A model is its
 * stand-in box, 0.6 × height wide in its colour: the layer loads the model itself.
 */
export function buildShape(shape: ShapeSpec, o: ShapeOptions = {}): ShapeMesh[] {
  const byMat = new Map<PartMat, THREE.BufferGeometry[]>();
  const put = (mat: PartMat | undefined, g: THREE.BufferGeometry, color: string) => {
    const k = mat ?? 'matte';
    let list = byMat.get(k);
    if (!list) byMat.set(k, (list = []));
    list.push(plain(g, new THREE.Color(color)));
  };
  switch (shape.kind) {
    case 'parts':
      for (const p of shape.parts) put(p.mat, partGeometry(p), p.color);
      break;
    case 'model': {
      const w = STAND_IN_WIDTH * shape.height;
      const g = new THREE.BoxGeometry(w, shape.height, w);
      g.translate(0, shape.height / 2, 0);
      put('matte', g, shape.color);
      break;
    }
    case 'tube':
      for (const g of tubeGeometry(shape.pts, shape.r, o.weak === true)) put(shape.mat, g, shape.color);
      break;
    case 'prism':
      put(shape.mat, prismGeometry(shape), shape.color);
      break;
  }
  return ORDER.filter((m) => byMat.has(m)).map((mat) => ({ mat, geometry: join(byMat.get(mat) ?? []) }));
}

/** Vertices of every geometry of a shape: what decides whether it is heavy. */
export function shapeVerts(meshes: readonly ShapeMesh[]): number {
  return meshes.reduce((s, m) => s + m.geometry.getAttribute('position').count, 0);
}

export function disposeShape(meshes: readonly ShapeMesh[]): void {
  for (const m of meshes) m.geometry.dispose();
}
