// «Настроить уровень» before it is saved, pure: the size and the turn, the roof, the storeys, the entrance, the places, the light and
// the doors of a level. Points are in the file's own units, as level.json keeps them, so another size or turn moves them along.

import type { Storey } from '../level3d/plan.ts';
import { doorEnds, doorSized, floorsRefusal, insideOf, placeLevel, sizeRefusal, tipped, tippedBox } from '../../shared/level.ts';
import type { Box3, LevelDoor, LevelFloor, LevelPage, LevelPlace, LevelSetup } from '../../shared/level.ts';
import { boxAs } from '../../shared/level-guess.ts';
import type { LevelGuessed } from '../../shared/level-guess.ts';
import { MAP_PLACES } from '../../shared/map2d.ts';
import type { Vec3 } from '../../shared/model.ts';
import { doorsOf } from '../../shared/level-doors.ts';
import type { Seen } from '../../shared/level-doors.ts';
import { t } from '../../shared/i18n.ts';
import { LIMITS } from '../../shared/limits.ts';

/** `cut` and `entry` absent: what the page finds stays in force. */
export interface LevelDraft extends LevelSetup { title: string; subtitle: string }

export const draftOfLevel = ({ meta, level }: LevelPage): LevelDraft => ({ ...level, title: meta.title, subtitle: meta.subtitle ?? '' });

/** The storeys as they are saved: one is none, and an empty name is none. */
export const floorsOf = ({ floors = [] }: Pick<LevelDraft, 'floors'>): LevelFloor[] | undefined => (floors.length < LIMITS.sceneModel.floors.least ? undefined
  : floors.map(({ id, y, name, told }) => ({ id, y, ...(name?.trim() ? { name: name.trim() } : {}), ...(told && name?.trim() ? { told } : {}) })));
const placesOf = ({ places = [] }: Pick<LevelDraft, 'places'>): LevelPlace[] => places.map(({ id, name, note, at, gm }) => ({ id, name: name.trim(), ...(note?.trim() ? { note: note.trim() } : {}), at, ...(gm ? { gm } : {}) }));
/** What of the draft goes to the server. */
export const levelBody = ({ box: _, floors, places, ...rest }: LevelDraft): Omit<LevelDraft, 'box'> => {
  const storeys = floorsOf({ floors });
  return { ...rest, light: rest.light ?? 'day', ...(storeys ? { floors: storeys } : {}), ...(places?.length ? { places: placesOf({ places }) } : {}) };
};
export const sameLevel = (a: LevelDraft, b: LevelDraft): boolean => JSON.stringify(parts(a)) === JSON.stringify(parts(b));
const parts = (d: LevelDraft): unknown[] => [
  d.title.trim(), d.subtitle.trim(), d.scale, d.turn, d.tip ?? 0, d.hidden ?? [], d.cut === undefined ? 'found' : d.cut, d.entry ?? null, d.light ?? 'day', floorsOf(d) ?? null, placesOf(d),
  d.doors.map((x) => [x.id, x.node, x.name?.trim() || null, x.hinge, x.angle, x.free]),
];

/** The same level `width` metres across. */
export const setWidth = (d: LevelDraft, width: number): LevelDraft => ({ ...d, scale: Number((d.scale * width / placeLevel(d).size[0]).toPrecision(9)) });
/** Turned to `degrees`, within (-180, 180]. */
export const setTurn = (d: LevelDraft, degrees: number): LevelDraft => ({ ...d, turn: 180 - ((((180 - degrees) % 360) + 360) % 360) });

/** How often `d` has been stood up since `was`, quarter turns. */
export const tippedSince = (d: Pick<LevelSetup, 'tip'>, was: Pick<LevelSetup, 'tip'>): number => (d.tip ?? 0) - (was.tip ?? 0);
/**
 * Stood up by a quarter turn more. The places of the model that lay are not those of the one that stands: the roof, the
 * storeys, the entrance and the doors are looked for anew, but back as it was `saved` what the GM said of it stands again.
 * The places he named stay on the parts they were put on.
 */
export function tipLevel({ tip, cut: _, entry: __, floors: ___, ...lay }: LevelDraft, saved: LevelDraft): LevelDraft {
  const d = lay.places ? { ...lay, places: lay.places.map((p) => ({ ...p, at: tipped(p.at, 1) })) } : lay;
  const next = (((tip ?? 0) + 1) % 4) as 0 | 1 | 2 | 3;
  const { tip: was, box, cut, entry, floors, doors } = saved;
  if (next === (was ?? 0)) return { ...d, ...(was ? { tip: was } : {}), box: d.hidden?.length === saved.hidden?.length ? box : tippedBox(d.box, 1), ...(cut === undefined ? {} : { cut }), ...(entry ? { entry } : {}), ...(floors ? { floors } : {}), doors };
  return { ...d, ...(next ? { tip: next } : {}), box: tippedBox(d.box, 1), doors: [] };
}

