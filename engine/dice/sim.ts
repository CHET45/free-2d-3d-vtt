// A small deterministic rigid-body simulation of dice in a tray: a floor, four walls and a low ceiling, a fixed time
// step, seeded starting conditions. Each die is a convex solid whose corners touch the planes (sequential impulses with
// restitution and friction); dice push each other apart sideways, so they never stack. The throw runs to rest ahead of
// playback and is recorded at 60 frames a second. Past the cap of the preset, a die still moving glides to the nearest
// flat pose. Pure: no three.js, no DOM.

import { hash32, mulberry32 } from '../../shared/rng.ts';
import { cross, dot, qbetween, qmul, qnorm, qrandom, qrot, slerp, type Q, type V3 } from './math.ts';
import type { Shape } from './shapes.ts';

export type Quality = 'high' | 'low';

/** The tray's walls at floor level, in die units (a die is about one unit from centre to corner). */
export interface Bounds { minX: number; maxX: number; minZ: number; maxZ: number }

export interface SimInput {
  shapes: readonly Shape[];
  seed: number;
  bounds: Bounds;
  quality: Quality;
  /** Dice already resting in this part of the tray (another throw's), as circles in the floor's plane, die units. */
  obstacles?: readonly Obstacle[];
}

/** A die at rest that a throw must keep clear of: its centre and the radius of its sideways push. */
export interface Obstacle { x: number; z: number; r: number }

export interface SimResult {
  /** Frames a second of the recording. */
  fps: number;
  frames: number;
  /** Per die, 7 numbers a frame: x, y, z, qx, qy, qz, qw. */
  poses: Float32Array[];
  /** Seconds from the throw to the last die at rest. */
  duration: number;
  /** Per die, the index of the face that came up (the face it lies on, for the d4). */
  ups: number[];
  /** Per die: it was still moving at the cap and was glided to rest. */
  forced: boolean[];
  /** How many times a die hit the floor hard: what the low preset cuts. */
  bounces: number;
}

/** The longest throw, in seconds, by preset. The page's hard cap (ROLL_MAX − 0.5 s) leaves room around it. */
export const SIM_CAP: Record<Quality, number> = { high: 2.6, low: 2.0 };

const FPS = 60;
const SUB = 4;
const H = 1 / (FPS * SUB);
const ITER = 8;
const G = 55;
const CEIL = 7;
const SLOP = 0.004;
/** Seconds over which a die that is still moving at the cap glides to its flat pose. */
const GLIDE = 0.3;

interface Preset { floorE: number; wallE: number; soft: number; spin: number; speed: number }
const PRESETS: Record<Quality, Preset> = {
  high: { floorE: 0.4, wallE: 0.5, soft: 1.4, spin: 1, speed: 1 },
  low: { floorE: 0.12, wallE: 0.22, soft: 0.8, spin: 0.7, speed: 0.85 },
};

interface Plane { n: V3; o: number; e: number; mu: number; floor: boolean }

interface Body {
  s: Shape;
  p: V3;
  q: Q;
  v: V3;
  w: V3;
  invI: number;
  /** Radius of the sideways push between dice. */
  rs: number;
  awake: boolean;
  still: number;
  /** Seconds it has hardly moved without lying flat: leaning on a wall or another die. */
  stall: number;
  impact: boolean;
  forced: boolean;
  glide: { p0: V3; q0: Q; p1: V3; q1: Q; t0: number } | null;
}

interface Contact { r: V3; n: V3; bias: number; mu: number; jn: number; jt: V3 }

function planesOf(b: Bounds, pre: Preset): Plane[] {
  return [
    { n: [0, 1, 0], o: 0, e: pre.floorE, mu: 0.5, floor: true },
    { n: [1, 0, 0], o: b.minX, e: pre.wallE, mu: 0.2, floor: false },
    { n: [-1, 0, 0], o: -b.maxX, e: pre.wallE, mu: 0.2, floor: false },
    { n: [0, 0, 1], o: b.minZ, e: pre.wallE, mu: 0.2, floor: false },
    { n: [0, 0, -1], o: -b.maxZ, e: pre.wallE, mu: 0.2, floor: false },
    { n: [0, -1, 0], o: -CEIL, e: 0.3, mu: 0.1, floor: false },
  ];
}

/** The index of the face whose normal points most down, in orientation q. */
function bottomFace(s: Shape, q: Q): { face: number; y: number } {
  let face = 0;
  let y = Infinity;
  s.faces.forEach((f, i) => {
    const ny = qrot(q, f.normal)[1];
    if (ny < y) {
      y = ny;
      face = i;
    }
  });
  return { face, y };
}

