// What a level's file does not say and its shapes do: a dome of sky about it, a model that lies on its side, a size no room
// has, water where the entrance would be. Looked at once, in the GM's browser before a file is sent; the server writes the
// answer down as a guess the GM may take back (LevelGuessed of shared/level-guess.ts). A good level is never changed: only
// what the names of the file bear out is done, and the entrance on the water; the rest is offered.

import * as THREE from 'three';
import { placeLevel, sizeRefusal, tippedBox } from '../../shared/level.ts';
import type { Box3 } from '../../shared/level.ts';
import type { Vec3 } from '../../shared/model.ts';
import type { LevelSaid } from '../../shared/level-guess.ts';
import { shapeOf } from './cut.ts';
import type { Part } from './cut.ts';
import { levelMatrix, tipMatrix } from './model.ts';
import { planSteps } from './plan.ts';
import { castDown } from './raster.ts';
import type { Grid, Triangles } from './raster.ts';

type Steps<T> = Generator<void, T, void>;

/** Rays along the longer side of what is looked at. */
const RAYS = 64;
/** A sky is so many times as wide as all under it, and stays so far from it, as a share of that width; the floor of a hall is nearer under its table than `BELOW`. */
const SKY = 3, CLEAR = 0.3, BELOW = 1;
/** Shells of a sky about one another: the stars and the clouds. */
const SHELLS = 3;
/** A level this many times as wide as it is deep, and as high, may stand on its edge. */
const SLAB = 3;
/** The sides that look along an axis: the cosine of the slant. */
const SQUARE = 0.9;
/** A room lower or higher is doubted, metres. */
const ROOM = { tight: 1.75, high: 25 } as const;
/** A level of walls without ceilings this narrow is no place to play; under a wider one it may be a fence. */
const NARROW = 6, SMALL = 15;
/** So many of the largest things one sees through are looked at for water, and an entrance this deep is on it, metres. */
const LAKES = 8, SHALLOW = 0.1;
/** A usual room, metres: sizes in other units are tried until one gives it. */
const USUAL = { least: 2.2, room: 2.8, most: 4.5 } as const;
const UNITS = [1, 0.01, 0.001, 0.0254, 0.3048] as const;

interface Body {
  /** The name of its node in the stored model. */
  node: string;
  box: Box3;
  tris: Triangles;
  /** Glass and water: nobody stands on them. */
  clear: boolean;
}

