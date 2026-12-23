// The player's screen goes where his figurine goes, to another floor of the map; the flat page and the raised one alike.

import type { Vec3 } from '../../shared/model.ts';
import type { TokenView } from '../../shared/view.ts';
import { shownToken } from '../table/state/select.ts';
import type { TableStore } from '../table/state/store.ts';
import type { Table } from '../table/table.ts';
import type { Floors } from './core.ts';

/** The figurine a player has in mind: the selected one of his own, else his character's. */
export function ownFigurine(store: TableStore): TokenView | undefined {
  const main = store.mainChar();
  const sel = store.selection();
  const id = sel !== null && store.charOf(sel)?.view === 'sheet' ? sel : main === null ? null : shownToken(store, main);
  return id === null ? undefined : store.token(id);
}

/** The player's screen follows his figurine, the selected one of several, to another floor; on the floor it is on he looks where he likes. `look`: to the figurine that came to another floor. */
export function followOwn(table: Pick<Table, 'store'>, floors: Floors, look: (p: Vec3) => void): void {
  const { store } = table;
  let on: string | null | undefined;
  const follow = (): void => {
    if (store.phase() !== 'ready') return;
    const token = ownFigurine(store);
    if (!token) {
      on = undefined;
      return;
    }
    const i = floors.of(token.p[1]);
    const floor = floors.list()[i].id;
    if (floor === on) return;
    const came = on !== undefined && floors.at() !== i;
    on = floor;
    floors.show(i);
    if (came) look(token.p);
  };
  store.on(['phase', 'tokens', 'moves', 'chars', 'selection'], follow);
  floors.onChange(follow);
}
