// The section «Библиотека» on the bench: the list with a broken file, search, removal, «Обновить», the quick forms'
// requests, «Модель…», and placing an item from it with two clicks.

import { byText, click, dom, text, type } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import * as THREE from 'three';
import { settle, snapshot, tableBench } from '../../table/ui/bench.mjs';

const { itemInit, brokenLine, mountLibrarySection } = await import('./library.ts');
const { parseMetres, parseQuickObject, parseQuickPicture, parseQuickZone } = await import('./quick.ts');
const { setObjectsHidden, placeObject } = await import('./place.ts');
const { itemCards } = await import('./traits/index.ts');

const LOOK = { body: 'flat', pattern: 'sigil', fill: 0.25, edge: 0.9, motion: 'spin' };
const item = (id, group, name, over = {}) => ({
  id, group, name, note: '', body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#a07a4a' }] } },
  hp: 0, tough: 0, solid: true, walk: false, shatter: false, hidden: false, aura: null, rounds: null, ...over,
});
const CRATE = item('crate', 'Улица', 'Ящик', { note: 'Деревянный', hp: 15, tough: 2, shatter: true });
const BARREL = item('barrel', 'Улица', 'Бочка');
const LOCKER = item('locker', 'Школа', 'Шкафчик');
const TRAP = item('trap-sigil', 'Ловушки', 'Печать-ловушка', {
  body: { kind: 'zone', area: { shape: 'circle', r: 1.5 }, h: 0, look: LOOK, color: '#c03030' }, solid: false, hidden: true, rounds: 3,
});
const BROKEN = { path: '/body', code: 'type', msg: 'broken.json: тело должно быть объектом', level: 'error' };

function bench(o = {}) {
  const b = tableBench({ role: 'gm', name: 'Ведущий' });
  const ctx = b.app.ctx;
  let mode = null;
  ctx.input.enter = (m) => {
    if (mode) mode.exit?.('replaced');
    mode = m;
  };
  ctx.input.leave = (id) => {
    if (mode?.id !== id) return;
    const m = mode;
    mode = null;
    m.exit?.('leave');
  };
  ctx.input.mode = () => mode?.id ?? null;
  ctx.scene = new THREE.Scene();
  ctx.pickGround = (x, y) => new THREE.Vector3(x, 0, y);
  ctx.addFrame = () => () => {};
  b.connect(snapshot({ you: { role: 'gm', name: 'Ведущий' } }));
  let deleted = null;
  let listing = { items: o.items ?? [LOCKER, CRATE, BARREL, TRAP], issues: o.issues ?? [BROKEN] };
  b.socket.answer('object:lib', (req) => {
    if (req.op.kind === 'remove') {
      const gone = listing.items.find((i) => i.id === req.op.id);
      listing = { ...listing, items: listing.items.filter((i) => i !== gone), removed: [{ id: gone.id, copy: '20261225-101010.deleted.json', name: gone.name, at: 1_766_000_000_000 }] };
      deleted = gone;
    }
    if (req.op.kind === 'restore') listing = { ...listing, items: [...listing.items, deleted], removed: [] };
    return { ok: true, ...listing };
  });
  let made = 0;
  b.socket.answer('object:set', () => ({ ok: true, ids: [`o${++made}`] }));
  b.socket.answer('asset:list', () => ({ ok: true, items: o.assets ?? [] }));
  const layer = {
    ghost: () => ({ object: new THREE.Group(), dispose() {} }),
    select() {},
    selected: () => null,
  };
  const host = document.createElement('div');
  document.body.appendChild(host);
  const view = mountLibrarySection(host, b.table, { place: (init) => void placeObject(b.table, layer, init), badges: itemCards });
  const scene = async (x, y, shift = false) => {
    mode.click({ id: 1, x, y, button: 0, buttons: 0, mouse: true, alt: false, shift, ctrl: false, t: 0 });
    await settle();
  };
  const added = () => b.socket.requests('object:set').filter((r) => r.op.kind === 'add').map((r) => r.op.items[0]);
  return { ...b, host, view, layer, scene, added, mode: () => mode };
}

