// The static sight geometry as the core wants it: closed, outward-wound solids. Each part (one kit call, one tagged
// mesh) is welded on a millimetre grid; its connected pieces are checked one by one. A closed piece keeps its faces
// and is turned outward when it is inside out (a mirrored matrix), also when it is several solids that touch along edges,
// as a wall of blocks in one mesh; an open one (a plane, a box squashed flat) becomes
// one prism per triangle, THICKNESS deep behind the face, so a floor drawn as a plane stays a floor and does not bury
// what lies under it (see the rules in sight.ts and cells.ts). Pure: no three, no DOM.

/** Vertices are welded and stored on this grid, metres. */
export const QUANTUM = 0.001;
/** How deep an open surface is made behind its front face, metres (covers thinner than the cells' nudge are solids). */
export const THICKNESS = 0.05;

export interface SightMesh {
  /** Welded vertices, three floats each, world metres on the QUANTUM grid. */
  vertices: Float32Array;
  /** Three vertex indices per triangle; triangles of one solid lie together. */
  indices: Uint32Array;
  /** The first triangle of each solid, then the number of triangles: solid i is solids[i] .. solids[i + 1]. */
  solids: Uint32Array;
}

export interface SolidsReport {
  /** Parts given. */
  parts: number;
  /** Connected pieces kept as closed solids, how many of them were turned outward, how many were thickened. */
  closed: number;
  flipped: number;
  thickened: number;
  /** Parts or pieces with nothing left after the weld. */
  dropped: number;
}

/** Quantized coordinates to vertex indices: an open-addressing table that grows. */
class Welder {
  q: Int32Array = new Int32Array(3 * 1024);
  count = 0;
  private table: Int32Array = new Int32Array(2048).fill(-1);

  private slot(x: number, y: number, z: number): number {
    const mask = this.table.length - 1;
    let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ Math.imul(z, 0xc2b2ae3d);
    h = (h ^ (h >>> 15)) & mask;
    for (;;) {
      const i = this.table[h];
      if (i < 0 || (this.q[i * 3] === x && this.q[i * 3 + 1] === y && this.q[i * 3 + 2] === z)) return h;
      h = (h + 1) & mask;
    }
  }

  index(x: number, y: number, z: number): number {
    const qx = Math.round(x / QUANTUM), qy = Math.round(y / QUANTUM), qz = Math.round(z / QUANTUM);
    let s = this.slot(qx, qy, qz);
    if (this.table[s] >= 0) return this.table[s];
    if ((this.count + 1) * 2 > this.table.length) {
      this.grow();
      s = this.slot(qx, qy, qz);
    }
    if ((this.count + 1) * 3 > this.q.length) {
      const q = new Int32Array(this.q.length * 2);
      q.set(this.q);
      this.q = q;
    }
    const i = this.count++;
    this.q[i * 3] = qx; this.q[i * 3 + 1] = qy; this.q[i * 3 + 2] = qz;
    this.table[s] = i;
    return i;
  }

  private grow(): void {
    this.table = new Int32Array(this.table.length * 2).fill(-1);
    for (let i = 0; i < this.count; i++) this.table[this.slot(this.q[i * 3], this.q[i * 3 + 1], this.q[i * 3 + 2])] = i;
  }

  /** Vertex i in metres, exactly as the mesh will store it. */
  x(i: number, axis: number): number {
    return this.q[i * 3 + axis] * QUANTUM;
  }
}

/** Grows like an array, ends as a typed one. */
class U32 {
  a = new Uint32Array(1024);
  n = 0;
  push(v: number): void {
    if (this.n === this.a.length) {
      const b = new Uint32Array(this.a.length * 2);
      b.set(this.a);
      this.a = b;
    }
    this.a[this.n++] = v;
  }
  done(): Uint32Array {
    return this.a.slice(0, this.n);
  }
}

/** Between two steps of `buildSolidsSteps` and `shellSteps`, triangles; a power of two. */
const STEP = 4096;

