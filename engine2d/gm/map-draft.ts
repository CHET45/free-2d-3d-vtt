// The map the GM sets up before it is saved, pure: the size in cells and metres, the grid, the places, the walls
// (walls-draft.ts). Everything is in the draft's own metres; a change of the map's width carries all of it along, so they stay
// where they are on the picture. Of a map with floors one is in the hand: its places, walls, entry and picture are the draft's
// own fields, whatever works on them; the rest wait in `floors` (`toFloor` changes hands).

import type { AssetId } from '../../shared/model.ts';
import { FLOOR_GAP, FLOOR_TOP, heightRefusal, MAP_FLOORS, MAP_LAMPS, MAP_PLACES, mapHeight, SIGHT, WALL_HEIGHTS, WALL_HIGH, type Map2d, type MapGrid, type MapLamp, type MapPlace, type MapVersion, type MapWall, type ScenePage } from '../../shared/map2d.ts';
import { LIMITS } from '../../shared/limits.ts';
import type { Darkness } from '../../shared/model.ts';
import { t } from '../../shared/i18n.ts';
import { starter } from '../../shared/starter.ts';

/** A floor of the draft: all it has of its own. */
export interface DraftFloor {
  /** Null: the map itself, the lowest one. */
  floor: string | null;
  floorName: string;
  /** Metres over the map itself. */
  y: number;
  places: MapPlace[];
  walls: readonly MapWall[];
  /** What burns there for good; absent from a draft kept by an older table. */
  lamps?: readonly MapLamp[];
  /** Where the players' new figurines come onto the map; on a floor over it, where those sent to it stand. */
  entry: [number, number] | null;
  /** The picture's size, pixels. */
  picture: { w: number; h: number };
  /** Another picture, uploaded and not saved yet. */
  asset: AssetId | null;
  /** The smaller copy of `asset` for the players, when it is a large one. */
  small?: AssetId | null;
  /** A picture out of the scene's folder by its file's name: of a floor its own, of the map itself one it had before. */
  image: string | null;
}

export interface MapDraft extends DraftFloor {
  title: string;
  subtitle: string;
  /** Metres. */
  width: number;
  /** `offset`: a line of the grid, not yet brought into the first cell, so that a width changed and back changes nothing. */
  grid: MapGrid;
  /** The walls let the players' figurines through. */
  pass: boolean;
  /** How far a character sees in the dark, metres; null: the place is lit. */
  sight: number | null;
  /** It is dark at night alone. */
  night?: boolean;
  /** The walls in the 3D view, metres. */
  wallHeight: number;
  /** Every floor from the map itself up. The row of the one in hand is out of date: read them with `floorsOf`. */
  floors: readonly DraftFloor[];
}

export const PLACE_NAME = 80;
export const PLACE_NOTE = 600;
export const STEP: readonly [number, number] = [0.1, 100];

const round = (n: number): number => Math.round(n * 1000) / 1000 + 0;
const mod = (a: number, n: number): number => ((a % n) + n) % n;
const offsetIn = (x: number, step: number): number => {
  const o = round(mod(x, step));
  // rounding may land on the next line, which is the first one again
  return o >= step ? 0 : o;
};

type Size = { w: number; h: number };

/** What of the draft is out of map.json; the map itself is in the hand. */
function mapOf(map: Map2d, picture: Size, image: string | null, pictures: readonly Size[]): Omit<MapDraft, 'title' | 'subtitle'> {
  const own = (f: Pick<Map2d, 'places' | 'walls' | 'lamps' | 'entry'>): Pick<DraftFloor, 'places' | 'walls' | 'lamps' | 'entry'> =>
    ({ places: f.places.map((p) => ({ ...p, at: [...p.at], ...(p.to ? { to: { ...p.to, at: [...p.to.at] } } : {}) })), walls: f.walls ?? [], lamps: f.lamps ?? [], entry: f.entry ? [...f.entry] : null });
  const lowest: DraftFloor = { floor: null, floorName: map.ground ?? '', y: 0, ...own(map), picture: { ...picture }, asset: null, image };
  const over = (map.floors ?? []).map((f, i): DraftFloor =>
    ({ floor: f.id, floorName: f.name, y: f.y, ...own(f), picture: { ...(pictures[i] ?? picture) }, asset: null, image: f.image }));
  return {
    ...lowest, width: map.width, grid: { ...map.grid, offset: [...map.grid.offset] }, pass: map.pass === true, sight: map.sight ?? null, night: map.dark === 'night',
    wallHeight: map.wallHeight ?? WALL_HIGH, floors: [lowest, ...over],
  };
}

