// The cells of the fog of war, owned by one thread: the worker of server/fog-worker.ts on the server, the caller in
// tests. It holds the cell table of the scene (shared/sight/cells.ts, seconds to build on a big scene) and every
// character's explored space as a bitset over the table's ids, and answers one message at a time: which cells the eyes
// of a character see now (and which it has just explored), a new table when the geometry or the splitters change
// (explored space carried over exactly, by the cells' centres in the old table), explored space read back by keys after
// a restart. Pure apart from the time it takes: no Node, no files.
//
// In the dark (shared/dark.ts) an eye brings its range, and the cells the lamps light are seen from any distance. What
// each lamp lights is counted once, as an eye at its flame would see it, and kept until the lamp moves, or a box moves
// within its reach, or a new table comes.
//
// Remap rules:
// - a table built while an old one is held: every explored id → its centre and normal in the old table → `cellOf` in
//   the new one; exact. A centre no cell of the new table holds (now inside a door's box) is dropped.
// - keys after a restart (the old table is gone): a key of the same table (same `cellsId`) is taken as it is; otherwise
//   with the geometry of the table they come from (`Load.from`, after an update of the table or a level changed while it
//   was closed) that one is built once more and they go over by the centres, as above; without it a key whose voxel and
//   facing has exactly one cell in the new table takes that cell, and keys whose voxel and facing has several cells (or
//   none) are dropped.

import { within } from '../shared/dark.ts';
import type { Lamp } from '../shared/dark.ts';
import type { Vec3 } from '../shared/model.ts';
import type { SightBox } from '../shared/sight/boxes.ts';
import { cellsAt, findKey } from '../shared/sight/cells.ts';
import type { CellTable } from '../shared/sight/cells.ts';
import { createSight } from '../shared/sight/sight.ts';
import type { Sight } from '../shared/sight/sight.ts';
import { packKeys } from './fog-keys.ts';

export interface PartBox { min: readonly number[]; max: readonly number[] }

/** Where a character looks from; the fourth number: how far it sees in the dark, metres. Without one it is not dark. */
export type Gaze = [x: number, y: number, z: number, range?: number];

/** Explored space by keys, of the table `cellsId`. */
export interface Load {
  cellsId: string; chars: Array<{ id: string; keys: Float64Array }>;
  /** What that table was built of and by which rules (cells.ts), when it is not the one asked for and its geometry is still at hand. */
  from?: { triangles: Float32Array; splitters: SightBox[]; rules: number };
}

export type ToCells =
  /**
   * A new table. `triangles` may be left out when the engine already holds the geometry of `hash`. `load`: explored
   * space by keys (from the file), for characters the engine holds nothing of yet.
   */
  | {
    t: 'build'; cellsId: string; hash: string; triangles?: Float32Array; occluders: SightBox[]; splitters: SightBox[]; parts: PartBox[];
    load?: Load;
  }
  /** The occluders now (doors closed, props where they stand): the table stays. */
  | { t: 'occluders'; boxes: SightBox[] }
  /** The lamps that burn now, for the eyes with a range. */
  | { t: 'lamps'; list: Array<Lamp<Vec3>> }
  /** The cells `eyes` see now; `passed`: eyes on the way here, which add to explored space only. */
  | { t: 'see'; char: string; seq: number; eyes: Gaze[]; passed: Gaze[] }
  /** Forgets the explored space of these characters; null: of everyone. */
  | { t: 'reset'; chars: string[] | null }
  /**
   * The explored space of one name as it is now, under another (server/fog.ts `keep` and `back`): it goes on through
   * new tables as every other does. `tell`: answered with the copy.
   */
  | { t: 'copy'; from: string; as: string; tell: boolean }
  /**
   * The explored space of the whole scene is these keys from now on, taken from the table `cellsId`: what is not here is
   * forgotten. Answered with a copy for every character named; with nothing while there is no table, whose build brings
   * them (`load` of «build»).
   */
  | { t: 'load'; cellsId: string; chars: Array<{ id: string; keys: Float64Array }> }
  /** The geometry is gone: no cells are seen until the next build, which remaps from the table held now. */
  | { t: 'drop' }
  /** Every character's explored keys, packed for the memory file (server/fog-keys.ts), so the main thread only writes. */
  | { t: 'pack'; seq: number };

