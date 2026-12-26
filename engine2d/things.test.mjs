// The things of a 2D map on the bench: the real table and store on a fake socket, the real card, «Созидание» and the
// stash; the map's view and the token layer are stand-ins. Footprints from above, a pick that selects and opens the
// card, the aim's thing, the GM's drag, a thing in a hand riding with its disc, a zone held by its chip's «Карточка».

import { click, dom, text } from '../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { render } from 'lit-html';
import { rawOf, viewV2 } from '../engine/table/objects/view-kit.mjs';

const { createFloors } = await import('../engine/floors/core.ts');
const { card: charCard, settle, snapshot, tableBench, sheet, token } = await import('../engine/table/ui/bench.mjs');
const { attachThings2d, fitPicture, footGap, pictureFrame, thingFeet } = await import('./things.ts');

const CRATE = { kind: 'parts', parts: [{ kind: 'box', size: [2, 1, 1], at: [0, 0, 0], color: '#a07a4a' }, { kind: 'cyl', r: 0.3, h: 0.5, at: [0, 1, 0], color: '#303030' }] };

function shape(id, o = {}) {
  return viewV2({
    view: 'public', rev: 1, id, body: { kind: 'shape', shape: CRATE }, name: 'Ящик', note: 'Старый ящик.', p: [10, 0, 10], ry: 0, s: 1,
    solid: true, walk: false, aura: null, wreck: null, rounds: null, by: '', since: 1000, wear: 0, ...o,
  });
}
const gmView = (v, extra = {}) => viewV2({
  ...rawOf(v), view: 'gm', tpl: null, base: null, gmNotes: '', hidden: false, gone: false, hp: 0, hpMax: 0, tough: 0, shatter: false,
  ability: null, cast: null, ...extra,
});

function setup({ role = 'player', chars = [], tokens = [], at = {} } = {}) {
  const name = role === 'gm' ? 'Ведущий' : 'Аня';
  const b = tableBench({ role, name });
  const ctx = b.app.ctx;
  const draws = [];
  const layers = [];
  const frames = [];
  // a screen pixel is a map decimetre
  Object.assign(ctx, {
    size: { w: 40, h: 30 }, floors: createFloors({ places: [], image: '' }), floorButtons: { hint() {}, setOpener() {}, dispose() {} },
    toMap: (x, y) => [x / 10, y / 10],
    view: () => ({ x: 20, z: 15, scale: 10 }),
    addDraw: (layer, fn) => (draws.push({ layer, fn }), () => {}),
    addFrame: (tick) => (frames.push(tick), () => frames.splice(frames.indexOf(tick), 1)),
    markDirty() {},
  });
  ctx.input.layer = (h, order) => (layers.push({ h, order }), () => {});
  const drawFns = [];
  const discs = { ...at };
  /** What hides a disc now: 'effect' or 'fog'. */
  const unseen = {};
  const tokensLayer = {
    at: (id) => discs[id] ?? null,
    facing: () => 0,
    pick: (px, py) => Object.keys(discs).find((id) => Math.hypot(discs[id][0] - px / 10, discs[id][1] - py / 10) < 0.5) ?? null,
    visual: (id) => (discs[id] ? { alpha: unseen[id] === 'effect' ? 0 : 1 } : null),
    shows: (id) => unseen[id] === undefined,
    onDraw: (fn) => (drawFns.push(fn), () => {}),
  };
  const sentExtra = [];
  b.things = attachThings2d(b.table, tokensLayer, role === 'gm' ? { extra: (id) => (sentExtra.push(id), text) } : {});
  b.show = (objects) => {
    const snap = snapshot({ you: { role, name }, chars, tokens });
    snap.table.env = { block: true, undo: null, redo: null, objects };
    b.connect(snap);
  };
  b.input = layers.find((l) => l.order === 90).h;
  b.watch = layers.find((l) => l.order > 1000).h;
  b.ptr = (x, z, o = {}) => ({ id: 1, x: x * 10, y: z * 10, button: 0, buttons: 0, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...o });
  b.paint = (layer) => {
    const ops = [];
    const g = new Proxy({}, { get: (_, k) => (...a) => ops.push([k, ...a]), set: (_, k, v) => (ops.push([k, v]), true) });
    const f = { view: { x: 20, z: 15, scale: 10 }, screen: { w: 400, h: 300 }, dpr: 1, toScreen: (x, z) => [x * 10, z * 10] };
    for (const d of draws) if (d.layer === layer) d.fn(g, f);
    return ops;
  };
  b.discs = discs;
  b.unseen = unseen;
  b.drawFns = drawFns;
  b.frames = frames;
  b.card = () => b.hud.querySelector('.obj-card');
  return b;
}

