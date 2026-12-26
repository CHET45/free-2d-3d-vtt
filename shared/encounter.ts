// A prepared encounter: a group of figurines the GM kept under a name, to put it down on this scene or another as it stood.
// It keeps who stands where, looking which way and under what label. Hit points, conditions and all the rest come fresh from
// the sheets at the moment it is put down. Files campaign/encounters/<id>.json, the GM's alone (server/encounters.ts).

import { LIMITS } from './limits.ts';
import type { Id, Vec3 } from './model.ts';

export interface EncounterFigure {
  char: Id;
  /** From the spot of the click, metres: the figurine nearest to the middle of the group stands on that spot. */
  at: Vec3;
  ry: number;
  /** null: its character's name, a template's numbered anew after those who stand on the scene. */
  label: string | null;
}

export interface Encounter {
  id: Id;
  name: string;
  figures: EncounterFigure[];
  /** Its figurines go into the order of turns as they are put down, with their initiative rolled. */
  turns?: true;
  /** The server moment the GM deleted it, ms: it can be brought back for `KEPT_DAYS` days. Absent: in use. */
  gone?: number;
}

/** As many deleted ones are kept, and for so many days; after that only the backups have them. */
export const KEPT_GONE = 30;
export const KEPT_DAYS = 30;

/** Offsets to the millimetre: a file somebody may read. */
const mm = (v: number): number => Math.round(v * 1000) / 1000 + 0;

/** The figurines as they stand, from the one nearest to the middle of them; their order is kept. */
export function arrangement<T extends { p: Vec3 }>(list: readonly T[]): Array<T & { at: Vec3 }> {
  if (list.length === 0) return [];
  const mid = (i: 0 | 2): number => (Math.min(...list.map((t) => t.p[i])) + Math.max(...list.map((t) => t.p[i]))) / 2;
  const [x, z] = [mid(0), mid(2)];
  const far = (t: T): number => Math.hypot(t.p[0] - x, t.p[2] - z);
  const { p: home } = list.reduce((best, t) => (far(t) < far(best) - 1e-9 ? t : best));
  return list.map((t) => ({ ...t, at: [mm(t.p[0] - home[0]), mm(t.p[1] - home[1]), mm(t.p[2] - home[2])] }));
}

/** A label that keeps its number when the name is too long for it. */
export function numbered(name: string, n: number): string {
  const tail = ` ${n}`;
  let head = name;
  if (head.length + tail.length > LIMITS.label) {
    head = head.slice(0, LIMITS.label - tail.length);
    const last = head.charCodeAt(head.length - 1);
    // the cut went through a pair: half of it is a character nobody can draw
    if (last >= 0xd800 && last <= 0xdbff) head = head.slice(0, -1);
  }
  return head.trimEnd() + tail;
}

/** The number a figurine of a template goes by: 1 for the one with the name alone, 0 for a name the GM gave it («Пост 12» too). */
export function numberOf(name: string, label: string | null): number {
  if (label === null) return 1;
  const n = Number(/\d+$/.exec(label)?.[0] ?? 0);
  return label === numbered(name, n) ? n : 0;
}

/** The number on the face of one of several alike: «3» of «Гоблин 3»; null for a name alone and for one the GM gave it. */
export function faceNumber(name: string, label: string | null): number | null {
  return (label !== null && numberOf(name, label)) || null;
}

/** What a figurine goes by when the name of its own is taken off: the number it has, else the first that none of `others` of its character has, so a figurine named and unnamed is back at its own; null: the name alone, there is nobody to mix it up with. `told`: those of `others` it may show that it knows of, where not all of them. */
export function plainLabel(c: { name: string; unique: boolean }, label: string | null, others: ReadonlyArray<string | null>, told = others): string | null {
  const numbers = (list: ReadonlyArray<string | null>): Set<number> => new Set(c.unique ? [] : list.map((l) => numberOf(c.name, l)).filter((n) => n > 0));
  if (numbers(others).size === 0) return null;
  if (label !== null && numberOf(c.name, label) > 0) return label;
  const taken = numbers(told);
  if (taken.size === 0) return null;
  let n = 1;
  while (taken.has(n)) n++;
  return numbered(c.name, n);
}

const collator = new Intl.Collator('ru', { numeric: true });

/**
 * The figurines of a group that are kept, for an encounter or for a copy (engine/gm/table/copy.ts), in the order of their
 * labels. A player's character goes with the party and a summoned one with its ability: they are left out, and so is a
 * second figurine of a unique one.
 */
export function kept<T extends { char: Id; p: Vec3; ry: number; label: string | null; summon?: unknown }>(
  list: readonly T[], charOf: (id: Id) => { name: string; unique: boolean; owner: string | null } | undefined,
): Array<{ from: T; figure: EncounterFigure }> {
  const seen = new Set<Id>();
  const some = list.flatMap((from) => {
    const c = charOf(from.char);
    if (!c || c.owner !== null || from.summon !== undefined || (c.unique && seen.has(from.char))) return [];
    seen.add(from.char);
    // a number the server gave is given anew each time; a word of the GM's stays
    const label = !c.unique && numberOf(c.name, from.label) > 0 ? null : from.label;
    return [{ from, p: from.p, label, by: from.label ?? c.name }];
  }).sort((a, b) => collator.compare(a.by, b.by));
  return arrangement(some).map(({ from, at, label }) => ({ from, figure: { char: from.char, at, ry: from.ry, label } }));
}