/** The same level stood as the file has it, or as the table did: the turns go round one way. */
export function standAs(d: LevelDraft, saved: LevelDraft, tip: number): LevelDraft {
  let next = d;
  while ((next.tip ?? 0) !== tip) next = tipLevel(next, saved);
  return next;
}
/** The same level with the sky of its file, or without it. */
export function withSky({ hidden: _, ...d }: LevelDraft, saved: Pick<LevelDraft, 'box' | 'tip'>, guessed: LevelGuessed | undefined, drawn: boolean): LevelDraft {
  if (!guessed?.sky) return d;
  const { nodes, scales: [without, within] } = guessed.sky;
  const { cut, entry, ...rest } = { ...d, ...(drawn ? {} : { hidden: nodes }) };
  const box = boxAs({ ...saved, guessed }, rest);
  // a level no wider than its sky leaves room for grows without it, and with it may be too wide to show
  if (!drawn && d.scale === within) rest.scale = without;
  else if (drawn && sizeRefusal({ ...rest, box }) !== null) rest.scale = within;
  // what was set on the sky itself goes with it
  const roof = cut === undefined || (cut !== null && (cut < box.min[1] || cut > box.max[1])) ? {} : { cut };
  return { ...rest, ...roof, ...(entry && insideOf(box, entry) ? { entry } : {}), box };
}

const alike = (a: LevelDoor, b: LevelDoor): boolean => a.name === b.name && a.angle === b.angle && a.free === b.free && a.hinge.every((x, k) => x === b.hinge[k]);
/**
 * The doors by the names of the parts, guessed again: another size makes others of them as large as a door. `was`: the
 * parts and the scale they were last guessed at. What the GM said of a door stands, and so does what he said is none.
 * `known`: doors the table has records of, whose part keeps its id.
 */
export function guessDoors(d: LevelDraft, tree: readonly Seen[], was: { tree: readonly Seen[]; scale: number } | null, known: readonly LevelDoor[] = []): LevelDraft {
  const [before, now] = [was ? doorsOf(was.tree, was.scale) : [], doorsOf(tree, d.scale)];
  const kept = d.doors.filter((x) => {
    const guess = before.find((g) => g.node === x.node);
    return !guess || now.some((g) => g.node === x.node) || !alike({ ...guess, id: x.id }, x);
  });
  const more = now.filter((g) => !before.some((x) => x.node === g.node) && !kept.some((x) => x.node === g.node)).map((g) => ({ ...g, id: known.find((x) => x.node === g.node)?.id ?? `door-${g.node}` }));
  return more.length === 0 && kept.length === d.doors.length ? d : { ...d, doors: [...kept, ...more].slice(0, LIMITS.sceneModel.doors) };
}

/** The height of the roof over the lowest point, metres; `found`: as the page finds it at `scale`. */
export function roofOf(d: LevelDraft, found: number | null, scale: number): number | null {
  if (d.cut === null) return null;
  return d.cut === undefined ? found && found * d.scale / scale : (d.cut - d.box.min[1]) * d.scale;
}
export const setRoof = (d: LevelDraft, metres: number | null): LevelDraft =>
  ({ ...d, cut: metres === null ? null : d.box.min[1] + Math.min(metres, placeLevel(d).size[1]) / d.scale });

/** A height of the file, metres over the lowest point of the level. */
export const metresUp = (d: LevelDraft, y: number): number => (y - d.box.min[1]) * d.scale;
const heightOf = (d: LevelDraft, metres: number): number => d.box.min[1] + metres / d.scale;

const laid = (d: LevelDraft, floors: LevelFloor[]): LevelDraft => ({ ...d, floors: floors.sort((a, b) => a.y - b.y) });
const freeId = (floors: readonly LevelFloor[]): string => {
  for (let n = 1; ; n++) if (!floors.some((f) => f.id === `floor-${n}`)) return `floor-${n}`;
};
/** The storeys the page found, at these heights over the lowest point of a level of `scale`. */
export const takeFloors = (d: LevelDraft, found: readonly Storey[], scale: number): LevelDraft =>
  laid(d, found.map((s, i) => ({ id: `floor-${i + 1}`, y: heightOf(d, s.y * d.scale / scale) })));
/**
 * One more storey with its floor at a height of the file; a string: why not. The first one named is over the lowest,
 * which comes with it: the lowest floor found (`low`, a height of the file) or the bottom of the level.
 */
