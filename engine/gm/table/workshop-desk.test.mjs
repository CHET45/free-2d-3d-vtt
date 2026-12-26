// «Архивы мастерской»: an archive is looked at, then accepted; a thing that waits goes to the catalog with its DC.

import { FakeEvent, dom, byText, click, text } from '../../table/ui/fake-html.mjs';
import { tableBench } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mountWorkshopDesk } from './workshop-desk.ts';

const later = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  dom.flush();
};
const LOOK = {
  id: 'rin', name: 'Рин', fresh: false, owner: 'Мио', changes: ['Уровень: 3 → 4'], abilities: [{ name: 'Искра', action: 'new' }], things: [], files: 1, warnings: [], dirty: true, seen: 'abc',
};
const THING = { id: 'axe', name: 'Топор', note: '', facts: 'Оружие, ступень III', from: 'Рин', replaces: null, dc: null, defects: '', check: true };

test('an archive is shown, accepted with what was seen, and the things it brought wait for the GM', async () => {
  dom.reset();
  const { table } = tableBench();
  const host = document.createElement('div');
  document.body.append(host);
  const asked = [];
  let things = [];
  globalThis.fetch = async (url, o) => {
    asked.push({ url: url.replace('/gm/api/workshop/', ''), body: o?.body });
    const answer = url.includes('/read') ? { look: LOOK } : url.includes('/accept') ? { name: 'Рин' } : { things };
    if (url.endsWith('/thing')) things = [];
    return { ok: true, status: 200, json: async () => (url.endsWith('/thing') ? { things } : answer) };
  };
  let show = () => {};
  mountWorkshopDesk(host, table, { onShow: (fn) => { show = fn; } });
  assert.deepEqual(asked, []);
  show();
  await later();
  const file = { name: 'rin.character.zip' };
  const input = host.querySelector('input[type="file"]');
  input.files = [file];
  input.dispatchEvent(new FakeEvent('change'));
  await later();
  assert.match(text(host), /Уровень: 3 → 4/);
  assert.match(text(host), /Искра: новая/);
  things = [THING];
  click(byText(host, 'button', 'Принять'));
  await later();
  assert.deepEqual(asked.map((a) => a.url), ['things', 'read?hp=0', 'accept?hp=0&seen=abc', 'things']);
  assert.equal(asked[2].body, file);
  assert.match(text(host), /архив принят/);
  assert.match(text(host), /1 вещь ждёт проверки/);
  const dc = host.querySelector('input[type="number"]');
  dc.value = '14';
  dc.valueAsNumber = 14;
  dc.dispatchEvent(new FakeEvent('input'));
  click(byText(host, 'button', 'Принять в каталог'));
  await later();
  assert.deepEqual(JSON.parse(asked.at(-1).body), { id: 'axe', dc: 14, defects: '' });
  assert.doesNotMatch(text(host), /ждёт проверки/);
});
