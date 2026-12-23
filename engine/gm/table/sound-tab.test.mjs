// «Музыка» of the console: a track goes to everyone as music or over it, the slider and «По кругу» reach the server, a track
// in play has no «Убрать», several files go up one after another.

import { FakeEvent, dom, byText, click, text } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { settle, snapshot, tableBench } = await import('../../table/ui/bench.mjs');
const { mountSoundTab, trackName } = await import('./sound-tab.ts');

const RAIN = { id: `${'a1'.repeat(10)}.mp3`, kind: 'sound', bytes: 3_400_000, name: 'Дождь в лесу.mp3', by: 'gm', at: 1 };
const FIGHT = { id: `${'b2'.repeat(10)}.ogg`, kind: 'sound', bytes: 5_000_000, name: 'Бой.ogg', by: 'gm', at: 1 };
const PICTURE = { id: `${'c3'.repeat(10)}.png`, kind: 'image', bytes: 1, name: 'Карта.png', by: 'gm', at: 1 };
const OFF = { asset: null, t0: 0, loop: true, volume: 0.5 };

beforeEach(() => dom.reset());

async function bench(items = [RAIN, PICTURE, FIGHT]) {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, sound: { music: OFF, ambient: OFF } }));
  b.socket.answer('asset:list', () => ({ ok: true, items }));
  for (const e of ['sound:play', 'sound:set', 'sound:stop']) b.socket.answer(e, () => ({ ok: true }));
  const body = document.createElement('div');
  document.body.append(body);
  let show = () => {};
  mountSoundTab({ body, onShow: (fn) => { show = fn; }, onHide() {}, setBadge() {} }, b.table);
  show();
  await settle();
  const block = (ch) => body.querySelector(`[data-channel="${ch}"]`);
  const rows = () => [...body.querySelectorAll('.gm-sounds li')];
  return { ...b, body, block, rows };
}

test('the name on the list has no extension', () => {
  assert.deepEqual(['Дождь.mp3', 'a.b.OGG', '.mp3', 'песня'].map(trackName), ['Дождь', 'a.b', '.mp3', 'песня']);
});

test('a track goes to everyone; the section shows what the server sent back', async () => {
  const b = await bench();
  assert.deepEqual(b.rows().map((r) => text(r.querySelector('b'))), ['Бой', 'Дождь в лесу']);
  assert.match(text(b.block('music')), /не играет/);
  click(byText(b.rows()[1], 'button', 'Фоном'));
  await settle();
  assert.deepEqual(b.socket.requests('sound:play'), [{ channel: 'ambient', asset: RAIN.id }]);
  assert.match(text(b.block('ambient')), /не играет/, 'nothing is guessed');
  b.socket.fire('sound', { music: OFF, ambient: { ...OFF, asset: RAIN.id, t0: 5 } });
  assert.match(text(b.block('ambient')), /Дождь в лесу/);
  assert.match(text(b.rows()[1]), /Играет: фон/);
  assert.equal(byText(b.rows()[1], 'button', 'Убрать'), null);
  assert.ok(byText(b.rows()[0], 'button', 'Убрать'));
  click(byText(b.block('ambient'), 'button', 'Стоп'));
  await settle();
  assert.deepEqual(b.socket.requests('sound:stop'), [{ channel: 'ambient' }]);
});

test('the slider sends its last place, «По кругу» at once', async () => {
  const b = await bench();
  const slider = b.block('music').querySelector('input[type="range"]');
  for (const v of ['0.4', '0.3', '0.2']) {
    slider.value = v;
    slider.dispatchEvent(new FakeEvent('input'));
  }
  assert.match(text(b.block('music')), /20%/);
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(b.socket.requests('sound:set'), [{ channel: 'music', volume: 0.2 }]);
  const loop = b.block('music').querySelector('input[type="checkbox"]');
  loop.checked = false;
  loop.dispatchEvent(new FakeEvent('change'));
  await settle();
  assert.deepEqual(b.socket.requests('sound:set').at(-1), { channel: 'music', loop: false });
});

test('an empty campaign says what to do; a track removed goes to the bin of the pictures', async () => {
  const none = await bench([]);
  assert.match(text(none.body), /Звуков пока нет\. Загрузите файл MP3, Ogg или M4A/);
  dom.reset();
  const b = await bench();
  const asked = [];
  globalThis.fetch = async (url, o) => {
    asked.push(`${url} ${o.body}`);
    return { ok: false, status: 409, json: async () => ({ error: 'Этот звук сейчас играет: сначала остановите его.' }) };
  };
  const button = byText(b.rows()[0], 'button', 'Убрать');
  click(button);
  click(button);
  await settle();
  assert.deepEqual(asked, [`/gm/api/pictures/remove {"id":"${FIGHT.id}","scene":null}`]);
  assert.match(text(b.body), /сначала остановите его/);
});
