// Three-way merge of an entity: what the last sync saw, what memory holds, what the file says now.

/** Keys named here are merged inside; every other key (unknown keys included) is a unit compared with deepEqual. */
export type MergeSpec = { [key: string]: MergeSpec | { listBy: string } };

export const MERGE: { character: MergeSpec; ability: MergeSpec; settings: MergeSpec; players: MergeSpec } = {
  // an outside edit of one element of a list merges with a table edit of another: the lists of the sheet go by id
  character: {
    vitals: { counters: { listBy: 'id' } },
    bio: { listBy: 'id' },
    records: { people: { listBy: 'id' }, diary: { listBy: 'id' }, pages: { listBy: 'id' }, inventory: { items: { listBy: 'id' } } },
  },
  ability: { remarks: { listBy: 'at' } },
  settings: { policy: {} },
  // the roster is one unit: a key and its name never come from two different edits
  players: {},
};

type Members = Record<string, unknown>;

const isMembers = (v: unknown): v is Members => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A member that holds undefined is a member that is not there. */
function keysOf(o: Members): string[] {
  return Object.keys(o).filter((key) => o[key] !== undefined);
}

/** Never something every object inherits: a file may have a key called "constructor". */
function get(o: Members, key: string): unknown {
  return Object.hasOwn(o, key) ? o[key] : undefined;
}

/** Assigned plainly, a key called "__proto__" would replace the prototype instead of becoming a member. */
function put(o: Members, key: string, value: unknown): void {
  Object.defineProperty(o, key, { value, enumerable: true, writable: true, configurable: true });
}

