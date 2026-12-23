// The GM's roll of «Созидание» defects: one d20 per defect on the table of the thing's
// category; a number rolled twice takes the next free one above (worse), else the nearest free one below; a natural 1 of
// the maker's check adds one more from the dangerous half (1d10 + 10). Pure: the dice come from `d`.

import type { DefectRow, DefectTable } from './defects-data.ts';
import { t } from '../../../shared/i18n.ts';

/** Most defects a thing carries; past this it is a dud and nothing is rolled. */
export const MAX_ROLLED = 10;

export interface DefectRoll {
  /** The faces as they fell, the dangerous one last. */
  faces: number[];
  /** The rows the thing gets, after the duplicates were moved, in the order rolled. */
  rows: DefectRow[];
}

/** A free number for `n`: itself, else the next free above, else the nearest free below. */
function free(n: number, taken: ReadonlySet<number>): number {
  for (let k = n; k <= 20; k++) if (!taken.has(k)) return k;
  for (let k = n - 1; k >= 1; k--) if (!taken.has(k)) return k;
  return n;
}

/** `count` defects (at most MAX_ROLLED, the dangerous one included) on `table`; `d(sides)` gives 1..sides. */
export function rollDefects(table: DefectTable, count: number, dangerous: boolean, d: (sides: number) => number): DefectRoll {
  const plain = Math.max(0, Math.min(MAX_ROLLED - (dangerous ? 1 : 0), Math.floor(count)));
  const faces: number[] = [];
  for (let i = 0; i < plain; i++) faces.push(d(20));
  if (dangerous) faces.push(d(10) + 10);
  const taken = new Set<number>();
  const rows: DefectRow[] = [];
  for (const face of faces) {
    const n = free(face, taken);
    taken.add(n);
    const row = table.rows.find((r) => r.n === n);
    if (row) rows.push(row);
  }
  return { faces, rows };
}

/** The journal lines of a roll, each within `max` characters: a head, then one line per defect. */
export function defectLines(table: DefectTable, roll: DefectRoll, max: number): string[] {
  const head = t`Дефекты «${table.name}»: ${roll.rows.length} — броски ${roll.faces.join(', ')} → ${roll.rows.map((r) => r.n).join(', ')}`;
  const cut = (s: string) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);
  return [cut(head), ...roll.rows.map((r) => cut(`${r.n}. ${r.cursed ? '◆ ' : ''}${r.name} — ${r.text}`))];
}
