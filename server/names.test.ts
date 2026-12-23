import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { openNames } from './names.ts';
import { removeScratch, scratch } from './testkit.ts';

after(removeScratch);

const id = (c: string) => `${c.repeat(20)}.webp`;

test('names are found in a file of any size, also where two pieces of it meet', async () => {
  const file = path.join(scratch('names-long'), 'evening.jsonl');
  const piece = 1 << 20;
  // the first name lies across the border of the first piece, the second ends exactly on that of the second
  const text = `${'x'.repeat(piece - 10)}${id('a')}`.padEnd(2 * piece - 25, ' ') + id('b') + ' map-0011aabb.png';
  fs.writeFileSync(file, text);
  const names = (await openNames().of([{ file, size: text.length, at: 0 }])).get(file)!;
  assert.deepEqual([...names].sort(), [id('a'), id('b'), 'map-0011aabb.png'].sort());
});

test('a file is read again only when it changed', async () => {
  const file = path.join(scratch('names-kept'), 'a.json');
  fs.writeFileSync(file, id('a'));
  const names = openNames(() => 1_000_000);
  const ask = async (at: number) => [...(await names.of([{ file, size: 25, at }])).get(file)!][0];
  assert.equal(await ask(1), id('a'));
  fs.writeFileSync(file, id('b'));
  assert.equal(await ask(1), id('a'), 'remembered');
  assert.equal(await ask(2), id('b'));
  await ask(999_999);
  fs.writeFileSync(file, id('c'));
  assert.equal(await ask(999_999), id('c'), 'a file of this very second is never trusted');
  fs.rmSync(file);
  assert.equal(await ask(3), undefined, 'one that is gone names nothing');
});
