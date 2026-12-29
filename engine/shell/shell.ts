// engine/shell/shell.ts
// The regions of the screen and the rule that the dock pushes the bottom panel and the turn bar instead of covering them.
// The dock lies over the scene: it never moves the camera, so the scene and its labels stay where they are.
// Its stylesheet, shell.css, is imported by app.ts: engine/ui.ts builds the shell and is loaded by tests that cannot load CSS.

import { createDock, type Dock } from './dock.ts';
import { mountSprite } from './icons.ts';
import { DOCK_MARGIN, FIT, GAP, maxCols, panelForm, placeTurn, push, type PanelFormOut, type TurnOut } from './layout.ts';
import { isPhone, isSideways } from './phone.ts';
import { createPop, type Pop } from './pop.ts';
import { createUiSizing, panelBox, type UiSizing } from './ui-scale.ts';
import { COLS, DEFAULT_COLS, DEFAULT_ROWS, migrateFollow, readPrefs, ROWS, writePrefs, type HudSize, type KeyValue } from './prefs.ts';

/** The rows and cells in a row of the bottom panel. The stored number of cells is the wish; the panel shows fewer when
 *  the stage is narrower (layout.ts panelForm), and a narrower stage never rewrites the wish. */
export interface ShellGrid {
  rows(): number;
  /** Cells in a row asked for. */
  cols(): number;
  /** Cells in a row shown now. */
  shownCols(): number;
  /** The most cells in a row the panel can show where it stands now, labels hidden; never below 3. */
  maxCols(): number;
  /** One cell with the gap after it, px: the step of a drag on the panel's edges. */
  pitch(): number;
  /** Stores rows and cells (clamped to 1..4 and 3..40) and lays the panel out again. */
  set(rows: number, cols: number): void;
  /** Shows rows and cells without storing them (a drag on the panel's edges); null drops the preview. */
  preview(next: { rows: number; cols: number } | null): void;
  /** One row of six cells. */
  reset(): void;
}

/** What the left part of the panel tells the shell about its columns of bars: how many its counters want, how many it
 *  shows now, and the width one column adds, in em of the panel's font. */
export interface BarColumns {
  want: number;
  shown: number;
  column: number;
}

/** The turn bar as the shell places it (engine/table/ui/turn-bar.ts). */
export interface TurnSource {
  /** The bar's natural widths after its last render; null while nothing is drawn. */
  measure(): { full: number; short: number; min: number } | null;
  /** Where the relayout put it: the form and the room the view fits its parts into. */
  place(out: TurnOut): void;
}

export interface Shell {
  /** Top left, line one: a row of the scene button and what follows it (the GM's «Игроки», the status chip of the link). */
  readonly top: HTMLElement;
  /** Top left, line two: the notices of the link, under the row. */
  readonly notices: HTMLElement;
  /** Right edge of the top-left row, px from the left edge of the stage: the turn bar stands right of it. */
  topRight(): number;
  /** Bottom edge of the top-left row, px from the top edge of the stage: a second row of the turn bar stands under it. */
  topBottom(): number;
  /** Top centre: the turn bar (row 0 beside the top-left block, row 1 under it; class sh-row1). */
  readonly strip: HTMLElement;
  /** The turn bar the relayout measures and places; null: none. Places at once. */
  setTurn(src: TurnSource | null): void;
  /** «The camera follows the turn» on this device; null: never set, the page's default holds. */
  follow(): boolean | null;
  /** Stores the switch and tells the onChange listeners; lays nothing out. */
  setFollow(on: boolean): void;
  /** The switch as it acts on a page of this role: the stored choice, else on for a player and off for the GM. */
  following(role: 'player' | 'gm'): boolean;
  /** Left centre: the party. */
  readonly party: HTMLElement;
  /** The bottom panel and its three parts; `above` sits over it and holds toasts of the table. */
  readonly hud: { readonly root: HTMLElement; readonly vitals: HTMLElement; readonly slots: HTMLElement; readonly buttons: HTMLElement; readonly above: HTMLElement };
  readonly dock: Dock;
  /** The one popover of the page (pop.ts); app.ts gives it Escape before anything else. */
  readonly pop: Pop;
  size(): HudSize;
  setSize(s: HudSize): void;
  /** The size of everything over the scene (ui-scale.ts), on this device. */
  readonly ui: UiSizing;
  /** Rows and cells in a row of the bottom panel. */
  readonly grid: ShellGrid;
  /** What the bottom panel gave up at the last relayout to stand inside the stage (layout.ts panelForm). */
  form(): PanelFormOut;
  /** The left part reports its columns of bars; a change lays the panel out again. */
  bars(b: BarColumns): void;
  clean(): boolean;
  setClean(on: boolean): void;
  /** Place the bottom panel and the turn bar again; call after their content changed size. */
  relayout(): void;
  /** Called at the end of every relayout, which follows every change of the dock. */
  onChange(fn: () => void): void;
}

