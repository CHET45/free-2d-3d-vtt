// Copies of campaign files, kept under backups/<collection>/<id>/. A timed copy is made before a replace at
// most once in ten minutes, so an evening of edits does not rotate the history away; the first of each day is kept
// once more as .daily for thirty days; a copy with a reason is made every time something could lose somebody's work.
//
// Names are <YYYYMMDD-HHMMSS>[-<n>][.<reason>].json. The stamp is UTC: names then sort by time on any clock
// setting. <n> tells apart copies of one second.

import fs from 'node:fs';
import { mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Result } from '../../shared/issue.ts';
import type { Collection, Id } from '../../shared/model.ts';
import { absent, inPlace } from './atomic.ts';

/** 'pending': edits the server held in memory and could not write when it stopped; 'decided': such a copy once they are in the file after all, or the GM took them or turned them down. 'returned': a .deleted copy the GM brought back since. 'lenient': a file read with something left out. 'fit': the table right after its map got another size. */
export type BackupReason = 'overridden' | 'outside' | 'deleted' | 'returned' | 'broken' | 'corrupt' | 'pending' | 'decided' | 'lenient' | 'start' | 'replaced' | 'map' | 'level' | 'meta' | 'fit' | 'cleared' | `v${number}`;

/** A collection of the table, or a folder of the campaign the server or a tool writes outside them. */
export type BackupFolder = Collection | 'library' | 'library-drafts' | 'scenes' | 'scene-notes' | 'scene-list';

export interface Backups {
  /**
   * Without a reason: copies when the newest timed copy is older than 10 min. With one: always. Then prunes.
   * Answers with the path of the copy, or with null when none was due.
   */
  keep(collection: BackupFolder, id: Id, bytes: Uint8Array, reason?: BackupReason): Promise<string | null>;
  /** A copy with a reason, synchronously: for a process that is exiting, and for a kit taken in one step (server/kits.ts). Answers with its path. */
  keepSync(collection: BackupFolder, id: Id, bytes: Uint8Array, reason: BackupReason): string;
  /** The copies made for one reason, or for those `reason` says yes to (null: a timed copy), newest first, each with its moment (ms); one that cannot be read is left out. */
  copies(collection: BackupFolder, id: Id, reason: BackupReason | ((reason: string | null) => boolean)): Promise<Array<{ at: number; reason: string | null; bytes: Buffer }>>;
  /** The newest copy that `parse` accepts among those a file may fall back to (`fallsBack`). */
  newestValid<T>(collection: Collection, id: Id, parse: (bytes: Uint8Array) => Result<T>): Promise<{ value: T; bytes: Buffer } | null>;
  /** The ids that have a .pending copy. */
  withPending(collection: Collection): Promise<Id[]>;
  /**
   * The newest .pending copy that `parse` accepts: its file name and moment (ms, whole seconds). null: none, or the entity
   * was removed since (a .deleted copy after it, brought back or not).
   */
  newestPending<T>(collection: Collection, id: Id, parse: (bytes: Uint8Array) => Result<T>): Promise<Pending<T> | null>;
  /**
   * The .pending copy `name` is offered no more, with `older` neither are the ones made before it: renamed to .decided,
   * their bytes stay as they are. Throws what the disk throws.
   */
  decided(collection: Collection, id: Id, name: string, older: boolean): void;
  /** What was removed from a collection and never brought back: every .deleted copy, the newest `max` of them, newest first. */
  removed(collection: BackupFolder, max: number): Promise<Removed[]>;
  /** One of them by its name; null: there is none, or it was brought back. */
  removedOne(collection: BackupFolder, id: Id, copy: string): Promise<Removed | null>;
  /**
   * A thing stands in its folder again without «Вернуть»: a removal that failed, a file put back by hand. The newest .deleted
   * copy, when `same` says that it is that very thing, is no longer offered as removed. Throws what the disk throws.
   */
  cameBack(collection: BackupFolder, id: Id, same: (bytes: Buffer) => boolean): Promise<void>;
  /** The .deleted copy was brought back: renamed to .returned, its bytes stay. Throws what the disk throws. */
  returned(collection: BackupFolder, id: Id, copy: string): Promise<void>;
}

