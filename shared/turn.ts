// The fight by rounds: one round counter for the table, moved on by the GM's «Следующий раунд» and
// taken back by «Назад»; players act freely. Pure: the server and the page both run it.
// Every lasting thing (conditions, lasting effects, zones) counts its rounds by the difference of two states.
// The GM may also keep an order of turns (`queue`): a list by initiative with a mark on whose turn it is. It moves the
// round counter when it runs out and changes nothing else: nothing on the table asks whose turn it is.

import { isId } from './ids.ts';
import { LIMITS } from './limits.ts';
import type { Id, TurnCut, TurnQueue, TurnSlot, TurnState } from './model.ts';

/** The round a table starts in, and the one a table without a counter reads as. */
export const FIRST_ROUND = 1;

/** The round of a state; a table without one is in the first. */
export function roundOf(t: TurnState | null | undefined): number {
  return t?.round ?? FIRST_ROUND;
}

/** How many cut rounds an order of turns remembers; «Назад» past them comes to the last turn of the round. */
const CUTS = 50;

/** Whom «Следующий ход» and «Назад» step over: the server says who has fallen (server/ops.ts `stepsOver`). */
export type StepOver = (token: Id) => boolean;

/** Those of the list who get a turn; the whole of it when nobody else is left. */
function goers(list: readonly TurnSlot[], over: StepOver | undefined): readonly TurnSlot[] {
  const up = over === undefined ? list : list.filter((s) => !over(s.token));
  return up.length === 0 ? list : up;
}

/** Whose turn it was when `round` ended: the one it was cut short at, null when nobody's, else the last of the list. */
function endOf(q: TurnQueue, round: number, over?: StepOver): Id | null {
  const cut = q.cuts?.find((c) => c.round === round);
  if (cut?.at === null) return null;
  return cut !== undefined && q.list.some((s) => s.token === cut.at) ? cut.at : (goers(q.list, over).at(-1)?.token ?? null);
}

/** The order with the turn given to `at`. */
function goesOn(q: TurnQueue, at: Id | null): TurnQueue {
  const { spent: _s, ...rest } = q;
  return { ...rest, at };
}

/** The state with another round; an order of turns that has begun goes on from `at`. */
function atRound(t: TurnState | null | undefined, round: number, at: (q: TurnQueue) => Id | null): TurnState {
  const q = t?.queue;
  if (q === undefined) return { round };
  if (q.at === null && !q.spent) return { round, queue: q };
  const { cuts, spent: _s, ...rest } = q;
  const now = roundOf(t);
  // only the rounds behind the new one stay known
  const known = (cuts ?? []).filter((c) => c.round < round && c.round !== now);
  if (round > now && q.at !== q.list.at(-1)?.token) known.push({ round: now, at: q.at });
  const goes = at(q);
  return { round, queue: { ...rest, at: goes, ...(goes === null && q.list.length > 0 ? { spent: true as const } : {}), ...(known.length > 0 ? { cuts: known.slice(-CUTS) } : {}) } };
}

/** «Закончить бой»: the first round again and no order of turns. The same object when neither was begun. */
export function endFight(t: TurnState | null): TurnState | null {
  return roundOf(t) === FIRST_ROUND && t?.queue === undefined ? t : { round: FIRST_ROUND, over: true };
}

/**
 * «Следующий раунд»: the counter one up (at most the top of LIMITS.rounds); the same object at the top. An order of turns
 * that has begun starts over from its first.
 */
export function nextRound(t: TurnState | null | undefined, over?: StepOver): TurnState {
  const round = Math.min(LIMITS.rounds[1], roundOf(t) + 1);
  const first = goers(t?.queue?.list ?? [], over)[0]?.token ?? null;
  if (t && t.round === round && (t.queue === undefined || (t.queue.at === null && !t.queue.spent) || t.queue.at === first)) return t;
  return atRound(t, round, () => first);
}

/**
 * «Назад»: the turn before this one; without an order of turns, or from its first, the counter one down, to the turn
 * the round before ended at: its last, or the one «Следующий раунд» cut it short at. null in the first round with nothing to
 * take back.
 */
export function backRound(t: TurnState | null | undefined, over?: StepOver): TurnState | null {
  const q = t?.queue;
  if (t && q?.spent) return { ...t, queue: goesOn(q, goers(q.list, over).at(-1)?.token ?? null) };
  const i = q === undefined || q.at === null ? -1 : q.list.findIndex((s) => s.token === q.at);
  const before = q === undefined || i < 0 ? undefined : goers(q.list, over).filter((s) => q.list.indexOf(s) < i).at(-1);
  if (t && q && before) return { ...t, queue: { ...q, at: before.token } };
  const round = roundOf(t);
  if (round > FIRST_ROUND) return atRound(t, round - 1, (o) => endOf(o, round - 1, over));
  // the first turn of all is taken back to the collecting of initiative
  return t && q && q.at !== null ? { ...t, queue: { ...q, at: null } } : null;
}

// ── The order of turns ───────────────────────────────────────────────────────

/** The highest initiative first, those without a number last; those who are equal stay as they stood. */
const sorted = (list: readonly TurnSlot[]): TurnSlot[] =>
  [...list].sort((a, b) => (a.init === null ? (b.init === null ? 0 : 1) : b.init === null ? -1 : b.init - a.init));

/** A number of the order: within LIMITS.initiative, to hundredths. */
export const initiativeOf = (n: number): number => Math.round(Math.min(LIMITS.initiative[1], Math.max(LIMITS.initiative[0], n)) * 100) / 100;

