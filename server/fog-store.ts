// The fog's memory on disk: campaign/fog/<scene>.bin, its own file beside the table file (binary and tied to the
// geometry), written through the atomic store and debounced. Per character: the explored cells as their keys (which
// survive a new cell table, server/fog-cells.ts), the figurines it has met and its ghosts (the public view of each
// thing as it last saw it, with the points that show the place empty again). Undo of an object edit does not undo it.
//
// Format «FOG1»: the 4 magic bytes, the length of the JSON part (u32, little endian), the JSON part (UTF-8), then per
// character its explored keys (server/fog-keys.ts), raw-deflated on their own, so the worker of the cells can pack a
// character's keys and the main thread only joins the parts. The JSON part: { v: 1, cellsId, chars: [{ id, n, at, len,
// met, ghosts, known? }] }, `at`/`len` the character's deflated bytes after the JSON part and `n` the number of keys.

import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Id, Vec3 } from '../shared/model.ts';
import type { FileProblem } from '../shared/protocol.ts';
import type { KnownFigure } from '../shared/view.ts';
import { packKeys, unpackKeys } from './fog-keys.ts';
import { absent, DELAYS_MS, givenUp, makeFolder, makeFolderSync, readCapped, replaceGuarded, replaceGuardedSync, settleFlight, sha256 } from './store/atomic.ts';
import type { Flight } from './store/atomic.ts';
import { pruneOwn } from './store/backups.ts';

export { packKeys, unpackKeys };

/** A thing as a character last saw it: its public view at that moment, and where to look to see the place empty. */
export interface StoredGhost {
  key: string; at: number; view: unknown; points: Vec3[];
  /** How it looked (server/fog.ts `Seen.card`); absent in a file older than the traces. */
  card?: GhostCard;
}
export type GhostCard = KnownFigure | 'thing';

export interface FogFile {
  /** The cell table the keys were taken from (server/fog.ts `cellsIdOf`). */
  cellsId: string;
  /** `known`: how the met figurines without a ghost looked last; absent for none, and in an older file. */
  chars: Array<{ id: Id; explored: Float64Array; met: Id[]; ghosts: StoredGhost[]; known?: StoredGhost[] }>;
}

/** A character's explored keys already packed and deflated (by the worker of the cells): `n` keys. */
export interface PackedKeys { n: number; deflated: Uint8Array }

/** What is written: as a file reads, but a character's keys may come packed. */
export interface FogOut {
  cellsId: string;
  chars: Array<{ id: Id; explored: Float64Array | PackedKeys; met: Id[]; ghosts: StoredGhost[]; known?: StoredGhost[] }>;
}

/** Keys packed and deflated, as the file keeps one character's. */
export function packDeflated(keys: Float64Array): PackedKeys {
  return { n: keys.length, deflated: new Uint8Array(deflateRawSync(packKeys(keys))) };
}

const MAGIC = [0x46, 0x4f, 0x47, 0x31]; // FOG1
/** A memory file larger than this is not read: what a table of 300 000 cells gives a party of sixteen fits in it. */
export const FOG_FILE_BYTES = 16_000_000;

export function encodeFog(f: FogOut): Uint8Array {
  const parts = f.chars.map((c) => (c.explored instanceof Float64Array ? packDeflated(c.explored) : c.explored));
  let at = 0;
  const chars = f.chars.map((c, i) => {
    const entry = { id: c.id, n: parts[i].n, at, len: parts[i].deflated.length, met: c.met, ghosts: c.ghosts, ...(c.known === undefined ? {} : { known: c.known }) };
    at += parts[i].deflated.length;
    return entry;
  });
  const json = new TextEncoder().encode(JSON.stringify({ v: 1, cellsId: f.cellsId, chars }));
  const out = new Uint8Array(8 + json.length + at);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, json.length, true);
  out.set(json, 8);
  let o = 8 + json.length;
  for (const p of parts) {
    out.set(p.deflated, o);
    o += p.deflated.length;
  }
  return out;
}

const isVec3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x));

