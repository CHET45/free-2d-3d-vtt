// The tab «Объекты» on the real store over a fake socket: the head row with and without a journal, the undo chords
// by the physical key and their rule for form fields, «Преграды», the reset dialog, the orphan toast, the keys of the
// selected object, no tool row, the sections, and the guard list against the public folders.

import { byText, click, dom, FakeEvent, press, text, type } from '../../table/ui/fake-html.mjs';
import { fakeApp, settle, snapshot, storeBench, tableBench } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { addedV2, patchedV2, viewV2 } from '../../table/objects/view-kit.mjs';

/** The patch of «Хиты» a page sends: the whole behaviour. */
const hpSet = (cur, max, { tough = 0, at0 = 'break' } = {}) => ({ traits: { hp: { cur, max, tough, at0 } } });

const stubs = { settles: [], debris: false };
globalThis.tabStubs = stubs;
const STUBS = {
  break: `export const sendBreak = async (table, layer, id) => ({ ok: true, ids: [id] });
    export const settleLoose = async (table, layer, near) => { globalThis.tabStubs.settles.push(near); };
    export const debrisOn = () => globalThis.tabStubs.debris;
    export const setDebris = (on) => { globalThis.tabStubs.debris = on; };`,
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

// The stand-in page has no window events; the tab's chord listener sits on the window in the capture phase
const windowListeners = new Map();
globalThis.addEventListener = (type, fn) => {
  if (!windowListeners.has(type)) windowListeners.set(type, []);
  windowListeners.get(type).push(fn);
};
globalThis.removeEventListener = (type, fn) => windowListeners.set(type, (windowListeners.get(type) ?? []).filter((f) => f !== fn));

const { adoption, GM_OBJECT_PHRASES, mountObjectsTab } = await import('./tab.ts');

beforeEach(() => {
  dom.reset();
  stubs.settles.length = 0;
});

// fake elements are cyclic: compare them with === only

const BOX = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#8a6d4b' }] } };
const gmObject = (id, body, over = {}) => viewV2({
  view: 'gm', rev: 1, wear: 0,
  id, body, tpl: null, base: null, name: id, note: '', gmNotes: '', p: [0, 0, 0], ry: 0, s: 1,
  hidden: false, gone: false, solid: true, walk: false, hp: 0, hpMax: 0, tough: 0, shatter: false,
  aura: null, wreck: null, rounds: null, by: '', ability: null, cast: null, since: 1,
  ...over,
});
const crate = (over = {}) => gmObject('crate', BOX, { name: 'Ящик', hp: 20, hpMax: 20, ...over });
const piece = (key, kind, name = key) => ({ key, kind, def: { name, note: '', solid: true, walk: false }, level: 'ground' });
const HEAD = { undo: { seq: 7, label: 'разрушение «Шкафчик 3»' }, redo: { seq: 7, label: 'хиты «Ящик»' } };

function fakePieces(list, rooms = []) {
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
    extra: undefined,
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
    boxOf: () => null,
    footprint: () => [],
    focus() {},
    setExtra(fn) {
      l.extra = fn;
    },
    setTipExtra(fn) {
      l.tip = fn;
    },
  };
  return l;
}

function fakeShell() {
  const tabs = [];
  return {
    tabs,
    panel: document.createElement('div'),
    head: document.createElement('div'),
    addTab(def) {
      const body = document.createElement('div');
      document.body.appendChild(body);
      const t = { def, id: def.id, body, badge: '', shown: [], hidden: [], setBadge: (x) => (t.badge = x), onShow: (fn) => t.shown.push(fn), onHide: (fn) => t.hidden.push(fn) };
      tabs.push(t);
      return t;
    },
    show() {},
    current: () => 'objects',
    setWidth() {},
  };
}

