import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyInText, KEY_OF_STORE, KEY_STORE, takeKey, TV_KEY_STORE } from './player-key.ts';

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

test('a link not tried yet is kept for its tab alone, before the one kept in the browser; the key of a television is the browser’s at once', () => {
  const [store, tab] = [memory({ [KEY_STORE]: KEY }), memory()];
  assert.deepEqual(takeKey(`https://x/#key=${OTHER}`, store, tab), { key: OTHER, address: '/' });
  assert.deepEqual([store.m.get(KEY_STORE), tab.m.get(KEY_STORE)], [KEY, OTHER]);
  assert.deepEqual(takeKey('https://x/', store, tab), { key: OTHER, address: null }, 'the page loaded anew before the table answered');
  assert.deepEqual(takeKey('https://x/', store, memory()), { key: KEY, address: null }, 'another tab');
  takeKey(`https://x/?tv#key=${OTHER}`, store, tab);
  assert.equal(store.m.get(TV_KEY_STORE), OTHER);
});

test('two personal links in two tabs of one browser: each tab loaded anew comes by its own', () => {
  const [store, first, second] = [memory(), memory(), memory()];
  takeKey(`https://x/#key=${KEY}`, store, first);
  store.set(KEY_STORE, KEY);
  takeKey(`https://x/#key=${OTHER}`, store, second);
  store.set(KEY_STORE, OTHER);
  assert.equal(takeKey('https://x/', store, first).key, KEY);
  assert.equal(takeKey('https://x/', store, second).key, OTHER);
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
  // the browser keeps a link once the table let a page in by it (`keepKey`)
  const come = (key, tab) => {
    takeKey(`https://x/#key=${key}`, browser, tab);
    browser.set(KEY_STORE, key);
  };
  come(KEY, mio);
  come(OTHER, anya);
  assert.deepEqual(takeKey('https://x/', browser, mio), { key: KEY, address: null }, 'loaded anew');
  assert.deepEqual(takeKey('https://x/#key=short', browser, mio), { key: KEY, address: '/' });
  const fresh = memory();
  assert.deepEqual(takeKey('https://x/', browser, fresh), { key: OTHER, address: null });
  come(KEY, mio);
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

// ── Pages of one browser: each load is a module of its own, as a page is ─────

const NEW = 'BazBazBazBazBazBazBaz7';
/** A storage as the browser has it. */
function storage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), copy: () => storage(Object.fromEntries(m)) };
}
let loads = 0;
/** A page of the tab `tab`, opened by `link` or without one. `as` runs a word of its module over the storages it sees. */
async function load(local, tab, link = null) {
  const has = ['localStorage', 'sessionStorage', 'location', 'history'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  const seen = (fn) => {
    const now = { localStorage: local, sessionStorage: tab, location: { href: `http://t/${link === null ? '' : `#key=${link}`}`, hash: '', reload() {} }, history: { state: null, replaceState() {} } };
    for (const [k, value] of Object.entries(now)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
    try {
      return fn();
    } finally {
      for (const [k, was] of has) was ? Object.defineProperty(globalThis, k, was) : delete globalThis[k];
    }
  };
  const module = await import(`./player-key.ts?page=${++loads}`);
  const page = { key: seen(() => module.pageKey()), as: (fn) => seen(() => fn(module)) };
  /** The table let it in as `name`. */
  page.in = (name) => page.as((m) => (m.keepKey(m.pageKey()), m.keyOf(name)));
  return page;
}

test('a link that does not fit, opened in the tab of a player who was let in, takes nothing from him: loaded anew he is himself', async () => {
  const [local, tab] = [storage(), storage()];
  (await load(local, tab, KEY)).in('Мио');
  const wrong = await load(local, tab, OTHER);
  assert.equal(wrong.key, OTHER);
  assert.equal(wrong.as((m) => m.keyRefused()), false, 'the first that does not fit');
  assert.equal((await load(local, tab)).key, KEY);
  assert.equal((await load(local, storage())).key, KEY, 'and the browser kept the one that fits');
});

test('a tab whose link was changed comes by the new link of its own player alone, never by that of another at the same browser', async () => {
  const [local, mio, anya] = [storage(), storage(), storage()];
  const first = await load(local, mio, KEY);
  first.in('Мио');
  assert.equal(first.as((m) => m.laterKey()), null, 'its own is no news');
  const second = await load(local, anya, OTHER);
  assert.equal(first.as((m) => m.laterKey()), null, 'opened, not let in');
  second.in('Аня');
  assert.equal(first.as((m) => m.laterKey()), null, 'another player');
  // refused, and loaded anew: still Мио, whoever came last
  first.as((m) => m.keyRefused());
  const anew = await load(local, mio);
  assert.deepEqual([anew.key, anew.as((m) => m.laterKey())], [KEY, null]);
  const fresh = await load(local, storage(), NEW);
  assert.equal(anew.as((m) => m.laterKey()), null, 'not let in yet');
  fresh.in('Мио');
  assert.equal(anew.as((m) => m.laterKey()), NEW);
  assert.equal(second.as((m) => m.laterKey()), null);
  // that one is refused as well: it is not offered a second time
  anew.as((m) => m.tryKey(NEW));
  assert.equal(anew.as((m) => m.laterKey()), null);
});

test('a tab opened without a link knows whose key the browser gave it, and finds his next one', async () => {
  const local = storage();
  (await load(local, storage(), KEY)).in('Мио');
  const tab = storage();
  const page = await load(local, tab);
  assert.deepEqual([page.key, page.as((m) => m.cameBy())], [KEY, { key: KEY, name: 'Мио' }]);
  (await load(local, storage(), NEW)).in('Мио');
  assert.equal(page.as((m) => m.laterKey()), NEW);
  // a key kept before the browser wrote down whose it is
  const old = await load(storage({ [KEY_STORE]: KEY, [KEY_OF_STORE]: `${OTHER} Аня` }), storage());
  assert.deepEqual([old.key, old.as((m) => m.cameBy())], [KEY, null]);
});

test('a tab that plays under a nick takes the link the browser keeps only when it is of that very player', async () => {
  const local = storage();
  (await load(local, storage(), KEY)).in('Аня');
  const tab = (nick) => storage({ 'dnd3d-player-name': nick });
  const mio = tab('Мио');
  assert.equal((await load(local, mio)).key, null);
  assert.equal(mio.getItem(KEY_STORE), null);
  assert.equal((await load(local, tab(' аня'))).key, KEY);
  assert.equal((await load(local, mio, OTHER)).key, OTHER, 'a link of his own');
  assert.equal((await load(local, mio)).key, OTHER);
  // nobody knows whose the kept one is
  assert.equal((await load(storage({ [KEY_STORE]: KEY }), tab('Мио'))).key, null);
});

test('a second link in a row is told apart from the first; one that fits in between begins the count anew', async () => {
  const [local, tab] = [storage(), storage()];
  const page = await load(local, tab, KEY);
  page.as((m) => m.useKey(OTHER));
  const again = await load(local, tab, OTHER);
  assert.equal(again.as((m) => m.keyRefused()), true);
  assert.equal(again.as((m) => m.keyRefused()), false);
  again.as((m) => m.useKey(NEW));
  const fits = await load(local, tab, NEW);
  fits.in('Мио');
  assert.equal(fits.as((m) => m.keyRefused()), false);
});
