// Sheets and ability files count in feet, the world is in metres. Every length a person reads goes through here.

import { lang, t } from './i18n.ts';

/** Metres in a foot. */
export const FT = 0.3048;

export function feetToMetres(ft: number): number {
  return ft * FT;
}

export function metresToFeet(m: number): number {
  return m / FT;
}

const POINT = lang() === 'en' ? '.' : ',';
const decimal = (n: number) => n.toFixed(1).replace('.', POINT);

/** A measured length: "4,5 м (14,8 фт)". */
export function formatDistance(m: number): string {
  return t`${decimal(m)} м (${decimal(m / FT)} фт)`;
}

/** A length given in feet, as a sheet or an ability stores it: "9,1 м (30 фт)". */
export function formatFeet(ft: number): string {
  const feet = decimal(ft);
  return t`${decimal(ft * FT)} м (${feet.endsWith(`${POINT}0`) ? feet.slice(0, -2) : feet} фт)`;
}

/** The same length in one line for a chip of the bottom panel: "9,1 м · 30 фт". */
export function formatFeetChip(ft: number): string {
  return formatFeet(ft).replace(' (', ' · ').replace(/\)$/, '');
}
