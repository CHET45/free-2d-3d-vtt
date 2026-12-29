// What a level's file says by the names of its parts: which of them are doors, and where one enters. The server guesses by
// it as the file comes in (level-file.ts), the settings of the level once more when its size is another (engine/gm).

import { doorEnds, doorSized, tipped, tippedBox } from './level.ts';
import type { Box3, LevelDoor } from './level.ts';
import { LIMITS } from './limits.ts';
import type { Vec3 } from './model.ts';

/** A node of a level's file, as the server reads it and as the page has it drawn. */
export interface Seen {
  /** Its place in the file; in the stored model it is called `n<i>`. */
  i: number;
  name: string;
  /** All it draws with what it holds, in the file's axes; null: nothing. */
  box: Box3 | null;
  /** Its own zero. */
  at: Vec3;
  children: Seen[];
}

/** The parts of a model that `times` more quarter turns stood up. */
export const tippedTree = (tree: readonly Seen[], times: number): Seen[] =>
  tree.map((n) => ({ ...n, box: n.box && tippedBox(n.box, times), at: tipped(n.at, times), children: tippedTree(n.children, times) }));

const wordsOf = (name: string): string[] => name.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
const DOOR = /^(?:doors?|gates?|hatch(?:es)?|trapdoors?|дверь|двери|дверца|ворота|калитка|люк)$/;
const NOT_DOOR = /^(?:frames?|handles?|knobs?|locks?|steps?|hinges?|jambs?|way|sign|косяк|проём|проем|ручка|порог|рама|коробка|петля)$/;
const ENTRY = /^(?:entry|entrance|spawn|start|вход|старт)$/;
const called = (name: string, yes: RegExp, no?: RegExp): boolean => {
  const words = wordsOf(name);
  return words.some((w) => yes.test(w)) && !words.some((w) => no?.test(w));
};
export const isDoor = (name: string): boolean => called(name, DOOR, NOT_DOOR);
export const isEntry = (name: string): boolean => called(name, ENTRY);

/** As many digits of a file's number as mean something. */
export const near = (x: number): number => Number(x.toPrecision(7));

/** The doors among the nodes: called so and of a door's size, the outermost of those that lie in one another. */
export function doorsOf(nodes: readonly Seen[], scale: number): LevelDoor[] {
  const out: LevelDoor[] = [];
  const visit = (n: Seen): void => {
    if (!n.box || !isDoor(n.name) || !doorSized(n.box, scale)) return n.children.forEach(visit);
    if (out.length === LIMITS.sceneModel.doors) return;
    const { min, max } = n.box;
    const along = max[0] - min[0] >= max[2] - min[2] ? 0 : 2;
    const across = 2 - along;
    // the author's own zero of the door is its hinge when it lies at one end; else the hinge is at the first end
    const rim = (max[along] - min[along]) * 0.15;
    const own = [min, max].some((end) => Math.abs(n.at[along] - end[along]) <= rim) && n.at[across] >= min[across] - rim && n.at[across] <= max[across] + rim;
    const [x, z] = own ? [n.at[0], n.at[2]] : doorEnds(n.box)[0];
    out.push({ id: `door-${out.length + 1}`, node: `n${n.i}`, hinge: [near(x), near(z)], angle: 90, free: true });
  };
  nodes.forEach(visit);
  return out;
}
