// Sheets and ability files count in feet, the world is in metres. Every length a person reads goes through here, and reads as
// a table counts: a cell of a metre and a half is five feet. The rules count by the exact foot (FT): what is shown may differ
// from it by a hundredth part and more, so next to a rule the text is held to what the rule says (`Mark`).

import { lang, t, type Say } from './i18n.ts';

/** Metres in a foot, for every sum and every file. */
export const FT = 0.3048;
/** Metres in a foot as it is written for a person: 5 ft are 1.5 m, 30 ft are 9 m. */
export const SHOWN_FT = 0.3;

export function feetToMetres(ft: number): number {
  return ft * FT;
}

export function metresToFeet(m: number): number {
  return m / FT;
}

const POINT = lang() === 'en' ? '.' : ',';
/** A tenth at most, none for a whole number: «4,5», «9». */
const short = (n: number, point = POINT): string => n.toFixed(1).replace(/\.0$/, '').replace('.', point);

/** The metres to write beside a length kept in metres and given in feet (a lamp, a darkness): 60 ft are kept as 18.288 and read 18. */
export function shownMetres(m: number): number {
  return Math.round(metresToFeet(m) * SHOWN_FT * 10) / 10;
}

/** A length of the rules the measured one is held against, in feet as the sheet has it, and whether it is reached. */
export type Mark = readonly [feet: number, reached: boolean];

/** The feet of `m` metres as they are read, whole: no more than a mark that is reached, more than one that is not. */
export function shownFeet(m: number, ...marks: readonly Mark[]): number {
  return marks.reduce((ft, [mark, reached]) => (reached ? Math.min(ft, mark) : Math.max(ft, Math.floor(mark) + 1)), Math.round(m / SHOWN_FT));
}

/** A measured length: «4,5 м (15 фт)». `marks`: the range it is read beside, from the farthest to the one that weighs most. */
export function formatDistance(m: number, ...marks: readonly Mark[]): string {
  const ft = shownFeet(m, ...marks);
  // where a mark holds the feet the metres go with them: 9,1 m at a range of 30 feet are its 9 m, not more
  const held = ft !== Math.round(m / SHOWN_FT) || marks.some(([mark, reached]) => reached && ft === mark);
  return t`${short(held ? ft * SHOWN_FT : m)} м (${short(ft)} фт)`;
}

/** How far past a range of `range` feet a point lies, `over` feet by the exact count: what the two lengths beside it differ by. */
export function formatPast(over: number, range: number | null): string {
  return formatFeet(range === null ? shownFeet(over * FT, [0, false]) : shownFeet((range + over) * FT, [range, false]) - range);
}

/**
 * A length given in feet, as a sheet or an ability stores it: "9 м (30 фт)". `say` and `point`: the words and the decimal
 * sign of a tool that speaks another language than this page.
 */
export function formatFeet(ft: number, say: Say = t, point = POINT): string {
  return say`${short(ft * SHOWN_FT, point)} м (${short(ft, point)} фт)`;
}

/** The same length in one line for a chip of the bottom panel: "9 м · 30 фт". */
export function formatFeetChip(ft: number): string {
  return formatFeet(ft).replace(' (', ' · ').replace(/\)$/, '');
}
