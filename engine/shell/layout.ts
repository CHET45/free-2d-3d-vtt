// engine/shell/layout.ts
// Where the bottom panel and the turn bar stand when the right dock takes part of the screen. Pure arithmetic.

/** Space kept between the dock and what it pushes, px. */
export const GAP = 12;
/** Space between the dock and the edge of the stage, px. */
export const DOCK_MARGIN = 10;
export const DOCK_MIN = 320;
/** A width that misses by no more than this still fits (sub-pixel layout): the one tolerance of the panel's form and
 *  place, used by panelForm() and maxCols(), by push() and by the shell's choice of the form beside the dock. */
export const FIT = 0.5;
export const DOCK_BASE = 440;

export interface PushIn {
  /** Width of the stage. */
  stage: number;
  /** Width of the bottom panel. */
  hud: number;
  /** Width of the docked panel; 0 when it is hidden or floats. */
  dock: number;
}

export interface PushOut {
  /** Centre of the bottom panel, px from the left edge of the stage. */
  hudX: number;
  /** The bottom panel has no room beside the dock: the dock ends above it. */
  lift: boolean;
}

function centre(stage: number, own: number, taken: number): { x: number; fits: boolean } {
  const lo = GAP + own / 2;
  const hi = stage - taken - GAP - own / 2;
  if (hi < lo - FIT) return { x: stage / 2, fits: false };
  return { x: Math.min(Math.max(stage / 2, lo), hi), fits: true };
}

export function push(i: PushIn): PushOut {
  const taken = i.dock > 0 ? i.dock + DOCK_MARGIN : 0;
  const hud = centre(i.stage, i.hud, taken);
  return { hudX: hud.x, lift: !hud.fits };
}

export interface TurnIn {
  /** Width of the stage. */
  stage: number;
  /** Width of the docked panel; 0 when it is hidden or floats. */
  dock: number;
  /** Right edge of the first line of the top-left block. */
  topRight: number;
  /** Natural width of the bar with everything in it. */
  full: number;
  /** The same without the text «Ходят: …». */
  short: number;
  /** The narrowest form: the acting group, one «+N» and the button. */
  min: number;
}

export interface TurnOut {
  /** Centre of the bar, px from the left edge of the stage. */
  x: number;
  /** 0: beside the top-left block. 1: on its own row under that block. */
  row: 0 | 1;
  form: 'full' | 'short' | 'window';
  /** Width the bar may take; the view fits its portraits into it when the form is 'window'. */
  room: number;
}

/** Less room than this beside the dock holds nothing of the bar: a phone, whose dock covers the whole screen. */
const LEAST_ROOM = 100;

/**
 * The turn bar never enters the top-left block (the mockup's fit() has no left bound) nor the dock:
 * on row 0 it stands right of the block, on row 1 under it. The first of these that fits is taken: row 0 whole, row 0
 * without the text, row 1 whole, row 1 without the text, row 1 as a window of portraits as wide as the free row. On a
 * phone it waits under the dock where it stands without one.
 */
export function placeTurn(i: TurnIn): TurnOut {
  if (i.dock > 0 && i.stage - i.dock - DOCK_MARGIN - 2 * GAP < LEAST_ROOM) return placeTurn({ ...i, dock: 0 });
  const right = i.dock > 0 ? i.stage - i.dock - DOCK_MARGIN - GAP : i.stage - GAP;
  const at = (row: 0 | 1, form: TurnOut['form'], w: number | null): TurnOut | null => {
    const left = row === 0 ? i.topRight + GAP : GAP;
    const room = Math.max(0, right - left);
    const width = w ?? room;
    if (width > room) return null;
    const lo = left + width / 2;
    const hi = right - width / 2;
    return { x: hi < lo ? left + room / 2 : Math.min(Math.max(i.stage / 2, lo), hi), row, form, room };
  };
  return (
    at(0, 'full', i.full) ?? at(0, 'short', i.short) ?? at(1, 'full', i.full) ?? at(1, 'short', i.short) ?? (at(1, 'window', null) as TurnOut)
  );
}

/**
 * The widest the dock may be so that the bottom panel still stands beside it; never below `base`, unless the stage
 * itself is narrower (a phone): then the stage less the dock's margin on each side.
 */
export function dockMax(stage: number, hud: number, base: number): number {
  return Math.min(Math.max(base, stage - hud - 2 * GAP - DOCK_MARGIN), Math.max(0, stage - 2 * DOCK_MARGIN));
}

/** A whole number of px that never exceeds `dockMax`, so rounding cannot push the bottom panel above the dock. */
export function clampDock(want: number, stage: number, hud: number, base: number): number {
  return Math.min(Math.round(Math.max(want, DOCK_MIN)), Math.floor(dockMax(stage, hud, base)));
}

