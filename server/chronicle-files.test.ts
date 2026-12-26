import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { listSessions, readSession, SESSION_RE } from './chronicle-files.ts';
import { removeScratch, scratch } from './testkit.ts';

after(removeScratch);

const line = (o: Record<string, unknown>) => JSON.stringify(o) + '\n';
const head = (session: string, part: number, extra: Record<string, unknown> = {}) =>
  line({ n: 1, at: 1000 * part, t: '21:00:00', who: 'server', kind: 'session', session, scene: 'harbour', title: 'Завод', part, started: '2026-11-20T19:02:17.385Z', ...extra });

function folder(): string {
  const dir = scratch('chronicle-files');
  // a session in two parts, the second on another scene, and a short one of another day
  fs.writeFileSync(path.join(dir, '2026-11-20-1.jsonl'), head('2026-11-20-1', 1)
    + line({ n: 2, at: 1100, kind: 'cast', who: 'gm' }) + line({ n: 3, at: 1200, kind: 'turn:round', round: 2, who: 'gm' }) + line({ n: 4, kind: 'scene:switch', at: 1300, who: 'server' }));
  fs.writeFileSync(path.join(dir, '2026-11-20-2.jsonl'), head('2026-11-20-1', 2, { scene: 'example', title: 'Пример', prev: '2026-11-20-1.jsonl', from: 'harbour' })
    + line({ n: 6, at: 2100, kind: 'cast', who: 'gm' }) + line({ n: 7, at: 2200, kind: 'end', session: '2026-11-20-1', who: 'server' }));
  fs.writeFileSync(path.join(dir, '2026-11-21-1.jsonl'), head('2026-11-21-1', 1) + '{"n":2,"kind":"conn');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a chronicle');
  fs.writeFileSync(path.join(dir, '2026-11-22-1.jsonl'), 'garbage\n');
  return dir;
}

test('the sessions of the folder, newest first, each with its parts, scenes, counts and whether it ended in order', async () => {
  const dir = folder();
  const list = await listSessions(dir);
  assert.deepEqual(list.map((s) => s.session), ['2026-11-21-1', '2026-11-20-1']);
  const two = list[1];
  assert.deepEqual(two.files, ['2026-11-20-1.jsonl', '2026-11-20-2.jsonl']);
  assert.deepEqual(two.scenes, ['harbour', 'example']);
  assert.deepEqual(two.titles, ['Завод', 'Пример']);
  assert.equal(two.title, 'Завод');
  assert.equal(two.started, '2026-11-20T19:02:17.385Z');
  assert.equal(two.lines, 7);
  assert.equal(two.casts, 2);
  assert.equal(two.rounds, 1);
  assert.equal(two.ended, true);
  assert.equal(list[0].ended, false, 'a file cut by a crash has no end line');
  assert.equal(list[0].lines, 1, 'the torn line is not counted');
});

test('a session reads as the lines of all its parts in order; names that are not a session read as nothing', async () => {
  const dir = folder();
  const read = await readSession(dir, '2026-11-20-1');
  assert.ok(read);
  assert.deepEqual(read.lines.map((l) => l.n), [1, 2, 3, 4, 1, 6, 7]);
  assert.equal(read.torn, false);
  assert.equal((await readSession(dir, '2026-11-21-1'))?.torn, true);
  assert.equal(await readSession(dir, '2026-11-30-1'), null);
  assert.equal(await readSession(dir, '../secret'), null);
  assert.equal(SESSION_RE.test('2026-11-20-1'), true);
  assert.equal(SESSION_RE.test('2026-11-20-1/../x'), false);
});

test('a folder that does not exist has no sessions', async () => {
  assert.deepEqual(await listSessions(path.join(scratch('chronicle-none'), 'chronicle')), []);
});

test('a file read once is not read again while it stays as it was, and is read again when it grows', async () => {
  const dir = folder();
  const file = path.join(dir, '2026-11-21-1.jsonl');
  const mtime = new Date('2026-11-21T20:00:00Z');
  fs.utimesSync(file, mtime, mtime);
  await listSessions(dir);
  const size = fs.statSync(file).size;
  // other bytes of the same length and time: only what was kept answers
  fs.writeFileSync(file, 'x'.repeat(size));
  fs.utimesSync(file, mtime, mtime);
  assert.equal((await listSessions(dir)).length, 2);
  fs.writeFileSync(file, head('2026-11-21-1', 1) + line({ n: 2, at: 1500, kind: 'cast', who: 'gm' }));
  const again = (await listSessions(dir)).find((s) => s.session === '2026-11-21-1');
  assert.equal(again?.casts, 1);
  fs.rmSync(file);
  assert.deepEqual((await listSessions(dir)).map((s) => s.session), ['2026-11-20-1']);
});
