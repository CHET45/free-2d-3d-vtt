// Test geometry for sight: solids built from boxes, wedges and cylinders as outward-wound world triangles
// (metres, y up). Used by the sight tests and the benchmark; no three.js.

import type { Vec3 } from '../model.ts';

export interface SceneKit {
  /** A closed box between two corners; `step` subdivides every face into squares of about that size. */
  box(min: Vec3, max: Vec3, step?: number): void;
  /** A closed box turned about +Y by `yaw` degrees (three.js rotation.y), as `SightBox` describes it. */
  obb(center: Vec3, half: Vec3, yaw: number): void;
  /**
   * A solid ramp over the rectangle x0..x1, z0..z1: its top rises from `y0` at the low end to `y1` at the high end,
   * its base lies at `base`. `along` names the axis it rises along; `rise` the direction (+1: towards x1/z1).
   */
  ramp(r: { x0: number; x1: number; z0: number; z1: number; y0: number; y1: number; base: number; along: 'x' | 'z'; rise?: 1 | -1 }): void;
  /** A closed cylinder standing on `base` (or lying along x/z), `segments` around. */
  cylinder(base: Vec3, radius: number, length: number, segments: number, axis?: 'x' | 'y' | 'z'): void;
  /** One convex planar polygon wound so that its normal points away from `inside`. */
  face(points: readonly Vec3[], inside: Vec3): void;
  /** A flat polygon facing `normal` (one-sided). */
  plane(points: readonly Vec3[], normal: Vec3): void;
  /** Number of triangles so far. */
  readonly count: number;
  triangles(): Float32Array;
}

