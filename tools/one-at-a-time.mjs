// What only one process of this computer may do at a time: start the table of a campaign, build pages into the folder of
// the program. The mark is a file with the pid; one whose process is no more holds nothing.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { startedAt, thisPlace } from '../server/store/this-machine.ts';

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === 'EPERM';
  }
};
const read = (file) => {
  try {
    return readFileSync(file, 'utf8');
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

/** Whether the process that wrote the mark still runs. A pid says nothing on another computer, and a dead one's goes to others. */
async function holds(text) {
  let was;
  try {
    was = JSON.parse(text);
  } catch {
    return false;
  }
  if (!Number.isInteger(was?.pid) || was.pid <= 0 || was.pid === process.pid || !alive(was.pid)) return false;
  if (was.place !== await thisPlace()) return false;
  const began = await startedAt(was.pid);
  return began === null || began <= was.at + 1_000;
}

/**
 * Takes the mark. @returns {Promise<(() => void) | null>} lets it go; null while another process has it. A folder that takes
 * no file stops nobody here: whoever writes there next says so in words of its own.
 */
export async function takeTurn(file) {
  const mine = JSON.stringify({ pid: process.pid, place: await thisPlace(), at: Date.now() });
  const letGo = () => {
    process.off('exit', letGo);
    if (read(file) === mine) clear(file);
  };
  for (let round = 0; round < 5; round++) {
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, mine, { flag: 'wx' });
      process.on('exit', letGo);
      return letGo;
    } catch (e) {
      if (e?.code !== 'EEXIST') return () => {};
    }
    const was = read(file);
    if (was === null) continue;
    // another one that has just made the file has not written it yet
    if (was === '') await new Promise((r) => setTimeout(r, 100));
    else if (await holds(was)) return null;
    // still the mark that was judged
    if (read(file) === was) clear(file);
  }
  return null;
}

/** The same, waited for; `busy` is told once that another has it. */
export async function awaitTurn(file, busy, everyMs = 500) {
  for (let told = false; ;) {
    const letGo = await takeTurn(file);
    if (letGo) return letGo;
    if (!told) busy();
    told = true;
    await new Promise((r) => setTimeout(r, everyMs));
  }
}