/** The tab mounted on a store; `before`: mounted first, the snapshot comes after. */
function bench({ objects = [], pieces = [], head = {}, before = false, sheets = {} } = {}) {
  const b = storeBench({ role: 'gm', name: '' });
  const app = fakeApp();
  app.ctx.pieces = fakePieces(pieces);
  b.table.ctx = app.ctx;
  const s = snapshot({ you: { role: 'gm', name: '' } });
  s.table.env = { block: true, undo: null, redo: null, ...head, objects };
  if (!before) b.connect(s);
  const layer = fakeLayer();
  const shell = fakeShell();
  const handle = mountObjectsTab(shell, b.table, layer, sheets);
  const tab = shell.tabs[0];
  for (const fn of tab.shown) fn();
  if (before) b.connect(s);
  dom.flush();
  b.socket.answer('object:set', ({ op }) => {
    if (op.kind === 'patch') {
      const o = b.store.object(op.id);
      b.socket.fire('delta', { objects: [patchedV2(o, op.set)] });
    }
    return { ok: true, ids: [] };
  });
  return { ...b, app, layer, shell, tab, body: tab.body, handle };
}

const ops = (b) => b.socket.requests('object:set').map((r) => r.op);
/** A key chord as the window hears it first, in the capture phase. */
function chord(target, init) {
  const e = new FakeEvent('keydown', { bubbles: true, ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, ...init });
  e.target = target;
  for (const fn of windowListeners.get('keydown') ?? []) fn(e);
  return e;
}
const button = (b, label) => byText(b.body, 'button', label);

// ── the tab and the head row ──────────────────────────────────────────────────

test('the tab «Объекты» is added with its title and fills the block of the card; dispose takes both back', () => {
  const b = bench({ objects: [crate()] });
  assert.deepEqual(b.tab.def, { id: 'objects', label: 'Объекты', title: 'Объекты сцены, зоны и библиотека', width: 'normal' });
  assert.equal(typeof b.layer.extra, 'function');
  assert.ok(b.layer.extra('crate'));
  const keys = b.app.keys.length;
  b.handle.dispose();
  assert.equal(b.layer.extra, null);
  assert.equal(b.app.keys.length < keys, true);
  assert.equal(windowListeners.get('keydown').length, 0);
});

test('without a journal the undo reads «↶ Нечего отменять» and both buttons rest', () => {
  const b = bench();
  const undo = b.body.querySelector('.og-undo');
  assert.equal(text(undo), '↶ Нечего отменять');
  assert.equal(undo.disabled, true);
  assert.equal(undo.getAttribute('title'), 'Отменить последнее изменение сцены (Ctrl+Z)');
  assert.equal(b.body.querySelector('.og-redo').disabled, true);
  b.handle.dispose();
});

test('with a journal and a redo list the buttons carry the labels and send undo and redo with the shown seq', async () => {
  const b = bench({ head: HEAD });
  const undo = b.body.querySelector('.og-undo');
  const redo = b.body.querySelector('.og-redo');
  assert.equal(text(undo), '↶ разрушение «Шкафчик 3»');
  assert.equal(redo.getAttribute('title'), 'Вернуть отменённое: хиты «Ящик» (Ctrl+Shift+Z)');
  click(undo);
  await settle();
  click(redo);
  await settle();
  assert.deepEqual(ops(b), [{ kind: 'undo', seq: 7 }, { kind: 'redo', seq: 7 }]);
  assert.deepEqual(b.toasts, ['Отменено: разрушение «Шкафчик 3»', 'Возвращено: хиты «Ящик»']);
  b.handle.dispose();
});

test('«Преграды» is pressed while on and sends block', async () => {
  const b = bench({ head: { block: false } });
  const chip = button(b, 'Преграды');
  assert.equal(chip.getAttribute('aria-pressed'), 'false');
  assert.equal(chip.getAttribute('title'), 'Объекты и стены останавливают фигурки игроков. Вас они не останавливают');
  click(chip);
  await settle();
  assert.deepEqual(ops(b), [{ kind: 'block', on: true }]);
  b.handle.dispose();
});

// ── the undo chords ───────────────────────────────────────────────────────────