beforeEach(() => dom.reset());

test('the footprints from above: a part each in its colour, the highest drawn last; a gap is 0 inside', () => {
  const { feet, colors } = thingFeet({ id: 'c', body: { kind: 'shape', shape: CRATE }, s: 1 }, { p: [10, 0, 10], ry: 0 });
  assert.deepEqual(feet.map((f) => f.kind), ['box', 'disc']);
  assert.deepEqual(colors, ['#a07a4a', '#303030']);
  assert.equal(footGap(feet[0], 10.9, 10.4), 0);
  assert.ok(Math.abs(footGap(feet[0], 12, 10) - 1) < 1e-9);
  // turned a quarter, the long side lies along z
  const turned = thingFeet({ id: 'c', body: { kind: 'shape', shape: CRATE }, s: 1 }, { p: [10, 0, 10], ry: Math.PI / 2 }).feet[0];
  assert.equal(footGap(turned, 10, 10.9), 0);
  assert.ok(footGap(turned, 10.9, 10) > 0.3);
});

test('a click on a thing selects it and the card opens with its name and text; a click beside it drops it', () => {
  const b = setup();
  b.show([shape('crate')]);
  assert.ok(b.paint('under').some(([k, v]) => k === 'fillStyle' && v === '#a07a4a'), 'drawn under the figurines');
  assert.equal(b.input.click(b.ptr(10.5, 10.2)), true);
  dom.flush();
  assert.equal(b.things.selected(), 'crate');
  assert.match(text(b.card()), /Ящик/);
  assert.match(text(b.card()), /Старый ящик/);
  assert.equal(b.input.hover(b.ptr(10.5, 10.2)).tip, 'Ящик');
  assert.equal(b.input.click(b.ptr(30, 25)), false);
  dom.flush();
  assert.equal(b.things.selected(), null);
  assert.equal(b.card(), null);
});

test('the aim gets the thing under the pointer with its middle, size and charge', () => {
  const b = setup();
  b.show([shape('crate', { traits: { 'jjk.cursed': { ce: 2 } } }), shape('core', { p: [30, 0, 20], traits: { 'jjk.memo': { marks: 1, past: [] } } }), shape('box', { p: [20, 0, 25] })]);
  const t = b.things.thing(105, 100);
  assert.equal(t.id, 'crate');
  assert.deepEqual(t.p, [10, 0, 10]);
  assert.ok(Math.abs(t.r - 0.5) < 1e-9, `the smaller half of its bounds, as in 3D: ${t.r}`);
  assert.equal(t.cursed, true);
  // a thing that remembers holds cursed energy, as the server and the 3D page count it
  assert.equal(b.things.thing(300, 200).cursed, true);
  assert.equal(b.things.thing(200, 250).cursed, false);
  assert.equal(b.things.thing(300, 250), null);
  assert.deepEqual(b.things.aimable().map((x) => x.id).sort(), ['box', 'core', 'crate'], 'all of them for the aim by the keys');
  assert.deepEqual(b.things.aimable().find((x) => x.id === 'crate'), t);
});

test('between things the highest is drawn last and picked first, whatever the order of the store', () => {
  const b = setup();
  const rug = { kind: 'parts', parts: [{ kind: 'box', size: [6, 0.02, 6], at: [0, 0, 0], color: '#5a3050' }] };
  b.show([shape('crate'), shape('rug', { body: { kind: 'shape', shape: rug }, name: 'Ковёр' })]);
  const fills = b.paint('under').filter(([k]) => k === 'fillStyle').map(([, v]) => v);
  assert.deepEqual(fills, ['#5a3050', '#a07a4a', '#303030'], 'the rug under the crate');
  assert.equal(b.input.click(b.ptr(10.5, 10.2)), true);
  assert.equal(b.things.selected(), 'crate', 'a click on the crate takes the crate');
  assert.equal(b.things.thing(130, 120).id, 'rug', 'beside it, the rug');
});