/** A copy made at a removal: its file name and moment (ms, whole seconds). */
export interface Removed { id: Id; copy: string; at: number; bytes: Buffer }

export interface Pending<T> { name: string; at: number; value: T }

const TIMED_EVERY_MS = 600_000;
const KEEP_TIMED = 12;
const KEEP_PER_REASON = 10;
/** The first timed copy of each day (UTC) is kept a second time as .daily, outside the count of timed copies. */
const KEEP_DAILY = 30;
/** Reasons whose copies are kept longer than KEEP_PER_REASON. */
const KEEP_OF: Record<string, number> = { daily: KEEP_DAILY, map: 20 };

/**
 * Reasons of a state somebody set aside: the file a restore replaced, an edit made outside that the server wrote over,
 * the broken bytes, edits never written. Such a copy goes back only by its name, never as «the newest».
 */
const SET_ASIDE = new Set(['cleared', 'replaced', 'outside', 'corrupt', 'pending', 'decided']);

/** Whether a copy of this reason (null: timed) may stand in as the newest copy: timed, daily, start, lenient, vN. */
export const fallsBack = (reason: string | null): boolean => reason === null || !SET_ASIDE.has(reason);

const NAME_RE = /^(\d{8}-\d{6})(?:-(\d+))?(?:\.([a-z][a-z0-9]*))?\.json$/;
/** An id becomes a folder name here, also the id of a scene, which the id rule of entities does not bind. */
const FOLDER_RE = /^[A-Za-z0-9_-]{1,64}$/;
const REASON_RE = /^[a-z][a-z0-9]*$/;

interface Copy { name: string; stamp: string; n: number; reason: string | null }