export function draftOf(scene: ScenePage): MapDraft {
  const { map, meta } = scene;
  return { title: meta.title, subtitle: meta.subtitle ?? '', ...mapOf(map, scene.picture, null, (scene.floors ?? []).map((f) => f.picture)) };
}

/** The draft over an earlier state of the map; the name and the line under it stay. */
export function setVersion(d: MapDraft, v: MapVersion, current: string): MapDraft {
  return { title: d.title, subtitle: d.subtitle, ...mapOf(v.map, v.picture, v.map.image === current ? null : v.map.image, v.floors ?? []) };
}

const inHand = ({ floor, floorName, y, places, walls, lamps, entry, picture, asset, small, image }: MapDraft): DraftFloor =>
  ({ floor, floorName, y, places, walls, lamps, entry, picture, asset, small, image });
/** Every floor as it is now, from the map itself up. */
export const floorsOf = (d: MapDraft): DraftFloor[] => d.floors.map((f) => (f.floor === d.floor ? inHand(d) : f));
/** Another floor in the hand; the draft unchanged when it has none of that id. */
export function toFloor(d: MapDraft, id: string | null): MapDraft {
  const next = id === d.floor ? undefined : d.floors.find((f) => f.floor === id);
  return next === undefined ? d : { ...d, ...next, floors: floorsOf(d) };
}
/** The picture whose proportions give the height of the map: the lowest floor's. */
export const basePicture = (d: MapDraft): Size => (d.floor === null ? d : d.floors[0]).picture;

export const draftHeight = (d: MapDraft): number => {
  const { w, h } = basePicture(d);
  return mapHeight(d.width, w, h);
};
/** Cells across the map; not always whole. */
export const cellsAcross = (d: MapDraft): number => round(d.width / d.grid.step);

/** The same picture `width` metres wide with cells of `step`: the places and the first line keep their spots on it. */
function sized(d: MapDraft, width: number, step = d.grid.step): MapDraft {
  const k = width / d.width;
  const [x, z] = d.grid.offset;
  const next = {
    ...d, width: round(width), grid: { ...d.grid, step: round(step), offset: [round(x * k), round(z * k)] as [number, number] },
  };
  return carried(next, d, k, k);
}

/** What stands on the picture, at the same spots of it once a metre of the old map is `kx` × `kz` of the new. */
function carried(next: MapDraft, d: MapDraft, kx: number, kz: number): MapDraft {
  const at = (p: readonly [number, number]): [number, number] => within(next, p[0] * kx, p[1] * kz);
  const own = <T extends DraftFloor>(to: T, f: DraftFloor): T =>
    ({ ...to, places: f.places.map((p) => ({ ...p, at: at(p.at), ...(p.to ? { to: { ...p.to, at: at(p.to.at) } } : {}) })), walls: f.walls.map((w) => ({ ...w, a: at(w.a), b: at(w.b) })), lamps: f.lamps?.map((l) => ({ ...l, at: at(l.at) })), entry: f.entry && at(f.entry) });
  return { ...own(next, d), floors: d.floors.map((f) => own(f, f)) };
}

/** A spot of the map to a millimetre, never past its edge. */
function within(d: MapDraft, x: number, z: number): [number, number] {
  return [Math.min(d.width, Math.max(0, round(x))), Math.min(draftHeight(d), Math.max(0, round(z)))];
}

const usable = (n: number): boolean => Number.isFinite(n) && n > 0;

export const setWidth = (d: MapDraft, width: number): MapDraft => (usable(width) ? sized(d, width) : d);
/** A cell of another size: the picture holds as many of them as before, so the map grows with them. */
export const setStep = (d: MapDraft, step: number): MapDraft => (usable(step) ? sized(d, (d.width / d.grid.step) * step, step) : d);
export const setCells = (d: MapDraft, cells: number): MapDraft => (usable(cells) ? sized(d, cells * d.grid.step) : d);

/**
 * The size and the grid out of a square drawn on the picture: `a` and `b` its opposite corners, `side` cells along its
 * side. Null when the two points are too close to tell.
 */
export function fitCells(d: MapDraft, a: readonly [number, number], b: readonly [number, number], side = 1): MapDraft | null {
  const cell = (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])) / 2 / side;
  if (!(cell > d.width / 1000) || !(side >= 1)) return null;
  const k = d.grid.step / cell;
  const next = sized(d, d.width * k);
  const { step } = d.grid;
  return { ...next, grid: { ...next.grid, offset: [offsetIn(Math.min(a[0], b[0]) * k, step), offsetIn(Math.min(a[1], b[1]) * k, step)] } };
}

