// The pen the parts of an assembled figure are drawn with: shapes placed on body frames, recorded, and baked at the
// end into one set of plain arrays. No renderer and no DOM; three.js lends its geometry builders and its math.

import * as THREE from 'three';
import type { ColorKey, FigureSpec } from '../../../shared/figure.ts';
import type { FrameName, P3, RigMetrics } from './rig.ts';

export type Paint = ColorKey | 'white' | 'dark' | 'metal' | 'wood' | 'paper';

export interface Pen {
  /** Shapes that follow are placed in this body frame; coordinates are metres. */
  on(frame: FrameName): Pen;
  /** Shapes that follow take this colour; shade < 1 darkens, > 1 lightens. */
  paint(key: Paint, shade?: number): Pen;
  /** Shapes that follow ignore lighting by this share, 0..1: orbs, glowing eyes. */
  glow(k: number): Pen;
  sphere(r: number): Shape;
  /** Part of a sphere from the pole down to `sweep` radians, open below: hair caps, hoods, helmets. */
  dome(r: number, sweep: number): Shape;
  /** Along Y, centred. */
  capsule(r: number, length: number): Shape;
  cylinder(rTop: number, rBottom: number, h: number, sides?: number): Shape;
  cone(r: number, h: number, sides?: number): Shape;
  box(w: number, h: number, d: number): Shape;
  /** In the XY plane. */
  torus(R: number, r: number, arc?: number): Shape;
  lathe(profile: ReadonlyArray<readonly [r: number, y: number]>, sides?: number): Shape;
  /** Tapered cylinder between two points with round ends: limbs, poles, blades. */
  rod(from: P3, to: P3, r: number, rEnd?: number): Shape;
  /** A smooth chain of rods through the points: tails, ponytails, horns. */
  tube(path: ReadonlyArray<P3>, r: number, rEnd?: number): Shape;
}

export interface Shape {
  at(x: number, y: number, z: number): Shape;
  /** Radians, order YXZ. */
  turn(rx: number, ry: number, rz: number): Shape;
  stretch(sx: number, sy: number, sz: number): Shape;
  /** Also emit the copy mirrored across X = 0 of the root frame (right and left frames swap). */
  mirror(): Shape;
}

export interface BakedFigure {
  position: Float32Array;
  normal: Float32Array;
  /** Linear RGB. */
  color: Float32Array;
  /** Normals averaged over coincident vertices of a shape, for the outline hull. */
  onormal: Float32Array;
  glow: Float32Array;
  index: Uint16Array | Uint32Array;
  triangles: number;
  min: P3;
  max: P3;
}

export interface PenRecorder extends Pen {
  /** Before each part: frame 'root', paint 'dark', glow 0. */
  reset(): void;
  /** Triangles recorded so far. */
  triangles(): number;
  bake(): BakedFigure;
}

const FIXED: Readonly<Record<Exclude<Paint, ColorKey>, string>> = {
  white: '#f4f1ea',
  dark: '#23252b',
  metal: '#aab2bd',
  wood: '#7a5a3c',
  paper: '#efe6d0',
};

type Prim =
  | { kind: 'sphere'; r: number }
  | { kind: 'dome'; r: number; sweep: number }
  | { kind: 'capsule'; r: number; length: number }
  | { kind: 'cylinder'; rTop: number; rBottom: number; h: number; sides: number | undefined }
  | { kind: 'cone'; r: number; h: number; sides: number | undefined }
  | { kind: 'box'; w: number; h: number; d: number }
  | { kind: 'torus'; R: number; r: number; arc: number }
  | { kind: 'lathe'; profile: ReadonlyArray<readonly [number, number]>; sides: number | undefined }
  | { kind: 'rod'; length: number; r: number; rEnd: number }
  | { kind: 'tube'; path: ReadonlyArray<P3>; r: number; rEnd: number };

interface Stroke {
  prim: Prim;
  frame: FrameName;
  color: readonly [number, number, number];
  glow: number;
  at: P3;
  turn: P3;
  stretch: P3;
  mirror: boolean;
  /** Placement the primitive brings itself, inside the shape's own transform: a rod from one point to another. */
  base: THREE.Matrix4 | null;
}

/** One primitive, triangulated: what a cached entry holds. */
interface Piece {
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
  /** Vertices at one spot share a weld group, which gives them one outline normal. */
  weld: Uint32Array;
  welds: number;
}

// ── Primitives ─────────────────────────────────────────────────────────────────

/** Primitives cached by their rounded parameters and level of detail. */
const pieces = new Map<string, Piece>();
const PIECES_MAX = 512;

