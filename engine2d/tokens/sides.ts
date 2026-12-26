// Where the plate of a figurine stands so that every name shown can be read and is plainly its own. Pure.
//
// A plate stands over its disc. One that would lie on another plate or on the face of a neighbour stands under it, and
// where there is no room on either side the name waits: first the word of how wounded it is takes its place, then the
// bar of the hit points alone, and a hover, a choice or a closer look brings the name. The place is chosen when the
// figurines are at rest and holds: whoever comes gives way, and nothing changes while anything moves. The viewer's own
// figurine and the one whose turn it is are looked for first: they have a name in any crowd, and the others give way. A
// television has no figurine of its own: the whole party is.

import type { Id } from '../../shared/model.ts';

/** A plate over a disc stands this far off its rim, one under it leaves room for the point that shows where it looks. CSS px. */
export const GAP_OVER = 4;
export const GAP_UNDER = 10;
/** Two plates may share this much of their empty margins. */
const SHARE_X = 8;
const SHARE_Y = 2;
/** The middle of a disc no other's plate covers, a share of its radius: a letter or a face is there. */
const FACE = 0.25;

export type Side = 'over' | 'under';
/** What is read on a plate: the name with all under it, the word of how wounded it is, or the bar alone, which needs no room. */
export type Show = 'name' | 'word' | 'bar';
export interface Place { side: Side; show: Show }

export interface Size { w: number; h: number }

export interface Standing {
  id: Id;
  /** The middle of the disc and its radius on the screen, CSS px. */
  x: number;
  y: number;
  r: number;
  /** What its plate can show, the most to read first; empty: nothing, and its face counts all the same. */
  sizes: ReadonlyArray<Size & { show: 'name' | 'word' }>;
  /** A player's character: its name goes before the others'. */
  pc: boolean;
  /** The viewer's own, or the one whose turn it is: named before all, over a neighbour's face where nothing else is free. */
  first?: boolean;
  /** How far it is from the viewer's own, px: of two who came, the nearer chooses first. */
  far?: number;
  /** Where the plate stands already; null: the figurine came to this spot since the last look. */
  place: Place | null;
  /** Its name is shown in full over the rest: where its plate stood stays its own, and it is not placed now. Absent: placed. */
  still?: boolean;
}

interface Box extends Size { x: number; y: number }

const boxOf = (s: Standing, side: Side, { w, h }: Size): Box => ({ x: s.x - w / 2, y: side === 'under' ? s.y + s.r + GAP_UNDER : s.y - s.r - GAP_OVER - h, w, h });

const meet = (a: Box, b: Box): boolean => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > SHARE_X
  && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > SHARE_Y;

/** Whether a plate reaches the middle of a disc. */
const hides = (b: Box, s: Standing): boolean =>
  Math.hypot(s.x - Math.max(b.x, Math.min(b.x + b.w, s.x)), s.y - Math.max(b.y, Math.min(b.y + b.h, s.y))) < s.r * FACE;

/** The places of all that have something to read and are not `still`. */
export function partPlates(list: readonly Standing[]): Map<Id, Place> {
  const out = new Map<Id, Place>();
  const placed: Box[] = [];
  for (const s of list) {
    const size = s.still ? s.sizes.find((x) => x.show === s.place?.show) : undefined;
    if (size !== undefined) placed.push(boxOf(s, s.place!.side, size));
  }
  const free = (s: Standing, box: Box): boolean => !placed.some((p) => meet(box, p)) && !list.some((o) => o !== s && hides(box, o));
  const put = (s: Standing): Place => {
    const sides: Side[] = s.place?.side === 'under' ? ['under', 'over'] : ['over', 'under'];
    for (const size of s.sizes) {
      for (const side of sides) {
        const box = boxOf(s, side, size);
        if (!free(s, box)) continue;
        placed.push(box);
        return { side, show: size.show };
      }
      // one named first keeps its name over a face before it takes a shorter word, and lies on no other plate
      const open = s.first ? sides.filter((side) => !placed.some((p) => meet(boxOf(s, side, size), p))) : [];
      if (open.length === 0) continue;
      const faces = (side: Side): number => list.filter((o) => o !== s && hides(boxOf(s, side, size), o)).length;
      const side = open.reduce((a, b) => (faces(b) < faces(a) ? b : a));
      placed.push(boxOf(s, side, size));
      return { side, show: size.show };
    }
    return { side: 'over', show: 'bar' };
  };
  // those who have their place whole first, then who came or waits; of each the players' characters first
  const rank = (s: Standing): number => s.first ? -1 : (s.place !== null && s.place.show === s.sizes[0].show ? 0 : 2) + (s.pc ? 0 : 1);
  for (const s of list.filter((x) => !x.still && x.sizes.length > 0).sort((a, b) => rank(a) - rank(b) || (a.far ?? 0) - (b.far ?? 0))) out.set(s.id, put(s));
  return out;
}
