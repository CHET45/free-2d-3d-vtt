import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fewAtOnce } from './few-at-once.ts';

const turn = () => new Promise<void>((done) => setImmediate(done));

test('a few at a time, the answers in their order', async () => {
  let now = 0;
  let most = 0;
  const out = await fewAtOnce(Array.from({ length: 100 }, (_, i) => i), async (n) => {
    most = Math.max(most, ++now);
    for (let i = 0; i < n % 3; i++) await turn();
    now--;
    return n * 2;
  });
  assert.deepEqual(out, Array.from({ length: 100 }, (_, i) => i * 2));
  assert.equal(most, 4);
  assert.deepEqual(await fewAtOnce([], async () => 1), []);
});

test('the first failure is the answer, and nothing more is begun', async () => {
  let begun = 0;
  await assert.rejects(fewAtOnce(Array.from({ length: 100 }, (_, i) => i), async (n) => {
    begun++;
    await turn();
    if (n === 5) throw new Error('held');
  }), /held/);
  assert.ok(begun < 12, String(begun));
});
