// The section «На сцене» on the real store over a fake socket: the groups and their folds, the chips, orphans by key
// and by frame, the hit-point field of a row, the search and the labels with a number.

import { byText, click, dom, press, text, type } from '../../table/ui/fake-html.mjs';
import { fakeApp, gm, settle, snapshot, storeBench, token } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import { addedV2, patchedV2, viewV2 } from '../../table/objects/view-kit.mjs';

/** The patch of «Хиты» a page sends: the whole behaviour. */
const hpSet = (cur, max, { tough = 0, at0 = 'break' } = {}) => ({ traits: { hp: { cur, max, tough, at0 } } });

const stubs = { settles: [] };
globalThis.rowsStubs = stubs;
const STUBS = {
  break: `export const sendBreak = async (table, layer, id) => ({ ok: true, ids: [id] });
    export const settleLoose = async (table, layer, near) => { globalThis.rowsStubs.settles.push(near); };
    export const debrisOn = () => false;
    export const setDebris = () => {};`,
  place: 'export const placeObject = async () => null;',
  library: 'export const mountLibrarySection = (host) => ({ host, refresh() {}, dispose() {} });',
  casts: 'export const mountRecentCasts = (host) => ({ host, refresh() {}, dispose() {} });',
  move: 'export const startMoving = () => ({ dispose() {} });',
  notices: 'export const startNotices = () => ({ dispose() {} });',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const m = /^\.\/(break|place|library|casts|move|notices)\.ts$/.exec(specifier);
    if (m && /\/engine\/gm\/objects\/[^/]+$/.test(context.parentURL ?? '')) {
      return { url: `data:text/javascript,${encodeURIComponent(STUBS[m[1]])}`, format: 'module', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { GROUPS, groupOf, mountSceneSection, objectCount, rowChips } = await import('./rows.ts');
const { createObjectsCtx } = await import('./card-gm.ts');
const { ensure } = await import('./tab.ts');

beforeEach(() => {
  dom.reset();
  stubs.settles.length = 0;
});

// fake elements are cyclic: compare them with === only

const BOX = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#8a6d4b' }] } };
const MODEL = { kind: 'shape', shape: { kind: 'model', asset: 'a1b2c3d4e5f6a7b8', yaw: 0, height: 1, color: '#888888' } };
const ZONE = { kind: 'zone', area: { shape: 'circle', r: 1.5 }, h: 1, look: { body: 'flat', pattern: 'plain', fill: 0.4, edge: 0.8, motion: 'still' }, color: '#ff6600' };
const gmObject = (id, body, over = {}) => viewV2({
  view: 'gm', rev: 1, wear: 0,
  id, body, tpl: null, base: null, name: id, note: '', gmNotes: '', p: [0, 0, 0], ry: 0, s: 1,
  hidden: false, gone: false, solid: true, walk: false, hp: 0, hpMax: 0, tough: 0, shatter: false,
  aura: null, wreck: null, rounds: null, by: '', ability: null, cast: null, since: 1,
  ...over,
});
const piece = (key, kind, name = key) => ({ key, kind, def: { name, note: '', solid: true, walk: false }, level: 'ground' });

function fakePieces(list, rooms) {
  const byKey = new Map(list.map((p) => [p.key, p]));
  return {
    list: () => list,
    get: (key) => byKey.get(key),
    rooms: () => rooms,
    fits(key, body) {
      if (!byKey.has(key)) return false;
      if (body.kind !== 'piece' || !body.frame) return true;
      const s = rooms.flatMap((r) => r.sides).find((x) => x.key === key);
      return !!s && s.frame.every((v, i) => Math.abs(v - body.frame[i]) < 0.05);
    },
  };
}

function fakeLayer() {
  const l = {
    sel: null,
    feet: new Map(),
    boxes: new Map(),
    focused: [],
    listeners: new Set(),
    selected: () => l.sel,
    select(id) {
      l.sel = id;
      for (const fn of l.listeners) fn(id);
    },
    onSelect(fn) {
      l.listeners.add(fn);
      return () => l.listeners.delete(fn);
    },
    boxOf: (id) => l.boxes.get(id) ?? null,
    footprint: (id) => l.feet.get(id) ?? [],
    focus: (id) => l.focused.push(id),
    setExtra() {},
  };
  return l;
}

function bench({ objects = [], pieces = [], rooms = [], sheets = {}, tokens = [], chars = [], turn = null } = {}) {
  const b = storeBench({ role: 'gm', name: '' });
  const app = fakeApp();
  app.ctx.pieces = fakePieces(pieces, rooms);
  b.table.ctx = app.ctx;
  const s = snapshot({ you: { role: 'gm', name: '' }, tokens, chars });
  s.table.env = { block: true, undo: null, redo: null, objects };
  if (turn) s.table.turn = turn;
  b.connect(s);
  b.socket.answer('object:set', ({ op }) => {
    if (op.kind === 'add') {
      const made = op.items.map((i) => gmObject(i.id, i.body, i));
      b.socket.fire('delta', { objects: made });
      return { ok: true, ids: made.map((o) => o.id) };
    }
    if (op.kind === 'patch') {
      const o = b.store.object(op.id);
      b.socket.fire('delta', { objects: [patchedV2(o, op.set)] });
    }
    return { ok: true, ids: [] };
  });
  const layer = fakeLayer();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const ctx = createObjectsCtx({ table: b.table, layer, sheets, ensure: (x) => ensure(b.table, sheets, x), refresh: () => view.refresh() });
  const view = mountSceneSection(host, ctx, { visible: () => true });
  dom.flush();
  return { ...b, app, layer, ctx, host, view };
}

const ops = (b) => b.socket.requests('object:set').map((r) => r.op);
const group = (b, id) => b.host.querySelector(`[data-group=${id}]`);
const names = (el) => (el ? el.querySelectorAll('.og-name').map((n) => text(n)) : []);
const rowOf = (b, id) => b.host.querySelector(`li[data-object=${id}]`);
const enter = async (input, value) => {
  type(input, value);
  press(input, 'Enter');
  await settle();
};

// ── pure parts ────────────────────────────────────────────────────────────────

test('the labels with a number take the noun by the number', () => {
  assert.equal(objectCount(1), '1 объект');
  assert.equal(objectCount(2), '2 объекта');
  assert.equal(objectCount(5), '5 объектов');
  assert.equal(objectCount(21), '21 объект');
  assert.equal(objectCount(12), '12 объектов');
});

test('a row goes to its group: orphans and removed pieces first, then by kind', () => {
  assert.deepEqual(GROUPS.map((g) => g.title), ['Поставленные', 'Зоны', 'Из файла сцены', 'Стены и полы', 'Убрано со сцены', 'Нет в файле сцены']);
  const r = (kind, over = {}) => ({ kind, orphan: false, gone: false, ...over });
  assert.equal(groupOf(r('placed')), 'placed');
  assert.equal(groupOf(r('zone')), 'zones');
  assert.equal(groupOf(r('thing')), 'file');
  assert.equal(groupOf(r('wall')), 'walls');
  assert.equal(groupOf(r('floor')), 'walls');
  assert.equal(groupOf(r('thing', { gone: true })), 'gone');
  assert.equal(groupOf(r('wall', { gone: true, orphan: true })), 'orphans');
});

test('the chips of a row: its own, then the ones its behaviours give', () => {
  const r = { hidden: true, wear: 1, destroyed: false };
  const texts = (chips) => chips.map((c) => c.text);
  assert.deepEqual(texts(rowChips(r, { modelMissing: true, standing: ['Рин', 'Кен'] })),
    ['скрыт', 'Повреждено', 'модель не найдена', 'на нём стоят: Рин, Кен']);
  assert.deepEqual(texts(rowChips({ hidden: false, wear: 2, destroyed: true }, { modelMissing: false, standing: [] })), ['Разрушено']);
  const traits = [{ text: 'игрокам: партия', secret: false }, { text: 'тайник', secret: true }];
  assert.deepEqual(rowChips({ hidden: true, wear: 0, destroyed: false }, { modelMissing: false, standing: [], traits }),
    [{ text: 'скрыт', secret: false }, ...traits]);
});

// ── the section ───────────────────────────────────────────────────────────────

const SCENE = () => ({
  objects: [
    gmObject('crate', BOX, { name: 'Ящик', hp: 20, hpMax: 20, hidden: true, wear: 1 }),
    gmObject('fire', ZONE, { name: 'Пламя' }),
    gmObject('locker', { kind: 'piece' }, { name: 'Шкафчик', gone: true }),
    gmObject('lost', { kind: 'piece' }, { name: 'Старый шкаф' }),
    gmObject('hall-wall-1', { kind: 'piece', frame: [0, 0, 0] }, { name: 'Сдвинутая стена' }),
  ],
  pieces: [piece('locker', 'thing'), piece('desk', 'thing', 'Парта'), piece('hall-wall-0', 'wall', 'Стена 1'), piece('hall-wall-1', 'wall', 'Стена 2'), piece('hall-floor', 'floor', 'Пол')],
  rooms: [{ id: 'hall', sides: [{ key: 'hall-wall-0', frame: [0, 0, 0] }, { key: 'hall-wall-1', frame: [4, 0, 1.571] }], floor: null }],
});

test('the groups of the scene, with orphans by key and by frame; «Стены и полы» starts folded', () => {
  const b = bench(SCENE());
  assert.deepEqual(names(group(b, 'placed')), ['Ящик']);
  assert.deepEqual(names(group(b, 'zones')), ['Пламя']);
  assert.deepEqual(names(group(b, 'file')), ['Парта']);
  assert.deepEqual(names(group(b, 'gone')), ['Шкафчик']);
  assert.deepEqual(names(group(b, 'orphans')), ['Старый шкаф', 'Сдвинутая стена']);
  const walls = group(b, 'walls');
  assert.equal(walls.querySelector('.og-group-head').getAttribute('aria-expanded'), 'false');
  assert.deepEqual(names(walls), []);
  click(walls.querySelector('.og-group-head'));
  dom.flush();
  assert.deepEqual(names(group(b, 'walls')), ['Стена 1', 'Пол']);
  assert.equal(text(b.host.querySelector('.og-count')), '8 объектов');
});

test('the chips show in the row; a floor has no eye', () => {
  const b = bench(SCENE());
  assert.deepEqual(rowOf(b, 'crate').querySelectorAll('.gm-lchip').map((c) => text(c)), ['скрыт', 'Повреждено']);
  assert.equal(rowOf(b, 'crate').querySelector('.gm-eye').getAttribute('title'), 'Показать игрокам');
  click(group(b, 'walls').querySelector('.og-group-head'));
  dom.flush();
  assert.equal(rowOf(b, 'hall-floor').querySelector('.gm-eye'), null);
  assert.ok(rowOf(b, 'hall-wall-0').querySelector('.gm-eye'));
});

test('a stash and a trap show as chips of their own look; a sprung trap says so', () => {
  const b = bench({ objects: [
    gmObject('chest', BOX, { name: 'Сундук', traits: { container: { inside: 'монеты' }, trap: { armed: true, note: '' } } }),
    gmObject('plate', ZONE, { name: 'Плита', traits: { trap: { armed: false, note: 'Сл 13' } } }),
  ] });
  const chips = (id) => rowOf(b, id).querySelectorAll('.gm-lchip').map((c) => [text(c), c.classList.contains('og-chip-secret')]);
  assert.deepEqual(chips('chest'), [['тайник', true], ['ловушка', true]]);
  assert.deepEqual(chips('plate'), [['ловушка сработала', true]]);
});

test('a door says when it is open or locked, players their move, a zone its rounds; a closed door and an endless zone say nothing', () => {
  const DOOR = { kind: 'door', hinge: [-0.5, 0], angle: 1.571 };
  const b = bench({ objects: [
    gmObject('door', BOX, { name: 'Дверь', mech: DOOR, state: { v: 'locked', from: 'locked', since: 1 }, traits: { control: { who: 'party', may: ['operate'] } } }),
    gmObject('shut', BOX, { name: 'Закрытая', mech: DOOR, state: { v: 'closed', from: 'closed', since: 1 } }),
    gmObject('fire', ZONE, { name: 'Пламя', rounds: { left: 2, of: 3 } }),
    gmObject('fog', ZONE, { name: 'Туман' }),
  ] });
  const chips = (id) => rowOf(b, id).querySelectorAll('.gm-lchip').map((c) => [text(c), c.classList.contains('og-chip-secret')]);
  assert.deepEqual(chips('door'), [['заперта', false], ['игрокам: партия', false]]);
  assert.deepEqual(chips('shut'), []);
  assert.deepEqual(chips('fire'), [['2 из 3 р.', false]]);
  assert.deepEqual(chips('fog'), []);
});

test('a model the asset index lost and the figurines standing on top', () => {
  const b = bench({
    objects: [gmObject('car', MODEL, { name: 'Машина' }), gmObject('table', BOX, { name: 'Стол', walk: true })],
    tokens: [token('t1', 'rin', { p: [0.2, 0.9, 0.1] }), token('t2', 'ken', { p: [3, 0, 3] })],
    chars: [gm('rin', 'Рин'), gm('ken', 'Кен')],
  });
  b.layer.feet.set('table', [{ kind: 'box', c: [0, 0], half: [0.6, 0.4], ry: 0, y0: 0, y1: 0.9, id: 'table', walk: true }]);
  b.ctx.assets = new Set(['ffffffffffffffff']);
  b.view.refresh();
  dom.flush();
  assert.deepEqual(rowOf(b, 'car').querySelectorAll('.gm-lchip').map((c) => text(c)), ['модель не найдена']);
  assert.deepEqual(rowOf(b, 'table').querySelectorAll('.gm-lchip').map((c) => text(c)), ['на нём стоят: Рин']);
});

test('the hit-point field of a row reads by readVital and keeps the focus after Enter', async () => {
  const b = bench({ objects: [gmObject('crate', BOX, { name: 'Ящик', hp: 20, hpMax: 20, tough: 5 })] });
  const row = rowOf(b, 'crate');
  assert.match(text(row), /прочность 5/);
  const input = row.querySelector('input[data-hp]');
  assert.equal(input.getAttribute('aria-label'), 'Хиты: Ящик');
  await enter(input, '-7');
  assert.deepEqual(ops(b), [{ kind: 'patch', id: 'crate', set: hpSet(13, 20, { tough: 5, at0: 'stay' }) }]);
  assert.equal(document.activeElement === input, true);
  assert.equal(input.value, '13');
});

test('a thing without hit points has no hit-point field in its row', () => {
  const b = bench({ objects: [gmObject('stool', BOX, { name: 'Табурет' }), gmObject('crate', BOX, { name: 'Ящик', hp: 20, hpMax: 20 })] });
  assert.equal(rowOf(b, 'stool').querySelector('input[data-hp]'), null);
  assert.equal(rowOf(b, 'stool').querySelector('.og-row-hp'), null);
  assert.ok(rowOf(b, 'crate').querySelector('input[data-hp]'));
});

test('a pristine piece is adopted before the first change of its row', async () => {
  const b = bench({ pieces: [piece('desk', 'thing', 'Парта')], sheets: { desk: { hp: 6, tough: 0, shatter: true, gmNotes: '' } } });
  await enter(rowOf(b, 'desk').querySelector('input[data-hp]'), '-2');
  assert.deepEqual(ops(b).map((op) => op.kind), ['add', 'patch']);
  assert.deepEqual(ops(b)[1], { kind: 'patch', id: 'desk', set: hpSet(4, 6) });
});

test('the search keeps the rows whose name holds the text, in any case', () => {
  const b = bench(SCENE());
  type(b.host.querySelector('input[type=search]'), 'шкаф');
  dom.flush();
  assert.deepEqual(names(b.host), ['Шкафчик', 'Старый шкаф']);
  assert.equal(text(b.host.querySelector('.og-count')), '2 объекта');
});

test('a click on the name selects the object; «⌖» shows it on the scene', () => {
  const b = bench(SCENE());
  click(rowOf(b, 'crate').querySelector('.og-name'));
  assert.equal(b.layer.sel, 'crate');
  dom.flush();
  assert.equal(rowOf(b, 'crate').classList.contains('sel'), true);
  click(rowOf(b, 'fire').querySelector('[title="Показать на сцене"]'));
  assert.equal(b.layer.sel, 'fire');
  assert.deepEqual(b.layer.focused, ['fire']);
});

test('the row menu opens the sheet of the card', () => {
  const b = bench(SCENE());
  click(rowOf(b, 'crate').querySelector('.og-more'));
  dom.flush();
  click(byText(rowOf(b, 'crate'), '[role=menuitem]', 'Настроить'));
  assert.equal(b.ctx.ui.sheet, 'crate');
  assert.equal(b.layer.sel, 'crate');
});

test('an empty scene says how to begin', () => {
  const b = bench();
  assert.equal(text(b.host.querySelector('.gm-empty')), 'На сцене пока нет объектов. Поставьте из библиотеки или сделайте быстрый');
});
