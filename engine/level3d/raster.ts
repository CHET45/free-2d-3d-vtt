// Rays dropped through a model on a grid, for what is seen of it from above. Plain numbers, no scene.

/** Calls back with the corners of each triangle, world metres; in steps when there are many (engine/core/steps.ts). */
export type Triangles = (each: (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number) => void) => void | Generator<void, void, void>;

/** `nx` by `nz` places of `cell` metres, row by row; the first has its corner at (x, z). */
export interface Grid { x: number; z: number; cell: number; nx: number; nz: number }

/** Places of the grid looked at in all: a file of huge overlapping triangles ends the search, not the page. */
const BUDGET = 4_000_000;
/** A little off the middle of its place, or a ray would run along the seams of a level drawn by the same step. */
const OFF = 0.4871;

/** Where the ray of a place falls along its side, metres from the corner of the grid. */
export const rayAt = (i: number, cell: number): number => (i + OFF) * cell;

/** `meet` hears of every surface a ray meets, by the place of the ray; `up`: it faces the sky, `level`: how level it lies, the cosine of its slant. False: there was too much. */
export function* castDown(triangles: Triangles, { x: x0, z: z0, cell, nx, nz }: Grid, meet: (place: number, y: number, up: boolean, level: number) => void): Generator<void, boolean, void> {
  let budget = BUDGET;
  const from = (v: number): number => Math.max(0, Math.ceil(v / cell - OFF));
  const to = (v: number, n: number): number => Math.min(n - 1, Math.floor(v / cell - OFF));
  const all = triangles((ax, ay, az, bx, by, bz, cx, cy, cz) => {
    // twice the area in the plan: below zero the triangle faces the sky; on edge it is no floor and no roof
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(area) < 1e-9 || budget <= 0) return;
    const [i0, i1] = [from(Math.min(ax, bx, cx) - x0), to(Math.max(ax, bx, cx) - x0, nx)];
    const [k0, k1] = [from(Math.min(az, bz, cz) - z0), to(Math.max(az, bz, cz) - z0, nz)];
    if (i1 < i0 || k1 < k0) return;
    budget -= (i1 - i0 + 1) * (k1 - k0 + 1);
    const level = Math.abs(area) / Math.hypot(area, (by - ay) * (cz - az) - (cy - ay) * (bz - az), (bx - ax) * (cy - ay) - (cx - ax) * (by - ay));
    for (let k = k0; k <= k1; k++) {
      for (let i = i0; i <= i1; i++) {
        const [x, z] = [x0 + rayAt(i, cell), z0 + rayAt(k, cell)];
        const b = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / area;
        const c = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / area;
        if (b >= 0 && c >= 0 && b + c <= 1) meet(k * nx + i, ay + b * (by - ay) + c * (cy - ay), area < 0, level);
      }
    }
  });
  if (all) yield* all;
  return budget > 0;
}
