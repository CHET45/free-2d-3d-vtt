// The game master's block in the object card, on the real store over a fake socket: the hit-point field and the
// break at zero, the adoption of an untouched piece, «⋯ → Добавить поведение», the zone counter, every item of the menu and
// the calls of settleLoose. break.ts, place.ts and the other modules of later packages are stand-ins.

import { byText, click, dom, press, text, type } from '../../table/ui/fake-html.mjs';
import { fakeApp, settle, snapshot, storeBench } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import { addedV2, patchedV2, viewV2 } from '../../table/objects/view-kit.mjs';
import { freshState, mechTraits } from '../../../shared/objects/mech.ts';

const stubs = { breaks: [], settles: [], places: [], hands: [], breakAnswer: null };
globalThis.cardGmStubs = stubs;
const STUBS = {
  break: `export const sendBreak = async (table, layer, id, o = {}) => { const s = globalThis.cardGmStubs; s.breaks.push({ id, o });
    return s.breakAnswer ?? { ok: true, ids: [id] }; };
    export const settleLoose = async (table, layer, near) => { globalThis.cardGmStubs.settles.push(near); };
    export const debrisOn = () => false;
    export const setDebris = () => {};`,
  place: 'export const placeObject = async (table, layer, init) => { globalThis.cardGmStubs.places.push(init); return null; };',
  library: 'export const mountLibrarySection = (host) => ({ host, refresh() {}, dispose() {} });',
  casts: 'export const mountRecentCasts = (host) => ({ host, refresh() {}, dispose() {} });',
  move: 'export const startMoving = () => ({ dispose() {} });',
  notices: 'export const startNotices = () => ({ dispose() {} });',
  hand: 'export const startHand = (table, id, how) => { globalThis.cardGmStubs.hands.push({ id, how }); };',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const m = /^\.\/(break|place|library|casts|move|notices|hand)\.ts$/.exec(specifier);
    if (m && /\/engine\/gm\/objects\/[^/]+$/.test(context.parentURL ?? '')) {
      return { url: `data:text/javascript,${encodeURIComponent(STUBS[m[1]])}`, format: 'module', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { render } = await import('lit-html');
const card = await import('./card-gm.ts');
const { ensure } = await import('./tab.ts');
const { createObjectsCtx, objectBlock, refusalText, roundsLabel, roundsLess, roundsMore } = card;

beforeEach(() => {
  dom.reset();
  stubs.breaks.length = 0;
  stubs.settles.length = 0;
  stubs.places.length = 0;
  stubs.hands.length = 0;
  stubs.breakAnswer = null;
});

// fake elements are cyclic: compare them with === only

const BOX = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#8a6d4b' }] } };
const LOOK = { body: 'haze', pattern: 'flames', fill: 0.4, edge: 0.8, motion: 'drift' };
const ZONE = { kind: 'zone', area: { shape: 'circle', r: 1.5 }, h: 1, look: LOOK, color: '#ff6600' };
const gmObject = (id, body, over = {}) => viewV2({
  view: 'gm', rev: 1, wear: 0,
  id, body, tpl: null, base: null, name: id, note: '', gmNotes: '', p: [0, 0, 0], ry: 0, s: 1,
  hidden: false, gone: false, solid: true, walk: false, hp: 0, hpMax: 0, tough: 0, shatter: false,
  aura: null, wreck: null, rounds: null, by: '', ability: null, cast: null, since: 1,
  ...over,
});
const WRECK = { at: 1, colors: [], pieces: [] };
/** The patch of «Хиты» a page sends: the whole behaviour. */
const hpSet = (cur, max, { tough = 0, at0 = 'break' } = {}) => ({ traits: { hp: { cur, max, tough, at0 } } });
/** A mechanism as the behaviour a request carries. */
const asTraits = (m) => mechTraits(m, freshState(m, 0));
const crate = (over = {}) => gmObject('crate', BOX, { name: 'Ящик', hp: 20, hpMax: 20, shatter: true, ...over });

const piece = (key, kind, name = key) => ({ key, kind, def: { name, note: 'Стоит у стены', solid: true, walk: false }, level: 'ground' });
const side = (key, frame) => ({ key, name: 'Стена', level: 'ground', frame });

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
    boxes: new Map(),
    focused: [],
    selected: () => l.sel,
    select(id) {
      l.sel = id;
    },
    onSelect: () => () => {},
    boxOf: (id) => l.boxes.get(id) ?? null,
    footprint: () => [],
    focus: (id) => l.focused.push(id),
    setExtra() {},
  };
  return l;
}

/** The store on a fake socket that plays the server: deltas come before the ack, as the server sends them. */
function bench({ objects = [], pieces = [], rooms = [], turn = null, sheets = {} } = {}) {
  const b = storeBench({ role: 'gm', name: '' });
  const app = fakeApp();
  app.ctx.pieces = fakePieces(pieces, rooms);
  b.table.ctx = app.ctx;
  const s = snapshot({ you: { role: 'gm', name: '' } });
  s.table.env = { block: true, undo: null, redo: null, objects };
  if (turn) s.table.turn = turn;
  b.connect(s);
  const layer = fakeLayer();
  const answers = {};
  b.socket.answer('object:set', ({ op }) => {
    if (answers[op.kind]) return answers[op.kind](op);
    if (op.kind === 'add') {
      const made = op.items.map(({ traits, ...i }) => addedV2(gmObject(i.id, i.body, { ...i, p: i.p }), traits));
      b.socket.fire('delta', { objects: made });
      return { ok: true, ids: made.map((o) => o.id) };
    }
    if (op.kind === 'patch') {
      const o = b.store.object(op.id);
      if (!o) return { ok: false, code: 'not-found' };
      b.socket.fire('delta', { objects: [patchedV2(o, op.set)] });
    }
    return { ok: true, ids: [] };
  });
  b.socket.answer('turn:set', () => ({ ok: true }));
  return { ...b, app, layer, sheets, answers };
}

/** The block of one object rendered as the card renders it, again after every change. */
function mount(b, id) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const ctx = createObjectsCtx({ table: b.table, layer: b.layer, sheets: b.sheets, ensure: (x) => ensure(b.table, b.sheets, x), refresh: () => paint() });
  const paint = () => render(objectBlock(ctx, id), host);
  b.store.on(['objects', 'env', 'turn', 'phase'], paint);
  paint();
  return { ctx, host, paint };
}

const ops = (b) => b.socket.requests('object:set').map((r) => r.op);
const hpField = (host) => host.querySelector('input[data-hp]');
const button = (host, label) => byText(host, 'button', label);
const openMenu = (m) => {
  click(m.host.querySelector('.og-more'));
  return [...m.host.querySelectorAll('[role=menuitem]')].map((el) => text(el));
};
const choose = async (m, label) => {
  click(byText(m.host, '[role=menuitem]', label));
  await settle();
};
const enter = async (input, value) => {
  type(input, value);
  press(input, 'Enter');
  await settle();
};

// ── hit points ────────────────────────────────────────────────────────────────

