// engine/settings/hints.test.mjs
// The switches of the hints of a fight: on by default, kept in this browser, told to listeners.

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const kept = new Map();
globalThis.localStorage = {
  getItem: (k) => (kept.has(k) ? kept.get(k) : null),
  setItem: (k, v) => void kept.set(k, String(v)),
  removeItem: (k) => void kept.delete(k),
};
const { hintsNow, onHints, readHints, resetHints, setHint } = await import('./hints.ts');

beforeEach(() => {
  kept.clear();
  resetHints();
});

test('every hint is on until it is turned off; what does not read counts as on', () => {
  assert.deepEqual(readHints(null), { speed: true, hp: true, cover: true });
  assert.deepEqual(readHints('{not json'), { speed: true, hp: true, cover: true });
  assert.deepEqual(readHints('{"hp":false,"cover":"no","x":false}'), { speed: true, hp: false, cover: true });
  assert.deepEqual(hintsNow(), { speed: true, hp: true, cover: true });
});

test('a switch is kept in the browser and told to every listener', () => {
  const heard = [];
  const off = onHints((h) => heard.push(h));
  setHint('cover', false);
  assert.equal(hintsNow().cover, false);
  assert.deepEqual(JSON.parse(kept.get('dnd3d-hints')), { speed: true, hp: true, cover: false });
  assert.deepEqual(heard, [{ speed: true, hp: true, cover: false }]);
  off();
  setHint('cover', true);
  assert.equal(heard.length, 1);
  // a new visit reads it back
  resetHints();
  assert.equal(hintsNow().cover, true);
});

test('a browser that refuses storage still follows the switch for this visit', () => {
  const saved = globalThis.localStorage;
  globalThis.localStorage = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  try {
    setHint('speed', false);
    assert.equal(hintsNow().speed, false);
  } finally {
    globalThis.localStorage = saved;
  }
});

test('«Настройки» of a flat page: the volumes and the hints it has, without the cover', async () => {
  const { dom, text, click, byText } = await import('../table/ui/fake-html.mjs');
  const { render } = await import('lit-html');
  const { openFlatSettings } = await import('./hints-view.ts');
  dom.reset();
  let draw = () => null;
  const host = document.createElement('div');
  openFlatSettings({ open: (_at, view) => { draw = view; render(draw(), host); }, refresh: () => render(draw(), host) });
  assert.match(text(host), /Громкость приёмов.*Круг скорости.*Числа хитов/s);
  assert.doesNotMatch(text(host), /Укрытие/);
  click(byText(host, 'button', 'Круг скорости'));
  assert.equal(byText(host, 'button', 'Круг скорости').getAttribute('aria-pressed'), 'false');
});
