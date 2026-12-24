// The fog's memory on disk: campaign/fog/<scene>.bin, its own file beside the table file (binary and tied to the
// geometry), written through the atomic store and debounced. Per character: the explored cells as their keys (which
// survive a new cell table, server/fog-cells.ts), the figurines it has met and its ghosts (the public view of each
// thing as it last saw it, with the points that show the place empty again). Undo of an object edit does not undo it.
//
// Format «FOG1»: the 4 magic bytes, the length of the JSON part (u32, little endian), the JSON part (UTF-8), then per
// character its explored keys (server/fog-keys.ts), raw-deflated on their own, so the worker of the cells can pack a
// character's keys and the main thread only joins the parts. The JSON part: { v: 1, cellsId, chars: [{ id, n, at, len,
// met, ghosts }] }, `at`/`len` the character's deflated bytes after the JSON part and `n` the number of keys.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AssetId, Id, Look, Vec3 } from '../shared/model.ts';
import { packKeys, unpackKeys } from './fog-keys.ts';
import { DELAYS_MS, readCapped, replaceGuarded, replaceGuardedSync, sha256 } from './store/atomic.ts';

export { packKeys, unpackKeys };

/** A thing as a character last saw it: its public view at that moment, and where to look to see the place empty. */
export interface StoredGhost {
  key: string; at: number; view: unknown; points: Vec3[];
  /** How it looked (server/fog.ts `Seen.card`); absent in a file older than the traces. */
  card?: GhostCard;
}
export type GhostCard = { name: string; look: Look; portrait: AssetId | null } | 'thing';

export interface FogFile {
  /** The cell table the keys were taken from (server/fog.ts `cellsIdOf`). */
  cellsId: string;
  chars: Array<{ id: Id; explored: Float64Array; met: Id[]; ghosts: StoredGhost[] }>;
}

/** A character's explored keys already packed and deflated (by the worker of the cells): `n` keys. */
export interface PackedKeys { n: number; deflated: Uint8Array }

/** What is written: as a file reads, but a character's keys may come packed. */
export interface FogOut {
  cellsId: string;
  chars: Array<{ id: Id; explored: Float64Array | PackedKeys; met: Id[]; ghosts: StoredGhost[] }>;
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
    const entry = { id: c.id, n: parts[i].n, at, len: parts[i].deflated.length, met: c.met, ghosts: c.ghosts };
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
    && (c.portrait === null || typeof c.portrait === 'string');
};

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
    const c = raw as { id?: unknown; n?: unknown; at?: unknown; len?: unknown; met?: unknown; ghosts?: unknown };
    const ints = [c.n, c.at, c.len].every((x) => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0);
    if (typeof c.id !== 'string' || !ints || !Array.isArray(c.met) || !Array.isArray(c.ghosts)) throw new RangeError('bad character entry');
    const at = c.at as number, n = c.len as number;
    if (at + n > body.length) throw new RangeError('character bytes out of the file');
    const ghosts: StoredGhost[] = [];
    for (const g of c.ghosts as unknown[]) {
      const x = g as Partial<StoredGhost>;
      if (typeof x.key !== 'string' || typeof x.at !== 'number' || typeof x.view !== 'object' || x.view === null
        || !Array.isArray(x.points) || !x.points.every(isVec3)) throw new RangeError('bad ghost');
      ghosts.push({ key: x.key, at: x.at, view: x.view, points: x.points, ...(isCard(x.card) ? { card: x.card } : {}) });
    }
    let inflated: Uint8Array;
    try {
      inflated = new Uint8Array(inflateRawSync(body.subarray(at, at + n), { maxOutputLength: FOG_FILE_BYTES * 4 }));
    } catch {
      throw new RangeError('broken keys of a character');
    }
    chars.push({
      id: c.id, explored: unpackKeys(inflated, c.n as number),
      met: (c.met as unknown[]).filter((m): m is string => typeof m === 'string'), ghosts,
    });
  }
  return { cellsId: h.cellsId, chars };
}

/** The largest memory file copied aside before it is written over (a larger one is never written over). */
const COPY_MAX_BYTES = FOG_FILE_BYTES * 4;
/** How long a memory file in use at start is waited for, as the table file is (server/store/owned.ts). */
const OPEN_WAIT_MS = 15_000;

export interface FogStore {
  /**
   * The file as on disk; null when there is none or it cannot be used (logged). A file in use is waited for; one still
   * in use is copied to backups before the first write, a broken one at once, and without a copy it is never written.
   */
  load(): Promise<FogFile | null>;
  /** Writes what `make` gives in `delayMs`, once for any number of calls meanwhile; `make` may answer later. */
  schedule(make: () => FogOut | Promise<FogOut>): void;
  /** Writes what is scheduled now. */
  flush(): Promise<void>;
  /** The same, synchronously, with what `make` gives now: a process that is exiting. */
  flushSync(make: () => FogOut): void;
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
  /** Tests only: a fault before each read at start, the waits between reads, how long they last, a fault of a copy. */
  probe?: { readFault?: () => void; delaysMs?: readonly number[]; openWaitMs?: number; copyFault?: () => void };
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
  let pending: (() => FogOut | Promise<FogOut>) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let writing: Promise<void> = Promise.resolve();
  let last = 0;
  let lastMs = 0;

