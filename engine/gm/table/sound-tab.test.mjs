// «Музыка» of the console: a track goes to everyone as music or over it, the slider and «По кругу» reach the server, a track
// in play has no «Убрать», several files go up one after another.

import { FakeEvent, dom, byText, click, text } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { settle, snapshot, tableBench } = await import('../../table/ui/bench.mjs');
const { lengthText, mountSoundTab, trackName } = await import('./sound-tab.ts');

const RAIN = { id: `${'a1'.repeat(10)}.mp3`, kind: 'sound', bytes: 3_400_000, name: 'Дождь в лесу.mp3', by: 'gm', at: 1 };
const FIGHT = { id: `${'b2'.repeat(10)}.ogg`, kind: 'sound', bytes: 5_000_000, name: 'Бой.ogg', by: 'gm', at: 1 };
const PICTURE = { id: `${'c3'.repeat(10)}.png`, kind: 'image', bytes: 1, name: 'Карта.png', by: 'gm', at: 1 };
const OFF = { asset: null, t0: 0, loop: true, volume: 0.5 };

beforeEach(() => dom.reset());

async function bench(items = [RAIN, PICTURE, FIGHT]) {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, sound: { music: OFF, ambient: OFF } }));
  b.socket.answer('asset:list', () => ({ ok: true, items }));
  for (const e of ['sound:play', 'sound:set', 'sound:stop', 'sound:list', 'sound:next']) b.socket.answer(e, () => ({ ok: true }));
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

