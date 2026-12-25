import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { removeScratch, scratch } from '../testkit.ts';
import { openBackups, pruneOwn } from './backups.ts';

after(removeScratch);

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const START = Date.UTC(2026, 10, 13, 18, 0, 0);

function room(name: string) {
  const dir = scratch(name);
  const clock = { now: START };
  const backups = openBackups(dir, () => clock.now);
  const keep = (text: string, reason?: Parameters<typeof backups.keep>[3]) => backups.keep('tables', 'inn', Buffer.from(text), reason);
  const names = () => fs.readdirSync(path.join(dir, 'tables', 'inn')).sort();
  const timed = () => names().filter((n) => /^\d{8}-\d{6}(-\d+)?\.json$/.test(n));
  const read = (n: string) => fs.readFileSync(path.join(dir, 'tables', 'inn', n), 'utf8');
  return { dir, clock, backups, keep, names, timed, read };
}

test('a timed copy at most once in ten minutes, the newest twelve; the first of each day is kept as a daily one', async () => {
  const r = room('backups-timed');
  assert.notEqual(await r.keep('0'), null);
  r.clock.now += 9 * MIN;
  assert.equal(await r.keep('early'), null);
  for (let i = 1; i <= 15; i++) {
    r.clock.now = START + i * 10 * MIN;
    assert.notEqual(await r.keep(String(i)), null);
  }
  assert.deepEqual(r.timed().map(r.read), ['4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15']);
  assert.deepEqual(r.names().filter((n) => n.endsWith('.daily.json')).map(r.read), ['0']);
  r.clock.now = START + DAY;
  await r.keep('tomorrow');
  assert.deepEqual(r.names().filter((n) => n.endsWith('.daily.json')).map(r.read), ['0', 'tomorrow']);
});

test('thirty days of daily copies, whatever number of days was played', async () => {
  const r = room('backups-daily');
  for (let i = 0; i < 34; i++) {
    r.clock.now = START + i * DAY;
    await r.keep(String(i));
  }
  const daily = r.names().filter((n) => n.endsWith('.daily.json')).map(r.read);
  assert.equal(daily.length, 30);
  assert.deepEqual([daily[0], daily[29]], ['4', '33']);
});

test('copies of one second are all kept, numbered in the order they were made, whatever their reasons', async () => {
  const r = room('backups-second');
  await r.keep('a', 'outside');
  await r.keep('b', 'outside');
  await r.keep('c', 'deleted');
  assert.deepEqual(r.names().map((n) => n.replace(/^\d{8}-\d{6}/, '')), ['-2.outside.json', '-3.deleted.json', '.outside.json']);
  const all = await r.backups.copies('tables', 'inn', () => true);
  assert.deepEqual(all.map((c) => c.bytes.toString()), ['c', 'b', 'a']);
});

test('after the clock is set back the copies go on rotating: the new ones stay, the ones from the future go first', async () => {
  const r = room('backups-back');
  for (let i = 0; i < 12; i++) {
    r.clock.now = START + i * 10 * MIN;
    await r.keep(`old ${i}`);
    await r.keep(`old out ${i}`, 'outside');
  }
  r.clock.now = START - 30 * DAY;
  for (let i = 0; i < 3; i++) {
    r.clock.now += 10 * MIN;
    const file = await r.keep(`new ${i}`);
    assert.ok(file !== null && fs.existsSync(file), 'the copy just made is there');
    const out = await r.keep(`new out ${i}`, 'outside');
    assert.ok(out !== null && fs.existsSync(out));
  }
  assert.deepEqual(r.timed().map(r.read), ['new 0', 'new 1', 'new 2', 'old 3', 'old 4', 'old 5', 'old 6', 'old 7', 'old 8', 'old 9', 'old 10', 'old 11']);
  // and what a broken file falls back to is the copy made last, not the one with the latest name
  const newest = await r.backups.newestValid('tables', 'inn', (b) => ({ ok: true, value: b.toString(), warnings: [] }));
  assert.equal(newest?.value, 'new 2');
  assert.equal((await r.backups.copies('tables', 'inn', 'outside'))[0].bytes.toString(), 'new out 2');
});

test('a clock set back by seconds loses no copy just made either', async () => {
  const r = room('backups-seconds');
  for (let i = 0; i < 10; i++) {
    r.clock.now = START + i * 1000;
    await r.keep(String(i), 'outside');
  }
  r.clock.now = START - 5000;
  const file = await r.keep('after', 'outside');
  assert.ok(file !== null && fs.existsSync(file));
});

test('the copies a store keeps on its own and those of an exiting process rotate as made too, though the clock was set back', () => {
  const dir = scratch('backups-own');
  const name = (file: string): [string, number, string] | null => {
    const m = /^(\d{8}-\d{6})(?:-(\d+))?\.(corrupt)\.bin$/.exec(file);
    return m ? [m[1], Number(m[2] ?? 1), m[3]] : null;
  };
  // ten copies stamped while the clock ran weeks ahead, then three by the right one
  for (let i = 0; i < 10; i++) fs.writeFileSync(path.join(dir, `20270101-1200${String(i).padStart(2, '0')}.corrupt.bin`), 'old');
  const made = ['20261225-180000.corrupt.bin', '20261225-180000-2.corrupt.bin', '20261225-190000.corrupt.bin'];
  for (const m of made) {
    fs.writeFileSync(path.join(dir, m), 'new');
    assert.equal(pruneOwn(dir, name, m, Date.UTC(2026, 11, 25, 20)), 1);
  }
  const left = fs.readdirSync(dir);
  assert.equal(left.length, 10);
  for (const m of made) assert.ok(left.includes(m), m);

  const r = room('backups-sync');
  const sync = (text: string) => r.backups.keepSync('tables', 'inn', Buffer.from(text), 'pending');
  r.clock.now = START + 30 * DAY;
  for (let i = 0; i < 10; i++) sync(`ahead ${i}`);
  r.clock.now = START;
  sync('one');
  r.clock.now += MIN;
  sync('two');
  const texts = r.names().map(r.read);
  assert.equal(texts.length, 10);
  assert.ok(texts.includes('one') && texts.includes('two'), texts.join());
});
