// «Хиты»: hit points, their maximum, durability, and whether 0 breaks it. A player sees only
// the wear (shared/view.ts `wearOf`), never the numbers.

import type { HpTrait } from '../../model.ts';
import { LIMITS } from '../../limits.ts';
import { clampedInt, int, oneOf, readObject } from '../../validate/common.ts';
import type { Read } from '../../validate/common.ts';
import type { TraitDef } from './types.ts';

const read: Read<HpTrait> = (v, path, out) => {
  const h = readObject<{ cur?: number; max: number; tough?: number; at0?: 'break' | 'stay' }>(v, path, out, {
    cur: { read: clampedInt(LIMITS.hp), optional: true },
    max: { read: clampedInt(LIMITS.hpMax) },
    tough: { read: int(LIMITS.tough), optional: true },
    at0: { read: oneOf('break', 'stay'), optional: true },
  }, 'request');
  if (h === undefined) return undefined;
  return { cur: h.cur ?? h.max, max: h.max, tough: h.tough ?? 0, at0: h.at0 ?? (h.max > 0 ? 'break' : 'stay') };
};

export const HP: TraitDef<HpTrait> = {
  id: 'hp',
  // every body: a wall of a room breaks too (a breach)
  fits: () => true,
  read,
  order: { keys: ['cur', 'max', 'tough', 'at0'], inline: true },
  fresh: (c) => ({ cur: c.cur, max: c.max, tough: c.tough, at0: c.at0 }),
  // the wear is a member of the view of its own (shared/view.ts)
  view: () => undefined,
};