const isCard = (v: unknown): v is GhostCard => {
  if (v === 'thing') return true;
  const c = v as Partial<Exclude<GhostCard, 'thing'>> | null | undefined;
  return typeof c === 'object' && c !== null && typeof c.name === 'string' && typeof c.look === 'object' && c.look !== null
    && (c.portrait === null || typeof c.portrait === 'string') && (c.n === undefined || typeof c.n === 'number');
};

function ghostsOf(list: unknown[]): StoredGhost[] {
  return list.map((g) => {
    const x = g as Partial<StoredGhost>;
    if (typeof x.key !== 'string' || typeof x.at !== 'number' || typeof x.view !== 'object' || x.view === null
      || !Array.isArray(x.points) || !x.points.every(isVec3)) throw new RangeError('bad ghost');
    return { key: x.key, at: x.at, view: x.view, points: x.points, ...(isCard(x.card) ? { card: x.card } : {}) };
  });
}

/** Throws on bytes that are not a memory file of this version. */
export function decodeFog(bytes: Uint8Array): FogFile {
  if (bytes.length < 8 || MAGIC.some((b, i) => bytes[i] !== b)) throw new RangeError('not a fog memory file (FOG1)');
  const len = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true);
  if (8 + len > bytes.length) throw new RangeError('truncated JSON part');
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + len))) as unknown;
  const body = bytes.subarray(8 + len);
  if (typeof head !== 'object' || head === null) throw new RangeError('bad JSON part');
  const h = head as { v?: unknown; cellsId?: unknown; chars?: unknown };
  if (h.v !== 1 || typeof h.cellsId !== 'string' || !Array.isArray(h.chars)) throw new RangeError('bad JSON part');
  const chars: FogFile['chars'] = [];
  for (const raw of h.chars as unknown[]) {
    const c = raw as { id?: unknown; n?: unknown; at?: unknown; len?: unknown; met?: unknown; ghosts?: unknown; known?: unknown };
    const ints = [c.n, c.at, c.len].every((x) => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0);
    if (typeof c.id !== 'string' || !ints || !Array.isArray(c.met) || !Array.isArray(c.ghosts)) throw new RangeError('bad character entry');
    const at = c.at as number, n = c.len as number;
    if (at + n > body.length) throw new RangeError('character bytes out of the file');
    const ghosts = ghostsOf(c.ghosts);
    let inflated: Uint8Array;
    try {
      inflated = new Uint8Array(inflateRawSync(body.subarray(at, at + n), { maxOutputLength: FOG_FILE_BYTES * 4 }));
    } catch {
      throw new RangeError('broken keys of a character');
    }
    chars.push({
      id: c.id, explored: unpackKeys(inflated, c.n as number),
      met: (c.met as unknown[]).filter((m): m is string => typeof m === 'string'), ghosts,
      ...(Array.isArray(c.known) ? { known: ghostsOf(c.known) } : {}),
    });
  }
  return { cellsId: h.cellsId, chars };
}

/** The largest memory file copied aside before it is written over (a larger one is never written over). */
const COPY_MAX_BYTES = FOG_FILE_BYTES * 4;
/** How long a memory file in use at start is waited for, as the table file is (server/store/owned.ts). */
const OPEN_WAIT_MS = 15_000;
/** A write that failed is tried again after this, with the memory as it is then. */
const RETRY_MS = 2_000;
/** A write that keeps failing this long becomes a problem of the GM, as a sheet's does. */
const PROBLEM_MS = 10_000;
/** How long `close` goes on trying to write; the server waits 3 s for its last writes (server/session.ts CLOSE_MS). */
const CLOSE_TRY_MS = 1_500;
/** Why a memory is not written when it is over FOG_FILE_BYTES, Russian. */
const TOO_BIG = 'больше предела';

type Make = () => FogOut | Promise<FogOut>;

