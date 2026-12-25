// Sheets and ability files count in feet, the world is in metres. Every length a person reads goes through here.

import { lang, t, type Say } from './i18n.ts';

/** Metres in a foot. */
export const FT = 0.3048;

export function feetToMetres(ft: number): number {
  return ft * FT;
}

export function metresToFeet(m: number): number {
  return m / FT;
}

const POINT = lang() === 'en' ? '.' : ',';
const decimal = (n: number, point = POINT) => n.toFixed(1).replace('.', point);

/** A measured length: "4,5 м (14,8 фт)". */
export function formatDistance(m: number): string {
  return t`${decimal(m)} м (${decimal(m / FT)} фт)`;
}

/**
 * A length given in feet, as a sheet or an ability stores it: "9,1 м (30 фт)". `say` and `point`: the words and the decimal
 * sign of a tool that speaks another language than this page.
 */
export function formatFeet(ft: number, say: Say = t, point = POINT): string {
  const feet = decimal(ft, point);
  return say`${decimal(ft * FT, point)} м (${feet.endsWith(`${point}0`) ? feet.slice(0, -2) : feet} фт)`;
}

/** The same length in one line for a chip of the bottom panel: "9,1 м · 30 фт". */
export function formatFeetChip(ft: number): string {
  return formatFeet(ft).replace(' (', ' · ').replace(/\)$/, '');
}