export type FromCells =
  | {
    t: 'ready'; cellsId: string; count: number;
    /** Per cell: its map part (cells.ts `cellPart`). */
    cellPart: Uint16Array;
    /** Sorted keys: the id of a cell is its index. */
    keys: Float64Array;
    /** Three per cell: the centre on its surface, in millimetres. */
    centres: Int32Array;
    /** Every character's explored space in the new table. */
    explored: Array<{ id: string; bits: Uint8Array }>;
    /** Explored cells carried over and dropped by the remap. */
    kept: number; dropped: number;
    ms: number;
  }
  | { t: 'seen'; char: string; seq: number; cellsId: string; visible: Uint32Array; added: Uint32Array; ms: number }
  | { t: 'copied'; as: string; cellsId: string; bits: Uint8Array }
  /**
   * The keys of every character's explored cells in the table `cellsId`, packed (varints of the gaps); the worker's
   * side deflates `bytes` before it posts (server/fog-worker.ts), so the main thread gets them ready for the file.
   */
  | { t: 'packed'; seq: number; cellsId: string; chars: Array<{ id: string; n: number; bytes: Uint8Array }> }
  /** A message that failed: `op` names it, and a failed «see» names its character and request. */
  | { t: 'error'; msg: string; op?: ToCells['t']; char?: string; seq?: number };

/** A bitset over `count` ids, lowest bit first. */
export const bitsFor = (count: number): Uint8Array => new Uint8Array(Math.ceil(count / 8));
export const hasBit = (bits: Uint8Array, i: number): boolean => (bits[i >> 3] & (1 << (i & 7))) !== 0;
export function setBit(bits: Uint8Array, i: number): void {
  bits[i >> 3] |= 1 << (i & 7);
}
export function bitCount(bits: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < bits.length; i++) {
    let b = bits[i];
    while (b) {
      b &= b - 1;
      n++;
    }
  }
  return n;
}
/** The ids set in `bits`, sorted. */
export function idsOf(bits: Uint8Array): Uint32Array {
  const out = new Uint32Array(bitCount(bits));
  let n = 0;
  for (let i = 0; i < bits.length; i++) {
    const b = bits[i];
    if (b === 0) continue;
    for (let k = 0; k < 8; k++) if (b & (1 << k)) out[n++] = i * 8 + k;
  }
  return out;
}

/** Parts per voxel and facing in the key (cells.ts: the low 4 bits). */
const PART_SPAN = 16;

/**
 * The ids of a table that hold these keys: a key of the same table as it is; otherwise the one cell of its voxel and
 * facing, when there is exactly one.
 */
export function remapKeys(table: CellTable, keys: Float64Array, same: boolean): { bits: Uint8Array; kept: number; dropped: number } {
  const bits = bitsFor(table.count);
  let kept = 0, dropped = 0;
  for (const key of keys) {
    let id = -1;
    if (same) {
      id = findKey(table, key);
    } else {
      const base = key - (key % PART_SPAN);
      const first = lowerBound(table.keys, table.count, base);
      if (first < table.count && table.keys[first] < base + PART_SPAN && !(first + 1 < table.count && table.keys[first + 1] < base + PART_SPAN)) id = first;
    }
    if (id >= 0) {
      setBit(bits, id);
      kept++;
    } else {
      dropped++;
    }
  }
  return { bits, kept, dropped };
}

function lowerBound(keys: Float64Array, count: number, key: number): number {
  let lo = 0, hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid] < key) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The explored space of one table carried into another by the cells' centres. */
function remapByCentres(from: Sight, to: Sight, bits: Uint8Array): { bits: Uint8Array; kept: number; dropped: number } {
  const out = bitsFor(to.cells.count);
  const { surface, normal } = from.cells;
  let kept = 0, dropped = 0;
  for (const i of idsOf(bits)) {
    const p: Vec3 = [surface[i * 3], surface[i * 3 + 1], surface[i * 3 + 2]];
    const n: Vec3 = [normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]];
    let j = to.cellOf(p, n);
    // a centre the nearest part cannot reach (a door's box now stands between): the only part of its voxel, if one
    if (j < 0) {
      const all = cellsAt(to.cells, p, n);
      if (all.length === 1) j = all[0];
    }
    if (j >= 0) {
      setBit(out, j);
      kept++;
    } else {
      dropped++;
    }
  }
  return { bits: out, kept, dropped };
}

