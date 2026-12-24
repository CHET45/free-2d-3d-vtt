// The cells of the fog as a page needs them: which sides of which voxels have a cell, are explored, are seen. A cell of
// the table is a voxel, a side and a part (cells.ts); a page paints whole sides, so the parts are joined and a side is
// named by one number over the box that holds every cell.

import { CELL_SIZE, GRID_SHIFT, unpackKey } from './cells.ts';

export interface SightGrid {
  /** Edge of a voxel in metres, and the shift of the grid in voxels: a coordinate v is in voxel floor(v / size + shift). */
  size: number;
  shift: number;
  /** The least voxel of the table, and the number of voxels along x, y, z. */
  min: [number, number, number];
  dims: [number, number, number];
}

/** Side numbers stay below this: they travel as 32-bit numbers with room to spare. */
const MAX_SIDES = 2 ** 31;

/** The number of a side: `ix`, `iy`, `iz` are voxels of the world grid. In the order of the cells' keys. */
export function gridId(g: SightGrid, ix: number, iy: number, iz: number, face: number): number {
  const [nx, ny, nz] = g.dims;
  return ix - g.min[0] + nx * (iz - g.min[2] + nz * (iy - g.min[1] + ny * face));
}

/** The box of voxels that holds every cell; null for no cells, and for a scene too large to number. */
export function gridOf(keys: Float64Array, size = CELL_SIZE): SightGrid | null {
  if (keys.length === 0) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const key of keys) {
    const { ix, iy, iz } = unpackKey(key);
    if (ix < min[0]) min[0] = ix;
    if (iy < min[1]) min[1] = iy;
    if (iz < min[2]) min[2] = iz;
    if (ix > max[0]) max[0] = ix;
    if (iy > max[1]) max[1] = iy;
    if (iz > max[2]) max[2] = iz;
  }
  const dims: [number, number, number] = [max[0] - min[0] + 1, max[1] - min[1] + 1, max[2] - min[2] + 1];
  return dims[0] * dims[1] * dims[2] * 6 >= MAX_SIDES ? null : { size, shift: GRID_SHIFT, min, dims };
}

/** The side of every cell. The keys are sorted, so the numbers never fall, and the parts of one side stand together. */
export function cellIds(g: SightGrid, keys: Float64Array): Uint32Array {
  const out = new Uint32Array(keys.length);
  for (let i = 0; i < keys.length; i++) {
    const { ix, iy, iz, face } = unpackKey(keys[i]);
    out[i] = gridId(g, ix, iy, iz, face);
  }
  return out;
}

/** Numbers that never fall, each once. */
export function onceEach(ids: Uint32Array): Uint32Array {
  let n = 0;
  const out = new Uint32Array(ids.length);
  for (const id of ids) if (n === 0 || out[n - 1] !== id) out[n++] = id;
  return out.slice(0, n);
}