const mm = (v: number) => Math.round(v * 1000) / 1000 + 0;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Segments for a shape of this size: small things get few, so that every slot keeps to its triangle budget. */
const steps = (size: number, base: number, perMetre: number, lo: number, hi: number) => clamp(Math.round(base + size * perMetre), lo, hi);
const ROUND_END = Math.SQRT1_2;

/** Three's geometry as plain arrays, without triangles that have no area (poles of a capsule or a lathe). */
function fromGeometry(g: THREE.BufferGeometry): Piece {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const src = g.index ? Array.from(g.index.array) : Array.from({ length: pos.count }, (_, i) => i);
  g.dispose();
  const position = new Float32Array(pos.count * 3);
  const normal = new Float32Array(pos.count * 3);
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    position[i * 3] = pos.getX(i);
    position[i * 3 + 1] = pos.getY(i);
    position[i * 3 + 2] = pos.getZ(i);
    n.fromBufferAttribute(nor, i);
    if (n.lengthSq() > 0) n.normalize();
    n.toArray(normal, i * 3);
  }
  return finish(position, normal, src);
}

function finish(position: Float32Array, normal: Float32Array, src: readonly number[]): Piece {
  const same = (a: number, b: number) =>
    Math.abs(position[a * 3] - position[b * 3]) < 1e-9 &&
    Math.abs(position[a * 3 + 1] - position[b * 3 + 1]) < 1e-9 &&
    Math.abs(position[a * 3 + 2] - position[b * 3 + 2]) < 1e-9;
  const kept: number[] = [];
  for (let t = 0; t < src.length; t += 3) {
    const [a, b, c] = [src[t], src[t + 1], src[t + 2]];
    if (!same(a, b) && !same(b, c) && !same(a, c)) kept.push(a, b, c);
  }
  const count = position.length / 3;
  const weld = new Uint32Array(count);
  const groups = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(position[i * 3] * 1e5)},${Math.round(position[i * 3 + 1] * 1e5)},${Math.round(position[i * 3 + 2] * 1e5)}`;
    let g = groups.get(key);
    if (g === undefined) {
      g = groups.size;
      groups.set(key, g);
    }
    weld[i] = g;
  }
  return { position, normal, index: Uint32Array.from(kept), weld, welds: groups.size };
}

/** A tapered tube along a smooth curve through the points, closed at both ends. */
function tubePiece(path: ReadonlyArray<P3>, r: number, rEnd: number, sides: number): Piece {
  const curve = new THREE.CatmullRomCurve3(path.map((p) => new THREE.Vector3(p[0], p[1], p[2])), false, 'centripetal');
  const n = Math.max(1, (path.length - 1) * 3);
  const frames = curve.computeFrenetFrames(n, false);
  const count = (n + 1) * sides + 2;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const p = new THREE.Vector3();
  const dir = new THREE.Vector3();
  for (let i = 0; i <= n; i++) {
    curve.getPointAt(i / n, p);
    const radius = r + (rEnd - r) * (i / n);
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      dir.copy(frames.normals[i]).multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i], Math.sin(a)).normalize();
      const v = i * sides + j;
      dir.toArray(normal, v * 3);
      position[v * 3] = p.x + dir.x * radius;
      position[v * 3 + 1] = p.y + dir.y * radius;
      position[v * 3 + 2] = p.z + dir.z * radius;
    }
  }
  const start = (n + 1) * sides;
  const end = start + 1;
  curve.getPointAt(0, p).toArray(position, start * 3);
  frames.tangents[0].clone().negate().toArray(normal, start * 3);
  curve.getPointAt(1, p).toArray(position, end * 3);
  frames.tangents[n].toArray(normal, end * 3);

  const index: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * sides + j;
      const b = (i + 1) * sides + j;
      const c = i * sides + ((j + 1) % sides);
      const d = (i + 1) * sides + ((j + 1) % sides);
      index.push(a, c, b, c, d, b);
    }
  }
  for (let j = 0; j < sides; j++) {
    const next = (j + 1) % sides;
    index.push(start, next, j);
    index.push(end, n * sides + j, n * sides + next);
  }
  return finish(position, normal, index);
}

/** The profile of a rod along +Y from 0 to `length`, each end rounded by its own radius. */
function rodProfile(length: number, r: number, rEnd: number): THREE.Vector2[] {
  return [
    new THREE.Vector2(0, -r),
    new THREE.Vector2(r * ROUND_END, -r * ROUND_END),
    new THREE.Vector2(r, 0),
    new THREE.Vector2(rEnd, length),
    new THREE.Vector2(rEnd * ROUND_END, length + rEnd * ROUND_END),
    new THREE.Vector2(0, length + rEnd),
  ];
}

/** `k` is the largest stretch of the shape: what decides how many segments its size needs. */
function pieceOf(prim: Prim, k: number): Piece {
  const { key, make } = recipeOf(prim, k);
  let piece = pieces.get(key);
  if (piece) return piece;
  piece = make();
  if (pieces.size >= PIECES_MAX) {
    const oldest = pieces.keys().next().value;
    if (oldest !== undefined) pieces.delete(oldest);
  }
  pieces.set(key, piece);
  return piece;
}

function recipeOf(prim: Prim, k: number): { key: string; make: () => Piece } {
  switch (prim.kind) {
    case 'sphere': {
      const r = mm(prim.r);
      const w = steps(r * k, 4, 64, 6, 16);
      const h = Math.max(4, Math.round(w * 0.62));
      return { key: `sphere|${r}|${w}|${h}`, make: () => fromGeometry(new THREE.SphereGeometry(r, w, h)) };
    }
    case 'dome': {
      const r = mm(prim.r);
      const sweep = mm(clamp(prim.sweep, 0.05, Math.PI));
      const w = steps(r * k, 4, 64, 6, 16);
      const h = clamp(Math.round((w * sweep) / Math.PI), 3, 8);
      return { key: `dome|${r}|${sweep}|${w}|${h}`, make: () => fromGeometry(new THREE.SphereGeometry(r, w, h, 0, Math.PI * 2, 0, sweep)) };
    }
    case 'capsule': {
      const r = mm(prim.r);
      const length = mm(Math.max(0, prim.length));
      const radial = steps(r * k, 4, 60, 6, 10);
      const cap = radial >= 9 ? 3 : 2;
      return { key: `capsule|${r}|${length}|${radial}`, make: () => fromGeometry(new THREE.CapsuleGeometry(r, length, cap, radial)) };
    }
    case 'cylinder': {
      const [rTop, rBottom, h] = [mm(prim.rTop), mm(prim.rBottom), mm(prim.h)];
      const sides = prim.sides ?? steps(Math.max(rTop, rBottom) * k, 6, 40, 6, 12);
      return { key: `cylinder|${rTop}|${rBottom}|${h}|${sides}`, make: () => fromGeometry(new THREE.CylinderGeometry(rTop, rBottom, h, sides)) };
    }
    case 'cone': {
      const [r, h] = [mm(prim.r), mm(prim.h)];
      const sides = prim.sides ?? steps(r * k, 6, 40, 6, 12);
      return { key: `cone|${r}|${h}|${sides}`, make: () => fromGeometry(new THREE.ConeGeometry(r, h, sides)) };
    }
    case 'box': {
      const [w, h, d] = [mm(prim.w), mm(prim.h), mm(prim.d)];
      return { key: `box|${w}|${h}|${d}`, make: () => fromGeometry(new THREE.BoxGeometry(w, h, d)) };
    }
    case 'torus': {
      const [R, r] = [mm(prim.R), mm(prim.r)];
      const arc = mm(clamp(prim.arc, 0.05, Math.PI * 2));
      const tubular = Math.max(3, Math.round((steps(R * k, 6, 80, 8, 20) * arc) / (Math.PI * 2)));
      const radial = steps(r * k, 4, 60, 4, 8);
      return { key: `torus|${R}|${r}|${arc}|${radial}|${tubular}`, make: () => fromGeometry(new THREE.TorusGeometry(R, r, radial, tubular, arc)) };
    }
    case 'lathe': {
      // the lathe's normals point outwards only for a profile that runs upwards
      const ordered = prim.profile.length > 1 && prim.profile[0][1] > prim.profile[prim.profile.length - 1][1] ? [...prim.profile].reverse() : prim.profile;
      const points = ordered.map(([x, y]) => [mm(Math.abs(x)), mm(y)] as const);
      const widest = points.reduce((m, p) => Math.max(m, p[0]), 0);
      const sides = prim.sides ?? steps(widest * k, 6, 40, 6, 12);
      const key = `lathe|${points.map((p) => p.join(',')).join(';')}|${sides}`;
      return { key, make: () => fromGeometry(new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), sides)) };
    }
    case 'rod': {
      const [length, r, rEnd] = [mm(prim.length), mm(prim.r), mm(prim.rEnd)];
      const sides = steps(Math.max(r, rEnd) * k, 4, 60, 6, 10);
      return { key: `rod|${length}|${r}|${rEnd}|${sides}`, make: () => fromGeometry(new THREE.LatheGeometry(rodProfile(length, r, rEnd), sides)) };
    }
    case 'tube': {
      const path = prim.path.map((p) => [mm(p[0]), mm(p[1]), mm(p[2])] as const);
      const [r, rEnd] = [mm(prim.r), mm(prim.rEnd)];
      const sides = steps(Math.max(r, rEnd) * k, 4, 60, 6, 10);
      return { key: `tube|${path.map((p) => p.join(',')).join(';')}|${r}|${rEnd}|${sides}`, make: () => tubePiece(path, r, rEnd, sides) };
    }
  }
}

// ── Colour ─────────────────────────────────────────────────────────────────────

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** '#rrggbb' with a shade, in the linear working space the vertex colours are drawn in. */
function linear(hex: string, shade: number): [number, number, number] {
  const ok = /^#[0-9a-f]{6}$/i.test(hex) ? hex : FIXED.dark;
  const k = Number.isFinite(shade) ? Math.max(0, shade) : 1;
  const out: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const c = Number.parseInt(ok.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    // shading works on the colour as it is seen, so a shade of 0.8 looks a fifth darker
    const shaded = k <= 1 ? c * k : c + (1 - c) * Math.min(1, k - 1);
    out[i] = toLinear(shaded);
  }
  return out;
}

// ── The recorder ───────────────────────────────────────────────────────────────

const MIRROR = new THREE.Matrix4().makeScale(-1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);

/** A stretch of zero would leave no normal to compute. */
const solid = (v: number) => (Math.abs(v) < 1e-4 ? (v < 0 ? -1e-4 : 1e-4) : v);

export function createPen(rig: RigMetrics, colors: FigureSpec['colors']): PenRecorder {
  const strokes: Stroke[] = [];
  const frameMatrix = new Map<FrameName, THREE.Matrix4>();
  for (const [name, f] of Object.entries(rig.frames) as [FrameName, { p: P3; r: P3 }][]) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(f.r[0], f.r[1], f.r[2], 'YXZ'));
    frameMatrix.set(name, new THREE.Matrix4().compose(new THREE.Vector3(f.p[0], f.p[1], f.p[2]), q, new THREE.Vector3(1, 1, 1)));
  }

  let frame: FrameName = 'root';
  let color = linear(FIXED.dark, 1);
  let glow = 0;

  function record(prim: Prim, base: THREE.Matrix4 | null = null): Shape {
    const s: Stroke = { prim, frame, color, glow, at: [0, 0, 0], turn: [0, 0, 0], stretch: [1, 1, 1], mirror: false, base };
    strokes.push(s);
    const shape: Shape = {
      at(x, y, z) {
        s.at = [x, y, z];
        return shape;
      },
      turn(rx, ry, rz) {
        s.turn = [rx, ry, rz];
        return shape;
      },
      stretch(sx, sy, sz) {
        s.stretch = [solid(sx), solid(sy), solid(sz)];
        return shape;
      },
      mirror() {
        s.mirror = true;
        return shape;
      },
    };
    return shape;
  }

  const largest = (s: Stroke) => Math.max(Math.abs(s.stretch[0]), Math.abs(s.stretch[1]), Math.abs(s.stretch[2]));
  const resolve = (s: Stroke) => pieceOf(s.prim, largest(s));

  function matrixOf(s: Stroke): THREE.Matrix4 {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(s.turn[0], s.turn[1], s.turn[2], 'YXZ'));
    const local = new THREE.Matrix4().compose(new THREE.Vector3(...s.at), q, new THREE.Vector3(...s.stretch));
    const m = (frameMatrix.get(s.frame) ?? new THREE.Matrix4()).clone().multiply(local);
    return s.base ? m.multiply(s.base) : m;
  }

  const pen: PenRecorder = {
    on(name) {
      frame = name;
      return pen;
    },
    paint(key, shade = 1) {
      const hex = key in FIXED ? FIXED[key as keyof typeof FIXED] : colors[key as ColorKey];
      color = linear(hex, shade);
      return pen;
    },
    glow(k) {
      glow = Number.isFinite(k) ? clamp(k, 0, 1) : 0;
      return pen;
    },
    sphere: (r) => record({ kind: 'sphere', r }),
    dome: (r, sweep) => record({ kind: 'dome', r, sweep }),
    capsule: (r, length) => record({ kind: 'capsule', r, length }),
    cylinder: (rTop, rBottom, h, sides) => record({ kind: 'cylinder', rTop, rBottom, h, sides }),
    cone: (r, h, sides) => record({ kind: 'cone', r, h, sides }),
    box: (w, h, d) => record({ kind: 'box', w, h, d }),
    torus: (R, r, arc = Math.PI * 2) => record({ kind: 'torus', R, r, arc }),
    lathe: (profile, sides) => record({ kind: 'lathe', profile, sides }),
    rod(from, to, r, rEnd = r) {
      const dir = new THREE.Vector3(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
      const length = dir.length();
      const q = length > 1e-9 ? new THREE.Quaternion().setFromUnitVectors(UP, dir.divideScalar(length)) : new THREE.Quaternion();
      const base = new THREE.Matrix4().compose(new THREE.Vector3(from[0], from[1], from[2]), q, new THREE.Vector3(1, 1, 1));
      return record({ kind: 'rod', length, r, rEnd }, base);
    },
    tube: (path, r, rEnd = r) => record(path.length >= 2 ? { kind: 'tube', path, r, rEnd } : { kind: 'sphere', r }),

    reset() {
      frame = 'root';
      color = linear(FIXED.dark, 1);
      glow = 0;
    },
    triangles() {
      let sum = 0;
      for (const s of strokes) sum += (resolve(s).index.length / 3) * (s.mirror ? 2 : 1);
      return sum;
    },
    bake() {
      const resolved = strokes.map((s) => ({ s, piece: resolve(s), copies: s.mirror ? 2 : 1 }));
      let vertices = 0;
      let indices = 0;
      for (const { piece, copies } of resolved) {
        vertices += (piece.position.length / 3) * copies;
        indices += piece.index.length * copies;
      }
      const position = new Float32Array(vertices * 3);
      const normal = new Float32Array(vertices * 3);
      const color = new Float32Array(vertices * 3);
      const onormal = new Float32Array(vertices * 3);
      const glowOut = new Float32Array(vertices);
      const index = vertices <= 0xffff ? new Uint16Array(indices) : new Uint32Array(indices);
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];

      const p = new THREE.Vector3();
      const n = new THREE.Vector3();
      const nm = new THREE.Matrix3();
      let v0 = 0;
      let i0 = 0;
      const emit = (piece: Piece, m: THREE.Matrix4, s: Stroke): void => {
        nm.getNormalMatrix(m);
        // a reflection turns the faces inside out unless the winding turns with it
        const flip = m.determinant() < 0;
        const count = piece.position.length / 3;
        const sums = new Float64Array(piece.welds * 3);
        for (let v = 0; v < count; v++) {
          const o = (v0 + v) * 3;
          p.fromArray(piece.position, v * 3).applyMatrix4(m);
          p.toArray(position, o);
          for (let k = 0; k < 3; k++) {
            min[k] = Math.min(min[k], position[o + k]);
            max[k] = Math.max(max[k], position[o + k]);
          }
          n.fromArray(piece.normal, v * 3).applyMatrix3(nm).normalize();
          n.toArray(normal, o);
          const w = piece.weld[v] * 3;
          sums[w] += n.x;
          sums[w + 1] += n.y;
          sums[w + 2] += n.z;
          color[o] = s.color[0];
          color[o + 1] = s.color[1];
          color[o + 2] = s.color[2];
          glowOut[v0 + v] = s.glow;
        }
        for (let v = 0; v < count; v++) {
          const o = (v0 + v) * 3;
          const w = piece.weld[v] * 3;
          n.set(sums[w], sums[w + 1], sums[w + 2]);
          if (n.lengthSq() < 1e-12) n.fromArray(normal, o);
          n.normalize().toArray(onormal, o);
        }
        const tri = piece.index;
        for (let t = 0; t < tri.length; t += 3) {
          index[i0 + t] = v0 + tri[t];
          index[i0 + t + 1] = v0 + (flip ? tri[t + 2] : tri[t + 1]);
          index[i0 + t + 2] = v0 + (flip ? tri[t + 1] : tri[t + 2]);
        }
        v0 += count;
        i0 += tri.length;
      };

      for (const { s, piece } of resolved) {
        const m = matrixOf(s);
        emit(piece, m, s);
        if (s.mirror) emit(piece, MIRROR.clone().multiply(m), s);
      }
      const corner = (c: number[]): P3 => (vertices > 0 ? [c[0], c[1], c[2]] : [0, 0, 0]);
      return { position, normal, color, onormal, glow: glowOut, index, triangles: indices / 3, min: corner(min), max: corner(max) };
    },
  };
  return pen;
}
