// The workshop served by a table: the character the address asks for, once, and the way back with the card of the console.

import { byText, click, dom, text } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from 'lit-html';
import { atTable } from './at-table.ts';

const LOOK = { id: 'rin', name: 'Рин', fresh: false, owner: 'Мио', changes: ['Уровень: 3 → 4'], abilities: [], things: [], files: 0, warnings: [], dirty: true, seen: 'abc' };
const later = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };

function bench(search = '', answers = {}) {
  dom.reset();
  const host = document.createElement('div');
  document.body.append(host);
  const [asked, sent, addresses] = [[], [], []];
  globalThis.fetch = async (url, o) => {
    asked.push(`${o?.method ?? 'GET'} ${url}`);
    const [status, body] = answers[url.replace(/^\/gm\/api\/workshop\/|\?.*$/g, '')] ?? [200, { look: LOOK }];
    return { ok: status === 200, status, json: async () => body, arrayBuffer: async () => new Uint8Array([1, 2]).buffer };
  };
  const page = { location: { search, pathname: '/gm/workshop/' }, history: { replaceState: (_, __, to) => { addresses.push(to); page.location.search = ''; } } };
  const at = atTable({ refresh: () => render(at.panel(), host), sent: () => sent.push(1) }, page);
  return { at, host, asked, sent, addresses };
}

test('the character of the address is asked for once, by the archive its player would get', async () => {
  const b = bench('?char=rin');
  assert.equal(b.at.asked(), 'rin');
  assert.deepEqual(b.addresses, ['/gm/workshop/']);
  assert.equal(b.at.asked(), null, 'the page loaded again shows the draft');
  assert.deepEqual([...await b.at.take('rin')], [1, 2]);
  assert.deepEqual(b.asked, ['GET /gm/api/workshop/file/rin']);
  assert.equal(bench('?char=../things').at.asked(), null);
  const gone = bench('', { 'file/rin': [400, { error: 'Нет персонажа «rin»' }] });
  await assert.rejects(gone.at.take('rin'), /Нет персонажа «rin»/);
});

test('what would change is shown first; only «Принять» writes it, and then the draft is no longer ahead of the campaign', async () => {
  const b = bench();
  await b.at.send(new Uint8Array([1]));
  assert.match(text(b.host), /Уровень: 3 → 4/);
  assert.deepEqual(b.asked, ['POST /gm/api/workshop/read?hp=0']);
  click(byText(b.host, 'button', 'Принять'));
  await later();
  assert.deepEqual(b.asked.slice(1), ['POST /gm/api/workshop/accept?hp=0&seen=abc']);
  assert.match(text(b.host), /архив принят/);
  assert.equal(b.sent.length, 1);
});

test('a sheet that moved on at the table is shown again and not written over', async () => {
  const b = bench('', { accept: [409, { error: 'Пока вы смотрели, лист или способности изменились. Посмотрите ещё раз, что поменяет архив.', look: { ...LOOK, changes: ['Уровень: 5 → 4'] } }] });
  await b.at.send(new Uint8Array([1]));
  click(byText(b.host, 'button', 'Принять'));
  await later();
  assert.match(text(b.host), /Уровень: 5 → 4/);
  assert.match(text(b.host), /Посмотрите ещё раз/);
  assert.deepEqual(b.sent, []);
});

test('an edit made while the card is open closes it: «Принять» would send the character of before', async () => {
  const b = bench();
  await b.at.send(new Uint8Array([1]));
  b.at.edited();
  render(b.at.panel(), b.host);
  assert.equal(byText(b.host, 'button', 'Принять'), null);
  assert.doesNotMatch(text(b.host), /Уровень/);
});
