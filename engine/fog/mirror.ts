// The page's copy of the scene's fog drawn by hand (shared/mask.ts), pure: the snapshot's mask, then the server's
// changes (the event `mask`) applied in order by the same `applyMaskOp` the server runs. A change the snapshot already
// holds is ignored; a change that skips a revision means this page missed one, and it asks for a new snapshot.
// It keeps the ops of the last changes too, so the painter can add the newest strokes to its picture instead of
// painting hundreds of them again.

import { applyMaskOp, copyMask, emptyMask } from '../../shared/mask.ts';
import type { MaskChange, MaskOp, MaskState, SceneMask } from '../../shared/mask.ts';

/** 'applied': the mask changed by it. 'stale': the snapshot already held it. 'gap': a change in between was missed. */
export type MaskEventResult = 'applied' | 'stale' | 'gap';

/** How many of the newest ops the mirror remembers for the painter. */
export const OPS_KEPT = 64;

export interface MaskMirror {
  mask(): SceneMask;
  /** The revision held; null when the snapshot came without a mask (a server or a replay that has none). */
  rev(): number | null;
  /** Counts every change of the mask held on this page (snapshots included): the painter's key. */
  version(): number;
  snapshot(m: MaskState | undefined): void;
  change(c: MaskChange): MaskEventResult;
  /**
   * The ops applied after version `v`, oldest first; null when a snapshot, or more than OPS_KEPT ops, lie between
   * (paint it whole again).
   */
  opsSince(v: number): MaskOp[] | null;
}

export function createMaskMirror(): MaskMirror {
  let mask: SceneMask = emptyMask();
  let rev: number | null = null;
  let version = 0;
  /** The version the log starts after: a snapshot. */
  let logFrom = 0;
  let log: Array<{ version: number; op: MaskOp }> = [];

  return {
    mask: () => mask,
    rev: () => rev,
    version: () => version,
    snapshot(m) {
      mask = m ? copyMask(m) : emptyMask();
      rev = m ? m.rev : null;
      version++;
      logFrom = version;
      log = [];
    },
    change(c) {
      if (rev !== null && c.rev <= rev) return 'stale';
      if (rev !== null && c.rev !== rev + 1) return 'gap';
      const r = applyMaskOp(mask, c.op);
      // the server took it, so it fits; a refusal here means this copy is not the server's
      if (!r.ok) return 'gap';
      mask = r.mask;
      rev = c.rev;
      version++;
      log.push({ version, op: c.op });
      if (log.length > OPS_KEPT) {
        const dropped = log.splice(0, log.length - OPS_KEPT);
        logFrom = dropped[dropped.length - 1].version;
      }
      return 'applied';
    },
    opsSince(v) {
      if (v === version) return [];
      if (v < logFrom || v > version) return null;
      return log.filter((e) => e.version > v).map((e) => e.op);
    },
  };
}
