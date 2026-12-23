// The walls and doors of a flat map as boxes standing on it, pure: arrays for a geometry. Beside its place and colour
// every corner carries two points of the map, `near`, where the fog over the wall is read (walls.ts): a side takes the
// darkness of the floor before it, the top that of the lighter side.

import type { Bar } from '../../shared/walls.ts';

export interface BoxStyle {
  /** Thickness and height, metres. */
  thick: number;
  high: number;
  /** Its underside, metres over the floor; 0: it stands on it. */
  from?: number;
  /** How far the box goes past the ends of its line, metres: walls that meet at a corner leave no notch. */
  past?: number;
  /** Linear red, green and blue of the sides and of the top. */
  side: readonly [number, number, number];
  top: readonly [number, number, number];
}

export interface BoxArrays { position: number[]; normal: number[]; color: number[]; near: number[]; index: number[] }

export const noBoxes = (): BoxArrays => ({ position: [], normal: [], color: [], near: [], index: [] });

/** The floor is looked at this far from the middle of a wall, metres: clear of the rim that the fog leaves open. */
const LOOK = 0.3;

type P3 = readonly [number, number, number];

/** Adds one box; a line too short to have a direction adds none. */
export function addBox(out: BoxArrays, { a, b }: Bar, s: BoxStyle): void {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 1e-6) return;
  const [ux, uz] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const [nx, nz] = [-uz, ux];
  const past = s.past ?? 0;
  const half = s.thick / 2;
  /** A corner: along the line from its middle, across it, up. */
  const [mx, mz] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const reach = len / 2 + past;
  const at = (along: number, across: number, y: number): P3 => [mx + ux * along * reach + nx * across * half, y, mz + uz * along * reach + nz * across * half];
  /** The four corners go round the face against the clock as seen from outside. */
  const face = (corners: readonly [P3, P3, P3, P3], n: P3, color: BoxStyle['side'], look1: readonly [number, number], look2 = look1): void => {
    const first = out.position.length / 3;
    for (const p of corners) {
      out.position.push(...p);
      out.normal.push(...n);
      out.color.push(...color);
      out.near.push(p[0] + look1[0], p[2] + look1[1], p[0] + look2[0], p[2] + look2[1]);
    }
    out.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  };
  const h = s.high;
  const y0 = s.from ?? 0;
  const across: readonly [number, number] = [nx * LOOK, nz * LOOK];
  const back: readonly [number, number] = [-across[0], -across[1]];
  face([at(1, 1, y0), at(-1, 1, y0), at(-1, 1, h), at(1, 1, h)].reverse() as [P3, P3, P3, P3], [nx, 0, nz], s.side, across);
  face([at(-1, -1, y0), at(1, -1, y0), at(1, -1, h), at(-1, -1, h)].reverse() as [P3, P3, P3, P3], [-nx, 0, -nz], s.side, back);
  face([at(1, -1, y0), at(1, 1, y0), at(1, 1, h), at(1, -1, h)].reverse() as [P3, P3, P3, P3], [ux, 0, uz], s.side, [ux * LOOK, uz * LOOK]);
  face([at(-1, 1, y0), at(-1, -1, y0), at(-1, -1, h), at(-1, 1, h)].reverse() as [P3, P3, P3, P3], [-ux, 0, -uz], s.side, [-ux * LOOK, -uz * LOOK]);
  face([at(-1, -1, h), at(1, -1, h), at(1, 1, h), at(-1, 1, h)].reverse() as [P3, P3, P3, P3], [0, 1, 0], s.top, across, back);
  if (y0 > 0) face([at(-1, -1, y0), at(1, -1, y0), at(1, 1, y0), at(-1, 1, y0)], [0, -1, 0], s.side, across, back);
}

/** The pieces of `KnownWalls`: four numbers each. */
export function barsOf(flat: readonly number[]): Bar[] {
  const out: Bar[] = [];
  for (let i = 0; i + 3 < flat.length; i += 4) out.push({ a: [flat[i], flat[i + 1]], b: [flat[i + 2], flat[i + 3]] });
  return out;
}