/** On a phone held sideways the scene shows left of the dock from this width of the stage on; a narrower one the dock covers. */
const SIDEWAYS_BOTH = 760;
/** The dock of a phone held sideways, whatever tab it shows: a wide one leaves the scene a part of the screen. */
export const sidewaysDock = (stage: number): number => (stage >= SIDEWAYS_BOTH ? 460 : Math.max(0, stage - 2 * DOCK_MARGIN));

// ── The bottom panel's own width (interface v2 Task 7). Widths in px. A cell is counted with the gap after it
// (`cell`), so a grid of n cells is n·cell − gap wide.

/** Fewest cells in a row: the panel gives up nothing below this. */
export const MIN_COLS = 3;
const gridWidth = (n: number, cell: number, gap: number): number => (n > 0 && cell > 0 ? n * cell - gap : 0);

/** The most cells in a row for which the panel still stands inside the stage. `fixed`: the panel's width without the grid. */
export function maxCols(stage: number, fixed: number, cell: number, gap: number): number {
  if (!(cell > 0)) return MIN_COLS;
  return Math.max(MIN_COLS, Math.floor((stage - 2 * GAP - fixed + gap + FIT) / cell));
}

export interface PanelFormIn {
  /** Width the panel stands in: the stage, or the part of it left of a docked panel. It keeps GAP from each side. */
  stage: number;
  /** The panel's width without the cell grid, with every bar column the counters want: as it is (button labels and
   *  chips shown), without the labels, and without the labels and the chips column. */
  widths: { full: number; noLabels: number; noChips: number };
  /** Bar columns of the left part: how many the counters want, and the width one column adds. Absent: one, fixed. */
  bars?: { want: number; column: number };
  /** Cells in a row the player asked for. */
  cols: number;
  cell: number;
  gap: number;
}

export interface PanelFormOut {
  /** Button labels may show (they show at «Крупные» only). */
  labels: boolean;
  /** Cells in a row shown. */
  cols: number;
  /** The chips column of the left part shows. */
  chips: boolean;
  /** The most bar columns the left part may take; the rest of its counters go behind «ещё N». */
  columns: number;
  /** The panel's width in this form. */
  width: number;
}

/**
 * What the panel gives up, in this order, until it fits: button labels, cells down to three, the chips column, then
 * columns of the counter grid down to one. Whatever a step frees beyond what it needed goes back: to the chips when a
 * column was given up and they fit in what it left, then to the cells, up to the wish. When even the least form does
 * not fit, that form is returned (its width says so).
 */
export function panelForm(i: PanelFormIn): PanelFormOut {
  const room = i.stage - 2 * GAP;
  const wish = Math.max(MIN_COLS, Math.floor(i.cols) || MIN_COLS);
  const want = Math.max(0, Math.floor(i.bars?.want ?? 1));
  const column = Math.max(0, i.bars?.column ?? 0);
  const g = (n: number): number => gridWidth(n, i.cell, i.gap);
  const fits = (fixed: number, n: number): boolean => fixed + g(n) <= room + FIT;
  const cellsFor = (fixed: number): number => (i.cell > 0 ? Math.min(wish, maxCols(i.stage, fixed, i.cell, i.gap)) : wish);
  const out = (labels: boolean, chips: boolean, columns: number, fixed: number, cols: number): PanelFormOut =>
    ({ labels, cols, chips, columns, width: fixed + g(cols) });

  const { full, noLabels, noChips } = i.widths;
  if (fits(full, wish)) return out(true, true, want, full, wish);
  if (fits(noLabels, wish)) return out(false, true, want, noLabels, wish);
  if (fits(noLabels, MIN_COLS)) return out(false, true, want, noLabels, cellsFor(noLabels));
  if (fits(noChips, MIN_COLS)) return out(false, false, want, noChips, cellsFor(noChips));
  if (want <= 1 || !(column > 0)) return out(false, false, want, noChips, MIN_COLS);
  const one = noChips - (want - 1) * column;
  const k = Math.min(want - 1, Math.max(1, 1 + Math.floor((room - one - g(MIN_COLS) + FIT) / column)));
  const fixed = one + (k - 1) * column;
  if (!fits(fixed, MIN_COLS)) return out(false, false, k, fixed, MIN_COLS);
  // the room a column could not use holds the chips again when they fit in it
  const chips = noLabels - noChips;
  if (chips > 0 && fits(fixed + chips, MIN_COLS)) return out(false, true, k, fixed + chips, cellsFor(fixed + chips));
  return out(false, false, k, fixed, cellsFor(fixed));
}
