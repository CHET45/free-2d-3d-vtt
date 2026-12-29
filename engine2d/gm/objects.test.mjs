// The 2D placing of a zone: a click keeps the item's size, a press and a pull sizes it, Q turns it, Shift keeps the
// mode, «Скрытно» goes with it, off the map nothing is sent, Escape leaves nothing behind.
import { byText, click, dom, FakeEvent } from '../../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { createFloors } = await import('../../engine/floors/core.ts');
const { allow, gmObjectBlock, mountObjects2d, placeObject2d } = await import('./objects.ts');
const { render } = await import('lit-html');
const { settle, snapshot, tableBench } = await import('../../engine/table/ui/bench.mjs');
const { setObjectsHidden } = await import('../../engine/gm/objects/place-core.ts');

const LOOK = { body: 'flat', pattern: 'none', fill: 0.3, edge: 0.9, motion: 'still' };
const zone = (area, over = {}) => ({ body: { kind: 'zone', area, h: 0, look: LOOK, color: '#c03030' }, name: 'Печать', ...over });

function page() {
  let mode = null;
  const sent = [];
  const toasts = [];
  const hud = dom.document.createElement('div');
  const ctx = {
    size: { w: 40, h: 30 }, floors: createFloors({ places: [], image: '' }), floorButtons: { hint() {}, setOpener() {}, dispose() {} },
    ui: { hud, flashHint() {} },
    // a screen pixel is a map decimetre
    toMap: (x, y) => [x / 10, y / 10],
    addDraw: () => () => {},
    markDirty() {},
    input: {
      enter: (m) => (mode = m),
      leave(id) {
        if (mode?.id !== id) return;
        const m = mode;
        mode = null;
        m.exit?.('leave');
      },
    },
  };
  const store = {
    objects: () => [],
    objectSet: async (op) => (sent.push(op), { ok: true, ids: [`o${sent.length}`] }),
  };
  const table = { ctx, slots: {}, store, toast: (t) => toasts.push(t) };
  const ptr = (x, z, o = {}) => ({ id: 1, x: x * 10, y: z * 10, button: 0, buttons: 0, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...o });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  return { table, mode: () => mode, sent, toasts, hud, ptr, tick };
}

beforeEach(() => {
  dom.reset();
  setObjectsHidden(false);
});

test('a click puts the zone at its size, then the mode ends', async () => {
  const p = page();
  const done = placeObject2d(p.table, zone({ shape: 'circle', r: 2 }));
  assert.equal(p.mode().id, 'place-object');
  assert.match(p.hud.textContent, /Печать/);
  p.mode().click(p.ptr(10, 12));
  assert.equal(p.mode(), null);
  assert.equal(await done, 'o1');
  const item = p.sent[0].items[0];
  assert.deepEqual(item.p, [10, 0, 12]);
  assert.deepEqual(item.body.area, { shape: 'circle', r: 2 });
  assert.equal(item.hidden, false);
  assert.equal(p.hud.textContent, '', 'the bar goes');
});

test('a press at the centre and a pull sizes a circle; Shift keeps the mode', async () => {
  const p = page();
  placeObject2d(p.table, zone({ shape: 'circle', r: 2 }));
  const g = p.mode().down(p.ptr(10, 10));
  g.move(p.ptr(13, 14));
  g.end(p.ptr(13, 14, { shift: true }), 'drag');
  await p.tick();
  assert.deepEqual(p.sent[0].items[0].body.area, { shape: 'circle', r: 5 });
  assert.equal(p.mode()?.id, 'place-object', 'Shift keeps placing');
  p.table.ctx.input.leave('place-object');
});

test('Q turns it, «Скрытно» of the device goes with it, off the map nothing is sent', async () => {
  setObjectsHidden(true);
  const p = page();
  const done = placeObject2d(p.table, zone({ shape: 'rect', len: 4, w: 2 }));
  assert.equal(p.mode().key({ code: 'KeyQ', shift: false }), true);
  p.mode().click(p.ptr(50, 10));
  assert.equal(p.sent.length, 0, 'off the map');
  p.mode().click(p.ptr(5, 5));
  await done;
  const item = p.sent[0].items[0];
  assert.equal(item.ry, 0.785);
  assert.equal(item.hidden, true);
});

test('Escape leaves nothing behind', async () => {
  const p = page();
  const done = placeObject2d(p.table, zone({ shape: 'circle', r: 2 }));
  p.table.ctx.input.leave('place-object');
  assert.equal(await done, null);
  assert.equal(p.sent.length, 0);
  assert.equal(p.hud.textContent, '');
});

