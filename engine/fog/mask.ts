// The fog drawn by hand on a page of a 2D map, flat or raised: the page's copy of the mask (mirror.ts) kept by the
// snapshot and the server's changes. A change this page missed asks for a new snapshot.

import { maskTester } from '../../shared/mask.ts';
import type { MaskChange, MaskState } from '../../shared/mask.ts';
import type { Table } from '../table/table.ts';
import { createMaskMirror, type MaskMirror } from './mirror.ts';

/** A missed change asks for a new snapshot at most this often, ms. */
const RESYNC_MS = 4_000;

export interface MapMask {
  readonly mirror: MaskMirror;
  /** Whether the mask closes a point of the map. */
  closed(x: number, z: number): boolean;
  dispose(): void;
}

/** @param o.changed after every change of the mask held; `opId` of the event that brought one. `resync`: a new snapshot (a reconnect). */
export function keepMask(table: Pick<Table, 'store'>, o: { changed(opId?: string): void; resync(): void }): MapMask {
  const { wire } = table.store;
  const mirror = createMaskMirror();
  let live = true;
  let resyncAt = -Infinity;
  let tester: { version: number; closed: (x: number, z: number) => boolean } | null = null;
  wire.on('snapshot', (s: { mask?: MaskState }) => {
    if (!live) return;
    mirror.snapshot(s?.mask);
    o.changed();
  });
  wire.on('mask', (c: MaskChange) => {
    if (!live || typeof c?.rev !== 'number' || typeof c.op !== 'object' || c.op === null) return;
    const r = mirror.change(c);
    if (r === 'applied') {
      o.changed(typeof c.opId === 'string' ? c.opId : undefined);
    } else if (r === 'gap') {
      // a change was missed: this copy is not the server's any more, and only a snapshot tells it whole
      const now = performance.now();
      if (now - resyncAt < RESYNC_MS) return;
      resyncAt = now;
      console.warn('fog: a change of the mask was missed, asking for a snapshot', mirror.rev(), c.rev);
      o.resync();
    }
  });
  return {
    mirror,
    closed(x, z) {
      if (!tester || tester.version !== mirror.version()) tester = { version: mirror.version(), closed: maskTester(mirror.mask()) };
      return tester.closed(x, z);
    },
    dispose: () => void (live = false),
  };
}
