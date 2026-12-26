// Several files changed together, and a server killed when only some of them were written.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { putHalfBack, undone } from './half-done.ts';
import { removeScratch, scratch } from './testkit.ts';

after(removeScratch);

test('a server killed between two files finds both as they were; a change that ended stays', async () => {
  const root = scratch('half-done');
  const campaign = path.join(root, 'campaign');
  const [scene, table, sketch] = [path.join(root, 'scenes', 'house', 'level.json'), path.join(campaign, 'tables', 'house.json'), path.join(campaign, 'sketches', 'house.json')];
  for (const f of [scene, table, sketch]) fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(scene, 'small');
  fs.writeFileSync(table, 'here');
  const killed = path.join(root, 'killed');
  const answer = await undone(campaign, [scene, table, sketch], async () => {
    fs.writeFileSync(scene, 'big');
    fs.writeFileSync(sketch, 'a line drawn anew');
    // what the disk holds when the power goes
    fs.cpSync(campaign, path.join(killed, 'campaign'), { recursive: true });
    fs.cpSync(path.join(root, 'scenes'), path.join(killed, 'scenes'), { recursive: true });
    fs.writeFileSync(table, 'there');
    return 7;
  });
  assert.equal(answer, 7);
  const log: string[] = [];
  const back = (dir: string) => putHalfBack(path.join(dir, 'campaign'), path.join(dir, 'campaign', '.runtime', 'tmp'), (l) => log.push(l));
  const read = (dir: string, ...p: string[]): string => fs.readFileSync(path.join(dir, ...p), 'utf8');
  await back(root);
  assert.deepEqual([read(root, 'scenes/house/level.json'), read(root, 'campaign/tables/house.json'), log.length], ['big', 'there', 0]);
  await back(killed);
  assert.deepEqual([read(killed, 'scenes/house/level.json'), read(killed, 'campaign/tables/house.json')], ['small', 'here']);
  assert.equal(fs.existsSync(path.join(killed, 'campaign', 'sketches', 'house.json')), false, 'one that was not there is not there');
  assert.equal(log.length, 1);
  assert.equal(fs.existsSync(path.join(killed, 'campaign', '.runtime', 'half-done')), false);

  // killed while the copies were still being made: nothing was changed yet, and they say nothing
  fs.mkdirSync(path.join(killed, 'campaign', '.runtime', 'half-done'), { recursive: true });
  fs.writeFileSync(path.join(killed, 'campaign', '.runtime', 'half-done', '0'), 'half');
  await back(killed);
  assert.equal(read(killed, 'scenes/house/level.json'), 'small');
});

test('a file that stands where a folder should is no more in the way than a missing folder', async () => {
  const root = scratch('half-file');
  const campaign = path.join(root, 'campaign');
  fs.mkdirSync(campaign);
  fs.writeFileSync(path.join(campaign, 'sketches'), 'not a folder');
  const sketch = path.join(campaign, 'sketches', 'house.json');
  assert.equal(await undone(campaign, [sketch], async () => 7), 7);
  await assert.rejects(undone(campaign, [sketch], () => Promise.reject(new Error('no'))), /^Error: no$/);
  assert.equal(fs.existsSync(path.join(campaign, '.runtime', 'half-done')), false, 'nothing is left for the next start');
});

test('a change that throws half way leaves the files as they were, at once and not at the next start', async () => {
  const root = scratch('half-thrown');
  const campaign = path.join(root, 'campaign');
  const tmp = path.join(campaign, '.runtime', 'tmp');
  const [scene, table, sketch] = [path.join(root, 'scenes', 'house', 'level.json'), path.join(campaign, 'tables', 'house.json'), path.join(campaign, 'sketches', 'house.json')];
  const copies = path.join(campaign, '.runtime', 'half-done');
  for (const f of [scene, table, sketch]) fs.mkdirSync(path.dirname(f), { recursive: true });
  const read = (): string[] => [scene, table].map((f) => fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(scene, 'small');
  fs.writeFileSync(table, 'here');
  const fail = (more = () => {}) => undone(campaign, [scene, table, sketch], async () => {
    fs.writeFileSync(scene, 'big');
    fs.writeFileSync(sketch, 'a line drawn anew');
    more();
    throw new Error('the disk said no');
  });
  await assert.rejects(fail(), /the disk said no/);
  assert.deepEqual([...read(), fs.existsSync(sketch), fs.existsSync(copies)], ['small', 'here', false, false]);

  // a file that cannot be put back now is put back at the next start, and it alone: the table has gone on since
  await assert.rejects(fail(() => {
    fs.rmSync(scene);
    fs.mkdirSync(path.join(scene, 'held'), { recursive: true });
  }), /the disk said no/);
  fs.rmSync(scene, { recursive: true });
  fs.writeFileSync(scene, 'big');
  fs.writeFileSync(table, 'an hour later');
  await putHalfBack(campaign, tmp, () => {});
  assert.deepEqual([...read(), fs.existsSync(copies)], ['small', 'an hour later', false]);
});
