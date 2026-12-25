import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
const { askKeyAgain } = await import('./lost-key.ts');
const { pageKey } = await import('./player-key.ts');
const { askScene, KeyNeeded } = await import('./scene-data.ts');

function link() {
  const on = new Map();
  const s = { connects: 0, open: false, on: (e, fn) => on.set(e, fn), fire: (e, ...a) => on.get(e)?.(...a), connect() { s.connects++; s.open = true; }, disconnect() { s.open = false; } };
  return s;
}
const KEY = 'BazBazBazBazBazBazBaz0';
const page = { id: 'inn', rev: 'a1' };
const answer = (status, body) => ({ ok: status === 200, status, json: async () => body });

test('a page the map refused gets its lost key by the link, keeps it, says so, and the map opens', async () => {
  const s = link();
  let kept = 0;
  const asked = [];
  const scene = await askScene(async () => (asked.push(pageKey()), answer(pageKey() === KEY ? 200 : 403, page)), async () => {
    const found = askKeyAgain(s);
    assert.equal(s.connects, 1);
    s.fire('snapshot', { you: { role: 'player', name: 'Мио', keyed: true } });
    s.fire('key', KEY, () => {
      kept++;
      assert.equal(store.get('dnd3d-player-key'), KEY);
      assert.equal(s.open, true, 'the answer goes out over a link that stands');
    });
    return found;
  });
  assert.deepEqual([scene, asked, kept], [page, [null, KEY], 1]);
  await new Promise((done) => setTimeout(done, 5));
  assert.equal(s.open, false);
});

test('a browser the link does not know, or no answer, leaves the page with the question for a link; the map is asked for no more', async () => {
  let asks = 0;
  await assert.rejects(askScene(async () => (asks++, answer(403)), async () => {
    const s = link();
    const found = askKeyAgain(s);
    s.fire('connect_error', new Error('key'));
    return found;
  }), KeyNeeded);
  assert.equal(asks, 1);
  // the link is asked once: a key the map refuses too is no reason to go round
  await assert.rejects(askScene(async () => (asks++, answer(403)), async () => true), KeyNeeded);
  assert.equal(asks, 3);
  assert.equal(await askKeyAgain(link(), 1), false);
});

test('a busy table is asked again, and one that admits by names meanwhile opens the map without a key', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const s = link();
    const found = askKeyAgain(s);
    s.fire('connect_error', new Error('busy'));
    mock.timers.tick(5_000);
    assert.equal(s.connects, 2);
    s.fire('snapshot', { you: { role: 'player', name: 'Мио' } });
    assert.equal(await found, true);
  } finally {
    mock.timers.reset();
  }
});