export function sceneKit(): SceneKit {
  const out: number[] = [];
  const push = (a: Vec3, b: Vec3, c: Vec3): void => {
    out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };
  const oriented = (pts: readonly Vec3[], want: Vec3): void => {
    // Fan triangulation; flip when the polygon's normal disagrees with the wanted direction
    const n = polyNormal(pts);
    const flip = n[0] * want[0] + n[1] * want[1] + n[2] * want[2] < 0;
    for (let i = 1; i + 1 < pts.length; i++) {
      if (flip) push(pts[0], pts[i + 1], pts[i]);
      else push(pts[0], pts[i], pts[i + 1]);
    }
  };
  const face = (pts: readonly Vec3[], inside: Vec3): void => {
    const c = centroid(pts);
    oriented(pts, [c[0] - inside[0], c[1] - inside[1], c[2] - inside[2]]);
  };
  const grid = (o: Vec3, u: Vec3, v: Vec3, nu: number, nv: number, inside: Vec3): void => {
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        const p = (a: number, b: number): Vec3 => [
          o[0] + u[0] * a / nu + v[0] * b / nv,
          o[1] + u[1] * a / nu + v[1] * b / nv,
          o[2] + u[2] * a / nu + v[2] * b / nv,
        ];
        face([p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)], inside);
      }
    }
  };

  return {
    box(min, max, step) {
      const [x0, y0, z0] = min;
      const [x1, y1, z1] = max;
      const inside: Vec3 = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
      const n = (len: number): number => (step ? Math.max(1, Math.round(len / step)) : 1);
      const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
      grid([x0, y0, z0], [dx, 0, 0], [0, 0, dz], n(dx), n(dz), inside);
      grid([x0, y1, z0], [dx, 0, 0], [0, 0, dz], n(dx), n(dz), inside);
      grid([x0, y0, z0], [dx, 0, 0], [0, dy, 0], n(dx), n(dy), inside);
      grid([x0, y0, z1], [dx, 0, 0], [0, dy, 0], n(dx), n(dy), inside);
      grid([x0, y0, z0], [0, 0, dz], [0, dy, 0], n(dz), n(dy), inside);
      grid([x1, y0, z0], [0, 0, dz], [0, dy, 0], n(dz), n(dy), inside);
    },
    obb(center, half, yaw) {
      const r = (yaw * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
      const corner = (sx: number, sy: number, sz: number): Vec3 => {
        const lx = sx * half[0], lz = sz * half[2];
        return [center[0] + c * lx + s * lz, center[1] + sy * half[1], center[2] - s * lx + c * lz];
      };
      for (const sign of [-1, 1]) {
        face([corner(sign, -1, -1), corner(sign, 1, -1), corner(sign, 1, 1), corner(sign, -1, 1)], center);
        face([corner(-1, sign, -1), corner(1, sign, -1), corner(1, sign, 1), corner(-1, sign, 1)], center);
        face([corner(-1, -1, sign), corner(1, -1, sign), corner(1, 1, sign), corner(-1, 1, sign)], center);
      }
    },
    ramp({ x0, x1, z0, z1, y0, y1, base, along, rise = 1 }) {
      // Corners as (a, b) in the ramp's own axes: a along the rise, b across
      const lowA = rise > 0 ? 0 : 1;
      const at = (a: number, b: number, y: number): Vec3 =>
        along === 'x' ? [x0 + (x1 - x0) * a, y, z0 + (z1 - z0) * b] : [x0 + (x1 - x0) * b, y, z0 + (z1 - z0) * a];
      const top = (a: number, b: number): Vec3 => at(a, b, a === lowA ? y0 : y1);
      const bot = (a: number, b: number): Vec3 => at(a, b, base);
      const pts = [top(0, 0), top(1, 0), top(1, 1), top(0, 1), bot(0, 0), bot(1, 0), bot(1, 1), bot(0, 1)];
      const inside = centroid(pts);
      face([top(0, 0), top(1, 0), top(1, 1), top(0, 1)], inside);
      face([bot(0, 0), bot(1, 0), bot(1, 1), bot(0, 1)], inside);
      for (const b of [0, 1]) face([bot(0, b), bot(1, b), top(1, b), top(0, b)].filter(uniqueY), inside);
      for (const a of [0, 1]) {
        const quad = [bot(a, 0), bot(a, 1), top(a, 1), top(a, 0)];
        if (Math.abs(quad[2][1] - quad[1][1]) > 1e-9) face(quad, inside);
      }
    },
    cylinder(base, radius, length, segments, axis = 'y') {
      const ring = (h: number): Vec3[] => {
        const r: Vec3[] = [];
        for (let i = 0; i < segments; i++) {
          const a = (i / segments) * Math.PI * 2;
          const c = Math.cos(a) * radius, s = Math.sin(a) * radius;
          if (axis === 'y') r.push([base[0] + c, base[1] + h, base[2] + s]);
          else if (axis === 'x') r.push([base[0] + h, base[1] + c, base[2] + s]);
          else r.push([base[0] + c, base[1] + s, base[2] + h]);
        }
        return r;
      };
      const lo = ring(0), hi = ring(length);
      const mid: Vec3 = axis === 'y' ? [base[0], base[1] + length / 2, base[2]]
        : axis === 'x' ? [base[0] + length / 2, base[1], base[2]] : [base[0], base[1], base[2] + length / 2];
      face(lo, mid);
      face(hi, mid);
      for (let i = 0; i < segments; i++) {
        const j = (i + 1) % segments;
        face([lo[i], lo[j], hi[j], hi[i]], mid);
      }
    },
    face,
    plane(points, normal) {
      oriented(points, normal);
    },
    get count() {
      return out.length / 9;
    },
    triangles() {
      return new Float32Array(out);
    },
  };
}

/** Drops the duplicate corner of a side face whose top meets the base (the ramp's low edge on the ground). */
function uniqueY(p: Vec3, i: number, all: Vec3[]): boolean {
  return !all.some((q, j) => j < i && q[0] === p[0] && q[1] === p[1] && q[2] === p[2]);
}

function centroid(pts: readonly Vec3[]): Vec3 {
  const c: Vec3 = [0, 0, 0];
  for (const p of pts) {
    c[0] += p[0] / pts.length;
    c[1] += p[1] / pts.length;
    c[2] += p[2] / pts.length;
  }
  return c;
}

function polyNormal(pts: readonly Vec3[]): Vec3 {
  // Newell's method: robust for any planar polygon
  const n: Vec3 = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return n;
}

