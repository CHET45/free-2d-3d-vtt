// «Настроить уровень» before it is saved, pure: the size and the turn, the roof, the entrance, the light and the doors of
// a level. Places are in the file's own units, as level.json keeps them, so another size or turn moves them along.

import { doorEnds, doorSized, placeLevel, tipped, tippedBox } from '../../shared/level.ts';
import type { Box3, LevelDoor, LevelPage, LevelSetup } from '../../shared/level.ts';
import { doorsOf } from '../../shared/level-doors.ts';
import type { Seen } from '../../shared/level-doors.ts';
import { LIMITS } from '../../shared/limits.ts';

/** `cut` and `entry` absent: what the page finds stays in force. */
export interface LevelDraft extends LevelSetup { title: string; subtitle: string }

export const draftOfLevel = ({ meta, level }: LevelPage): LevelDraft => ({ ...level, title: meta.title, subtitle: meta.subtitle ?? '' });

/** What of the draft goes to the server. */
export const levelBody = ({ box: _, ...rest }: LevelDraft): Omit<LevelDraft, 'box'> => ({ ...rest, light: rest.light ?? 'day' });
export const sameLevel = (a: LevelDraft, b: LevelDraft): boolean => JSON.stringify(parts(a)) === JSON.stringify(parts(b));
const parts = (d: LevelDraft): unknown[] => [
  d.title.trim(), d.subtitle.trim(), d.scale, d.turn, d.tip ?? 0, d.cut === undefined ? 'found' : d.cut, d.entry ?? null, d.light ?? 'day',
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
 * entrance and the doors are looked for anew, but back as it was `saved` what the GM said of it stands again.
 */
export function tipLevel({ tip, cut: _, entry: __, ...d }: LevelDraft, saved: LevelDraft): LevelDraft {
  const next = (((tip ?? 0) + 1) % 4) as 0 | 1 | 2 | 3;
  const { tip: was, box, cut, entry, doors } = saved;
  if (next === (was ?? 0)) return { ...d, ...(was ? { tip: was } : {}), box, ...(cut === undefined ? {} : { cut }), ...(entry ? { entry } : {}), doors };
  return { ...d, ...(next ? { tip: next } : {}), box: tippedBox(d.box, 1), doors: [] };
}
/** The parts of a model that `times` more quarter turns stood up. */
export const tippedTree = (tree: readonly Seen[], times: number): Seen[] =>
  tree.map((n) => ({ ...n, box: n.box && tippedBox(n.box, times), at: tipped(n.at, times), children: tippedTree(n.children, times) }));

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