const button = (root, label) => byText(root, 'button', label);

beforeEach(() => {
  dom.reset();
  setObjectsHidden(false);
});

test('the list asks the server, shows the items under their groups and a broken file', async () => {
  const b = bench();
  await settle();
  assert.deepEqual(b.socket.requests('object:lib'), [{ op: { kind: 'list' } }]);
  const groups = b.host.querySelectorAll('.gm-group-title').map(text);
  assert.deepEqual(groups, ['Школа', 'Улица', 'Ловушки']);
  assert.deepEqual(b.host.querySelectorAll('.objlib-place').map(text), ['Шкафчик', 'Ящик', 'Бочка', 'Печать-ловушка']);
  assert.ok(text(b.host).includes('Не читается: broken.json — тело должно быть объектом'));
});

test('a broken file reads as its name and its reason', () => {
  assert.equal(brokenLine(BROKEN), 'Не читается: broken.json — тело должно быть объектом');
  assert.equal(brokenLine({ ...BROKEN, msg: 'без имени файла' }), 'Не читается: без имени файла');
});

test('an empty folder says so', async () => {
  const b = bench({ items: [], issues: [] });
  await settle();
  assert.ok(text(b.host).includes('В папке campaign/library пока нет файлов'));
});

test('the search keeps the items whose name or group matches', async () => {
  const b = bench();
  await settle();
  type(b.host.querySelector('.objlib-search'), 'бочк');
  await settle();
  assert.deepEqual(b.host.querySelectorAll('.objlib-place').map(text), ['Бочка']);
  assert.equal(b.host.querySelector('.objlib-search').getAttribute('placeholder'), 'Найти в библиотеке');
  type(b.host.querySelector('.objlib-search'), 'школа');
  await settle();
  assert.deepEqual(b.host.querySelectorAll('.objlib-place').map(text), ['Шкафчик']);
});

test('«Обновить» lists the folder again', async () => {
  const b = bench();
  await settle();
  click(button(b.host, 'Обновить'));
  await settle();
  assert.equal(b.socket.requests('object:lib').length, 2);
});

test('a server too busy to answer in time is asked once more before the GM hears of it', async () => {
  const b = bench();
  await settle();
  const toasts = [];
  b.table.toast = (x) => toasts.push(x);
  let late = 1;
  b.socket.answer('object:lib', () => (late-- > 0 ? { ok: false, code: 'timeout' } : { ok: true, items: [CRATE], issues: [] }));
  click(button(b.host, 'Обновить'));
  await settle();
  assert.deepEqual(b.host.querySelectorAll('.objlib-place').map(text), ['Ящик']);
  assert.deepEqual(toasts, []);
  late = 5;
  click(button(b.host, 'Обновить'));
  await settle();
  assert.equal(b.socket.requests('object:lib').length, 5, 'two tries, no more');
  assert.equal(toasts.length, 1);
});

test('opening the section again lists the folder again', async () => {
  const b = bench();
  await settle();
  b.view.refresh();
  await settle();
  assert.equal(b.socket.requests('object:lib').length, 2);
});

test('a prepared object is on the scene after two clicks, with its copied body and sheet and `tpl`', async () => {
  const b = bench();
  await settle();
  click(button(b.host, 'Ящик'));
  assert.equal(b.mode().id, 'place-object');
  await b.scene(2, 3);
  assert.deepEqual(b.added(), [{
    body: CRATE.body, tpl: 'crate', name: 'Ящик', note: 'Деревянный', solid: true, walk: false,
    traits: { hp: { cur: 15, max: 15, tough: 2, at0: 'break' } }, p: [2, 0, 3], ry: 0, hidden: false,
  }]);
  assert.equal(b.mode(), null);
});

test('placing an item again with Shift sends it again', async () => {
  const b = bench();
  await settle();
  click(button(b.host, 'Бочка'));
  await b.scene(1, 1, true);
  await b.scene(2, 2);
  assert.deepEqual(b.added().map((i) => [i.tpl, i.p]), [['barrel', [1, 0, 1]], ['barrel', [2, 0, 2]]]);
});