const codeOf = (e: unknown) => (typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string' ? e.code : '');

function stampOf(ms: number): string {
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10).replaceAll('-', '')}-${iso.slice(11, 19).replaceAll(':', '')}`;
}

function timeOf(stamp: string): number {
  const part = (from: number, to: number) => Number(stamp.slice(from, to));
  return Date.UTC(part(0, 4), part(4, 6) - 1, part(6, 8), part(9, 11), part(11, 13), part(13, 15));
}

async function markReturned(folder: string, copy: string): Promise<void> {
  const to = path.join(folder, copy.replace(/\.deleted\.json$/, '.returned.json'));
  // the numbers of a second are shared by all reasons, so the name is free; a rename must never land on a copy
  if (!fs.existsSync(to)) await rename(path.join(folder, copy), to);
}

const byAge = (a: Copy, b: Copy) => (a.stamp === b.stamp ? a.n - b.n : a.stamp < b.stamp ? -1 : 1);

/** A copy this far ahead of the clock was made before the clock was set back, not a moment ago. */
const AHEAD_MS = 60_000;

/**
 * Oldest first, as the copies were made: ones from the future (the clock was set back since) are older than any made by
 * the clock as it goes now. By the names alone every new copy would be the oldest, the first to be pruned.
 */
function asMade<C extends { stamp: string }>(copies: C[], now: number): C[] {
  const line = stampOf(now + AHEAD_MS);
  const ahead = copies.filter((c) => c.stamp > line);
  return ahead.length === 0 ? copies : [...ahead, ...copies.filter((c) => c.stamp <= line)];
}

async function copiesIn(folder: string): Promise<Copy[]> {
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (e) {
    if (absent(e)) return [];
    throw e;
  }
  const copies: Copy[] = [];
  for (const name of names) {
    const m = NAME_RE.exec(name);
    if (m) copies.push({ name, stamp: m[1], n: m[2] === undefined ? 1 : Number(m[2]), reason: m[3] ?? null });
  }
  return copies.sort(byAge);
}

/** Copies of the players' keys are as private as the keys (server/store/atomic.ts `modeOf`): backups/players/<id>/. */
const copyMode = (folder: string): number => (path.basename(path.dirname(folder)) === 'players' ? 0o600 : 0o666);

/**
 * Copies a store keeps on its own in `folder` (the fog's .bin, server/fog-store.ts) by the rule of the others: the newest
 * KEEP_PER_REASON of each reason stay, and `made`, the one just written, always. Only names `name` reads are counted
 * and removed, as [stamp, n, reason]; any other file of the folder stays. `now`: the clock the stamps are made by. Answers
 * with the number removed. Never throws.
 */
export function pruneOwn(folder: string, name: (file: string) => [stamp: string, n: number, reason: string] | null, made?: string, now = Date.now()): number {
  let removed = 0;
  try {
    const by = new Map<string, Array<{ file: string; stamp: string; n: number }>>();
    for (const file of fs.readdirSync(folder)) {
      const m = name(file);
      if (!m) continue;
      const [stamp, n, reason] = m;
      by.set(reason, [...(by.get(reason) ?? []), { file, stamp, n }]);
    }
    for (const list of by.values()) {
      const line = asMade(list.sort((a, b) => (a.stamp === b.stamp ? a.n - b.n : a.stamp < b.stamp ? -1 : 1)), now);
      for (const old of line.slice(0, Math.max(0, line.length - KEEP_PER_REASON))) {
        if (old.file === made) continue;
        fs.rmSync(path.join(folder, old.file), { force: true });
        removed++;
      }
    }
  } catch {
    // a folder that cannot be read keeps what it has: the next copy tries again
  }
  return removed;
}

/**
 * A copy is never written over another one. Copies of one second are numbered across every reason, so the
 * newest of them is still known.
 */
async function writeCopy(folder: string, stamp: string, reason: string | null, bytes: Uint8Array): Promise<string> {
  const taken = (await copiesIn(folder)).filter((c) => c.stamp === stamp).map((c) => c.n);
  for (let n = taken.length > 0 ? Math.max(...taken) + 1 : 1; ; n++) {
    const file = path.join(folder, `${stamp}${n > 1 ? `-${n}` : ''}${reason === null ? '' : `.${reason}`}.json`);
    let handle;
    try {
      handle = await open(file, 'wx', copyMode(folder));
    } catch (e) {
      if (codeOf(e) === 'EEXIST' && n < 1000) continue;
      throw e;
    }
    try {
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch (e) {
      await rm(file, { force: true }).catch(() => {});
      throw e;
    }
    return file;
  }
}

function copiesInSync(folder: string): Copy[] {
  let names: string[];
  try {
    names = fs.readdirSync(folder);
  } catch (e) {
    if (absent(e)) return [];
    throw e;
  }
  const copies: Copy[] = [];
  for (const name of names) {
    const m = NAME_RE.exec(name);
    if (m) copies.push({ name, stamp: m[1], n: m[2] === undefined ? 1 : Number(m[2]), reason: m[3] ?? null });
  }
  return copies.sort(byAge);
}

export function openBackups(dir: string, clock: () => number): Backups {
  /** Per folder: when its newest timed copy was made, so that a save does not list the folder every time. */
  const lastTimed = new Map<string, number>();

  function folderOf(collection: BackupFolder, id: Id): string {
    if (!FOLDER_RE.test(id)) throw new Error(`backups: "${id}" cannot name a folder`);
    return path.join(dir, collection, id);
  }

  async function newestTimed(folder: string): Promise<number | null> {
    const known = lastTimed.get(folder);
    if (known !== undefined) return known;
    const timed = asMade(await copiesIn(folder), clock()).filter((c) => c.reason === null);
    if (timed.length === 0) return null;
    const at = timeOf(timed[timed.length - 1].stamp);
    lastTimed.set(folder, at);
    return at;
  }

  /** `made`: the copies just written, which stay whatever the clock says. */
  async function prune(folder: string, made: ReadonlySet<string>): Promise<void> {
    const groups = new Map<string | null, Copy[]>();
    for (const copy of asMade(await copiesIn(folder), clock())) {
      const group = groups.get(copy.reason);
      if (group) group.push(copy);
      else groups.set(copy.reason, [copy]);
    }
    const extra: Copy[] = [];
    for (const [reason, group] of groups) {
      const keep = reason === null ? KEEP_TIMED : KEEP_OF[reason] ?? KEEP_PER_REASON;
      extra.push(...group.slice(0, Math.max(0, group.length - keep)).filter((c) => !made.has(c.name)));
    }
    await Promise.all(extra.map((copy) => rm(path.join(folder, copy.name), { force: true }).catch(() => {})));
  }

  return {
    async keep(collection, id, bytes, reason) {
      const folder = folderOf(collection, id);
      if (reason !== undefined && !REASON_RE.test(reason)) throw new Error(`backups: "${reason}" cannot be part of a file name`);
      const now = clock();
      if (reason === undefined) {
        const last = await newestTimed(folder);
        // a newest copy from the future means the clock was set back: the rule cannot be judged, so copy
        if (last !== null && now >= last && now - last < TIMED_EVERY_MS) return null;
      }
      inPlace(folder);
      await mkdir(folder, { recursive: true });
      const stamp = stampOf(now);
      const file = await writeCopy(folder, stamp, reason ?? null, bytes);
      const made = new Set([path.basename(file)]);
      if (reason === undefined) {
        lastTimed.set(folder, now);
        // an evening rotates the twelve timed copies away; one a day keeps the weeks before it
        const day = stamp.slice(0, 8);
        if (!(await copiesIn(folder)).some((c) => c.reason === 'daily' && c.stamp.startsWith(day))) made.add(path.basename(await writeCopy(folder, stamp, 'daily', bytes)));
      }
      await prune(folder, made);
      return file;
    },

    keepSync(collection, id, bytes, reason) {
      const folder = folderOf(collection, id);
      if (!REASON_RE.test(reason)) throw new Error(`backups: "${reason}" cannot be part of a file name`);
      inPlace(folder);
      fs.mkdirSync(folder, { recursive: true });
      const stamp = stampOf(clock());
      const copies = copiesInSync(folder);
      const taken = copies.filter((c) => c.stamp === stamp).map((c) => c.n);
      for (let n = taken.length > 0 ? Math.max(...taken) + 1 : 1; ; n++) {
        const file = path.join(folder, `${stamp}${n > 1 ? `-${n}` : ''}.${reason}.json`);
        let fd;
        try {
          fd = fs.openSync(file, 'wx', copyMode(folder));
        } catch (e) {
          if (codeOf(e) === 'EEXIST' && n < 1000) continue;
          throw e;
        }
        try {
          fs.writeFileSync(fd, bytes);
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
        const same = asMade(copiesInSync(folder), clock()).filter((c) => c.reason === reason);
        for (const old of same.slice(0, Math.max(0, same.length - KEEP_PER_REASON))) if (old.name !== path.basename(file)) fs.rmSync(path.join(folder, old.name), { force: true });
        return file;
      }
    },

    async copies(collection, id, reason) {
      const folder = folderOf(collection, id);
      const out: Array<{ at: number; reason: string | null; bytes: Buffer }> = [];
      for (const copy of asMade(await copiesIn(folder), clock()).reverse()) {
        if (typeof reason === 'function' ? !reason(copy.reason) : copy.reason !== reason) continue;
        const bytes = await readFile(path.join(folder, copy.name)).catch(() => null);
        if (bytes) out.push({ at: timeOf(copy.stamp), reason: copy.reason, bytes });
      }
      return out;
    },

    async newestValid(collection, id, parse) {
      const folder = folderOf(collection, id);
      const copies = asMade(await copiesIn(folder), clock());
      for (let i = copies.length - 1; i >= 0; i--) {
        if (!fallsBack(copies[i].reason)) continue;
        try {
          const bytes = await readFile(path.join(folder, copies[i].name));
          const parsed = parse(bytes);
          if (parsed.ok) return { value: parsed.value, bytes };
        } catch {
          // a copy that cannot be read is no copy; the next older one is tried
        }
      }
      return null;
    },

    async withPending(collection) {
      const ids = await readdir(path.join(dir, collection)).catch((e: unknown) => {
        if (absent(e)) return [];
        throw e;
      });
      const out: Id[] = [];
      for (const id of ids) {
        // a stray file among the folders holds no copies
        const copies = await copiesIn(path.join(dir, collection, id)).catch(() => []);
        if (copies.some((c) => c.reason === 'pending')) out.push(id);
      }
      return out;
    },

    async newestPending(collection, id, parse) {
      const folder = folderOf(collection, id);
      const copies = asMade(await copiesIn(folder), clock());
      for (let i = copies.length - 1; i >= 0 && copies[i].reason !== 'deleted' && copies[i].reason !== 'returned'; i--) {
        if (copies[i].reason !== 'pending') continue;
        const bytes = await readFile(path.join(folder, copies[i].name)).catch(() => null);
        const parsed = bytes && parse(bytes);
        if (parsed?.ok) return { name: copies[i].name, at: timeOf(copies[i].stamp), value: parsed.value };
      }
      return null;
    },

    decided(collection, id, name, older) {
      const folder = folderOf(collection, id);
      const copies = asMade(copiesInSync(folder), clock());
      const last = copies.findIndex((c) => c.name === name);
      for (const copy of copies.slice(older ? 0 : Math.max(0, last), last + 1)) {
        if (copy.reason !== 'pending') continue;
        const to = path.join(folder, copy.name.replace(/\.pending\.json$/, '.decided.json'));
        // the numbers of a second are shared by all reasons, so the name is free; a rename must never land on a copy
        if (!fs.existsSync(to)) fs.renameSync(path.join(folder, copy.name), to);
      }
    },

    async removed(collection, max) {
      const ids = await readdir(path.join(dir, collection)).catch((e: unknown) => {
        if (absent(e)) return [];
        throw e;
      });
      const found: Array<Copy & { id: Id }> = [];
      for (const id of ids) {
        // a stray file among the folders holds no copies
        const copies = await copiesIn(path.join(dir, collection, id)).catch(() => []);
        found.push(...copies.filter((c) => c.reason === 'deleted').map((c) => ({ ...c, id })));
      }
      const out: Removed[] = [];
      for (const c of asMade(found.sort(byAge), clock()).reverse().slice(0, max)) {
        const bytes = await readFile(path.join(dir, collection, c.id, c.name)).catch(() => null);
        if (bytes) out.push({ id: c.id, copy: c.name, at: timeOf(c.stamp), bytes });
      }
      return out;
    },

    async removedOne(collection, id, copy) {
      const folder = folderOf(collection, id);
      const found = (await copiesIn(folder)).find((c) => c.name === copy && c.reason === 'deleted');
      return found ? { id, copy, at: timeOf(found.stamp), bytes: await readFile(path.join(folder, copy)) } : null;
    },

    returned: (collection, id, copy) => markReturned(folderOf(collection, id), copy),

    async cameBack(collection, id, same) {
      const folder = folderOf(collection, id);
      const last = asMade((await copiesIn(folder)).filter((c) => c.reason === 'deleted'), clock()).at(-1);
      if (last && same(await readFile(path.join(folder, last.name)))) await markReturned(folder, last.name);
    },
  };
}
