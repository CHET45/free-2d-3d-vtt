// What the fog of war says of every voxel of a 3D scene, as the bytes of a volume texture (shade.ts reads it on the video
// card). Two bytes to a voxel, two bits to a side: no surface known there, unexplored, explored, seen now.
//
// The server names only sides that have a cell of sight. A surface may have none in a voxel it crosses (a strip a few
// centimetres wide along a wall, a lamp, a thin rail), and it must not shine in a dark room, so such sides take the
// state of the nearest that have one: along the surface first, then the other sides of the voxel, then the voxels around,
// up to a metre away. What hangs higher over a surface (the pipes and beams of a workshop, the crown of a tree) takes the
// state of what is under it. What has neither (the ground around the houses, the hills) stays as it is drawn.
//
// A line of sight along a floor touches one cell and misses the next, so a side with HOLE of its four neighbours along
// the surface in a better state is taken for one of them: without it a path seen from a door is a chessboard.

import type { SightGrid } from '../../shared/sight/grid.ts';

export const NONE = 0, UNEXPLORED = 1, EXPLORED = 2, SEEN = 3;

/** Steps along a surface, then steps through the air, for the sides that have no cell. */
const ALONG = 2;
const AROUND = 2;
const HOLE = 3;
/** How high over a surface the air still takes its state, metres. */
const RISE = 6;

export interface FogField {
  /** The size of the texture, texels along x, y, z. */
  readonly dims: readonly [number, number, number];
  /** The voxel of the world grid in the corner of the texture, and the voxels to a texel along each side. */
  readonly min: readonly [number, number, number];
  readonly coarse: number;
  readonly size: number;
  readonly shift: number;
  /** Two bytes to a texel, x fastest, then y, then z, as a volume texture is laid out. */
  readonly data: Uint8Array;
  /** Every side anew: `explored` and `visible` are numbers of sides (shared/sight/grid.ts). */
  set(explored: Uint32Array, visible: Uint32Array): void;
  /** The best state of the voxel's sides at a world point; NONE outside. */
  at(x: number, y: number, z: number): number;
}

/** The greater of every two-bit lane of two bytes, by `a << 8 | b`. */
let lanes: Uint8Array | null = null;
function greater(): Uint8Array {
  if (lanes !== null) return lanes;
  lanes = new Uint8Array(65536);
  for (let a = 0; a < 256; a++) {
    for (let b = 0; b < 256; b++) {
      let v = 0;
      for (let s = 0; s < 8; s += 2) v |= Math.max((a >> s) & 3, (b >> s) & 3) << s;
      lanes[(a << 8) | b] = v;
    }
  }
  return lanes;
}