test('Ctrl+Z sends undo by the physical key, «я» on a Russian layout included; Ctrl+Shift+Z and Ctrl+Y send redo', async () => {
  const b = bench({ head: HEAD });
  const e = chord(document.body, { code: 'KeyZ', key: 'я' });
  assert.equal(e.defaultPrevented, true);
  await settle();
  chord(document.body, { code: 'KeyZ', key: 'Я', shiftKey: true });
  await settle();
  chord(document.body, { code: 'KeyY', key: 'н' });
  await settle();
  chord(document.body, { code: 'KeyZ', key: 'z', ctrlKey: false, metaKey: true });
  await settle();
  chord(document.body, { code: 'KeyZ', key: 'z', ctrlKey: false });
  chord(document.body, { code: 'KeyX', key: 'ч' });
  await settle();
  assert.deepEqual(ops(b), [{ kind: 'undo', seq: 7 }, { kind: 'redo', seq: 7 }, { kind: 'redo', seq: 7 }, { kind: 'undo', seq: 7 }]);
  b.handle.dispose();
});

test('in a text field the chord is left to the browser', async () => {
  const b = bench({ head: HEAD });
  const search = b.body.querySelector('input[type=search]');
  type(search, 'шкаф');
  const e = chord(search, { code: 'KeyZ', key: 'я' });
  await settle();
  assert.equal(e.defaultPrevented, false);
  assert.deepEqual(ops(b), []);
  b.handle.dispose();
});

test('in the hit-point field the chord undoes the scene while the field holds no unsent text, and not while it does', async () => {
  const b = bench({ objects: [crate()], head: HEAD });
  const input = b.body.querySelector('input[data-hp=crate]');
  input.focus();
  assert.equal(chord(input, { code: 'KeyZ', key: 'я' }).defaultPrevented, true);
  await settle();
  type(input, '−3');
  const typed = chord(input, { code: 'KeyZ', key: 'я' });
  assert.equal(typed.defaultPrevented, false);
  await settle();
  assert.deepEqual(ops(b), [{ kind: 'undo', seq: 7 }]);
  press(input, 'Enter');
  await settle();
  assert.deepEqual(ops(b)[1], { kind: 'patch', id: 'crate', set: hpSet(17, 20, { at0: 'stay' }) });
  assert.equal(document.activeElement === input, true, 'the field kept the focus after Enter');
  assert.equal(chord(input, { code: 'KeyZ', key: 'я' }).defaultPrevented, true, 'after Enter the text is sent');
  await settle();
  assert.deepEqual(ops(b)[2], { kind: 'undo', seq: 7 });
  type(input, '5');
  input.blur();
  await settle();
  chord(input, { code: 'KeyZ', key: 'я', shiftKey: true });
  await settle();
  assert.deepEqual(ops(b).at(-1), { kind: 'redo', seq: 7 }, 'after leaving the field the text is sent');
  b.handle.dispose();
});

test('the chords do nothing while a dialog is open', async () => {
  const b = bench({ head: HEAD });
  click(b.body.querySelector('.og-more'));
  dom.flush();
  click(byText(b.body, '[role=menuitem]', 'Вернуть сцену как в файле…'));
  dom.flush();
  assert.ok(b.body.querySelector('[role=dialog]'));
  const e = chord(document.body, { code: 'KeyZ', key: 'я' });
  await settle();
  assert.equal(e.defaultPrevented, false);
  assert.deepEqual(ops(b), []);
  b.handle.dispose();
});

test('hiding the tab closes the reset dialog, so no modal is left behind and Ctrl+Z undoes again', async () => {
  const b = bench({ head: HEAD });
  click(b.body.querySelector('.og-more'));
  dom.flush();
  click(byText(b.body, '[role=menuitem]', 'Вернуть сцену как в файле…'));
  dom.flush();
  assert.ok(document.querySelector('[data-modal]'));
  for (const fn of b.tab.hidden) fn();
  assert.equal(document.querySelector('[data-modal]'), null);
  assert.equal(b.body.querySelector('[role=dialog]'), null);
  const e = chord(document.body, { code: 'KeyZ', key: 'я' });
  assert.equal(e.defaultPrevented, true);
  await settle();
  assert.deepEqual(ops(b), [{ kind: 'undo', seq: 7 }]);
  for (const fn of b.tab.shown) fn();
  dom.flush();
  assert.equal(b.body.querySelector('[role=dialog]'), null, 'showing the tab again does not bring the dialog back');
  b.handle.dispose();
});

