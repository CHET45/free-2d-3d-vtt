import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyInText, KEY_STORE, takeKey, TV_KEY_STORE } from './player-key.ts';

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

test('two players at one browser: a tab stays with its own key, a tab opened without a link gets the last one', () => {
  const [browser, mio, anya] = [memory(), memory(), memory()];
  takeKey(`https://x/#key=${KEY}`, browser, mio);
  takeKey(`https://x/#key=${OTHER}`, browser, anya);
  assert.deepEqual(takeKey('https://x/', browser, mio), { key: KEY, address: null }, 'loaded anew');
  assert.deepEqual(takeKey('https://x/#key=short', browser, mio), { key: KEY, address: '/' });
  const fresh = memory();
  assert.deepEqual(takeKey('https://x/', browser, fresh), { key: OTHER, address: null });
  takeKey(`https://x/#key=${KEY}`, browser, mio);
  assert.deepEqual(takeKey('https://x/', browser, fresh), { key: OTHER, address: null }, 'it stays with the one it was given');
  // where the tab keeps nothing, the browser's is used
  const refusing = { get() { throw new Error('denied'); }, set() { throw new Error('denied'); } };
  assert.deepEqual(takeKey('https://x/', browser, refusing), { key: KEY, address: null });
});

test('a malformed key is taken off the address and never kept; storage that refuses still lets the link in', () => {
  const store = memory({ [KEY_STORE]: KEY });
  assert.deepEqual(takeKey('https://x/?key=short', store), { key: KEY, address: '/' });
  assert.equal(store.m.get(KEY_STORE), KEY);
  const refusing = { get() { throw new Error('denied'); }, set() { throw new Error('denied'); } };
  assert.deepEqual(takeKey(`https://x/?key=${KEY}`, refusing), { key: KEY, address: '/' });
  assert.deepEqual(takeKey('https://x/', refusing), { key: null, address: null });
});

test('a pasted link gives its key, old and new form, with words around it; anything else gives none', () => {
  for (const text of [KEY, ` ${KEY}\n`, `https://table.test/#key=${KEY}`, `https://table.test/?key=${KEY}&debug`, `Твоя ссылка: http://192.168.1.5:3000/#key=${KEY} не потеряй`]) {
    assert.equal(keyInText(text), KEY, text);
  }
  for (const text of ['', 'https://table.test/', `${KEY}x`, 'https://table.test/#key=short', 'Аня']) assert.equal(keyInText(text), null, text);
});

test('the link of a television keeps its key apart from a player’s, and its word stays in the address', () => {
  const store = memory({ [KEY_STORE]: KEY });
  assert.deepEqual(takeKey(`https://x/?tv#key=${OTHER}`, store), { key: OTHER, address: '/?tv' });
  assert.deepEqual([store.m.get(KEY_STORE), store.m.get(TV_KEY_STORE)], [KEY, OTHER]);
  assert.deepEqual(takeKey('https://x/?tv', store), { key: OTHER, address: null });
  assert.deepEqual(takeKey('https://x/', store), { key: KEY, address: null });
  // a player's key opens no television, nor the other way round
  assert.deepEqual(takeKey('https://x/?tv', memory({ [KEY_STORE]: KEY })), { key: null, address: null });
});
