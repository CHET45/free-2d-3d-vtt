// The counter a step spends (the price of a thing an ability brings out), as writes to the world: what it cost and what an undo gives back.

import type { Counter, Id, StepCounter, Vitals } from '../shared/model.ts';
import { counterTitle } from '../shared/spend.ts';
import type { Touched } from './ops.ts';
import type { World } from './world.ts';

/** The sheet a counter of a step lives on: a template figurine's own vitals, else the character's; null when gone. */
function vitalsOf(w: World, c: Pick<StepCounter, 'char' | 'token'>): Vitals | null {
  if (c.token !== null) return w.token(c.token)?.vitals ?? null;
  return w.char(c.char)?.vitals ?? null;
}

/** The value the counter has now; null when it, its sheet or its figurine is gone. */
export function counterNow(w: World, c: StepCounter): number | null {
  return vitalsOf(w, c)?.counters.find((x) => x.id === c.id)?.cur ?? null;
}

const withCur = (list: readonly Counter[], id: Id, cur: number): Counter[] => list.map((x) => (x.id === id ? { ...x, cur } : x));

/** Sets the counter to `cur` (clamped to 0 and its maximum); what it touched. Nothing when it is gone or already there. */
export function setCounter(w: World, c: Pick<StepCounter, 'char' | 'token' | 'id'>, cur: number, t: Touched): void {
  const v = vitalsOf(w, c);
  const was = v?.counters.find((x) => x.id === c.id);
  if (v === null || was === undefined) return;
  const value = Math.max(0, was.max === null ? cur : Math.min(was.max, cur));
  if (value === was.cur) return;
  const vitals: Vitals = { ...v, counters: withCur(v.counters, c.id, value) };
  if (c.token !== null) {
    const tok = w.token(c.token);
    if (tok === undefined) return;
    w.putToken({ ...tok, vitals });
    t.tokens.add(tok.id);
    t.chars.add(tok.char);
    return;
  }
  const ch = w.char(c.char);
  if (ch === undefined) return;
  w.putChar({ ...ch, vitals });
  t.chars.add(ch.id);
}

/** How the players' sheets call the counter `id`; its id when none has it. A creature's counters are the GM's to know. */
export const counterName = (w: World, id: Id | ''): string =>
  counterTitle(id, [...w.chars()].filter((c) => c.kind === 'pc').map((c) => c.vitals.counters)) ?? id;