const segment = (key: string) => key.replace(/~/g, '~0').replace(/\//g, '~1');

function listKeyOf(spec: MergeSpec[string]): string | null {
  const listBy: unknown = (spec as { listBy?: unknown }).listBy;
  return typeof listBy === 'string' ? listBy : null;
}

function specOf(spec: MergeSpec, key: string): MergeSpec[string] | undefined {
  return Object.hasOwn(spec, key) ? spec[key] : undefined;
}

/**
 * Two JSON values hold the same: lists item by item in order, objects member by member whatever the order of
 * their keys. Walks with its own stack, so a value nested deeper than the call stack is long is still compared.
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  const pending: Array<[unknown, unknown]> = [[a, b]];
  for (let pair = pending.pop(); pair !== undefined; pair = pending.pop()) {
    const [x, y] = pair;
    if (x === y) continue;
    if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) return false;
    const list = Array.isArray(x);
    if (list !== Array.isArray(y)) return false;
    if (list) {
      const xs = x as unknown[];
      const ys = y as unknown[];
      if (xs.length !== ys.length) return false;
      for (let i = 0; i < xs.length; i++) pending.push([xs[i], ys[i]]);
      continue;
    }
    const xo = x as Members;
    const yo = y as Members;
    const keys = keysOf(xo);
    if (keys.length !== keysOf(yo).length) return false;
    for (const key of keys) {
      if (!Object.hasOwn(yo, key) || yo[key] === undefined) return false;
      pending.push([xo[key], yo[key]]);
    }
  }
  return true;
}

/** A list whose items can be told apart by `key`: every item an object whose key is a text or a number, no two alike. */
interface Keyed { order: string[]; items: Map<string, unknown> }

function keyed(list: unknown, key: string): Keyed | null {
  if (!Array.isArray(list)) return null;
  const order: string[] = [];
  const items = new Map<string, unknown>();
  for (const item of list) {
    if (!isMembers(item)) return null;
    const id = get(item, key);
    if (typeof id !== 'string' && !(typeof id === 'number' && Number.isFinite(id))) return null;
    const name = String(id);
    if (items.has(name)) return null;
    order.push(name);
    items.set(name, item);
  }
  return { order, items };
}

/** The order of a list changed when the items both lists hold follow each other differently. */
function orderChanged(a: string[], b: string[]): boolean {
  const inA = new Set(a);
  const inB = new Set(b);
  const common = b.filter((k) => inA.has(k));
  let i = 0;
  for (const k of a) {
    if (inB.has(k) && k !== common[i++]) return true;
  }
  return false;
}

interface Outcome { overridden: string[]; taken: string[] }

/** One unit: the side that did not change gives way; when both changed differently, theirs wins and says so. */
function mergeUnit(base: unknown, ours: unknown, theirs: unknown, pointer: string, out: Outcome): unknown {
  if (deepEqual(base, theirs)) return ours;
  out.taken.push(pointer);
  if (!deepEqual(base, ours) && !deepEqual(ours, theirs)) out.overridden.push(pointer);
  return theirs;
}

function mergeMembers(base: unknown, ours: unknown, theirs: unknown, spec: MergeSpec, pointer: string, out: Outcome): unknown {
  if (!isMembers(base) || !isMembers(ours) || !isMembers(theirs)) return mergeUnit(base, ours, theirs, pointer, out);
  const seen = new Set<string>();
  // theirs first, so that the result follows the file; what only ours added comes last
  const keys: string[] = [];
  for (const side of [theirs, base, ours]) {
    for (const key of keysOf(side)) {
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
  }
  const result: Members = {};
  for (const key of keys) {
    const where = `${pointer}/${segment(key)}`;
    const b = get(base, key);
    const o = get(ours, key);
    const t = get(theirs, key);
    const inner = specOf(spec, key);
    let value: unknown;
    if (inner === undefined) value = mergeUnit(b, o, t, where, out);
    else if (listKeyOf(inner) !== null) value = mergeList(b, o, t, listKeyOf(inner) as string, where, out);
    else value = mergeMembers(b, o, t, inner as MergeSpec, where, out);
    if (value !== undefined) put(result, key, value);
  }
  return result;
}

function mergeList(base: unknown, ours: unknown, theirs: unknown, key: string, pointer: string, out: Outcome): unknown {
  const b = keyed(base, key);
  const o = keyed(ours, key);
  const t = keyed(theirs, key);
  if (!b || !o || !t) return mergeUnit(base, ours, theirs, pointer, out);

  const items: Outcome = { overridden: [], taken: [] };
  const merged = new Map<string, unknown>();
  const seen = new Set<string>();
  for (const name of [...t.order, ...b.order, ...o.order]) {
    if (seen.has(name)) continue;
    seen.add(name);
    const value = mergeUnit(b.items.get(name), o.items.get(name), t.items.get(name), `${pointer}/${segment(name)}`, items);
    if (value !== undefined) merged.set(name, value);
  }

  const kept = (name: string) => merged.has(name);
  const oursMoved = orderChanged(b.order, o.order);
  const theirsMoved = orderChanged(b.order, t.order);
  let order: string[];
  if (theirsMoved) {
    order = t.order.filter(kept);
    for (const name of o.order) if (kept(name) && !t.items.has(name)) order.push(name);
  } else if (oursMoved) {
    order = o.order.filter(kept);
    for (const name of t.order) if (kept(name) && !o.items.has(name)) order.push(name);
  } else {
    // neither side moved anything, so a place in the file is a place among ours as well
    order = o.order.filter(kept);
    t.order.forEach((name, i) => {
      if (!kept(name) || o.items.has(name)) return;
      let at = 0;
      for (let j = i - 1; j >= 0; j--) {
        const before = order.indexOf(t.order[j]);
        if (before >= 0) {
          at = before + 1;
          break;
        }
      }
      order.splice(at, 0, name);
    });
  }

  if (theirsMoved) {
    out.taken.push(pointer);
    if (oursMoved && orderChanged(o.order, order)) out.overridden.push(pointer);
  }
  out.taken.push(...items.taken);
  out.overridden.push(...items.overridden);
  return order.map((name) => merged.get(name));
}

/**
 * Per unit: a side that did not change gives way to the other; when both changed differently, `theirs` wins
 * and the pointer goes to `overridden`. `taken` lists the pointers where `theirs` brought a change.
 * A list merged by key also has its order as a unit, named by the list's own pointer.
 * The result may share members with the three values; none of them is written to.
 */
export function merge3<T extends object>(
  base: T,
  ours: T,
  theirs: T,
  spec: MergeSpec,
): { value: T; overridden: string[]; taken: string[] } {
  const out: Outcome = { overridden: [], taken: [] };
  const value = mergeMembers(base, ours, theirs, spec, '', out) as T;
  return { value, overridden: out.overridden, taken: out.taken };
}

function diffMembers(a: unknown, b: unknown, spec: MergeSpec, pointer: string, out: string[]): void {
  if (!isMembers(a) || !isMembers(b)) {
    if (!deepEqual(a, b)) out.push(pointer);
    return;
  }
  const keys = keysOf(b);
  for (const key of keysOf(a)) if (get(b, key) === undefined) keys.push(key);
  for (const key of keys) {
    const where = `${pointer}/${segment(key)}`;
    const x = get(a, key);
    const y = get(b, key);
    const inner = specOf(spec, key);
    if (inner === undefined) {
      if (!deepEqual(x, y)) out.push(where);
    } else if (listKeyOf(inner) !== null) {
      diffList(x, y, listKeyOf(inner) as string, where, out);
    } else {
      diffMembers(x, y, inner as MergeSpec, where, out);
    }
  }
}

function diffList(a: unknown, b: unknown, key: string, pointer: string, out: string[]): void {
  const x = keyed(a, key);
  const y = keyed(b, key);
  if (!x || !y) {
    if (!deepEqual(a, b)) out.push(pointer);
    return;
  }
  if (orderChanged(x.order, y.order)) out.push(pointer);
  for (const name of y.order) if (!deepEqual(x.items.get(name), y.items.get(name))) out.push(`${pointer}/${segment(name)}`);
  for (const name of x.order) if (!y.items.has(name)) out.push(`${pointer}/${segment(name)}`);
}

/** Pointers of the units (as defined by `spec`) that differ, in the order of `b`, then what only `a` has. */
export function changedPaths(a: object, b: object, spec: MergeSpec): string[] {
  const out: string[] = [];
  diffMembers(a, b, spec, '', out);
  return out;
}
