// The walls of the map the GM sets up, pure: where a click puts the end of a wall, a new wall, a door cut into one.
// Everything in the draft's own metres (map-draft.ts).

import { MAP_WALLS, WALL_MIN, type MapGrid, type MapWall } from '../../shared/map2d.ts';
import { gapTo, newDoor, uncovered } from '../../shared/walls.ts';

type Spot = [number, number];

/** A door narrower than this is a slip of the hand, metres. */
export const DOOR_MIN = 0.3;

const round = (n: number): number => Math.round(n * 1000) / 1000 + 0;
const clamp = (n: number, top: number): number => round(Math.min(top, Math.max(0, n)));
const gap = (a: Spot, b: Spot): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const segOf = (w: MapWall) => ({ ax: w.a[0], az: w.a[1], bx: w.b[0], bz: w.b[1] });

/** The wall nearest to a spot within `reach` metres, by its place in the list; -1 for none. */
export function wallAt(walls: readonly MapWall[], at: Spot, reach: number): number {
  let best = -1;
  let near = reach;
  walls.forEach((w, i) => {
    const d = gapTo(segOf(w), at[0], at[1]);
    if (d <= near) {
      best = i;
      near = d;
    }
  });
  return best;
}

/**
 * Where a click puts the end of a wall: on an end that is there already within `reach` metres, so that rooms close; else
 * each way by itself on what is nearest within `reach` — in line with an end, so that walls go straight, on a line of the
 * grid or halfway between two — and where nothing is near, where the pointer is. `free`: on ends alone.
 */
export function wallEnd(walls: readonly MapWall[], ends: readonly Spot[], at: Spot, o: { grid: MapGrid; w: number; h: number; reach: number; free: boolean }): Spot {
  let best: Spot | null = null;
  let near = o.reach;
  for (const end of [...walls.flatMap((w) => [w.a, w.b]), ...ends]) {
    const d = gap(end, at);
    if (d <= near) {
      best = end;
      near = d;
    }
  }
  if (best) return [best[0], best[1]];
  if (o.free) return [clamp(at[0], o.w), clamp(at[1], o.h)];
  const half = o.grid.step / 2;
  const pull = (i: 0 | 1): number => {
    const v = at[i];
    const off = o.grid.offset[i];
    const near = (a: number, b: number): number => (Math.abs(b - v) < Math.abs(a - v) ? b : a);
    const line = ends.map((e) => e[i]).reduce(near, Infinity);
    // the line in hand goes straight before anything else pulls
    if (Math.abs(line - v) <= o.reach) return line;
    const to = walls.flatMap((w) => [w.a[i], w.b[i]]).reduce(near, off + Math.round((v - off) / half) * half);
    return Math.abs(to - v) <= o.reach ? to : Math.round(v * 1000) / 1000;
  };
  return [clamp(pull(0), o.w), clamp(pull(1), o.h)];
}

/** With one wall more; the list as it was for a slip of the hand, a wall that is there already or a full list. */
export function addWall(walls: readonly MapWall[], a: Spot, b: Spot): readonly MapWall[] {
  if (gap(a, b) < WALL_MIN || walls.length >= MAP_WALLS) return walls;
  if (walls.some((w) => (gap(w.a, a) < WALL_MIN && gap(w.b, b) < WALL_MIN) || (gap(w.a, b) < WALL_MIN && gap(w.b, a) < WALL_MIN))) return walls;
  return [...walls, { a, b }];
}

/** With the four walls of a room between two opposite corners; null when it is too narrow or the list would be over full. */
export function addRoom(walls: readonly MapWall[], p: Spot, q: Spot): MapWall[] | null {
  const [x0, x1] = [Math.min(p[0], q[0]), Math.max(p[0], q[0])];
  const [z0, z1] = [Math.min(p[1], q[1]), Math.max(p[1], q[1])];
  if (x1 - x0 < DOOR_MIN || z1 - z0 < DOOR_MIN) return null;
  const corners: Spot[] = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  const next = [...walls, ...corners.flatMap((c, i) => uncovered(walls, c, corners[(i + 1) % 4]))];
  return next.length > MAP_WALLS ? null : next;
}

