// A thing of one inventory handed over to another character: one step over both sheets, so it is never on neither and
// never on both. It goes back the same way, as far as the receiver still has it: a gift of the GM's by his Ctrl+Z (undo.ts),
// a player's by the button at its line of the GM's journal (handlers/journal.ts). No hand of a player hides from the GM what he read.
// No sockets, no files.

import { fitBar, MAX_CELLS, placeCell } from '../shared/bar.ts';
import { nameKey } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import { deepEqual } from '../shared/merge.ts';
import type { BarCell, Character, Id, Item } from '../shared/model.ts';
import { madeOf } from '../shared/objects/traits/jjk/read.ts';
import type { ErrCode, Requests, SheetOp, UndoLeft } from '../shared/protocol.ts';
import { invVis, itemVis } from '../shared/sheet.ts';
import { applySheetOps } from '../shared/sheet-ops.ts';
import type { SheetWho } from '../shared/sheet-ops.ts';
import { gmOnlyIn, owns } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import { emptyTouched, fitRecords, seesChar, sheetFull } from './ops.ts';
import type { OpEnv, OpResult, Touched } from './ops.ts';
import type { World } from './world.ts';

/** What was handed over: enough to take it back, and to do it again. */
export interface Gift {
  from: Id; to: Id;
  /** The names both had then: a deleted character has no other. */
  names: { from: string; to: string };
  qty: number;
  /** The element of the giver's list before, and its place there. */
  item: Item; at: number;
  /** The cells of the giver's panel that went with the whole of it: they come back with it. */
  cells?: PanelCell[];
  /** The element the receiver got, or the pile of his it went into; `qty` of it is the gift. */
  got: Item;
  /** The GM read it on the giver's sheet. */
  gmRead: boolean;
}

/** A cell of a panel that used a thing of the inventory: its ability or its attack. */
export interface PanelCell { at: number; kind: 'item' | 'attack' }

/**
 * A gift as the line of the journal keeps it (journal-store.ts): of the element the receiver got only the id, the rest of it
 * follows from what was given.
 */
export type KeptGift = Omit<Gift, 'got'> & { got: Id };
export const keptGift = (g: Gift): KeptGift => ({ ...g, got: g.got.id });
export const giftOf = (k: KeptGift): Gift => ({ ...k, got: { ...k.item, id: k.got, qty: k.qty, where: 'bag', worn: false, counter: null } });

type Refused = Extract<OpResult<never>, { ok: false }>;
const no = (code: ErrCode, msg: string): Refused => ({ ok: false, code, msg });

const itemsOf = (c: Character): Item[] => c.records.inventory.items;
const withItems = (c: Character, items: Item[]): Character => ({ ...c, records: { ...c.records, inventory: { ...c.records.inventory, items } } });
const ownerKey = (c: Character): string => (c.owner === null ? '' : nameKey(c.owner));
/** Whose element a player's becomes on that sheet: its owner's, who alone reads it by default. The GM's stays the GM's. */
const authorOn = (c: Character, by: string): SheetWho => (by === '' ? null : ownerKey(c) || null);

/**
 * The thing as an element for that sheet, without an id, and its author there. Handed over it is not less to the GM than it was:
 * one he read says so of itself, also where the author on that sheet keeps his things open now and may close them later.
 * `home`: it comes back to the one who gave it, as it was; it says so if it did, or if he closed his things to the GM since.
 */
function landing(c: Character, item: Item, gmRead: boolean, home = false): { by: SheetWho; content: Omit<Item, 'id' | 'by'> } {
  const { id: _id, by: was, gmReads: said, ...content } = structuredClone(item);
  const by = authorOn(c, was);
  const says = home ? said === true || (gmRead && by !== null && invVis(c.records.inventory, by) === 'me') : gmRead;
  return { by, content: by !== null && says ? { ...content, gmReads: true } : content };
}

