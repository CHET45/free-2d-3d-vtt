// The curtain over a page: the next one never comes on the screen that is going away.

import '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { mountLoadingScreen, SHORT_FADE_MS } = await import('./screen.ts');
const { BOOT_ID } = await import('./markup.ts');

// what the small browser of the tests has no need of elsewhere
const proto = Object.getPrototypeOf(document.createElement('div'));
if (!('firstElementChild' in proto)) Object.defineProperty(proto, 'firstElementChild', { configurable: true, get() { return [...this.childNodes].find((n) => n.nodeType === 1) ?? null; } });
document.head ??= document.createElement('head');
document.getElementById ??= (id) => document.body.querySelector(`#${id}`) ?? document.head.querySelector(`#${id}`);

const core = { state: () => ({ stage: 'build', loaded: 0, total: 0, progress: 0, done: false }) };
const veil = (atOnce) => ({ title: 'Склеп', now: () => ({ status: '', share: 0, seconds: null }), atOnce });
const up = () => document.getElementById(BOOT_ID);

test('a curtain raised while the last one fades is a new one, and comes up in its own way', async (t) => {
  t.after(() => up()?.remove());
  const first = mountLoadingScreen(core, () => {}, veil(true));
  const old = up();
  assert.equal(old.style.animation, 'none');
  first.close();
  assert.ok(old.classList.contains('bl-out'));
  const second = mountLoadingScreen(core, () => {}, veil(false));
  t.after(() => second.close());
  assert.notEqual(up(), old);
  assert.equal(up().style.animation ?? '', '');
  assert.equal(up().classList.contains('bl-out'), false);
  // the first one takes itself away after its fade, not the one that is up now
  await new Promise((done) => setTimeout(done, 1500));
  assert.ok(up(), 'still up');
});

test('the screen of a flat map fades sooner than the others', async (t) => {
  t.after(() => up()?.remove());
  mountLoadingScreen(core, () => {}, undefined, SHORT_FADE_MS).close();
  assert.equal(up().style.transitionDuration, `${SHORT_FADE_MS}ms`);
  await new Promise((done) => setTimeout(done, SHORT_FADE_MS + 300));
  assert.equal(up(), null);
});