/** The stage of a tablet held upright, px. */
const UPRIGHT = { width: 900, height: 700 };
/** Stage width when nothing is laid out yet (tests, a hidden page). */
const FALLBACK_STAGE = 1920;
/** The panel's font: 12.5 px times the factor of the cell size (shell.css, the mockup's --hs). */
const BASE_EM = 12.5;
/** The factors of the cell sizes. The same numbers stand in shell.css as `--hs` of `.sh-hud[data-size]`, which the
 *  page reads; this copy is for the arithmetic, and hud-buttons.test.mjs pins the CSS to it. */
export const HUD_SCALE: Readonly<Record<HudSize, number>> = { s: 0.82, m: 1, l: 1.2 };
/** A cell of the panel with its gap, in em (table.css .hot): the drag step while no grid of cells is shown. */
const PITCH_EM = 3.45;
/** The bar columns the left part may take while the panel gives none of them up. */
const NO_LIMIT = 99;
/** The gap between the icon, the label and the key hint of a panel button (shell.css .sh-btn), when no style can be read. */
const BTN_GAP_PX = 6;

/** The column gap of an element as laid out; `fallback` where no style can be read (the fake DOM of the tests). */
function gapOf(el: Element | null, fallback: number): number {
  if (!el || typeof getComputedStyle !== 'function') return fallback;
  const v = parseFloat(getComputedStyle(el).columnGap);
  return Number.isFinite(v) ? v : fallback;
}

const clampInt = (v: number, [lo, hi]: readonly [number, number]): number => Math.min(hi, Math.max(lo, Math.round(v) || lo));
/** Top of the turn bar on row 0, as the mockup's #turn, and its gap under the block on row 1. */
const TOP = 10;
/** With less of the scene left beside the dock the strip of a tool goes over it, px. */
const SCENE_LEFT = 300;
const ROW_GAP = 8;

export interface ShellOptions {
  /** Storage for the remembered layout. */
  prefs: KeyValue;
}

