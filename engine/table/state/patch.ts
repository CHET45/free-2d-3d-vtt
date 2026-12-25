// The page's version of the server's transitions, over views: an edit shows at once, before the server answers.
// Pure: no DOM, no three.js. Nothing here writes to what it is given; a look is passed on as one value.

import type { Counter, Id, Vitals } from '../../../shared/model.ts';
import type { CharPatch, CharSet, CounterOp, SheetOp, TextEdit, TokenPatchReq, VitalsSet } from '../../../shared/protocol.ts';
import { nameKey } from '../../../shared/ids.ts';
import { compactConditionSteps, withCondition } from '../../../shared/conditions.ts';
import { applySheetOps, sheetOpsClass } from '../../../shared/sheet-ops.ts';
import type { CharCard, CharGm, CharSheet, CharView, TokenView } from '../../../shared/view.ts';
import type { Lane } from './outbox.ts';

/** What the UI hands to the store: as CharSet, but texts are plain strings and counters are never added here. */
export type CharEdit = Omit<CharSet, 'notes' | 'gmNotes'> & { notes?: string; gmNotes?: string };
/** States and acts are not edits of the sheet: they go out at once and wait for the server's stamp (`store.rigToken`). */
export type TokenEdit = Omit<TokenPatchReq, 'id' | 'states' | 'act'>;
/** The part both a character and a template token accept. */
export type VitalsEdit = { vitals?: VitalsSet; counters?: CounterOp[] };

type SetOp = Extract<CounterOp, { op: 'set' }>;

/** The members that carry a value. A key that is present but undefined says nothing: it would erase what it meets in a merge. */
function defined<T extends object>(o: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(o) as Array<keyof T>) {
    if (o[key] !== undefined) out[key] = o[key];
  }
  return out;
}

const isEmpty = (o: object): boolean => Object.keys(o).length === 0;

function copyOp(op: CounterOp): CounterOp {
  return op.op === 'order' ? { op: 'order', ids: [...op.ids] } : (defined(op) as CounterOp);
}

// ── split ───────────────────────────────────────────────────────────────────

/** The part of vitals and counters a sheet lock leaves open (`play`), and the part it closes (`sheet`). */
function splitVitals(p: VitalsEdit): { play: VitalsEdit; sheet: VitalsEdit } {
  const play: VitalsEdit = {};
  const sheet: VitalsEdit = {};
  if (p.vitals) {
    const { hpMax, ...current } = defined(p.vitals);
    if (!isEmpty(current)) play.vitals = current;
    if (hpMax !== undefined) sheet.vitals = { hpMax };
  }
  const values: CounterOp[] = [];
  const structure: CounterOp[] = [];
  for (const op of p.counters ?? []) {
    if (op.op !== 'set') {
      structure.push(copyOp(op));
      continue;
    }
    const { cur, ...rest } = defined(op) as SetOp;
    if (cur !== undefined) values.push({ op: 'set', id: op.id, cur });
    // more than `op` and `id`: a name or a maximum
    if (Object.keys(rest).length > 2) structure.push(rest);
  }
  if (values.length) play.counters = values;
  if (structure.length) sheet.counters = structure;
  return { play, sheet };
}

function lanes<P extends object>(parts: Record<Lane, P>): Partial<Record<Lane, P>> {
  const out: Partial<Record<Lane, P>> = {};
  for (const lane of Object.keys(parts) as Lane[]) {
    if (!isEmpty(parts[lane])) out[lane] = parts[lane];
  }
  return out;
}

/**
 * The ops of the sheet of version 2 travel together, so that an element added and then changed in one edit cannot be
 * sent apart: in the lane of the lock (`sheet`) when any of them is closed by it, else in `play`.
 */
export function splitCharPatch(p: CharSet): Partial<Record<Lane, CharSet>> {
  const { vitals, counters, notes, gmNotes, ops, ...rest } = defined(p);
  const split = splitVitals({ vitals, counters });
  const play: CharSet = split.play;
  const sheet: CharSet = { ...copyValues(rest), ...split.sheet };
  if (ops && ops.length > 0) (sheetOpsClass(ops) === 'play' ? play : sheet).ops = ops.map(copySheetOp);
  return lanes<CharSet>({
    play,
    sheet,
    notes: notes ? { notes: { ...notes } } : {},
    gmNotes: gmNotes ? { gmNotes: { ...gmNotes } } : {},
  });
}