/** The face that is read once the die lies on `bottom`: the top face, or the bottom one itself for the d4. */
function readIndex(s: Shape, q: Q): number {
  if (s.readDown) return bottomFace(s, q).face;
  let face = 0;
  let y = -Infinity;
  s.faces.forEach((f, i) => {
    const ny = qrot(q, f.normal)[1];
    if (ny > y) {
      y = ny;
      face = i;
    }
  });
  return face;
}

/** The radius of a die's sideways push: what other dice and later throws keep clear of. */
export const pushRadius = (s: Shape): number => s.radius * 0.85;

/** Pushes the point (x, z) of a die with push radius `r` out of every obstacle, in the floor's plane. */
function clearOf(x: number, z: number, r: number, obstacles: readonly Obstacle[]): [number, number] {
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (const o of obstacles) {
      const dx = x - o.x;
      const dz = z - o.z;
      const d = Math.hypot(dx, dz);
      const min = o.r + r;
      if (d >= min) continue;
      const nx = d > 1e-6 ? dx / d : 1;
      const nz = d > 1e-6 ? dz / d : 0;
      x = o.x + nx * min;
      z = o.z + nz * min;
      moved = true;
    }
    if (!moved) break;
  }
  return [x, z];
}

/**
 * The nearest pose flat on the floor: the lowest face turned straight down, the die clear of the obstacles and kept
 * inside the walls.
 */
export function restPose(s: Shape, p: readonly number[], q: Q, b: Bounds, obstacles: readonly Obstacle[] = []): { p: V3; q: Q } {
  const { face } = bottomFace(s, q);
  const q1 = qnorm(qmul(qbetween(qrot(q, s.faces[face].normal), [0, -1, 0]), q));
  const rot = s.verts.map((v) => qrot(q1, v));
  const lo = (k: number) => Math.min(...rot.map((r) => r[k]));
  const hi = (k: number) => Math.max(...rot.map((r) => r[k]));
  const clamp = (x: number, min: number, max: number) => Math.min(Math.max(x, min), max);
  const [x, z] = clearOf(p[0], p[2], pushRadius(s), obstacles);
  return { p: [clamp(x, b.minX - lo(0), b.maxX - hi(0)), -lo(1), clamp(z, b.minZ - lo(2), b.maxZ - hi(2))], q: q1 };
}

function launch(shapes: readonly Shape[], seed: number, b: Bounds, pre: Preset): Body[] {
  const rnd = mulberry32(hash32(seed, 0x0d1ce));
  const side = rnd() < 0.5 ? -1 : 1;
  const maxR = Math.max(...shapes.map((s) => s.radius));
  const margin = maxR + 0.15;
  const spacing = 2 * maxR * 0.9 + 0.25;
  const depth = b.maxZ - b.minZ - 2 * margin;
  const rows = Math.max(1, Math.floor(depth / spacing) + 1);
  const width = b.maxX - b.minX - 2 * margin;
  const zMid = (b.minZ + b.maxZ) / 2;
  // from one side, but never so far out that the dice end up crowded against the far wall of a wide tray
  const startX = side < 0 ? Math.max(b.minX + margin, -7) : Math.min(b.maxX - margin, 7);
  return shapes.map((s, i) => {
    const col = Math.floor(i / rows);
    const row = i % rows;
    const inRow = Math.min(rows, shapes.length - col * rows);
    const z = zMid + (row - (inRow - 1) / 2) * spacing + (rnd() - 0.5) * 0.4;
    const x = Math.min(Math.max(startX - side * Math.min(col * spacing, width), b.minX + margin), b.maxX - margin);
    const y = 2.2 + rnd() * 1.4 + (col % 2) * 0.5;
    const speed = (9 + rnd() * 6) * pre.speed;
    const v: V3 = [-side * speed, rnd() * 3 - 1, (rnd() - 0.5) * 7 - (z - zMid) * 0.8];
    const axis = qrot(qrandom(rnd(), rnd(), rnd()), [0, 0, 1]);
    const spin = (12 + rnd() * 18) * pre.spin;
    const rAvg = s.radius * 0.85;
    return {
      s,
      p: [x, y, Math.min(Math.max(z, b.minZ + margin), b.maxZ - margin)],
      q: qrandom(rnd(), rnd(), rnd()),
      v,
      w: [axis[0] * spin, axis[1] * spin, axis[2] * spin],
      invI: 1 / (0.4 * rAvg * rAvg),
      rs: pushRadius(s),
      awake: true,
      still: 0,
      stall: 0,
      impact: false,
      forced: false,
      glide: null,
    };
  });
}