/** A gap between walls no wider than this is a slip of the hand, not a window, metres. */
export const SLIT = DOOR_MIN;
/**
 * Walls this near to each other touch, metres. A map file is read with less care than that (`WALL_OFF`, `DOOR_OFF` of
 * engine/gm/uvtt.ts), and what is seen through a narrower slit is a thread.
 */
const JOINED = 0.05;
/** Whether two walls cross: the end of one that sticks out past the other leaves no slit. */
function cross(p: MapWall, q: MapWall): boolean {
  const side = (w: MapWall, s: readonly [number, number]): number => (w.b[0] - w.a[0]) * (s[1] - w.a[1]) - (w.b[1] - w.a[1]) * (s[0] - w.a[0]);
  return side(p, q.a) * side(p, q.b) < 0 && side(q, p.a) * side(q, p.b) < 0;
}
/**
 * The spots where a wall ends just short of another one: players see through such a slit into the next room. A wider gap is
 * a window or a way through, and a room without walls is nothing the walls can tell of: neither is counted. Of a low wall
 * nothing is asked, for one sees over it.
 */
export function slits(walls: readonly MapWall[]): Spot[] {
  const high = walls.filter((w) => !w.low);
  const out: Spot[] = [];
  high.forEach((w, i) => {
    for (const [x, z] of [w.a, w.b]) {
      let near = Infinity;
      for (const [j, other] of high.entries()) {
        const { ax, az, bx, bz } = segOf(other);
        if (i === j || x < Math.min(ax, bx) - SLIT || x > Math.max(ax, bx) + SLIT || z < Math.min(az, bz) - SLIT || z > Math.max(az, bz) + SLIT) continue;
        near = Math.min(near, cross(w, other) ? 0 : gapTo(segOf(other), x, z));
        if (near <= JOINED) break;
      }
      // two ends that miss each other are one slit
      if (near > JOINED && near <= SLIT && !out.some((s) => gap(s, [x, z]) <= SLIT)) out.push([x, z]);
    }
  });
  return out;
}

/** The middle of the cell a spot lies in. */
export function cellMiddle(at: Spot, grid: MapGrid, w: number, h: number): Spot {
  const mid = (v: number, off: number, top: number): number => {
    const m = off + (Math.floor((v - off) / grid.step) + 0.5) * grid.step;
    return clamp(m > top ? m - grid.step : m < 0 ? m + grid.step : m, top);
  };
  return [mid(at[0], grid.offset[0], w), mid(at[1], grid.offset[1], h)];
}

/**
 * The wall a door between two clicks goes into: the one that lies nearest to both, each within `reach` metres; -1 for none.
 * At the end of a passage its sides are as near to the first click as the wall it opens into. A wall is as long as it looks
 * (`wholeWall`).
 */
export function doorWall(walls: readonly MapWall[], a: Spot, b: Spot, reach: number): number {
  let best = -1;
  let near = Infinity;
  walls.forEach((w, i) => {
    if (w.door !== undefined || gapTo(segOf(w), a[0], a[1]) > reach) return;
    const whole = wholeWall(walls, i);
    const seg = segOf(whole.walls[whole.at]);
    const [da, db] = [gapTo(seg, a[0], a[1]), gapTo(seg, b[0], b[1])];
    if (db > reach || da + db >= near) return;
    best = i;
    near = da + db;
  });
  return best;
}

/** The nearest spot of a wall. */
export function ontoWall(w: MapWall, at: Spot): Spot {
  const dx = w.b[0] - w.a[0];
  const dz = w.b[1] - w.a[1];
  const t = Math.max(0, Math.min(1, ((at[0] - w.a[0]) * dx + (at[1] - w.a[1]) * dz) / (dx * dx + dz * dz)));
  return [round(w.a[0] + dx * t), round(w.a[1] + dz * t)];
}

