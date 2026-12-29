// The fight by rounds: one round counter for the table, moved on by the GM's «Следующий раунд» and
// taken back by «Назад»; players act freely. Pure: the server and the page both run it.
// Every lasting thing (conditions, lasting effects, zones) counts its rounds by the difference of two states.
// The GM may also keep an order of turns (`queue`): a list by initiative with a mark on whose turn it is. It moves the
// round counter when it runs out and changes nothing else: nothing on the table asks whose turn it is.

import { isId } from './ids.ts';
import { LIMITS } from './limits.ts';
import type { Id, TurnCut, TurnJump, TurnQueue, TurnSlot, TurnState } from './model.ts';

/** The round a table starts in, and the one a table without a counter reads as. */
export const FIRST_ROUND = 1;

/** The round of a state; a table without one is in the first. */
export function roundOf(t: TurnState | null | undefined): number {
  return t?.round ?? FIRST_ROUND;
}

/** How many cut rounds an order of turns remembers; «Назад» past them comes to the last turn of the round. */
const CUTS = 50;

/** Whom «Следующий ход» and «Назад» step over: the server says who has fallen (shared/view.ts `stepsOver`). */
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

/** The order with the turn given to `at`, as if it had walked there. */
function goesOn(q: TurnQueue, at: Id | null): TurnQueue {
  const { spent: _s, jump: _j, ...rest } = q;
  return { ...rest, at };
}

/** Whom the GM has not hidden: whose turn a player may have seen. */
export type Open = (token: Id) => boolean;

/** Those the turn walked over since the beginning of the round or its last leap, whose turn it is last. */
export function walked(q: TurnQueue): Id[] {
  const at = q.list.findIndex((s) => s.token === q.at);
  const from = q.jump === undefined ? 0 : q.list.findIndex((s) => s.token === q.jump?.to);
  // where it landed may have gone below by its initiative
  return q.list.slice(from < 0 || from > at ? at : from, at + 1).map((s) => s.token);
}

/** Those who had their turn since the beginning of the round, whose turn it is last. */
const gone = (q: TurnQueue, open: Open): Id[] => {
  const past = q.at === null ? [] : [...(q.jump?.seen ?? []), ...walked(q)].filter(open);
  return [...new Set(past.reverse())].reverse();
};

/** The order with the turn leaping to `to`. */
const leapt = (q: TurnQueue, to: Id, open: Open): TurnQueue => ({ ...goesOn(q, to), jump: { to, seen: gone(q, open) } });