function applyImpulse(d: Body, r: V3, j: V3): void {
  d.v[0] += j[0];
  d.v[1] += j[1];
  d.v[2] += j[2];
  const t = cross(r, j);
  d.w[0] += t[0] * d.invI;
  d.w[1] += t[1] * d.invI;
  d.w[2] += t[2] * d.invI;
}

function velAt(d: Body, r: V3): V3 {
  const wr = cross(d.w, r);
  return [d.v[0] + wr[0], d.v[1] + wr[1], d.v[2] + wr[2]];
}

/** One step of one awake die against the planes. Returns whether it touches the floor. */
function stepBody(d: Body, planes: Plane[], t: number, pre: Preset, counts: { bounces: number }): boolean {
  d.v[1] -= G * H;
  const rot = d.s.verts.map((v) => qrot(d.q, v));
  const contacts: Contact[] = [];
  let floor = false;
  let hard = false;
  for (const pl of planes) {
    for (const r of rot) {
      const dist = pl.n[0] * (d.p[0] + r[0]) + pl.n[1] * (d.p[1] + r[1]) + pl.n[2] * (d.p[2] + r[2]) - pl.o;
      if (dist >= SLOP) continue;
      const vn = dot(velAt(d, r), pl.n);
      if (pl.floor) {
        floor = true;
        if (vn < -3) hard = true;
      }
      contacts.push({ r, n: pl.n, bias: vn < -1 ? -pl.e * vn : 0, mu: pl.mu, jn: 0, jt: [0, 0, 0] });
    }
  }
  if (hard && !d.impact) counts.bounces++;
  d.impact = hard;

  for (let it = 0; it < ITER; it++) {
    for (const c of contacts) {
      const u = velAt(d, c.r);
      const vn = dot(u, c.n);
      const rn = cross(c.r, c.n);
      const kn = 1 + dot(rn, rn) * d.invI;
      const jn = Math.max(0, c.jn + (c.bias - vn) / kn);
      const dj = jn - c.jn;
      c.jn = jn;
      if (dj !== 0) applyImpulse(d, c.r, [c.n[0] * dj, c.n[1] * dj, c.n[2] * dj]);

      const u2 = velAt(d, c.r);
      const vn2 = dot(u2, c.n);
      const vt: V3 = [u2[0] - c.n[0] * vn2, u2[1] - c.n[1] * vn2, u2[2] - c.n[2] * vn2];
      const s = Math.hypot(vt[0], vt[1], vt[2]);
      if (s < 1e-9) continue;
      const tdir: V3 = [vt[0] / s, vt[1] / s, vt[2] / s];
      const rt = cross(c.r, tdir);
      const kt = 1 + dot(rt, rt) * d.invI;
      const next: V3 = [c.jt[0] - vt[0] / kt, c.jt[1] - vt[1] / kt, c.jt[2] - vt[2] / kt];
      const limit = c.mu * c.jn;
      const l = Math.hypot(next[0], next[1], next[2]);
      if (l > limit) {
        const k = limit / l;
        next[0] *= k;
        next[1] *= k;
        next[2] *= k;
      }
      const delta: V3 = [next[0] - c.jt[0], next[1] - c.jt[1], next[2] - c.jt[2]];
      c.jt = next;
      applyImpulse(d, c.r, delta);
    }
  }

  d.p[0] += d.v[0] * H;
  d.p[1] += d.v[1] * H;
  d.p[2] += d.v[2] * H;
  const dq = qmul([d.w[0], d.w[1], d.w[2], 0], d.q);
  d.q = qnorm([d.q[0] + dq[0] * 0.5 * H, d.q[1] + dq[1] * 0.5 * H, d.q[2] + dq[2] * 0.5 * H, d.q[3] + dq[3] * 0.5 * H]);

  // out of every plane by the deepest corner: position only, the velocity was settled above
  const rot2 = d.s.verts.map((v) => qrot(d.q, v));
  for (const pl of planes) {
    let deepest = 0;
    for (const r of rot2) {
      const dist = pl.n[0] * (d.p[0] + r[0]) + pl.n[1] * (d.p[1] + r[1]) + pl.n[2] * (d.p[2] + r[2]) - pl.o;
      if (dist < deepest) deepest = dist;
    }
    if (deepest < 0) {
      d.p[0] -= pl.n[0] * deepest;
      d.p[1] -= pl.n[1] * deepest;
      d.p[2] -= pl.n[2] * deepest;
    }
  }

  // air drag, rolling resistance on the floor, and a firmer hand once the throw is past its soft length
  const late = Math.max(0, t - pre.soft) * 8;
  const lin = Math.exp(-(0.1 + late + (floor ? 2 : 0)) * H);
  const ang = Math.exp(-(0.3 + late + (floor ? 5 : 0)) * H);
  d.v[0] *= lin;
  d.v[2] *= lin;
  if (floor || late > 0) d.v[1] *= lin;
  d.w[0] *= ang;
  d.w[1] *= ang;
  d.w[2] *= ang;
  return floor;
}