/** Brute-force reference: does the open segment a→b cut any triangle (edges included, as in tris.ts)? */
export function bruteBlocked(tris: Float32Array, a: Vec3, b: Vec3): boolean {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  for (let k = 0; k < tris.length; k += 9) {
    const e1x = tris[k + 3] - tris[k], e1y = tris[k + 4] - tris[k + 1], e1z = tris[k + 5] - tris[k + 2];
    const e2x = tris[k + 6] - tris[k], e2y = tris[k + 7] - tris[k + 1], e2z = tris[k + 8] - tris[k + 2];
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (det > -1e-12 && det < 1e-12) continue;
    const inv = 1 / det;
    const tx = a[0] - tris[k], ty = a[1] - tris[k + 1], tz = a[2] - tris[k + 2];
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < -1e-9 || u > 1 + 1e-9) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < -1e-9 || u + v > 1 + 1e-9) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (t > 0 && t < 1) return true;
  }
  return false;
}

/**
 * A synthetic warehouse for the benchmark, about the size and triangle count of the Core chase overview: 65 × 75 m,
 * 5 × 5 rooms 7 m high with doorways, a gallery at 3.05 m, a pit 9 m deep, a stairwell to a mezzanine, racks,
 * crates, tanks and ceiling pipes. Faces are subdivided like exported meshes. Returns the triangles and some places
 * to stand.
 */