/** The state with another round; an order of turns that has begun goes on from `at`. */
function atRound(t: TurnState | null | undefined, round: number, at: (q: TurnQueue) => Id | null): TurnState {
  const q = t?.queue;
  if (q === undefined) return { round };
  if (q.at === null && !q.spent) return { round, queue: q };
  const { cuts, spent: _s, jump, ...rest } = q;
  const now = roundOf(t);
  // only the rounds behind the new one stay known
  const known = (cuts ?? []).filter((c) => c.round < round && c.round !== now);
  if (round > now && (jump !== undefined || q.at !== q.list.at(-1)?.token)) known.push({ round: now, at: q.at, ...(jump ? { jump } : {}) });
  const goes = at(q);
  const cut = round < now ? cuts?.find((c) => c.round === round) : undefined;
  // the one it was cut short at has left: whoever has the turn instead did not come to it by the walk
  const leap = cut?.at === goes ? cut.jump : cut?.at && goes !== null ? { to: goes, seen: cut.jump?.seen ?? [] } : undefined;
  return { round, queue: { ...rest, at: goes, ...(goes === null && q.list.length > 0 ? { spent: true as const } : {}), ...(known.length > 0 ? { cuts: known.slice(-CUTS) } : {}), ...(leap ? { jump: leap } : {}) } };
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
export function backRound(t: TurnState | null | undefined, over?: StepOver, open: Open = () => true): TurnState | null {
  const q = t?.queue;
  if (t && q?.spent) return { ...t, queue: goesOn(q, goers(q.list, over).at(-1)?.token ?? null) };
  const i = q === undefined || q.at === null ? -1 : q.list.findIndex((s) => s.token === q.at);
  const before = q === undefined || i < 0 ? undefined : goers(q.list, over).filter((s) => q.list.indexOf(s) < i).at(-1);
  if (t && q && before) {
    const above = q.jump !== undefined && q.list.indexOf(before) < q.list.findIndex((s) => s.token === q.jump?.to);
    return { ...t, queue: above ? leapt(q, before.token, open) : { ...q, at: before.token } };
  }
  const round = roundOf(t);
  if (round > FIRST_ROUND) return atRound(t, round - 1, (o) => endOf(o, round - 1, over));
  // the first turn of all is taken back to the collecting of initiative
  return t && q && q.at !== null ? { ...t, queue: goesOn(q, null) } : null;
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

/** The last turn before the one that goes, or that one, of those that `has` knows: of those it walked over, then of those who had it before it leapt. */
const lastOf = (q: TurnQueue, has: (token: Id) => boolean): Id | null => walked(q).filter(has).at(-1) ?? q.jump?.seen.filter(has).at(-1) ?? null;

/**
 * What a step of the GM's helper goes by. `stops`: the figurines he stops at (shared/view.ts `turnStops`); `from`: the one
 * of them his page takes the step from (`turnFrom`), absent: the last that had its turn; `over`: the fallen of them.
 */
export interface SeenBy { stops: ReadonlySet<Id>; from?: Id | null; over?: StepOver; open?: Open }

/**
 * A step of the GM's helper, who does not see everybody in the order. Whoever is no stop is passed over and takes no press,
 * for he would count them by it: his page changes at every press as if they were not in the order. While one of them goes,
 * the step is from the last stop before it. The same object when there is nothing to do.
 */
export function stepSeen(t: TurnState | null, go: 'next' | 'pass' | 'back', { stops, from, over, open = () => true }: SeenBy): TurnState | null {
  const q = t?.queue;
  const has = (id: Id): boolean => stops.has(id);
  const known = q?.list.filter((s) => has(s.token)) ?? [];
  const up = goers(known, over).map((s) => s.token);
  const order = known.map((s) => s.token);
  const at = !q || q.at === null ? null : from === undefined ? lastOf(q, has) : from;
  const i = at === null ? -1 : order.indexOf(at);
  const place = (id: Id | undefined): number => q?.list.findIndex((s) => s.token === id) ?? -1;
  /** The turn at `id`: walked there, but above the place of a leap it is a leap itself. */
  const put = (id: Id): TurnState => {
    const { spent: _s, ...rest } = q!;
    return { ...t!, queue: q!.jump !== undefined && place(id) < place(q!.jump.to) ? leapt(q!, id, open) : { ...rest, at: id } };
  };
  const onward = (): TurnState => {
    const n = nextRound(t, over);
    return n === t || n.queue === undefined || n.queue.at === null || up.length === 0 ? n : { ...n, queue: { ...n.queue, at: up[0] } };
  };
  if (go !== 'back') {
    const next = up.find((id) => order.indexOf(id) > i);
    return go === 'pass' && t && q && !q.spent && next !== undefined ? put(next) : onward();
  }
  if (!t || !q) return backRound(t) ?? t;
  if (up.length > 0 && q.spent) return put(up[up.length - 1]);
  const before = up.filter((id) => order.indexOf(id) < i).at(-1);
  if (before !== undefined) return put(before);
  const round = roundOf(t);
  if (round === FIRST_ROUND) return i < 0 ? t : { ...t, queue: goesOn(q, null) };
  return atRound(t, round - 1, (o) => {
    const end = endOf(o, round - 1, over);
    const { jump: _j, ...plain } = o;
    const cut = o.cuts?.find((c) => c.round === round - 1 && c.at === end)?.jump;
    return known.length === 0 || (end !== null && has(end)) ? end : lastOf({ ...plain, at: end, ...(cut ? { jump: cut } : {}) }, (id) => up.includes(id));
  });
}

/**
 * Changes the list of the order; the same object when `change` gives the same list, or there is no order. Whom the turn
 * walked over is read off the list, so where the change gives other ones the turn stands as after a leap, in the rounds cut
 * short too: nobody is taken to have gone, or not to have, for a number of initiative.
 */
function relist(t: TurnState | null, change: (list: TurnSlot[]) => TurnSlot[], open: Open = () => true): TurnState | null {
  const q = t?.queue;
  if (!t || !q) return t;
  const list = change(q.list);
  if (list === q.list) return t;
  const order = sorted(list);
  const held = <T extends { at: Id | null; jump?: TurnJump }>(x: T): T => {
    const was: TurnQueue = { at: x.at, list: q.list, ...(x.jump ? { jump: x.jump } : {}) };
    return x.at === null || walked({ ...was, list: order }).join() === walked(was).join() ? x : { ...x, jump: { to: x.at, seen: gone(was, open) } };
  };
  const cuts = (q.cuts ?? []).map(held);
  // the round before ran to the end of the list as it was: kept too where the new list ends or goes another way
  const last = q.list.at(-1)?.token;
  const before = roundOf(t) - 1;
  if (last !== undefined && before >= FIRST_ROUND && (q.at !== null || q.spent) && !cuts.some((c) => c.round === before)) {
    const whole: TurnCut = held({ round: before, at: last });
    if (whole.jump || order.at(-1)?.token !== last) cuts.push(whole);
  }
  return { ...t, queue: { ...held(q), list: order, ...(cuts.length > 0 ? { cuts: cuts.slice(-CUTS) } : {}) } };
}

/** The turn given to `token` by hand, wherever it stands in the order. */
export function turnAt(t: TurnState | null, token: Id, open: Open = () => true): TurnState | null {
  const q = t?.queue;
  return !t || !q || q.at === token || !q.list.some((s) => s.token === token) ? t : { ...t, queue: leapt(q, token, open) };
}

export function joinQueue(t: TurnState | null, tokens: readonly Id[], open?: Open): TurnState | null {
  return relist(t, (list) => {
    const more = [...new Set(tokens)].filter((id) => !list.some((s) => s.token === id));
    return more.length === 0 ? list : [...list, ...more.map((token) => ({ token, init: null }))];
  }, open);
}

export function setInitiative(t: TurnState | null, token: Id, init: number | null, open?: Open): TurnState | null {
  const n = init === null ? null : initiativeOf(init);
  return relist(t, (list) => (list.some((s) => s.token === token && s.init !== n) ? list.map((s) => (s.token === token ? { token, init: n } : s)) : list), open);
}

/** A figurine back in the order at the place it had in `was`: after the one it followed there, by its initiative. */
export function rejoinQueue(t: TurnState | null, was: TurnQueue, token: Id, open?: Open): TurnState | null {
  return relist(t, (list) => {
    const i = was.list.findIndex((s) => s.token === token);
    if (i < 0 || list.some((s) => s.token === token)) return list;
    const before = was.list.slice(0, i).reverse().find((s) => list.some((x) => x.token === s.token));
    const at = before === undefined ? 0 : list.findIndex((s) => s.token === before.token) + 1;
    return [...list.slice(0, at), was.list[i], ...list.slice(at)];
  }, open);
}

/** The figurine leaves the order; its turn goes to the one after it. After the last of the list nobody goes (`spent`): the one before it had its turn. */
export function leaveQueue(t: TurnState | null, token: Id): TurnState | null {
  const q = t?.queue;
  const i = q?.list.findIndex((s) => s.token === token) ?? -1;
  if (!t || !q || i < 0) return t;
  const list = q.list.filter((s) => s.token !== token);
  if (list.length === 0) return { ...t, queue: { ...goesOn(q, null), list } };
  const next = list[i]?.token ?? null;
  const on: TurnQueue = { ...q, list, ...(q.jump?.to === token && next !== null ? { jump: { ...q.jump, to: next } } : {}) };
  if (q.at !== token) return { ...t, queue: on };
  return { ...t, queue: next === null ? { ...goesOn(on, null), spent: true } : { ...on, at: next } };
}

function readJump(raw: unknown): TurnJump | null {
  const { to, seen } = (typeof raw === 'object' && raw !== null ? raw : {}) as { to?: unknown; seen?: unknown };
  return isId(to) && Array.isArray(seen) ? { to, seen: [...new Set((seen as unknown[]).filter(isId))].slice(-LIMITS.tokens) } : null;
}

/** A stored order of turns; a slot that does not read, or names a figurine twice, is left out. */
function readQueue(raw: unknown): TurnQueue | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { at, spent, list, cuts, jump } = raw as { at?: unknown; spent?: unknown; list?: unknown; cuts?: unknown; jump?: unknown };
  if (!Array.isArray(list)) return null;
  const slots = new Map<Id, TurnSlot>();
  for (const s of list as unknown[]) {
    const { token, init } = (typeof s === 'object' && s !== null ? s : {}) as { token?: unknown; init?: unknown };
    if (!isId(token) || slots.has(token) || slots.size >= LIMITS.tokens) continue;
    slots.set(token, { token, init: typeof init === 'number' && Number.isFinite(init) ? initiativeOf(init) : null });
  }
  const known = new Map<number, TurnCut>();
  for (const c of Array.isArray(cuts) ? (cuts as unknown[]) : []) {
    const { round, at: token, jump: then } = (typeof c === 'object' && c !== null ? c : {}) as { round?: unknown; at?: unknown; jump?: unknown };
    const leap = readJump(then);
    if (Number.isInteger(round) && (token === null || (isId(token) && slots.has(token)))) known.set(round as number, { round: round as number, at: token, ...(leap ? { jump: leap } : {}) });
  }
  const goes = isId(at) && slots.has(at) ? at : null;
  const leap = goes === null ? null : readJump(jump);
  return {
    at: goes, ...(at === null && spent === true && slots.size > 0 ? { spent } : {}), list: sorted([...slots.values()]),
    ...(known.size > 0 ? { cuts: [...known.values()].slice(-CUTS) } : {}), ...(leap ? { jump: leap } : {}),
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
