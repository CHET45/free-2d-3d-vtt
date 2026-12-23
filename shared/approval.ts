// The one fingerprint of what the GM approved: the animation, what it is aimed at and how far.

import { textTag } from './ids.ts';
import type { Ability } from './model.ts';
import { canonicalJson } from './stable-json.ts';

/**
 * A tag of fx, target and range, taken over the stored values with their keys sorted: reordering keys does not
 * change it, any other edit does, the notes on blocks included.
 */
export function abilityTag(a: Pick<Ability, 'fx' | 'target' | 'range'>): string {
  return textTag(canonicalJson({ fx: a.fx, target: a.target, range: a.range }));
}

/**
 * A workflow mark for the GM, never a gate. 'changed': approved, but fx, target or range are no longer what
 * was approved. An approval without a tag was written into the file by hand and is taken on trust.
 */
export function effectiveStatus(a: Pick<Ability, 'status' | 'approvedTag' | 'fx' | 'target' | 'range'>): 'draft' | 'approved' | 'changed' {
  if (a.status === 'draft') return 'draft';
  return a.approvedTag === undefined || a.approvedTag === abilityTag(a) ? 'approved' : 'changed';
}