/** The first lines of the grid inside the first cell, as the file has them. */
export const firstLine = (d: MapDraft): [number, number] => [offsetIn(d.grid.offset[0], d.grid.step), offsetIn(d.grid.offset[1], d.grid.step)];

export function setOffset(d: MapDraft, x: number, z: number): MapDraft {
  const { step } = d.grid;
  return Number.isFinite(x) && Number.isFinite(z) ? { ...d, grid: { ...d.grid, offset: [offsetIn(x, step), offsetIn(z, step)] } } : d;
}

/** Another picture of the same width for the floor in hand: a place and a wall keep their share of the way down it. */
export function setPicture(d: MapDraft, asset: AssetId, picture: { w: number; h: number }, small: AssetId | null = null): MapDraft {
  const was = draftHeight(d);
  const next = { ...d, asset, small, image: null, picture };
  return carried(next, d, 1, draftHeight(next) / was);
}

/** Whether pictures differ in proportions enough to move what stands on the map. */
export const otherShape = (a: { w: number; h: number }, b: { w: number; h: number }): boolean => Math.abs(a.h / a.w - b.h / b.w) > 0.005;

/** The height of a storey: how far over the last one a new floor comes, metres. */
const STOREY = 3;
const random = (of: string, taken: (id: string) => boolean): string => {
  let id: string;
  do id = `${of}-${Math.random().toString(36).slice(2, 8)}`; while (taken(id));
  return id;
};

/** A new floor over the last one, in the hand; the draft unchanged when there is no room for it. */
export function addFloor(d: MapDraft, asset: AssetId, picture: Size, small: AssetId | null = null): MapDraft {
  const floors = floorsOf(d);
  const y = round(Math.min(FLOOR_TOP, floors[floors.length - 1].y + STOREY));
  if (floors.length > MAP_FLOORS || y < floors[floors.length - 1].y + FLOOR_GAP) return d;
  const id = random('floor', (x) => floors.some((f) => f.floor === x));
  const next: DraftFloor = { floor: id, floorName: t`Этаж ${floors.length + 1}`, y, places: [], walls: [], lamps: [], entry: null, picture, asset, small, image: null };
  return toFloor({ ...d, floors: [...floors, next] }, id);
}
/** The floor in hand is taken away, the one under it comes into the hand. */
export function dropFloor(d: MapDraft): MapDraft {
  const at = d.floors.findIndex((f) => f.floor === d.floor);
  if (at < 1) return d;
  const down = toFloor(d, d.floors[at - 1].floor);
  // no stairs lead there any more
  return eachPlace({ ...down, floors: down.floors.filter((f) => f.floor !== d.floor) }, (p) => (p.to?.floor === d.floor ? flat(p) : p));
}
/** The height of the floor in hand over the lowest one: brought between those under and over it. */
export function setFloorY(d: MapDraft, y: number): MapDraft {
  const at = d.floors.findIndex((f) => f.floor === d.floor);
  if (at < 1 || !Number.isFinite(y)) return d;
  const top = d.floors[at + 1] === undefined ? FLOOR_TOP : d.floors[at + 1].y - FLOOR_GAP;
  return { ...d, y: Math.max(d.floors[at - 1].y + FLOOR_GAP, Math.min(top, round(y))) };
}
/** The walls of the floor under the one in hand, for this one too: whole, without its doors and the low ones. */
export function wallsBelow(d: MapDraft): MapWall[] {
  const at = d.floors.findIndex((f) => f.floor === d.floor);
  return at < 1 ? [] : d.floors[at - 1].walls.filter((w) => !w.low).map((w) => ({ a: [...w.a], b: [...w.b] }));
}

/** Every place of the map with what `fn` makes of it; null takes it away. */
function eachPlace(d: MapDraft, fn: (p: MapPlace, floor: string | null) => MapPlace | null): MapDraft {
  const own = <T extends DraftFloor>(f: T): T => ({ ...f, places: f.places.flatMap((p) => fn(p, f.floor) ?? []) });
  return { ...own(d), floors: floorsOf(d).map(own) };
}
const flat = ({ to: _, ...p }: MapPlace): MapPlace => p;
/**
 * The other end of the stairs a place of the floor in hand is: the place there that leads back to it. The two are one
 * thing to the GM: he sets them in one go, and where one is moved the other comes out.
 */
