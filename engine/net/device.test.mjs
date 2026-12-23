import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPlayerKey } from '../../shared/validate/players.ts';

const fresh = async (tag) => (await import(`./device.ts?${tag}`)).deviceSecret;

test('the secret of a browser is made once and kept; without a storage it lasts as long as the page', async () => {
  const kept = new Map();
  const store = { get: (k) => kept.get(k) ?? null, set: (k, v) => void kept.set(k, v) };
  const first = (await fresh('a'))(store);
  assert.ok(isPlayerKey(first));
  assert.equal((await fresh('b'))(store), first);
  const refusing = { get() { throw new Error('no'); }, set() { throw new Error('no'); } };
  const page = await fresh('c');
  assert.ok(isPlayerKey(page(refusing)));
  assert.equal(page(refusing), page(refusing));
  assert.notEqual(page(refusing), first);
});