test('a hit typed into the card is read as on a figurine and the field keeps the focus for the next one', async () => {
  const b = bench({ objects: [crate()] });
  const m = mount(b, 'crate');
  const input = hpField(m.host);
  assert.equal(input.getAttribute('aria-label'), 'Хиты: Ящик');
  assert.equal(input.getAttribute('title'), 'Хиты: число, +5 или −5');
  assert.ok(input.hasAttribute('data-scene-undo'));
  assert.equal(text(m.host.querySelector('.og-max')), '/ 20');
  await enter(input, '−12');
  assert.deepEqual(ops(b), [{ kind: 'patch', id: 'crate', set: hpSet(8, 20) }]);
  assert.equal(document.activeElement === input, true, 'the focus stays in the field');
  assert.equal(input.selected, true);
  assert.equal(input.value, '8');
  await enter(input, '+50');
  assert.deepEqual(ops(b)[1], { kind: 'patch', id: 'crate', set: hpSet(20, 20) }, 'healing stops at the maximum');
});

test('an edit that ends at zero breaks the thing through sendBreak and sends no patch', async () => {
  const b = bench({ objects: [crate({ hp: 8 })] });
  const m = mount(b, 'crate');
  await enter(hpField(m.host), '-30');
  assert.deepEqual(stubs.breaks, [{ id: 'crate', o: { hp: 0 } }]);
  assert.deepEqual(ops(b), []);
  assert.deepEqual(b.toasts, ['Разрушено: Ящик · Ctrl+Z — отменить']);
});

test('a plain zero breaks too; a hit that leaves hit points patches them', async () => {
  const b = bench({ objects: [crate({ hp: 8 })] });
  const m = mount(b, 'crate');
  await enter(hpField(m.host), '-4');
  assert.deepEqual(stubs.breaks, []);
  assert.deepEqual(ops(b), [{ kind: 'patch', id: 'crate', set: hpSet(4, 20) }]);
  await enter(hpField(m.host), '0');
  assert.deepEqual(stubs.breaks, [{ id: 'crate', o: { hp: 0 } }]);
});

test('without «Ломается на нуле хитов», or once destroyed, zero is an ordinary patch', async () => {
  const b = bench({ objects: [crate({ hp: 8, shatter: false }), gmObject('pillar', BOX, { name: 'Колонна', hp: 3, hpMax: 9, shatter: true, wreck: WRECK })] });
  await enter(hpField(mount(b, 'crate').host), '-30');
  await enter(hpField(mount(b, 'pillar').host), '0');
  assert.deepEqual(stubs.breaks, []);
  assert.deepEqual(ops(b), [{ kind: 'patch', id: 'crate', set: hpSet(0, 20, { at0: 'stay' }) }, { kind: 'patch', id: 'pillar', set: hpSet(0, 9) }]);
});

test('the steppers change by one, by five with Shift, within zero and the maximum', async () => {
  const b = bench({ objects: [crate({ hp: 18 })] });
  const m = mount(b, 'crate');
  click(button(m.host, '−'));
  await settle();
  click(button(m.host, '−'), { shiftKey: true });
  await settle();
  click(button(m.host, '+'));
  await settle();
  assert.deepEqual(ops(b).map((op) => op.set.traits.hp.cur), [17, 12, 13]);
});

test('a refused break says why', async () => {
  const b = bench({ objects: [crate({ hp: 2 })] });
  stubs.breakAnswer = { ok: false, code: 'limit' };
  const m = mount(b, 'crate');
  await enter(hpField(m.host), '-2');
  assert.deepEqual(b.toasts, ['Состояние сцены слишком велико: уберите обломки или почините часть разрушенного']);
});

// ── the first change of a scene piece ─────────────────────────────────────────

test('the first change of an untouched prop adopts it with its sheet, then patches it', async () => {
  const sheets = { locker: { hp: 12, tough: 3, shatter: true, gmNotes: 'Ключ внутри' } };
  const b = bench({ pieces: [piece('locker', 'thing', 'Шкафчик')], sheets });
  const m = mount(b, 'locker');
  assert.equal(text(m.host.querySelector('.og-max')), '/ 12', 'the sheet of gm.ts before any record');
  assert.match(text(m.host), /прочность 3/);
  await enter(hpField(m.host), '-5');
  assert.deepEqual(ops(b), [
    { kind: 'add', items: [{ id: 'locker', body: { kind: 'piece' }, name: 'Шкафчик', note: 'Стоит у стены', p: [0, 0, 0], solid: true, walk: false, gmNotes: 'Ключ внутри', ...hpSet(12, 12, { tough: 3 }) }] },
    { kind: 'patch', id: 'locker', set: hpSet(7, 12, { tough: 3 }) },
  ]);
});

test('a side of a room is adopted with its frame', async () => {
  const b = bench({ pieces: [piece('hall-wall-2', 'wall', 'Стена')], rooms: [{ id: 'hall', sides: [side('hall-wall-2', [3, -1.5, 1.571])], floor: null }] });
  const m = mount(b, 'hall-wall-2');
  click(m.host.querySelector('.gm-eye'));
  await settle();
  const [add, patch] = ops(b);
  assert.deepEqual(add.items[0].body, { kind: 'piece', frame: [3, -1.5, 1.571] });
  assert.deepEqual(patch, { kind: 'patch', id: 'hall-wall-2', set: { hidden: true } });
});

test('a refused adoption sends nothing more', async () => {
  const b = bench({ pieces: [piece('locker', 'thing', 'Шкафчик')], sheets: { locker: { hp: 12, tough: 0, shatter: true, gmNotes: '' } } });
  b.answers.add = () => ({ ok: false, code: 'limit' });
  const m = mount(b, 'locker');
  await enter(hpField(m.host), '-5');
  assert.deepEqual(ops(b).map((op) => op.kind), ['add']);
  assert.deepEqual(b.toasts, ['Предел объектов на сцене: 300']);
});

// ── break, mend and the sheet ─────────────────────────────────────────────────

test('«Разрушить» breaks at any hit points; «Починить» mends and lets the pieces near the old box fall', async () => {
  const b = bench({ objects: [crate(), gmObject('barrel', BOX, { name: 'Бочка', wreck: WRECK })] });
  const box = { min: [0, 0, 0], max: [1, 1, 1] };
  b.layer.boxes.set('barrel', box);
  click(button(mount(b, 'crate').host, 'Разрушить'));
  await settle();
  assert.deepEqual(stubs.breaks, [{ id: 'crate', o: {} }]);
  const m = mount(b, 'barrel');
  assert.equal(button(m.host, 'Разрушить'), null);
  click(button(m.host, 'Починить'));
  await settle();
  assert.deepEqual(ops(b), [{ kind: 'mend', id: 'barrel' }]);
  assert.equal(stubs.settles.length, 1);
  assert.equal(stubs.settles[0][0], box);
});