const copySheetOp = (op: SheetOp): SheetOp => structuredClone(op);

export function splitTokenPatch(p: TokenEdit): Partial<Record<Lane, TokenEdit>> {
  const { vitals, counters, conditions, deathSaves, height, ...rest } = defined(p);
  const split = splitVitals({ vitals, counters });
  // a template figurine's conditions and death saves are «Игра», open while the sheets are locked; so is its height
  const play: TokenEdit = { ...split.play };
  if (height !== undefined) play.height = height;
  if (conditions) play.conditions = structuredClone(conditions);
  if (deathSaves) play.deathSaves = { ...deathSaves };
  return lanes<TokenEdit>({ play, sheet: { ...rest, ...split.sheet }, notes: {}, gmNotes: {} });
}

// ── merge ───────────────────────────────────────────────────────────────────

/** Fresh arrays for the list-valued fields, so that a patch kept for later shares none with its source. */
function copyValues<T extends { stats?: number[]; abilities?: Id[] }>(p: T): T {
  const out = { ...p };
  if (out.stats) out.stats = [...out.stats];
  if (out.abilities) out.abilities = [...out.abilities];
  return out;
}

/**
 * `a`'s ops, then `b`'s. Two sets of one counter fold into one. A remove drops what came before it for that
 * counter and whatever comes after: the server would refuse an op for a counter that is gone, and the whole
 * patch with it. A later order replaces an earlier one.
 */
function mergeOps(a: CounterOp[], b: CounterOp[]): CounterOp[] {
  let out: CounterOp[] = [];
  const gone = new Set<Id>();
  for (const op of [...a, ...b]) {
    if (op.op === 'add') {
      out.push(copyOp(op));
    } else if (op.op === 'order') {
      out = out.filter((x) => x.op !== 'order');
      out.push(copyOp(op));
    } else if (gone.has(op.id)) {
      continue;
    } else if (op.op === 'remove') {
      out = out.filter((x) => x.op === 'add' || x.op === 'order' || x.id !== op.id);
      out.push(copyOp(op));
      gone.add(op.id);
    } else {
      const at = out.findIndex((x) => x.op === 'set' && x.id === op.id);
      if (at < 0) out.push(copyOp(op));
      else out[at] = { ...out[at], ...defined(op) } as CounterOp;
    }
  }
  return out;
}

function mergeVitals(a: VitalsEdit, b: VitalsEdit): VitalsEdit {
  const out: VitalsEdit = {};
  if (a.vitals || b.vitals) out.vitals = { ...defined(a.vitals ?? {}), ...defined(b.vitals ?? {}) };
  if (a.counters || b.counters) out.counters = mergeOps(a.counters ?? [], b.counters ?? []);
  return out;
}

/** The base says which text the edit started from, so the first one stays; the text is the newest. */
function mergeText(a: TextEdit | undefined, b: TextEdit | undefined): TextEdit | undefined {
  if (a && b) return { base: a.base, text: b.text };
  const one = a ?? b;
  return one && { ...one };
}

/**
 * `a`'s ops, then `b`'s. After a remove, an op that names the removed element would make the server refuse the whole
 * patch, so it is dropped, as for counters.
 */
function mergeSheetOps(a: SheetOp[], b: SheetOp[]): SheetOp[] {
  const out: SheetOp[] = [];
  const gone = new Set<string>();
  for (const op of [...a, ...b]) {
    const key = op.op === 'patch' ? `${op.list}:${op.id}` : op.op === 'quick' ? `diary:${op.id}` : null;
    if (key !== null && gone.has(key)) continue;
    if (op.op === 'remove') gone.add(`${op.list}:${op.id}`);
    out.push(copySheetOp(op));
  }
  return out;
}

export function mergeCharPatch(a: CharSet, b: CharSet): CharSet {
  const out: CharSet = { ...copyValues(defined(a)), ...copyValues(defined(b)), ...mergeVitals(a, b) };
  const notes = mergeText(a.notes, b.notes);
  const gmNotes = mergeText(a.gmNotes, b.gmNotes);
  if (notes) out.notes = notes;
  if (gmNotes) out.gmNotes = gmNotes;
  if (a.ops || b.ops) out.ops = mergeSheetOps(a.ops ?? [], b.ops ?? []);
  return out;
}