/** @param o.texels at most so many, and at most `o.side` along one axis: a larger scene has several voxels to a texel. */
export function createField(g: SightGrid, cells: Uint32Array, o: { texels: number; side: number }): FogField {
  const [nx, ny, nz] = g.dims;
  let coarse = 1;
  const rise = (k: number): number => Math.ceil(RISE / (g.size * k));
  // a texel of margin all round, for the sides filled from their neighbours, and the air over the highest of them
  const sized = (k: number): [number, number, number] => [Math.ceil(nx / k) + 2, Math.ceil(ny / k) + 1 + rise(k), Math.ceil(nz / k) + 2];
  let dims = sized(1);
  while (dims[0] * dims[1] * dims[2] > o.texels || Math.max(...dims) > o.side) dims = sized((coarse *= 2));
  const [w, h, d] = dims;
  const texels = w * h * d;
  const data = new Uint8Array(texels * 2);
  const max = greater();
  const step = [1, w, w * h];
  const layer = nx * nz;
  const faceSides = layer * ny;

  /** The slot of a side: its texel times six and its face. */
  const slot = new Uint32Array(cells.length);
  const slotOf = (id: number): number => {
    const face = Math.floor(id / faceSides);
    const rest = id - face * faceSides;
    const iy = Math.floor(rest / layer);
    const flat = rest - iy * layer;
    const iz = Math.floor(flat / nx);
    const ix = flat - iz * nx;
    const at = Math.floor(ix / coarse) + 1 + w * (Math.floor(iy / coarse) + 1 + h * (Math.floor(iz / coarse) + 1));
    return at * 6 + face;
  };
  const get = (s: number): number => {
    const face = s % 6;
    return (data[((s - face) / 6) * 2 + (face >> 2)] >> ((face & 3) * 2)) & 3;
  };
  const raise = (s: number, v: number): void => {
    const face = s % 6;
    const i = ((s - face) / 6) * 2 + (face >> 2), sh = (face & 3) * 2;
    if (((data[i] >> sh) & 3) < v) data[i] = (data[i] & ~(3 << sh)) | (v << sh);
  };
  for (let i = 0; i < cells.length; i++) raise((slot[i] = slotOf(cells[i])), UNEXPLORED);

  // ── Who takes whose state, in the order it is done ────────────────────────
  const inside = (at: number, axis: number, by: number): boolean => {
    const c = axis === 0 ? at % w : axis === 1 ? Math.floor(at / w) % h : Math.floor(at / (w * h));
    return c + by >= 0 && c + by < dims[axis];
  };
  /** Pairs of sides: into, from. */
  const along: Uint32Array[] = [];
  const sides = Uint32Array.from(new Set(slot));
  let edge: number[] = [...sides];
  for (let n = 0; n < ALONG; n++) {
    const pairs: number[] = [];
    const next = new Set<number>();
    for (const s of edge) {
      const face = s % 6, at = (s - face) / 6;
      for (let axis = 0; axis < 3; axis++) {
        if (axis === face >> 1) continue;
        for (const by of [-1, 1]) {
          if (!inside(at, axis, by)) continue;
          const into = (at + by * step[axis]) * 6 + face;
          if (get(into) !== NONE) continue;
          pairs.push(into, s);
          next.add(into);
        }
      }
    }
    for (const s of next) raise(s, UNEXPLORED);
    along.push(Uint32Array.from(pairs));
    edge = [...next];
  }
  /** The texels with a side known, whose other sides take the best of them. */
  const round: number[] = [];
  for (let at = 0; at < texels; at++) if (data[at * 2] !== 0 || data[at * 2 + 1] !== 0) round.push(at);
  const mixed = Uint32Array.from(round);
  /** Every face a value: 01 four times in the first byte, twice in the second. */
  const fill = (at: number, v: number): void => {
    const i = at * 2;
    data[i] = max[(data[i] << 8) | (((data[i] & 3) === 0 ? v : 0) | ((data[i] & 12) === 0 ? v << 2 : 0) | ((data[i] & 48) === 0 ? v << 4 : 0) | ((data[i] & 192) === 0 ? v << 6 : 0))];
    data[i + 1] = max[(data[i + 1] << 8) | (((data[i + 1] & 3) === 0 ? v : 0) | ((data[i + 1] & 12) === 0 ? v << 2 : 0))];
  };
  const best = (at: number): number => {
    const a = data[at * 2], b = data[at * 2 + 1];
    return Math.max(a & 3, (a >> 2) & 3, (a >> 4) & 3, a >> 6, b & 3, (b >> 2) & 3);
  };
  for (const at of mixed) fill(at, best(at));
  /** Pairs of texels: into, from. */
  const around: Uint32Array[] = [];
  let shell: number[] = round;
  for (let n = 0; n < AROUND; n++) {
    const pairs: number[] = [];
    const next = new Set<number>();
    for (const at of shell) {
      for (let axis = 0; axis < 3; axis++) {
        for (const by of [-1, 1]) {
          if (!inside(at, axis, by)) continue;
          const into = at + by * step[axis];
          if (data[into * 2] !== 0) continue;
          pairs.push(into, at);
          next.add(into);
        }
      }
    }
    for (const at of next) fill(at, UNEXPLORED);
    around.push(Uint32Array.from(pairs));
    shell = [...next];
  }

  /** The empty texels over a filled one, from the bottom up: each takes the state of the one under it. */
  const over: number[] = [];
  for (let iz = 0; iz < d; iz++) {
    for (let ix = 0; ix < w; ix++) {
      let left = 0;
      for (let iy = 0; iy < h; iy++) {
        const at = ix + w * (iy + h * iz);
        if (data[at * 2] !== 0) left = rise(coarse);
        else if (left-- > 0) {
          over.push(at);
          fill(at, UNEXPLORED);
        }
      }
    }
  }
  const air = Uint32Array.from(over);

  /** Raises the sides below `v` that sides of at least `v` stand around. The margin keeps every neighbour in the box. */
  function close(v: number): void {
    const holes: number[] = [];
    for (const s of sides) {
      if (get(s) >= v) continue;
      const across = (s % 6) >> 1;
      let n = 0;
      for (let axis = 0; axis < 3; axis++) {
        if (axis === across) continue;
        if (get(s + step[axis] * 6) >= v) n++;
        if (get(s - step[axis] * 6) >= v) n++;
      }
      if (n >= HOLE) holes.push(s);
    }
    for (const s of holes) raise(s, v);
  }

  function set(explored: Uint32Array, visible: Uint32Array): void {
    data.fill(0);
    for (const s of sides) raise(s, UNEXPLORED);
    for (const id of explored) raise(slotOf(id), EXPLORED);
    for (const id of visible) raise(slotOf(id), SEEN);
    close(EXPLORED);
    close(SEEN);
    for (const pairs of along) for (let i = 0; i < pairs.length; i += 2) raise(pairs[i], get(pairs[i + 1]));
    for (const at of mixed) fill(at, best(at));
    for (const pairs of around) {
      for (let i = 0; i < pairs.length; i += 2) {
        const into = pairs[i] * 2, from = pairs[i + 1] * 2;
        data[into] = max[(data[into] << 8) | data[from]];
        data[into + 1] = max[(data[into + 1] << 8) | data[from + 1]];
      }
    }
    for (const at of air) {
      data[at * 2] = data[(at - w) * 2];
      data[at * 2 + 1] = data[(at - w) * 2 + 1];
    }
  }

  const texel = (v: number, axis: number): number => Math.floor((Math.floor(v / g.size + g.shift) - g.min[axis]) / coarse) + 1;
  return {
    dims, coarse, size: g.size, shift: g.shift, data, set,
    min: [g.min[0] - coarse, g.min[1] - coarse, g.min[2] - coarse],
    at(x, y, z) {
      const ix = texel(x, 0), iy = texel(y, 1), iz = texel(z, 2);
      if (ix < 0 || iy < 0 || iz < 0 || ix >= w || iy >= h || iz >= d) return NONE;
      return best(ix + w * (iy + h * iz));
    },
  };
}