test('a track is marked for the helper, one by one, only while somebody helps with the music', async () => {
  const b = await bench();
  b.socket.answer('sound:mark', () => ({ ok: true }));
  assert.equal(byText(b.body, 'button', 'Помощнику'), null);
  b.socket.fire('players', [{ name: 'Мио', key: 'k', helps: ['turns'] }]);
  assert.equal(byText(b.body, 'button', 'Помощнику'), null);
  b.socket.fire('players', [{ name: 'Мио', key: 'k', helps: ['music'] }]);
  assert.match(text(b.body), /Музыку меняет и помощник: Мио/);
  const mark = () => byText(b.rows()[1], 'button', 'Помощнику');
  assert.equal(mark().getAttribute('aria-pressed'), 'false', 'nothing is marked at first');
  click(mark());
  await settle();
  assert.deepEqual(b.socket.requests('sound:mark'), [{ asset: RAIN.id, on: true }]);
  b.socket.fire('sound:marks', [RAIN.id]);
  assert.equal(mark().getAttribute('aria-pressed'), 'true');
  // the helper is gone, the mark is still there to be taken off
  b.socket.fire('players', []);
  assert.equal(byText(b.rows()[0], 'button', 'Помощнику'), null);
  click(mark());
  await settle();
  assert.deepEqual(b.socket.requests('sound:mark').at(-1), { asset: RAIN.id, on: false });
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

test('a length reads as minutes and seconds', () => {
  assert.deepEqual([125_500, 59_400, 3_725_000].map(lengthText), ['2:06', '0:59', '1:02:05']);
});

const NO_AUDIO = globalThis.Audio;
/** A file whose length the browser reads as `seconds`, or cannot: NaN; it reads nothing before it is told to load. */
function fakeAudio(seconds) {
  globalThis.Audio = class {
    constructor() { this.on = {}; this.duration = NaN; }
    addEventListener(type, fn) { this.on[type] = fn; }
    removeAttribute() {}
    load() {
      setImmediate(() => {
        this.duration = seconds;
        this.on[Number.isNaN(seconds) ? 'error' : 'loadedmetadata']?.();
      });
    }
    pause() {}
    play() { return Promise.resolve(); }
  };
}

test('a track goes on the list with its length; the list is moved, shuffled and played by the server', async () => {
  const b = await bench();
  fakeAudio(125.5);
  click(byText(b.rows()[0], 'button', 'В список'));
  await settle();
  assert.deepEqual(b.socket.requests('sound:list'), [{ items: [{ asset: FIGHT.id, ms: 125_500 }], shuffle: false }]);
  assert.match(text(b.block('music')), /Списка нет/, 'nothing is guessed');

  const list = { items: [{ asset: FIGHT.id, ms: 125_500 }, { asset: RAIN.id, ms: 60_000 }], shuffle: false, order: [0, 1], at: -1 };
  b.socket.fire('sound', { music: { ...OFF, list }, ambient: OFF });
  const items = () => [...b.block('music').querySelectorAll('.gm-sound-list li')];
  assert.deepEqual(items().map((li) => text(li.querySelector('.gm-sound-name'))), ['Бой2:06', 'Дождь в лесу1:00']);
  assert.equal(byText(b.rows()[0], 'button', 'В список'), null, 'a track is on the list once');
  assert.equal(byText(b.rows()[0], 'button', 'Убрать'), null, 'a track on the list stays in the campaign');
  click(byText(b.block('music'), 'button', 'Играть список'));
  click(byText(items()[0], 'button', '↓'));
  click(byText(items()[1], 'button', '×'));
  const shuffle = [...b.block('music').querySelectorAll('input[type="checkbox"]')].find((i) => i.parentElement && /Вперемешку/.test(text(i.parentElement)));
  shuffle.checked = true;
  shuffle.dispatchEvent(new FakeEvent('change'));
  click(byText(items()[1], 'button', '▶'));
  await settle();
  assert.deepEqual(b.socket.requests('sound:next'), [{ index: 0 }, { index: 1 }]);
  assert.deepEqual(b.socket.requests('sound:list').slice(1), [
    { items: [list.items[1], list.items[0]], shuffle: false },
    { items: [list.items[0]], shuffle: false },
    { items: list.items, shuffle: true },
  ]);

  // the second track has played out by the clock: the section shows it without a word from the server
  b.socket.fire('sound', { music: { ...OFF, loop: false, asset: FIGHT.id, t0: 1, list: { ...list, at: 0 } }, ambient: OFF });
  assert.match(text(b.block('music').querySelector('.gm-sound-now')), /Дождь в лесу/);
  assert.deepEqual(items().map((li) => li.className), ['', 'on']);
  click(byText(b.block('music'), 'button', 'Следующая'));
  await settle();
  assert.deepEqual(b.socket.requests('sound:next').at(-1), { index: 0 }, 'the track it means: round to the first');

  b.socket.fire('sound', { music: { ...OFF, list: { ...list, items: [list.items[1]], order: [0] } }, ambient: OFF });
  fakeAudio(NaN);
  click(byText(b.rows()[0], 'button', 'В список'));
  await settle();
  assert.equal(b.socket.requests('sound:list').length, 4, 'a file of no length does not go on the list');
  assert.match(text(b.body), /не смог узнать длину/);
  globalThis.Audio = NO_AUDIO;
});

test('a track whose file is gone is named in its row; what goes to the server of the others is only what it asks', async () => {
  const b = await bench([RAIN]);
  const lost = { asset: FIGHT.id, ms: 125_500, name: FIGHT.name };
  const older = { asset: `${'d4'.repeat(10)}.mp3`, ms: 60_000 };
  const list = { items: [lost, { asset: RAIN.id, ms: 60_000, name: RAIN.name }, older], shuffle: false, order: [0, 1, 2], at: -1 };
  b.socket.fire('sound', { music: { ...OFF, list }, ambient: OFF });
  const rows = [...b.block('music').querySelectorAll('.gm-sound-list li')];
  assert.deepEqual(rows.map((li) => text(li.querySelector('.gm-sound-name'))), ['БойФайл пропал: уберите дорожку или верните файл', 'Дождь в лесу1:00', 'ФайлФайл пропал: уберите дорожку или верните файл']);
  assert.equal(byText(rows[0], 'button', '▶').disabled, true);
  click(byText(rows[0], 'button', '↓'));
  await settle();
  assert.deepEqual(b.socket.requests('sound:list'), [{ items: [{ asset: RAIN.id, ms: 60_000 }, { asset: FIGHT.id, ms: 125_500 }, older], shuffle: false }]);
});
