// The three grips of the bottom panel (the approved mockup's .hz): the top edge
// changes the rows, one row per cell height dragged, 1 to 4; the right and the left edge change the cells in a row,
// one cell per half a cell width dragged because the panel stays centred, from 3 to what the stage allows. A drag shows
// its rows and cells as it goes and stores them once, on release. Arrow keys on a focused grip do the same by one.

import { MIN_COLS } from '../../shell/layout.ts';
import { ROWS } from '../../shell/prefs.ts';
import type { ShellGrid } from '../../shell/shell.ts';
import { uiScale } from '../../shell/ui-scale.ts';
import { t } from '../../../shared/i18n.ts';

type Side = 't' | 'r' | 'l';

const ROWS_TITLE = t('Потяни вверх: ещё ряд ячеек');
const COLS_TITLE = t('Потяни: больше или меньше ячеек в ряду');

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Rows or cells after a drag of (dx, dy) px from `start`, one step per `pitch` px; the side grips count twice. */
export function dragged(side: Side, start: { rows: number; cols: number; max: number }, dx: number, dy: number, pitch: number): { rows: number; cols: number } {
  const steps = (px: number): number => (pitch > 0 ? Math.round(px / pitch) : 0);
  if (side === 't') return { rows: clamp(start.rows + steps(-dy), ROWS[0], ROWS[1]), cols: start.cols };
  const by = side === 'r' ? steps(2 * dx) : steps(-2 * dx);
  return { rows: start.rows, cols: clamp(start.cols + by, MIN_COLS, Math.max(MIN_COLS, start.max)) };
}

export function mountPanelResize(root: HTMLElement, grid: ShellGrid): { dispose(): void } {
  const grips: HTMLElement[] = [];

  function grip(side: Side): HTMLElement {
    const el = document.createElement('div');
    el.className = `sh-hz sh-hz-${side}`;
    const title = side === 't' ? ROWS_TITLE : COLS_TITLE;
    el.title = title;
    el.setAttribute('role', 'separator');
    el.setAttribute('aria-orientation', side === 't' ? 'horizontal' : 'vertical');
    el.setAttribute('aria-label', title);
    el.setAttribute('tabindex', '0');
    el.appendChild(document.createElement('i'));

    let drag: { id: number; x: number; y: number; rows: number; cols: number; max: number; pitch: number; now: { rows: number; cols: number } } | null = null;
    /** Rows alone keep the stored wish of cells; cells alone keep the rows. */
    const stored = (v: { rows: number; cols: number }): { rows: number; cols: number } =>
      (side === 't' ? { rows: v.rows, cols: grid.cols() } : { rows: grid.rows(), cols: v.cols });

    el.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0 || drag) return;
      e.preventDefault();
      e.stopPropagation();
      el.setPointerCapture?.(e.pointerId);
      const rows = grid.rows();
      const cols = grid.shownCols();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, rows, cols, max: grid.maxCols(), pitch: grid.pitch(), now: { rows, cols } };
      el.classList.add('on');
    });
    el.addEventListener('pointermove', (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const next = dragged(side, drag, (e.clientX - drag.x) / uiScale(), (e.clientY - drag.y) / uiScale(), drag.pitch);
      if (next.rows === drag.now.rows && next.cols === drag.now.cols) return;
      drag.now = next;
      grid.preview(next.rows === drag.rows && next.cols === drag.cols ? null : stored(next));
    });
    const end = (e: PointerEvent): void => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      drag = null;
      el.classList.remove('on');
      if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
      if (d.now.rows === d.rows && d.now.cols === d.cols) return;
      const v = stored(d.now);
      grid.set(v.rows, v.cols);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('keydown', (e: KeyboardEvent) => {
      const step = side === 't'
        ? { ArrowUp: 1, ArrowDown: -1 }[e.key]
        : { ArrowRight: side === 'r' ? 1 : -1, ArrowLeft: side === 'r' ? -1 : 1 }[e.key];
      if (step === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      if (side === 't') grid.set(clamp(grid.rows() + step, ROWS[0], ROWS[1]), grid.cols());
      else grid.set(grid.rows(), clamp(grid.shownCols() + step, MIN_COLS, Math.max(MIN_COLS, grid.maxCols())));
    });
    root.appendChild(el);
    grips.push(el);
    return el;
  }

  grip('t');
  grip('r');
  grip('l');

  return {
    dispose() {
      for (const el of grips) el.remove();
      grips.length = 0;
    },
  };
}
