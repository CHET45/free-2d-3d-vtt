// A 3D scene made of a GLB file: what `scenes/<id>/level.json` holds, what of it the pages get, and where a point of the
// file stands in the world. Places in it are in the file's own units and axes, so another size or turn moves them along.

import { isPlainObject } from './checkers.ts';
import { isId } from './ids.ts';
import { LIMITS } from './limits.ts';
import { FLOOR_GAP, MAP_PLACES, PLACE_NAME, PLACE_NOTE } from './map2d.ts';
import { readGuessed } from './level-guess.ts';
import type { LevelGuessed } from './level-guess.ts';
import type { Id, Vec3 } from './model.ts';

export const LEVEL_FILE = 'level.json';
/** Where the pages ask for the model: this path, the file's name and the mark of the file as it is now. */
export const LEVEL_MODEL_PATH = '/scene/file/';
/** The model beside level.json, named after its content: another one is another address. */
export const LEVEL_MODEL_RE = /^level-[0-9a-f]{8}\.glb$/;
/** The longer side of a level, metres. */
export const LEVEL_SIDE = { least: 0.5, most: 1_000 } as const;
const LEVEL_LIGHTS = ['day', 'dusk', 'night'] as const;
/** A node of the stored model is called by its place in the file (shared/level-file.ts). */
const NODE_RE = /^n\d{1,5}$/;

export interface Box3 { min: Vec3; max: Vec3 }

export interface LevelDoor {
  id: Id;
  /** The node that opens, with all it holds. */
  node: string;
  /** What the table calls it; absent: «Дверь». */
  name?: string;
  /** The hinge in the file's plan. */
  hinge: [x: number, z: number];
  /** Degrees it opens by; below zero the other way. */
  angle: number;
  /** The players may open it. */
  free: boolean;
}

/** A storey of the level, from its floor up to the floor of the next one. */
export interface LevelFloor {
  id: Id;
  /** The height of its floor in the file. */
  y: number;
  /** Absent: «Этаж 2», by its place. */
  name?: string;
  /** The players read the name too. Of a storey without it they get the number alone. */
  told?: true;
}

/** A named place of the level: in the scene menu, with a label over it; the GM brings the party there. */
export interface LevelPlace {
  id: Id;
  name: string;
  /** What a character sees there; absent: nothing more is told. Of one that is `gm`, the GM's note for himself. */
  note?: string;
  /** Its spot on the floor, in the file. */
  at: Vec3;
  /** The GM's own: his page alone gets it. */
  gm?: true;
}

/** What makes the scene, the same on every page. */
export interface LevelSetup {
  /** Metres in a unit of the file. */
  scale: number;
  /** Degrees about the vertical. */
  turn: number;
  /** Quarter turns that stood the model up from its side: a program with Z up exports it lying. The places below are those of the model stood up. */
  tip?: 1 | 2 | 3;
  /** All the file draws but what is `hidden`. */
  box: Box3;
  /** Nodes nobody draws: a sky the author built about the level. */
  hidden?: string[];
  /** The roof, taken off with the cutaway, begins at this height; null: there is none. Absent: the page finds it. */
  cut?: number | null;
  /** Where figurines enter. Absent: the page finds a place. */
  entry?: Vec3;
  light?: (typeof LEVEL_LIGHTS)[number];
  /** The storeys, the lowest first; the one looked at hides those over it. Absent: the level is one storey, all of it always in sight. */
  floors?: LevelFloor[];
  places?: LevelPlace[];
  doors: LevelDoor[];
}

/** A node of the file and its name there, which only the GM reads. */
export interface LevelNode { node: string; name: string }

export interface Level extends LevelSetup {
  v: 1;
  /** The model, beside this file. */
  file: string;
  nodes: LevelNode[];
  /** The name of the file the GM uploaded. */
  source?: string;
  /** Whose model it is, as the file says. */
  credits?: string;
  /** What the table guessed by the shapes of the file. */
  guessed?: LevelGuessed;
}

export interface LevelPage {
  id: string;
  /** Another one when what this page gets has changed. */
  rev: string;
  /** The address of the model. */
  url: string;
  meta: { title: string; subtitle?: string };
  level: LevelSetup;
}

/** The same with what only the GM sees. */
export interface LevelGmPage extends LevelPage {
  /** What the sight geometry of this scene is stamped with: the build of the page and the level's own data. */
  build: string | null;
  nodes: LevelNode[];
  source?: string;
  credits?: string;
  guessed?: LevelGuessed;
}

