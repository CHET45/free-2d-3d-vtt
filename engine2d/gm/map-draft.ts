// The map the GM sets up before it is saved, pure: the size in cells and metres, the grid, the places, the walls
// (walls-draft.ts). Everything is in the draft's own metres; a change of the map's width carries all of it along, so they stay
// where they are on the picture.

import type { AssetId } from '../../shared/model.ts';
import { heightRefusal, MAP_PLACES, mapHeight, SIGHT, WALL_HEIGHTS, WALL_HIGH, type MapGrid, type MapPlace, type MapVersion, type MapWall, type ScenePage } from '../../shared/map2d.ts';
import { LIMITS } from '../../shared/limits.ts';
import { t } from '../../shared/i18n.ts';

export interface MapDraft {
  title: string;
  subtitle: string;
  /** Metres. */
  width: number;
  /** `offset`: a line of the grid, not yet brought into the first cell, so that a width changed and back changes nothing. */
  grid: MapGrid;
  places: MapPlace[];
  walls: readonly MapWall[];
  /** The walls let the players' figurines through. */
  pass: boolean;
  /** Where the players' new figurines come onto the map. */
  entry: [number, number] | null;
  /** How far a character sees in the dark, metres; null: the place is lit. */
  sight: number | null;
  /** The walls in the 3D view, metres. */
  wallHeight: number;
  /** The picture's size, pixels. */
  picture: { w: number; h: number };
  /** Another picture, uploaded and not saved yet. */
  asset: AssetId | null;
  /** A picture the map had before, by its file's name. */
  image: string | null;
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

export function draftOf(scene: ScenePage): MapDraft {
  const { map, meta } = scene;
  return {
    title: meta.title, subtitle: meta.subtitle ?? '', width: map.width, grid: { ...map.grid, offset: [...map.grid.offset] },
    places: map.places.map((p) => ({ ...p, at: [...p.at] })), walls: map.walls ?? [], pass: map.pass === true, entry: map.entry ? [...map.entry] : null, sight: map.sight ?? null, wallHeight: map.wallHeight ?? WALL_HIGH, picture: { ...scene.picture }, asset: null, image: null,
  };
}

/** The draft over an earlier state of the map; the name and the line under it stay. */
export function setVersion(d: MapDraft, v: MapVersion, current: string): MapDraft {
  const { map } = v;
  return {
    ...d, width: map.width, grid: { ...map.grid, offset: [...map.grid.offset] }, places: map.places.map((p) => ({ ...p, at: [...p.at] })),
    walls: map.walls ?? [], pass: map.pass === true, entry: map.entry ? [...map.entry] : null, sight: map.sight ?? null, wallHeight: map.wallHeight ?? WALL_HIGH, picture: { ...v.picture }, asset: null, image: map.image === current ? null : map.image,
  };
}

export const draftHeight = (d: MapDraft): number => mapHeight(d.width, d.picture.w, d.picture.h);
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
  return { ...next, places: d.places.map((p) => ({ ...p, at: at(p.at) })), walls: d.walls.map((w) => ({ ...w, a: at(w.a), b: at(w.b) })), entry: d.entry && at(d.entry) };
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

/** Another picture of the same width: a place and a wall keep their share of the way down it. */
export function setPicture(d: MapDraft, asset: AssetId, picture: { w: number; h: number }): MapDraft {
  const was = draftHeight(d);
  const next = { ...d, asset, image: null, picture };
  return carried(next, d, 1, draftHeight(next) / was);
}

/** Whether pictures differ in proportions enough to move what stands on the map. */
export const otherShape = (a: { w: number; h: number }, b: { w: number; h: number }): boolean => Math.abs(a.h / a.w - b.h / b.w) > 0.005;

/** A new place at a spot, unnamed yet; the draft unchanged at the cap. */
export function addPlace(d: MapDraft, x: number, z: number): MapDraft {
  if (d.places.length >= MAP_PLACES) return d;
  // a random id: numbers in a row would show the players that some place is missing from their list
  const taken = new Set(d.places.map((p) => p.id));
  let id: string;
  do id = `place-${Math.random().toString(36).slice(2, 8)}`; while (taken.has(id));
  return { ...d, places: [...d.places, { id, name: '', note: '', at: within(d, x, z) }] };
}
export const editPlace = (d: MapDraft, id: string, set: Partial<Pick<MapPlace, 'name' | 'note' | 'gm'>>): MapDraft =>
  ({ ...d, places: d.places.map((p) => (p.id === id ? { ...p, ...set } : p)) });
export const movePlace = (d: MapDraft, id: string, x: number, z: number): MapDraft =>
  ({ ...d, places: d.places.map((p) => (p.id === id ? { ...p, at: within(d, x, z) } : p)) });
export const dropPlace = (d: MapDraft, id: string): MapDraft => ({ ...d, places: d.places.filter((p) => p.id !== id) });

/** How far one sees in the dark, metres: brought into what a map takes. */
export const setSight = (d: MapDraft, metres: number | null): MapDraft =>
  ({ ...d, sight: metres === null ? null : Math.min(SIGHT[1], Math.max(SIGHT[0], round(metres))) });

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
  if (d.places.some((p) => !p.name.trim())) return t('У места нет названия. Впишите его или уберите место.');
  return null;
}

/** What «Сохранить» sends besides the scene's id and the state it began from. */
export function draftBody(d: MapDraft): Record<string, unknown> {
  return {
    title: d.title.trim(), subtitle: d.subtitle.trim(), width: d.width, grid: { ...d.grid, offset: firstLine(d) },
    places: d.places.map((p) => ({ ...p, name: p.name.trim(), note: p.note.trim() })),
    ...(d.walls.length > 0 ? { walls: d.walls } : {}), ...(d.pass ? { pass: true } : {}), ...(d.entry ? { entry: d.entry } : {}), ...(d.sight === null ? {} : { sight: d.sight }), ...(d.wallHeight === WALL_HIGH ? {} : { wallHeight: d.wallHeight }),
    ...(d.asset ? { asset: d.asset } : d.image ? { image: d.image } : {}),
  };
}

export const sameDraft = (a: MapDraft, b: MapDraft): boolean => JSON.stringify(draftBody(a)) === JSON.stringify(draftBody(b));

/** Whether what already stands on the map would lie elsewhere on the picture. */
export const movesPicture = (d: MapDraft, saved: MapDraft): boolean => d.width !== saved.width || otherShape(d.picture, saved.picture);
