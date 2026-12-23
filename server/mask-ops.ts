// The GM's fog drawn by hand (shared/mask.ts) on the table: the request mask:set. The mask is the same for every viewer and
// goes to every screen whole in the snapshot and as its changes (the event `mask`); what it changes of the views is which
// figurines players get (shared/view.ts `tokenHidden`), so a change touches every figurine of the scene.

import { applyMaskOp, maskPoints } from '../shared/mask.ts';
import type { MaskChange, MaskOp } from '../shared/mask.ts';
import { mayEditMask } from '../shared/permissions.ts';
import type { Actor } from '../shared/view.ts';
import { emptyTouched } from './ops.ts';
import type { OpResult } from './ops.ts';
import type { World } from './world-core.ts';

/**
 * One op of the GM's: the mask after it is stored (its file soon) and `change` is what every screen is sent, null when
 * there was nothing to do; it carries the screen's `opId` back. `touched`: every figurine and object, whose views the
 * fanout judges again.
 */
export function maskSet(w: World, a: Actor, op: MaskOp, opId?: string): OpResult<{ change: MaskChange | null; actions: number; points: number }> {
  const v = mayEditMask(a);
  if (!v.ok) return { ok: false, code: v.code };
  const r = applyMaskOp(w.mask(), op);
  if (!r.ok) return { ok: false, code: r.code, msg: r.msg };
  const touched = emptyTouched();
  if (!r.changed) return { ok: true, data: { change: null, actions: r.mask.actions.length, points: maskPoints(r.mask) }, touched };
  w.setMask(r.mask);
  for (const t of w.tokens()) touched.tokens.add(t.id);
  // things and zones under it are hidden as figurines are
  const objects = new Set<string>();
  for (const o of w.objects()) objects.add(o.id);
  if (objects.size > 0) touched.objects = objects;
  return { ok: true, data: { change: { rev: w.maskRev, op, ...(opId !== undefined ? { opId } : {}) }, actions: r.mask.actions.length, points: maskPoints(r.mask) }, touched };
}
