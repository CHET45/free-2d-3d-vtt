import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KEY_STORE, takeKey } from './player-key.ts';

const KEY = 'AAAAAAAAAAAAAAAAAAAAAA';
const OTHER = 'b_b-bbbbbbbbbbbbbbbbbb';

function memory(init = {}) {
  const m = new Map(Object.entries(init));
  return { m, get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) };
}

test('the key of a link is kept and taken off the address, the rest of the address stays', () => {
  const store = memory();
  assert.deepEqual(takeKey(`https://x.trycloudflare.com/?key=${KEY}`, store), { key: KEY, address: '/' });
  assert.equal(store.m.get(KEY_STORE), KEY);
  assert.deepEqual(takeKey(`http://localhost:3143/?debug&key=${KEY}#top`, memory()), { key: KEY, address: '/?debug=#top' });
});

test('the key after # is kept and taken off; the rest of the address stays, and it comes before one in the query', () => {
  const store = memory();
  assert.deepEqual(takeKey(`https://x.trycloudflare.com/#key=${KEY}`, store), { key: KEY, address: '/' });
  assert.equal(store.m.get(KEY_STORE), KEY);
  assert.deepEqual(takeKey(`http://localhost:3143/?debug=1#key=${KEY}`, memory()), { key: KEY, address: '/?debug=1' });
  assert.deepEqual(takeKey(`https://x/?key=${OTHER}#key=${KEY}`, memory()), { key: KEY, address: '/' });
  assert.deepEqual(takeKey('https://x/#key=short', memory({ [KEY_STORE]: KEY })), { key: KEY, address: '/' });
  assert.deepEqual(takeKey('https://x/#top', memory()), { key: null, address: null });
});

test('without a key in the address the kept one is used and the address is left alone; a new link replaces the kept key', () => {
  const store = memory({ [KEY_STORE]: KEY });
  assert.deepEqual(takeKey('https://x.trycloudflare.com/', store), { key: KEY, address: null });
  assert.deepEqual(takeKey(`https://x.trycloudflare.com/?key=${OTHER}`, store), { key: OTHER, address: '/' });
  assert.equal(store.m.get(KEY_STORE), OTHER);
  assert.deepEqual(takeKey('https://x.trycloudflare.com/', memory()), { key: null, address: null });
});

test('a malformed key is taken off the address and never kept; storage that refuses still lets the link in', () => {
  const store = memory({ [KEY_STORE]: KEY });
  assert.deepEqual(takeKey('https://x/?key=short', store), { key: KEY, address: '/' });
  assert.equal(store.m.get(KEY_STORE), KEY);
  const refusing = { get() { throw new Error('denied'); }, set() { throw new Error('denied'); } };
  assert.deepEqual(takeKey(`https://x/?key=${KEY}`, refusing), { key: KEY, address: '/' });
  assert.deepEqual(takeKey('https://x/', refusing), { key: null, address: null });
});
