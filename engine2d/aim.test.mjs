// The 2D aim against stand-ins of the map and the figurines: the hint, the read-out, the targets ringed, the cast's
// aim, the amber past the range, Escape and a caster gone.
import { dom } from '../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { createFloors } = await import('../engine/floors/core.ts');
const { createAiming2d, AIM_MODE } = await import('./aim.ts');

function page(o = {}) {
  const figures = { me: [5, 5], foe: [9, 5], far: [25, 5], near: [6, 7] };
  let mode = null;
  const marks = new Map();
  const drawn = [];
  const views = [];
  const hints = [];
  const moved = [];
  const labelLayer = dom.document.createElement('div');
  const ctx = {
    size: { w: 30, h: 30 }, floors: createFloors({ places: [], image: '' }), floorButtons: { hint() {}, setOpener() {}, dispose() {} },
    map: { grid: { step: 1.5, snap: o.snap === true, offset: [0, 0] } },
    room: () => ({ x: 0, y: 0, w: 300, h: 300 }),
    toScreen: (x, z) => [x * 10, z * 10],
    locked: () => false,
    view: () => ({ x: 0, y: 0, scale: 10 }),
    setView: (v) => moved.push(v),
    state: { grid: true },
    onView: (fn) => (views.push(fn), () => {}),
    ui: { labelLayer, flashHint: (t) => hints.push(t) },
    // a screen pixel is a map decimetre
    toMap: (x, y) => [x / 10, y / 10],
    addDraw: () => () => {},
    addFrame: () => () => {},
    markDirty() {},
    input: {
      enter(m) {
        mode?.exit?.('replaced');
        mode = m;
      },
      leave(id) {
        if (mode?.id !== id) return;
        const m = mode;
        mode = null;
        m.exit?.('leave');
      },
      mode: () => mode?.id ?? null,
    },
  };
  const lifts = o.lifts ?? {};
  const tokens = {
    at: (id) => figures[id] ?? null,
    radius: () => 0.5,
    lift: (id) => lifts[id] ?? 0,
    facing: () => 0,
    ids: () => Object.keys(figures),
    pick(px, py) {
      const [x, z] = [px / 10, py / 10];
      for (const [id, [fx, fz]] of Object.entries(figures)) if (Math.hypot(x - fx, z - fz) < 0.5) return id;
      return null;
    },
    mark: (by, ids, color) => marks.set(by, { ids: [...ids], color }),
    onDraw: (fn) => (drawn.push(fn), () => {}),
  };
  const aiming = createAiming2d({ ctx, store: { token: () => undefined, object: () => undefined, nameOf: (id) => id.toUpperCase() } }, tokens, o);
  const ptr = (id) => ({ x: figures[id][0] * 10, y: figures[id][1] * 10, mouse: true, alt: false, shift: false });
  return { aiming, ctx, figures, marks, hints, labelLayer, mode: () => mode, ptr, drawn, views, moved, key: (code, more = {}) => mode.key({ code, key: code, shift: false, repeat: false, ...more }) };
}

const card = (target, range = 30) => ({ id: 'zap', name: 'Удар', icon: { glyph: '✦', color: '#c8644a' }, range, target });

test('a figurine picked within the range casts at it, with the distance at the aimed point', () => {
  const p = page();
  let result;
  p.aiming.begin(card({ kind: 'token' }), 'me', (r) => (result = r));
  assert.equal(p.mode()?.id, AIM_MODE);
  assert.equal(p.aiming.active()?.hint, 'Выберите фигурку');
  p.mode().hover(p.ptr('foe'));
  assert.equal(p.aiming.active()?.ready, true);
  assert.deepEqual(p.marks.get('aim').ids, ['foe']);
  assert.match(p.labelLayer.textContent, /4 м \(13 фт\) · 2,7 кл\./);
  p.ctx.state.grid = false;
  p.mode().hover(p.ptr('foe'));
  assert.doesNotMatch(p.labelLayer.textContent, /кл\./, 'no cells without the grid');
  p.mode().click(p.ptr('foe'));
  assert.equal(result.aim.token, 'foe');
  assert.equal(p.mode(), null, 'the aim mode ends');
  assert.deepEqual(p.marks.get('aim').ids, [], 'the rings go');
  assert.equal(p.aiming.active(), null);
});

test('past the range the aim turns amber and waits for the caster to come closer', () => {
  const p = page();
  let result = 'none';
  p.aiming.begin(card({ kind: 'token' }, 30), 'me', (r) => (result = r));
  p.mode().click(p.ptr('far'));
  assert.equal(result, 'none', 'no cast');
  assert.equal(p.aiming.active()?.hint, 'Вне дальности — подойдите ближе');
  assert.equal(p.marks.get('aim').color, '#ffb84d');
  assert.match(p.labelLayer.textContent, /вне дальности на/);
  assert.deepEqual(p.hints, ['Вне дальности — подойдите ближе']);
});

