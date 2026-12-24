// What belongs to one world of the table and what outlives it. A session started, a return to its start or an earlier
// arrangement begins the world anew: moves, hit points and conditions meant for the one before are dropped, by the
// server (`Snapshot.world`) and by a page that kept them while its link was down. Notes, things and definitions stay.

import type { CharSet, Requests, SheetOp } from './protocol.ts';

const ALWAYS: ReadonlySet<string> = new Set([
  'token:add', 'encounter:place', 'token:move', 'token:patch', 'token:remove', 'cast', 'cast:stop', 'construct', 'stash:take', 'make', 'object:set', 'turn:set', 'roll', 'roll:landed', 'undo:step',
]);

const playOp = (x: SheetOp): boolean =>
  x.op === 'rest' || x.op === 'condition' || (x.op === 'set' && (x.set.conditions !== undefined || x.set.deathSaves !== undefined));

/** Only gameplay writes belong to a world; authored notes, inventory and definitions can cross into the next. */
export function runtimeWrite(event: string, req: unknown): boolean {
  if (ALWAYS.has(event)) return true;
  return event === 'char:patch' && authoredPart((req as Requests['char:patch']['req']).set) !== (req as Requests['char:patch']['req']).set;
}

/** A change of a sheet without its gameplay: the very same object when it has none, null when nothing else is in it. */
export function authoredPart(set: CharSet): CharSet | null {
  const { vitals, counters, ops, ...rest } = set;
  const kept = {
    counters: counters?.filter((x) => !(x.op === 'set' && x.cur !== undefined)),
    ops: ops?.filter((x) => !playOp(x)),
  };
  if (vitals === undefined && kept.counters?.length === counters?.length && kept.ops?.length === ops?.length) return set;
  const out: CharSet = { ...rest };
  if (kept.counters?.length) out.counters = kept.counters;
  if (kept.ops?.length) out.ops = kept.ops;
  return Object.keys(out).length > 0 ? out : null;
}
