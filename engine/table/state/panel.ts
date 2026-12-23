// The left part of the bottom panel as arithmetic: how many bars stand in a column, how the pinned counters are laid
// into columns, what damage, healing and temporary hit points do, and what stands in each cell of the ability grid.
// Pure: no DOM, no three.js.

import { LIMITS } from '../../../shared/limits.ts';
import { placeCell, sameCell } from '../../../shared/bar.ts';
import type { BarCell, Counter } from '../../../shared/model.ts';
import type { Hp } from '../../../shared/view.ts';

/** Sizes of the left part in em of the panel's font (the approved mockup). */
export const VIT = {
  /** One bar: 11.5em × 1.5em, with .25em above it. */
  bar: 11.5, barH: 1.5, barGap: 0.25,
  /** The name line over the bars. */
  name: 1.4,
  /** Between two columns of bars, as between the parts of the left part. */
  colGap: 0.6,
  /** A slot of the bottom panel and the gap between two rows of slots. */
  slot: 3.1, slotGap: 0.35,
} as const;

/** Bars in one column of the left part for a panel of `rows` slot rows (1..4): 2, 2, 4, 6 — the bar 1.5em plus gap .25em under a name line of 1.4em, against the slot block's height 3.1·rows + .35·(rows−1) em, never below 2. */
export function barsPerColumn(rows: number): number {
  const r = Math.min(4, Math.max(1, Math.round(rows) || 1));
  const block = VIT.slot * r + VIT.slotGap * (r - 1);
  // a hair of tolerance: 3.1·4 + .35·3 in floating point is not 13.45 exactly
  return Math.max(2, Math.floor((block - VIT.name) / (VIT.barH + VIT.barGap) + 1e-9));
}

export type GridCell = { kind: 'hp' } | { kind: 'counter'; c: Counter } | { kind: 'more'; n: number };

/** Lays the pinned counters (hit points first, then counters in sheet order) into columns of `perColumn`, at most `maxColumns` columns; when they do not fit, the last cell becomes «ещё N». `more` (and N) is the number of counters held back. */
export function counterGrid(pinned: readonly Counter[], perColumn: number, maxColumns: number): { columns: GridCell[][]; more: number } {
  const per = Math.max(1, Math.floor(perColumn) || 1);
  // never fewer than two cells: the hit points and «ещё» both have a place
  const room = Math.max(2, per * Math.max(1, Math.floor(maxColumns) || 1));
  const all: GridCell[] = [{ kind: 'hp' }, ...pinned.map((c): GridCell => ({ kind: 'counter', c }))];
  let cells = all;
  let more = 0;
  if (all.length > room) {
    cells = all.slice(0, room - 1);
    more = all.length - cells.length;
    cells.push({ kind: 'more', n: more });
  }
  const columns: GridCell[][] = [];
  for (let i = 0; i < cells.length; i += per) columns.push(cells.slice(i, i + per));
  return { columns, more };
}

const nonNegative = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

/** Damage takes temporary hit points first; hit points stop at zero. */
export function applyDamage(v: Hp, n: number): { hp: number; hpTemp: number } {
  const dmg = nonNegative(n);
  const fromTemp = Math.min(Math.max(0, v.hpTemp), dmg);
  const rest = dmg - fromTemp;
  return { hp: rest > 0 ? Math.max(Math.min(0, v.hp), v.hp - rest) : v.hp, hpTemp: v.hpTemp - fromTemp };
}

/** Healing stops at the maximum; a value already above it stays where it is. */
export function applyHeal(v: Hp, n: number): { hp: number } {
  return { hp: Math.max(v.hp, Math.min(v.hpMax, v.hp + nonNegative(n))) };
}

/** New temporary hit points replace the old. */
export function applyTemp(n: number): { hpTemp: number } {
  return { hpTemp: Math.min(LIMITS.hpTemp[1], nonNegative(n)) };
}

/** The most rows of cells the panel has (spec «Нижняя панель»). */
const ROWS_MAX = 4;

/** The digit keys of the first ten cells, in the order of the keyboard row. */
const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];

/** What stands in each of cols × rows cells: a cell of the bar at its position, the «+N» cell, or an empty position. */
export type Cell =
  | { kind: 'cell'; at: number; cell: BarCell; digit: string | null }
  | { kind: 'more'; items: Array<{ at: number; cell: BarCell }> }
  | { kind: 'empty'; at: number };

/**
 * The cells of a grid of `cols` × `rows` over the positions of the bar (shared/bar.ts), row by row; the digit of a
 * position among the first ten is the key that uses it. When a filled position lies past the grid, the grid's last
 * cell is «+N» and holds every filled position from its own on.
 */
export function cells(bar: ReadonlyArray<BarCell | null>, cols: number, rows: number): Cell[] {
  const n = Math.max(0, Math.floor(cols)) * Math.max(0, Math.floor(rows));
  if (n === 0) return [];
  const over = bar.slice(n).some((c) => c);
  const shown = over ? n - 1 : n;
  const out: Cell[] = [];
  for (let at = 0; at < shown; at++) {
    const cell = bar[at];
    out.push(cell ? { kind: 'cell', at, cell, digit: DIGITS[at] ?? null } : { kind: 'empty', at });
  }
  if (over) {
    const items: Array<{ at: number; cell: BarCell }> = [];
    for (let at = shown; at < bar.length; at++) {
      const cell = bar[at];
      if (cell) items.push({ at, cell });
    }
    out.push({ kind: 'more', items });
  }
  return out;
}

/** Where a new cell goes (spec «Ячейки»: «Если пустых ячеек нет, добавляется ряд (до четырёх)»). */
export type AddPlan =
  | { ok: true; at: number; rows: number; cells: Array<BarCell | null> }
  | { ok: false; why: 'dup'; at: number }
  | { ok: false; why: 'full' };

/**
 * Putting `cell` on a panel of `cols` × `rows` (the cells it shows): at the empty position `at` the picker was opened on;
 * without one, at the first empty position of the grid; when there is none, at the first empty position of the rows
 * below, which the grid then grows to show (four rows at most); 'full' when four rows hold no empty position. A cell
 * already on the panel is not put there twice.
 */
export function addPlan(bar: ReadonlyArray<BarCell | null>, cell: BarCell, cols: number, rows: number, at?: number): AddPlan {
  const dup = bar.findIndex((c) => c !== null && sameCell(c, cell));
  if (dup >= 0) return { ok: false, why: 'dup', at: dup };
  const w = Math.max(1, Math.floor(cols));
  const r = Math.max(1, Math.floor(rows));
  let to = at ?? -1;
  if (to < 0) {
    const room = w * ROWS_MAX;
    for (let i = 0; i < room; i++) {
      if (!bar[i]) {
        to = i;
        break;
      }
    }
  }
  if (to < 0) return { ok: false, why: 'full' };
  return { ok: true, at: to, rows: Math.min(ROWS_MAX, Math.max(r, Math.floor(to / w) + 1)), cells: placeCell(bar, cell, to) };
}
