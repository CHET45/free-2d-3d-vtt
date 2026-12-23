// «Картинки кампании» and «Из загруженных…»: found by who uses them, one in play has no «Убрать», the bin gives back.

import { FakeEvent, dom, byText, click, text } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from 'lit-html';
import { inPlay, matching, mountPictures, pictureChoice, usesText } from './pictures.ts';

const all = (root, q) => [...root.querySelectorAll(q)];
const flush = () => new Promise((r) => setTimeout(r, 0));
const pic = (id, name, uses = [], scene = null) => ({ id, scene, name, url: `/media/${id}`, bytes: 34_000, at: Date.UTC(2026, 11, 3), w: 100, h: 50, uses });
const RIN = pic('a.png', 'портрет.png', [{ what: 'char', name: 'Рин' }, { what: 'copy', name: '' }]);
const OLD = pic('b.png', 'старая.png', [{ what: 'copy', name: '' }]);
const NONE = pic('c.png', 'лишняя.png');
const MAP = pic('map-aaaaaaaa.png', 'map-aaaaaaaa.png', [{ what: 'scene', name: 'Двор' }], 'inn');
const LOOK = { items: [RIN, OLD, NONE, MAP], bin: [], days: 30 };

test('who uses a picture is said in words and can be searched for', () => {
  assert.deepEqual([RIN, OLD, NONE, MAP].map(usesText), ['Персонаж Рин', 'Сейчас нигде. Её помнит резервная копия', 'Нигде не используется', 'Сцена «Двор»']);
  assert.deepEqual([RIN, OLD, NONE, MAP].map(inPlay), [true, false, false, true]);
  assert.deepEqual(matching(LOOK.items, 'рин портрет'), [RIN]);
  assert.deepEqual(matching(LOOK.items, 'двор'), [MAP]);
  assert.equal(matching(LOOK.items, ' ').length, 4);
});

test('a picture in play has no button; another goes to the bin on the second click and comes back', async () => {
  dom.reset();
  const host = document.createElement('div');
  document.body.append(host);
  const asked = [];
  const removed = { ...LOOK, items: [RIN, OLD, MAP], bin: [{ id: NONE.id, scene: null, name: NONE.name, url: '/bin', bytes: 34_000, at: Date.now() }] };
  globalThis.fetch = async (url, o) => {
    asked.push(`${o?.method ?? 'GET'} ${url} ${o?.body ?? ''}`.trim());
    return { ok: true, status: 200, json: async () => (url.endsWith('/remove') ? removed : LOOK) };
  };
  mountPictures(host);
  const block = host.querySelector('details');
  block.open = true;
  block.dispatchEvent(new FakeEvent('toggle'));
  await flush();
  const buttons = all(host, 'button').filter((b) => text(b).includes('Убрать'));
  assert.equal(buttons.length, 2);
  click(buttons[1]);
  assert.equal(asked.length, 1);
  click(buttons[1]);
  await flush();
  assert.equal(asked[1], 'POST /gm/api/pictures/remove {"id":"c.png","scene":null}');
  assert.match(text(host), /Убрано в корзину: лишняя\.png/);
  assert.match(text(host), /Корзина: 1/);
  assert.match(text(host), /Убрать насовсем можно через 30 дней/);
  click(byText(host, 'button', 'Вернуть'));
  await flush();
  assert.equal(asked[2], 'POST /gm/api/pictures/restore {"id":"c.png","scene":null}');
  assert.doesNotMatch(text(host), /Корзина/);
});

test('the choice shows the maps of scenes only to a map, and hands over the one pressed', async () => {
  dom.reset();
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => LOOK });
  const box = document.createElement('div');
  document.body.append(box);
  let open = null;
  const pop = {
    isOpen: (at) => open !== null && open.at === at, close: () => { open = null; }, refresh: () => render(open.draw(), box),
    open: (at, draw) => { open = { at, draw }; render(draw(), box); },
  };
  const choose = pictureChoice({ ctx: { ui: { shell: { pop } } } });
  const at = document.createElement('button');
  const picked = [];
  choose(at, (p) => picked.push(p));
  assert.match(text(box), /Загружаю список/);
  await flush();
  assert.equal(all(box, 'img').length, 3);
  click(byText(box, 'button', 'портрет.png'));
  assert.deepEqual(picked, [RIN]);
  assert.equal(open, null);
  choose(at, (p) => picked.push(p), true);
  await flush();
  assert.equal(all(box, 'img').length, 4);
  // every map is a `map.webp`: the name of the scene tells them apart
  assert.deepEqual(all(box, 'span').map(text), ['Двор', 'портрет.png', 'старая.png', 'лишняя.png']);
});