/** What of the storeys a player's page gets: all of the model goes there, but not a name the GM keeps to himself. */
const playersFloors = (floors: readonly LevelFloor[]): LevelFloor[] => floors.map((f) => ({ id: f.id, y: f.y, ...(f.told && f.name ? { name: f.name } : {}) }));

/** The places as they are written, for the GM; for the players without his own. */
const written = ({ id, name, note, at, gm }: LevelPlace): LevelPlace => ({ id, name, ...(note ? { note } : {}), at, ...(gm ? { gm } : {}) });
const playersPlaces = (places: readonly LevelPlace[] = []): LevelPlace[] => places.filter((p) => !p.gm).map(written);

/** What of a level a player's page gets: each field by its name, so a new one stays the GM's until it is put here. */
export function playersLevel(l: Level): LevelSetup {
  return {
    scale: l.scale, turn: l.turn, ...(l.tip ? { tip: l.tip } : {}), box: { min: l.box.min, max: l.box.max },
    ...(l.hidden ? { hidden: l.hidden } : {}),
    ...(l.cut === undefined ? {} : { cut: l.cut }),
    ...(l.entry ? { entry: l.entry } : {}),
    ...(l.light ? { light: l.light } : {}),
    ...(l.floors ? { floors: playersFloors(l.floors) } : {}),
    ...(playersPlaces(l.places).length > 0 ? { places: playersPlaces(l.places) } : {}),
    doors: l.doors.map((d) => ({ id: d.id, node: d.node, ...(d.name ? { name: d.name } : {}), hinge: d.hinge, angle: d.angle, free: d.free })),
  };
}

export interface Placed {
  /** The turn in radians and the shift that go with `scale` into `Kit.model`. */
  turn: number;
  shift: Vec3;
  /** Metres across, up and deep. */
  size: Vec3;
  /** The world point of a point of the file. */
  at(p: Readonly<Vec3>): Vec3;
}

/** Where the level stands: its floor at zero height, its corner at the world's zero. */
export function placeLevel({ scale, turn: degrees, box: { min, max } }: Pick<LevelSetup, 'scale' | 'turn' | 'box'>): Placed {
  const turn = (degrees * Math.PI) / 180;
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const turned = ([x, y, z]: Readonly<Vec3>): Vec3 => [(x * c + z * s) * scale, y * scale, (z * c - x * s) * scale];
  const corners = [min[0], max[0]].flatMap((x) => [min[2], max[2]].map((z) => turned([x, min[1], z])));
  const least = (k: number): number => Math.min(...corners.map((p) => p[k]));
  const most = (k: number): number => Math.max(...corners.map((p) => p[k]));
  const shift: Vec3 = [-least(0), -least(1), -least(2)];
  return {
    turn, shift,
    size: [most(0) - least(0), (max[1] - min[1]) * scale, most(2) - least(2)],
    at(p) {
      const w = turned(p);
      return [w[0] + shift[0], w[1] + shift[1], w[2] + shift[2]];
    },
  };
}

/** A point of the model after `times` more quarter turns about the axis across: what looked along +Z looks up. */
export function tipped([x, y, z]: Readonly<Vec3>, times: number): Vec3 {
  let p: Vec3 = [x, y, z];
  // `0 -` and not a minus: no zero of the plan is below zero
  for (let n = ((times % 4) + 4) % 4; n > 0; n--) p = [p[0], p[2], 0 - p[1]];
  return p;
}
export function tippedBox({ min, max }: Box3, times: number): Box3 {
  const [a, b] = [tipped(min, times), tipped(max, times)];
  return { min: a.map((x, k) => Math.min(x, b[k])) as Vec3, max: a.map((x, k) => Math.max(x, b[k])) as Vec3 };
}

/** Whether a point of the file lies in the level, or as near to it as an entrance before its door may. */
export function insideOf({ min, max }: Box3, p: Readonly<Vec3>): boolean {
  const near = 0.1 * Math.max(...max.map((x, k) => x - min[k]));
  return p.every((x, k) => x >= min[k] - near && x <= max[k] + near);
}