test('placing is hidden when «Скрытно» is ticked in the section', async () => {
  const b = bench();
  await settle();
  const box = b.host.querySelector('.objlib-hidden input');
  box.checked = true;
  box.dispatchEvent(new Event('change', { bubbles: true }));
  click(button(b.host, 'Бочка'));
  await b.scene(1, 1);
  assert.equal(b.added()[0].hidden, true);
});

test('an item whose file says hidden is placed hidden with the tick off', async () => {
  const b = bench();
  await settle();
  click(button(b.host, 'Печать-ловушка'));
  await b.scene(1, 1);
  const sent = b.added()[0];
  assert.equal(sent.hidden, true);
  assert.deepEqual(sent.traits.lasting, { left: 3, of: 3 });
});

test('the door and the behaviours of an item go with the new object, copied', () => {
  const DOOR = item('door', 'Школа', 'Дверь', {
    mech: { kind: 'door', hinge: [-0.45, 0], angle: 1.571 }, traits: { control: { who: 'party', may: ['operate'] } },
  });
  const init = itemInit(DOOR);
  assert.deepEqual(init.traits.door, { hinge: [-0.45, 0], angle: 1.571, state: { v: 'closed', from: 'closed', since: 0 } });
  assert.deepEqual(init.traits.control, DOOR.traits.control);
  assert.notEqual(init.traits.control, DOOR.traits.control);
  assert.deepEqual(Object.keys(itemInit(CRATE).traits), ['hp'], 'an item without a door or behaviours gets only its hit points');
});

test('an item becomes the sheet of a new object', () => {
  assert.deepEqual(itemInit(TRAP), {
    body: TRAP.body, tpl: 'trap-sigil', name: 'Печать-ловушка', note: '', solid: false, walk: false,
    traits: { lasting: { left: 3, of: 3 } }, hidden: true,
  });
});

// ── the items for abilities and the marks of behaviours ──

const KNIFE = item('knife', 'Созидание · Оружие', 'Нож', { cost: 1 });
const ROPE = item('rope', 'Созидание · Быт', 'Верёвка', { cost: 0 });
const SPARE = item('spare', 'Запас', 'Запасной нож', { cost: 2 });

test('the items for abilities lie folded in «Для способностей»; the toggle opens them by their groups and is kept', async () => {
  localStorage.clear();
  const b = bench({ items: [LOCKER, KNIFE, CRATE, ROPE, SPARE], issues: [] });
  await settle();
  const titles = () => b.host.querySelectorAll('.gm-group-title').map(text);
  const places = () => b.host.querySelectorAll('.objlib-place').map(text);
  assert.deepEqual(titles(), ['Школа', 'Улица', 'Для способностей']);
  assert.deepEqual(places(), ['Шкафчик', 'Ящик']);
  const toggle = b.host.querySelector('.objlib-abilities-toggle');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.ok(text(toggle).includes('3'), 'the toggle tells how many lie under it');
  click(toggle);
  await settle();
  assert.deepEqual(titles(), ['Школа', 'Улица', 'Для способностей', 'Созидание · Оружие', 'Созидание · Быт', 'Запас']);
  assert.deepEqual(places(), ['Шкафчик', 'Ящик', 'Нож · 2 ПЭ', 'Верёвка · 1 ПЭ', 'Запасной нож · 3 ПЭ']);
  b.view.dispose();
  const again = bench({ items: [LOCKER, KNIFE], issues: [] });
  await settle();
  assert.equal(again.host.querySelector('.objlib-abilities-toggle').getAttribute('aria-expanded'), 'true', 'the page keeps it open');
  localStorage.clear();
});

test('a search finds the items for abilities with the group folded', async () => {
  localStorage.clear();
  const b = bench({ items: [LOCKER, KNIFE, CRATE], issues: [] });
  await settle();
  type(b.host.querySelector('.objlib-search'), 'нож');
  await settle();
  assert.deepEqual(b.host.querySelectorAll('.objlib-place').map(text), ['Нож · 2 ПЭ']);
});