/**
 * The wall at `index` with the walls that go on from its ends in the same line, as one: a door goes wherever the wall
 * looks whole, however many clicks drew it.
 */
export function wholeWall(walls: readonly MapWall[], index: number): { walls: MapWall[]; at: number } {
  let { a, b } = walls[index];
  const kind = walls[index].low ? { low: true as const } : {};
  const rest = walls.filter((_, i) => i !== index);
  for (let found = true; found; ) {
    found = false;
    for (const [i, w] of rest.entries()) {
      if (w.door !== undefined || w.low !== kind.low) continue;
      const touch = ([[w.a, w.b], [w.b, w.a]] as const).flatMap(([near, far]) => [[a, b, near, far, true], [b, a, near, far, false]] as const).find(([end, , near]) => gap(end, near) < 1e-6);
      if (!touch) continue;
      const [end, other, , far, start] = touch;
      // how far the joint stands off the line between the two far ends
      if (gapTo({ ax: other[0], az: other[1], bx: far[0], bz: far[1] }, end[0], end[1]) > 0.005) continue;
      if (start) a = far;
      else b = far;
      rest.splice(i, 1);
      found = true;
      break;
    }
  }
  return { walls: [...rest, { a, b, ...kind }], at: rest.length };
}

/**
 * A door between two spots of the wall at `index`: the wall is cut into what stays on either side of it. Null when the
 * door comes out too narrow, the wall is a door itself or the list is full; `at`: the place of the new door in the list.
 */
export function cutDoor(walls: readonly MapWall[], index: number, from: Spot, to: Spot): { walls: MapWall[]; at: number } | null {
  const w = walls[index];
  if (w === undefined || w.door !== undefined || walls.length + 2 > MAP_WALLS) return null;
  let a = ontoWall(w, from);
  let b = ontoWall(w, to);
  if (gap(w.a, a) > gap(w.a, b)) [a, b] = [b, a];
  if (gap(a, b) < DOOR_MIN) return null;
  // a sliver of a wall beside the door is the door
  if (gap(w.a, a) < WALL_MIN) a = w.a;
  if (gap(w.b, b) < WALL_MIN) b = w.b;
  const rest = [...walls.slice(0, index), ...walls.slice(index + 1)];
  if (a !== w.a) rest.push({ ...w, b: a });
  if (b !== w.b) rest.push({ ...w, a: b });
  return { walls: [...rest, { a, b, door: newDoor(walls) }], at: rest.length };
}

/** The wall at `index` as a door, or a door as a wall. */
export function asDoor(walls: readonly MapWall[], index: number, door: boolean): MapWall[] {
  return walls.map((w, i) => (i !== index ? w : door ? { a: w.a, b: w.b, door: w.door ?? newDoor(walls) } : { a: w.a, b: w.b }));
}
/** The door at `index` as one the GM alone opens, or everybody's again: then it is no secret either. */
export const keptDoor = (walls: readonly MapWall[], index: number, gm: boolean): MapWall[] =>
  walls.map(({ gm: _, secret: _s, ...w }, i) => (i !== index ? walls[i] : { ...w, ...(gm ? { gm: true as const } : {}) }));
/** The door at `index` as a secret one, which only the GM opens, or as a door of his in plain sight. */
export const secretDoor = (walls: readonly MapWall[], index: number, secret: boolean): MapWall[] =>
  walls.map(({ secret: _, ...w }, i) => (i !== index ? walls[i] : { ...w, ...(secret ? { gm: true as const, secret: true as const } : {}) }));
/** The wall at `index` as a low one, or as high as the others again. */
export const asLow = (walls: readonly MapWall[], index: number, low: boolean): MapWall[] =>
  walls.map(({ low: _, ...w }, i) => (i !== index ? walls[i] : { ...w, ...(low ? { low: true as const } : {}) }));
export const dropWall = (walls: readonly MapWall[], index: number): MapWall[] => walls.filter((_, i) => i !== index);