/** Why the storeys of a level do not stand so, or null. */
export function floorsRefusal({ scale, box }: Pick<LevelSetup, 'scale' | 'box'>, heights: readonly number[]): string | null {
  if (heights.some((y) => !insideOf(box, [box.min[0], y, box.min[2]]))) return 'высота этажа — число между низом и верхом уровня';
  return heights.some((y, i) => i > 0 && (y - heights[i - 1]) * scale < FLOOR_GAP - 1e-6) ? `этажи идут снизу вверх, между полами хотя бы ${FLOOR_GAP} м` : null;
}

/** Whether a part standing in this box is of a door's size and as thin, at so many metres in a unit. */
export function doorSized({ min, max }: Box3, scale: number): boolean {
  const [w, h, d] = max.map((x, k) => (x - min[k]) * scale);
  const [long, thin] = [Math.max(w, d), Math.min(w, d)];
  return h >= 0.8 && h <= 8 && long >= 0.4 && long <= 6 && thin <= long * 0.7;
}

/** The two ends of a door in the plan: at either may be its hinge. */
export function doorEnds({ min, max }: Box3): [first: LevelDoor['hinge'], second: LevelDoor['hinge']] {
  const [x, z] = [(min[0] + max[0]) / 2, (min[2] + max[2]) / 2];
  return max[0] - min[0] >= max[2] - min[2] ? [[min[0], z], [max[0], z]] : [[x, min[2]], [x, max[2]]];
}

/** Metres in a unit of a file, at least and at most. */
const SCALES = [1e-6, 1e6] as const;

/** Why a level of this size is not played, or null. */
export function sizeRefusal(l: Pick<LevelSetup, 'scale' | 'turn' | 'box'>): string | null {
  if (l.scale < SCALES[0] || l.scale > SCALES[1]) return 'размер модели ни на что не похож: проверьте масштаб при экспорте';
  const { size } = placeLevel(l);
  const side = Math.max(...size);
  if (side > LEVEL_SIDE.most) return `уровень ${Math.round(side)} м в длину, больше ${LEVEL_SIDE.most} м стол не показывает`;
  return Math.max(size[0], size[2]) < LEVEL_SIDE.least ? 'уровень меньше полуметра: проверьте масштаб' : null;
}

export type LevelRead = { ok: true; value: Level } | { ok: false; msg: string };

const FAR = 1e9;
const num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi;
const vec = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((x) => num(x, -FAR, FAR));
const line = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