test('«⋯ → Добавить поведение → Хиты» unfolds the sheet with the focus in «Максимум хитов»; the number sends hpMax', async () => {
  const b = bench({ objects: [gmObject('stool', BOX, { name: 'Табурет' })] });
  const m = mount(b, 'stool');
  assert.equal(hpField(m.host), null);
  assert.equal(button(m.host, 'Задать хиты'), null, 'no button for hit points on the card of a thing without them');
  openMenu(m);
  await choose(m, 'Хиты');
  const max = m.host.querySelector('input[data-field=hpMax]');
  assert.ok(max, 'the sheet is open');
  assert.equal(document.activeElement === max, true);
  assert.ok(byText(m.host, 'label', 'Заметки ведущего'));
  await enter(max, '15');
  assert.deepEqual(ops(b), [{ kind: 'patch', id: 'stool', set: hpSet(15, 15) }]);
});

test('the sheet of a wall offers no move, turn or scale', async () => {
  const b = bench({ objects: [gmObject('hall-wall-0', { kind: 'piece' }, { name: 'Стена' })], pieces: [piece('hall-wall-0', 'wall')] });
  const m = mount(b, 'hall-wall-0');
  click(button(m.host, 'Настроить'));
  await settle();
  assert.equal(m.host.querySelector('input[data-field=x]'), null);
  assert.equal(m.host.querySelector('input[data-field=ry]'), null);
  assert.ok(byText(m.host, 'label', 'Название'));
});

test('a field of the sheet sends its patch: a turn in degrees, a lift in metres', async () => {
  const b = bench({ objects: [crate()] });
  const m = mount(b, 'crate');
  click(button(m.host, 'Настроить'));
  await settle();
  await enter(m.host.querySelector('input[data-field=ry]'), '90');
  await enter(m.host.querySelector('input[data-field=y]'), '0,5');
  assert.deepEqual(ops(b), [
    { kind: 'patch', id: 'crate', set: { ry: Math.round((Math.PI / 2) * 1e4) / 1e4 } },
    { kind: 'patch', id: 'crate', set: { p: [0, 0.5, 0] } },
  ]);
});

test('«Настроить» of a placed thing shows its picture large or takes it off; a piece of the scene file has none', async () => {
  const lot = gmObject('lot', BOX, { name: 'Лот' });
  const b = bench({
    objects: [{ ...lot, traits: { ...lot.traits, picture: { top: 'art.webp' } } }, gmObject('bar', { kind: 'piece' }, { name: 'Стойка' })],
    pieces: [piece('bar', 'thing')],
  });
  const m = mount(b, 'lot');
  click(button(m.host, 'Настроить'));
  await settle();
  const row = m.host.querySelector('.gm-picture-row');
  assert.ok(byText(row, 'label', 'Заменить…'));
  click(button(row, 'Без картинки'));
  await settle();
  assert.deepEqual(ops(b), [{ kind: 'patch', id: 'lot', set: { traits: { picture: null } } }]);
  assert.equal(button(m.host.querySelector('.gm-picture-row'), 'Без картинки'), null);
  const p = mount(b, 'bar');
  click(button(p.host, 'Настроить'));
  await settle();
  assert.equal(p.host.querySelector('.gm-picture-row'), null);
});

// ── the zone counter ──────────────────────────────────────────────────────────

test('the counter reads «{n} из {m} р.» or «∞»; «−» stops at 1, «+» below, at and from «∞»', () => {
  assert.equal(roundsLabel({ left: 2, of: 3 }), '2 из 3 р.');
  assert.equal(roundsLabel(null), '∞');
  assert.deepEqual(roundsLess({ left: 3, of: 5 }), { left: 2, of: 5 });
  assert.equal(roundsLess({ left: 1, of: 5 }), undefined);
  assert.equal(roundsLess(null), undefined);
  assert.deepEqual(roundsMore({ left: 2, of: 5 }), { left: 3, of: 5 });
  assert.deepEqual(roundsMore({ left: 5, of: 5 }), { left: 6, of: 6 });
  assert.deepEqual(roundsMore(null), { left: 1, of: 1 });
  assert.deepEqual(roundsMore({ left: 99, of: 99 }), { left: 100, of: 100 });
  assert.equal(roundsMore({ left: 999, of: 999 }), undefined);
});

test('the counter buttons send rounds; «−» does nothing at 1', async () => {
  const b = bench({ objects: [gmObject('fire', ZONE, { name: 'Пламя', rounds: { left: 1, of: 3 } })] });
  const m = mount(b, 'fire');
  assert.equal(text(m.host.querySelector('.og-rounds-n')), '1 из 3 р.');
  const less = m.host.querySelector('[aria-label="Убавить раунд"]');
  assert.equal(less.disabled, true);
  click(less);
  click(m.host.querySelector('[aria-label="Прибавить раунд"]'));
  await settle();
  click(button(m.host, '∞'));
  await settle();
  click(m.host.querySelector('[aria-label="Прибавить раунд"]'));
  await settle();
  assert.deepEqual(ops(b).map((op) => op.set.traits.lasting), [{ left: 2, of: 3 }, null, { left: 1, of: 1 }]);
});

// ── the menu ──────────────────────────────────────────────────────────────────

test('a placed object offers copy, library, restore, the hand, adding a door and removal; no order of a fight without one', () => {
  const b = bench({ objects: [crate()] });
  assert.deepEqual(openMenu(mount(b, 'crate')), ['Копия', 'В библиотеку', 'Восстановить', 'Отдать', 'Положить', 'Бросить', 'Дверь', 'Управление игроков', 'Переносной', 'Тайник', 'Ловушка', 'Свет', 'Свой эффект', 'Удалить']);
});

test('«Вернуть на место» shows only for a displaced piece and sends the patch of S6 §14.8', async () => {
  const b = bench({
    objects: [gmObject('locker', { kind: 'piece' }, { name: 'Шкафчик', p: [0.5, 0, 0] }), gmObject('desk', { kind: 'piece' }, { name: 'Парта' })],
    pieces: [piece('locker', 'thing'), piece('desk', 'thing')],
  });
  assert.equal(openMenu(mount(b, 'desk')).includes('Вернуть на место'), false);
  const m = mount(b, 'locker');
  assert.deepEqual(openMenu(m), ['Восстановить', 'Вернуть на место', 'Разрушить', 'Отдать', 'Положить', 'Бросить', 'Хиты', 'Управление игроков', 'Переносной', 'Тайник', 'Ловушка', 'Свой эффект', 'Убрать со сцены']);
  b.layer.boxes.set('locker', { min: [0, 0, 0], max: [1, 2, 1] });
  await choose(m, 'Вернуть на место');
  assert.deepEqual(ops(b), [{ kind: 'patch', id: 'locker', set: { p: [0, 0, 0], ry: 0, s: 1 } }]);
  assert.equal(stubs.settles.length, 1, 'a move lets the pieces near the old box fall');
});

test('an orphan offers only «Удалить запись», which sends remove', async () => {
  const b = bench({ objects: [gmObject('old-key', { kind: 'piece' }, { name: 'Старый шкаф' })] });
  const m = mount(b, 'old-key');
  assert.deepEqual(openMenu(m), ['Удалить запись']);
  await choose(m, 'Удалить запись');
  assert.deepEqual(ops(b), [{ kind: 'remove', ids: ['old-key'] }]);
});