const lookedThrough = (m: THREE.Material | THREE.Material[]): boolean => [m].flat().every((x) => x.transparent);
const bodyOf = (part: Part): Body => {
  const { geometry } = part.mesh;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!.clone().applyMatrix4(part.matrix);
  return {
    node: part.mesh.name, box: { min: min.toArray(), max: max.toArray() }, clear: lookedThrough(part.mesh.material),
    *tris(each) {
      const { points: p, corners } = yield* shapeOf(part);
      for (let i = 0; i + 2 < corners.length; i += 3) {
        const [a, b, c] = [corners[i] * 3, corners[i + 1] * 3, corners[i + 2] * 3];
        each(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2]);
        if (i % 49_152 === 49_149) yield;
      }
      yield;
    },
  };
};
const all = (bodies: readonly Body[]): Triangles => function* (each) {
  for (const b of bodies) {
    const more = b.tris(each);
    if (more) yield* more;
  }
};
const boxOf = (bodies: readonly Body[]): Box3 => ({
  min: [0, 1, 2].map((k) => Math.min(...bodies.map((b) => b.box.min[k]))) as Vec3,
  max: [0, 1, 2].map((k) => Math.max(...bodies.map((b) => b.box.max[k]))) as Vec3,
});
const sizeOf = ({ min, max }: Box3): Vec3 => [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
const middle = (list: number[]): number => list.sort((a, b) => a - b)[list.length >> 1];

interface Hit { y: number; up: boolean }
/** What the rays dropped over a box meet, the highest first; null: too much to look through. */
function* columnsOf(tris: Triangles, box: Box3): Steps<{ columns: Hit[][]; grid: Grid } | null> {
  const [w, , d] = sizeOf(box);
  const cell = Math.max(w, d) / RAYS;
  const grid: Grid = { x: box.min[0], z: box.min[2], cell, nx: Math.max(1, Math.ceil(w / cell)), nz: Math.max(1, Math.ceil(d / cell)) };
  const columns: Hit[][] = Array.from({ length: grid.nx * grid.nz }, () => []);
  if (!(cell > 0) || !(yield* castDown(tris, grid, (at, y, up) => { columns[at].push({ y, up }); }))) return null;
  for (const c of columns) c.sort((a, b) => b.y - a.y);
  return { columns, grid };
}

/**
 * The sky drawn into the file, its outer shell first: one thing about all the rest, over it everywhere and near it nowhere.
 * A room, a cave and the cliffs round a valley are not one: what stands in them stands on them, or they are not over it,
 * or have a thickness.
 */
function* skyOf(bodies: readonly Body[]): Steps<string[]> {
  const out: string[] = [];
  let rest = [...bodies];
  while (out.length < SHELLS && rest.length > 1) {
    const wide = (b: Body): number => Math.max(sizeOf(b.box)[0], sizeOf(b.box)[2]);
    const outer = rest.reduce((a, b) => (wide(b) > wide(a) ? b : a));
    // one node of the file may be drawn as several meshes
    const shell = rest.filter((b) => b.node === outer.node);
    const under = rest.filter((b) => b.node !== outer.node);
    if (under.length === 0) break;
    const [about, box] = [boxOf(shell), boxOf(under)];
    const side = Math.max(sizeOf(box)[0], sizeOf(box)[2]);
    const round = [0, 2].every((k) => about.min[k] < box.min[k] && about.max[k] > box.max[k]) && about.max[1] > box.max[1] && about.min[1] <= box.min[1] + side * CLEAR;
    if (!(side > 0) || !round || Math.min(sizeOf(about)[0], sizeOf(about)[2]) < side * SKY) break;
    const [ground, sky] = [yield* columnsOf(all(under), box), yield* columnsOf(all(shell), box)];
    if (ground === null || sky === null) break;
    let [met, over, near, thick] = [0, 0, 0, 0];
    ground.columns.forEach((c, i) => {
      if (c.length === 0) return;
      met++;
      const [top, low] = [c[0].y, c[c.length - 1].y];
      if (sky.columns[i].some((h) => h.y > top + side * CLEAR)) over++;
      if (sky.columns[i].some((h) => h.y <= top + side * CLEAR && h.y >= low - side * BELOW)) near++;
      if (sky.columns[i].length > 2) thick++;
    });
    // a lamp that hangs in a hall is no level: a level has its own ground under most of itself
    if (met < ground.columns.length * 0.5 || over < met * 0.9 || near > met * 0.02 || thick > met * 0.02) break;
    out.push(outer.node);
    rest = under;
  }
  return out;
}

/**
 * How many quarter turns stand the model up, when its floors look along the plan: a file whose axis Z points up. A tower, a
 * street between high walls and a front of a house look the same, so only its doors make it sure.
 */
function* tipOf(bodies: readonly Body[], box: Box3, doorsLie: boolean): Steps<LevelSaid['tip']> {
  const area = [0, 0, 0, 0, 0, 0];
  const look = all(bodies)((ax, ay, az, bx, by, bz, cx, cy, cz) => {
    const n = [(by - ay) * (cz - az) - (bz - az) * (cy - ay), (bz - az) * (cx - ax) - (bx - ax) * (cz - az), (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)];
    const size = Math.hypot(...n);
    if (!(size > 0)) return;
    n.forEach((x, k) => { if (Math.abs(x) > size * SQUARE) area[k * 2 + (x > 0 ? 0 : 1)] += size; });
  });
  if (look) yield* look;
  const [across, up, along] = [0, 1, 2].map((k) => Math.max(area[k * 2], area[k * 2 + 1]));
  const [w, h, d] = sizeOf(box);
  // a plan full of walls has more of them than of floors, but stood on its edge it is as thin as they are high
  const edge = along > 0 && d * SLAB <= Math.min(w, h);
  const lies = along >= up * 1.3 && along >= across * 1.3 && h >= d * 1.2 && h >= w * 0.3;
  return edge || lies ? { times: area[5] > area[4] * 1.2 ? 3 : 1, sure: doorsLie } : undefined;
}

const turned = (p: Part, times: number): Part => (times === 0 ? p : { mesh: p.mesh, matrix: tipMatrix(times).multiply(p.matrix) });

/** The usual height from a floor to what is over it; `even`: most of them are near it. Null: most of the level is open. */
function roomOf(columns: readonly Hit[][]): { height: number; even: boolean } | null {
  const met = columns.filter((c) => c.length > 0);
  // over a floor the largest gap of a column: what is under a table does not count
  const rooms = met.map((c) => c.reduce((most, hit, i) => (i > 0 && hit.up && !c[i - 1].up ? Math.max(most, c[i - 1].y - hit.y) : most), 0)).filter((x) => x > 0);
  if (rooms.length === 0 || rooms.length < met.length * 0.25) return null;
  const height = middle(rooms);
  return { height, even: rooms.filter((x) => Math.abs(x - height) <= height * 0.4).length >= rooms.length * 0.5 };
}

/**
 * Metres in a unit by the height of the rooms, when the size the file seems to have leaves no room for a person. Never
 * sure: the hold of a ship in centimetres is as low as a room in inches.
 */
function* scaleOf(bodies: readonly Body[], box: Box3, scale: number): Steps<LevelSaid['scale']> {
  const seen = yield* columnsOf(all(bodies.filter((b) => !b.clear)), box);
  if (seen === null) return undefined;
  const { columns, grid: { nx, nz } } = seen;
  const side = Math.max(sizeOf(box)[0], sizeOf(box)[2]) * scale;
  const under = roomOf(columns);
  const roofed = under !== null;
  if (under && !under.even) return undefined;
  const room = under ? under.height : wallsOf(columns, nx, nz, sizeOf(box)[1]);
  if (room === null || !(room > 0)) return undefined;
  const now = room * scale;
  const small = now < ROOM.tight && (roofed || side < SMALL);
  if (!small && now <= ROOM.high) return undefined;
  const known = UNITS.find((m) => room * m >= USUAL.least && room * m <= USUAL.most);
  // a hall as high as a cathedral is no mistake of units
  if (!small && known === undefined) return undefined;
  const unit = known ?? Number((USUAL.room / room).toPrecision(2));
  if (side * unit / scale < NARROW || sizeRefusal({ scale: unit, turn: 0, box }) !== null) return undefined;
  return { rooms: unit };
}

/** The height of the walls of a level without ceilings; null: there is no one height, as on a hill. */
function wallsOf(columns: readonly Hit[][], nx: number, nz: number, tall: number): number | null {
  const grain = tall / 50;
  const tops = columns.map((c) => (c.length > 0 && grain > 0 ? Math.round(c[0].y / grain) : null));
  const count = (list: ReadonlyArray<number | null>): [at: number, n: number] => {
    const n = new Map<number, number>();
    for (const x of list) if (x !== null) n.set(x, (n.get(x) ?? 0) + 1);
    return [...n].reduce<[number, number]>((a, b) => (b[1] > a[1] ? b : a), [0, 0]);
  };
  const [a, much] = count(tops);
  const met = tops.filter((x) => x !== null).length;
  // of a plan full of narrow passages the walls are the larger part
  const [b, more] = count(tops.map((x) => (x !== null && Math.abs(x - a) > 2 ? x : null)));
  const [floor, wall] = [Math.min(a, b), Math.max(a, b)];
  if (more === 0 || much + more < met * 0.6 || more < met * 0.05) return null;
  // a wall is narrow: a floor is near every part of it; the top of a terrace is not
  let [narrow, of] = [0, 0];
  tops.forEach((x, i) => {
    if (x !== wall) return;
    of++;
    const [cx, cz] = [i % nx, Math.floor(i / nx)];
    for (let k = -3; k <= 3; k++) for (let j = -3; j <= 3; j++) {
      if (cx + j < 0 || cz + k < 0 || cx + j >= nx || cz + k >= nz || tops[(cz + k) * nx + cx + j] !== floor) continue;
      narrow++;
      return;
    }
  });
  return narrow >= of * 0.8 ? (wall - floor) * grain : null;
}

/**
 * What of the glass and the leaves is water: seen from above it has the ground under it and nothing over it. `top`: how
 * high it stands in each column, -Infinity where there is none.
 */
function* waterOf(bodies: readonly Body[], box: Box3): Steps<{ water: Body[]; top: number[]; grid: Grid } | null> {
  const solid = yield* columnsOf(all(bodies.filter((b) => !b.clear)), box);
  if (solid === null) return null;
  const top = solid.columns.map(() => -Infinity);
  const water: Body[] = [];
  const wide = (b: Body): number => sizeOf(b.box)[0] * sizeOf(b.box)[2];
  for (const b of bodies.filter((x) => x.clear).sort((x, y) => wide(y) - wide(x)).slice(0, LAKES)) {
    const met = yield* columnsOf(b.tris, box);
    if (met === null) return null;
    const seen = met.columns.flatMap((c, i) => (c.length > 0 && !(solid.columns[i][0]?.y > c[0].y) ? [i] : []));
    if (seen.length === 0 || seen.filter((i) => solid.columns[i].length > 0).length < seen.length * 0.8) continue;
    water.push(b);
    for (const i of seen) top[i] = Math.max(top[i], met.columns[i][0].y);
  }
  return { water, top, grid: solid.grid };
}

/** An entrance on dry ground, when the one the page would find is on the water; in the units of the file. */
function* dryOf(parts: readonly Part[], box: Box3, scale: number): Steps<Vec3 | undefined> {
  if (!parts.some((p) => lookedThrough(p.mesh.material))) return undefined;
  const place = placeLevel({ scale, turn: 0, box });
  const world = levelMatrix(place, scale);
  const stood = parts.map((p) => bodyOf({ mesh: p.mesh, matrix: world.clone().multiply(p.matrix) }));
  const [w, , d] = place.size;
  const found = yield* waterOf(stood, { min: [0, 0, 0], max: place.size });
  if (found === null || found.water.length === 0) return undefined;
  const { water, top, grid } = found;
  const levelOf = ([x, , z]: Vec3): number => top[Math.min(grid.nz - 1, Math.floor(z / grid.cell)) * grid.nx + Math.min(grid.nx - 1, Math.floor(x / grid.cell))];
  const entry = (yield* planSteps(all(stood), w, d)).entry;
  if (entry === null || entry[1] > levelOf(entry) + SHALLOW) return undefined;
  const dry = (yield* planSteps(all(stood.filter((b) => !water.includes(b))), w, d, { water: all(water) })).entry;
  // the crowns of a wood and the glass of a roof stand over the ground beside them, and a lake does not
  if (dry === null || dry[1] < levelOf(entry) - SHALLOW) return undefined;
  return new THREE.Vector3(...dry).applyMatrix4(world.invert()).toArray();
}

/**
 * @param parts the meshes of the model where they stand in the file, each called as its node
 * @param guess metres in a unit for the model stood up by so many turns without some of its nodes, and whether a door says it
 * @param named whether a node is called a sky; whether what is called a door lies on its back
 */
export function* judgeSteps(parts: readonly Part[], guess: (tip: number, without: readonly string[]) => { scale: number; byDoor: boolean }, named: { sky(node: string): boolean; doorsLie: boolean }): Steps<LevelSaid> {
  let sky = yield* skyOf(parts.map(bodyOf));
  // over a level that lies on its side the sky is found when both stand
  if (sky.length === 0) sky = yield* skyOf(parts.map((p) => bodyOf(turned(p, 1))));
  const level = parts.filter((p) => !sky.includes(p.mesh.name));
  if (level.length === 0) return {};
  const lying = level.map(bodyOf);
  const tip = yield* tipOf(lying, boxOf(lying), named.doorsLie);
  const times = tip?.sure ? tip.times : 0;
  const stood = level.map((p) => turned(p, times));
  const bodies = stood.map(bodyOf);
  const box = tippedBox(boxOf(lying), times);
  const { scale, byDoor } = guess(times, sky);
  // a model that may lie has walls for floors: nothing is told of its size
  const rooms = byDoor || (tip && !tip.sure) ? undefined : yield* scaleOf(bodies, box, scale);
  const entry = yield* dryOf(stood, box, scale);
  return { ...(sky.length > 0 ? { sky: { nodes: sky, sure: sky.every(named.sky) } } : {}), ...(tip ? { tip } : {}), ...(rooms ? { scale: rooms } : {}), ...(entry ? { entry } : {}) };
}