/** level.json, which a person may have edited; the first thing wrong in words. */
export function readLevel(raw: unknown): LevelRead {
  const no = (msg: string): LevelRead => ({ ok: false, msg: `${LEVEL_FILE}: ${msg}` });
  if (!isPlainObject(raw) || raw.v !== 1) return no('это не описание уровня');
  const { file, scale, turn, tip, box, cut, entry, light, floors, places, doors, nodes, source, credits, hidden, guessed } = raw;
  if (typeof file !== 'string' || !LEVEL_MODEL_RE.test(file)) return no('в поле file нет имени модели');
  if (!num(scale, ...SCALES)) return no('масштаб scale должен быть больше нуля');
  if (!num(turn, -360, 360)) return no('поворот turn — градусы от -360 до 360');
  const tips = [undefined, 1, 2, 3] as const;
  if (!tips.some((x) => x === tip)) return no('tip — сколько четвертей оборота ставят модель стоймя: 1, 2 или 3');
  if (!isPlainObject(box) || !vec(box.min) || !vec(box.max) || box.min.some((x, k) => x > (box.max as Vec3)[k])) return no('размеры box не читаются');
  const size = { scale, turn, ...(tip === undefined ? {} : { tip: tip as Level['tip'] }), box: { min: box.min, max: box.max } };
  if (cut !== undefined && cut !== null && !(num(cut, -FAR, FAR) && insideOf(size.box, [size.box.min[0], cut, size.box.min[2]]))) return no('высота cut — число между полом и верхом уровня');
  if (entry !== undefined && !(vec(entry) && insideOf(size.box, entry))) return no('вход entry — три числа, место внутри уровня');
  if (light !== undefined && !LEVEL_LIGHTS.some((x) => x === light)) return no(`свет light — ${LEVEL_LIGHTS.join(', ')}`);
  const wrong = sizeRefusal(size);
  if (wrong) return no(wrong);
  const storeys: LevelFloor[] = [];
  if (floors !== undefined) {
    const { least, most } = LIMITS.sceneModel.floors;
    if (!Array.isArray(floors) || floors.length < least || floors.length > most) return no(`floors — список этажей снизу вверх, от ${least} до ${most}`);
    for (const [i, f] of floors.entries()) {
      const sound = isPlainObject(f) && isId(f.id) && num(f.y, -FAR, FAR) && (f.name === undefined || line(f.name, LIMITS.title)) && (f.told === undefined || typeof f.told === 'boolean');
      if (!sound) return no(`этаж ${i + 1} записан неверно`);
      if (storeys.some((x) => x.id === f.id)) return no(`этаж ${i + 1} записан дважды`);
      storeys.push({ id: f.id as Id, y: f.y as number, ...(f.name === undefined ? {} : { name: f.name as string }), ...(f.told === true ? { told: true } : {}) });
    }
    const stand = floorsRefusal(size, storeys.map((f) => f.y));
    if (stand) return no(stand);
  }
  const spots: LevelPlace[] = [];
  if (places !== undefined) {
    if (!Array.isArray(places) || places.length > MAP_PLACES) return no(`places — список не длиннее ${MAP_PLACES} мест`);
    for (const [i, p] of places.entries()) {
      const sound = isPlainObject(p) && isId(p.id) && typeof p.name === 'string' && p.name.trim() !== '' && p.name.length <= PLACE_NAME
        && (p.note === undefined || (typeof p.note === 'string' && p.note.length <= PLACE_NOTE)) && (p.gm === undefined || typeof p.gm === 'boolean');
      if (!sound) return no(`место ${i + 1} записано неверно`);
      if (!vec(p.at) || !insideOf(size.box, p.at)) return no(`место ${i + 1}: at — три числа, точка внутри уровня`);
      if (spots.some((x) => x.id === p.id)) return no(`место ${i + 1} записано дважды`);
      spots.push(written({ id: p.id as Id, name: (p.name as string).trim(), note: p.note as string | undefined, at: p.at, ...(p.gm === true ? { gm: true } : {}) }));
    }
  }
  if (!Array.isArray(doors) || doors.length > LIMITS.sceneModel.doors) return no(`doors — список не длиннее ${LIMITS.sceneModel.doors}`);
  const names = (Array.isArray(nodes) ? nodes : []).filter((n): n is LevelNode => isPlainObject(n) && typeof n.node === 'string' && typeof n.name === 'string');
  const known = new Set(names.map((n) => n.node));
  const aside = hidden ?? [];
  if (!Array.isArray(aside) || !aside.every((x) => typeof x === 'string' && known.has(x))) return no('hidden — список частей модели, которые не показывать');
  const guess = readGuessed(guessed);
  const read: LevelDoor[] = [];
  for (const [i, d] of doors.entries()) {
    const sound = isPlainObject(d) && isId(d.id) && typeof d.node === 'string' && NODE_RE.test(d.node) && (d.name === undefined || line(d.name, LIMITS.title))
      && Array.isArray(d.hinge) && d.hinge.length === 2 && d.hinge.every((x) => num(x, -FAR, FAR)) && num(d.angle, -180, 180) && typeof d.free === 'boolean';
    if (!sound) return no(`дверь ${i + 1} записана неверно`);
    const node = d.node as string;
    // the page would not open for a part the model does not have
    if (!known.has(node)) return no(`дверь ${i + 1}: в модели нет части ${node}`);
    if (read.some((x) => x.id === d.id || x.node === node)) return no(`дверь ${i + 1} записана дважды`);
    read.push({ id: d.id as Id, node, ...(d.name === undefined ? {} : { name: d.name as string }), hinge: d.hinge as [number, number], angle: d.angle as number, free: d.free as boolean });
  }
  return {
    ok: true,
    value: {
      v: 1, file, ...size, doors: read, nodes: names.map(({ node, name }) => ({ node, name })),
      ...(cut === undefined ? {} : { cut }), ...(entry ? { entry } : {}), ...(light ? { light: light as Level['light'] } : {}),
      ...(storeys.length > 0 ? { floors: storeys } : {}),
      ...(spots.length > 0 ? { places: spots } : {}),
      ...(line(source, 200) ? { source } : {}), ...(line(credits, 500) ? { credits } : {}),
      ...(aside.length > 0 ? { hidden: aside as string[] } : {}), ...(guess ? { guessed: guess } : {}),
    },
  };
}