/** Dice push each other apart in the floor's plane only, so one never comes to rest on another. */
function separate(bodies: Body[], obstacles: readonly Obstacle[]): void {
  // another throw's resting dice do not move: a die that runs into one is pushed back and bounces off
  for (const a of bodies) {
    if (!a.awake || a.glide) continue;
    for (const o of obstacles) {
      const dx = a.p[0] - o.x;
      const dz = a.p[2] - o.z;
      const dist = Math.hypot(dx, dz);
      const min = o.r + a.rs;
      if (dist >= min) continue;
      const nx = dist > 1e-6 ? dx / dist : 1;
      const nz = dist > 1e-6 ? dz / dist : 0;
      a.p[0] = o.x + nx * min;
      a.p[2] = o.z + nz * min;
      const vn = a.v[0] * nx + a.v[2] * nz;
      if (vn < 0) {
        a.v[0] -= nx * vn * 1.3;
        a.v[2] -= nz * vn * 1.3;
      }
    }
  }
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i];
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j];
      if (!a.awake && !b.awake) continue;
      if (a.glide || b.glide) continue;
      let dx = b.p[0] - a.p[0];
      let dz = b.p[2] - a.p[2];
      const min = a.rs + b.rs;
      let dist = Math.hypot(dx, dz);
      if (dist >= min) continue;
      if (dist < 1e-6) {
        dx = 1;
        dz = 0;
        dist = 1e-6;
      }
      const nx = dx / Math.hypot(dx, dz);
      const nz = dz / Math.hypot(dx, dz);
      const overlap = min - dist;
      const wa = a.awake ? (b.awake ? 0.5 : 1) : 0;
      const wb = 1 - wa;
      a.p[0] -= nx * overlap * wa;
      a.p[2] -= nz * overlap * wa;
      b.p[0] += nx * overlap * wb;
      b.p[2] += nz * overlap * wb;
      const vn = (b.v[0] - a.v[0]) * nx + (b.v[2] - a.v[2]) * nz;
      if (vn >= 0) continue;
      const imp = (-(1 + 0.3) * vn) / ((a.awake ? 1 : 0) + (b.awake ? 1 : 0));
      if (a.awake) {
        a.v[0] -= nx * imp;
        a.v[2] -= nz * imp;
      }
      if (b.awake) {
        b.v[0] += nx * imp;
        b.v[2] += nz * imp;
      }
    }
  }
}

function record(out: Float32Array, frame: number, p: readonly number[], q: readonly number[]): void {
  const k = frame * 7;
  out[k] = p[0];
  out[k + 1] = p[1];
  out[k + 2] = p[2];
  out[k + 3] = q[0];
  out[k + 4] = q[1];
  out[k + 5] = q[2];
  out[k + 6] = q[3];
}

const smooth = (x: number) => x * x * (3 - 2 * x);