export interface CellEngine {
  handle(m: ToCells): FromCells[];
}

export function createCellEngine(clock: () => number = () => performance.now()): CellEngine {
  let geom: { hash: string; triangles: Float32Array } | null = null;
  let sight: Sight | null = null;
  let cellsId = '';
  /** false after a drop: the table stays for the remap of the next build, but nothing is seen. */
  let active = false;
  const explored = new Map<string, Uint8Array>();
  let boxes: SightBox[] = [];
  let lamps: Array<Lamp<Vec3>> = [];
  /** The cells each lamp lights, by the lamp as it burns. */
  let reached = new Map<string, { lamp: Lamp<Vec3>; ids: Uint32Array }>();
  /** All of them together, a byte a cell; null: to be put together again. */
  let lit: Uint8Array | null = null;

  /** The marks of the cells the lamps light now. */
  function litCells(s: Sight): Uint8Array {
    if (lit !== null) return lit;
    const kept = new Map<string, { lamp: Lamp<Vec3>; ids: Uint32Array }>();
    lit = new Uint8Array(s.cells.count);
    for (const lamp of lamps) {
      const key = JSON.stringify([lamp.at, lamp.r, lamp.of]);
      const known = kept.get(key) ?? reached.get(key) ?? { lamp, ids: s.visibleCells(lamp.at, { range: lamp.r, ignore: lamp.of }) };
      kept.set(key, known);
      for (const i of known.ids) lit[i] = 1;
    }
    reached = kept;
    return lit;
  }
  /** The lamps a changed box may shade, or shade no more, are counted anew. */
  function setOccluders(next: SightBox[]): void {
    const was = new Set(boxes.map((b) => JSON.stringify(b))), is = new Set(next.map((b) => JSON.stringify(b)));
    const changed = [...boxes.filter((b) => !is.has(JSON.stringify(b))), ...next.filter((b) => !was.has(JSON.stringify(b)))];
    boxes = next;
    for (const [key, { lamp }] of reached) {
      if (changed.some((b) => within(b.center, lamp.at, lamp.r + Math.hypot(...b.half)))) reached.delete(key);
    }
    if (changed.length > 0) lit = null;
    sight?.setOccluders(next);
  }

  const exploredOf = (char: string): Uint8Array => {
    let bits = explored.get(char);
    if (!bits || bits.length !== Math.ceil((sight?.cells.count ?? 0) / 8)) explored.set(char, (bits = bitsFor(sight?.cells.count ?? 0)));
    return bits;
  };

  function build(m: Extract<ToCells, { t: 'build' }>): FromCells {
    const start = clock();
    if (m.triangles !== undefined) geom = { hash: m.hash, triangles: m.triangles };
    if (geom === null || geom.hash !== m.hash) return { t: 'error', msg: `no triangles for the geometry ${m.hash}` };
    const next = createSight(geom.triangles, { occluders: m.occluders, splitters: m.splitters, parts: m.parts });
    let kept = 0, dropped = 0;
    if (sight !== null) {
      for (const [char, bits] of explored) {
        const r = remapByCentres(sight, next, bits);
        explored.set(char, r.bits);
        kept += r.kept;
        dropped += r.dropped;
      }
    } else {
      explored.clear();
    }
    const waiting = (m.load?.chars ?? []).filter((c) => !explored.has(c.id));
    const from = m.load?.from;
    const before = from !== undefined && waiting.some((c) => c.keys.length > 0) ? createSight(from.triangles, { splitters: from.splitters, rules: from.rules }) : null;
    for (const c of waiting) {
      const r = before === null ? remapKeys(next.cells, c.keys, m.load!.cellsId === m.cellsId)
        : remapByCentres(before, next, remapKeys(before.cells, c.keys, true).bits);
      explored.set(c.id, r.bits);
      kept += r.kept;
      dropped += r.dropped;
    }
    sight = next;
    boxes = m.occluders;
    reached = new Map();
    lit = null;
    cellsId = m.cellsId;
    active = true;
    const { count, surface } = next.cells;
    const centres = new Int32Array(count * 3);
    for (let i = 0; i < count * 3; i++) centres[i] = Math.round(surface[i] * 1000);
    return {
      t: 'ready', cellsId, count, cellPart: next.cells.cellPart.slice(), keys: next.cells.keys.slice(), centres,
      explored: [...explored].map(([id, bits]) => ({ id, bits: bits.slice() })), kept, dropped, ms: clock() - start,
    };
  }

  function see(m: Extract<ToCells, { t: 'see' }>): FromCells {
    const start = clock();
    if (sight === null || !active) return { t: 'seen', char: m.char, seq: m.seq, cellsId: '', visible: new Uint32Array(0), added: new Uint32Array(0), ms: 0 };
    const bits = exploredOf(m.char);
    const added: number[] = [];
    const mark = (ids: Uint32Array) => {
      for (const i of ids) {
        if (hasBit(bits, i)) continue;
        setBit(bits, i);
        added.push(i);
      }
    };
    const s = sight;
    const from = ([x, y, z, range]: Gaze) => s.visibleCells([x, y, z], range === undefined ? undefined : { range, lit: litCells(s) });
    let visible: Uint32Array = new Uint32Array(0);
    for (const eye of m.eyes) visible = union(visible, from(eye));
    mark(visible);
    for (const eye of m.passed) mark(from(eye));
    added.sort((a, b) => a - b);
    return { t: 'seen', char: m.char, seq: m.seq, cellsId, visible, added: Uint32Array.from(added), ms: clock() - start };
  }

  return {
    handle(m) {
      try {
        switch (m.t) {
          case 'build': return [build(m)];
          case 'see': return [see(m)];
          case 'occluders':
            setOccluders(m.boxes);
            return [];
          case 'lamps':
            lamps = m.list;
            lit = null;
            return [];
          case 'reset':
            if (m.chars === null) explored.clear();
            else for (const c of m.chars) explored.delete(c);
            return [];
          case 'copy': {
            const bits = exploredOf(m.from).slice();
            explored.set(m.as, bits);
            return m.tell ? [{ t: 'copied', as: m.as, cellsId, bits: bits.slice() }] : [];
          }
          case 'load': {
            explored.clear();
            if (sight === null) return [];
            const { cells } = sight;
            return m.chars.map(({ id, keys }) => {
              const { bits } = remapKeys(cells, keys, m.cellsId === cellsId);
              explored.set(id, bits);
              return { t: 'copied', as: id, cellsId, bits: bits.slice() };
            });
          }
          case 'drop':
            active = false;
            return [];
          case 'pack': {
            const out: Array<{ id: string; n: number; bytes: Uint8Array }> = [];
            if (sight !== null) {
              const { keys } = sight.cells;
              for (const [id, bits] of explored) {
                const ids = idsOf(bits);
                const ks = new Float64Array(ids.length);
                for (let k = 0; k < ids.length; k++) ks[k] = keys[ids[k]];
                out.push({ id, n: ks.length, bytes: packKeys(ks) });
              }
            }
            return [{ t: 'packed', seq: m.seq, cellsId: sight === null ? '' : cellsId, chars: out }];
          }
        }
      } catch (e) {
        const err: FromCells = { t: 'error', msg: e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e), op: m.t };
        if (m.t === 'see') {
          err.char = m.char;
          err.seq = m.seq;
        }
        return [err];
      }
      return [];
    },
  };
}

/** Two sorted id sets joined, sorted. */
function union(a: Uint32Array, b: Uint32Array): Uint32Array {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  const out = new Uint32Array(a.length + b.length);
  let i = 0, j = 0, n = 0;
  while (i < a.length || j < b.length) {
    if (j >= b.length || (i < a.length && a[i] < b[j])) out[n++] = a[i++];
    else if (i >= a.length || b[j] < a[i]) out[n++] = b[j++];
    else {
      out[n++] = a[i++];
      j++;
    }
  }
  return out.slice(0, n);
}
