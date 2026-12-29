// What only one process of this computer may do at a time: start the table of a campaign, build pages into the folder of
// the program. The mark is a file with the pid; one whose process is no more holds nothing.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { startedAt, thisPlace } from '../server/store/this-machine.ts';

/** How long a mark somebody is reading, writing or taking away at this moment is looked at again. */
const RETRY_MS = 3_000;
/** An empty mark is being written at this moment; after so long it is one that a full disk or a kill left. */
const BLANK_MS = 1_000;
/** A process says of itself when it began a little later than the system does: its program has to load first. */
const LOADS_MS = 60_000;
/** One mark no one lets go for so long is of a process that hangs, or of a stranger that got its pid. */
const HANGS_MS = 20 * 60_000;
/** A process is asked about by its pid at every look, and by the time it began, which starts a program, once in so many. */
const ASK_EVERY = 20;
/** What a system that is asked too much of, or that still has the file open somewhere, says instead of EEXIST. */
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** Whether a process of this pid runs on this computer. */
export const alive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === 'EPERM';
  }
};
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};
const parsed = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const clear = (file) => {
  try {
    rmSync(file, { force: true });
  } catch {
    // somebody reads it at this very moment: the next look finds a dead mark
  }
};

/**
 * Whether the process that wrote the mark still runs. A pid says nothing on another computer, and a dead one's goes to
 * others: they began at another time. Both times were read as the process began, so a clock set since changes neither.
 */
async function holds(text) {
  const was = parsed(text);
  if (was?.pid === process.pid || !alive(was?.pid)) return false;
  if (was.place !== await thisPlace()) return false;
  const began = await startedAt(was.pid);
  return began === null || (began <= was.began + 1_000 && began >= was.began - LOADS_MS);
}

/**
 * Takes away the mark `was` of a process that is no more. Several may have judged it at once, and the first of them may have
 * its own mark there already: only the one that makes the file `.gone` takes away, and only the very mark that was judged.
 */
function bury(file, was) {
  const claim = `${file}.gone`;
  try {
    writeFileSync(claim, String(process.pid), { flag: 'wx' });
  } catch (e) {
    // another one is at it; one that was killed there left the file
    const by = read(claim);
    if (by && !alive(Number(by))) clear(claim);
    // a full disk makes no file, but one goes from it all the same
    if (e?.code === 'EEXIST' || BUSY.has(e?.code)) return;
  }
  if (read(file) === was) clear(file);
  clear(claim);
}

/**
 * Takes the mark. `what`: written into it for those who wait (`awaitTurn`). @returns {Promise<(() => void) | null>} lets it
 * go; null while another process has it. A folder that takes no file stops nobody here: whoever writes there next says so in
 * words of its own.
 * @param {string} file
 * @param {{ what?: string[], trust?: string | null, dead?: string | null }} [o] marks somebody has judged already: that one is held, that one is not
 */
export async function takeTurn(file, { what, trust = null, dead = null } = {}) {
  const mine = JSON.stringify({ pid: process.pid, place: await thisPlace(), began: Math.round(performance.timeOrigin), at: Date.now(), ...(what ? { what } : {}) });
  const letGo = () => {
    process.off('exit', letGo);
    if (read(file) === mine) clear(file);
  };
  for (const from = performance.now(); ;) {
    let refused;
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, mine, { flag: 'wx' });
      process.on('exit', letGo);
      return letGo;
    } catch (e) {
      refused = e?.code;
    }
    const spent = performance.now() - from;
    const late = spent > RETRY_MS;
    if (refused !== 'EEXIST' && (late || !BUSY.has(refused))) return () => {};
    const was = read(file);
    if (was) {
      if (was !== dead && ((was === trust && alive(parsed(was)?.pid)) || await holds(was))) return null;
      bury(file, was);
    } else if (was === '' && spent > BLANK_MS) bury(file, was);
    if (late) return null;
    await nap(20);
  }
}

/**
 * The same, waited for; `busy` is told once that another has it. `enough` is asked at every look with what the mark says
 * (`what`, null when it says nothing): true, or `signal` given up, and the wait is over without a turn, null.
 * @param {string} file
 * @param {() => void} busy
 * @param {{ what?: string[], everyMs?: number, hangsMs?: number, signal?: AbortSignal, enough?: (what: string[] | null) => boolean }} [o]
 */
export async function awaitTurn(file, busy, { what, everyMs = 500, hangsMs = HANGS_MS, signal, enough = () => false } = {}) {
  let told = false;
  let seen = null;
  let looks = 0;
  let waited = 0;
  for (let last = performance.now(); ;) {
    if (signal?.aborted) return null;
    const trust = looks % ASK_EVERY === 0 ? null : seen;
    const letGo = await takeTurn(file, { what, trust, dead: waited > hangsMs ? seen : null });
    if (letGo) return letGo;
    const now = read(file);
    const its = parsed(now)?.what;
    if (now !== null && enough(Array.isArray(its) ? its : null)) return null;
    if (!told) busy();
    told = true;
    await nap(everyMs);
    // a computer that slept meanwhile did not wait
    const t = performance.now();
    waited = now === seen ? waited + Math.min(t - last, 10 * everyMs) : 0;
    looks = now === seen ? looks + 1 : 1;
    [seen, last] = [now, t];
  }
}