test('a removed scene piece comes back with «Вернуть на сцену»', async () => {
  const b = bench({ objects: [gmObject('locker', { kind: 'piece' }, { name: 'Шкафчик', gone: true })], pieces: [piece('locker', 'thing')] });
  const m = mount(b, 'locker');
  assert.ok(openMenu(m).includes('Вернуть на сцену'));
  await choose(m, 'Вернуть на сцену');
  assert.deepEqual(ops(b), [{ kind: 'patch', id: 'locker', set: { gone: false } }]);
});

test('«Удалить» removes with the toast and lets the pieces near the old box fall; «Убрать со сцены» takes a piece off', async () => {
  const b = bench({ objects: [crate()], pieces: [piece('locker', 'thing', 'Шкафчик')] });
  const box = { min: [0, 0, 0], max: [1, 1, 1] };
  b.layer.boxes.set('crate', box);
  b.layer.boxes.set('locker', box);
  await choose((() => {
    const m = mount(b, 'crate');
    openMenu(m);
    return m;
  })(), 'Удалить');
  const m = mount(b, 'locker');
  openMenu(m);
  await choose(m, 'Убрать со сцены');
  assert.deepEqual(ops(b), [
    { kind: 'remove', ids: ['crate'] },
    { kind: 'add', items: [{ id: 'locker', body: { kind: 'piece' }, name: 'Шкафчик', note: 'Стоит у стены', p: [0, 0, 0], solid: true, walk: false }] },
    { kind: 'patch', id: 'locker', set: { gone: true } },
  ]);
  assert.deepEqual(b.toasts, ['Удалено: Ящик · Ctrl+Z — вернуть', 'Удалено: Шкафчик · Ctrl+Z — вернуть']);
  assert.equal(stubs.settles.length, 2);
});

test('«Убрать обломки» shows only where pieces lie; a sweep is followed by settleLoose with the old box, a refused one is not', async () => {
  assert.equal(openMenu(mount(bench({ objects: [crate({ wreck: WRECK })] }), 'crate')).includes('Убрать обломки'), false, 'a break without pieces has nothing to sweep');
  const b = bench({ objects: [crate({ wreck: { ...WRECK, pieces: [{ i: 0, p: [0, 0, 0], q: [0, 0, 0, 1] }] } })] });
  const box = { min: [0, 0, 0], max: [1, 1, 1] };
  b.layer.boxes.set('crate', box);
  const m = mount(b, 'crate');
  openMenu(m);
  await choose(m, 'Убрать обломки');
  assert.deepEqual(ops(b), [{ kind: 'sweep', ids: ['crate'] }]);
  assert.deepEqual(stubs.settles, [[box]]);
  b.answers.sweep = () => ({ ok: false, code: 'not-found' });
  openMenu(m);
  await choose(m, 'Убрать обломки');
  assert.equal(stubs.settles.length, 1);
  assert.deepEqual(b.toasts, ['Этого объекта уже нет']);
});

test('«Копия» places with the body, the sheet and hidden of the source', async () => {
  const b = bench({ objects: [crate({ hidden: true, hp: 5, tough: 4, gmNotes: 'пустой' })] });
  const m = mount(b, 'crate');
  openMenu(m);
  await choose(m, 'Копия');
  assert.equal(stubs.places.length, 1);
  const init = stubs.places[0];
  assert.equal(init.body, b.store.object('crate').body);
  assert.equal(init.hidden, true);
  assert.equal(init.traits.hp.max, 20);
  assert.equal(init.traits.hp.tough, 4);
  assert.equal(init.gmNotes, 'пустой');
  assert.equal('p' in init, false);
});

test('«В библиотеку» takes the door and the known behaviours of the object with it', async () => {
  const mech = { kind: 'door', hinge: [-0.45, 0], angle: 1.571 };
  const traits = { control: { who: 'party', may: ['operate'] }, trap: { armed: true, note: 'Игла' }, 'pack.mark': { cost: 1 } };
  const b = bench({ objects: [crate({ mech, state: { v: 'open', from: 'closed', since: 1 }, traits })] });
  b.socket.answer('object:lib', () => ({ ok: true, items: [], issues: [] }));
  const m = mount(b, 'crate');
  openMenu(m);
  await choose(m, 'В библиотеку');
  const [{ op }] = b.socket.requests('object:lib');
  assert.equal(op.kind, 'save');
  assert.deepEqual(op.item.mech, mech);
  // a behaviour of a rules pack this table does not know would be refused: it stays on the scene
  assert.deepEqual(op.item.traits, { control: traits.control, trap: traits.trap });
});

test('«В библиотеку» of an object without them sends neither', async () => {
  const b = bench({ objects: [crate()] });
  b.socket.answer('object:lib', () => ({ ok: true, items: [], issues: [] }));
  const m = mount(b, 'crate');
  openMenu(m);
  await choose(m, 'В библиотеку');
  const [{ op }] = b.socket.requests('object:lib');
  assert.equal('mech' in op.item || 'traits' in op.item, false);
});

test('the menu walks with the arrows', async () => {
  const b = bench({ objects: [crate()] });
  const m = mount(b, 'crate');
  openMenu(m);
  await settle();
  const items = [...m.host.querySelectorAll('[role=menuitem]')];
  assert.equal(document.activeElement === items[0], true, 'the first item takes the focus');
  press(items[0], 'ArrowDown');
  assert.equal(document.activeElement === items[1], true);
});

test('refusals read as S6 §14.9 has them', () => {
  const b = bench({ objects: [gmObject('z', ZONE)] });
  const zone = { kind: 'add', items: [{ body: ZONE, name: 'Пламя', p: [0, 0, 0] }] };
  assert.equal(refusalText(b.table, { ok: false, code: 'limit' }, zone), 'Предел объектов на сцене: 300');
  assert.equal(refusalText(b.table, { ok: false, code: 'not-found' }), 'Этого объекта уже нет');
  assert.equal(refusalText(b.table, { ok: false, code: 'limit' }, { kind: 'lib-save' }), 'В библиотеке нет места: предел 400');
  assert.match(refusalText(b.table, { ok: false, code: 'offline' }), /^Не получилось: /);
});

// ── states ────────────────────────────────────────────────────────────────────

const DOOR = { kind: 'door', hinge: [-0.5, 0], angle: 1.571 };
const LEVER = { kind: 'lever', hinge: [0, 0.9, 0], axis: 'x', angle: -1.047, link: { target: 'door-hub', down: 'open', up: 'closed' } };
const declared = (key, name, mech) => ({ key, kind: 'thing', def: { name, note: '', solid: true, walk: false, mech }, level: 'ground' });
const stateButtons = (host) => [...host.querySelectorAll('.og-state-btn')].map((el) => [text(el), el.disabled]);

