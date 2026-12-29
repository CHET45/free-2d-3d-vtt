// The cells of the bottom panel as edits: put a quick action on the panel from the picker, the sheet's
// «на панель» and ⊕; take one off; swap two by a drag. Every change is sent as the positions it changes, each with what
// this page saw there (sheet op 'cell', class 'play': open while the GM locks the sheets), through the store, which shows
// it at once. The server refuses a change made on a stale copy ('conflict'), so a player's edit never undoes a technique
// the GM's assignment has just placed; the page then gets the true bar. The rows and cells in a row are the browser's
// (prefs.ts); a cell added when none is empty grows the panel by a row, up to four.

import { sameCell } from '../../shared/bar.ts';
import type { BarCell, Id } from '../../shared/model.ts';
import type { SheetOp } from '../../shared/protocol.ts';
import type { CharGm, CharSheet } from '../../shared/view.ts';
import { isPhone } from '../shell/phone.ts';
import type { ShellGrid } from '../shell/shell.ts';
import { barCells, cellInfo, type CellDeps } from './state/cells.ts';
import { magicWords, statLabelsOf } from './state/magic.ts';
import { addPlan } from './state/panel.ts';
import type { TableStore } from './state/store.ts';
import { t } from '../../shared/i18n.ts';

export interface TableBar {
  /** The viewer may change this character's panel: the GM any, a player his own. */
  canEdit(charId: Id): boolean;
  /** The position of `cell` on the character's panel, or -1. */
  find(charId: Id, cell: BarCell): number;
  /**
   * Put `cell` on the panel: at the empty position `at`, else the first empty one shown, else a new row (spec
   * «Ячейки»). Says where it went, or why not, as a toast. True when it was put.
   */
  add(charId: Id, cell: BarCell, at?: number): boolean;
  /** «Убрать с панели». */
  remove(charId: Id, at: number): void;
  /** A drag of one cell onto another: they change places. */
  swap(charId: Id, from: number, to: number): void;
  /** What the panel shows and does for a cell of this character's sheet. */
  deps(): CellDeps;
}

export interface BarDeps {
  store: TableStore;
  grid: ShellGrid;
  toast(text: string): void;
}

type Sheet = CharSheet | CharGm;

export function createBar(o: BarDeps): TableBar {
  const { store, grid } = o;
  const sheetOf = (id: Id): Sheet | null => {
    const c = store.char(id);
    return c && c.view !== 'card' ? c : null;
  };
  const deps = (): CellDeps => ({ ability: (id) => store.ability(id), statLabels: statLabelsOf(store), magic: magicWords(store) });

  /** Positions changed, each against what this page shows there now. */
  function send(c: Sheet, changes: Array<{ at: number; cell: BarCell | null }>): void {
    const now = barCells(c);
    const ops: SheetOp[] = changes.map(({ at, cell }) => ({ op: 'cell', at, cell, was: now[at] ?? null }));
    if (ops.length > 0) store.patchChar(c.id, { ops });
  }

  function canEdit(charId: Id): boolean {
    const c = sheetOf(charId);
    if (!c) return false;
    return store.me().role === 'gm' || c.view === 'sheet';
  }

  return {
    canEdit,
    find(charId, cell) {
      const c = sheetOf(charId);
      if (!c) return -1;
      return barCells(c).findIndex((x) => x !== null && sameCell(x, cell));
    },
    add(charId, cell, at) {
      const c = sheetOf(charId);
      if (!c || !canEdit(charId)) return false;
      const name = cellInfo(c, cell, deps()).name;
      const plan = addPlan(barCells(c), cell, grid.shownCols(), grid.rows(), at);
      if (!plan.ok) {
        o.toast(plan.why === 'dup' ? t`${name}: уже на панели` : t('Нет пустых ячеек: растяните панель'));
        return false;
      }
      if (plan.rows > grid.rows()) grid.set(plan.rows, grid.cols());
      send(c, [{ at: plan.at, cell }]);
      // a phone shows no cells: say where to look for it
      o.toast(isPhone() ? t`${name}: на панели, ячейка ${plan.at + 1}. Ячейки видны на компьютере и планшете` : t`${name}: на панели, ячейка ${plan.at + 1}`);
      return true;
    },
    remove(charId, at) {
      const c = sheetOf(charId);
      if (c && canEdit(charId) && barCells(c)[at]) send(c, [{ at, cell: null }]);
    },
    swap(charId, from, to) {
      const c = sheetOf(charId);
      if (!c || !canEdit(charId) || from === to) return;
      const cells = barCells(c);
      send(c, [{ at: from, cell: cells[to] ?? null }, { at: to, cell: cells[from] ?? null }]);
    },
    deps,
  };
}
