// «Архивы мастерской»: an archive is looked at, then accepted; a thing that waits goes to the catalog with its DC.

import { FakeEvent, dom, byText, click, text } from '../../table/ui/fake-html.mjs';
import { gm, snapshot, tableBench } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nothing, render } from 'lit-html';
import { mountWorkshopDesk, workshopRow } from './workshop-desk.ts';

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

test('a new character: what the file asks of abilities is read before «Принять», and the whole archive has a name of its own', async () => {
  dom.reset();
  const asks = 'Предмет «Жезл» просит способность «Тайна» и не получит её. Дать её можно в инвентаре персонажа';
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ look: { ...LOOK, fresh: true, changes: [asks] } }) });
  const b = tableBench({ role: 'gm' });
  b.connect(snapshot({ you: { role: 'gm' }, chars: [gm('rin', 'Рин', { kind: 'pc', abilities: ['doom'], records: { people: [], diary: [], pages: [], inventory: { vis: {}, items: [] } } })],
    abilities: [{ view: 'gm', rev: 1, id: 'doom', name: 'Приговор', status: 'draft', effective: 'draft', remarks: [], icon: { glyph: 'A', color: '#ffffff' }, castBy: 'gm' }] }));
  const host = document.createElement('div');
  document.body.append(host);
  mountWorkshopDesk(host, b.table, { onShow: () => {} });
  dom.flush();
  assert.deepEqual([...host.querySelectorAll('a[download]')].map((a) => a.getAttribute('download')), ['Рин.character.zip', 'Рин.gm.character.zip']);
  assert.match(text(host), /игроку его не отдавайте/);
  const input = host.querySelector('input[type="file"]');
  input.files = [{ name: 'rin.character.zip' }];
  input.dispatchEvent(new FakeEvent('change'));
  await later();
  assert.ok(text(host).includes(asks));
});

test('beside the archive of a character: the whole one while the GM keeps an ability to himself, and which workshop opens the ability of an item', async () => {
  const ability = (id, extra = {}) => ({ view: 'gm', rev: 1, id, name: id, status: 'draft', effective: 'draft', remarks: [], icon: { glyph: 'A', color: '#ffffff' }, ...extra });
  const item = (of) => ({ id: 'wand', name: 'Жезл', qty: 1, where: 'hands', worn: false, note: '', bonuses: [], attack: null, ability: of, counter: null, by: '' });
  const records = (of) => ({ people: [], diary: [], pages: [], inventory: { vis: {}, items: [item(of)] } });
  let bench;
  const seen = (host) => [[...host.querySelectorAll('a[download]')].map((a) => a.getAttribute('href').replace('/gm/api/workshop/', '')), /не старее этой версии/.test(text(host))];
  const shown = (abilities, of) => {
    dom.reset();
    const b = bench = tableBench({ role: 'gm' });
    b.connect(snapshot({ you: { role: 'gm' }, chars: [gm('rin', 'Рин', { kind: 'pc', abilities, records: records(of) })], abilities: [ability('spark'), ability('doom', { castBy: 'gm' })] }));
    const host = document.createElement('div');
    document.body.append(host);
    mountWorkshopDesk(host, b.table, { onShow: () => {} });
    dom.flush();
    return seen(host);
  };
  assert.deepEqual(shown(['spark'], null), [['file/rin'], false]);
  assert.deepEqual(shown(['spark', 'doom'], null), [['file/rin', 'file/rin?whole=1'], false]);
  assert.deepEqual(shown([], 'spark'), [['file/rin'], true]);
  assert.deepEqual(shown([], 'doom'), [['file/rin', 'file/rin?whole=1'], false]);
  // the ability is opened to the players while the page stands
  bench.delta({ abilities: [ability('doom')] });
  assert.deepEqual(seen(document.body.lastChild), [['file/rin'], true]);
});

test('the workshop opens in a tab of its own: empty from the archives, with the character from his «⋯»; a template has no such row', () => {
  dom.reset();
  const { table } = tableBench();
  const host = document.createElement('div');
  document.body.append(host);
  mountWorkshopDesk(host, table, { onShow: () => {} });
  dom.flush();
  const link = byText(host, 'a', 'Открыть мастерскую');
  assert.deepEqual([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')], ['/gm/workshop/', '_blank', 'noopener']);
  render(workshopRow(gm('rin', 'Рин', { kind: 'pc' })), host);
  assert.equal(byText(host, 'a', 'Править в мастерской').getAttribute('href'), '/gm/workshop/?char=rin');
  assert.equal(workshopRow(gm('ogre', 'Огр', { kind: 'npc' })), nothing);
});

test('a new character came with an archive: the advice to give it to a player stays only while nobody holds it', async () => {
  dom.reset();
  globalThis.fetch = async (url) => ({
    ok: true, status: 200,
    json: async () => (url.includes('/read') ? { look: { ...LOOK, id: 'mio', name: 'Мио', fresh: true, owner: null, changes: [] } } : url.includes('/accept') ? { name: 'Мио' } : { things: [] }),
  });
  const b = tableBench({ role: 'gm' });
  b.connect(snapshot({ you: { role: 'gm' } }));
  const host = document.createElement('div');
  document.body.append(host);
  mountWorkshopDesk(host, b.table, { onShow: () => {} });
  const input = host.querySelector('input[type="file"]');
  input.files = [{ name: 'Мио.character.zip' }];
  input.dispatchEvent(new FakeEvent('change'));
  await later();
  click(byText(host, 'button', 'Принять'));
  await later();
  const said = () => text(host.querySelector('[role="status"]'));
  assert.equal(said(), '«Мио» теперь в кампании.', 'the character itself has not come yet');
  b.delta({ chars: [gm('mio', 'Мио', { kind: 'pc', owner: null })] });
  dom.flush();
  assert.equal(said(), '«Мио» теперь в кампании. Отдайте персонажа игроку: «⋯» → «Назначить игроку…».');
  b.delta({ chars: [gm('mio', 'Мио', { kind: 'pc', owner: 'Аня', rev: 2 })] });
  dom.flush();
  assert.equal(said(), '«Мио» теперь в кампании.', 'given: nothing left to advise');
});