test('a door the scene declares shows where it stands and a button per other state; the first press adopts it with its mech', async () => {
  const b = bench({ pieces: [declared('door-hub', 'Дверь', DOOR)] });
  const m = mount(b, 'door-hub');
  assert.equal(text(m.host.querySelector('.og-state')), 'Дверь: закрыта');
  assert.deepEqual(stateButtons(m.host), [['Закрыть', true], ['Открыть', false], ['Запереть', false]]);
  click(button(m.host, 'Открыть'));
  await settle();
  const [add, state] = ops(b);
  assert.deepEqual(add.items[0].traits.door, asTraits(DOOR).door);
  assert.deepEqual(state, { kind: 'state', id: 'door-hub', to: 'open' });
});

test('the card follows the record: an open door offers closing and locking, a broken one only mending', async () => {
  const open = gmObject('door-hub', { kind: 'piece' }, { name: 'Дверь', mech: DOOR, state: { v: 'open', from: 'closed', since: 5 } });
  const b = bench({ objects: [open], pieces: [declared('door-hub', 'Дверь', DOOR)] });
  const m = mount(b, 'door-hub');
  assert.equal(text(m.host.querySelector('.og-state')), 'Дверь: открыта');
  assert.deepEqual(stateButtons(m.host), [['Закрыть', false], ['Открыть', true], ['Запереть', false]]);
  click(button(m.host, 'Запереть'));
  await settle();
  assert.deepEqual(ops(b), [{ kind: 'state', id: 'door-hub', to: 'locked' }]);
  b.socket.fire('delta', { objects: [{ ...open, rev: 2, wreck: WRECK }] });
  await settle();
  assert.equal(text(m.host.querySelector('.og-state')), 'Дверь: сломана');
  assert.deepEqual(stateButtons(m.host), []);
  assert.ok(button(m.host, 'Починить'));
});

test('a record made before the scene declared the door gets the declaration first; a lever adopts its door before it is thrown', async () => {
  const b = bench({
    objects: [gmObject('door-hub', { kind: 'piece' }, { name: 'Дверь' })],
    pieces: [declared('door-hub', 'Дверь', DOOR), declared('lever', 'Рычаг', LEVER)],
  });
  click(button(mount(b, 'door-hub').host, 'Открыть'));
  await settle();
  assert.deepEqual(ops(b), [{ kind: 'patch', id: 'door-hub', set: { traits: asTraits(DOOR) } }, { kind: 'state', id: 'door-hub', to: 'open' }]);
  const lever = bench({ pieces: [declared('door-hub', 'Дверь', DOOR), declared('lever', 'Рычаг', LEVER)] });
  const m = mount(lever, 'lever');
  assert.equal(text(m.host.querySelector('.og-state')), 'Рычаг: поднят');
  click(button(m.host, 'Опустить'));
  await settle();
  assert.deepEqual(ops(lever).map((op) => [op.kind, op.items?.[0].id ?? op.id]), [['add', 'lever'], ['add', 'door-hub'], ['state', 'lever']]);
  assert.deepEqual(ops(lever)[2], { kind: 'state', id: 'lever', to: 'down' });
});

test('«⋯ → Добавить поведение → Управление игроков» gives the party the move; the card then tunes whom and what, and takes it back', async () => {
  const b = bench({ objects: [crate()] });
  const m = mount(b, 'crate');
  assert.equal(m.host.querySelector('.og-control'), null, 'nobody controls it: no row');
  openMenu(m);
  await choose(m, 'Управление игроков');
  assert.deepEqual(ops(b).at(-1), { kind: 'patch', id: 'crate', set: { traits: { control: { who: 'party', may: ['move'] } } } });
  b.socket.fire('delta', { objects: [crate({ rev: 3, traits: { control: { who: 'party', may: ['move'] } } })] });
  await settle();
  assert.equal(text(m.host.querySelector('.og-control-who')), 'Игроки: партия');
  const rights = [...m.host.querySelectorAll('.og-control-may input')].map((el) => [el.dataset.right, el.checked]);
  assert.deepEqual(rights, [['move', true], ['turn', false], ['operate', false], ['dismiss', false]], '«брать в руки» only for a portable thing');
  const box = m.host.querySelector('.og-control-may input[data-right="turn"]');
  box.checked = true;
  box.dispatchEvent(new Event('change'));
  await settle();
  assert.deepEqual(ops(b).at(-1), { kind: 'patch', id: 'crate', set: { traits: { control: { who: 'party', may: ['move', 'turn'] } } } });
  click(button(m.host, 'Забрать'));
  await settle();
  assert.deepEqual(ops(b).at(-1), { kind: 'patch', id: 'crate', set: { traits: { control: null } } });
  assert.ok(openMenu(m).includes('Не переносной') === false);
  await choose(m, 'Переносной');
  assert.deepEqual(ops(b).at(-1), { kind: 'patch', id: 'crate', set: { traits: { portable: {} } } });
});

test('«⋯ → Добавить поведение → Тайник» gives an empty stash; the card edits what lies inside, shows it to players, takes it off', async () => {
  const b = bench({ objects: [crate()] });
  const m = mount(b, 'crate');
  assert.equal(m.host.querySelector('.og-stash'), null, 'no stash: no row');
  assert.ok(openMenu(m).includes('Тайник'));
  await choose(m, 'Тайник');
  assert.deepEqual(ops(b).at(-1), { kind: 'patch', id: 'crate', set: { traits: { container: { inside: '' } } } });
  await settle();
  assert.ok(!openMenu(m).includes('Тайник'), 'one stash per object');
  const area = m.host.querySelector('.og-stash textarea');
  assert.equal(text(m.host.querySelector('.og-stash label span')), 'Внутри');
  type(area, 'Три монеты\nи записка');
  area.blur();
  await settle();
  assert.deepEqual(ops(b).at(-1), { kind: 'patch', id: 'crate', set: { traits: { container: { inside: 'Три монеты\nи записка' } } } });
  const show = byText(m.host, '.og-stash label', 'Показать игрокам').querySelector('input');
  assert.equal(show.checked, false);
  show.checked = true;
  show.dispatchEvent(new Event('change'));
  await settle();
  assert.deepEqual(ops(b).at(-1), { kind: 'patch', id: 'crate', set: { traits: { container: { inside: 'Три монеты\nи записка', shown: true } } } });
  assert.equal(byText(m.host, '.og-stash label', 'Показать игрокам').querySelector('input').checked, true);
  click(button(m.host, 'Убрать тайник'));
  await settle();
  assert.deepEqual(ops(b).at(-1), { kind: 'patch', id: 'crate', set: { traits: { container: null } } });
  assert.equal(m.host.querySelector('.og-stash'), null);
});

