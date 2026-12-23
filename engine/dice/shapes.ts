// The dice as convex solids: vertices, faces with outward normals, the number each face carries, and the turns that
// map a die onto itself. Pure; the simulation and the meshes both read it.

import { cross, dot, len, norm, qfromMatrix, qrot, scale, sub, type Q, type V3 } from './math.ts';

export const SHAPE_KINDS = [4, 6, 8, 10, 12, 20] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];
/** How a d10 is written: 1..10, the tens of a d100 (00..90) or its units (0..9). */
export type LabelStyle = 'plain' | 'tens' | 'units';

export interface Face {
  /** Vertex indices, counter-clockwise seen from outside. */
  verts: number[];
  normal: V3;
  center: V3;
  /** Unit vector in the face's plane: where the top of its number points. */
  up: V3;
}

export interface Shape {
  kind: ShapeKind;
  verts: V3[];
  faces: Face[];
  /** The number each face carries (1..kind), by face index. */
  labels: number[];
  /** The d4: the value is the face it lies on, written at the top corner. */
  readDown: boolean;
  /** Distance from the centre to the farthest vertex. */
  radius: number;
  /** The rotations that map the vertex set onto itself, the identity included. */
  syms: Q[];
}

const PHI = (1 + Math.sqrt(5)) / 2;
/** Farthest vertex from the centre, chosen so the dice look of one size on the table. */
const RADIUS: Record<ShapeKind, number> = { 4: 1.3, 6: 1.12, 8: 1.12, 10: 1.08, 12: 1.08, 20: 1.08 };

function rawVerts(kind: ShapeKind): V3[] {
  switch (kind) {
    case 4:
      return [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];
    case 6: {
      const out: V3[] = [];
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) out.push([x, y, z]);
      return out;
    }
    case 8:
      return [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    case 10: {
      // pentagonal trapezohedron: two apexes and a zig-zag ring; the apex height keeps every kite flat
      const z = 0.105;
      const c = Math.cos(Math.PI / 5);
      const h = (z * (1 + c)) / (1 - c);
      const out: V3[] = [[0, h, 0], [0, -h, 0]];
      for (let k = 0; k < 10; k++) {
        const a = (k * Math.PI) / 5;
        out.push([Math.cos(a), k % 2 === 0 ? z : -z, Math.sin(a)]);
      }
      return out;
    }
    case 12: {
      const out: V3[] = [];
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) out.push([x, y, z]);
      for (const a of [-1, 1]) {
        for (const b of [-1, 1]) {
          out.push([0, a / PHI, b * PHI]);
          out.push([a / PHI, b * PHI, 0]);
          out.push([a * PHI, 0, b / PHI]);
        }
      }
      return out;
    }
    case 20: {
      const out: V3[] = [];
      for (const a of [-1, 1]) {
        for (const b of [-1, 1]) {
          out.push([0, a, b * PHI]);
          out.push([a, b * PHI, 0]);
          out.push([b * PHI, 0, a]);
        }
      }
      return out;
    }
  }
}

/** The faces of the convex hull of a small vertex set: every plane through three vertices with all others behind it. */
function hullFaces(verts: V3[]): Face[] {
  const eps = 1e-7;
  const faces: Face[] = [];
  const n = verts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      for (let k = j + 1; k < n; k++) {
        let normal = cross(sub(verts[j], verts[i]), sub(verts[k], verts[i]));
        if (len(normal) < 1e-9) continue;
        normal = norm(normal);
        let d = dot(normal, verts[i]);
        if (d < 0) {
          normal = scale(normal, -1);
          d = -d;
        }
        if (verts.some((v) => dot(normal, v) > d + eps)) continue;
        if (faces.some((f) => dot(f.normal, normal) > 1 - 1e-9)) continue;
        const on = verts.map((_, m) => m).filter((m) => Math.abs(dot(normal, verts[m]) - d) < 1e-6);
        const center = scale(on.reduce<V3>((s, m) => [s[0] + verts[m][0], s[1] + verts[m][1], s[2] + verts[m][2]], [0, 0, 0]), 1 / on.length);
        // order around the normal, counter-clockwise from outside
        const e1 = norm(sub(verts[on[0]], center));
        const e2 = cross(normal, e1);
        on.sort((a, b) => {
          const pa = sub(verts[a], center);
          const pb = sub(verts[b], center);
          return Math.atan2(dot(pa, e2), dot(pa, e1)) - Math.atan2(dot(pb, e2), dot(pb, e1));
        });
        // the number's top points at the farthest corner (a kite's apex); the first of equals for a regular face
        let top = on[0];
        for (const m of on) if (len(sub(verts[m], center)) > len(sub(verts[top], center)) + 1e-6) top = m;
        faces.push({ verts: on, normal, center, up: norm(sub(verts[top], center)) });
      }
    }
  }
  return faces;
}