/** Whether a thing taken out of this stored item still stands on the table: put back, it would find no item. */
const isOut = (w: World, c: Character, item: Item): boolean => w.env.objects.some((o) => {
  const made = madeOf(o);
  return made?.char === c.id && made.item === item.id && !o.wreck;
});

/** Whether the cell uses this item: an attack of the sheet itself may have the same id. */
const usesItem = (c: Character, id: Id, x: BarCell | null | undefined): x is BarCell & PanelCell =>
  (x?.kind === 'item' || (x?.kind === 'attack' && !c.attacks.some((a) => a.id === id))) && x.id === id;

/** The sheet with `qty` less of the item: when none is left, without it and without the cells of the panel that used it. */
function less(c: Character, id: Id, qty: number): { c: Character; cells: PanelCell[] } {
  const next = withItems(c, itemsOf(c).flatMap((x) => (x.id !== id ? [x] : x.qty > qty ? [{ ...x, qty: x.qty - qty }] : [])));
  const cells = itemsOf(next).some((x) => x.id === id) ? [] : c.bar.cells.flatMap((x, at): PanelCell[] => (usesItem(c, id, x) ? [{ at, kind: x.kind }] : []));
  if (cells.length === 0) return { c: next, cells };
  return { c: { ...next, bar: fitBar(c.bar.cells.map((x) => (usesItem(c, id, x) ? null : x)), c.bar) }, cells };
}

/** The sheet with those cells again, each where it was, or on the first free place when another stands there now. */
function withCells(c: Character, id: Id, cells: readonly PanelCell[]): Character {
  let list = c.bar.cells;
  for (const { at, kind } of cells) {
    if (list.some((x) => x?.kind === kind && x.id === id)) continue;
    const free = list.indexOf(null);
    const to = !list[at] ? at : free >= 0 ? free : list.length;
    if (to < MAX_CELLS) list = placeCell(list, { kind, id }, to);
  }
  return list === c.bar.cells ? c : { ...c, bar: fitBar(list, c.bar) };
}

const applied = <T>(r: { ok: true; next: T } | { ok: false }): T | null => (r.ok ? r.next : null);

/** The pile a thing that comes goes into: one that is the same in all but the number, its author and who reads it among them. */
function pileFor(w: World, c: Character, item: Omit<Item, 'id'>): Item | null {
  return itemsOf(c).find((x) => {
    const { id: _id, ...rest } = x;
    return deepEqual({ ...rest, qty: item.qty }, item) && x.qty + item.qty <= LIMITS.qty[1] && !isOut(w, c, x);
  }) ?? null;
}

/** The sheet with the element: more of the one that is there under its id, or a new one: at `at`, back at the one who gave it, or at the end. */
function more(c: Character, item: Item, gmRead: boolean, env: OpEnv, at?: number): Character | null {
  const items = itemsOf(c);
  const there = items.find((x) => x.id === item.id);
  if (there !== undefined) {
    return there.qty + item.qty > LIMITS.qty[1] ? null : withItems(c, items.map((x) => (x === there ? { ...x, qty: x.qty + item.qty } : x)));
  }
  const { by, content } = landing(c, item, gmRead, at !== undefined);
  const r = applySheetOps(c, [{ op: 'add', list: 'items', item: { ...content, id: item.id } } as SheetOp], by, env);
  if (!r.ok) return null;
  const list = [...itemsOf(r.next)];
  const added = list.pop()!;
  list.splice(Math.min(at ?? list.length, list.length), 0, added);
  return withItems(r.next, list);
}

/**
 * Both sheets into the world, or neither: of the one it leaves, then of the one it comes to. On the disk the second goes first,
 * and until it is there the file of the first keeps `gone`, the thing that left it: a computer that stops in between loses nothing.
 * `kept` resolves when the file of the second has it.
 */
