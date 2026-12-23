// The cells of the bottom panel as the character's file keeps them (`bar`, spec «Ячейки»): a list of positions, row by
// row, null an empty cell. The page lays them into the rows and cells in a row of its own browser (prefs.ts): the file
// holds the contents only, and its rows × cols only have to hold them (validate.ts). Pure; client and server.

import { LIMITS } from './limits.ts';
import type { Bar, BarCell, Id } from './model.ts';

/** The most cells a bar can hold: four rows of the widest panel. */
export const MAX_CELLS = LIMITS.barRows[1] * LIMITS.barCols[1];

/** What a cell names, as one string: two cells with the same key are the same quick action. */
export function cellKey(c: BarCell): string {
  switch (c.kind) {
    case 'roll':
      return `roll:${c.roll}`;
    case 'formula':
      return `formula:${c.formula}|${c.label}`;
    default:
      return `${c.kind}:${c.id}`;
  }
}

export const sameCell = (a: BarCell, b: BarCell): boolean => cellKey(a) === cellKey(b);

/** The cells without the empty ones after the last filled one. */
export function trimCells(cells: ReadonlyArray<BarCell | null | undefined>): Array<BarCell | null> {
  let end = cells.length;
  while (end > 0 && !cells[end - 1]) end--;
  return cells.slice(0, end).map((c) => c ?? null);
}

/** `cell` at position `at`; the positions between the end and it become empty cells. */
export function placeCell(cells: ReadonlyArray<BarCell | null>, cell: BarCell, at: number): Array<BarCell | null> {
  const out: Array<BarCell | null> = [...cells];
  while (out.length < at) out.push(null);
  out[at] = cell;
  return trimCells(out);
}

/** Position `at` emptied. */
export function clearCell(cells: ReadonlyArray<BarCell | null>, at: number): Array<BarCell | null> {
  if (at < 0 || at >= cells.length) return trimCells(cells);
  const out = [...cells];
  out[at] = null;
  return trimCells(out);
}

/** The contents of two positions exchanged; an empty position takes the other's cell and leaves its own place empty. */
export function swapCells(cells: ReadonlyArray<BarCell | null>, i: number, j: number): Array<BarCell | null> {
  const out: Array<BarCell | null> = [...cells];
  const n = Math.max(i, j) + 1;
  while (out.length < n) out.push(null);
  const a = out[i] ?? null;
  out[i] = out[j] ?? null;
  out[j] = a;
  return trimCells(out);
}

/** The bar of `cells`: the stored rows and cells in a row are kept while they hold them, else the least that do. */
export function fitBar(cells: ReadonlyArray<BarCell | null>, prev: Pick<Bar, 'rows' | 'cols'>): Bar {
  const list = trimCells(cells).slice(0, MAX_CELLS);
  const n = list.length;
  if (n <= prev.rows * prev.cols) return { rows: prev.rows, cols: prev.cols, cells: list };
  const cols = Math.min(LIMITS.barCols[1], Math.max(prev.cols, LIMITS.barCols[0], Math.ceil(n / LIMITS.barRows[1])));
  const rows = Math.min(LIMITS.barRows[1], Math.max(1, Math.ceil(n / cols)));
  return { rows, cols, cells: list };
}

/**
 * The bar after the GM changed the assigned techniques from `before` to `after`: the cells of a technique taken away
 * are emptied (nothing could be cast from them), a newly assigned technique comes onto the first empty cell, or after
 * the last one, unless it is on the panel already. The player moves or takes it off as he likes. The same bar when
 * nothing was added or taken away.
 */
export function syncAssigned(bar: Bar, before: readonly Id[], after: readonly Id[]): Bar {
  const gone = new Set(before.filter((id) => !after.includes(id)));
  const added = after.filter((id) => !before.includes(id));
  if (gone.size === 0 && added.length === 0) return bar;
  let cells: Array<BarCell | null> = bar.cells.map((c) => (c && c.kind === 'technique' && gone.has(c.id) ? null : c));
  for (const id of added) {
    if (cells.some((c) => c?.kind === 'technique' && c.id === id)) continue;
    const free = cells.indexOf(null);
    const at = free >= 0 ? free : cells.length;
    if (at >= MAX_CELLS) break;
    cells = placeCell(cells, { kind: 'technique', id }, at);
  }
  return fitBar(cells, bar);
}