export function syntheticWarehouse(opts: { crates?: number; pipes?: number } = {}): {
  triangles: Float32Array;
  rooms: Array<{ x0: number; z0: number; x1: number; z1: number }>;
  spots: Record<string, Vec3>;
} {
  const k = sceneKit();
  const cols = 5, rows = 5, rw = 13, rd = 15, H = 7, T = 0.3;
  const rnd = lcg(12345);
  const rooms: Array<{ x0: number; z0: number; x1: number; z1: number }> = [];
  for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) rooms.push({ x0: c * rw, z0: r * rd, x1: (c + 1) * rw, z1: (r + 1) * rd });
  const pit = rooms[2 * rows + 2], gallery = rooms[1 * rows + 1], stairs = rooms[3 * rows + 3];

  // Floors and ceilings
  for (const rm of rooms) {
    if (rm === pit) {
      const h = { x0: rm.x0 + 3, x1: rm.x1 - 3, z0: rm.z0 + 3, z1: rm.z1 - 3 };
      k.box([rm.x0, -0.3, rm.z0], [h.x0, 0, rm.z1], 1);
      k.box([h.x1, -0.3, rm.z0], [rm.x1, 0, rm.z1], 1);
      k.box([h.x0, -0.3, rm.z0], [h.x1, 0, h.z0], 1);
      k.box([h.x0, -0.3, h.z1], [h.x1, 0, rm.z1], 1);
      k.box([h.x0 - 0.3, -9, h.z0 - 0.3], [h.x0, -0.3, h.z1 + 0.3], 1);
      k.box([h.x1, -9, h.z0 - 0.3], [h.x1 + 0.3, -0.3, h.z1 + 0.3], 1);
      k.box([h.x0, -9, h.z0 - 0.3], [h.x1, -0.3, h.z0], 1);
      k.box([h.x0, -9, h.z1], [h.x1, -0.3, h.z1 + 0.3], 1);
      k.box([h.x0, -9.3, h.z0], [h.x1, -9, h.z1], 1);
    } else {
      k.box([rm.x0, -0.3, rm.z0], [rm.x1, 0, rm.z1], 1);
    }
    k.box([rm.x0, H, rm.z0], [rm.x1, H + 0.3, rm.z1], 1);
  }

  // Walls: every room edge, with a doorway in each inner one
  const wallX = (x: number, z0: number, z1: number, door: boolean): void => {
    if (!door) { k.box([x - T / 2, 0, z0], [x + T / 2, H, z1], 1); return; }
    const m = (z0 + z1) / 2;
    k.box([x - T / 2, 0, z0], [x + T / 2, H, m - 0.8], 1);
    k.box([x - T / 2, 0, m + 0.8], [x + T / 2, H, z1], 1);
    k.box([x - T / 2, 2.4, m - 0.8], [x + T / 2, H, m + 0.8], 1);
  };
  const wallZ = (z: number, x0: number, x1: number, door: boolean): void => {
    if (!door) { k.box([x0, 0, z - T / 2], [x1, H, z + T / 2], 1); return; }
    const m = (x0 + x1) / 2;
    k.box([x0, 0, z - T / 2], [m - 0.8, H, z + T / 2], 1);
    k.box([m + 0.8, 0, z - T / 2], [x1, H, z + T / 2], 1);
    k.box([m - 0.8, 2.4, z - T / 2], [m + 0.8, H, z + T / 2], 1);
  };
  for (let c = 0; c <= cols; c++) for (let r = 0; r < rows; r++) wallX(c * rw, r * rd, (r + 1) * rd, c > 0 && c < cols);
  for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) wallZ(r * rd, c * rw, (c + 1) * rw, r > 0 && r < rows);

  // The gallery: a deck along the east side at 3.05 m, its support wall and a railing of posts and a top rail
  const g = gallery;
  k.box([g.x1 - 3.5, 0, g.z0 + 1], [g.x1 - 3.3, 2.85, g.z1 - 1], 1);
  k.box([g.x1 - 3.5, 2.85, g.z0], [g.x1, 3.05, g.z1], 1);
  for (let z = g.z0 + 0.5; z < g.z1; z += 1) k.box([g.x1 - 3.5, 3.05, z - 0.04], [g.x1 - 3.42, 4.1, z + 0.04]);
  k.box([g.x1 - 3.5, 4.1, g.z0], [g.x1 - 3.42, 4.18, g.z1], 0.5);

  // The stairwell: ten steps up to a mezzanine at 3 m with a hole over them
  const s = stairs;
  for (let i = 0; i < 10; i++) k.box([s.x0 + 2 + i * 0.4, 0, s.z0 + 1], [s.x0 + 2 + (i + 1) * 0.4, (i + 1) * 0.3, s.z0 + 3], 0.25);
  k.box([s.x0, 2.8, s.z0 + 3], [s.x1, 3, s.z1], 1);
  k.box([s.x0 + 6, 2.8, s.z0], [s.x1, 3, s.z0 + 3], 1);
  k.ramp({ x0: s.x0 + 8, x1: s.x0 + 11, z0: s.z0 + 6, z1: s.z0 + 8, y0: 0, y1: 0.8, base: 0, along: 'x' });

  // Props in every room but the pit
  const crates = opts.crates ?? 30, pipes = opts.pipes ?? 10;
  for (const rm of rooms) {
    if (rm === pit) continue;
    for (const dz of [3, rd - 4]) {
      // A rack: four uprights and four shelves
      const x0 = rm.x0 + 1.5, z0 = rm.z0 + dz;
      for (const [ux, uz] of [[0, 0], [5.9, 0], [0, 0.9], [5.9, 0.9]]) k.box([x0 + ux, 0, z0 + uz], [x0 + ux + 0.1, 4, z0 + uz + 0.1], 0.5);
      for (let lv = 0; lv < 4; lv++) k.box([x0, 0.3 + lv, z0], [x0 + 6, 0.35 + lv, z0 + 1], 0.5);
    }
    for (let i = 0; i < crates; i++) {
      const x = rm.x0 + 1 + rnd() * (rw - 3), z = rm.z0 + 5 + rnd() * (rd - 11), sz = 0.6 + rnd() * 0.6;
      k.box([x, 0, z], [x + sz, sz, z + sz], 0.25);
    }
    for (let i = 0; i < 3; i++) k.cylinder([rm.x0 + 3 + i * 3.5, 0, rm.z0 + rd / 2], 0.8, 2.5, 48);
    for (let i = 0; i < pipes; i++) {
      for (let x = rm.x0 + 0.5; x < rm.x1 - 1; x += 1) k.cylinder([x, 6.2 - (i % 3) * 0.4, rm.z0 + 1 + i * 1.1], 0.12, 1, 16, 'x');
    }
  }

  const room = (rm: { x0: number; z0: number; x1: number; z1: number }): Vec3 => [(rm.x0 + rm.x1) / 2, 0, rm.z0 + 4.2];
  const spots: Record<string, Vec3> = {
    'room corner': [rooms[0].x0 + 0.8, 0, rooms[0].z0 + 0.8],
    'room centre': room(rooms[6]),
    doorway: [rw, 0, rd + rd / 2],
    gallery: [gallery.x1 - 2, 3.05, (gallery.z0 + gallery.z1) / 2],
    'pit bottom': [(pit.x0 + pit.x1) / 2, -9, (pit.z0 + pit.z1) / 2],
    'pit edge': [pit.x0 + 2, 0, (pit.z0 + pit.z1) / 2],
    mezzanine: [stairs.x0 + 9, 3, stairs.z0 + 11],
  };
  return { triangles: k.triangles(), rooms, spots };
}

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