export function stairsEnd(d: MapDraft, p: MapPlace): MapPlace | null {
  const { to } = p;
  if (!to) return null;
  return floorsOf(d).find((f) => f.floor === to.floor)?.places.find((x) => x.to?.floor === d.floor && same(x.at, to.at) && same(x.to.at, p.at)) ?? null;
}
const same = (a: readonly [number, number], b: readonly [number, number]): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;
/** Made with the stairs and left as it was: it goes with them. */
const untouched = (end: MapPlace, p: MapPlace): boolean => (end.name === p.name || end.name === t('Лестница')) && end.note === '';

/** A place of the floor in hand becomes stairs to another floor and gets its other end over (or under) it; null: a place as any other. */
export function setStairs(d: MapDraft, id: string, floor: string | null | undefined): MapDraft {
  const p = d.places.find((x) => x.id === id);
  if (p === undefined || p.to?.floor === floor) return d;
  const end = stairsEnd(d, p);
  const bare = eachPlace(d, (x) => (x.id === id ? flat(x) : x.id !== end?.id ? x : untouched(x, p) ? null : flat(x)));
  const there = floor === undefined ? undefined : floorsOf(bare).find((f) => f.floor === floor);
  if (floor === undefined || there === undefined) return bare;
  const name = p.name.trim() ? p.name : t('Лестница');
  const made: MapPlace = { id: placeId(d), name, note: '', at: [...p.at], ...(p.gm ? { gm: true } : {}), to: { floor: d.floor, at: [...p.at] } };
  const full = there.places.length >= MAP_PLACES;
  const next = eachPlace(bare, (x) => (x.id === id ? { ...x, name, to: { floor, at: [...p.at] } } : x));
  return full ? next : { ...next, floors: next.floors.map((f) => (f.floor === floor ? { ...f, places: [...f.places, made] } : f)) };
}

/** A random id: numbers in a row would show the players that some place is missing from their list. */
const placeId = (d: MapDraft): string => random('place', (x) => floorsOf(d).some((f) => f.places.some((p) => p.id === x)));

/** A new place at a spot, unnamed yet; the draft unchanged at the cap. */
export function addPlace(d: MapDraft, x: number, z: number): MapDraft {
  if (d.places.length >= MAP_PLACES) return d;
  return { ...d, places: [...d.places, { id: placeId(d), name: '', note: '', at: within(d, x, z) }] };
}
/** The other end of stairs has a name of its own; whether they are the GM's alone the two share. */
export function editPlace(d: MapDraft, id: string, set: Partial<Pick<MapPlace, 'name' | 'note' | 'gm'>>): MapDraft {
  const next = { ...d, places: d.places.map((p) => (p.id === id ? { ...p, ...set } : p)) };
  const was = d.places.find((p) => p.id === id);
  const end = was && 'gm' in set ? stairsEnd(d, was) : null;
  return end ? eachPlace(next, (p) => (p.id === end.id ? { ...p, gm: set.gm } : p)) : next;
}
export function movePlace(d: MapDraft, id: string, x: number, z: number): MapDraft {
  const at = within(d, x, z);
  const next = { ...d, places: d.places.map((p) => (p.id === id ? { ...p, at } : p)) };
  const was = d.places.find((p) => p.id === id);
  const end = was && stairsEnd(d, was);
  return end ? eachPlace(next, (p) => (p.id === end.id && p.to ? { ...p, to: { ...p.to, at } } : p)) : next;
}
export function dropPlace(d: MapDraft, id: string): MapDraft {
  const bare = setStairs(d, id, undefined);
  return { ...bare, places: bare.places.filter((p) => p.id !== id) };
}

/** How far one sees in the dark, metres: brought into what a map takes. */
export const setSight = (d: MapDraft, metres: number | null): MapDraft =>
  ({ ...d, sight: metres === null ? null : Math.min(SIGHT[1], Math.max(SIGHT[0], round(metres))) });

/** When it is dark here. A place made dark takes `metres` as how far one sees; the lamps stay for the next time it is. */
export const setDark = (d: MapDraft, when: Darkness['when'], metres: number): MapDraft =>
  ({ ...setSight(d, when === 'never' ? null : d.sight ?? metres), night: when === 'night' });
export const darkWhen = (d: MapDraft): Darkness['when'] => (d.sight === null ? 'never' : d.night ? 'night' : 'always');