// ── the reset dialog ──────────────────────────────────────────────────────────

test('the reset dialog offers the two choices and sends reset with the chosen scope', async () => {
  const b = bench();
  click(b.body.querySelector('.og-more'));
  dom.flush();
  assert.deepEqual(b.body.querySelectorAll('[role=menuitem]').map((el) => text(el)), ['Вернуть сцену как в файле…'], 'nothing to sweep, nothing to lay again');
  click(byText(b.body, '[role=menuitem]', 'Вернуть сцену как в файле…'));
  dom.flush();
  const dialog = b.body.querySelector('[role=dialog]');
  assert.match(text(dialog), /^Вернуть сцену как в файле\?/);
  assert.match(text(dialog), /Только построенное файлом ?Стены, полы и предметы из файла сцены станут целыми и встанут на места\. Поставленные объекты и зоны останутся\./);
  assert.match(text(dialog), /Всё ?Со сцены уйдёт и всё поставленное: объекты, зоны, рисунки\./);
  assert.match(text(dialog), /Отменить можно кнопкой «↶»; копия состояния сохраняется в backups\./);
  click(byText(dialog, 'button', 'Вернуть'));
  await settle();
  assert.deepEqual(ops(b), [{ kind: 'reset', scope: 'scene' }]);
  assert.equal(b.body.querySelector('[role=dialog]'), null);

  click(b.body.querySelector('.og-more'));
  dom.flush();
  click(byText(b.body, '[role=menuitem]', 'Вернуть сцену как в файле…'));
  dom.flush();
  const all = b.body.querySelector('input[value=all]');
  all.checked = true;
  all.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  dom.flush();
  click(byText(b.body.querySelector('[role=dialog]'), 'button', 'Вернуть'));
  await settle();
  assert.deepEqual(ops(b)[1], { kind: 'reset', scope: 'all' });
  b.handle.dispose();
});

test('«Отмена» and Escape close the dialog without a request; «Убрать все обломки» sweeps the scene where pieces lie', async () => {
  const b = bench({ objects: [crate({ wreck: { at: 1, hpBefore: 5, colors: ['#777777'], pieces: [{ i: 0, p: [0, 0, 0], q: [0, 0, 0, 1] }] } })] });
  const open = () => {
    click(b.body.querySelector('.og-more'));
    dom.flush();
    click(byText(b.body, '[role=menuitem]', 'Вернуть сцену как в файле…'));
    dom.flush();
  };
  open();
  click(byText(b.body.querySelector('[role=dialog]'), 'button', 'Отмена'));
  dom.flush();
  assert.equal(b.body.querySelector('[role=dialog]'), null);
  open();
  press(b.body.querySelector('[role=dialog] input'), 'Escape');
  dom.flush();
  assert.equal(b.body.querySelector('[role=dialog]'), null);
  click(b.body.querySelector('.og-more'));
  dom.flush();
  click(byText(b.body, '[role=menuitem]', 'Убрать все обломки'));
  await settle();
  assert.deepEqual(ops(b), [{ kind: 'sweep', ids: null }]);
  b.handle.dispose();
});

test('«Обломки при разрушении» in the scene menu is off at first and switches the pieces of a break in this browser', () => {
  stubs.debris = false;
  const b = bench();
  click(b.body.querySelector('.og-more'));
  dom.flush();
  const sw = () => b.body.querySelector('[role=menuitemcheckbox]');
  assert.equal(text(sw()), '☐ Обломки при разрушении');
  assert.equal(sw().getAttribute('aria-checked'), 'false');
  click(sw());
  dom.flush();
  assert.equal(stubs.debris, true);
  assert.equal(sw().getAttribute('aria-checked'), 'true', 'the menu stays open and shows the switch on');
  click(sw());
  dom.flush();
  assert.equal(stubs.debris, false);
  b.handle.dispose();
});