export function simulate(input: SimInput): SimResult {
  const pre = PRESETS[input.quality];
  const cap = SIM_CAP[input.quality];
  const maxFrames = Math.round(cap * FPS) + 1;
  const glideFrame = Math.round((cap - GLIDE) * FPS);
  const planes = planesOf(input.bounds, pre);
  const bodies = launch(input.shapes, input.seed, input.bounds, pre);
  const obstacles = input.obstacles ?? [];
  const poses = bodies.map(() => new Float32Array(maxFrames * 7));
  const counts = { bounces: 0 };
  bodies.forEach((d, i) => record(poses[i], 0, d.p, d.q));

  let frame = 0;
  let t = 0;
  while (frame < maxFrames - 1) {
    if (frame + 1 === glideFrame) {
      // the cap is near: whatever still moves glides to its nearest flat pose by the last frame
      for (const d of bodies) {
        if (!d.awake) continue;
        const rest = restPose(d.s, d.p, d.q, input.bounds, obstacles);
        d.glide = { p0: [...d.p], q0: [...d.q], p1: rest.p, q1: rest.q, t0: t };
        d.awake = false;
        d.forced = true;
      }
    }
    for (let sub = 0; sub < SUB; sub++) {
      t += H;
      for (const d of bodies) {
        if (d.glide) {
          const k = smooth(Math.min(1, (t - d.glide.t0) / GLIDE));
          const g = d.glide;
          d.p = [g.p0[0] + (g.p1[0] - g.p0[0]) * k, g.p0[1] + (g.p1[1] - g.p0[1]) * k, g.p0[2] + (g.p1[2] - g.p0[2]) * k];
          d.q = slerp(g.q0, g.q1, k);
          continue;
        }
        if (!d.awake) continue;
        const floor = stepBody(d, planes, t, pre, counts);
        const speed = Math.hypot(d.v[0], d.v[1], d.v[2]);
        const spin = Math.hypot(d.w[0], d.w[1], d.w[2]);
        if (floor && speed < 0.5 && spin < 1 && bottomFace(d.s, d.q).y < -0.99) d.still += H;
        else d.still = 0;
        // hardly moving but not flat: it leans on a wall or a die and tips onto its nearest face
        if (d.still === 0 && speed < 0.6 && spin < 1.2) d.stall += H;
        else d.stall = 0;
        if (d.stall >= 0.12) {
          const rest = restPose(d.s, d.p, d.q, input.bounds, obstacles);
          d.glide = { p0: [...d.p], q0: [...d.q], p1: rest.p, q1: rest.q, t0: t };
          d.awake = false;
          continue;
        }
        if (d.still >= 0.08) {
          const rest = restPose(d.s, d.p, d.q, input.bounds, obstacles);
          d.p = rest.p;
          d.q = rest.q;
          d.v = [0, 0, 0];
          d.w = [0, 0, 0];
          d.awake = false;
        }
      }
      separate(bodies, obstacles);
    }
    frame++;
    bodies.forEach((d, i) => record(poses[i], frame, d.p, d.q));
    const gliding = bodies.some((d) => d.glide && t - d.glide.t0 < GLIDE - 1e-9);
    if (!gliding && bodies.every((d) => !d.awake)) break;
  }

  const frames = frame + 1;
  // the last frame is exactly the flat pose: a glide may stop a hair short of it in float arithmetic
  bodies.forEach((d, i) => {
    if (d.glide) {
      d.p = d.glide.p1;
      d.q = d.glide.q1;
      record(poses[i], frame, d.p, d.q);
    }
  });
  return {
    fps: FPS,
    frames,
    poses: poses.map((p) => p.slice(0, frames * 7)),
    duration: (frames - 1) / FPS,
    ups: bodies.map((d) => readIndex(d.s, d.q)),
    forced: bodies.map((d) => d.forced),
    bounces: counts.bounces,
  };
}

/** The pose of die `i` at `t` seconds into the throw, between recorded frames. Writes into `p` and `q`. */
export function poseAt(r: SimResult, i: number, t: number, p: number[], q: number[]): void {
  const pos = r.poses[i];
  const x = Math.min(Math.max(t * r.fps, 0), r.frames - 1);
  const f = Math.min(Math.floor(x), r.frames - 1);
  const g = Math.min(f + 1, r.frames - 1);
  const k = x - f;
  const a = f * 7;
  const b = g * 7;
  if (k === 0 || f === g) {
    p[0] = pos[a]; p[1] = pos[a + 1]; p[2] = pos[a + 2];
    q[0] = pos[a + 3]; q[1] = pos[a + 4]; q[2] = pos[a + 5]; q[3] = pos[a + 6];
    return;
  }
  p[0] = pos[a] + (pos[b] - pos[a]) * k;
  p[1] = pos[a + 1] + (pos[b + 1] - pos[a + 1]) * k;
  p[2] = pos[a + 2] + (pos[b + 2] - pos[a + 2]) * k;
  const s = slerp([pos[a + 3], pos[a + 4], pos[a + 5], pos[a + 6]], [pos[b + 3], pos[b + 4], pos[b + 5], pos[b + 6]], k);
  q[0] = s[0]; q[1] = s[1]; q[2] = s[2]; q[3] = s[3];
}
