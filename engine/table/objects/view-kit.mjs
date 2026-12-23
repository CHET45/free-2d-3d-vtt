// For the page tests: an object view written with the members of version 1 (hp, hpMax, mech, state, stops, rounds, by,
// aura, cursed, memo, made, …) turned into the view the server sends — the GM gets the
// record of version 2, a player each behaviour through its `view` (shared/view.ts `viewObject`). Through the same
// migration and the same views as the server, so a fixture reads as before and a page gets exactly the new form.
// `patchedV2` and `addedV2` are what a fake server does with a request of the pages, through the server's own rule of
// behaviours (`patchedTraits`).

import { objectToV2 } from '../../../shared/objects/to-v2.ts';
import { patchedTraits, viewTraits } from '../../../shared/objects/traits/index.ts';
import { wearOf } from '../../../shared/objects/rules.ts';

const RAW = Symbol('the fixture in the members of version 1');

/**
 * The view of version 2 for a view written in the members of version 1; an absent view as it is. The fixture it came
 * from stays on it, hidden (`rawOf`), so a test can make the GM's view of the same thing.
 */
export function viewV2(old) {
  if (old.view === 'absent') return old;
  const { view, rev, wear, ...rest } = old;
  const record = objectToV2(rest, false);
  const traits = record.traits ?? {};
  let v;
  if (view === 'gm') v = { view, rev, ...record, traits, wear };
  else {
    const { traits: _all, ...base } = record;
    const seen = viewTraits(traits, { since: base.since ?? 0 });
    v = { view, rev, ...base, ...(seen === undefined ? {} : { traits: seen }), wear };
  }
  Object.defineProperty(v, RAW, { value: old, enumerable: false });
  return v;
}

/** The fixture in the members of version 1 a view of `viewV2` was made of; any other view as it is. */
export const rawOf = (v) => v[RAW] ?? v;

/** A GM view after a patch: the base members as given, the behaviours through the server's rule, the wear anew. */
export function patchedV2(o, set, now = 1) {
  const { traits, ...base } = set;
  const next = { ...o, ...base, rev: o.rev + 1 };
  if (traits !== undefined) next.traits = patchedTraits(o.traits, traits, now) ?? {};
  const hp = next.traits?.hp;
  next.wear = hp === undefined ? 0 : wearOf(hp.cur, hp.max);
  return next;
}

/** A GM view made of an old-form view `v` and the behaviours of the request that added it. */
export function addedV2(v, traits, now = 1) {
  return traits === undefined ? v : patchedV2({ ...v, rev: v.rev - 1 }, { traits }, now);
}