export interface FogStore {
  /**
   * The file as on disk; null when there is none or it cannot be used (logged). A file in use is waited for; one still
   * in use is copied to backups before the first write, a broken one at once, and without a copy it is never written.
   * A memory not on disk yet (the fog was switched off while the file was in use, or an earlier run could not write it
   * and left it in backups as .pending) is newer than the file and is given instead.
   */
  load(): Promise<FogFile | null>;
  /** Writes what `make` gives in `delayMs`, once for any number of calls meanwhile; `make` may answer later. */
  schedule(make: Make): void;
  /** There is no memory any more: an empty one takes the place of the file and of what an earlier run left in backups. */
  forget(): void;
  /** Writes what is scheduled now. What could not be written stays scheduled and is tried again every 2 s. */
  flush(): Promise<void>;
  /**
   * The same, synchronously, with what `make` gives now: a process that is exiting. A write on its way counts as not
   * done. What could not be written goes to backups as .pending, which the next `load` reads.
   */
  flushSync(make: () => FogOut): void;
  /** Whether some memory is not on disk yet. */
  unsaved(): boolean;
  /** The last try to write failed, and the memory it was of still waits. */
  stuck(): boolean;
  /** Writes what is left, for a second or two while the file is in use, then puts it into backups; nothing is tried later. */
  close(): Promise<void>;
  /** Bytes of the last write (0 before one). */
  lastBytes(): number;
  /** Milliseconds the last write's `make` and encoding took on this thread (an answer `make` waits for not counted). */
  lastMs(): number;
}