function store(w: World, env: OpEnv, was: readonly [Character, Character], next: readonly [Character, Character], who: readonly [SheetWho, SheetWho], gone: { item: Item; at: number; cells: PanelCell[] }):
{ ok: true; touched: Touched; kept: Promise<void> } | Refused {
  const fits = next.map((c, i) => fitRecords(w, c, was[i]!, who[i]!));
  for (const f of fits) if (!f.ok) return f;
  for (const [i, f] of fits.entries()) if (f.ok && f.cleared && !env.setAside?.(was[i]!)) return sheetFull();
  const touched = emptyTouched();
  const [left, came] = fits.map((f, i) => (f.ok ? f.next : next[i]!)) as [Character, Character];
  w.putChar(came);
  const kept = new Promise<void>((done) => w.putChar(left, { on: came.id, back: (c) => withCells(putBack(c, gone.item, gone.at), gone.item.id, gone.cells), kept: done }));
  for (const c of [left, came]) touched.chars.add(c.id);
  // an item's ability is known to whoever holds the item
  touched.access = true;
  return { ok: true, touched, kept };
}

/** The sheet as it was before `item` left it, for its file alone. */
function putBack(c: Character, item: Item, at: number): Character {
  const items = itemsOf(c);
  if (items.some((x) => x.id === item.id)) return withItems(c, items.map((x) => (x.id === item.id ? { ...x, qty: Math.min(x.qty + item.qty, LIMITS.qty[1]) } : x)));
  const place = Math.min(at, items.length);
  return withItems(c, [...items.slice(0, place), item, ...items.slice(place)]);
}

/**
 * A player hands over what is his to a player character he sees; the GM, any thing he sees to anybody. Whoever is not his,
 * out of his sight or not there at all is refused with the same words.
 */
export function itemGive(w: World, a: Actor, req: Requests['item:give']['req'], env: OpEnv): OpResult<{ gift: Gift; kept: Promise<void> }> {
  const gm = a.role === 'gm';
  const who: SheetWho = a.role === 'player' ? a.key : null;
  const from = w.char(req.from);
  const at = from !== undefined && (gm || owns(a, from))
    ? itemsOf(from).findIndex((x) => x.id === req.item && (itemVis(from.records.inventory, x) !== 'me' || (who !== null && x.by === who))) : -1;
  if (from === undefined || at < 0) return no('not-found', 'Такой вещи на листе нет.');
  const to = w.char(req.to);
  if (to === undefined || to.id === from.id || (!gm && (to.kind !== 'pc' || to.owner === null || !seesChar(w, a, to)))) {
    return no('not-found', 'Передать некому: такого персонажа нет.');
  }
  const item = itemsOf(from)[at]!;
  if (item.qty < req.qty) return no('conflict', `Столько уже нет, осталось: ${item.qty}.`);
  // an ability only the GM casts is not told of here either: the thing goes with it, and neither player learns
  if (!gm && item.ability !== null && !gmOnlyIn(w)(item.ability)) return no('forbidden', 'Вещь со способностью передаёт ведущий: попросите его.');
  if (!gm && item.counter !== null) return no('forbidden', 'Вещь со счётчиком передаёт ведущий: попросите его.');
  if (isOut(w, from, item)) return no('conflict', 'Эта вещь сейчас на столе: сначала верните её.');
  const gmRead = itemVis(from.records.inventory, item) !== 'me';
  const { by, content } = landing(to, item, gmRead);
  // the counter is a line of the giver's sheet and stays there
  const comes = { ...content, qty: req.qty, where: 'bag' as const, worn: false, counter: null };
  const pile = pileFor(w, to, { ...comes, by: by ?? '' });
  const added = pile !== null ? withItems(to, itemsOf(to).map((x) => (x === pile ? { ...x, qty: x.qty + req.qty } : x)))
    : applied(applySheetOps(to, [{ op: 'add', list: 'items', item: comes } as SheetOp], by, env));
  if (added === null) return no('limit', 'У получателя в инвентаре больше нет места.');
  const { c: left, cells } = less(from, item.id, req.qty);
  const r = store(w, env, [from, to], [left, added], [who, gm ? null : ownerKey(to)], { item: { ...item, qty: req.qty }, at, cells });
  if (!r.ok) return r;
  const gift: Gift = { from: from.id, to: to.id, names: { from: from.name, to: to.name }, qty: req.qty, item, at, ...(cells.length > 0 ? { cells } : {}), got: pile ?? itemsOf(added).at(-1)!, gmRead };
  return { ok: true, data: { gift, kept: r.kept }, touched: r.touched };
}

