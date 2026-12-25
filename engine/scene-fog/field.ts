// What the fog of war says of every voxel of a 3D scene, as the bytes of a volume texture (shade.ts reads it on the video
// card). Two bytes to a voxel, two bits to a side: no surface known there, unexplored, explored, seen now.
//
// The server names only sides that have a cell of sight. A surface may have none in a voxel it crosses (a strip a few
// centimetres wide along a wall, a lamp, a thin rail), and it must not shine in a dark room, so such sides take the
// state of the nearest that have one: along the surface first, then the other sides of the voxel, then the voxels around,
// up to a metre away. What hangs higher over a surface (the pipes and beams of a workshop, the crown of a tree) takes the
// state of what is under it. What has neither (the ground around the houses, the hills) stays as it is drawn. An open
// floor straight below counts before all of these when it is known better: the end of a bar is in the room of the floor
// it stands on, not outside with the window sill beside it.
//
// A line of sight along a floor touches one cell and misses the next, so a side with HOLE of its four neighbours along
// the surface in a better state is taken for one of them: without it a path seen from a door is a chessboard.
//
// A step of a figurine changes a room or two of a large scene, so everything is kept in the order of z and only the
// layers near a change are counted anew: a side depends on cells at most REACH layers away.

import type { SightGrid } from '../../shared/sight/grid.ts';

export const NONE = 0, UNEXPLORED = 1, EXPLORED = 2, SEEN = 3;

/** Steps along a surface, then steps through the air, for the sides that have no cell. */
const ALONG = 2;
const AROUND = 2;
const HOLE = 3;
/** Layers a cell reaches: a hole closed beside it, then along the surface, then through the air. */
const REACH = 1 + ALONG + AROUND;
/** How high over a surface the air still takes its state, metres. */
const RISE = 6;
/** A surface so high over an open floor is no table or shelf of its room but the floor of another storey, metres. */
const STOREY = 2;

/** Layers along z, from the first up to the second. */
export type LayerSpan = readonly [from: number, to: number];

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
  /**
   * What is explored and seen now, whole: numbers of sides (shared/sight/grid.ts), ascending. Gives the layers of the
   * texture written anew, the last not included; null when nothing of it is new and `data` stayed as it was.
   */
  set(explored: Uint32Array, visible: Uint32Array): LayerSpan | null;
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