test('beside the range the read-out never argues with it: no more feet than the range while it reaches, more past it', () => {
  const said = (m, range, roll) => {
    const p = page();
    p.ctx.state.grid = false;
    p.figures.foe = [p.figures.me[0] + m, p.figures.me[1]];
    p.aiming.begin({ ...card({ kind: 'token' }, range), roll }, 'me', () => {});
    p.mode().hover(p.ptr('foe'));
    return [...p.labelLayer.querySelector('.ruler-label')?.childNodes ?? p.labelLayer.childNodes].map((n) => n.textContent).join(' | ');
  };
  assert.equal(said(36.5, 120), '36 м (120 фт)', '119,8 exact feet');
  assert.equal(said(37.5, 120), '37,5 м (125 фт) | вне дальности на 1,5 м (5 фт)');
  assert.equal(said(1.5, 5), '1,5 м (5 фт)');
  assert.equal(said(18.4, 120, { near: 60 }), '18 м (60 фт)', 'no disadvantage yet');
  assert.equal(said(18.6, 120, { near: 60 }), '18,6 м (62 фт) | дальняя дистанция: помеха');
});

test('a figurine standing high is that much farther: in range on the map, out of it in the air', () => {
  // the foe is 4 m away on the map; 3 m up it is 5 m away, past a range of 15 feet (4,6 m)
  const range = 15;
  const low = page();
  low.aiming.begin(card({ kind: 'token' }, range), 'me', () => {});
  low.mode().hover(low.ptr('foe'));
  assert.equal(low.aiming.active()?.ready, true);
  const high = page({ lifts: { foe: 3 } });
  high.aiming.begin(card({ kind: 'token' }, range), 'me', () => {});
  high.mode().hover(high.ptr('foe'));
  assert.equal(high.aiming.active()?.ready, false);
  assert.match(high.labelLayer.textContent, /^5 м \(17 фт\)/);
  assert.match(high.labelLayer.textContent, /вне дальности на/);
  const both = page({ lifts: { foe: 3, me: 3 } });
  both.aiming.begin(card({ kind: 'token' }, range), 'me', () => {});
  both.mode().hover(both.ptr('foe'));
  assert.equal(both.aiming.active()?.ready, true, 'both as high: the map alone');
});

test('an area on a point reaches the figurines inside it, the caster aside', () => {
  const p = page();
  let result;
  p.aiming.begin(card({ kind: 'point', area: { shape: 'circle', radius: 10 } }), 'me', (r) => (result = r));
  p.mode().hover({ x: 60, y: 60, mouse: true });
  p.aiming.confirm();
  assert.deepEqual(result.aim.targets.sort(), ['foe', 'near'], 'the caster is not among them');
  assert.deepEqual(result.aim.point, [6, 0, 6]);
});

test('Escape, a new aim and a caster gone each end the aim with nothing', () => {
  const p = page();
  const results = [];
  p.aiming.begin(card({ kind: 'token' }), 'me', (r) => results.push(r));
  p.ctx.input.leave(AIM_MODE);
  assert.deepEqual(results, [null]);
  p.aiming.begin(card({ kind: 'token' }), 'me', (r) => results.push(r));
  p.aiming.begin(card({ kind: 'token' }), 'me', (r) => results.push(r));
  assert.deepEqual(results, [null, null]);
  delete p.figures.me;
  for (const fn of p.drawn) fn({});
  assert.deepEqual(results, [null, null, null]);
});

test('an ability on oneself without an area casts at once', () => {
  const p = page();
  let result;
  p.aiming.begin(card({ kind: 'self' }, null), 'me', (r) => (result = r));
  assert.ok(result);
  assert.equal(p.mode(), null);
});

test('an ability that may aim at a thing takes the charged one under the pointer, named as the object and no figurine', () => {
  const p = page({ pickThing: (px, py) => (Math.hypot(px / 10 - 7, py / 10 - 5) < 0.6 ? { id: 'vase', p: [7, 0, 5], r: 0.4, cursed: true } : null) });
  let result;
  p.aiming.begin(card({ kind: 'token', objects: 'cursed' }), 'me', (r) => (result = r));
  assert.equal(p.aiming.active()?.hint, 'Выберите фигурку или заряженный предмет');
  p.mode().hover({ x: 70, y: 50, mouse: true, alt: false, shift: false });
  assert.equal(p.aiming.active()?.ready, true);
  assert.deepEqual(p.marks.get('aim').ids, [], 'no figurine ringed');
  p.mode().click({ x: 70, y: 50, mouse: true, alt: false, shift: false });
  assert.equal(result.aim.object, 'vase');
  assert.equal(result.aim.token, null);
});

