// What went from one file of a folder to another takes two writes, the file it came to first (collection.ts `Hold`): a computer
// that stops between them has it in both. So before the first of them campaign/.runtime/handover-<folder>.json gets what the
// other files become once that one is there. The next start compares the files by their hashes and brings it to the end.

import { rm } from 'node:fs/promises';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { makeFolder, readCapped, replaceGuarded, replaceGuardedSync, settleFlight, sha256 } from './atomic.ts';
import type { Flight, ReplaceResult } from './atomic.ts';

/** `text`: what this file becomes. `was`: the hashes it may have until then; with any other one it was written since. */
export interface Rest { name: string; was: string[]; text: string }
/**
 * All there is to do once the file `on` has the hash `tag`, whatever the plans before it say. A later one stands beside the
 * one before until its file is written. `from`: the hash `on` had before that, null for no file.
 */
interface Plan { on: string; from?: string | null; tag: string; rest: Rest[] }
/**
 * The same for edits that wait in backups until the GM takes them, `copy` there. What differs between `whole`, the giver with
 * all that is in no other file yet, and `text` leaves his file once `on` has it. `own`: the copy of his own edits, which are
 * without the thing; what differs between `text` and `back` comes into them again while `on` has it not.
 */
export interface Given { name: string; whole: string; text: string; back: string; own?: string }
/** `refused`: the GM did not want the edits of `on`, and those of the giver are not decided about yet. */
export interface Waiting { on: string; copy: string; rest: Given[]; refused?: true }

export interface Handover {
  /** A plan names this file: its next write is to be told here. */
  names(name: string): boolean;
  /** Files between which the last run left a thing and which were changed since: it may be at both, nothing was written there. */
  torn: string[];
  /** `name`, which has the hash `from`, is about to get the bytes with the hash `tag`, and then `rest` is left to do. True: `keep` has to be over before that. */
  about(name: string, from: string | null, tag: string, rest: Rest[]): boolean;
  keep(): Promise<void>;
  keepSync(): void;
  /** The file has this hash now. */
  written(name: string, tag: string): void;
  /** The bytes with this hash did not get there. */
  failed(name: string, tag: string): void;
  /** A flush at once begins: a plan on its way is of before it, and does not land after it. */
  halt(): void;
  /** What is left to do once the edits of `name` that an earlier run kept as `copy` are taken. */
  waiting(name: string, copy: string): Given[];
  /** Edits of `on` were kept for the next start; null: those kept before are in the file or are not wanted. */
  wait(on: string, w: Waiting | null): void;
  /** The edits of `on` are not wanted. What `open` names is still to be decided about, and is to keep what it gave. */
  refuse(on: string, open: (g: Given) => boolean): void;
  /** Something left the file of `name` for good: every given of his goes through `fn`. */
  left(name: string, fn: (g: Given) => Given): void;
  /** What the edits `copy` of `name` itself gave away, and who has not taken it. */
  gave(name: string, copy: string): Given[];
  /** The GM decided about the edits `copy` of `name`; `now`: what the givens of `gave` are from now on, in its order. */
  settled(name: string, copy: string, now?: Given[]): void;
}

interface Env {
  campaignDir: string;
  tmpDir: string;
  log(line: string): void;
  /** Whether the text is a file of the folder: whoever reaches the campaign can write into a plan. */
  fits(name: string, text: string): boolean;
}
/** The second takes the plans of an exit: a write that the exit cut short may hold the first open, and Windows puts nothing in its place then. */
const filesOf = (o: Env, folder: string): [string, string] =>
  [`handover-${folder}.json`, `handover-${folder}-exit.json`].map((name) => path.join(o.campaignDir, '.runtime', name)) as [string, string];
const waitingOf = (o: Env, folder: string): string => path.join(o.campaignDir, '.runtime', `handover-${folder}-unsaved.json`);
/** A plan that has nothing left to do and is in use for a moment is tried again after this. */
const AGAIN_MS = 500;
/** A few of the largest sheets. A plan above that is not written, and a file above that is not read. */
const MAX_BYTES = 8_000_000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isPlan = (v: unknown): v is Plan => isObject(v) && typeof v.on === 'string' && typeof v.tag === 'string' && Array.isArray(v.rest)
  && v.rest.every((r) => isObject(r) && typeof r.name === 'string' && Array.isArray(r.was) && typeof r.text === 'string');
const isWaiting = (v: unknown): v is Waiting => isObject(v) && typeof v.on === 'string' && typeof v.copy === 'string' && Array.isArray(v.rest)
  && v.rest.every((r) => isObject(r) && typeof r.name === 'string' && typeof r.whole === 'string' && typeof r.text === 'string' && typeof r.back === 'string');