test('Escape at order 40 closes an open menu', () => {
  const b = bench();
  click(b.body.querySelector('.og-more'));
  dom.flush();
  assert.ok(b.body.querySelector('[role=menu]'));
  assert.equal(b.app.keys.find((k) => k.code === 'Escape' && k.order === 40) !== undefined, true);
  assert.equal(b.app.key('Escape'), true);
  dom.flush();
  assert.equal(b.body.querySelector('[role=menu]'), null);
  b.handle.dispose();
});

// ── orphans ───────────────────────────────────────────────────────────────────

test('orphans found after the first snapshot are told once', async () => {
  const b = bench({ objects: [gmObject('lost', { kind: 'piece' }, { name: 'Старый шкаф' })], before: true });
  assert.deepEqual(b.toasts, ['Записей без пары в файле сцены: 1. Они на вкладке «Объекты»']);
  assert.equal(b.tab.badge, '1');
  b.delta({ objects: [gmObject('gone-too', { kind: 'piece' }, { name: 'Ещё один' })] });
  await settle();
  assert.equal(b.toasts.length, 1);
  b.handle.dispose();
});

test('every authored thing is adopted at once so it can be charged without moving it first; walls and floors are untouched', async () => {
  const charged = (key, extra) => ({ ...piece(key, 'thing'), def: { name: key, note: '', solid: true, walk: false, ...extra } });
  const b = bench({ pieces: [charged('core', { remember: true }), charged('urn', { cursed: true }), piece('desk', 'thing'), piece('wall', 'wall')] });
  await settle();
  const adds = ops(b).filter((op) => op.kind === 'add').flatMap((op) => op.items);
  assert.deepEqual(adds.map((i) => [i.id, i.traits?.['jjk.cursed'] !== undefined, i.traits?.['jjk.memo'] !== undefined]), [['core', false, true], ['urn', true, false], ['desk', false, false]]);
  b.handle.dispose();
});

test('adoption gives the record the behaviours of the scene file and of gm.ts, the latter winning a key both name', () => {
  const table = { ctx: { pieces: fakePieces([]) } };
  const crate = { ...piece('crate', 'thing', 'Ящик'), def: { ...piece('crate', 'thing', 'Ящик').def, traits: { portable: {}, control: { who: 'party', may: ['move'] } } } };
  const sheets = { crate: { hp: 5, tough: 0, shatter: true, gmNotes: '', traits: { trap: { armed: true, note: 'Игла' }, control: { who: ['ilya'], may: ['carry'] } } } };
  assert.deepEqual(adoption(table, sheets, crate).traits, {
    ...hpSet(5, 5).traits, portable: {}, control: { who: ['ilya'], may: ['carry'] }, trap: { armed: true, note: 'Игла' },
  });
  assert.deepEqual(adoption(table, {}, crate).traits, { portable: {}, control: { who: 'party', may: ['move'] } });
  assert.notEqual(adoption(table, {}, crate).traits.control, crate.def.traits.control);
  assert.equal('traits' in adoption(table, {}, piece('desk', 'thing')), false);
});

test('a piece adopted with a public behaviour reaches players at once; with only the GM’s own it stays untouched for them', async () => {
  const { addObjects, isPristine } = await import('../../../shared/objects/rules.ts');
  const table = { ctx: { pieces: fakePieces([]) } };
  const empty = { scene: 's', block: true, seq: 0, objects: [], undo: [], redo: [] };
  const adopted = (p, sheets = {}) => addObjects(empty, [adoption(table, sheets, p)], [], 1).objects[0];
  const lever = { ...piece('lever', 'thing'), def: { ...piece('lever', 'thing').def, traits: { control: { who: 'party', may: ['operate'] } } } };
  assert.equal(isPristine(adopted(lever)), false);
  const chest = piece('chest', 'thing');
  assert.equal(isPristine(adopted(chest, { chest: { hp: 0, tough: 0, shatter: false, gmNotes: '', traits: { trap: { armed: true, note: 'Игла' } } } })), true);
  assert.equal(isPristine(adopted(chest)), true);
});