/** Whether it is that thing still, however it is called and whatever was written on it: its id alone may have come to another one. */
const sameThing = (a: Item, b: Item): boolean => (['bonuses', 'attack', 'ability'] as const).every((k) => deepEqual(a[k], b[k])) && (a.thing ?? null) === (b.thing ?? null);
const sameWords = (a: Item, b: Item): boolean => a.name === b.name && a.note === b.note && a.counter === b.counter;

export interface GiftTurned { gift: Gift | null; left: UndoLeft[]; touched: Touched; kept?: Promise<void> }

/**
 * The gift taken back, or done again: at most what the holder still has of it moves, so nothing is ever twice. The giver gets the
 * thing as he gave it: what the receiver wrote on it since is the receiver's, and comes again only with `again`.
 */
export function turnGift(w: World, g: Gift, again: boolean, env: OpEnv): GiftTurned {
  const stays = (why: UndoLeft['why'], who: string): GiftTurned => ({ gift: null, left: [{ why, who }], touched: emptyTouched() });
  const from = w.char(g.from);
  const to = w.char(g.to);
  if (from === undefined) return stays('gone', g.names.from);
  if (to === undefined) return stays('gone', g.names.to);
  const [holder, taker, id] = again ? [from, to, g.item.id] : [to, from, g.got.id];
  const held = itemsOf(holder).find((x) => x.id === id);
  if (held === undefined || held.qty < (again ? g.qty : 1)) return stays('spent', holder.name);
  if (!sameThing(held, g.item)) return stays('other', holder.name);
  if (isOut(w, holder, held)) return stays('changed', holder.name);
  const qty = Math.min(g.qty, held.qty);
  const was = again ? g.got : g.item;
  const back: Item = { ...was, qty, counter: taker.vitals.counters.some((c) => c.id === was.counter) ? was.counter : null };
  const given = more(taker, back, g.gmRead, env, again ? undefined : g.at);
  const { c: rest, cells } = less(holder, id, qty);
  const next = given === null || again ? given : withCells(given, g.item.id, g.cells ?? []);
  const r = next === null ? null : store(w, env, [holder, taker], [rest, next], [null, null],
    { item: { ...held, qty }, at: itemsOf(holder).indexOf(held), cells });
  if (r === null || !r.ok) return stays('bag', taker.name);
  const gift: Gift = { ...g, qty, ...(again ? {} : { got: { ...held, qty } }) };
  const why = again ? null : qty < g.qty ? 'less' : held.qty === qty && !sameWords(held, g.got) ? 'edited' : null;
  const left: UndoLeft[] = why === null ? [] : [{ why, who: holder.name }];
  if (!again && g.cells?.some(({ kind }) => !next!.bar.cells.some((x) => x?.kind === kind && x.id === g.item.id))) left.push({ why: 'cell', who: taker.name });
  return { gift, left, touched: r.touched, kept: r.kept };
}

/** How many of the thing the two sheets have before it goes back: `held` the one who got it, `had` the one who gave it. */
export interface GiftMark { held: number; had: number }
export function giftMark(w: World, k: KeptGift): GiftMark {
  const of = (char: Id, id: Id): number => w.char(char)?.records.inventory.items.find((x) => x.id === id)?.qty ?? 0;
  return { held: of(k.to, k.got), had: of(k.from, k.item.id) };
}