test('the GM drags a thing to move it, a press without a drag selects it, and his block ends the card', async () => {
  const b = setup({ role: 'gm' });
  b.show([gmView(shape('crate'))]);
  assert.equal(b.input.down(b.ptr(10, 10)), null, 'a thing not selected: the press moves the map');
  b.things.select('crate');
  const g = b.input.down(b.ptr(10, 10));
  g.move(b.ptr(13, 12));
  assert.ok(b.paint('under').some(([k, x, y]) => k === 'moveTo' && Math.abs(x - 120) < 1e-6 && Math.abs(y - 115) < 1e-6), 'the box follows the drag');
  g.end(b.ptr(13, 12), 'drag');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(b.socket.requests('object:set').at(-1).op, { kind: 'patch', id: 'crate', set: { p: [13, 0, 12] } });
  b.things.select(null);
  // drawn where it was let go while the request waits
  b.input.click(b.ptr(13, 12));
  dom.flush();
  assert.equal(b.things.selected(), 'crate');
  assert.ok(b.card().querySelector('.obj-card-extra'), 'the GM block');
});

test('a thing let go stays where it was put until the server answers, and goes back on a refusal', async () => {
  const b = setup({ role: 'gm' });
  b.show([gmView(shape('crate'))]);
  b.things.select('crate');
  const at = () => b.paint('under').find(([k]) => k === 'moveTo');
  const from = at();
  const g = b.input.down(b.ptr(10, 10));
  g.move(b.ptr(13, 12));
  g.end(b.ptr(13, 12), 'drag');
  await new Promise((r) => setImmediate(r));
  assert.ok(Math.abs(at()[1] - from[1] - 30) < 1e-6, 'still where it was let go');
  b.socket.waiting.at(-1).done(null, { ok: false, error: 'denied', msg: 'нельзя' });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(at(), from, 'back at its place');
});

test('the highlight under the pointer goes when a layer above answers the hover', async () => {
  const b = setup();
  b.show([shape('crate')]);
  const dashed = () => b.paint('under').some(([k, v]) => k === 'strokeStyle' && v === 'rgba(255, 255, 255, 0.8)');
  b.watch.hover(b.ptr(10.5, 10.2));
  b.input.hover(b.ptr(10.5, 10.2));
  await Promise.resolve();
  assert.equal(dashed(), true);
  // a figurine's layer answered: this one was not asked
  b.watch.hover(b.ptr(10.5, 10.2));
  await Promise.resolve();
  assert.equal(dashed(), false);
});

test('a player cannot drag a thing; a thing in a hand rides with its disc, over the figurines', () => {
  const b = setup({ chars: [sheet('akira', 'Акира')], tokens: [token('t-akira', 'akira')], at: { 't-akira': [5, 5] } });
  b.show([shape('knife', { p: [5, 1, 5], carrier: { kind: 'token', id: 't-akira', offset: [0, 0, 0], ry: 0 } })]);
  assert.equal(b.input.down(b.ptr(5, 5)), null);
  const over = b.paint('over');
  assert.ok(over.some(([k]) => k === 'fill'), 'in the hand: over the discs');
  assert.ok(!b.paint('under').some(([k]) => k === 'fill'));
  const before = b.paint('over').find(([k]) => k === 'moveTo');
  b.discs['t-akira'] = [8, 6];
  for (const fn of b.drawFns) fn();
  const moved = b.paint('over').find(([k]) => k === 'moveTo');
  assert.ok(Math.abs(moved[1] - before[1] - 30) < 1e-6 && Math.abs(moved[2] - before[2] - 10) < 1e-6, `rides along: ${before} → ${moved}`);
  assert.equal(b.frames.length, 0, 'a thing in the hand of a resting figurine asks no frames');
});

