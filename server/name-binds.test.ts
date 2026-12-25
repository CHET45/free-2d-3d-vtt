// The names held in memory (server/name-binds.ts): a crowd of made-up names never frees the name of a newcomer or of a
// player who is here, and a name nobody used for long makes room.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import { openNameBinds, printOf } from './name-binds.ts';
import { createNameDoor } from './name-door.ts';
import { openBackups } from './store/backups.ts';
import type { StoreEnv } from './store/collection.ts';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'name-binds-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

let benches = 0;
async function bench() {
  const dir = path.join(ROOT, String(++benches));
  fs.mkdirSync(dir, { recursive: true });
  const clock = { now: Date.UTC(2026, 11, 25, 18) };
  let revs = 0;
  const env: StoreEnv = {
    campaignDir: dir, tmpDir: path.join(dir, '.runtime', 'tmp'), backups: openBackups(path.join(dir, 'backups'), () => clock.now),
    clock: () => clock.now, nextRev: () => ++revs, log: () => {}, pollMs: 0,
  };
  return { clock, binds: await openNameBinds(env, () => {}) };
}

const HOME = printOf('home-browser');
const THIEF = printOf('another-browser');
/** One browser that renames itself again and again, a new secret each time. */
const crowd = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Бот ${i}`, print: printOf(`bot-${i}`) }));

test('a crowd of names past the limit: a newcomer\'s name still is not free for a second browser', async () => {
  const { binds } = await bench();
  for (const b of crowd(LIMITS.boundNames)) binds.hold(b.name, b.print, new Set([b.name.toLowerCase()]));
  assert.equal(binds.holds('Новичок', HOME, new Set()), false, 'over the limit a new name waits for the GM');
  binds.hold('Новичок', HOME, new Set(['новичок']));
  assert.equal(binds.holds('Новичок', THIEF, new Set(['новичок'])), false);
});

test('a player who is here keeps his name through a crowd; a name nobody used for long makes room', async () => {
  const { clock, binds } = await bench();
  binds.hold('Мио', HOME, new Set(['мио']));
  const here = new Set(['мио']);
  clock.now += LIMITS.heldNameMs + 1;
  for (const b of crowd(LIMITS.boundNames + 20)) binds.hold(b.name, b.print, here);
  assert.equal(binds.holds('Мио', THIEF, here), false, 'the crowd never pushes out who is here');
  assert.equal(binds.holds('Мио', HOME, here), true);
  // the crowd is gone and its names grow old: the next newcomer takes one of their places
  clock.now += LIMITS.heldNameMs + 1;
  assert.equal(binds.holds('Юки', HOME, here), true);
  binds.hold('Юки', HOME, here);
  assert.equal(binds.holds('Юки', THIEF, here), false);
  assert.equal(binds.holds('Мио', THIEF, here), false);
});

test('a player who left keeps his name while it is fresh, the crowd notwithstanding', async () => {
  const { clock, binds } = await bench();
  binds.hold('Мио', HOME, new Set(['мио']));
  clock.now += 60_000;
  for (const b of crowd(LIMITS.boundNames + 20)) binds.hold(b.name, b.print, new Set());
  assert.equal(binds.holds('Мио', THIEF, new Set()), false);
  assert.equal(binds.holds('Мио', HOME, new Set()), true);
});

test('a name with something private kept stays its browser\'s, however long ago it was used and whatever the crowd', async () => {
  const { clock, binds } = await bench();
  const door = createNameDoor({
    binds, sockets: () => [], owners: () => new Set(), open: () => false, keyed: () => false, privateNames: () => ['аня'],
    clock: () => clock.now, become: () => {}, tellGm: () => {},
  });
  binds.hold('Аня', HOME, new Set());
  binds.hold('Боря', HOME, new Set());
  for (const b of crowd(LIMITS.boundNames - 2)) binds.hold(b.name, b.print, new Set());
  clock.now += LIMITS.heldNameMs + 1;
  assert.equal(door.shut('Новичок', THIEF), false, 'the names unused for long make room');
  assert.equal(door.shut('Боря', THIEF), false);
  assert.equal(door.shut('Аня', THIEF), true);
  assert.equal(door.shut('Аня', HOME), false);
});