export function addFloor(d: LevelDraft, y: number, low?: number): LevelDraft | string {
  let floors = d.floors ?? [];
  if (floors.length >= LIMITS.sceneModel.floors.most) return t`этажей уже ${LIMITS.sceneModel.floors.most}, больше нельзя`;
  if (floors.length === 0) {
    const lowest = [low, d.box.min[1]].find((x) => x !== undefined && floorsRefusal(d, [x, y]) === null);
    if (lowest !== undefined) floors = [{ id: 'floor-1', y: lowest }];
  }
  const next = laid(d, [...floors, { id: freeId(floors), y }]);
  return floorsRefusal(d, next.floors!.map((f) => f.y)) ?? next;
}
/** The floor of a storey at so many metres over the lowest point; a string: why not. */
export function moveFloor(d: LevelDraft, id: string, metres: number): LevelDraft | string {
  const next = editFloor(d, id, { y: heightOf(d, metres) });
  return floorsRefusal(d, next.floors!.map((f) => f.y)) ?? next;
}
export const editFloor = (d: LevelDraft, id: string, change: Partial<LevelFloor>): LevelDraft => ({ ...d, floors: d.floors?.map((x) => (x.id === id ? { ...x, ...change } : x)) });
export const dropFloor = ({ floors, ...d }: LevelDraft, id: string): LevelDraft => {
  const left = floors?.filter((x) => x.id !== id) ?? [];
  return left.length === 0 ? d : { ...d, floors: left };
};

/** One more place on this spot of a floor; the draft unchanged when there are as many as may be. */
export function addPlace(d: LevelDraft, at: Vec3): LevelDraft {
  const places = d.places ?? [];
  if (places.length >= MAP_PLACES) return d;
  let n = 1;
  while (places.some((p) => p.id === `place-${n}`)) n++;
  return { ...d, places: [...places, { id: `place-${n}`, name: '', at }] };
}
export const editPlace = (d: LevelDraft, id: string, change: Partial<LevelPlace>): LevelDraft => ({ ...d, places: d.places?.map((p) => (p.id === id ? { ...p, ...change } : p)) });
export const dropPlace = ({ places, ...d }: LevelDraft, id: string): LevelDraft => {
  const left = places?.filter((p) => p.id !== id) ?? [];
  return left.length === 0 ? d : { ...d, places: left };
};

/** A name several places have, which the scene menu then shows alike. */
export function twinName({ places = [] }: Pick<LevelDraft, 'places'>): string | null {
  const names = places.map((p) => p.name.trim());
  return names.find((n, i) => n !== '' && names.slice(0, i).some((x) => x.toLowerCase() === n.toLowerCase())) ?? null;
}

export const editDoor = (d: LevelDraft, id: string, change: Partial<LevelDoor>): LevelDraft => ({ ...d, doors: d.doors.map((x) => (x.id === id ? { ...x, ...change } : x)) });
export const dropDoor = (d: LevelDraft, id: string): LevelDraft => ({ ...d, doors: d.doors.filter((x) => x.id !== id) });

const across = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** The hinge at the other end of the door, which still opens into the same room. */
export function flipHinge(d: LevelDraft, id: string, box: Box3): LevelDraft {
  const door = d.doors.find((x) => x.id === id);
  if (!door) return d;
  const [a, b] = doorEnds(box);
  return editDoor(d, id, { hinge: across(door.hinge, a) <= across(door.hinge, b) ? b : a, angle: -door.angle });
}

/** The part `node` as one more door; the draft unchanged when there are as many as may be. The id goes by the part: one taken off and put back is the same door. */
export function addDoor(d: LevelDraft, node: string, box: Box3): LevelDraft {
  if (d.doors.length >= LIMITS.sceneModel.doors || d.doors.some((x) => x.node === node)) return d;
  return { ...d, doors: [...d.doors, { id: `door-${node}`, node, hinge: doorEnds(box)[0], angle: 90, free: true }] };
}

/** Of the parts a click went through, nearest first, the one that opens: the outermost of a door's size about the first of them. */
export function doorAmong(hits: ReadonlyArray<{ node: string; box: Box3; far: number }>, scale: number): string | null {
  const sized = hits.filter((h) => doorSized(h.box, scale)).sort((a, b) => a.far - b.far);
  const near = sized.filter((h) => (h.far - sized[0].far) <= NEAR);
  const size = ({ min, max }: Box3): number => max.reduce((n, x, k) => n * (x - min[k]), 1);
  return near.sort((a, b) => size(b.box) - size(a.box))[0]?.node ?? null;
}
/** A handle stands this far out of its door at most, metres. */
const NEAR = 0.15;