const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function openFogStore(o: {
  file: string; tmpDir: string; log(line: string): void; delayMs?: number;
  /** Where copies of a file that could not be used go; default backups/fog/<scene>/ of the campaign. */
  backupDir?: string;
  /** The problem the GM is to see among his files, null when it is over. */
  onProblem?(p: FileProblem | null): void;
  clock?(): number;
  /**
   * Tests only: a fault before each read at start, the waits between reads, how long they last, a fault of a copy, a
   * fault of a write of the file, how long until it is tried again.
   */
  probe?: { readFault?: () => void; delaysMs?: readonly number[]; openWaitMs?: number; copyFault?: () => void; writeFault?: () => void; retryMs?: number; maxBytes?: number };
}): FogStore {
  const probe = o.probe ?? {};
  const rel = `${path.basename(path.dirname(o.file))}/${path.basename(o.file)}`;
  const campaignDir = path.dirname(path.dirname(o.file));
  const backupDir = o.backupDir ?? path.join(campaignDir, 'backups', 'fog', path.basename(o.file, '.bin'));
  /**
   * A copy owed before anything is written over the file: its bytes could not be used at start (corrupt) or read
   * (unread, busy all the wait), and no copy is made yet. Every save tries the copy first and writes only after it.
   */
  let owed: 'corrupt' | 'unread' | null = null;
  let owedTold = false;
  /** The hash of what the file holds as this run last saw it; null: no file. */
  let tag: string | null = null;
  let pending: Make | null = null;
  /** Writes begun or waiting for their turn. */
  let writes = 0;
  /** The replace on its way, for flushSync to outwait and to stop. */
  let flight: Flight | null = null;
  /** Counts `schedule`: a write that failed is tried again only while nothing newer was scheduled. */
  let asked = 0;
  /** Everything scheduled up to this count was written (or tried) by flushSync: such a write still waiting is not made. */
  let overtaken = 0;
  let failingSince: number | null = null;
  /** Why the last write failed, Russian. */
  let lastWhy = '';
  let problem: FileProblem | null = null;
  let closed = false;
  /** The hash of the memory last put into backups because the file did not take it; null once the file has it. */
  let aside: string | null = null;
  const clock = o.clock ?? Date.now;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let writing: Promise<void> = Promise.resolve();
  let last = 0;
  let lastMs = 0;
  /** The memory grew past what a start reads (FOG_FILE_BYTES): the file keeps the last that fit; told once. */
  let tooBig = false;
  /**
   * Whether these bytes may go to the file: one the next start would take for broken stays in memory, the GM is told
   * at once (a problem of its own, not one of a busy file), and the exit keeps it in backups as .pending.
   */
  const fits = (bytes: Uint8Array): boolean => {
    const max = probe.maxBytes ?? FOG_FILE_BYTES;
    if (bytes.length <= max) {
      tooBig = false;
      return true;
    }
    if (!tooBig) {
      const why = `${bytes.length} байт при пределе ${max}`;
      o.log(`Память тумана ${rel} больше предела (${bytes.length} байт при пределе ${max}) и не записывается: на диске остаётся прежняя`);
      problem = {
        file: rel, kind: 'size', level: 'error', at: clock(), entity: null, serving: 'last-good', pending: true, actions: [],
        issues: [{ path: '', code: 'size', level: 'error', msg: `состояние больше предела (${why}) и не записывается: на диске остаётся последнее, что в него помещалось, изменения пока только в памяти. Уберите лишнее (например, старые рисунки или записи), и файл запишется сам` }],
      };
      o.onProblem?.(problem);
    }
    tooBig = true;
    lastWhy = TOO_BIG;
    return false;
  };

  async function currentTag(): Promise<string | null> {
    const r = await readCapped(o.file, FOG_FILE_BYTES * 2);
    if (r.state === 'ok') return r.tag;
    if (r.state === 'missing') return null;
    throw new Error(r.state === 'busy' ? r.error : 'файл слишком большой');
  }

  const shown = (copy: string) => path.relative(campaignDir, copy).split(path.sep).join('/');
  type CopyReason = 'corrupt' | 'unread' | 'pending';
  const copyName = (reason: CopyReason, n: number) => {
    const iso = new Date().toISOString();
    const stamp = `${iso.slice(0, 10).replaceAll('-', '')}-${iso.slice(11, 19).replaceAll(':', '')}`;
    return path.join(backupDir, `${stamp}${n > 1 ? `-${n}` : ''}.${reason}.bin`);
  };
  /**
   * Older copies go by the rule of every backup (`pruneOwn`): the newest of each reason stay, the one just made always;
   * a file of another name in the folder is never touched. The newest .pending is the one a start reads (`leftAside`).
   */
  const pruned = (copy: string): { copy: string } => {
    pruneOwn(backupDir, (file) => {
      const m = /^(\d{8}-\d{6})(?:-(\d+))?\.(corrupt|unread|pending|decided)\.bin$/.exec(file);
      return m ? [m[1], Number(m[2] ?? 1), m[3]] : null;
    }, path.basename(copy));
    return { copy };
  };
  /** Somebody's bytes copied to backups before the server writes its own over them: the copy, or why there is none. */
  async function setAside(bytes: Uint8Array, reason: CopyReason): Promise<{ copy: string } | { error: string }> {
    try {
      await makeFolder(backupDir);
      for (let n = 1; n <= 20; n++) {
        const copy = copyName(reason, n);
        const w = await replaceGuarded(copy, Buffer.from(bytes), null, { tmpDir: o.tmpDir, delaysMs: probe.delaysMs, fault: probe.copyFault });
        if (w.state === 'written') return pruned(copy);
        if (w.state === 'busy') return { error: w.error };
      }
      return { error: 'все имена копий этой секунды заняты' };
    } catch (e) {
      return { error: textOf(e) };
    }
  }
  function setAsideSync(bytes: Uint8Array, reason: CopyReason): { copy: string } | { error: string } {
    try {
      makeFolderSync(backupDir);
      for (let n = 1; n <= 20; n++) {
        const copy = copyName(reason, n);
        if (existsSync(copy)) continue;
        writeFileSync(copy, bytes);
        return pruned(copy);
      }
      return { error: 'все имена копий этой секунды заняты' };
    } catch (e) {
      return { error: textOf(e) };
    }
  }
  /** Once until a copy is made: the saves keep trying it quietly. */
  function tellOwed(why: string): void {
    if (owedTold) return;
    owedTold = true;
    o.log(`Память тумана ${rel} не записана: копия прежнего файла не сохранена (${why}); попробую ещё раз, до неё файл не будет перезаписан`);
  }
  function copied(copy: string, fileTag: string | null): void {
    o.log(`Память тумана ${rel}: прежний файл сохранён в ${shown(copy)} и заменяется памятью этого запуска`);
    tag = fileTag;
    owed = null;
    owedTold = false;
  }

  /** The copy owed (`owed`) of the file as it is now. False: none yet, so no write this time. */
  async function keepOwed(reason: 'corrupt' | 'unread'): Promise<boolean> {
    const r = await readCapped(o.file, COPY_MAX_BYTES);
    if (r.state === 'missing') {
      tag = null;
      owed = null;
      return true;
    }
    if (r.state !== 'ok') {
      tellOwed(r.state === 'busy' ? `файл занят: ${r.error}` : `слишком большой файл: ${r.size} байт`);
      return false;
    }
    const kept = await setAside(r.bytes, reason);
    if ('error' in kept) {
      tellOwed(kept.error);
      return false;
    }
    copied(kept.copy, r.tag);
    return true;
  }

  /** One try; null: the memory is on disk, or a flushSync has written a newer one meanwhile. Else why not, Russian. */
  async function attempt(make: Make, fly: Flight): Promise<string | null> {
    if (owed !== null && !(await keepOwed(owed))) return 'не сохранена копия прежнего файла';
    try {
      let start = performance.now();
      const made = make();
      const ms = performance.now() - start;
      const f = await made;
      if (fly.stopped) return null;
      start = performance.now();
      const bytes = Buffer.from(encodeFog(f));
      lastMs = ms + performance.now() - start;
      if (!fits(bytes)) return TOO_BIG;
      await makeFolder(path.dirname(o.file));
      for (let i = 0; i < 2; i++) {
        const w = await replaceGuarded(o.file, bytes, tag, { tmpDir: o.tmpDir, flight: fly, delaysMs: probe.delaysMs, fault: probe.writeFault });
        if (fly.stopped) return null;
        if (w.state === 'written') {
          tag = w.tag;
          last = bytes.length;
          return null;
        }
        if (w.state === 'busy') return w.error;
        // changed from outside: the file is the server's own, the memory in this run replaces it
        tag = await currentTag();
        if (fly.stopped) return null;
      }
      return 'файл меняется другой программой';
    } catch (e) {
      return textOf(e);
    }
  }

  const asides = () => {
    try {
      return readdirSync(backupDir).filter((n) => n.endsWith('.pending.bin')).map((n) => path.join(backupDir, n));
    } catch {
      return []; // no copies at all
    }
  };

  /** The memory is in the file: the problem is over, and a copy of it in backups is not read any more. */
  function landed(): void {
    if (failingSince !== null) o.log(`Память тумана ${rel} записана`);
    failingSince = null;
    if (problem !== null) o.onProblem?.((problem = null));
    if (aside === null) return;
    aside = null;
    for (const copy of asides()) {
      try {
        const done = copy.replace(/\.pending\.bin$/, '.decided.bin');
        if (!existsSync(done)) renameSync(copy, done);
      } catch (e) {
        // the file is newer than the copy now, and `load` looks at that too
        o.log(`Копия памяти тумана ${shown(copy)} не отмечена: ${textOf(e)}`);
      }
    }
  }

  function failed(why: string): void {
    if (failingSince === null) o.log(`Память тумана ${rel} не записана: ${why}; буду пробовать ещё`);
    failingSince ??= clock();
    lastWhy = why;
    if (problem !== null || clock() - failingSince < PROBLEM_MS) return;
    problem = {
      file: rel, kind: 'busy', level: 'error', at: clock(), entity: null, serving: 'last-good', pending: true, actions: [],
      issues: [{ path: '', code: 'missing', level: 'error', msg: `память тумана не записывается: ${why}` }],
    };
    o.onProblem?.(problem);
  }

  async function write(make: Make, n: number): Promise<void> {
    if (n <= overtaken) {
      writes--;
      return;
    }
    const fly: Flight = { moving: null, stopped: false };
    flight = fly;
    const why = await attempt(make, fly);
    flight = null;
    writes--;
    if (fly.stopped) return;
    if (why === null) return landed();
    // the memory is taken anew at the next try: what changes meanwhile is in it
    if (n === asked) pending = make;
    // over the limit: told already; the next change of the fog tries again, and the exit keeps it in backups
    if (why === TOO_BIG) return;
    failed(why);
    if (!closed) wait(probe.retryMs ?? RETRY_MS);
  }

  const run = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const make = pending;
    const n = asked;
    pending = null;
    if (make === null) return writing;
    writes++;
    // a fault in one write must not end the ones after it
    writing = writing.catch(() => {}).then(() => write(make, n));
    return writing;
  };
  function wait(ms: number): void {
    if (timer !== null) return;
    timer = setTimeout(run, ms);
    timer.unref?.();
  }

  /** The memory an earlier run could not write, if the file has not been written since. */
  function leftAside(): FogFile | null {
    const at = (file: string) => {
      try {
        return statSync(file).mtimeMs;
      } catch {
        return -Infinity;
      }
    };
    const newest = asides().sort((a, b) => at(a) - at(b)).at(-1);
    if (newest === undefined || at(newest) < at(o.file)) return null;
    try {
      const bytes = readFileSync(newest);
      const f = decodeFog(new Uint8Array(bytes));
      aside = sha256(bytes);
      o.log(`Память тумана ${rel}: при прошлой остановке файл не записался, взята сохранённая тогда память ${shown(newest)}`);
      return f;
    } catch (e) {
      o.log(`Память тумана ${shown(newest)} не прочитана: ${textOf(e)}`);
      return null;
    }
  }

  async function loadFile(): Promise<FogFile | null> {
    owed = null;
    owedTold = false;
    const p = probe;
    const readOnce = () => readCapped(o.file, FOG_FILE_BYTES, p.readFault);
    // a file somebody holds (an antivirus, OneDrive) is the memory all the same: it is waited for
    const delays = p.delaysMs ?? DELAYS_MS;
    const waitMs = p.openWaitMs ?? OPEN_WAIT_MS;
    const t0 = performance.now();
    let r = await readOnce();
    for (let i = 0; r.state === 'busy' && performance.now() - t0 < waitMs; i++) {
      await sleep(delays.length > 0 ? delays[Math.min(i, delays.length - 1)] : 0);
      r = await readOnce();
    }
    if (r.state === 'missing') {
      tag = null;
      return null;
    }
    if (r.state === 'busy') {
      owed = 'unread';
      tag = null;
      o.log(`Память тумана ${rel} занята другой программой дольше ${Math.max(1, Math.round(waitMs / 1000))} с (${r.error}): туман начнётся с чистого листа, а прежний файл будет сохранён в backups перед первой записью`);
      return null;
    }
    /** Bytes that cannot be used go to backups first; without a copy every save tries it again before writing. */
    const broken = async (bytes: Uint8Array | null, fileTag: string, why: string): Promise<null> => {
      const kept = bytes === null ? { error: 'файл не прочитан целиком' } : await setAside(bytes, 'corrupt');
      if ('error' in kept) {
        owed = 'corrupt';
        owedTold = true;
        o.log(`Память тумана ${rel} испорчена (${why}): туман начнётся с чистого листа; копию сохранить не удалось (${kept.error}), она будет повторена при следующей записи, до неё файл не будет перезаписан`);
        return null;
      }
      tag = fileTag;
      o.log(`Память тумана ${rel} испорчена (${why}): туман начнётся с чистого листа, файл сохранён в ${shown(kept.copy)}`);
      return null;
    };
    if (r.state === 'too-big') {
      const whole = await readCapped(o.file, COPY_MAX_BYTES);
      const why = `слишком большой файл: ${r.size} байт`;
      return whole.state === 'ok' ? broken(whole.bytes, whole.tag, why) : broken(null, '', why);
    }
    try {
      const f = decodeFog(new Uint8Array(r.bytes));
      tag = r.tag;
      return f;
    } catch (e) {
      return broken(r.bytes, r.tag, textOf(e));
    }
  }

  /** The memory `make` gives now, written on this thread. Null: on disk. Else the bytes, and why not. */
  function writeNow(make: () => FogOut): { bytes: Buffer | null; why: string } | null {
    let bytes: Buffer | null = null;
    try {
      bytes = Buffer.from(encodeFog(make()));
      if (owed !== null) {
        let old: Buffer | null;
        try {
          old = readFileSync(o.file);
        } catch (e) {
          if (!absent(e)) {
            tellOwed(textOf(e));
            return { bytes, why: 'не сохранена копия прежнего файла' };
          }
          old = null;
        }
        if (old === null) {
          tag = null;
          owed = null;
        } else {
          const kept = setAsideSync(old, owed);
          if ('error' in kept) {
            tellOwed(kept.error);
            return { bytes, why: 'не сохранена копия прежнего файла' };
          }
          copied(kept.copy, sha256(old));
        }
      }
      if (!fits(bytes)) return { bytes, why: TOO_BIG };
      makeFolderSync(path.dirname(o.file));
      let r = replaceGuardedSync(o.file, bytes, tag, o.tmpDir);
      if (r === 'changed') {
        let now: string | null = null;
        try {
          now = sha256(readFileSync(o.file));
        } catch {
          now = null;
        }
        r = replaceGuardedSync(o.file, bytes, now, o.tmpDir);
      }
      if (r !== 'written') return { bytes, why: r === 'busy' ? 'файл занят' : 'файл меняется другой программой' };
      tag = sha256(bytes);
      last = bytes.length;
      return null;
    } catch (e) {
      return { bytes, why: textOf(e) };
    }
  }

  /** What the file did not take, kept in backups for the next `load`; true when it is there. */
  function keepAside(bytes: Buffer, why: string): boolean {
    // the folder is another server's: the next start would take this memory over the one that server wrote
    if (givenUp(o.file)) return true;
    // a server that stops asks more than once
    const hash = sha256(bytes);
    if (aside === hash) return true;
    const kept = setAsideSync(bytes, 'pending');
    if ('error' in kept) {
      o.log(`Память тумана ${rel} не записана при выходе (${why}) и не сохранена в backups: ${kept.error}`);
      return false;
    }
    aside = hash;
    o.log(`Память тумана ${rel} не записана при выходе (${why}); она сохранена в ${shown(kept.copy)}, следующий запуск её прочтёт`);
    return true;
  }

  function schedule(make: Make): void {
    pending = make;
    asked++;
    wait(o.delayMs ?? 2_000);
  }

  return {
    async load() {
      if (pending !== null || writes > 0) await run();
      if (pending !== null) return decodeFog(encodeFog(await pending()));
      const f = await loadFile();
      return leftAside() ?? f;
    },
    schedule,
    forget() {
      if (pending !== null || writes > 0 || existsSync(o.file) || asides().length > 0) schedule(() => ({ cellsId: '', chars: [] }));
    },
    async flush() {
      await run();
    },
    unsaved: () => pending !== null || writes > 0,
    stuck: () => (pending !== null || writes > 0) && (failingSince !== null || tooBig),
    async close() {
      closed = true;
      const until = performance.now() + CLOSE_TRY_MS;
      await run();
      while (pending !== null && !tooBig && performance.now() < until) {
        await sleep(Math.min(200, probe.retryMs ?? 200));
        await run();
      }
      if (pending === null) return;
      try {
        const f = await pending();
        // a failed copy leaves it to flushSync, the last word of the process
        if (keepAside(Buffer.from(encodeFog(f)), lastWhy)) pending = null;
      } catch (e) {
        o.log(`Память тумана ${rel} не сохранена: ${textOf(e)}`);
      }
    },
    flushSync(make) {
      if (pending === null && writes === 0) return;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      // a write on its way lands before this one or not at all
      if (flight !== null) {
        settleFlight(flight);
        flight.stopped = true;
      }
      overtaken = asked++;
      const left = writeNow(make);
      if (left === null) {
        pending = null;
        return landed();
      }
      pending ??= make;
      if (left.bytes !== null) keepAside(left.bytes, left.why);
      if (left.why === TOO_BIG) return;
      failingSince ??= clock();
      failed(left.why);
      // a server that goes on after a fault tries again
      if (!closed) wait(probe.retryMs ?? RETRY_MS);
    },
    lastBytes: () => last,
    lastMs: () => lastMs,
  };
}
