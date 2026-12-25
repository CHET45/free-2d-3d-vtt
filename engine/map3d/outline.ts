// Where the picture of an upper floor has something on it, pure: the rest of it is clear, there one looks down at the
// floor below, and the slab has its edge there.

/** The drawn part of a picture as a grid of cells over a map of `w` by `h` metres. */
export interface Drawn {
  cols: number;
  rows: number;
  w: number;
  h: number;
  /** One byte a cell, 0: clear. */
  cells: Uint8Array;
}

/** So much of a pixel is there at least where the floor is, of 255: what the slab's material cuts off (`alphaTest`). */
export const SOLID = 128;
/** A picture with more pieces of edge than this is a scatter of dots: it gets a slab without sides. */
const RIM_MOST = 8000;

export function drawnOf(pixels: Uint8ClampedArray, cols: number, rows: number, w: number, h: number): Drawn {
  const cells = new Uint8Array(cols * rows);
  for (let i = 0; i < cells.length; i++) cells[i] = pixels[i * 4 + 3] >= SOLID ? 1 : 0;
  return { cols, rows, w, h, cells };
}

/** A picture not read (yet): the floor is all there. */
export const wholeOf = (w: number, h: number): Drawn => ({ cols: 1, rows: 1, w, h, cells: Uint8Array.of(1) });

/** Whether the floor is there at a spot, metres. */
export function solidAt(d: Drawn, x: number, z: number): boolean {
  if (x < 0 || z < 0 || x > d.w || z > d.h) return false;
  const col = Math.min(d.cols - 1, Math.floor((x / d.w) * d.cols));
  const row = Math.min(d.rows - 1, Math.floor((z / d.h) * d.rows));
  return d.cells[row * d.cols + col] === 1;
}

/** The steps in which the end of the floor is looked for, metres. */
const STEP = 0.1;

/** How far the floor goes on from a spot along (dx, dz), a unit, looked at up to `far` metres; Infinity: farther. */
export function edgeAlong(d: Drawn, x: number, z: number, dx: number, dz: number, far: number): number {
  for (let r = STEP; r < far; r += STEP) if (!solidAt(d, x + dx * r, z + dz * r)) return r - STEP;
  return Infinity;
}

/** How far one goes from a spot along (dx, dz), a unit, to the first of the lines, up to `far` metres; Infinity: farther. */
export function wallAlong(lines: ReadonlyArray<{ a: readonly [number, number]; b: readonly [number, number] }>, x: number, z: number, dx: number, dz: number, far: number): number {
  let end = Infinity;
  for (const { a, b } of lines) {
    const [ex, ez] = [b[0] - a[0], b[1] - a[1]];
    const turn = dx * ez - dz * ex;
    // a line along the way is met by its end, which the walls beside it have as well
    if (Math.abs(turn) < 1e-9) continue;
    const [ox, oz] = [a[0] - x, a[1] - z];
    const r = (ox * ez - oz * ex) / turn;
    const on = (ox * dz - oz * dx) / turn;
    if (r >= 0 && r <= far && on >= -1e-6 && on <= 1 + 1e-6) end = Math.min(end, r);
  }
  return end;
}

/** A straight piece of the edge, metres; `n`: the way out of the floor. */
export interface Side { a: [number, number]; b: [number, number]; n: [number, number] }

/** The edge of the drawn part in straight pieces along the axes; null: too many of them. */
export function rimOf(d: Drawn): Side[] | null {
  const { cols, rows, cells } = d;
  const [kx, kz] = [d.w / cols, d.h / rows];
  const at = (c: number, r: number): number => (c < 0 || r < 0 || c >= cols || r >= rows ? 0 : cells[r * cols + c]);
  const out: Side[] = [];
  /** One line between two rows (or columns) of cells: runs where one side is there and the other is not. */
  const line = (count: number, before: (i: number) => number, after: (i: number) => number, side: (from: number, to: number, way: number) => Side): boolean => {
    let from = 0;
    let was = 0;
    for (let i = 0; i <= count; i++) {
      const way = i === count ? 0 : before(i) - after(i);
      if (way === was) continue;
      if (was !== 0 && out.push(side(from, i, was)) > RIM_MOST) return false;
      from = i;
      was = way;
    }
    return true;
  };
  for (let r = 0; r <= rows; r++) {
    if (!line(cols, (c) => at(c, r - 1), (c) => at(c, r), (from, to, way) => ({ a: [from * kx, r * kz], b: [to * kx, r * kz], n: [0, way] }))) return null;
  }
  for (let c = 0; c <= cols; c++) {
    if (!line(rows, (r) => at(c - 1, r), (r) => at(c, r), (from, to, way) => ({ a: [c * kx, from * kz], b: [c * kx, to * kz], n: [way, 0] }))) return null;
  }
  return out;
}

/** The parts of a line along an axis that lie on the floor, as pairs of ends; `step`: how finely it is looked at, metres. */
export function overFloor(d: Drawn, a: readonly [number, number], b: readonly [number, number], step: number): Array<[[number, number], [number, number]]> {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(1, Math.ceil(len / step));
  const at = (i: number): [number, number] => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n];
  const out: Array<[[number, number], [number, number]]> = [];
  let from: number | null = null;
  for (let i = 0; i <= n; i++) {
    const [x, z] = at(Math.min(i + 0.5, n));
    const on = i < n && solidAt(d, x, z);
    if (on && from === null) from = i;
    if (!on && from !== null) {
      out.push([at(from), at(i)]);
      from = null;
    }
  }
  return out;
}
