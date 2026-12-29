// The rows of chips on a television (lasting-rows.ts): nobody there can press a chip, move the map or lean closer, so a
// name must be read, and a row that has no room shows less. It names as many of its chips as fit, with «+2» for the rest,
// the bare number where not one fits, and nothing where even that would lie on a name, on another row or on the face of a
// neighbour, where nobody could tell whose it is.

import type { Id } from '../../shared/model.ts';
import type { Disc, PartBox } from './lasting-rows.ts';

/** The middle of the top of a row's own place, the radius of its figurine, by which it goes aside at most, and its sizes from the shortest to the whole. */
export interface ShortRow { id: Id; x: number; y: number; r: number; sizes: ReadonlyArray<{ w: number; h: number }> }
/** Where a row stands, how far aside of its own place, and which of its sizes it has. */
export interface ShortPlace { x: number; y: number; aside: number; size: number }

/** Between two rows, or a row and a plate. */
const GAP = 3;
/** A row grows when it has so much room to spare, and appears with half of it: nearer, and it would grow and shrink with every step beside it. */
const ROOM = 12;

const hits = (a: PartBox, b: PartBox, room: number): boolean =>
  a.x < b.x + b.w + room && b.x < a.x + a.w + room && a.y < b.y + b.h + room && b.y < a.y + a.h + room;

/** The part of a disc that is its face; what appears or grows keeps a little farther from it, or it would blink. */
const FACE = 0.7;
const FACE_NEW = 0.85;
const onFace = (box: PartBox, d: Disc, face: number): boolean => {
  const dx = Math.max(box.x - d.x, 0, d.x - box.x - box.w);
  const dy = Math.max(box.y - d.y, 0, d.y - box.y - box.h);
  return Math.hypot(dx, dy) < d.r * face;
};

/**
 * The rows that are shown; one that is missing has no room. Every row first gets the least it may, then all grow in
 * turns, so that nobody's row takes the place of the others'. `plates`: the names, whose own rows go under them; `before`:
 * the answer of the last time. The faces of the others are left alone as well. Pure.
 */
export function shortRows(rows: readonly ShortRow[], plates: readonly PartBox[], discs: readonly Disc[] = [], before: ReadonlyMap<Id, ShortPlace> = new Map()): Map<Id, ShortPlace> {
  const list = rows.filter((r) => r.sizes.length > 0).sort((a, b) => (a.id < b.id ? -1 : 1));
  const boxes = new Map<Id, PartBox>();
  const out = new Map<Id, ShortPlace>();
  const fits = (r: ShortRow, size: number): boolean => {
    const { w, h } = r.sizes[size];
    const own = plates.find((p) => p.id === r.id);
    const was = before.get(r.id);
    const kept = was !== undefined && size <= was.size;
    const room = kept ? GAP : size === 0 ? ROOM / 2 : ROOM;
    const others = [...plates.filter((p) => p.id !== r.id), ...[...boxes].flatMap(([id, b]) => (id === r.id ? [] : [b]))];
    const at = (x: number): PartBox => {
      const box = { x: x - w / 2, y: r.y, w, h, id: r.id };
      return own !== undefined && hits(box, own, GAP) ? { ...box, y: own.y + own.h + GAP } : box;
    };
    const free = (x: number, space: number): boolean => {
      const box = at(x);
      return !others.some((p) => hits(box, p, space)) && !discs.some((d) => d.id !== r.id && onFace(box, d, kept ? FACE : FACE_NEW));
    };
    // its own place, then where it stood, then just past what lies there
    const past = others.filter((p) => hits(at(r.x), p, room)).flatMap((p) => [p.x - room - w / 2, p.x + p.w + room + w / 2]).sort((a, b) => Math.abs(a - r.x) - Math.abs(b - r.x));
    const stood = was === undefined || was.aside === 0 ? [] : [r.x + was.aside];
    const x = free(r.x, stood.length > 0 ? ROOM : room) ? r.x : [...stood, r.x, ...past].find((c) => Math.abs(c - r.x) <= r.r && free(c, room));
    if (x === undefined) return false;
    const box = at(x);
    boxes.set(r.id, box);
    out.set(r.id, { x, y: box.y, size, aside: x - r.x });
    return true;
  };
  // who stood there goes first: a newcomer takes nobody's place
  let grow = [...list.filter((r) => before.has(r.id)), ...list.filter((r) => !before.has(r.id))].filter((r) => fits(r, 0));
  while (grow.length > 0) {
    grow = grow.filter((r) => {
      const next = out.get(r.id)!.size + 1;
      return next < r.sizes.length && fits(r, next);
    });
  }
  return out;
}
