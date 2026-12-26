// A folder watched by listing it at an interval. fs.watch is not used: on Windows it can abort the process
// when the folder is reached through a short path, and it loses events. A file is reported once its stat has
// been the same on two passes in a row, so a save that is still in progress is never read.

import { mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { inPlace, inPlaceSoon } from './atomic.ts';

export interface FileStat { mtimeMs: number; size: number }

export interface DirPoller {
  /** Forget what is known about a file: its next stable state is reported even if unchanged. */
  kick(name: string): void;
  /** Record a state the server itself produced, so it is not reported. */
  wrote(name: string, st: FileStat | null): void;
  /** One pass now. The timer calls this; tests call it directly. */
  tick(): Promise<void>;
  close(): void;
}

/** A stat, null for "no such file", undefined for "not known". */
type Known = FileStat | null | undefined;

interface Watched {
  /** What the store last reconciled or wrote. */
  told: Known;
  /** What the previous pass found. */
  seen: Known;
}

/** What is not known equals nothing, itself included. */
function same(a: Known, b: Known): boolean {
  if (a === undefined || b === undefined) return false;
  if (a === null || b === null) return a === b;
  return a.mtimeMs === b.mtimeMs && a.size === b.size;
}

const codeOf = (e: unknown) => (typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string' ? e.code : '');
const textOf = (e: unknown) => codeOf(e) || (e instanceof Error ? e.message : String(e));

/**
 * `onChanged(name, present)` fires when a file's stat differs from the last told state and was the same on two
 * consecutive ticks. `everyMs`: 700 by default, 0 for no timer. `log` gets one Russian line per trouble.
 */
export function pollDir(
  dir: string,
  accept: (name: string) => boolean,
  onChanged: (name: string, present: boolean) => void,
  o: { everyMs?: number; log?(line: string): void } = {},
): DirPoller {
  const files = new Map<string, Watched>();
  const folder = path.basename(dir);
  /** Names whose state was set from outside while a pass held a stat of them that is older. */
  let touched: Set<string> | null = null;
  let closed = false;
  let unlisted = false;
  let waiting = 0;
  let chain: Promise<void> = Promise.resolve();

  const say = (line: string) => o.log?.(line);

  /** Null when the folder cannot be listed now. */
  async function list(): Promise<string[] | null> {
    try {
      let names: string[];
      // an empty folder in place of the campaign lists well, and every file would count as deleted
      await inPlaceSoon(dir);
      try {
        names = await readdir(dir);
      } catch (e) {
        if (codeOf(e) !== 'ENOENT') throw e;
        inPlace(dir);
        await mkdir(dir, { recursive: true });
        names = [];
      }
      unlisted = false;
      return names;
    } catch (e) {
      if (!unlisted) say(`Папка ${folder} не читается (${textOf(e)}); повторяю попытки`);
      unlisted = true;
      return null;
    }
  }

  /** Undefined when the file can be neither read nor called missing: its state is left as it is. */
  async function statOf(name: string): Promise<Known> {
    try {
      const st = await stat(path.join(dir, name));
      return st.isFile() ? { mtimeMs: st.mtimeMs, size: st.size } : null;
    } catch (e) {
      const code = codeOf(e);
      return code === 'ENOENT' || code === 'ENOTDIR' ? null : undefined;
    }
  }

  function step(name: string, now: FileStat | null): void {
    const w = files.get(name) ?? { told: null, seen: undefined };
    let report = false;
    if (same(now, w.told)) {
      w.seen = now;
    } else if (same(now, w.seen)) {
      w.told = now;
      report = true;
    } else {
      w.seen = now;
    }
    // a file that is gone and known to be gone needs no memory
    if (w.told === null && w.seen === null) files.delete(name);
    else files.set(name, w);
    if (!report) return;
    try {
      onChanged(name, now !== null);
    } catch (e) {
      say(`Сбой при обработке файла ${folder}/${name}: ${textOf(e)}`);
    }
  }

  async function pass(): Promise<void> {
    if (closed) return;
    const listed = await list();
    if (listed === null || closed) return;
    const names = new Set(files.keys());
    for (const name of listed) if (accept(name)) names.add(name);
    const sorted = [...names].sort();
    touched = new Set();
    try {
      const stats = await Promise.all(sorted.map(statOf));
      for (let i = 0; i < sorted.length && !closed; i++) {
        const now = stats[i];
        if (now !== undefined && !touched.has(sorted[i])) step(sorted[i], now);
      }
    } finally {
      touched = null;
    }
  }

  function tick(): Promise<void> {
    waiting++;
    chain = chain
      .then(pass)
      .catch((e) => say(`Сбой при опросе папки ${folder}: ${textOf(e)}`))
      .finally(() => {
        waiting--;
      });
    return chain;
  }

  const everyMs = o.everyMs ?? 700;
  let timer: ReturnType<typeof setInterval> | null = null;
  if (everyMs > 0) {
    // a pass that outlasts the interval is not queued twice
    timer = setInterval(() => {
      if (waiting === 0) void tick();
    }, everyMs);
    timer.unref();
  }

  return {
    kick(name) {
      touched?.add(name);
      files.set(name, { told: undefined, seen: undefined });
    },
    wrote(name, st) {
      touched?.add(name);
      if (st === null) files.delete(name);
      else files.set(name, { told: { mtimeMs: st.mtimeMs, size: st.size }, seen: { mtimeMs: st.mtimeMs, size: st.size } });
    },
    tick,
    close() {
      closed = true;
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
