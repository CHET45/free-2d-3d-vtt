// On a phone the whole map leaves the player's own figurine a dot: the view goes to it when it first stands there. The
// flat page and the raised one alike.

import { shownToken } from '../table/state/select.ts';
import type { Table } from '../table/table.ts';

export function lookAtOwn(table: Pick<Table, 'store' | 'focusToken'>): void {
  const { store } = table;
  let there: string | null = null;
  store.on(['phase', 'tokens', 'chars', 'selection'], () => {
    if (store.phase() !== 'ready') return;
    const main = store.mainChar();
    const token = main === null ? null : shownToken(store, main);
    if (token !== null && token !== there) table.focusToken(token);
    there = token;
  });
}