/** Runs every step at once (engine/core/steps.ts `drain`; shared code does not import the engine). */
function drain<T>(steps: Generator<unknown, T, void>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** Below this a closed piece counts as flat, m³. */
const FLAT = 1e-9;

/** Faces at an edge this near to each other, radians, lie on one another: the sides of two blocks that touch. */
const ONE_ANGLE = 0.01;

/** A face at an edge: where it lies round it, whether going past it one enters a solid (1) or leaves one (-1), its triangle. */
interface Face { angle: number; by: 1 | -1; t: number }

/**
 * The faces at the edge a, b in the order they lie round it. `ends`: the third corner and the triangle of each that runs
 * a, b, and of each that runs b, a.
 */
function facesRound(at: (i: number, axis: number) => number, a: number, b: number, ends: Ends): Face[] {
  const to = (v: number): [number, number, number] => [at(v, 0) - at(a, 0), at(v, 1) - at(a, 1), at(v, 2) - at(a, 2)];
  const cross = (p: readonly number[], q: readonly number[]): [number, number, number] => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const dot = (p: readonly number[], q: readonly number[]): number => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const axis = to(b);
  const first = cross(axis, to(ends[0][0][0]));
  const across = cross(axis, first);
  const long = Math.sqrt(dot(axis, axis));
  return ends.flatMap((list, enters) => list.map(([v, t]): Face => {
    const side = cross(axis, to(v));
    const angle = Math.atan2(dot(side, across) / long, dot(side, first));
    return { angle: angle < -ONE_ANGLE ? angle + 2 * Math.PI : angle, by: enters === 1 ? 1 : -1, t };
  })).sort((p, q) => p.angle - q.angle);
}

/** Whether faces round an edge bound solids that lie side by side: one is never inside two of them, nor in one that is inside out. */
function sideBySide(faces: readonly Face[]): boolean {
  // where two lie on one another one leaves the first before one enters the second; all inside out, the other way about
  return [[-1, 1], [1, -1]].some((order) => {
    let [inside, least, most] = [0, 0, 0];
    for (let i = 0; i < faces.length;) {
      let end = i;
      while (end < faces.length && faces[end].angle - faces[i].angle <= ONE_ANGLE) end++;
      for (const by of order) {
        for (let k = i; k < end; k++) if (faces[k].by === by) inside += by;
        least = Math.min(least, inside);
        most = Math.max(most, inside);
      }
      i = end;
    }
    return most - least <= 1;
  });
}

/** The two faces of each solid at an edge; `way`: 1 when the solids are wound outward, -1 when inside out. */
function* solidsRound(faces: readonly Face[], way: number): Generator<[Face, Face]> {
  const left = faces.filter((f) => f.by !== way);
  for (const f of faces) {
    if (f.by !== way) continue;
    // a face that lies on this one ends another solid, or this one a whole turn on
    const turn = (g: Face): number => {
      const by = (g.angle - f.angle + 2 * Math.PI) % (2 * Math.PI);
      return by <= ONE_ANGLE || by >= 2 * Math.PI - ONE_ANGLE ? 2 * Math.PI : by;
    };
    const end = left.reduce((p, q) => (turn(q) < turn(p) ? q : p));
    left.splice(left.indexOf(end), 1);
    yield [f, end];
  }
}

/** The third corner and the triangle of each face that runs an edge one way, and of each that runs it the other way. */
type Ends = [Array<[corner: number, t: number]>, Array<[corner: number, t: number]>];

/**
 * Signed volume (positive: outward wound) of triangles a, b, c, and whether they are closed: every edge has exactly one
 * opposite, or as many as there are of it, where solids touch along it. Solids that touch are wound all one way: one inside
 * out among the others would be taken for a hollow in them, and a room under it for solid rock.
 */
function shell(at: (i: number, axis: number) => number, tris: ArrayLike<number>, from: number, to: number): { closed: boolean; volume: number } {
  return drain(shellSteps(at, tris, from, to));
}

/** shell in steps of STEP triangles. */
function* shellSteps(at: (i: number, axis: number) => number, tris: ArrayLike<number>, from: number, to: number): Generator<void, { closed: boolean; volume: number }, void> {
  const edges = new Map<number, number>();
  // keys a·2^26 + b stay safe integers for indices below 2^26 (LIMITS.sight.vertices is far less)
  const key = (a: number, b: number) => a * 67_108_864 + b;
  let volume = 0;
  const ox = at(tris[from * 3], 0), oy = at(tris[from * 3], 1), oz = at(tris[from * 3], 2);
  /** The volume between a triangle and the first corner of all. */
  const under = (t: number): number => {
    const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
    const ax = at(a, 0) - ox, ay = at(a, 1) - oy, az = at(a, 2) - oz;
    const bx = at(b, 0) - ox, by = at(b, 1) - oy, bz = at(b, 2) - oz;
    const cx = at(c, 0) - ox, cy = at(c, 1) - oy, cz = at(c, 2) - oz;
    return (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  };
  for (let t = from; t < to; t++) {
    if (((t - from) & (STEP - 1)) === STEP - 1) yield;
    const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
    for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.set(key(p, q), (edges.get(key(p, q)) ?? 0) + 1);
    volume += under(t);
  }
  let closed = edges.size > 0;
  let seen = 0;
  const shared = new Map<number, Ends>();
  for (const [k, n] of edges) {
    if ((++seen & (STEP * 4 - 1)) === 0) yield;
    const a = Math.floor(k / 67_108_864), b = k - a * 67_108_864;
    if (edges.get(key(b, a)) !== n) {
      closed = false;
      break;
    }
    if (n > 1 && a < b) shared.set(k, [[], []]);
  }
  if (closed && shared.size > 0) {
    // the triangles of one solid name one of them
    const solid = Int32Array.from({ length: to - from }, (_, i) => i);
    const find = (t: number): number => {
      while (solid[t] !== t) t = solid[t] = solid[solid[t]];
      return t;
    };
    // an edge of one triangle each way names it from here on
    for (let t = from; t < to; t++) {
      if (((t - from) & (STEP - 1)) === STEP - 1) yield;
      const [a, b, c] = [tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]];
      for (const [p, q, end] of [[a, b, c], [b, c, a], [c, a, b]]) {
        const ends = shared.get(key(Math.min(p, q), Math.max(p, q)));
        if (ends !== undefined) ends[p < q ? 0 : 1].push([end, t - from]);
        else edges.set(key(p, q), t - from);
      }
    }
    seen = 0;
    for (const [k, ends] of shared) {
      if ((++seen & (STEP - 1)) === 0) yield;
      const a = Math.floor(k / 67_108_864);
      const faces = facesRound(at, a, k - a * 67_108_864, ends);
      if (!sideBySide(faces)) {
        closed = false;
        break;
      }
      for (const [f, g] of solidsRound(faces, Math.sign(volume))) solid[find(f.t)] = find(g.t);
    }
    if (closed) {
      for (const [k, t] of edges) {
        if ((++seen & (STEP - 1)) === 0) yield;
        const a = Math.floor(k / 67_108_864), b = k - a * 67_108_864;
        if (a < b && !shared.has(k)) solid[find(t)] = find(edges.get(key(b, a))!);
      }
      const volumes = new Map<number, number>();
      for (let t = from; t < to; t++) {
        if (((t - from) & (STEP - 1)) === STEP - 1) yield;
        const one = find(t - from);
        volumes.set(one, (volumes.get(one) ?? 0) + under(t));
      }
      for (const v of volumes.values()) if (v * Math.sign(volume) <= FLAT) closed = false;
    }
  }
  return { closed, volume };
}

/** Closedness and signed volume of solid i of a mesh. */
export function solidCheck(m: SightMesh, i: number): { closed: boolean; volume: number } {
  const from = m.solids[i], to = m.solids[i + 1];
  if (to <= from) return { closed: false, volume: 0 };
  return shell((v, axis) => m.vertices[v * 3 + axis], m.indices, from, to);
}

/**
 * Welds, splits, checks and fixes the parts. Each part is nine numbers per triangle (three vertices, world metres),
 * as a non-indexed three geometry holds them after its world matrix. `sizes`: of each solid, the longest side of the
 * connected piece it came from, metres (the slabs of one open surface share it), for `fitSolids`.
 */
export function buildSolids(parts: Iterable<ArrayLike<number>>, o: { thickness?: number } = {}): { mesh: SightMesh; report: SolidsReport; sizes: Float64Array } {
  return drain(buildSolidsSteps(parts, o));
}

/** buildSolids in steps of a few thousand triangles (engine/core/steps.ts runs them in slices of time): the same result. */
export function* buildSolidsSteps(parts: Iterable<ArrayLike<number>>, o: { thickness?: number } = {}): Generator<void, { mesh: SightMesh; report: SolidsReport; sizes: Float64Array }, void> {
  const depth = o.thickness ?? THICKNESS;
  const weld = new Welder();
  const out = new U32();
  const solids = new U32();
  const report: SolidsReport = { parts: 0, closed: 0, flipped: 0, thickened: 0, dropped: 0 };
  const sizes: number[] = [];
  // triangles seen since the last step
  let work = 0;
  const at = (i: number, axis: number) => weld.x(i, axis);
  const longest = (g: readonly number[]): number => {
    let side = 0;
    for (let axis = 0; axis < 3; axis++) {
      let lo = Infinity, hi = -Infinity;
      for (const v of g) {
        const x = at(v, axis);
        if (x < lo) lo = x;
        if (x > hi) hi = x;
      }
      side = Math.max(side, hi - lo);
    }
    return side;
  };

  const prism = (a: number, b: number, c: number): void => {
    const ex = at(b, 0) - at(a, 0), ey = at(b, 1) - at(a, 1), ez = at(b, 2) - at(a, 2);
    const fx = at(c, 0) - at(a, 0), fy = at(c, 1) - at(a, 1), fz = at(c, 2) - at(a, 2);
    let nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx;
    const len = Math.hypot(nx, ny, nz);
    if (!(len > 1e-12)) return;
    nx /= len; ny /= len; nz /= len;
    const back = (v: number) => weld.index(at(v, 0) - nx * depth, at(v, 1) - ny * depth, at(v, 2) - nz * depth);
    const a2 = back(a), b2 = back(b), c2 = back(c);
    const tris = [a, b, c, a2, c2, b2];
    for (const [p, q, p2, q2] of [[a, b, a2, b2], [b, c, b2, c2], [c, a, c2, a2]]) tris.push(p, p2, q2, p, q2, q);
    const kept = tris.length / 3;
    const first = out.n / 3;
    let n = 0;
    for (let t = 0; t < kept; t++) {
      const x = tris[t * 3], y = tris[t * 3 + 1], z = tris[t * 3 + 2];
      if (x === y || y === z || z === x) continue;
      out.push(x); out.push(y); out.push(z);
      n++;
    }
    if (n === 0) return;
    solids.push(first);
  };

  for (const part of parts) {
    report.parts++;
    // weld; a triangle whose corners meet on the grid has no face
    const tris: number[] = [];
    for (let i = 0; i + 8 < part.length; i += 9) {
      if ((++work & (STEP - 1)) === 0) yield;
      const a = weld.index(part[i], part[i + 1], part[i + 2]);
      const b = weld.index(part[i + 3], part[i + 4], part[i + 5]);
      const c = weld.index(part[i + 6], part[i + 7], part[i + 8]);
      if (a === b || b === c || c === a) continue;
      tris.push(a, b, c);
    }
    if (tris.length === 0) {
      report.dropped++;
      continue;
    }
    // connected pieces, by shared vertices
    const parent = new Map<number, number>();
    const find = (v: number): number => {
      let r = v;
      while (parent.get(r) !== r) r = parent.get(r)!;
      while (parent.get(v) !== r) {
        const next = parent.get(v)!;
        parent.set(v, r);
        v = next;
      }
      return r;
    };
    for (const v of tris) if (!parent.has(v)) parent.set(v, v);
    for (let t = 0; t < tris.length; t += 3) {
      if ((++work & (STEP - 1)) === 0) yield;
      const r = find(tris[t]);
      parent.set(find(tris[t + 1]), r);
      parent.set(find(tris[t + 2]), find(tris[t]));
    }
    const groups = new Map<number, number[]>();
    for (let t = 0; t < tris.length; t += 3) {
      if ((++work & (STEP - 1)) === 0) yield;
      const r = find(tris[t]);
      let g = groups.get(r);
      if (!g) groups.set(r, (g = []));
      g.push(tris[t], tris[t + 1], tris[t + 2]);
    }
    for (const g of groups.values()) {
      work += g.length / 3;
      if (work >= STEP) {
        work = 0;
        yield;
      }
      const s = yield* shellSteps(at, g, 0, g.length / 3);
      if (s.closed && Math.abs(s.volume) > FLAT) {
        const flip = s.volume < 0;
        solids.push(out.n / 3);
        for (let t = 0; t < g.length; t += 3) {
          out.push(g[t]);
          out.push(flip ? g[t + 2] : g[t + 1]);
          out.push(flip ? g[t + 1] : g[t + 2]);
        }
        report.closed++;
        if (flip) report.flipped++;
      } else {
        const before = solids.n;
        for (let t = 0; t < g.length; t += 3) {
          if ((++work & (STEP - 1)) === 0) yield;
          prism(g[t], g[t + 1], g[t + 2]);
        }
        if (solids.n > before) report.thickened++;
        else report.dropped++;
      }
      if (solids.n > sizes.length) {
        const size = longest(g);
        while (sizes.length < solids.n) sizes.push(size);
      }
    }
  }
  yield;
  const indices = out.done();
  solids.push(indices.length / 3);
  const vertices = new Float32Array(weld.count * 3);
  for (let i = 0; i < weld.count * 3; i++) vertices[i] = weld.q[i] * QUANTUM;
  return { mesh: { vertices, indices, solids: solids.done() }, report, sizes: Float64Array.from(sizes) };
}

/** Nine floats per triangle, the input of `indexTriangles` / `createSight`. */
export function trianglesOf(m: SightMesh): Float32Array {
  const out = new Float32Array(m.indices.length * 3);
  for (let i = 0; i < m.indices.length; i++) {
    const v = m.indices[i] * 3;
    out[i * 3] = m.vertices[v];
    out[i * 3 + 1] = m.vertices[v + 1];
    out[i * 3 + 2] = m.vertices[v + 2];
  }
  return out;
}
