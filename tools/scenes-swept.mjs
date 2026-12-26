// For a test that puts scenes of its own into `scenes/`: `testScene` makes the folder of one, and imported, this takes away
// those of this run at its end however the test went, and those a run that was killed left behind. A folder is taken only
// when a test said in a file inside that it is its own, and on which machine: the folder may be shared with another.

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { SCENES } from './config.mjs';

/** Two dashes: the id the program makes of a scene's name never has them (slugify in shared/ids.ts). */
const NAME = /^zz--/;
const MARK = '.of-a-test.json';

/** The folder of a scene of this test, marked as such. @param {string} what @returns {string} the scene's id */
export function testScene(what, dir = SCENES, pid = process.pid, host = hostname()) {
  const name = `zz--${what}-${pid}`;
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, MARK), JSON.stringify({ pid, host }));
  return name;
}
const running = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};
/** @returns {number | null} the process of this machine whose scene it is */
function ownerOf(folder) {
  try {
    const { pid, host } = JSON.parse(readFileSync(join(folder, MARK), 'utf8'));
    return Number.isInteger(pid) && host === hostname() ? pid : null;
  } catch {
    return null;
  }
}
/** @param {(pid: number) => boolean} gone whose scenes go @param {string} [dir] for a test of this */
export function sweep(gone, dir = SCENES) {
  for (const name of readdirSync(dir)) {
    if (!NAME.test(name)) continue;
    const pid = ownerOf(join(dir, name));
    if (pid === null || !gone(pid)) continue;
    try {
      rmSync(join(dir, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // held by another program: the next run takes it
    }
  }
}
sweep((pid) => !running(pid));
process.on('exit', () => sweep((pid) => pid === process.pid));