/** A list of groups of `stride` numbers in the order of their z, and where each z begins, in groups. */
interface Layers { readonly list: Uint32Array; readonly start: Uint32Array }
function layered(list: ArrayLike<number>, stride: number, depth: number, zOf: (first: number) => number): Layers {
  const n = list.length / stride;
  const start = new Uint32Array(depth + 1);
  for (let i = 0; i < n; i++) start[zOf(list[i * stride]) + 1]++;
  for (let z = 0; z < depth; z++) start[z + 1] += start[z];
  const next = start.slice();
  const out = new Uint32Array(list.length);
  for (let i = 0; i < n; i++) {
    const to = next[zOf(list[i * stride])]++ * stride;
    for (let k = 0; k < stride; k++) out[to + k] = list[i * stride + k];
  }
  return { list: out, start };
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
  const read = (from: Uint8Array, s: number): number => {
    const face = s % 6;
    return (from[((s - face) / 6) * 2 + (face >> 2)] >> ((face & 3) * 2)) & 3;
  };
  const lift = (to: Uint8Array, s: number, v: number): void => {
    const face = s % 6;
    const i = ((s - face) / 6) * 2 + (face >> 2), sh = (face & 3) * 2;
    if (((to[i] >> sh) & 3) < v) to[i] = (to[i] & ~(3 << sh)) | (v << sh);
  };
  const get = (s: number): number => read(data, s);
  const raise = (s: number, v: number): void => lift(data, s, v);
  for (let i = 0; i < cells.length; i++) raise((slot[i] = slotOf(cells[i])), UNEXPLORED);

  // ── Who takes whose state, in the order it is done ────────────────────────
  const zOf = (at: number): number => Math.floor(at / (w * h));
  const zOfSide = (s: number): number => zOf(Math.floor(s / 6));
  const inside = (at: number, axis: number, by: number): boolean => {
    const c = axis === 0 ? at % w : axis === 1 ? Math.floor(at / w) % h : Math.floor(at / (w * h));
    return c + by >= 0 && c + by < dims[axis];
  };
  /** Pairs of sides: into, from. */
  const along: Layers[] = [];
  const sides = layered(Uint32Array.from(new Set(slot)), 1, d, zOfSide);
  let edge: number[] = [...sides.list];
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
    along.push(layered(pairs, 2, d, zOfSide));
    edge = [...next];
  }
  /** The texels with a side known, whose other sides take the best of them. */
  const round: number[] = [];
  /** Per texel, a bit for every side known so far. */
  const own = new Uint8Array(texels);
  /** By such bits, 01 in the two-bit lane of every other side. */
  const bare = Uint32Array.from({ length: 64 }, (_, bits) => {
    let lane = 0;
    for (let face = 0; face < 6; face++) if ((bits & (1 << face)) === 0) lane |= 1 << (face * 2);
    return lane;
  });
  for (let at = 0; at < texels; at++) {
    if (data[at * 2] === 0 && data[at * 2 + 1] === 0) continue;
    round.push(at);
    for (let face = 0; face < 6; face++) if (get(at * 6 + face) !== NONE) own[at] |= 1 << face;
  }
  const mixed = layered(round, 1, d, zOf);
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
  for (const at of mixed.list) fill(at, best(at));
  /** Pairs of texels: into, from. */
  const around: Layers[] = [];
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
    around.push(layered(pairs, 2, d, zOf));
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
  const air = layered(over, 1, d, zOf);

  /**
   * What stands over an open floor is in the room of that floor, whatever unexplored thing is nearer (the back of a
   * post, a window sill): triples of the texel, the texel of the floor under it and the lanes of its sides without a
   * cell of their own. Done last, so that it goes straight up and never sideways.
   */
  const floorUnder: number[] = [];
  const real = new Set(slot);
  /** Per texel, a bit for every side with a cell. */
  const celled = new Uint8Array(texels);
  for (const s of real) celled[Math.floor(s / 6)] |= 1 << (s % 6);
  for (const at of [...round, ...around.flatMap(({ list }) => [...new Set(list.filter((_, i) => i % 2 === 0))])]) {
    let under = at;
    // on a floor, or beside one, it may be the foot of what stands on a gallery: the storey below says nothing of it then
    const most = ((own[at] | celled[at]) & 4) !== 0 ? Math.min(rise(coarse), Math.ceil(STOREY / (g.size * coarse)) - 1) : rise(coarse);
    for (let n = 0; n < most; n++) {
      if (!inside(under, 1, -1)) break;
      under -= w;
      // a wall going on past its cells hides no floor; a floor or a ceiling does, and so does any cell
      if ((own[under] & 12) === 0 && celled[under] === 0) continue;
      if ((celled[under] & 4) !== 0 && celled[at] !== 63) floorUnder.push(at, under, bare[celled[at]]);
      break;
    }
  }
  const stands = layered(floorUnder, 3, d, zOf);

  // ── A new state ───────────────────────────────────────────────────────────
  /** The state of every cell, and of every side that has cells before any other takes it. */
  let state = new Uint8Array(cells.length);
  let fresh = new Uint8Array(cells.length);
  const raw = new Uint8Array(texels * 2);
  /** The cells in the order of z. */
  const inLayers = layered(Uint32Array.from(cells, (_, i) => i), 1, d, (i) => zOfSide(slot[i]));

  /** The state of a side with cells: its own, or that of HOLE of the four around it. */
  function closed(s: number): number {
    const own = read(raw, s);
    if (own === SEEN) return own;
    const across = (s % 6) >> 1;
    let explored = 0, seen = 0;
    // the margin keeps every neighbour in the box
    for (let axis = 0; axis < 3; axis++) {
      if (axis === across) continue;
      const by = step[axis] * 6;
      const a = read(raw, s + by), b = read(raw, s - by);
      if (a >= EXPLORED) explored++;
      if (b >= EXPLORED) explored++;
      if (a === SEEN) seen++;
      if (b === SEEN) seen++;
    }
    return seen >= HOLE ? SEEN : explored >= HOLE ? EXPLORED : own;
  }

  function set(explored: Uint32Array, visible: Uint32Array): LayerSpan | null {
    let e = 0, v = 0, from = d, to = -1;
    for (let i = 0; i < cells.length; i++) {
      const id = cells[i];
      while (e < explored.length && explored[e] < id) e++;
      while (v < visible.length && visible[v] < id) v++;
      const is = v < visible.length && visible[v] === id ? SEEN : e < explored.length && explored[e] === id ? EXPLORED : UNEXPLORED;
      fresh[i] = is;
      if (is === state[i]) continue;
      const z = zOfSide(slot[i]);
      if (z < from) from = z;
      if (z > to) to = z;
    }
    if (to < 0) return null;
    [state, fresh] = [fresh, state];
    const layerBytes = w * h * 2;
    raw.fill(0, from * layerBytes, (to + 1) * layerBytes);
    for (let i = inLayers.start[from]; i < inLayers.start[to + 1]; i++) lift(raw, slot[inLayers.list[i]], state[inLayers.list[i]]);

    const a = Math.max(0, from - REACH), b = Math.min(d, to + 1 + REACH);
    data.fill(0, a * layerBytes, b * layerBytes);
    for (let i = sides.start[a]; i < sides.start[b]; i++) raise(sides.list[i], closed(sides.list[i]));
    for (const { list, start } of along) for (let i = start[a]; i < start[b]; i++) raise(list[i * 2], get(list[i * 2 + 1]));
    for (let i = mixed.start[a]; i < mixed.start[b]; i++) fill(mixed.list[i], best(mixed.list[i]));
    for (const { list, start } of around) {
      for (let i = start[a]; i < start[b]; i++) {
        const into = list[i * 2] * 2, other = list[i * 2 + 1] * 2;
        data[into] = max[(data[into] << 8) | data[other]];
        data[into + 1] = max[(data[into + 1] << 8) | data[other + 1]];
      }
    }
    for (let i = stands.start[a]; i < stands.start[b]; i++) {
      const at = stands.list[i * 3] * 2, lane = stands.list[i * 3 + 2];
      const v = (data[stands.list[i * 3 + 1] * 2] >> 4) & 3;
      data[at] = max[(data[at] << 8) | ((lane & 255) * v)];
      data[at + 1] = max[(data[at + 1] << 8) | ((lane >> 8) * v)];
    }
    for (let i = air.start[a]; i < air.start[b]; i++) {
      const at = air.list[i];
      data[at * 2] = data[(at - w) * 2];
      data[at * 2 + 1] = data[(at - w) * 2 + 1];
    }
    return [a, b];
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
