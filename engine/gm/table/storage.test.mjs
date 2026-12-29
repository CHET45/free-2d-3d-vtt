// «Место на диске» in «Настройки»: counted when opened, thrown away on the second click only.

import { FakeEvent, dom, byText, click, text } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { mountStorage, sizeText } from './storage.ts';

const flush = () => new Promise((r) => setTimeout(r, 0));
const LOOK = {
  pictures: { files: 12, bytes: 34_000_000 }, models: { files: 1, bytes: 1_250_000 }, copies: { files: 21, bytes: 900 }, bin: { files: 2, bytes: 1000 }, sounds: { files: 4, bytes: 21_000_000 },
  unused: { files: 3, bytes: 2_400_000 }, removed: [{ id: 'yard', title: 'Двор', bytes: 5000 }], old: { files: 0, bytes: 0 }, days: 30,
};

/** Asked by the page itself as the section is made. */
const UNASKED = ['/gm/api/campaign?where', '/gm/api/campaign/open'];

test('the folder of the campaign is named without asking, with what an update may do to it', async () => {
  for (const [apart, says] of [[true, /отдельно от программы/], [false, /внутри папки программы/]]) {
    dom.reset();
    const host = document.createElement('div');
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ folder: 'D:\\my & table', apart }) });
    mountStorage(host);
    await flush();
    assert.match(text(host), /Папка кампании на компьютере стола:\s*D:\\my & table/);
    assert.match(text(host), says);
  }
});

test('a size is said in the unit a person would', () => {
  assert.deepEqual([900, 34_000, 2_400_000, 34_400_000, 1_250_000_000].map(sizeText), ['1 КБ', '34 КБ', '2,4 МБ', '34 МБ', '1,3 ГБ']);
});

test('the block says what is not needed and removes it on the second click', async () => {
  dom.reset();
  const host = document.createElement('div');
  document.body.append(host);
  const asked = [];
  globalThis.fetch = async (url, o) => {
    if (UNASKED.includes(url)) return { ok: false, status: 404 };
    asked.push(`${o?.method ?? 'GET'} ${url}`);
    const body = o?.method === 'POST' ? { files: 3, look: { ...LOOK, unused: { files: 0, bytes: 0 } } } : LOOK;
    return { ok: true, status: 200, json: async () => body };
  };
  mountStorage(host);
  assert.deepEqual(asked, [], 'nothing is counted while the block is closed');
  const block = host.querySelector('details');
  block.open = true;
  block.dispatchEvent(new FakeEvent('toggle'));
  await flush();
  assert.match(text(host), /Картинки\s*12 файлов\s*34 МБ/);
  assert.match(text(host), /Музыка и фон\s*4 файла\s*21 МБ/);
  assert.match(text(host), /Не нужны: 3 картинки, 2,4 МБ/);
  // the question of a two-step button is a sentence here, and it lies hidden in the button from the start: in one line it is
  // wider than the section, which then scrolls sideways
  assert.ok(readFileSync(new URL('./gm-table.css', import.meta.url), 'utf8').includes('.gm-storage-block .ts-confirm { white-space: normal; }'));
  assert.ok(host.querySelector('.gm-storage-block .ts-confirm'));
  const button = byText(host, 'button', 'Убрать ненужные картинки');
  click(button);
  assert.equal(asked.length, 2);
  click(button);
  await flush();
  assert.equal(asked[2], 'POST /gm/api/storage/pictures');
  assert.match(text(host), /Убрано в корзину: 3 картинки/);
  assert.match(text(host), /Ненужных картинок нет/);
});

test('the sizes stand while the search for unused pictures still goes', async () => {
  dom.reset();
  const host = document.createElement('div');
  document.body.append(host);
  let found;
  globalThis.fetch = async (url) => {
    if (UNASKED.includes(url)) return { ok: false, status: 404 };
    if (url.endsWith('/sizes')) return { ok: true, status: 200, json: async () => ({ ...LOOK, unused: { files: 0, bytes: 0 }, searching: true }) };
    return { ok: true, status: 200, json: () => new Promise((done) => { found = () => done(LOOK); }) };
  };
  mountStorage(host);
  const block = host.querySelector('details');
  block.open = true;
  block.dispatchEvent(new FakeEvent('toggle'));
  await flush();
  assert.match(text(host), /Картинки\s*12 файлов\s*34 МБ/);
  assert.match(text(host), /Ищу ненужные картинки/);
  assert.doesNotMatch(text(host), /Ненужных картинок нет/);
  found();
  await flush();
  assert.match(text(host), /Не нужны: 3 картинки/);
  assert.doesNotMatch(text(host), /Ищу ненужные картинки/);
});

test('a campaign that cannot be archived says so instead of a broken download', async () => {
  dom.reset();
  const host = document.createElement('div');
  document.body.append(host);
  globalThis.fetch = async (url) => {
    if (UNASKED.includes(url)) return { ok: false, status: 404 };
    assert.equal(url, '/gm/api/campaign?check');
    return { ok: false, status: 413, json: async () => ({ error: 'Кампания больше 4 ГБ.' }) };
  };
  mountStorage(host);
  click(byText(host, 'button', 'Скачать кампанию'));
  await flush();
  assert.match(text(host), /Кампания больше 4 ГБ/);
});
