import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPortraits } from './portraits.ts';

const SRC = '/media/a.webp';

test('a portrait that is not there is asked for again, later each time and without an end, only while it is drawn', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asked: Array<{ onload(): void; onerror(): void; complete: boolean; naturalWidth: number }> = [];
  const g = globalThis as { Image?: unknown };
  const real = g.Image;
  g.Image = class { complete = false; naturalWidth = 0; constructor() { asked.push(this as never); } };
  t.after(() => (g.Image = real));
  const picture = createPortraits(() => void picture(SRC));
  picture(SRC);
  const at = [0];
  asked[0].onerror();
  assert.equal(asked.length, 1, 'not at once');
  for (let s = 1; s <= 1_500; s++) {
    t.mock.timers.tick(1_000);
    if (asked.length === at.length) continue;
    at.push(s);
    assert.equal(picture(SRC), null);
    asked.at(-1)!.onerror();
  }
  const pauses = at.slice(1).map((s, i) => s - at[i]!);
  assert.deepEqual(pauses.slice(0, 6), [4, 8, 16, 32, 60, 60]);
  assert.deepEqual(pauses.slice(-2), [300, 300], 'after ten minutes every five');
  assert.ok(pauses.every((x) => x <= 60 || x === 300));
  t.mock.timers.tick(300_000);
  asked.at(-1)!.onload();
  const there = asked.at(-1)!;
  Object.assign(there, { complete: true, naturalWidth: 64 });
  assert.equal(picture(SRC), there);
});

test('a missing portrait nobody draws any more is not asked for', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asked: Array<{ onerror(): void }> = [];
  const g = globalThis as { Image?: unknown };
  const real = g.Image;
  g.Image = class { constructor() { asked.push(this as never); } };
  t.after(() => (g.Image = real));
  const picture = createPortraits(() => {});
  picture('/media/b.webp');
  asked[0].onerror();
  t.mock.timers.tick(4_000);
  asked[1].onerror();
  t.mock.timers.tick(600_000);
  assert.equal(asked.length, 2);
  picture('/media/b.webp');
  assert.equal(asked.length, 3, 'drawn again: loaded anew');
});
