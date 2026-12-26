// «Вышла новая версия» on top of «Настройки» and its switch.

import { dom, FakeEvent, text } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { mountNewVersion } = await import('./new-version.ts');
const settle = () => new Promise((r) => setTimeout(r, 0));

test('nobody is asked until the GM presses the switch; a newer release is told with the way to it', async (t) => {
  dom.reset();
  const kept = new Map();
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
  let answer = { current: '0.1.0', latest: '0.2.0', tag: 'v0.2.0', newer: true, how: 'docker' };
  const asked = t.mock.method(globalThis, 'fetch', async () => Response.json(answer));
  const mount = async () => {
    const [top, foot] = [document.createElement('div'), document.createElement('div')];
    mountNewVersion(top, foot, 'протокол 1');
    await settle();
    await settle();
    return { top, foot, box: foot.querySelector('input') };
  };
  const flip = async (p, on) => {
    p.box.checked = on;
    p.box.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    await settle();
    await settle();
  };
  const first = await mount();
  assert.equal(asked.mock.callCount(), 0, 'no press yet: nothing leaves the table');
  assert.equal(first.box.checked, false);
  await flip(first, true);
  assert.equal(asked.mock.callCount(), 1);
  assert.match(text(first.top), /Вышла версия 0\.2\.0/);
  const links = first.top.querySelectorAll('a').map((a) => a.getAttribute('href'));
  assert.match(links[0], /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/tag\/v0\.2\.0$/);
  assert.match(links[1], /\/blob\/v0\.2\.0\/CHANGELOG\.md$/);

  const p = await mount();
  assert.match(text(p.top), /Вышла версия 0\.2\.0, у вас 0\.1\.0/);
  assert.match(text(p.top), /docker compose up -d --build/);
  assert.equal(asked.mock.callCount(), 2, 'switched on: asked at the next visit too');
  await flip(p, false);
  assert.equal(text(p.top), '');
  await mount();
  assert.equal(asked.mock.callCount(), 2, 'switched off: not asked at the next visit');
  answer = { current: '0.2.0', latest: '0.2.0', tag: 'v0.2.0', newer: false, how: 'git' };
  const now = await mount();
  await flip(now, true);
  assert.equal(text(now.top), '');
  assert.match(text(now.foot), /У вас последняя версия, 0\.2\.0/);
  answer = { current: '0.2.0', latest: null, tag: null, newer: false, how: 'git' };
  await flip(now, false);
  await flip(now, true);
  assert.match(text(now.foot), /Узнать не получилось/);
});