test('«⋯ → Добавить поведение → Ловушка» arms a trap; the card disarms and arms it, keeps the GM\'s note, takes it off', async () => {
  const b = bench({ objects: [crate()] });
  const m = mount(b, 'crate');
  assert.equal(m.host.querySelector('.og-trap'), null);
  await (openMenu(m), choose(m, 'Ловушка'));
  assert.deepEqual(ops(b).at(-1), { kind: 'patch', id: 'crate', set: { traits: { trap: { armed: true, note: '' } } } });
  await settle();
  assert.equal(text(m.host.querySelector('.og-trap-state')), 'Ловушка: взведена');
  const note = m.host.querySelector('.og-trap input');
  type(note, 'Ловкость Сл 13, 2к6 колющего');
  note.blur();
  await settle();
  assert.deepEqual(ops(b).at(-1), { kind: 'patch', id: 'crate', set: { traits: { trap: { armed: true, note: 'Ловкость Сл 13, 2к6 колющего' } } } });
  click(button(m.host, 'Разрядить'));
  await settle();
  assert.deepEqual(ops(b).at(-1), { kind: 'patch', id: 'crate', set: { traits: { trap: { armed: false, note: 'Ловкость Сл 13, 2к6 колющего' } } } });
  assert.equal(text(m.host.querySelector('.og-trap-state')), 'Ловушка: сработала');
  click(button(m.host, 'Взвести'));
  await settle();
  assert.equal(ops(b).at(-1).set.traits.trap.armed, true);
  click(button(m.host, 'Убрать ловушку'));
  await settle();
  assert.deepEqual(ops(b).at(-1), { kind: 'patch', id: 'crate', set: { traits: { trap: null } } });
  assert.equal(m.host.querySelector('.og-trap'), null);
});

test('a zone may be a trap but holds no stash; a wall is neither', () => {
  const zone = gmObject('fog', ZONE, { name: 'Плита' });
  const b = bench({
    objects: [zone], pieces: [piece('lamp', 'thing', 'Лампа'), piece('hall-wall-2', 'wall', 'Стена')],
    rooms: [{ id: 'hall', sides: [side('hall-wall-2', [3, -1.5, 1.571])], floor: null }],
  });
  const onZone = openMenu(mount(b, 'fog'));
  assert.ok(onZone.includes('Ловушка') && !onZone.includes('Тайник'), onZone.join(', '));
  const onPiece = openMenu(mount(b, 'lamp'));
  assert.ok(onPiece.includes('Ловушка') && onPiece.includes('Тайник'), onPiece.join(', '));
  const onWall = openMenu(mount(b, 'hall-wall-2'));
  assert.ok(!onWall.includes('Ловушка') && !onWall.includes('Тайник'), onWall.join(', '));
});

test('a drawn shape can be made a door from «⋯ → Добавить поведение», hinged on its west edge, and stop being one', async () => {
  const b = bench({ objects: [crate()] });
  const m = mount(b, 'crate');
  assert.deepEqual(stateButtons(m.host), []);
  assert.equal(button(m.host, 'Сделать дверью'), null, 'no door button on the card of a shape without states');
  assert.equal(m.host.querySelector('.og-states'), null);
  openMenu(m);
  assert.equal(text(m.host.querySelector('.og-menu-group')), 'Добавить поведение');
  await choose(m, 'Дверь');
  assert.deepEqual(ops(b), [{ kind: 'patch', id: 'crate', set: { traits: asTraits({ kind: 'door', hinge: [-0.5, 0], angle: 1.571 }) } }]);
  b.socket.fire('delta', { objects: [crate({ rev: 3, mech: DOOR, state: { v: 'closed', from: 'closed', since: 1 } })] });
  await settle();
  assert.equal(stateButtons(m.host).length, 3);
  assert.equal(button(m.host, 'Без состояний'), null, 'taking the door off is in «⋯»');
  assert.equal(openMenu(m).includes('Дверь'), false, 'a door is not added twice');
  await choose(m, 'Убрать дверь');
  assert.deepEqual(ops(b).at(-1), { kind: 'patch', id: 'crate', set: { traits: { door: null, lever: null } } });
});

// ── stops ─────────────────────────────────────────────────────────────────────

const STOPS = [{ id: 'north', label: 'Север', p: [0, 0, -4.877], ry: 0 }, { id: 'middle', label: 'Середина', p: [0, 0, -2.438], ry: 0 }, { id: 'south', label: 'Юг', p: [0, 0, 0], ry: 0 }];
const withStops = (key, name) => ({ key, kind: 'thing', def: { name, note: '', solid: true, walk: false, stops: STOPS }, level: 'ground' });
const stopButtons = (host) => [...host.querySelectorAll('.og-stop-btn')].map((el) => [text(el), el.disabled]);

test('a platform the scene declares shows its stop and a button per stop; one press adopts it with its stops and moves it', async () => {
  const b = bench({ pieces: [withStops('platform', 'Платформа')] });
  const m = mount(b, 'platform');
  assert.equal(text(m.host.querySelector('.og-stop')), 'Остановка: Юг');
  assert.deepEqual(stopButtons(m.host), [['Север', false], ['Середина', false], ['Юг', true]]);
  click(button(m.host, 'Север'));
  await settle();
  const [add, move] = ops(b);
  assert.deepEqual(add.items[0].traits.route, { stops: STOPS });
  assert.deepEqual(move, { kind: 'move', id: 'platform', stop: 'north' });
});

test('the row follows the record; a record made before the scene declared the stops gets them first', async () => {
  const there = gmObject('platform', { kind: 'piece' }, { name: 'Платформа', p: [0, 0, -2.438], stops: STOPS });
  const b = bench({ objects: [there], pieces: [withStops('platform', 'Платформа')] });
  const m = mount(b, 'platform');
  assert.equal(text(m.host.querySelector('.og-stop')), 'Остановка: Середина');
  assert.deepEqual(stopButtons(m.host), [['Север', false], ['Середина', true], ['Юг', false]]);
  click(button(m.host, 'Юг'));
  await settle();
  assert.deepEqual(ops(b), [{ kind: 'move', id: 'platform', stop: 'south' }]);
  const old = bench({ objects: [gmObject('platform', { kind: 'piece' }, { name: 'Платформа' })], pieces: [withStops('platform', 'Платформа')] });
  click(button(mount(old, 'platform').host, 'Север'));
  await settle();
  assert.deepEqual(ops(old), [{ kind: 'patch', id: 'platform', set: { traits: { route: { stops: STOPS } } } }, { kind: 'move', id: 'platform', stop: 'north' }]);
  const plain = bench({ objects: [crate()] });
  assert.equal(mount(plain, 'crate').host.querySelector('.og-stops'), null, 'no stops, no row');
});

// ── the GM's hints and notes ──────────────────────────────────────────────────

test('the hint for the GM reads by its sections under «Ведущему»; his own notes follow it', () => {
  const sheets = { locker: { hp: 0, tough: 0, shatter: false, gmNotes: '# Как открыть\nКлюч у вахтёра.\n# Взлом\nЛовкость Сл 13.' } };
  const b = bench({ pieces: [piece('locker', 'thing', 'Шкафчик')], sheets });
  const m = mount(b, 'locker');
  const hints = m.host.querySelector('.og-hints');
  assert.equal(text(hints.querySelector('.og-hints-label')), 'Ведущему');
  const [scene, ...rest] = hints.querySelectorAll('.og-hint');
  assert.equal(rest.length, 0);
  assert.deepEqual(scene.querySelectorAll('.note-head').map(text), ['Как открыть', 'Взлом']);
  assert.deepEqual(scene.querySelectorAll('.note-para').map(text), ['Ключ у вахтёра.', 'Ловкость Сл 13.']);
});

