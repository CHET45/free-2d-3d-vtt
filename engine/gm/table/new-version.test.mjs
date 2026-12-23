// «Вышла новая версия» on top of «Настройки» and its switch.

import { dom, FakeEvent, text } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { mountNewVersion } = await import('./new-version.ts');
const settle = () => new Promise((r) => setTimeout(r, 0));

test('a newer version is told with the way to get it; the switch off asks nothing', async (t) => {
  dom.reset();
  const kept = new Map();
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
  let answer = { current: '0.1.0', latest: '0.2.0', newer: true, how: 'docker' };
  const asked = t.mock.method(globalThis, 'fetch', async () => Response.json(answer));
  const mount = async () => {
    const [top, foot] = [document.createElement('div'), document.createElement('div')];
    mountNewVersion(top, foot, 'протокол 1');
    await settle();
    await settle();
    return { top, foot, box: foot.querySelector('input') };
  };
  const p = await mount();
  assert.match(text(p.top), /Вышла версия 0\.2\.0, у вас 0\.1\.0/);
  assert.match(text(p.top), /docker compose up -d --build/);
  p.box.checked = false;
  p.box.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  assert.equal(text(p.top), '');
  assert.equal(asked.mock.callCount(), 1);
  await mount();
  assert.equal(asked.mock.callCount(), 1, 'switched off: not asked at the next visit');
  kept.clear();
  answer = { current: '0.2.0', latest: '0.2.0', newer: false, how: 'git' };
  assert.equal(text((await mount()).top), '');
});
