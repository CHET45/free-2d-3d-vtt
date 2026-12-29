// What the table guessed of a level's file by its shapes (engine/level3d/judge.ts) and the GM may take back with one press:
// a dome of sky left out, a model stood up from its side, an entrance off the water, a size by the height of its walls. What
// is sure is done as the file comes in, what is not, as the size never is, is only offered; the settings of the level tell of both (engine/gm/level-editor.ts).

import { isPlainObject } from './checkers.ts';
import { tippedBox } from './level.ts';
import type { Box3, Level, LevelSetup } from './level.ts';
import type { Vec3 } from './model.ts';

/** What the GM's browser found in a file it opened; it goes to the server beside the file. */
export interface LevelSaid {
  /** Nodes that draw a sky about the level. */
  sky?: { nodes: string[]; sure: boolean };
  /** Quarter turns that stand the model up. */
  tip?: { times: 1 | 3; sure: boolean };
  /** Metres in a unit by the height of the rooms. */
  scale?: { rooms: number };
  /** A dry spot, when the entrance the pages would find is on the water; in the model stood up. */
  entry?: Vec3;
}

/** What of it `level.json` keeps for the GM: both ways it may be, whichever stands now. */
export interface LevelGuessed {
  tip?: 1 | 3;
  /** Metres in a unit: as the file seems to have them without its sky, and by its rooms. */
  scale?: { file: number; rooms: number };
  /** The nodes of the sky, and the box of the model as it lies in the file without them and with them. */
  sky?: { nodes: string[]; inner: Box3; whole: Box3; /** Metres in a unit by each of the boxes. */ scales: [inner: number, whole: number] };
  /** The dry spot the entrance was put on, in the model stood so. */
  dry?: { at: Vec3; tip?: 1 | 3 };
}

const NODE = /^n\d{1,5}$/;
/** Shells of a sky at most. */
const SHELLS = 4;
const FAR = 1e9;
const num = (v: unknown): v is number => typeof v === 'number' && Math.abs(v) <= FAR;
const vec = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(num);
const box = (v: unknown): v is Box3 => isPlainObject(v) && vec(v.min) && vec(v.max) && v.min.every((x, k) => x <= (v.max as Vec3)[k]);
const nodes = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.length <= SHELLS && v.every((x) => typeof x === 'string' && NODE.test(x));
const metres = (v: unknown): v is number => num(v) && v > 0;

/** The word of the browser; what does not read is left out: the level is made without it. */
export function readSaid(raw: unknown): LevelSaid {
  if (!isPlainObject(raw)) return {};
  const { sky, tip, scale, entry } = raw;
  return {
    ...(isPlainObject(sky) && nodes(sky.nodes) ? { sky: { nodes: sky.nodes, sure: sky.sure === true } } : {}),
    ...(isPlainObject(tip) && (tip.times === 1 || tip.times === 3) ? { tip: { times: tip.times, sure: tip.sure === true } } : {}),
    ...(isPlainObject(scale) && metres(scale.rooms) ? { scale: { rooms: scale.rooms } } : {}),
    ...(vec(entry) ? { entry } : {}),
  };
}

/** The same of level.json, which a person may have edited; undefined when nothing of it is left. */
export function readGuessed(raw: unknown): LevelGuessed | undefined {
  if (!isPlainObject(raw)) return undefined;
  const { tip, scale, sky, dry } = raw;
  const out: LevelGuessed = {
    ...(tip === 1 || tip === 3 ? { tip } : {}),
    ...(isPlainObject(scale) && metres(scale.file) && metres(scale.rooms) ? { scale: { file: scale.file, rooms: scale.rooms } } : {}),
    ...(isPlainObject(sky) && nodes(sky.nodes) && box(sky.inner) && box(sky.whole) && Array.isArray(sky.scales) && sky.scales.length === 2 && sky.scales.every(metres) ? { sky: { nodes: sky.nodes, inner: sky.inner, whole: sky.whole, scales: sky.scales as [number, number] } } : {}),
    ...(isPlainObject(dry) && vec(dry.at) ? { dry: { at: dry.at, ...(dry.tip === 1 || dry.tip === 3 ? { tip: dry.tip } : {}) } } : {}),
  };
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The box of a level stood up by `tip`, with its sky or without, from the same level as it was. */
export function boxAs(was: Pick<LevelSetup, 'box' | 'tip'> & Pick<Level, 'guessed'>, { tip, hidden }: Pick<LevelSetup, 'tip' | 'hidden'>): Box3 {
  const sky = was.guessed?.sky;
  return sky ? tippedBox(hidden?.length ? sky.inner : sky.whole, tip ?? 0) : tippedBox(was.box, (tip ?? 0) - (was.tip ?? 0));
}
