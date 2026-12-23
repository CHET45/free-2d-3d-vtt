// The behaviours of the JJK rules pack: «заряжен» (`jjk.cursed`:
// an ability may swap places with it), the memory of the hands a thing went through (`jjk.memo`, the Core) and a thing «Созидание»
// made or a stash gave out (`jjk.made`). All three are public: every page shows them.

import type { ObjectMade, ObjectMemo } from '../../../model.ts';
import { entityId, int, readObject } from '../../../validate/common.ts';
import { MEMO_SHAPE } from '../../../validate/object-parts.ts';
import type { TraitDef } from '../types.ts';

/** What «Созидание» may ask for a thing (shared/objects/traits/jjk/construct.ts re-exports it; here so that the registry of
 * behaviours imports no rules module, which would close a cycle through shared/stable-json.ts). */
export const MADE_COST: readonly [number, number] = [1, 30];

type Empty = Record<string, never>;
const shapeOrThing = (body: { kind: string; frame?: unknown }) => body.kind === 'shape' || (body.kind === 'piece' && body.frame === undefined);

export const JJK_CURSED: TraitDef<Empty> = {
  id: 'jjk.cursed',
  fits: shapeOrThing,
  read: (v, path, out) => readObject<Empty>(v, path, out, {}, 'request'),
  order: { keys: [], inline: true },
  fresh: () => ({}),
  view: () => ({}),
};

export const JJK_MEMO: TraitDef<ObjectMemo> = {
  id: 'jjk.memo',
  fits: shapeOrThing,
  read: (v, path, out) => readObject(v, path, out, MEMO_SHAPE(), 'request'),
  order: { keys: ['marks', 'past'], inline: true },
  fresh: (m) => ({ marks: m.marks, past: [...m.past] }),
  view: (m) => ({ marks: m.marks, past: [...m.past] }),
};

export const JJK_MADE: TraitDef<ObjectMade> = {
  id: 'jjk.made',
  // «Созидание» makes only figures
  fits: (body) => body.kind === 'shape',
  // a thing taken out of a stash (`item`) costs nothing
  read: (v, path, out) => readObject<ObjectMade>(v, path, out, {
    char: { read: entityId }, cost: { read: int([0, MADE_COST[1]]) }, item: { read: entityId, optional: true },
  }, 'request'),
  order: { keys: ['char', 'cost', 'item'], inline: true },
  fresh: (m) => ({ char: m.char, cost: m.cost, ...(m.item === undefined ? {} : { item: m.item }) }),
  view: (m) => JJK_MADE.fresh(m, 0),
};

/** The behaviours of the pack, in the order the registry lists them (shared/objects/traits/index.ts joins them by one line). */
export const JJK_TRAITS: ReadonlyArray<TraitDef<unknown>> = [JJK_CURSED, JJK_MEMO, JJK_MADE] as ReadonlyArray<TraitDef<unknown>> as never;
/** Their ids. */
export const JJK_TRAIT_IDS: readonly string[] = JJK_TRAITS.map((t) => t.id);