test('an item shows the marks of the behaviours it gives', async () => {
  const DOOR = item('door', 'Школа', 'Дверь', {
    hp: 10, mech: { kind: 'door', hinge: [-0.45, 0], angle: 1.571 }, traits: { control: { who: 'party', may: ['operate'] }, container: { inside: '' } },
  });
  const b = bench({ items: [DOOR, BARREL, TRAP], issues: [] });
  await settle();
  const marks = (name) => b.host.querySelectorAll('.objlib-row').find((r) => text(r).includes(name))
    .querySelectorAll('.objlib-badge').map((el) => el.getAttribute('title'));
  assert.deepEqual(marks('Дверь'), ['Хиты', 'Дверь', 'Управление игроков', 'Тайник']);
  assert.deepEqual(marks('Бочка'), []);
  assert.deepEqual(marks('Печать-ловушка'), ['Раунды']);
});

test('«⋯ → Удалить из библиотеки», then «Удалить?», removes the file and shows the folder as it is', async () => {
  const b = bench();
  await settle();
  const row = b.host.querySelectorAll('.objlib-row').find((r) => text(r).includes('Бочка'));
  click(row.querySelector('.gm-more'));
  await settle();
  const remove = button(b.host, 'Удалить из библиотеки');
  assert.ok(text(remove).includes('Удалить?'));
  click(remove);
  click(remove);
  await settle();
  assert.deepEqual(b.socket.requests('object:lib').at(-1), { op: { kind: 'remove', id: 'barrel' } });
  assert.deepEqual(b.host.querySelectorAll('.objlib-place').map(text), ['Шкафчик', 'Ящик', 'Печать-ловушка']);
});

test('what was removed waits under «Удалённые» and comes back with «Вернуть»', async () => {
  const b = bench();
  await settle();
  assert.equal(b.host.querySelector('.gm-removed'), null);
  const row = b.host.querySelectorAll('.objlib-row').find((r) => text(r).includes('Бочка'));
  click(row.querySelector('.gm-more'));
  await settle();
  const remove = button(b.host, 'Удалить из библиотеки');
  click(remove);
  click(remove);
  await settle();
  const list = b.host.querySelector('.gm-removed');
  assert.match(text(list), /Удалённые: 1/);
  assert.match(text(list), /Бочка/);
  click(button(list, 'Вернуть'));
  await settle();
  assert.deepEqual(b.socket.requests('object:lib').at(-1), { op: { kind: 'restore', id: 'barrel', copy: '20261225-101010.deleted.json' } });
  assert.equal(b.host.querySelector('.gm-removed'), null);
  assert.ok(b.host.querySelectorAll('.objlib-place').map(text).includes('Бочка'));
});

test('Escape closes an open «⋯» first', async () => {
  const b = bench();
  await settle();
  click(b.host.querySelector('.objlib-row .gm-more'));
  await settle();
  assert.ok(b.host.querySelector('.gm-menu'));
  assert.equal(b.app.key('Escape'), true);
  await settle();
  assert.equal(b.host.querySelector('.gm-menu'), null);
  assert.equal(b.app.key('Escape'), false);
});

test('a quick object is read from its form: a box, a pillar, a slab', () => {
  const raw = { name: '', form: 'box', w: '1,5', h: '', d: '0.8', r: '', hp: '12', color: '#ff0000' };
  assert.deepEqual(parseQuickObject(raw), {
    body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1.5, 1, 0.8], at: [0, 0, 0], color: '#ff0000' }] } },
    name: 'Ящик', solid: true, walk: false, traits: { hp: { cur: 12, max: 12, tough: 0, at0: 'break' } },
  });
  const pillar = parseQuickObject({ ...raw, name: 'Колонна', form: 'pillar', r: '0,4', h: '3', hp: '' });
  assert.deepEqual(pillar.body.shape.parts, [{ kind: 'cyl', r: 0.4, h: 3, at: [0, 0, 0], color: '#ff0000' }]);
  assert.deepEqual(pillar.traits, {});
  const slab = parseQuickObject({ ...raw, form: 'slab', w: '', h: '', d: '', hp: '' });
  assert.deepEqual(slab.body.shape.parts[0].size, [2, 0.2, 2]);
  assert.equal(slab.walk, true);
  assert.deepEqual(parseQuickObject({ ...raw, w: 'широкий' }), { bad: 'w' });
  assert.deepEqual(parseQuickObject({ ...raw, hp: 'много' }), { bad: 'hp' });
  assert.deepEqual(parseQuickObject({ ...raw, h: '50' }), { bad: 'h' });
});