test('the hint of the scene shows under the hover tip of an object on the GM page', () => {
  const b = bench({ objects: [crate()], pieces: [piece('desk', 'thing')], sheets: { desk: { hp: 0, tough: 0, shatter: false, gmNotes: 'Сл 12' } } });
  assert.equal(b.layer.tip('desk'), 'Сл 12');
  assert.equal(b.layer.tip('crate'), '');
  b.handle.dispose();
  assert.equal(b.layer.tip, null);
});

test('a thing removed by reset is adopted again immediately after a successful first adoption', async () => {
  const b = bench({ pieces: [piece('desk', 'thing')] });
  for (const pending of b.socket.waiting.splice(0)) pending.done(null, { ok: true, ids: ['desk'] });
  await settle();
  b.delta({ objects: [gmObject('desk', { kind: 'piece' })] });
  await settle();
  const before = ops(b).filter((op) => op.kind === 'add').length;
  b.delta({ gone: { objects: ['desk'] } });
  await settle();
  assert.equal(ops(b).filter((op) => op.kind === 'add').length, before + 1);
  b.handle.dispose();
});

test('a scene without orphans says nothing', () => {
  const b = bench({ objects: [crate()], pieces: [piece('desk', 'thing')] });
  assert.deepEqual(b.toasts, []);
  b.handle.dispose();
});

// ── keys of the selected object ───────────────────────────────────────────────

test('Q and E come after the figurine\'s keys; on a selected object they turn it', async () => {
  const b = bench({ objects: [crate()] });
  const q = b.app.keys.find((k) => k.code === 'KeyQ');
  assert.equal(q.order, -1);
  b.layer.select('crate');
  // a selected figurine answers first: its binding at order 0 takes the key
  const off = b.app.ctx.input.bindKey('KeyQ', () => true, 0);
  assert.equal(b.app.key('KeyQ'), true);
  await settle();
  assert.deepEqual(ops(b), []);
  off();
  assert.equal(b.app.key('KeyQ'), true);
  await settle();
  assert.equal(b.app.key('KeyE', { shift: true }), true);
  await settle();
  const quarter = Math.round((Math.PI / 4) * 1e4) / 1e4;
  const back = Math.round((Math.PI / 4 - Math.PI / 12) * 1e4) / 1e4;
  assert.deepEqual(ops(b), [{ kind: 'patch', id: 'crate', set: { ry: quarter } }, { kind: 'patch', id: 'crate', set: { ry: back } }]);
  b.handle.dispose();
});

test('[ and ] scale, PageUp and PageDown lift, H hides, Delete removes the selected object', async () => {
  const b = bench({ objects: [crate()] });
  b.layer.select('crate');
  for (const code of ['BracketRight', 'PageUp', 'KeyH']) {
    assert.equal(b.app.key(code), true);
    await settle();
  }
  assert.equal(b.app.key('Delete'), true);
  await settle();
  assert.deepEqual(ops(b), [
    { kind: 'patch', id: 'crate', set: { s: 1.1 } },
    { kind: 'patch', id: 'crate', set: { p: [0, 0.1, 0] } },
    { kind: 'patch', id: 'crate', set: { hidden: true } },
    { kind: 'remove', ids: ['crate'] },
  ]);
  assert.deepEqual(b.toasts, ['Удалено: Ящик · Ctrl+Z — вернуть']);
  b.handle.dispose();
});

test('without a selected object the keys pass; a wall is not turned and a floor not hidden', async () => {
  const b = bench({
    objects: [gmObject('hall-wall-0', { kind: 'piece' }, { name: 'Стена' }), gmObject('hall-floor', { kind: 'piece' }, { name: 'Пол' })],
    pieces: [piece('hall-wall-0', 'wall'), piece('hall-floor', 'floor')],
  });
  assert.equal(b.app.key('KeyQ'), false);
  assert.equal(b.app.key('KeyH'), false);
  b.layer.select('hall-wall-0');
  assert.equal(b.app.key('KeyQ'), false);
  assert.equal(b.app.key('BracketLeft'), false);
  b.layer.select('hall-floor');
  assert.equal(b.app.key('KeyH'), false);
  await settle();
  assert.deepEqual(ops(b), []);
  b.handle.dispose();
});