test('a thing in the hand of a figurine hidden by an effect or the fog is neither drawn nor found, and comes back', () => {
  const b = setup({ chars: [sheet('akira', 'Акира'), charCard('foe', 'Чужой')], tokens: [token('t-akira', 'akira'), token('t-foe', 'foe')], at: { 't-akira': [5, 5], 't-foe': [9, 9] } });
  const knife = (id, by, p) => shape(id, { p, carrier: { kind: 'token', id: by, offset: [0, 0, 0], ry: 0 } });
  b.show([knife('mine', 't-akira', [5, 1, 5]), knife('his', 't-foe', [9, 1, 9])]);
  const seen = () => {
    for (const fn of b.drawFns) fn();
    return [b.things.thing(50, 50)?.id ?? null, b.things.thing(90, 90)?.id ?? null, b.paint('over').filter(([k]) => k === 'fill').length];
  };
  const [, , whole] = seen();
  assert.deepEqual(seen().slice(0, 2), ['mine', 'his']);
  b.unseen['t-foe'] = 'effect';
  assert.deepEqual(seen(), ['mine', null, whole / 2]);
  delete b.unseen['t-foe'];
  assert.deepEqual(seen(), ['mine', 'his', whole]);
  b.unseen['t-foe'] = 'fog';
  b.unseen['t-akira'] = 'fog';
  assert.deepEqual(seen(), ['mine', null, whole / 2], 'who leads the figurine sees it and what it holds');
  b.unseen['t-akira'] = 'effect';
  assert.deepEqual(seen(), [null, null, 0], 'an effect takes it off for everybody');
});

test('a thing in a hand is reached from the menu of its figurine, whose disc takes every tap', async () => {
  const b = setup({ chars: [sheet('rin', 'Рин'), sheet('thunder', 'Гром')], tokens: [token('t-rin', 'rin'), token('t-thunder', 'thunder')], at: { 't-rin': [5, 5], 't-thunder': [9, 9] } });
  b.show([shape('knife', { name: 'Нож', p: [5, 1, 5], carrier: { kind: 'token', id: 't-rin', offset: [0, 0, 0], ry: 0 } }), shape('crate')]);
  b.store.select('t-rin');
  const host = document.createElement('div');
  document.body.append(host);
  let closed = 0;
  const rows = (id) => render(b.table.slots.figurineOwn(id, { at: host, close: () => closed++, redraw() {} }), host);
  rows('t-thunder');
  assert.equal(host.querySelectorAll('.sh-row').length, 0);
  rows('t-rin');
  const [row, more] = host.querySelectorAll('.sh-row');
  assert.equal(more, undefined);
  assert.equal(text(row), 'В руке: «Нож»');
  click(row);
  assert.deepEqual([closed, b.things.selected(), b.store.selection()], [1, 'knife', null]);
  await settle();
  assert.match(text(b.card()), /Нож/);
});

test('a zone selected by its chip keeps the card open, though the things do not draw it', () => {
  const b = setup();
  const zone = shape('fog', { body: { kind: 'zone', area: { shape: 'circle', r: 2 }, h: 1, look: { body: 'flat', pattern: 'none', fill: 0.3, edge: 0.8, motion: 'still' }, color: '#88aacc' }, name: 'Туман', note: 'Густой туман.', solid: false });
  b.show([zone]);
  b.things.select('fog');
  b.delta({ objects: [{ ...zone, rev: 2 }] });
  dom.flush();
  assert.equal(b.things.selected(), 'fog');
  assert.match(text(b.card()), /Туман/);
});

test('a broken thing is gone for a player; the GM sees its faint outline and opens its card, but does not aim at it', () => {
  const wreck = { at: 1000, pieces: [] };
  const p = setup();
  p.show([shape('crate', { wreck })]);
  assert.ok(!p.paint('under').some(([k]) => k === 'stroke'), 'nothing for a player');
  const b = setup({ role: 'gm' });
  b.show([gmView(shape('crate', { wreck }))]);
  const ops = b.paint('under');
  assert.ok(ops.some(([k]) => k === 'stroke') && !ops.some(([k]) => k === 'fill'), 'an outline, no body');
  assert.equal(b.input.click(b.ptr(10.5, 10.2)), true);
  assert.equal(b.things.selected(), 'crate');
  assert.equal(b.things.thing(105, 102), null);
});