test('a quick zone is read from its form', () => {
  const raw = { name: 'Проклятая слизь', body: 'flat', pattern: 'pool', motion: 'pulse', shape: 'circle', r: '2', len: '', w: '', h: '', rounds: '', solid: false, color: '#8a2be2' };
  assert.deepEqual(parseQuickZone(raw), {
    body: { kind: 'zone', area: { shape: 'circle', r: 2 }, h: 2, look: { body: 'flat', pattern: 'pool', fill: 0.4, edge: 0.85, motion: 'pulse' }, color: '#8a2be2' },
    name: 'Проклятая слизь', solid: false, traits: {},
  });
  const wall = parseQuickZone({ ...raw, body: 'wall', shape: 'rect', len: '4', w: '0,3', h: '3', rounds: '5', solid: true });
  assert.deepEqual(wall.body.area, { shape: 'rect', len: 4, w: 0.3 });
  assert.deepEqual(wall.traits.lasting, { left: 5, of: 5 });
  assert.equal(wall.solid, true);
  assert.deepEqual(parseQuickZone({ ...raw, r: '0' }), { bad: 'r' });
  assert.deepEqual(parseQuickZone({ ...raw, rounds: 'два' }), { bad: 'rounds' });
  // whole numbers are kept inside their range, as every number field of the GM's panels does
  assert.equal(parseQuickZone({ ...raw, rounds: '100' }).traits.lasting.left, 100);
  assert.equal(parseQuickZone({ ...raw, rounds: '1000' }).traits.lasting.left, 999);
  assert.equal(parseMetres('', 3, [0, 5]), 3);
  assert.equal(parseMetres('1,25', 3, [0, 5]), 1.25);
  assert.equal(parseMetres('-1', 3, [0, 5]), undefined);
});

test('«Быстрый объект», «Поставить» and a click send the box typed', async () => {
  const b = bench();
  await settle();
  click(button(b.host, 'Быстрый объект'));
  await settle();
  const form = b.host.querySelector('.objlib-quick-object');
  type(form.querySelector('[name="qo-name"]'), 'Коробка');
  type(form.querySelector('[name="qo-w"]'), '2');
  type(form.querySelector('[name="qo-hp"]'), '5');
  form.dispatchEvent(new Event('submit', { bubbles: true }));
  assert.equal(b.mode().id, 'place-object');
  await b.scene(4, 4);
  const sent = b.added()[0];
  assert.equal(sent.name, 'Коробка');
  assert.deepEqual(sent.body.shape.parts[0].size, [2, 1, 1]);
  assert.equal(sent.traits.hp.max, 5);
  assert.deepEqual(sent.p, [4, 0, 4]);
});

test('«Столб» in the quick object asks for a radius', async () => {
  const b = bench();
  await settle();
  click(button(b.host, 'Быстрый объект'));
  await settle();
  click(button(b.host, 'Столб'));
  await settle();
  const form = b.host.querySelector('.objlib-quick-object');
  assert.ok(form.querySelector('[name="qo-r"]'));
  assert.equal(form.querySelector('[name="qo-w"]'), null);
  form.dispatchEvent(new Event('submit', { bubbles: true }));
  await b.scene(1, 1);
  assert.equal(b.added()[0].body.shape.parts[0].kind, 'cyl');
});