/** Opposite faces carry numbers that add up to n + 1; without opposite faces (the d4) in face order. */
function assignLabels(faces: Face[]): number[] {
  const labels = faces.map(() => 0);
  const n = faces.length;
  let next = 1;
  faces.forEach((f, i) => {
    if (labels[i]) return;
    const j = faces.findIndex((g, m) => !labels[m] && m !== i && dot(g.normal, f.normal) < -0.999);
    labels[i] = next;
    if (j >= 0) labels[j] = n + 1 - next;
    next++;
  });
  return labels;
}

/** Every rotation that takes face 0 onto some face, corner onto corner, and the whole vertex set onto itself. */
function symmetries(verts: V3[], faces: Face[]): Q[] {
  const frame = (f: Face, corner: number): V3[] => {
    const e = norm(sub(verts[f.verts[corner]], f.center));
    return [f.normal, e, cross(f.normal, e)];
  };
  const [a0, a1, a2] = frame(faces[0], 0);
  const out: Q[] = [];
  for (const f of faces) {
    for (let c = 0; c < f.verts.length; c++) {
      const [b0, b1, b2] = frame(f, c);
      // R = B · Aᵀ, columns of A and B are the two frames
      const m = [0, 1, 2].map((r) => [0, 1, 2].map((col) => b0[r] * a0[col] + b1[r] * a1[col] + b2[r] * a2[col]));
      const q = qfromMatrix(m);
      const maps = verts.every((v) => {
        const w = qrot(q, v);
        return verts.some((u) => Math.abs(u[0] - w[0]) + Math.abs(u[1] - w[1]) + Math.abs(u[2] - w[2]) < 1e-6);
      });
      if (!maps) continue;
      if (out.some((p) => Math.abs(p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3]) > 1 - 1e-9)) continue;
      out.push(q);
    }
  }
  return out;
}

const cache = new Map<ShapeKind, Shape>();

export function shapeOf(kind: ShapeKind): Shape {
  const hit = cache.get(kind);
  if (hit) return hit;
  const raw = rawVerts(kind);
  const far = Math.max(...raw.map(len));
  const verts = raw.map((v) => scale(v, RADIUS[kind] / far));
  const faces = hullFaces(verts);
  const shape: Shape = {
    kind,
    verts,
    faces,
    labels: assignLabels(faces),
    readDown: kind === 4,
    radius: RADIUS[kind],
    syms: symmetries(verts, faces),
  };
  cache.set(kind, shape);
  return shape;
}

/**
 * The number written on a face. The d4 writes one number at each corner: the label of the face opposite that corner,
 * so the three faces around the top corner all show the value of the face the die lies on.
 */
export function faceLabel(s: Shape, face: number, corner = 0): number {
  if (!s.readDown) return s.labels[face];
  const v = s.faces[face].verts[corner];
  const opposite = s.faces.findIndex((f) => !f.verts.includes(v));
  return s.labels[opposite];
}

/** The text on a face; 6 and 9 get a dot so they are not read upside down. */
export function labelText(kind: ShapeKind, style: LabelStyle, label: number): string {
  let text: string;
  if (style === 'tens') text = label === 10 ? '00' : `${label}0`;
  else if (style === 'units') text = label === 10 ? '0' : String(label);
  else text = String(label);
  return kind >= 6 && (text === '6' || text === '9') ? `${text}.` : text;
}

/** The value a die shows in orientation `q`: the top face, or the face it lies on for the d4. */
export function readFace(s: Shape, q: readonly number[]): number {
  let best = 0;
  let bestY = s.readDown ? Infinity : -Infinity;
  s.faces.forEach((f, i) => {
    const y = qrot(q, f.normal)[1];
    if (s.readDown ? y < bestY : y > bestY) {
      bestY = y;
      best = i;
    }
  });
  return s.labels[best];
}

/**
 * A turn of the die's numbering: drawn as `q · g`, a body that came to rest with face `up` up (down for the d4) shows
 * `value`. The solid is the same under every symmetry, so the motion looks the same; `pick` chooses among the turns
 * that fit, so equal results do not always sit the same way round.
 */
export function orientFor(s: Shape, up: number, value: number, pick = 0): Q {
  const from = s.labels.indexOf(value);
  if (from < 0) throw new RangeError(`d${s.kind} has no face ${value}`);
  const target = s.faces[up].normal;
  const fits = s.syms.filter((g) => dot(qrot(g, s.faces[from].normal), target) > 1 - 1e-6);
  return fits[((pick % fits.length) + fits.length) % fits.length];
}