/** A lamp at a spot of the floor in hand, lighting `r` metres; the draft unchanged at the cap. */
export function addLamp(d: MapDraft, x: number, z: number, r: number): MapDraft {
  const lamps = d.lamps ?? [];
  return lamps.length >= MAP_LAMPS ? d : setLamp({ ...d, lamps: [...lamps, { at: [0, 0], r }] }, lamps.length, { at: [x, z], r });
}
/** The lamp at `index` moved or lighting another distance: brought into what a map takes. */
export function setLamp(d: MapDraft, index: number, { at, r }: Partial<MapLamp>): MapDraft {
  const [lo, hi] = LIMITS.lightRadius;
  return { ...d, lamps: d.lamps?.map((l, i) => (i !== index ? l : { at: at ? within(d, at[0], at[1]) : l.at, r: r === undefined ? l.r : Math.min(hi, Math.max(lo, round(r))) })) };
}
export const dropLamp = (d: MapDraft, index: number): MapDraft => ({ ...d, lamps: d.lamps?.filter((_, i) => i !== index) });

/** The height of the walls in the 3D view, metres: brought into what a map takes. */
export const setWallHeight = (d: MapDraft, metres: number): MapDraft =>
  ({ ...d, wallHeight: Math.min(WALL_HEIGHTS[1], Math.max(WALL_HEIGHTS[0], round(metres))) });

export const setWalls = (d: MapDraft, walls: readonly MapWall[]): MapDraft => ({ ...d, walls });

/** What keeps the draft from being saved, in the GM's words; null when nothing does. */
export function draftProblem(d: MapDraft): string | null {
  if (!d.title.trim()) return t('Дайте сцене название.');
  const [lo, hi] = STEP;
  if (!(d.grid.step >= lo && d.grid.step <= hi)) return t('Клетка — от 0,1 до 100 м.');
  if (!(d.width > 0 && d.width <= LIMITS.world)) return t`Ширина карты — больше 0 и не больше ${LIMITS.world} м.`;
  if (heightRefusal(d.width, draftHeight(d))) return t`Карта выходит выше ${LIMITS.world} м: уменьшите ширину.`;
  const floors = floorsOf(d);
  if (floors.length > 1 && floors.some((f) => !f.floorName.trim())) return t('У этажа нет названия.');
  for (const f of floors) {
    if (f.places.every((p) => p.name.trim())) continue;
    return floors.length > 1 ? t`У места на этаже «${f.floorName}» нет названия. Впишите его или уберите место.` : t('У места нет названия. Впишите его или уберите место.');
  }
  return null;
}

/**
 * What «Сохранить» sends besides the scene's id and the state it began from. The words of an example scene that an English
 * page shows in English go back as the file has them.
 */
export function draftBody(d: MapDraft): Record<string, unknown> {
  const own = (f: DraftFloor): Record<string, unknown> => ({
    places: f.places.map((p) => ({ ...p, name: starter.originalOf(p.id, p.name.trim()), note: starter.originalOf(p.id, p.note.trim()) })),
    ...(f.walls.length > 0 ? { walls: f.walls } : {}), ...(f.lamps?.length ? { lamps: f.lamps } : {}), ...(f.entry ? { entry: f.entry } : {}), ...(f.asset ? { asset: f.asset, ...(f.small ? { small: f.small } : {}) } : f.image ? { image: f.image } : {}),
  });
  const [lowest, ...over] = floorsOf(d);
  return {
    title: starter.originalTitle(d.title.trim()), subtitle: d.subtitle.trim(), width: d.width, grid: { ...d.grid, offset: firstLine(d) },
    ...own(lowest), ...(d.pass ? { pass: true } : {}), ...(d.sight === null ? {} : { sight: d.sight, ...(d.night ? { dark: 'night' } : {}) }), ...(d.wallHeight === WALL_HIGH ? {} : { wallHeight: d.wallHeight }),
    ...(over.length > 0 ? { ground: starter.originalTitle(lowest.floorName.trim()), floors: over.map((f) => ({ id: f.floor, name: starter.originalOf(f.floor, f.floorName.trim()), y: f.y, ...own(f) })) } : {}),
  };
}

export const sameDraft = (a: MapDraft, b: MapDraft): boolean => JSON.stringify(draftBody(a)) === JSON.stringify(draftBody(b));

/** Whether what already stands on the map would lie elsewhere on the picture. */
export const movesPicture = (d: MapDraft, saved: MapDraft): boolean => d.width !== saved.width || otherShape(basePicture(d), basePicture(saved));