  async function currentTag(): Promise<string | null> {
    const r = await readCapped(o.file, FOG_FILE_BYTES * 2);
    if (r.state === 'ok') return r.tag;
    if (r.state === 'missing') return null;
    throw new Error(r.state === 'busy' ? r.error : 'файл слишком большой');
  }

  const shown = (copy: string) => path.relative(campaignDir, copy).split(path.sep).join('/');
  const copyName = (reason: string, n: number) => {
    const iso = new Date().toISOString();
    const stamp = `${iso.slice(0, 10).replaceAll('-', '')}-${iso.slice(11, 19).replaceAll(':', '')}`;
    return path.join(backupDir, `${stamp}${n > 1 ? `-${n}` : ''}.${reason}.bin`);
  };
  /** Somebody's bytes copied to backups before the server writes its own over them: the copy, or why there is none. */
  async function setAside(bytes: Uint8Array, reason: 'corrupt' | 'unread'): Promise<{ copy: string } | { error: string }> {
    try {
      await mkdir(backupDir, { recursive: true });
      for (let n = 1; n <= 20; n++) {
        const copy = copyName(reason, n);
        const w = await replaceGuarded(copy, Buffer.from(bytes), null, { tmpDir: o.tmpDir, delaysMs: probe.delaysMs, fault: probe.copyFault });
        if (w.state === 'written') return { copy };
        if (w.state === 'busy') return { error: w.error };
      }
      return { error: 'все имена копий этой секунды заняты' };
    } catch (e) {
      return { error: textOf(e) };
    }
  }
  function setAsideSync(bytes: Uint8Array, reason: 'corrupt' | 'unread'): { copy: string } | { error: string } {
    try {
      mkdirSync(backupDir, { recursive: true });
      for (let n = 1; n <= 20; n++) {
        const copy = copyName(reason, n);
        if (existsSync(copy)) continue;
        writeFileSync(copy, bytes);
        return { copy };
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
    o.log(`Память тумана ${rel} не записана: копия прежнего файла не сохранена (${why}); она будет повторена при следующей записи, до неё файл не будет перезаписан`);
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

  async function write(make: () => FogOut | Promise<FogOut>): Promise<void> {
    if (owed !== null && !(await keepOwed(owed))) return;
    let bytes: Buffer;
    try {
      let start = performance.now();
      const made = make();
      const ms = performance.now() - start;
      const f = await made;
      start = performance.now();
      bytes = Buffer.from(encodeFog(f));
      lastMs = ms + performance.now() - start;
    } catch (e) {
      o.log(`Память тумана не записана: ${textOf(e)}`);
      return;
    }
    try {
      await mkdir(path.dirname(o.file), { recursive: true });
      for (let attempt = 0; attempt < 2; attempt++) {
        const w = await replaceGuarded(o.file, bytes, tag, { tmpDir: o.tmpDir });
        if (w.state === 'written') {
          tag = w.tag;
          last = bytes.length;
          return;
        }
        if (w.state === 'busy') {
          o.log(`Память тумана ${rel} не записана: ${w.error}`);
          return;
        }
        // changed from outside: the file is the server's own, the memory in this run replaces it
        tag = await currentTag();
      }
      o.log(`Память тумана ${rel} не записана: файл меняется другой программой`);
    } catch (e) {
      o.log(`Память тумана ${rel} не записана: ${textOf(e)}`);
    }
  }

  const run = () => {
    timer = null;
    const make = pending;
    pending = null;
    if (make === null) return writing;
    writing = writing.then(() => write(make));
    return writing;
  };

  return {
    async load() {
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
    },
    schedule(make) {
      pending = make;
      if (timer === null) {
        timer = setTimeout(run, o.delayMs ?? 2_000);
        timer.unref?.();
      }
    },
    async flush() {
      if (timer !== null) clearTimeout(timer);
      await run();
    },
    flushSync(make) {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (pending === null) return;
      pending = null;
      if (owed !== null) {
        let old: Buffer | null;
        try {
          old = readFileSync(o.file);
        } catch (e) {
          if ((e as { code?: unknown }).code !== 'ENOENT') return tellOwed(textOf(e));
          old = null;
        }
        if (old === null) {
          tag = null;
          owed = null;
        } else {
          const kept = setAsideSync(old, owed);
          if ('error' in kept) return tellOwed(kept.error);
          copied(kept.copy, sha256(old));
        }
      }
      try {
        const bytes = Buffer.from(encodeFog(make()));
        mkdirSync(path.dirname(o.file), { recursive: true });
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
        if (r === 'written') {
          tag = sha256(bytes);
          last = bytes.length;
        } else {
          o.log(`Память тумана ${rel} не записана при выходе (${r})`);
        }
      } catch (e) {
        o.log(`Память тумана ${rel} не записана при выходе: ${textOf(e)}`);
      }
    },
    lastBytes: () => last,
    lastMs: () => lastMs,
  };
}