// ── tools and sections ────────────────────────────────────────────────────────

test('no tool row: «Пролом», «Рисовать» and «Вырезать» are gone, and B is not bound', () => {
  const b = bench();
  assert.equal(b.body.querySelector('.og-toolrow'), null);
  assert.equal(b.body.querySelector('.og-panel'), null);
  for (const word of ['Пролом', 'Рисовать', 'Вырезать']) assert.ok(!b.body.textContent.includes(word), word);
  assert.notEqual(b.app.key('KeyB'), true);
  b.handle.dispose();
});

test('the sections «На сцене» and «Библиотека»; the choice is remembered on the device', () => {
  const b = bench();
  const [scene, library] = b.body.querySelectorAll('.og-seg button');
  assert.equal(text(scene), 'На сцене');
  assert.equal(scene.getAttribute('aria-selected'), 'true');
  assert.equal(b.body.querySelector('.og-library').hidden, true);
  click(library);
  dom.flush();
  assert.equal(b.body.querySelector('.og-library').hidden, false);
  assert.equal(b.body.querySelector('.og-scene').hidden, true);
  b.handle.dispose();
  const again = bench();
  assert.equal(again.body.querySelector('.og-seg button[aria-selected=true]').textContent.trim(), 'Библиотека');
  again.handle.dispose();
});

test('showLibrary (the row «Объект или зона» of «Инструменты») opens the console at «Объекты», on «Библиотека»', () => {
  const b = bench();
  const shown = [];
  b.shell.show = (id) => shown.push(id);
  assert.equal(b.body.querySelector('.og-library').hidden, true);
  b.handle.showLibrary();
  dom.flush();
  assert.deepEqual(shown, ['objects']);
  assert.equal(b.body.querySelector('.og-library').hidden, false);
  assert.equal(b.body.querySelector('.og-seg button[aria-selected=true]').textContent.trim(), 'Библиотека');
  b.handle.dispose();
});

// ── the guard list ────────────────────────────────────────────────────────────

test('no phrase of GM_OBJECT_PHRASES occurs in a .ts file under engine/table, engine/net, engine/fx or shared', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.ts')) files.push(path);
    }
  };
  for (const dir of ['engine/table', 'engine/net', 'engine/fx', 'shared']) walk(join(root, dir));
  assert.ok(files.length > 50);
  assert.equal(GM_OBJECT_PHRASES.length, 19);
  const found = files.flatMap((f) => {
    const source = readFileSync(f, 'utf8');
    return GM_OBJECT_PHRASES.filter((p) => source.includes(p)).map((p) => `${f}: ${p}`);
  });
  assert.deepEqual(found, []);
});

test('on the GM page H hides the selected object and keeps the interface; with nothing selected H is the clean scene', async () => {
  // the real table, whose H at order -5 is the clean scene, under the tab's H at order 0
  const b = tableBench({ role: 'gm', name: '' });
  b.app.ctx.pieces = fakePieces([]);
  const s = snapshot({ you: { role: 'gm', name: '' } });
  s.table.env = { block: true, undo: null, redo: null, objects: [crate()] };
  b.connect(s);
  const layer = fakeLayer();
  const handle = mountObjectsTab(fakeShell(), b.table, layer, {});
  b.socket.answer('object:set', () => ({ ok: true, ids: [] }));
  const shell = b.app.ctx.ui.shell;
  layer.select('crate');
  assert.equal(b.app.key('KeyH'), true);
  await settle();
  assert.deepEqual(ops(b), [{ kind: 'patch', id: 'crate', set: { hidden: true } }]);
  assert.equal(shell.clean(), false);
  assert.equal(b.app.key('KeyH', { repeat: true }), false);
  layer.select(null);
  assert.equal(b.app.key('KeyH'), true);
  assert.equal(shell.clean(), true);
  assert.equal(ops(b).length, 1);
  handle.dispose();
});
