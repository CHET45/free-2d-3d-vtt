// The names on the GM's list of personal links, kept for the parts that offer a player by name. The list comes only to the
// GM (snapshot.players and the event 'players'), so a part mounted later than the snapshot asks here instead of the wire.

import type { PlayerKey } from '../../../shared/model.ts';
import type { Snapshot } from '../../../shared/protocol.ts';
import type { Table } from '../../table/table.ts';

const lists = new WeakMap<object, readonly string[]>();

/** Starts keeping the list of this table; called once, before the first snapshot. */
export function watchListedPlayers(table: Table): void {
  const { store } = table;
  const keep = (list: readonly PlayerKey[]): void => { lists.set(store, list.map((k) => k.name)); };
  store.wire.on('snapshot', (s: Snapshot) => keep(s.players ?? []));
  store.wire.on('players', keep);
}

/** The names on the list of personal links, in its order; empty before the list came. */
export const listedPlayers = (table: Table): readonly string[] => lists.get(table.store) ?? [];