/** Switches the order of turns on with `tokens` in it, or off. The same object when it is so already. */
export function queueOn(t: TurnState | null, on: boolean, tokens: readonly Id[]): TurnState | null {
  if (on === (t?.queue !== undefined)) return t;
  const round = roundOf(t);
  return on ? { round, queue: { at: null, list: tokens.map((token) => ({ token, init: null })) } } : { round };
}

/** «Следующий ход»: the first turn, the next one, or after the last the next round. Without anybody in the list: the next round. */
export function passTurn(t: TurnState | null, over?: StepOver): TurnState {
  const q = t?.queue;
  if (!t || !q || q.list.length === 0 || q.spent) return nextRound(t, over);
  const i = q.at === null ? -1 : q.list.findIndex((s) => s.token === q.at);
  const next = goers(q.list, over).find((s) => q.list.indexOf(s) > i);
  return next ? { ...t, queue: { ...q, at: next.token } } : nextRound(t, over);
}

/** Changes the list of the order; the same object when `change` gives the same list, or there is no order. */
function relist(t: TurnState | null, change: (list: TurnSlot[]) => TurnSlot[]): TurnState | null {
  const q = t?.queue;
  if (!t || !q) return t;
  const list = change(q.list);
  return list === q.list ? t : { ...t, queue: { ...q, list: sorted(list) } };
}

export function turnAt(t: TurnState | null, token: Id): TurnState | null {
  const q = t?.queue;
  return !t || !q || q.at === token || !q.list.some((s) => s.token === token) ? t : { ...t, queue: goesOn(q, token) };
}

export function joinQueue(t: TurnState | null, tokens: readonly Id[]): TurnState | null {
  return relist(t, (list) => {
    const more = [...new Set(tokens)].filter((id) => !list.some((s) => s.token === id));
    return more.length === 0 ? list : [...list, ...more.map((token) => ({ token, init: null }))];
  });
}

export function setInitiative(t: TurnState | null, token: Id, init: number | null): TurnState | null {
  const n = init === null ? null : initiativeOf(init);
  return relist(t, (list) => (list.some((s) => s.token === token && s.init !== n) ? list.map((s) => (s.token === token ? { token, init: n } : s)) : list));
}

/** A figurine back in the order at the place it had in `was`: after the one it followed there, by its initiative. */
export function rejoinQueue(t: TurnState | null, was: TurnQueue, token: Id): TurnState | null {
  return relist(t, (list) => {
    const i = was.list.findIndex((s) => s.token === token);
    if (i < 0 || list.some((s) => s.token === token)) return list;
    const before = was.list.slice(0, i).reverse().find((s) => list.some((x) => x.token === s.token));
    const at = before === undefined ? 0 : list.findIndex((s) => s.token === before.token) + 1;
    return [...list.slice(0, at), was.list[i], ...list.slice(at)];
  });
}

/** The figurine leaves the order; its turn goes to the one after it. After the last of the list nobody goes (`spent`): the one before it had its turn. */
export function leaveQueue(t: TurnState | null, token: Id): TurnState | null {
  const q = t?.queue;
  const i = q?.list.findIndex((s) => s.token === token) ?? -1;
  if (!t || !q || i < 0) return t;
  const list = q.list.filter((s) => s.token !== token);
  if (list.length === 0) return { ...t, queue: { ...goesOn(q, null), list } };
  if (q.at !== token) return { ...t, queue: { ...q, list } };
  const next = list[i]?.token ?? null;
  return { ...t, queue: { ...q, at: next, ...(next === null ? { spent: true as const } : {}), list } };
}

/** A stored order of turns; a slot that does not read, or names a figurine twice, is left out. */
function readQueue(raw: unknown): TurnQueue | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { at, spent, list, cuts } = raw as { at?: unknown; spent?: unknown; list?: unknown; cuts?: unknown };
  if (!Array.isArray(list)) return null;
  const slots = new Map<Id, TurnSlot>();
  for (const s of list as unknown[]) {
    const { token, init } = (typeof s === 'object' && s !== null ? s : {}) as { token?: unknown; init?: unknown };
    if (!isId(token) || slots.has(token) || slots.size >= LIMITS.tokens) continue;
    slots.set(token, { token, init: typeof init === 'number' && Number.isFinite(init) ? initiativeOf(init) : null });
  }
  const known = new Map<number, TurnCut>();
  for (const c of Array.isArray(cuts) ? (cuts as unknown[]) : []) {
    const { round, at: token } = (typeof c === 'object' && c !== null ? c : {}) as { round?: unknown; at?: unknown };
    if (Number.isInteger(round) && (token === null || (isId(token) && slots.has(token)))) known.set(round as number, { round: round as number, at: token });
  }
  return {
    at: isId(at) && slots.has(at) ? at : null, ...(at === null && spent === true && slots.size > 0 ? { spent } : {}), list: sorted([...slots.values()]),
    ...(known.size > 0 ? { cuts: [...known.values()].slice(-CUTS) } : {}),
  };
}

/** Rounds between two states of the table; negative when it went back. */
export function roundsPassed(before: TurnState | null | undefined, after: TurnState | null | undefined): number {
  return roundOf(after) - roundOf(before);
}

/**
 * A stored counter, or a file of the old fight by turns (`{ round, seq, active, order, undo }`): its round, at least the
 * first. null when there is no round to read.
 */
export function readRound(raw: unknown): TurnState | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = (raw as { round?: unknown }).round;
  if (typeof r !== 'number' || !Number.isFinite(r)) return null;
  const queue = readQueue((raw as { queue?: unknown }).queue);
  const round = Math.min(LIMITS.rounds[1], Math.max(FIRST_ROUND, Math.round(r)));
  const over = round === FIRST_ROUND && queue === null && (raw as { over?: unknown }).over === true;
  return { round, ...(queue === null ? {} : { queue }), ...(over ? { over } : {}) };
}