export function createShell(hud: HTMLElement, o: ShellOptions): Shell {
  const prefs = readPrefs(o.prefs);
  const ui = createUiSizing(o.prefs);
  const box = (cls: string, parent: HTMLElement = hud): HTMLElement => {
    const e = document.createElement('div');
    e.className = cls;
    parent.appendChild(e);
    return e;
  };
  // The mockup's #tl: a column of two lines, each as wide as what it holds. The lines pass
  // the presses in their gaps to the scene (sh-pass); what is put into them takes clicks (shell.css)
  const topBlock = box('sh-top');
  const top = box('sh-line sh-top-row sh-pass', topBlock);
  const notices = box('sh-line sh-notices sh-pass', topBlock);
  const strip = box('sh-strip');
  const party = box('sh-party');
  const above = box('sh-above');
  // The mockup's #hud: the three parts with a 1 px line between each two (.sep)
  const root = box('sh-glass sh-hud');
  const vitals = box('sh-part sh-vitals', root);
  box('sh-sep', root);
  const slots = box('sh-part sh-slots', root);
  box('sh-sep', root);
  const buttons = box('sh-part sh-buttons', root);
  root.dataset.size = prefs.size;

  let clean = false;
  const listeners: Array<() => void> = [];
  /** The record as last written: a relayout on every resize must not write the same layout again. */
  let written = JSON.stringify(prefs);
  const save = (): void => {
    const now = JSON.stringify(prefs);
    if (now === written) return;
    written = now;
    writePrefs(o.prefs, prefs);
  };
  if (migrateFollow(o.prefs, prefs)) save();

  const stageWidth = (): number => hud.clientWidth || FALLBACK_STAGE;

  /** The row's box against the stage's: both read now, so a scrolled or moved stage changes nothing. */
  const rowBox = (): { right: number; bottom: number } => {
    const r = panelBox(top);
    const s = panelBox(hud);
    return { right: r.right - s.left, bottom: r.bottom - s.top };
  };
  /** Bottom edge of the top-left block: the row, or the notices under it while one shows. */
  const blockBottom = (): number => {
    const row = rowBox().bottom;
    if (!Array.from(notices.children).some((c) => !(c as HTMLElement).hidden)) return row;
    // on a phone the notices stand out of the flow, and the line they are in has no height of its own (net/session.css)
    const ends = [notices, ...Array.from(notices.children).filter((c) => !(c as HTMLElement).hidden)].map((c) => panelBox(c).bottom);
    return Math.max(row, Math.max(...ends) - panelBox(hud).top);
  };

  // Over the dock and the floating windows, under the toasts (z-order in shell.css); built before the dock, whose
  // first change already runs a relayout, which places the popover
  const pop = createPop(hud);
  mountSprite(hud);

  /** Rows and cells of a drag in progress, shown and not stored. */
  let live: { rows: number; cols: number } | null = null;
  /** A tablet held upright: one row would leave three cells beside the buttons, and there is height enough for two. */
  const upright = (): boolean => !isPhone() && stageWidth() <= UPRIGHT.width && hud.clientHeight >= UPRIGHT.height;
  const rows = (): number => live?.rows ?? (!prefs.rowsSet && upright() ? Math.max(2, prefs.rows) : prefs.rows);
  const wishCols = (): number => live?.cols ?? prefs.cols;
  let bars: BarColumns = { want: 1, shown: 1, column: 0 };
  /** The form of the last relayout. Before the first one nothing is held back. */
  let laid = {
    form: { labels: true, cols: prefs.cols, chips: true, columns: NO_LIMIT, width: 0 } as PanelFormOut,
    maxCols: COLS[1],
    pitch: PITCH_EM * BASE_EM,
    /** The panel's width in the form it takes on the whole stage: what the dock leaves room for (dock.ts). */
    preferred: 0,
  };
  let queued = false;

  const em = (): number => BASE_EM * HUD_SCALE[prefs.size];
  const width = (): number => panelBox(root).width;

  /**
   * The panel's widths without the cell grid: as it is, without the button labels, without the labels and the chips; and
   * the pitch of one cell. One layout: the panel's box is read first and every other box after it with nothing changed
   * in between. Hidden labels and a hidden chips column stand out of the flow but keep their boxes (shell.css), so they
   * are measured where they are; the parts are found by their classes: the cell grid `sh-cells` (hotbar.ts), the chips
   * column `sh-chips` (vitals.ts). The bar columns the left part holds back are added at the width one column takes.
   */
  function measure(): { widths: { full: number; noLabels: number; noChips: number }; cell: number } {
    const w = width();
    const e = em();
    const c = laid.form.cols;
    // labels show at «Крупные» only; in a grid of several rows a column of buttons is as wide as its widest button
    let labels = 0;
    const labelsShown = prefs.size === 'l' && !root.classList.contains('sh-nolabels');
    if (prefs.size === 'l') {
      const n = rows();
      const withLabels: number[] = [];
      const without: number[] = [];
      Array.from(buttons.children).forEach((b, i) => {
        const gap = gapOf(b, BTN_GAP_PX);
        const extra = Array.from(b.querySelectorAll('.sh-lbl, kbd')).reduce((sum, x) => sum + panelBox(x).width + gap, 0);
        const own = panelBox(b).width;
        const base = labelsShown ? own - extra : own;
        const col = Math.floor(i / n);
        withLabels[col] = Math.max(withLabels[col] ?? 0, base + extra);
        without[col] = Math.max(without[col] ?? 0, base);
      });
      labels = withLabels.reduce((a, x) => a + x, 0) - without.reduce((a, x) => a + x, 0);
    }
    const chipsEl = root.querySelector('.sh-chips');
    const chipsBox = chipsEl ? panelBox(chipsEl).width : 0;
    const chips = chipsBox > 0 ? chipsBox + gapOf(chipsEl?.parentElement ?? null, 0.6 * e) : 0;
    const chipsShown = chips > 0 && !root.classList.contains('sh-nochips');
    const cellsEl = root.querySelector('.sh-cells');
    const cellsBox = cellsEl ? panelBox(cellsEl).width : 0;
    // the grid has --cols columns; a cell with its gap is the grid's width and one gap over the columns
    const cell = cellsBox > 0 && c > 0 ? (cellsBox + gapOf(cellsEl, 0.35 * e)) / c : 0;
    const full = w + (labelsShown ? 0 : labels) + (chipsShown ? 0 : chips);
    const shift = (bars.want - bars.shown) * bars.column * e - c * cell;
    return { widths: { full: full + shift, noLabels: full - labels + shift, noChips: full - labels - chips + shift }, cell };
  }

  /**
   * The form of the panel: on the whole stage, or, with the dock open, in the stage left of it (the mockup's fit()). It stands beside the dock only when it keeps there everything it has on the whole stage: the chips, the
   * columns of bars and the cells (labels may go); otherwise it stays centred whole and the dock ends above it, as the
   * mockup's fit() keeps the panel whole. Also sets the drag step and the most cells a drag may ask for.
   */
  function shape(stage: number, taken: number): { form: PanelFormOut; preferred: number; beside: boolean } {
    const m = measure();
    const at = (w: number): PanelFormOut =>
      panelForm({ stage: w, widths: m.widths, bars: { want: bars.want, column: bars.column * em() }, cols: wishCols(), cell: m.cell, gap: 0 });
    const free = at(stage);
    let form = free;
    let room = stage;
    let beside = false;
    if (taken > 0) {
      const there = at(stage - taken);
      const columns = (f: PanelFormOut): number => Math.min(f.columns, bars.want);
      const whole = there.chips === free.chips && columns(there) >= columns(free) && there.cols >= free.cols;
      if (whole && there.width <= stage - taken - 2 * GAP + FIT) {
        form = there;
        room = stage - taken;
        beside = true;
      }
    }
    laid.pitch = m.cell > 0 ? m.cell : PITCH_EM * em();
    // what the cells stand beside: the panel in its form, less the labels, which hide before a cell goes
    const fixed = form.width - form.cols * m.cell - (form.labels ? m.widths.full - m.widths.noLabels : 0);
    laid.maxCols = m.cell > 0 ? Math.min(COLS[1], maxCols(room, fixed, m.cell, 0)) : COLS[1];
    return { form, preferred: free.width, beside };
  }

  let turn: TurnSource | null = null;

  /** Row 0 at the top, right of the top-left row; row 1 under the block (its notices too, when the link shows one). */
  function placeBar(stage: number, dockW: number): void {
    const m = turn?.measure() ?? null;
    if (!turn || !m) {
      hud.style.setProperty('--sh-tx', `${stage / 2}px`);
      hud.style.setProperty('--sh-ty', `${TOP}px`);
      strip.classList.remove('sh-row1');
      return;
    }
    const out = placeTurn({ stage, dock: dockW, topRight: rowBox().right, ...m });
    hud.style.setProperty('--sh-tx', `${out.x}px`);
    // on a phone the notices hang under the bar (--sh-nt): a bar under them in its turn would go down with every relayout
    hud.style.setProperty('--sh-ty', `${out.row === 0 ? TOP : (isPhone() ? rowBox().bottom : blockBottom()) + ROW_GAP}px`);
    strip.classList.toggle('sh-row1', out.row === 1);
    turn.place(out);
  }

  function relayout(): void {
    queued = false;
    const stage = stageWidth();
    const dockW = dock.width();
    const taken = dockW > 0 ? dockW + DOCK_MARGIN : 0;
    const shaped = shape(stage, taken);
    // columns the panel did not have to give up are no limit: a counter added shows at once, and is then laid out
    const form = shaped.form.columns < bars.want ? shaped.form : { ...shaped.form, columns: NO_LIMIT };
    laid = { ...laid, form, preferred: shaped.preferred };
    root.classList.toggle('sh-nolabels', !form.labels);
    root.classList.toggle('sh-nochips', !form.chips);
    root.style.setProperty('--cols', String(form.cols));
    root.style.setProperty('--rows', String(rows()));
    // the width the panel takes once the left part shows the columns it may; until it does, it holds others
    const hudW = form.width > 0 ? form.width : root.offsetWidth || 0;
    // beside the dock, or centred on the whole stage with the dock ending above it
    // a phone held sideways hides the panel while the dock is open (shell.css): what stands over it gets the middle of the scene
    // left of the dock, or stays under a dock that takes the whole width
    const alone = taken > 0 && isSideways() && stage - taken > DOCK_MARGIN;
    const out = alone ? { hudX: (stage - taken) / 2, lift: false } : taken === 0 || shaped.beside ? push({ stage, hud: hudW, dock: dockW }) : { hudX: push({ stage, hud: hudW, dock: 0 }).hudX, lift: true };
    hud.style.setProperty('--sh-hx', `${out.hudX}px`);
    // what stands at the right edge (the place card) keeps clear of the dock, and the top-left block ends before it
    hud.style.setProperty('--sh-dock', `${taken}px`);
    // and the row over the panel that stays there (.sh-wait, a request for a roll) has this much around the middle of the panel
    const right = out.lift ? stage : stage - taken;
    hud.style.setProperty('--sh-free', `${2 * Math.min(out.hudX, right - out.hudX)}px`);
    // a strip of a tool ends before the dock wherever the scene shows left of it
    hud.style.setProperty('--sh-right', `${stage - taken >= SCENE_LEFT ? stage - taken : stage}px`);
    placeBar(stage, dockW);
    // what stands under the top-left block (the switch of the floors) goes down while a notice shows in it, or while the
    // turn bar has the row under it
    const bar = panelBox(strip);
    const barBottom = bar.bottom - panelBox(hud).top;
    // on a phone the notices stand under the top row, the round and the order of turns, wherever these were put
    // (net/session.css): they are put there first, for the bottom of the block reads where they stand
    hud.style.setProperty('--sh-nt', `${Math.max(bar.height > 0 ? barBottom : 0, rowBox().bottom) + ROW_GAP}px`);
    hud.style.setProperty('--sh-tb', `${Math.max(blockBottom(), strip.classList.contains('sh-row1') ? barBottom : 0)}px`);
    hud.style.setProperty('--sh-hh', `${root.offsetHeight || 0}px`);
    dock.root.classList.toggle('sh-lift', out.lift);
    // on a phone nothing of the scene is left beside it: the strips of the tools wait until it closes. A panel wider than the
    // screen of an upright phone is lifted with no dock at all
    hud.classList.toggle('sh-covered', taken > 0 && out.lift && isPhone());
    // an open popover follows its anchor: the panels moved, or the stage changed size
    pop.place();
    for (const fn of listeners) fn();
  }

  const dock = createDock({
    host: hud,
    // the dock leaves room for the panel as it stands on the whole stage: widening the dock never squeezes the panel;
    // only a dock that cannot be narrower (its base width) makes the panel give things up
    room: () => ({ stage: stageWidth(), hud: laid.preferred || root.offsetWidth || 0, height: hud.clientHeight || undefined, sideways: isSideways() }),
    widths: prefs.widths,
    floats: prefs.floats,
    floating: prefs.floating,
    changed() {
      save();
      relayout();
    },
  });

  if (typeof ResizeObserver === 'function') {
    // Laid out on the next frame, not inside the observer: a relayout may change the panel's own size (cells shown,
    // labels, chips), which inside the callback is a ResizeObserver loop the browser reports as an error
    let frame = 0;
    const ro = new ResizeObserver(() => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        dock.fit();
        relayout();
      });
    });
    ro.observe(hud);
    ro.observe(root);
    ro.observe(strip);
    // the turn bar's bounds: the row grows with «По ходу» in a fight, a notice of the link pushes row 1 down
    ro.observe(top);
    ro.observe(notices);
  }
  relayout();


  const later = (): void => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      if (queued) relayout();
    });
  };

  const grid: ShellGrid = {
    rows,
    cols: wishCols,
    shownCols: () => laid.form.cols,
    maxCols: () => laid.maxCols,
    pitch: () => laid.pitch,
    set(r, c) {
      live = null;
      prefs.rows = clampInt(r, ROWS);
      prefs.rowsSet = true;
      prefs.cols = clampInt(c, COLS);
      save();
      relayout();
    },
    preview(next) {
      live = next ? { rows: clampInt(next.rows, ROWS), cols: clampInt(next.cols, COLS) } : null;
      relayout();
    },
    reset() {
      grid.set(DEFAULT_ROWS, DEFAULT_COLS);
      delete prefs.rowsSet;
      save();
      relayout();
    },
  };

  return {
    top,
    notices,
    topRight: () => rowBox().right,
    topBottom: () => rowBox().bottom,
    strip,
    setTurn(src) {
      turn = src;
      relayout();
    },
    follow: () => prefs.follow,
    setFollow(on) {
      prefs.follow = on;
      save();
      for (const fn of listeners) fn();
    },
    following: (role) => prefs.follow ?? role === 'player',
    party,
    hud: { root, vitals, slots, buttons, above },
    dock,
    pop,
    size: () => prefs.size,
    setSize(s) {
      prefs.size = s;
      root.dataset.size = s;
      save();
      relayout();
    },
    ui: {
      size: ui.size,
      set(size) {
        ui.set(size);
        dock.fit();
        relayout();
      },
    },
    grid,
    form: () => laid.form,
    bars(b) {
      if (b.want === bars.want && b.shown === bars.shown && b.column === bars.column) return;
      bars = { ...b };
      // the left part reports while it draws: lay out once its drawing is on the page
      later();
    },
    clean: () => clean,
    setClean(on) {
      clean = on;
      if (on) pop.close();
      hud.classList.toggle('sh-clean', on);
      relayout();
    },
    relayout,
    onChange: (fn) => void listeners.push(fn),
  };
}