/** What of the file is a plan; one that is not this server's says nothing. */
async function readList<T>(file: string, is: (v: unknown) => v is T): Promise<T[]> {
  const r = await readCapped(file, MAX_BYTES);
  if (r.state !== 'ok') return [];
  try {
    const raw = JSON.parse(r.bytes.toString('utf8')) as unknown;
    return Array.isArray(raw) ? raw.filter(is) : [];
  } catch {
    return [];
  }
}

/**
 * At a start, before the folder is read: what an earlier run had begun is brought to the end, or left as it is when it had
 * not begun. The names of files that were changed since, between which a thing may be twice.
 */
async function finish(o: Env, folder: string, dir: string): Promise<string[]> {
  const files = filesOf(o, folder);
  const plans = (await Promise.all(files.map((file) => readList(file, isPlan)))).flat();
  // a name of the folder and nothing else: the file lies where a hand can reach it
  const at = (name: string): string => path.join(dir, path.basename(name));
  const hash = async (name: string): Promise<string | null> => {
    const f = await readCapped(at(name), MAX_BYTES);
    return f.state === 'ok' ? f.tag : null;
  };
  const torn = new Set<string>();
  const told = new Set<string>();
  const tell = (on: string, name: string, why: string): void => {
    for (const x of [on, name]) torn.add(path.basename(x));
    if (told.has(name)) return;
    told.add(name);
    const rel = `${folder}/${path.basename(name)}`;
    o.log(`Прошлый запуск оборвался посреди передачи вещи, а ${rel} не дописать (${why}): вещь может лежать у обоих, проверьте листы.`);
  };
  // the last plan whose file was written holds; those after it had not begun
  let plan: Plan | undefined;
  for (let i = plans.length - 1; i >= 0 && !plan; i--) {
    const p = plans[i]!;
    const now = await hash(p.on);
    if (now === p.tag) plan = p;
    else if (now !== null && p.from !== undefined && now !== p.from) {
      // neither as it was nor as it was to be: how far it had come nobody can tell any more
      for (const q of plans.slice(0, i + 1)) {
        for (const x of q.rest) if (x.name !== q.on && await hash(x.name) !== sha256(Buffer.from(x.text, 'utf8'))) tell(q.on, x.name, 'файл изменён снаружи');
      }
      break;
    }
  }
  // the file the plan hangs on goes last: stopped here too, the next start still finds it as it was
  for (const x of [...(plan?.rest ?? [])].sort((a, b) => Number(a.name === plan!.on) - Number(b.name === plan!.on))) {
    const was = await hash(x.name);
    if (was === null || was === sha256(Buffer.from(x.text, 'utf8'))) continue;
    if (!x.was.includes(was)) {
      tell(plan!.on, x.name, 'файл изменён снаружи');
      continue;
    }
    if (!o.fits(path.basename(x.name), x.text)) {
      tell(plan!.on, x.name, 'запись о передаче испорчена');
      continue;
    }
    const w = await replaceGuarded(at(x.name), Buffer.from(x.text, 'utf8'), was, { tmpDir: o.tmpDir });
    const rel = `${folder}/${path.basename(x.name)}`;
    if (w.state === 'written') o.log(`Прошлый запуск оборвался посреди передачи вещи: ${rel} дописан, вещь у одного хозяина.`);
    else tell(plan!.on, x.name, w.state === 'busy' ? w.error : 'файл изменён снаружи');
  }
  for (const file of files) await rm(file, { force: true }).catch(() => {});
  return [...torn];
}

