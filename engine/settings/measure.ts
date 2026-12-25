// How this page measures a move (shared/diagonal.ts): the campaign's rule on a flat map with cells, drawn flat or raised;
// the straight line anywhere else. One per page, as its table is: the ruler of either view is made before the table is.

import { STRAIGHT } from '../../shared/diagonal.ts';
import type { Measure } from '../../shared/diagonal.ts';
import type { MapGrid } from '../../shared/map2d.ts';
import type { TableStore } from '../table/state/store.ts';

let now = STRAIGHT;
export const measureNow = (): Measure => now;

/** Follows the campaign's rule on a map that shows its cells or puts figurines into them. `changed`: what is measured now is to be drawn again. */
export function followMeasure(store: Pick<TableStore, 'campaign' | 'on'>, grid: Pick<MapGrid, 'step' | 'show' | 'snap'>, changed: () => void = () => {}): () => void {
  const read = (): void => {
    now = grid.show || grid.snap ? { rule: store.campaign().diagonal ?? 'straight', step: grid.step } : STRAIGHT;
    changed();
  };
  const off = store.on('campaign', read);
  read();
  return () => {
    off();
    now = STRAIGHT;
  };
}
