// What went from one file of a folder to another takes two writes, the file it came to first (collection.ts `Hold`): a computer
// that stops between them has it in both. So before the first of them campaign/.runtime/handover-<folder>.json gets what the
// other files become once that one is there. The next start compares the files by their hashes and brings it to the end.

import { rm } from 'node:fs/promises';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { makeFolder, readCapped, replaceGuarded, replaceGuardedSync, settleFlight, sha256 } from './atomic.ts';
import type { Flight } from './atomic.ts';

/** `text`: what this file becomes. `was`: the hashes it may have until then; with any other one it was written since. */
export interface Rest { name: string; was: string[]; text: string }
/**
 * All there is to do once the file `on` has the hash `tag`, whatever the plans before it say. A later one stands beside the
 * one before until its file is written.
 */
interface Plan { on: string; tag: string; rest: Rest[] }

export interface Handover {
  /** A plan names this file: its next write is to be told here. */
  names(name: string): boolean;
  /** `name` is about to get the bytes with this hash, and then `rest` is left to do. True: `keep` has to be over before that. */
  about(name: string, tag: string, rest: Rest[]): boolean;
  keep(): Promise<void>;
  keepSync(): void;
  /** The file has this hash now. */
  written(name: string, tag: string): void;
  /** The bytes with this hash did not get there. */
  failed(name: string, tag: string): void;
}

interface Env { campaignDir: string; tmpDir: string; log(line: string): void }
/** The second takes the plans of an exit: a write that the exit cut short may hold the first open, and Windows puts nothing in its place then. */
const filesOf = (o: Env, folder: string): [string, string] =>
  [`handover-${folder}.json`, `handover-${folder}-exit.json`].map((name) => path.join(o.campaignDir, '.runtime', name)) as [string, string];
/** The sheets of a whole table many times over: more than that this server never wrote. */
const MAX_BYTES = 256_000_000;

const isPlan = (v: unknown): v is Plan => {
    const p = v as Partial<Plan> | null;
  return typeof p === 'object' && p !== null && typeof p.on === 'string' && typeof p.tag === 'string' && Array.isArray(p.rest)
    && p.rest.every((r) => typeof r?.name === 'string' && Array.isArray(r.was) && typeof r.text === 'string');
};

/** At a start, before the folder is read: what an earlier run had begun is brought to the end, or left as it is when it had not begun. */
async function finish(o: Env, folder: string, dir: string): Promise<void> {
  const files = filesOf(o, folder);
  const plans: Plan[] = [];
  for (const file of files) {
    const r = await readCapped(file, MAX_BYTES);
    if (r.state !== 'ok') continue;
    try {
      const raw = JSON.parse(r.bytes.toString('utf8')) as unknown;
      if (Array.isArray(raw)) plans.push(...raw.filter(isPlan));
    } catch {
      // not one of this server's: nothing to do by it
    }
  }
  // a name of the folder and nothing else: the file lies where a hand can reach it
  const at = (name: string): string => path.join(dir, path.basename(name));
  const hash = async (name: string): Promise<string | null> => {
    const f = await readCapped(at(name), MAX_BYTES);
    return f.state === 'ok' ? f.tag : null;
  };
  let plan: Plan | undefined;
  for (const p of plans) if (await hash(p.on) === p.tag) plan = p;
  // the file the plan hangs on goes last: stopped here too, the next start still finds it as it was
  for (const x of [...(plan?.rest ?? [])].sort((a, b) => Number(a.name === plan!.on) - Number(b.name === plan!.on))) {
    const was = await hash(x.name);
    if (was === null || !x.was.includes(was) || was === sha256(Buffer.from(x.text, 'utf8'))) continue;
    const w = await replaceGuarded(at(x.name), Buffer.from(x.text, 'utf8'), was, { tmpDir: o.tmpDir });
    const rel = `${folder}/${path.basename(x.name)}`;
    if (w.state === 'written') o.log(`Прошлый запуск оборвался посреди передачи вещи: ${rel} дописан, вещь у одного хозяина.`);
    else o.log(`Прошлый запуск оборвался посреди передачи вещи, а ${rel} не записать (${w.state === 'busy' ? w.error : 'файл изменён снаружи'}): вещь может лежать у обоих, проверьте листы.`);
  }
  for (const file of files) await rm(file, { force: true }).catch(() => {});
}

export async function openHandover(o: Env, folder: string, dir: string): Promise<Handover> {
  await finish(o, folder, dir);
  const [file, atExit] = filesOf(o, folder);
  let plans: Plan[] = [];
  let there = false;
  let flight: Flight | null = null;
  const bytesOf = (): Buffer => Buffer.from(JSON.stringify(plans), 'utf8');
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
  /** With nothing left to do there is no file either. One that stays says nothing: its hashes fit no more. */
  function settle(): void {
    if (plans.length === 0 && there) there = !drop(file, atExit);
  }
  const placeOf = (name: string, tag: string): number => plans.map((p) => p.on === name && p.tag === tag).lastIndexOf(true);
  return {
    names: (name) => plans.some((p) => p.on === name || p.rest.some((r) => r.name === name)),
    about(name, tag, rest) {
      if (rest.length === 0 && plans.length === 0) return false;
      plans.push({ on: name, tag, rest });
      return true;
    },
    async keep() {
      await makeFolder(path.dirname(file)).catch(() => {});
      const mine: Flight = { moving: null, stopped: false };
      flight = mine;
      const r = await replaceGuarded(file, bytesOf(), tagNow(file), { tmpDir: o.tmpDir, flight: mine });
      flight = null;
      there = true;
      // of a flushSync before this: all of it is here, and what comes next is not in that one
      if (r.state === 'written' && !mine.stopped) drop(atExit);
      if (r.state === 'busy' && !mine.stopped) refused(r.error);
    },
    keepSync() {
      if (flight) {
        // an older one, on its way: it is not to land over this one
        settleFlight(flight);
        flight.stopped = true;
      }
      there = true;
      if (replaceGuardedSync(atExit, bytesOf(), tagNow(atExit), o.tmpDir) !== 'written') refused('файл занят');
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
  };
}