test('a thing too small to read from above gets a mark in its colour, and the mark picks it', () => {
  const b = setup();
  const bat = { kind: 'parts', parts: [{ kind: 'cyl', r: 0.04, h: 0.8, at: [0, 0, 0], color: '#b48a5a' }] };
  b.show([shape('bat', { body: { kind: 'shape', shape: bat }, name: 'Бита' }), shape('crate', { p: [30, 0, 20] })]);
  const ops = b.paint('under');
  const arcs = ops.filter(([k]) => k === 'arc');
  assert.ok(arcs.some(([, x, y, r]) => x === 100 && y === 100 && r === 7), 'a mark of 7 px at its middle');
  assert.ok(ops.some(([k, v]) => k === 'fillStyle' && v === '#b48a5a'));
  // six pixels off its middle: outside the part and the slack, inside the mark
  assert.equal(b.input.click(b.ptr(10.6, 10)), true);
  assert.equal(b.things.selected(), 'bat');
  // the crate is big enough: no mark
  assert.ok(!arcs.some(([, x, y, r]) => x === 300 && y === 200 && r === 7));
});

test('the highlight goes when the pointer leaves the map for a panel', async () => {
  const heard = new Map();
  const had = { add: globalThis.addEventListener, remove: globalThis.removeEventListener };
  globalThis.addEventListener = (type, fn) => heard.set(type, fn);
  globalThis.removeEventListener = (type) => heard.delete(type);
  try {
    const b = setup();
    b.show([shape('crate')]);
    const dashed = () => b.paint('under').some(([k, v]) => k === 'strokeStyle' && v === 'rgba(255, 255, 255, 0.8)');
    b.watch.hover(b.ptr(10.5, 10.2));
    b.input.hover(b.ptr(10.5, 10.2));
    await Promise.resolve();
    assert.equal(dashed(), true);
    heard.get('pointermove')({ type: 'pointermove', target: { tagName: 'CANVAS' } });
    assert.equal(dashed(), true, 'over the map it stays');
    heard.get('pointermove')({ type: 'pointermove', target: { tagName: 'BUTTON' } });
    assert.equal(dashed(), false);
    b.things.dispose();
    assert.deepEqual([...heard.keys()].filter((k) => k.startsWith('pointer')), [], 'dispose takes the listeners back');
  } finally {
    globalThis.addEventListener = had.add;
    globalThis.removeEventListener = had.remove;
  }
});

test('the picture of a thing lies whole within all its footprints and turns with the thing', () => {
  const near = (a, b) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 0.02), `${a} ~ ${b}`);
  // a thin leg under a wide top: the frame is the top's, whichever part is the lowest
  const parts = [{ kind: 'cyl', r: 0.1, h: 1, at: [0, 0, 0], color: '#303030' }, { kind: 'box', size: [2, 0.1, 1], at: [0.5, 1, 0], color: '#a07a4a' }];
  const feet = (ry) => thingFeet({ id: 't', body: { kind: 'shape', shape: { kind: 'parts', parts } }, s: 1 }, { p: [10, 0, 10], ry }).feet;
  const flat = pictureFrame(feet(0), 0);
  near(flat.c, [10.5, 10]);
  near(flat.half, [1, 0.5]);
  const turned = pictureFrame(feet(Math.PI / 2), Math.PI / 2);
  near(turned.c, [10, 9.5]);
  near(turned.half, [1, 0.5]);
  assert.equal(turned.ry, Math.PI / 2);
  // a round thing turns its picture as well
  const disc = thingFeet({ id: 'd', body: { kind: 'shape', shape: { kind: 'parts', parts: [parts[0]] } }, s: 1 }, { p: [0, 0, 0], ry: 1 }).feet;
  assert.equal(pictureFrame(disc, 1).ry, 1);
  assert.equal(pictureFrame([], 0), null);
  assert.deepEqual(fitPicture([1, 1], 400, 200), [1, 0.5], 'proportions kept');
  assert.deepEqual(fitPicture([2, 1], 100, 100), [1, 1]);
});