export async function openHandover(o: Env, folder: string, dir: string): Promise<Handover> {
  const torn = await finish(o, folder, dir);
  const [file, atExit] = filesOf(o, folder);
  const waits = waitingOf(o, folder);
  let waiting = await readList(waits, isWaiting);
  let plans: Plan[] = [];
  let there = false;
  let flight: Flight | null = null;
  let again: ReturnType<typeof setTimeout> | null = null;
  /** The hashes of the plans written: the file of a server that came after this one is not this one's to remove. */
  const ours = new Set<string>();
  const bytesOf = (): Buffer => {
    const bytes = Buffer.from(JSON.stringify(plans), 'utf8');
    ours.add(sha256(bytes));
    return bytes;
  };
  const refused = (why: string): void => o.log(`Передача вещи не записана заранее (${why}): если сервер сейчас остановится, вещь может остаться у обоих`);
  /** The file is this server's alone: what is in it now is written over. */
  const tagNow = (file: string): string | null => {
    try {
      return sha256(readFileSync(file));
    } catch {
      return null;
    }
  };
  const drop = (...files: string[]): boolean => {
    try {
      for (const f of files) rmSync(f, { force: true });
      return true;
    } catch {
      return false; // in use for a moment: after a later write, or at the next start
    }
  };
  /** With nothing left to do there is no file either: one that stayed would speak of files that were written since. */
  function settle(): void {
    if (plans.length > 0 || !there) return;
    there = !drop(...[file, atExit].filter((f) => ours.has(tagNow(f) ?? '')));
    if (!there) return ours.clear();
    again ??= setTimeout(() => {
      again = null;
      settle();
    }, AGAIN_MS);
    again.unref();
  }
  function halt(): void {
    if (!flight) return;
    settleFlight(flight);
    flight.stopped = true;
  }
  function putWaits(): void {
    if (waiting.length === 0) return void drop(waits);
    const bytes = Buffer.from(JSON.stringify(waiting), 'utf8');
    if (bytes.length > MAX_BYTES || replaceGuardedSync(waits, bytes, tagNow(waits), o.tmpDir) !== 'written') refused('файл занят');
  }
  const placeOf = (name: string, tag: string): number => plans.map((p) => p.on === name && p.tag === tag).lastIndexOf(true);
  return {
    torn,
    names: (name) => plans.some((p) => p.on === name || p.rest.some((r) => r.name === name)),
    about(name, from, tag, rest) {
      if (rest.length === 0 && plans.length === 0) return false;
      plans.push({ on: name, from, tag, rest });
      return true;
    },
    async keep() {
      const bytes = bytesOf();
      if (bytes.length > MAX_BYTES) return refused('она слишком большая');
      const mine: Flight = { moving: null, stopped: false };
      flight = mine;
      there = true;
      await makeFolder(path.dirname(file)).catch(() => {});
      const r: ReplaceResult = mine.stopped ? { state: 'changed' } : await replaceGuarded(file, bytes, tagNow(file), { tmpDir: o.tmpDir, flight: mine });
      if (flight === mine) flight = null;
      if (plans.length === 0) {
        // all of it was done while this one was on its way: it speaks of files that were written since
        ours.add(sha256(bytes));
        there = true;
        settle();
      }
      // of a flushSync before this: all of it is here, and what comes next is not in that one
      if (r.state === 'written' && !mine.stopped) drop(atExit);
      if (r.state === 'busy' && !mine.stopped) refused(r.error);
    },
    keepSync() {
      halt();
      there = true;
      const bytes = bytesOf();
      if (bytes.length > MAX_BYTES) refused('она слишком большая');
      else if (replaceGuardedSync(atExit, bytes, tagNow(atExit), o.tmpDir) !== 'written') refused('файл занят');
    },
    written(name, tag) {
      const at = placeOf(name, tag);
      if (at >= 0) plans = plans.slice(plans[at]!.rest.length > 0 ? at : at + 1);
      settle();
    },
    failed(name, tag) {
      const at = placeOf(name, tag);
      if (at >= 0) plans.splice(at, 1);
      settle();
    },
    halt,
    waiting: (name, copy) => waiting.find((w) => !w.refused && w.on === name && w.copy === copy)?.rest ?? [],
    wait(on, w) {
      const others = waiting.filter((x) => x.refused || x.on !== on);
      if (w === null && others.length === waiting.length) return;
      waiting = [...others, ...(w ? [w] : [])];
      putWaits();
    },
    refuse(on, open) {
      if (!waiting.some((x) => !x.refused && x.on === on)) return;
      waiting = waiting.flatMap((x): Waiting[] => {
        if (x.refused || x.on !== on) return [x];
        const rest = x.rest.filter(open);
        return rest.length > 0 ? [{ ...x, rest, refused: true }] : [];
      });
      putWaits();
    },
    left(name, fn) {
      if (!waiting.some((w) => w.rest.some((r) => r.name === name))) return;
      waiting = waiting.map((w) => ({ ...w, rest: w.rest.map((r) => (r.name === name ? fn(r) : r)) }));
      putWaits();
    },
    gave: (name, copy) => waiting.flatMap((w) => w.rest.filter((r) => r.name === name && r.own === copy)),
    settled(name, copy, now) {
      const mine = (r: Given): boolean => r.name === name && r.own === copy;
      if (!waiting.some((w) => w.rest.some(mine))) return;
      let at = 0;
      waiting = waiting.flatMap((w): Waiting[] => {
        const rest = w.rest.flatMap((r): Given[] => {
          if (!mine(r)) return [r];
          const next = now?.[at++] ?? r;
          return w.refused ? [] : [next];
        });
        return rest.length > 0 ? [{ ...w, rest }] : [];
      });
      putWaits();
    },
  };
}
