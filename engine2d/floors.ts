// The floors of a 2D map on a page of the table (the state and the buttons: engine/floors): what the server tells of
// them.

import type { Table } from '../engine/table/table.ts';
import type { FloorsView } from '../shared/map2d.ts';
import type { App2d } from './app.ts';

/** Once per page, before what stands on the floors. */
export function attachFloors2d(table: Table<App2d>): void {
  const { ctx, store } = table;
  store.wire.on('snapshot', (s: { floors?: FloorsView }) => ctx.floors.take(s?.floors ?? null));
  store.wire.on('floors', (v: FloorsView | null) => ctx.floors.take(v));
}