test('the sheet edits the GM\'s notes in a field of eight lines and the text for players in one of four', () => {
  const b = bench({ objects: [crate({ note: 'Старый', gmNotes: 'пустой' })] });
  const m = mount(b, 'crate');
  click(button(m.host, 'Настроить'));
  m.paint();
  const areas = m.host.querySelectorAll('textarea');
  assert.deepEqual(areas.map((el) => el.getAttribute('rows')), ['4', '8']);
  assert.equal(areas[0].getAttribute('maxlength'), '2000', 'the text for players takes up to 2 000 characters');
});

// ── carrying ──────────────────────────────────────────────────────────────────

test('the carry row: what an object carries, what carries it, and «Снять» sets it down', async () => {
  const core = gmObject('core', BOX, { name: 'Ядро', carrier: { kind: 'object', id: 'crate', offset: [0, 1, 0], ry: 0 } });
  const b = bench({ objects: [crate(), core] });
  const onCrate = mount(b, 'crate');
  assert.equal(text(onCrate.host.querySelector('.og-holds')), 'Несёт: 1 предмет');
  assert.equal(onCrate.host.querySelector('.og-set-down'), null);
  const m = mount(b, 'core');
  assert.equal(text(m.host.querySelector('.og-carried')), 'на «Ящик»');
  click(button(m.host, 'Снять'));
  await settle();
  assert.deepEqual(ops(b), [{ kind: 'carry', id: 'core', by: null }]);
});

test('the carry row says when a hidden carrier hides the thing from the players too', async () => {
  const coin = gmObject('coin', BOX, { name: 'Монета', carrier: { kind: 'object', id: 'crate', offset: [0, 1, 0], ry: 0 } });
  const b = bench({ objects: [crate({ hidden: true }), coin] });
  const m = mount(b, 'coin');
  assert.equal(text(m.host.querySelector('.og-hidden-with')), 'скрыт от игроков вместе с носителем');
  const shown = bench({ objects: [crate(), coin] });
  assert.equal(mount(shown, 'coin').host.querySelector('.og-hidden-with'), null);
});

// ── a thing in hand ───────────────────────────────────────────────────────────

test('the hand: «Отдать», «Положить» and «Бросить» in «⋯» start the GM\'s aim for the thing; a zone and a broken thing have none', async () => {
  const b = bench({ objects: [crate(), gmObject('z', ZONE, { name: 'Огонь' }), crate({ id: 'old', name: 'Обломки', wreck: WRECK })] });
  const m = mount(b, 'crate');
  assert.equal(m.host.querySelector('.og-hand'), null, 'a plain thing keeps the hand in «⋯»');
  for (const label of ['Отдать', 'Положить', 'Бросить']) {
    openMenu(m);
    await choose(m, label);
  }
  assert.deepEqual(stubs.hands, [{ id: 'crate', how: 'give' }, { id: 'crate', how: 'place' }, { id: 'crate', how: 'throw' }]);
  assert.equal(openMenu(mount(b, 'z')).includes('Отдать'), false, 'a zone is not held');
  assert.equal(openMenu(mount(b, 'old')).includes('Отдать'), false, 'a destroyed thing is not held');
  assert.deepEqual(ops(b), [], 'nothing is sent before the GM aims');
});

// ── only the buttons that fit ───────────────────────────────────────

test('a thing without hit points has no «Разрушить» and no hit points on the card; both are in «⋯»', async () => {
  const b = bench({ objects: [gmObject('stool', BOX, { name: 'Табурет' })] });
  const m = mount(b, 'stool');
  assert.equal(button(m.host, 'Разрушить'), null);
  assert.equal(m.host.querySelector('.og-hp'), null);
  assert.deepEqual([...m.host.querySelectorAll('.og-actions button')].map((el) => text(el)), ['👁', 'Настроить', '⋯']);
  assert.ok(openMenu(m).includes('Разрушить'));
  await choose(m, 'Разрушить');
  assert.deepEqual(stubs.breaks, [{ id: 'stool', o: {} }]);
});

test('a thing with hit points keeps them and «Разрушить» on the card, and nothing of them in «⋯»', () => {
  const b = bench({ objects: [crate()] });
  const m = mount(b, 'crate');
  assert.ok(hpField(m.host));
  assert.ok(button(m.host, 'Разрушить'));
  const items = openMenu(m);
  assert.equal(items.includes('Разрушить'), false);
  assert.equal(items.includes('Хиты'), false);
});

test('a destroyed thing without hit points still offers «Починить» on the card', () => {
  const b = bench({ objects: [gmObject('stool', BOX, { name: 'Табурет', wreck: WRECK })] });
  const m = mount(b, 'stool');
  assert.ok(button(m.host, 'Починить'));
  assert.equal(openMenu(m).includes('Разрушить'), false);
});

test('a thing made to be held (Созидание, the Core) keeps «Отдать», «Положить», «Бросить» on the card', () => {
  const b = bench({ objects: [crate({ made: { char: 'akira', cost: 1 } }), gmObject('core', BOX, { name: 'Ядро', memo: { marks: 0, past: [] } })] });
  for (const id of ['crate', 'core']) {
    const m = mount(b, id);
    assert.deepEqual([...m.host.querySelectorAll('.og-hand button')].map((el) => text(el)), ['Отдать', 'Положить', 'Бросить']);
    assert.equal(openMenu(m).includes('Отдать'), false);
  }
});

test('a zone offers no «Разрушить», no hand and of the behaviours only the players’ control, a trap and a light', () => {
  const b = bench({ objects: [gmObject('z', ZONE, { name: 'Огонь' })] });
  const m = mount(b, 'z');
  assert.equal(button(m.host, 'Разрушить'), null);
  assert.deepEqual(openMenu(m), ['Копия', 'В библиотеку', 'Восстановить', 'Управление игроков', 'Ловушка', 'Свет', 'Удалить']);
});

// ── the cards of the behaviours ─────────────────

/** The behaviours whose rows the card draws, in their order. */
const traitRows = (m) => [...m.host.querySelectorAll('[data-trait]')].map((el) => el.getAttribute('data-trait'));
/** The items of «⋯ → Добавить поведение». */
const addItems = (m) => {
  click(m.host.querySelector('.og-more'));
  return [...m.host.querySelectorAll('[role=menuitem]')].filter((el) => el.getAttribute('data-group') === 'Добавить поведение').map((el) => text(el));
};