test('a quick object that cannot be read places nothing and marks the field', async () => {
  const b = bench();
  await settle();
  click(button(b.host, 'Быстрый объект'));
  await settle();
  const form = b.host.querySelector('.objlib-quick-object');
  type(form.querySelector('[name="qo-h"]'), 'высокий');
  form.dispatchEvent(new Event('submit', { bubbles: true }));
  await settle();
  assert.equal(b.mode(), null);
  assert.equal(form.querySelector('[name="qo-h"]').getAttribute('aria-invalid'), 'true');
});

test('«Быстрая зона», «Поставить» and a click send the zone typed', async () => {
  const b = bench();
  await settle();
  click(button(b.host, 'Быстрая зона'));
  await settle();
  const form = b.host.querySelector('.objlib-quick-zone');
  assert.deepEqual(form.querySelectorAll('[name="qz-pattern"] option').map(text),
    ['Без рисунка', 'Печать', 'Трещины', 'Рябь', 'Сетка', 'Руны', 'Пламя', 'Лужа', 'Соты', 'Вуаль']);
  type(form.querySelector('[name="qz-name"]'), 'Проклятая слизь');
  form.querySelector('[name="qz-pattern"]').value = 'pool';
  type(form.querySelector('[name="qz-r"]'), '2,5');
  type(form.querySelector('[name="qz-rounds"]'), '3');
  form.dispatchEvent(new Event('submit', { bubbles: true }));
  await b.scene(5, 5);
  const sent = b.added()[0];
  assert.equal(sent.name, 'Проклятая слизь');
  assert.equal(sent.body.look.pattern, 'pool');
  assert.deepEqual(sent.body.area, { shape: 'circle', r: 2.5 });
  assert.deepEqual(sent.traits.lasting, { left: 3, of: 3 });
});

test('«Модель…» lists the uploaded models by file name and places one at the height typed', async () => {
  const b = bench({
    assets: [
      { id: 'a1', kind: 'model', bytes: 100, name: 'car.glb' },
      { id: 'a2', kind: 'image', bytes: 100, name: 'map.png' },
    ],
  });
  await settle();
  click(button(b.host, 'Модель…'));
  await settle();
  assert.deepEqual(b.socket.requests('asset:list'), [{}]);
  assert.ok(text(b.host).includes('Загруженные модели'));
  assert.deepEqual(b.host.querySelectorAll('.objlib-models button').map(text), ['car.glb']);
  type(b.host.querySelector('[name="qm-height"]'), '1,5');
  click(button(b.host, 'car.glb'));
  await b.scene(3, 3);
  const sent = b.added()[0];
  assert.equal(sent.name, 'car');
  assert.deepEqual(sent.body, { kind: 'shape', shape: { kind: 'model', asset: 'a1', yaw: 0, height: 1.5, color: '#8a8378' } });
});

test('«Модель…» without models says where to put one', async () => {
  const b = bench();
  await settle();
  click(button(b.host, 'Модель…'));
  await settle();
  assert.ok(text(b.host).includes('Загруженных моделей нет. Положите файл .glb в папку campaign/inbox'));
  assert.ok(text(b.host).includes('Загрузить файл…'));
});

test('after dispose the section is empty', async () => {
  const b = bench();
  await settle();
  b.view.dispose();
  assert.equal(b.host.querySelector('.objlib'), null);
});

test('a quick picture is a flat thing in the proportions of its file, in nobody\'s way', () => {
  const picture = { id: 'p.webp', w: 1000, h: 500 };
  const q = parseQuickPicture({ name: ' Стол ', w: '2', card: false, picture });
  assert.equal(q.name, 'Стол');
  assert.equal(q.solid, false);
  assert.deepEqual(q.body.shape.parts[0].size, [2, 0.05, 1]);
  assert.deepEqual(q.traits, { picture: { top: 'p.webp' } });
  assert.deepEqual(parseQuickPicture({ name: '', w: '', card: true, picture }).traits, { picture: { top: 'p.webp', card: 'p.webp' } });
  assert.deepEqual(parseQuickPicture({ name: '', w: 'много', card: false, picture }), { bad: 'w' });
  assert.deepEqual(parseQuickPicture({ name: '', w: '90', card: false, picture: { ...picture, w: 100, h: 900 } }), { bad: 'w' }, 'too long the other way');
});