export function mergeTokenPatch(a: TokenEdit, b: TokenEdit): TokenEdit {
  const out: TokenEdit = { ...defined(a), ...defined(b), ...mergeVitals(a, b) };
  // a's steps, then b's, folded by id: a long wait offline never grows past what the server reads
  if (a.conditions || b.conditions) out.conditions = compactConditionSteps([...(a.conditions ?? []), ...(b.conditions ?? [])]);
  return out;
}

// ── apply ───────────────────────────────────────────────────────────────────

function applyOps(list: Counter[], ops: CounterOp[]): Counter[] {
  let out = list;
  for (const op of ops) {
    if (op.op === 'set') {
      const { cur, max, name } = op;
      const values = defined({ cur, max, name });
      out = out.map((c) => (c.id === op.id ? { ...c, ...values } : c));
    } else if (op.op === 'remove') {
      out = out.filter((c) => c.id !== op.id);
    } else if (op.op === 'order') {
      const named = new Set(op.ids);
      const first = [...named].flatMap((id) => out.filter((c) => c.id === id));
      out = [...first, ...out.filter((c) => !named.has(c.id))];
    }
    // 'add': the server assigns the id, so the counter appears with the server's answer
  }
  return out;
}

function applyVitals(v: Vitals, p: VitalsEdit): Vitals {
  return { ...v, ...defined(p.vitals ?? {}), counters: applyOps(v.counters, p.counters ?? []) };
}

function applyToCard(c: CharCard, p: CharPatch): CharCard {
  const { name, subtitle, portrait, look, kind, owner } = p;
  const out: CharCard = { ...c, ...defined({ name, subtitle, portrait, look, kind, owner }) };
  if (c.hp && p.vitals) {
    const { hp, hpMax, hpTemp } = p.vitals;
    out.hp = { ...c.hp, ...defined({ hp, hpMax, hpTemp }) };
  }
  return out;
}

/**
 * The ops of the sheet as the server will apply them. A line of the quick note waits for the server, which stamps the
 * time, and so does an element added without an id (the store gives every add of the page its id before this); ops the
 * server would refuse show nothing.
 */
function applySheet<T extends CharSheet | CharGm>(c: T, ops: SheetOp[]): T {
  const now = ops.filter((op) => !(op.op === 'add' && op.item.id === undefined) && op.op !== 'quick');
  if (now.length === 0 || !c.records) return c;
  // a sheet view goes to its owner, whose name key the view carries
  const r = applySheetOps(c, now, c.view === 'gm' || c.owner === null ? null : nameKey(c.owner), { newId: () => '', now: () => 0 });
  return r.ok ? r.next : c;
}

function applyToSheet<T extends CharSheet | CharGm>(c: T, p: CharSet): T {
  const { vitals, counters, notes, gmNotes, ops, ...rest } = defined(p);
  const out: T = { ...c, ...copyValues(rest), vitals: applyVitals(c.vitals, { vitals, counters }) };
  if (notes) out.notes = notes.text;
  if (gmNotes && out.view === 'gm') out.gmNotes = gmNotes.text;
  return ops ? applySheet(out, ops) : out;
}

/** Returns a new object, never mutates. A view takes only the fields it has: a card shows no scores, a sheet no GM notes. */
export function applyCharPatch<T extends CharView>(c: T, p: CharSet): T {
  return (c.view === 'card' ? applyToCard(c, p) : applyToSheet(c, p)) as T;
}

/** Vitals and counters only reach a figurine that has its own copy. */
export function applyTokenPatch(t: TokenView, p: TokenEdit): TokenView {
  const { hidden, label } = p;
  const out: TokenView = { ...t, ...defined({ hidden, label }) };
  if (p.aura) out.aura = p.aura;
  else if (p.aura === null) delete out.aura;
  if (p.height === 0) delete out.height;
  else if (p.height !== undefined) out.height = p.height;
  if (t.vitals) out.vitals = applyVitals(t.vitals, p);
  if (t.vitals && p.conditions) {
    let list = t.conditions ?? [];
    for (const c of p.conditions) {
      const r = withCondition(list, c.id, c.set);
      if (r.ok) list = r.list;
    }
    out.conditions = list;
  }
  if (t.vitals && p.deathSaves) out.deathSaves = { ...p.deathSaves };
  return out;
}