test('the view moving under a still pointer aims anew at what is under it now', () => {
  const p = page();
  p.aiming.begin(card({ kind: 'point', area: { shape: 'circle', radius: 5 } }), 'me', () => {});
  p.mode().hover({ x: 60, y: 60, mouse: true });
  const before = p.marks.get('aim').ids.slice();
  // the map shifted: the same pixel is now over the foe
  p.ctx.toMap = (x, y) => [x / 10 + 3, y / 10 - 1];
  for (const fn of p.views) fn();
  assert.notDeepEqual(p.marks.get('aim').ids, before);
  assert.ok(p.marks.get('aim').ids.includes('foe'));
});

test('a finger lifted off its target: the map moves and the aim stays on it, a point stays the same point', () => {
  const p = page();
  let result;
  p.aiming.begin(card({ kind: 'token' }), 'me', (r) => (result = r));
  p.mode().click({ ...p.ptr('foe'), mouse: false });
  assert.equal(result, undefined, 'a touch only picks');
  assert.equal(p.aiming.active()?.ready, true);
  const toMap = p.ctx.toMap;
  // the map dragged: the caster's own cell is under the old pixel now
  p.ctx.toMap = (x, y) => [x / 10 - 3, y / 10 + 2];
  for (const fn of p.views) fn();
  p.aiming.confirm();
  assert.equal(result.aim.token, 'foe');

  p.ctx.toMap = toMap;
  p.aiming.begin(card({ kind: 'point', area: { shape: 'circle', radius: 5 } }), 'me', (r) => (result = r));
  p.mode().click({ x: 60, y: 60, mouse: false });
  p.ctx.toMap = (x, y) => [x / 10 + 5, y / 10];
  for (const fn of p.views) fn();
  p.aiming.confirm();
  assert.deepEqual(result.aim.point, [6, 0, 6]);

  p.ctx.toMap = toMap;
  p.aiming.begin(card({ kind: 'token' }), 'me', (r) => (result = r));
  p.mode().click({ ...p.ptr('foe'), mouse: false });
  p.mode().click({ ...p.ptr('near'), mouse: false });
  p.aiming.confirm();
  assert.equal(result.aim.token, 'near', 'another touch picks another');
});

test('without a mouse: Tab goes round the figures in range and says each, Enter casts at the one it stopped on', () => {
  const p = page();
  let result;
  p.aiming.begin(card({ kind: 'token' }), 'me', (r) => (result = r));
  assert.equal(p.key('Tab'), true);
  assert.deepEqual(p.marks.get('aim').ids, ['near']);
  assert.equal(p.hints.at(-1), 'NEAR · 2,2 м (7 фт) · 1 из 3', 'the far one is not counted');
  p.key('Tab');
  assert.deepEqual(p.marks.get('aim').ids, ['foe']);
  p.key('Tab', { shift: true });
  p.key('Tab');
  assert.equal(p.key('Enter', { repeat: true }), true);
  assert.equal(result, undefined, 'a held Enter casts nothing');
  p.key('Enter');
  assert.equal(result.aim.token, 'foe');
  assert.equal(p.mode(), null);
});

test('without a mouse: Enter before a target asks for one; a target that went is let go', () => {
  const p = page();
  let result = 'none';
  p.aiming.begin(card({ kind: 'token' }), 'me', (r) => (result = r));
  p.key('Enter');
  assert.deepEqual(p.hints, ['Выберите фигурку']);
  p.key('Tab');
  p.figures.near = [6, 8];
  for (const fn of p.drawn) fn({});
  assert.match(p.labelLayer.textContent, /^3,2 м/, 'one that moves takes the aim along');
  delete p.figures.near;
  for (const fn of p.drawn) fn({});
  assert.deepEqual(p.marks.get('aim').ids, []);
  p.key('Enter');
  assert.equal(result, 'none');
  assert.equal(p.aiming.active()?.ready, false);
});

test('without a mouse: the arrows lead the point by the cells of the map, inside it, and the view follows', () => {
  const p = page({ snap: true });
  p.figures.me = [27.75, 5.25];
  let result;
  p.aiming.begin(card({ kind: 'point' }), 'me', (r) => (result = r));
  p.key('ArrowRight');
  assert.ok(p.moved.length > 0, 'the point is near the edge of the screen');
  p.key('ArrowRight');
  p.key('ArrowDown');
  p.key('Enter');
  assert.deepEqual(result.aim.point, [29.25, 0, 6.75], 'the last cell of the map');
});

test('a mouse that rests takes nothing from the keys, one that moves takes the aim over', () => {
  const p = page();
  p.aiming.begin(card({ kind: 'token' }), 'me', () => {});
  p.mode().hover(p.ptr('foe'));
  p.key('Tab', { shift: true });
  assert.deepEqual(p.marks.get('aim').ids, ['near'], 'the keys go on from what the mouse was over');
  p.mode().hover(p.ptr('foe'));
  assert.deepEqual(p.marks.get('aim').ids, ['near']);
  for (const fn of p.views) fn();
  assert.deepEqual(p.marks.get('aim').ids, ['near']);
  p.mode().hover({ x: 91, y: 50, mouse: true });
  assert.deepEqual(p.marks.get('aim').ids, ['foe']);
});