test('a thing is put down by a click at its own size; a press does not size it', async () => {
  const p = page();
  const box = { body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#a07a4a' }] } }, name: 'Ящик' };
  const done = placeObject2d(p.table, box);
  assert.equal(p.mode().down(p.ptr(4, 4)), null);
  p.mode().click(p.ptr(4, 6));
  await done;
  assert.deepEqual(p.sent[0].items[0].p, [4, 0, 6]);
  assert.deepEqual(p.sent[0].items[0].body, box.body);
});

test('the card of a thing takes a picture, shows it large on request and gives the colours back', async () => {
  const p = page();
  const thing = { view: 'gm', id: 'o1', name: 'Стол', hidden: false, ry: 0, body: { kind: 'shape' }, traits: { picture: { top: 'a.webp' } } };
  Object.assign(p.table.store, { object: () => thing, phase: () => 'ready' });
  const host = dom.document.createElement('div');
  const paint = () => render(gmObjectBlock(p.table, 'o1'), host);
  paint();
  const box = host.querySelector('input[type="checkbox"]');
  box.checked = true;
  box.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  assert.deepEqual(p.sent.at(-1), { kind: 'patch', id: 'o1', set: { traits: { picture: { top: 'a.webp', card: 'a.webp' } } } });
  click(byText(host, 'button', 'Без картинки'));
  assert.deepEqual(p.sent.at(-1).set, { traits: { picture: null } });
  thing.traits = {};
  paint();
  assert.equal(host.querySelector('input[type="checkbox"]'), null);
  assert.match(host.textContent, /Загрузить…/);
  thing.body = { kind: 'zone' };
  paint();
  assert.doesNotMatch(host.textContent, /Картинка/, 'a zone has none');
});

test('the library is asked for again whenever the section opens: a list that never came does not leave it empty', async () => {
  const b = tableBench({ role: 'gm', name: 'Ведущий' });
  b.connect(snapshot({ you: { role: 'gm', name: 'Ведущий' } }));
  let answer = { ok: false, code: 'timeout' };
  b.socket.answer('object:lib', () => answer);
  let shown = null;
  const body = document.createElement('div');
  document.body.appendChild(body);
  mountObjects2d(b.table, { addTab: () => ({ body, onShow: (fn) => { shown = fn; } }), show() {} });
  await settle();
  assert.equal(byText(body, 'button', 'Ящик'), null);
  answer = { ok: true, issues: [], items: [{ id: 'crate', group: 'Улица', name: 'Ящик', note: '', body: { kind: 'shape', shape: { kind: 'parts', parts: [] } }, hidden: false }] };
  shown?.();
  await settle();
  assert.ok(byText(body, 'button', 'Ящик'));
});

test('the card of a portable thing lets the players take it in hand; what else they may stays', () => {
  const p = page();
  const thing = { view: 'gm', id: 'o1', name: 'Фонарь', hidden: false, ry: 0, body: { kind: 'shape' }, traits: { portable: {} } };
  Object.assign(p.table.store, { object: () => thing, phase: () => 'ready' });
  const host = dom.document.createElement('div');
  render(gmObjectBlock(p.table, 'o1'), host);
  const box = host.querySelector('input[type="checkbox"]');
  assert.equal(box.checked, false);
  box.checked = true;
  box.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  assert.deepEqual(p.sent.at(-1), { kind: 'patch', id: 'o1', set: { traits: { control: { who: 'party', may: ['carry'] } } } });
  // the right to move it as well, for players who take it from afar
  thing.traits.control = { who: 'party', may: ['carry'] };
  render(gmObjectBlock(p.table, 'o1'), host);
  const far = host.querySelector('input[data-right="move"]');
  assert.deepEqual([host.querySelector('input[data-right="carry"]').checked, far.checked], [true, false]);
  assert.match(far.closest('label').textContent, /Игроки могут двигать её издалека/);
  far.checked = true;
  far.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  assert.deepEqual(p.sent.at(-1), { kind: 'patch', id: 'o1', set: { traits: { control: { who: 'party', may: ['carry', 'move'] } } } });
  assert.deepEqual(allow({ who: ['rin'], may: ['move'] }, 'carry', true), { who: ['rin'], may: ['move', 'carry'] });
  assert.deepEqual(allow({ who: ['rin'], may: ['move', 'carry'] }, 'move', false), { who: ['rin'], may: ['carry'] });
  assert.equal(allow({ who: 'party', may: ['carry'] }, 'carry', false), null);
  thing.traits = {};
  render(gmObjectBlock(p.table, 'o1'), host);
  assert.equal(host.querySelector('input[type="checkbox"]'), null, 'one that is not portable');
});

test('a right of one character stays his: the box names him, and off and on again gives it to him, not to the party', () => {
  const p = page();
  const thing = { view: 'gm', id: 'o1', name: 'Фонарь', hidden: false, ry: 0, body: { kind: 'shape' }, traits: { portable: {}, control: { who: ['rin', 'mio'], may: ['carry'] } } };
  const names = new Map([['rin', { name: 'Рин' }], ['mio', { name: 'Мио' }]]);
  Object.assign(p.table.store, { object: (id) => ({ ...thing, id }), phase: () => 'ready', char: (id) => names.get(id) });
  const host = dom.document.createElement('div');
  const turn = (right, on, id = 'o1') => {
    render(gmObjectBlock(p.table, id), host);
    const box = host.querySelector(`input[data-right="${right}"]`);
    box.checked = on;
    box.dispatchEvent(new FakeEvent('change', { bubbles: true }));
    thing.traits = { portable: {}, control: p.sent.at(-1).set.traits.control };
    return thing.traits.control;
  };
  const labels = () => (render(gmObjectBlock(p.table, 'o1'), host), [...host.querySelectorAll('input[data-right]')].map((x) => x.closest('label').textContent.trim()));
  const named = ['Могут взять вещь в руку: Рин, Мио', 'Могут двигать её издалека: Рин, Мио'];
  assert.deepEqual(labels(), named);
  assert.equal(turn('carry', false), null);
  assert.deepEqual(labels(), named, 'whom it will go to when it is put back');
  assert.deepEqual(turn('carry', true), { who: ['rin', 'mio'], may: ['carry'] });
  // one of them is gone by then
  turn('carry', false);
  names.delete('mio');
  assert.deepEqual(turn('move', true), { who: ['rin'], may: ['move'] });
  turn('move', false);
  names.clear();
  assert.deepEqual(turn('carry', true), { who: 'party', may: ['carry'] });
  assert.match(labels()[0], /^Игроки могут взять/);
  // another thing knows nothing of it
  thing.traits = { portable: {} };
  assert.deepEqual(turn('carry', true, 'o2'), { who: 'party', may: ['carry'] });
});