test('a set of behaviours draws exactly their rows and offers exactly the others that fit', () => {
  const STATES = { kind: 'states', ms: 1000, states: [{ id: 'down', label: 'Опустить' }, { id: 'up', label: 'Поднять', p: [0, 2, 0] }] };
  const cases = [
    ['a plain box', gmObject('box', BOX, { name: 'Коробка' }), [],
      ['Хиты', 'Дверь', 'Управление игроков', 'Переносной', 'Тайник', 'Ловушка', 'Свет', 'Свой эффект']],
    ['a door with hit points, players and a stash', crate({ mech: DOOR, state: { v: 'closed', from: 'closed', since: 1 }, traits: { control: { who: 'party', may: ['operate'] }, container: { inside: 'Ключ' } } }),
      ['hp', 'door', 'control', 'container'], ['Переносной', 'Ловушка', 'Свет', 'Свой эффект']],
    ['a gate of named states with an aura', gmObject('gate', BOX, { name: 'Ворота', mech: STATES, state: { v: 'down', from: 'down', since: 1 }, aura: { r: 1, h: 1, color: '#8a5cd6', look: { ...LOOK, body: 'haze' } } }),
      ['door'], ['Хиты', 'Управление игроков', 'Переносной', 'Тайник', 'Ловушка', 'Свет']],
    ['a zone of rounds with a trap', gmObject('z', ZONE, { name: 'Огонь', rounds: { left: 2, of: 3 }, traits: { trap: { armed: true, note: '' } } }),
      ['trap', 'lasting'], ['Управление игроков', 'Свет']],
    ['a made thing that may be carried', crate({ made: { char: 'ilya', cost: 1 }, traits: { portable: {} } }),
      ['hp', 'hand'], ['Дверь', 'Управление игроков', 'Тайник', 'Ловушка', 'Свет', 'Свой эффект']],
  ];
  for (const [what, o, rows, add] of cases) {
    const m = mount(bench({ objects: [o] }), o.id);
    assert.deepEqual(traitRows(m), rows, what);
    assert.deepEqual(addItems(m), add, what);
  }
  const lift = mount(bench({ pieces: [withStops('lift', 'Подъёмник')] }), 'lift');
  assert.deepEqual(traitRows(lift), ['route'], 'an untouched piece of the scene file');
  assert.deepEqual(addItems(lift), ['Хиты', 'Управление игроков', 'Переносной', 'Тайник', 'Ловушка', 'Свой эффект']);
  const wall = mount(bench({ objects: [gmObject('hall-wall-0', { kind: 'piece' }, { name: 'Стена' })], pieces: [piece('hall-wall-0', 'wall')] }), 'hall-wall-0');
  assert.deepEqual(addItems(wall), ['Хиты'], 'a side of a room');
});

test('«Свет» gives the thing a torch\'s light; its row puts it out, «Настроить» has its tint and reach', async () => {
  const b = bench({ objects: [gmObject('box', BOX, { name: 'Коробка' })] });
  const m = mount(b, 'box');
  openMenu(m);
  await choose(m, 'Свет');
  assert.deepEqual(ops(b)[0].set.traits.light, { r: 9, tone: 'fire', on: true });
  click(button(m.host, 'Погасить'));
  await settle();
  m.paint();
  assert.deepEqual(ops(b)[1].set.traits.light, { r: 9, tone: 'fire', on: false });
  assert.ok(button(m.host, 'Зажечь'));
  click(button(m.host, 'Настроить'));
  m.paint();
  const part = m.host.querySelector('[data-section=light]');
  assert.ok(part.querySelector('input[data-field=light-r]') && part.querySelector('select'));
});

test('«Свой эффект» gives a haze around the base; «Настроить» then tunes it and «Убрать поведение» takes it off', async () => {
  const b = bench({ objects: [gmObject('box', BOX, { name: 'Коробка' })] });
  const m = mount(b, 'box');
  openMenu(m);
  await choose(m, 'Свой эффект');
  const [give] = ops(b);
  assert.equal(give.set.traits.aura.look.body, 'haze');
  click(button(m.host, 'Настроить'));
  m.paint();
  const part = m.host.querySelector('[data-section=aura]');
  assert.ok(part, 'the part of the aura');
  assert.ok(part.querySelector('input[data-field=aura-r]'));
  click(byText(part, 'button', 'Убрать поведение'));
  await settle();
  assert.deepEqual(ops(b)[1], { kind: 'patch', id: 'box', set: { traits: { aura: null } } });
});

test('«Настроить» has a part per behaviour the object has, in order, each folding; one it lacks has none', () => {
  const b = bench({ objects: [crate({ traits: { container: { inside: 'Ключ' }, trap: { armed: true, note: '' } } })] });
  const m = mount(b, 'crate');
  click(button(m.host, 'Настроить'));
  m.paint();
  const parts = () => [...m.host.querySelectorAll('[data-section]')].map((el) => el.getAttribute('data-section'));
  assert.deepEqual(parts(), ['hp', 'container', 'trap']);
  const head = m.host.querySelector('[data-section=hp] .og-section-head');
  assert.equal(head.getAttribute('aria-expanded'), 'true');
  assert.ok(m.host.querySelector('input[data-field=hpMax]'));
  click(head);
  m.paint();
  assert.equal(m.host.querySelector('[data-section=hp] .og-section-head').getAttribute('aria-expanded'), 'false');
  assert.equal(m.host.querySelector('input[data-field=hpMax]'), null);
});

test('«Убрать поведение» of the hit points takes them off; of a stash, the stash', async () => {
  const b = bench({ objects: [crate({ traits: { container: { inside: 'Ключ' } } })] });
  const m = mount(b, 'crate');
  click(button(m.host, 'Настроить'));
  m.paint();
  click(byText(m.host.querySelector('[data-section=container]'), 'button', 'Убрать поведение'));
  await settle();
  click(byText(m.host.querySelector('[data-section=hp]'), 'button', 'Убрать поведение'));
  await settle();
  assert.deepEqual(ops(b), [
    { kind: 'patch', id: 'crate', set: { traits: { container: null } } },
    { kind: 'patch', id: 'crate', set: { traits: { hp: null } } },
  ]);
});

test('on a tablet the card turns, scales and lifts by buttons, as Q, E, the brackets, PageUp and PageDown do', async () => {
  const before = globalThis.matchMedia;
  try {
    const plain = bench({ objects: [crate()] });
    assert.equal(mount(plain, 'crate').host.querySelector('.og-nudge'), null, 'a page with a mouse has the keys');
    globalThis.matchMedia = (q) => ({ matches: q === '(pointer: coarse)', addEventListener() {}, removeEventListener() {} });
    const b = bench({ objects: [crate()] });
    const m = mount(b, 'crate');
    for (const label of ['Повернуть влево', 'Больше', 'Выше']) {
      click([...m.host.querySelectorAll('.og-nudge button')].find((x) => x.getAttribute('aria-label') === label));
      await settle();
    }
    const [turn, scale, lift] = ops(b).map((op) => op.set);
    assert.ok(turn.ry > 0, JSON.stringify(turn));
    assert.ok(scale.s > 1, JSON.stringify(scale));
    assert.ok(lift.p[1] > 0, JSON.stringify(lift));
  } finally {
    globalThis.matchMedia = before;
  }
});
