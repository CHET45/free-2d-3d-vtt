// Which cells of the fog say whether a spot of a floor is explored: for what lies on a 3D scene and is sent only where a
// viewer's characters have been (the lines of the pencil, server/sketch.ts). The page darkens by whole sides
// (engine/scene-fog/field.ts); here the parts of a side are told apart, or a line along a thin wall would show from
// behind it.

import type { Vec3 } from '../shared/model.ts';
import type { SightGrid } from '../shared/sight/grid.ts';

/** Numbers `cells` gives for a spot. */
export const PER_SPOT = 5;
/** Facing up (shared/sight/cells.ts `faceOf`). */
const UP = 2;
/** Voxels round a spot asked for a cell when its own has none, and metres down under a floor without cells. */
const AROUND = 2;
const FALL = 6;
/** Of the four cells beside one not explored, so many explored ones take it for a hole a line of sight left. */
const HOLE = 3;

export interface Ground {
  /** Names the table of the cells. */
  readonly id: string;
  /**
   * Writes at `to` the cell a spot of a floor belongs to and the four beside it, -1 for none. The first is -1 where
   * the scene has no cell near: nobody can explore such a place.
   */
  cells(p: Vec3, out: Int32Array, to: number): void;
}

/** Bits that say whether a voxel has a cell; the voxels of a larger scene share them. */
const VOXEL_BITS = 2 ** 26;

/** @param sideOf the side of every cell, never falling. @param centres millimetres, three to a cell. */
export function createGround(id: string, g: SightGrid, sideOf: Uint32Array, centres: Int32Array): Ground {
  const [nx, ny, nz] = g.dims;
  const volume = nx * ny * nz;
  const bits = Math.min(VOXEL_BITS, volume);
  /** The number of a voxel within the box of the cells, as in `gridId`; -1 outside. */
  const numberOf = (ix: number, iy: number, iz: number): number => {
    const [x, y, z] = [ix - g.min[0], iy - g.min[1], iz - g.min[2]];
    return x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz ? -1 : x + nx * (z + nz * y);
  };
  // made when the first line asks: next to nobody draws on most scenes
  let made: { taken: Uint8Array; voxels: Float64Array; cells: Uint32Array } | undefined;
  /** Which voxels have a cell, and the cells in the order of their voxels: a line in the air asks for hundreds of voxels a spot. */
  const index = () => {
    if (made !== undefined) return made;
    const n = sideOf.length;
    const taken = new Uint8Array(Math.ceil(bits / 8));
    const sorted = Float64Array.from(sideOf, (side, i) => (side % volume) * n + i).sort();
    const cells = Uint32Array.from(sorted, (v) => v % n);
    const voxels = sorted.map((v) => Math.floor(v / n));
    for (const v of voxels) taken[(v % bits) >> 3] |= 1 << ((v % bits) & 7);
    return (made = { taken, voxels, cells });
  };
  let best = -1;
  let near = Infinity;
  /** The nearest cell of a voxel against the best so far; `up`: of those that face up. */
  const take = (ix: number, iy: number, iz: number, up: boolean, x: number, y: number, z: number): void => {
    const n = numberOf(ix, iy, iz);
    const { taken, voxels, cells } = index();
    if (n < 0 || (taken[(n % bits) >> 3] & (1 << ((n % bits) & 7))) === 0) return;
    let lo = 0;
    let hi = voxels.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (voxels[mid] < n) lo = mid + 1;
      else hi = mid;
    }
    for (; lo < voxels.length && voxels[lo] === n; lo++) {
      const c = cells[lo];
      if (up && Math.floor(sideOf[c] / volume) !== UP) continue;
      const far = (centres[c * 3] / 1000 - x) ** 2 + (centres[c * 3 + 1] / 1000 - y) ** 2 + (centres[c * 3 + 2] / 1000 - z) ** 2;
      if (far < near) [best, near] = [c, far];
    }
  };
  const voxel = (v: number): number => Math.floor(v / g.size + g.shift);
  const start = (): void => void ([best, near] = [-1, Infinity]);

  function own(x: number, y: number, z: number): number {
    const [ix, iy, iz] = [voxel(x), voxel(y), voxel(z)];
    start();
    take(ix, iy, iz, true, x, y, z);
    // between two points on stairs a line runs a little over or under the steps
    if (best < 0) for (const by of [-1, 1]) take(ix, iy + by, iz, true, x, y, z);
    for (let r = 1; best < 0 && r <= AROUND; r++) {
      for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) take(ix + dx, iy, iz + dz, true, x, y, z);
    }
    for (let r = 0; best < 0 && r <= AROUND; r++) {
      for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) for (let dy = -r; dy <= r; dy++) take(ix + dx, iy + dy, iz + dz, false, x, y, z);
    }
    for (let down = AROUND; best < 0 && down * g.size <= FALL; down++) take(ix, iy - down, iz, true, x, y, z);
    return best;
  }
  const beside = (x: number, y: number, z: number): number => {
    start();
    take(voxel(x), voxel(y), voxel(z), true, x, y, z);
    return best;
  };
  return {
    id,
    cells([x, y, z], out, to) {
      out[to] = own(x, y, z);
      out[to + 1] = beside(x - g.size, y, z);
      out[to + 2] = beside(x + g.size, y, z);
      out[to + 3] = beside(x, y, z - g.size);
      out[to + 4] = beside(x, y, z + g.size);
    },
  };
}

/**
 * By spot, whether it is explored; `cells` as `Ground.cells` wrote them, the spots in the order of the line. Of a spot with
 * no cell near nobody can say that it was seen: it is taken for explored only on the way between two that are, where a line
 * crosses a gap in the floor.
 */
export function knownSpots(explored: Uint8Array, cells: Int32Array): Uint8Array {
  const has = (i: number): boolean => i >= 0 && (explored[i >> 3] & (1 << (i & 7))) !== 0;
  const out = new Uint8Array(cells.length / PER_SPOT);
  /** The last spot with a cell; -1 when none, or when it is not explored. */
  let from = -1;
  for (let i = 0; i < out.length; i++) {
    const at = i * PER_SPOT;
    if (cells[at] < 0) continue;
    let n = 0;
    for (let k = 1; k < PER_SPOT; k++) if (has(cells[at + k])) n++;
    if (!has(cells[at]) && n < HOLE) {
      from = -1;
      continue;
    }
    out.fill(1, from < 0 ? i : from + 1, i + 1);
    from = i;
  }
  return out;
}
