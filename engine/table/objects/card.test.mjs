// The card of the selected object on the bench: the real table and store on a fake socket, the real
// object layer over a scene built with the scene builder, and the real card. The zone layer, the wrecks, the blocking
// and the model loader are stand-ins, so these cases hold whatever later packages put into those files.

import { dom, click, text } from '../ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import * as THREE from 'three';
import { html } from 'lit-html';
import { rawOf, viewV2 } from './view-kit.mjs';

const STUBS = {
  '/engine/table/objects/zones.ts': `
    export function createZoneLayer() { return { sync() {}, tick: () => false, place() {}, dispose() {} }; }`,
  '/engine/table/objects/wreck.ts': `
    export function createWreckLayer() { return { sync() {}, tick: () => false, pick: () => null, near: () => [], dispose() {} }; }`,
  '/engine/table/objects/blocking.ts': `
    export const solidsOf = () => [];
    export function createBlocking() { return { list: () => [], dispose() {} }; }`,
  '/engine/table/figure/model.ts': `
    export function acquireModel() { return Promise.reject(new Error('no file')); }
    export function modelSide() { return 1024; }
    export function createModelFigure() { throw new Error('no model'); }`,
};

registerHooks({
  load(url, context, nextLoad) {
    for (const [tail, source] of Object.entries(STUBS)) {
      if (url.endsWith(tail)) return { format: 'module', source, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { snapshot, tableBench, card: charCard, sheet, token } = await import('../ui/bench.mjs');
const { createBuilder } = await import('../../scene.ts');
const { createScenePieces } = await import('../../scene-pieces.ts');
const { attachObjects } = await import('./attach.ts');
const { mountObjectCard } = await import('./card.ts');
const { doorOf } = await import('./control.ts');

beforeEach(() => dom.reset());

const { PHONE } = await import('../../shell/phone.ts');
const W = 800;
const H = 600;
const CRATE = { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#808080' }] };
const LOOK = { body: 'flat', pattern: 'plain', fill: 0.5, edge: 0.8, motion: 'still' };

function materials() {
  const made = {};
  return new Proxy(made, { get: (_t, k) => (made[k] ??= new THREE.MeshStandardMaterial({ name: String(k) })) });
}

/** A scene whose file wraps one prop with a name and a note. */
function buildScene() {
  const scene = new THREE.Scene();
  const def = { title: 't', views: [{ id: 'v', label: 'v', position: [0, 5, 5], target: [0, 0, 0] }], build() {}, levels: [{ id: 'ground', name: 'Низ', y: 0 }] };
  const { builder: b, finish } = createBuilder(def, scene, materials());
  const wood = new THREE.MeshStandardMaterial({ color: 0x8b5a2b });
  b.object({ id: 'bar', name: 'Стойка', note: 'Длинная стойка с медными кольцами.' }, (k) => k.block(1, 1, 0.5, wood, 2, 0, 1.5, 0.5));
  const built = finish();
  scene.updateMatrixWorld(true);
  return { scene, built, pieces: createScenePieces(built) };
}

function setup({ role = 'player', chars = [], tokens = [] } = {}) {
  const name = role === 'gm' ? 'Ведущий' : 'Аня';
  const b = tableBench({ role, name });
  const ctx = b.app.ctx;
  const s = buildScene();
  Object.assign(ctx, { scene: s.scene, built: s.built, pieces: s.pieces, def: { lighting: 'day' } });
  const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 500);
  camera.position.set(0, 14, 14);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  ctx.rig.camera = camera;
  ctx.renderer = { domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }) }, info: { render: { calls: 0 } } };
  ctx.device = { coarse: false, reducedMotion: false, weak: false };
  Object.assign(ctx.state, { labels: true, motion: true, quality: true, cutaway: true });
  ctx.shownAt = () => true;
  ctx.pickFace = () => null;
  ctx.addFrame = () => () => {};
  ctx.onToggle = () => {};
  b.layer = attachObjects(b.table);
  b.show = (objects) => {
    const snap = snapshot({ you: { role, name }, chars, tokens });
    snap.table.env = { block: true, undo: null, redo: null, objects };
    b.connect(snap);
  };
  b.pick = (id) => {
    b.layer.select(id);
    dom.flush();
  };
  b.card = () => b.hud.querySelector('.obj-card');
  return b;
}

/** An object as a player's page gets it. */
function shape(id, o = {}) {
  return viewV2({
    view: 'public', rev: 1, id, body: { kind: 'shape', shape: CRATE }, name: 'Ящик', note: 'Старый ящик, крышка заколочена.', p: [8, 0, 8], ry: 0, s: 1,
    solid: true, walk: false, aura: null, wreck: null, rounds: null, by: '', since: 1000, wear: 0, ...o,
  });
}
function zone(id, o = {}) {
  return shape(id, { body: { kind: 'zone', area: { shape: 'circle', r: 2 }, h: 2, look: LOOK, color: '#88aacc' }, name: 'Туман', note: 'Густой серый туман.', solid: false, ...o });
}
/** The same as the game master's page gets it. */
const gmView = (v, extra = {}) => viewV2({
  ...rawOf(v), view: 'gm', tpl: null, base: null, gmNotes: '', hidden: false, gone: false, hp: 12, hpMax: 20, tough: 3, shatter: false,
  ability: null, cast: null, ...extra,
});
const buttons = (el) => el.querySelectorAll('button');
const asked = (b) => b.socket.sent.filter((x) => x.event === 'object:set').map((x) => x.req);

test('the owner can take, put down and throw the shared Core; a small created thing also has a throw action', () => {
  const b = setup({ chars: [sheet('akira', 'Акира')], tokens: [token('t-akira', 'akira')] });
  const made = (id, size) => shape(id, { body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size, at: [0, 0, 0], color: '#888888' }] } }, made: { char: 'akira', cost: 1 }, traits: { portable: {}, control: { who: ['akira'], may: ['move', 'turn', 'carry', 'dismiss'] } } });
  // as a page gets them from records of version 2: the grants the migration wrote for the old cases
  b.show([shape('core', { memo: { marks: 0, past: [] }, traits: { portable: {}, control: { who: 'party', may: ['move', 'turn', 'carry'] } } }), made('knife', [0.3, 0.03, 0.07]), made('spear', [2.04, 0.03, 0.05]), made('car', [4.4, 1.4, 2])]);
  b.pick('core');
  const labels = () => buttons(b.card()).map((el) => text(el));
  assert.ok(labels().includes('В руку'));
  assert.ok(labels().includes('Переставить'));
  assert.ok(labels().includes('Бросить'));
  assert.ok(!labels().includes('Развеять'));
  b.pick('knife');
  assert.ok(labels().includes('Бросить'));
  assert.ok(labels().includes('Развеять'));
  b.pick('spear');
  assert.ok(labels().includes('Бросить'), 'a thin spear is portable despite being longer than five feet');
  b.pick('car');
  // since version 2 every made thing has «Переносной» (the migration's grant; the server let one be thrown before too),
  // so the size rule no longer hides «Бросить» of a large one; a large thing that is not portable still has none
  assert.ok(labels().includes('Бросить'), 'a made thing is portable whatever its size');
  b.show([shape('van', { body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [4.4, 1.4, 2], at: [0, 0, 0], color: '#888888' }] } }, traits: { control: { who: ['akira'], may: ['carry'] } } })]);
  b.pick('van');
  assert.ok(!labels().includes('Бросить'), 'a vehicle does not qualify just because its profile is low');
});

test('a door a figurine gives way to: any for the GM, for a player only one he may open', () => {
  const mech = { mech: { kind: 'door', hinge: [-0.5, 0], angle: 1.571 }, state: { v: 'closed', from: 'closed', since: 0 } };
  const things = () => [shape('mine', { ...mech, traits: { control: { who: 'party', may: ['operate'] } } }), shape('his', mech), shape('crate')];
  const player = setup({ chars: [sheet('akira', 'Акира')], tokens: [token('t-akira', 'akira')] });
  player.show(things());
  assert.deepEqual(['mine', 'his', 'crate', 'gone', null].map((id) => doorOf(player.table, id)), ['mine', null, null, null, null]);
  const master = setup({ role: 'gm' });
  master.show(things().map((v) => gmView(v)));
  assert.deepEqual(['mine', 'his', 'crate'].map((id) => doorOf(master.table, id)), ['mine', 'his', null]);
});

test('a player gets the buttons of the rights the GM gave: move, turn, use a door; nothing for others, nothing while hands are off', () => {
  const b = setup({ chars: [sheet('akira', 'Акира')], tokens: [token('t-akira', 'akira')] });
  const door = { kind: 'door', hinge: [-0.5, 0], angle: 1.571 };
  const objects = [
    shape('gate', { mech: door, state: { v: 'closed', from: 'closed', since: 0 }, traits: { control: { who: 'party', may: ['move', 'turn', 'operate'] } } }),
    shape('cart', { traits: { control: { who: ['someone'], may: ['move'] }, portable: {} } }),
    shape('box', { traits: { control: { who: ['akira'], may: ['carry', 'dismiss'] }, portable: {} } }),
  ];
  b.show(objects);
  const block = () => b.card()?.querySelector('.hold-card') ?? null;
  const labels = () => (block() === null ? [] : buttons(block()).map((el) => el.getAttribute('aria-label') ?? text(el)));
  b.pick('gate');
  for (const want of ['Переставить', 'Повернуть влево', 'Повернуть вправо', 'Открыть']) assert.ok(labels().includes(want), want);
  assert.ok(!labels().includes('В руку') && !labels().includes('Убрать') && !labels().includes('Закрыть'));
  b.pick('cart');
  assert.ok(!labels().includes('Переставить'), 'the right is a right of another character');
  b.pick('box');
  for (const want of ['В руку', 'Бросить', 'Убрать']) assert.ok(labels().includes(want), want);
  assert.ok(!labels().includes('Переставить'));
  const snap = snapshot({ you: { role: 'player', name: 'Аня' }, chars: [sheet('akira', 'Акира')], tokens: [token('t-akira', 'akira')] });
  snap.table.env = { block: true, handsOff: true, undo: null, redo: null, objects };
  b.connect(snap);
  b.pick('gate');
  assert.ok(!labels().includes('Открыть'), '«Игроки не трогают объекты»');
});

test('with the right to carry alone, the one who holds the thing puts it elsewhere; lying or in another hand it only gets taken', () => {
  const b = setup({ chars: [sheet('akira', 'Акира'), charCard('foe', 'Чужой')], tokens: [token('t-akira', 'akira'), token('t-two', 'akira'), token('t-foe', 'foe')] });
  const lamp = (id, by) => shape(id, { traits: { control: { who: 'party', may: ['carry'] }, portable: {} }, ...(by === undefined ? {} : { carrier: { kind: 'token', id: by, offset: [0, 0, 0], ry: 0 } }) });
  b.show([lamp('floor'), lamp('held', 't-two'), lamp('his', 't-foe')]);
  const labels = (id) => { b.pick(id); return buttons(b.card().querySelector('.hold-card')).map((el) => text(el)); };
  assert.ok(!labels('floor').includes('Переставить'));
  assert.ok(labels('held').includes('Переставить'), 'whichever figurine of his holds it');
  assert.ok(!labels('his').includes('Переставить'));
});

test('with the right to carry alone «В руку» and «Бросить» say at once that the thing is too far; what the page cannot be sure of it asks the server', () => {
  const b = setup({
    chars: [sheet('rin', 'Рин'), charCard('goblin', 'Гоблин')],
    tokens: [token('t-rin', 'rin'), token('t-goblin', 'goblin', { p: [2.5, 0, 0] }), token('t-far', 'goblin', { p: [9, 0, 0] })],
  });
  const lamp = (id, p, o = {}, ...more) => shape(id, { p, traits: { control: { who: 'party', may: ['carry', ...more] }, portable: {} }, ...o });
  const held = (id) => ({ carrier: { kind: 'token', id, offset: [0, 0, 0], ry: 0 } });
  const now = b.table.clock.now();
  b.show([
    lamp('near', [2.5, 0, 0]), lamp('shelf', [1, 2.3, 0]), lamp('far', [8, 0, 0]), lamp('up', [1, 3, 0]), lamp('his', [2.5, 1, 0], held('t-goblin')), lamp('afar', [9, 1, 0], held('t-far')),
    lamp('mine', [8, 0, 0], {}, 'move'), lamp('riding', [8, 1, 0], { carrier: { kind: 'object', id: 'mine', offset: [0, 1, 0], ry: 0 } }),
    lamp('flying', [8, 0, 0], { motion: { from: { p: [0, 1, 0], ry: 0 }, to: { p: [8, 0, 0], ry: 0 }, t0: now, dur: 60_000, curve: 'arc' } }),
  ]);
  const press = (id, what) => {
    b.pick(id);
    b.toasts.length = 0;
    const before = asked(b).length;
    click(buttons(b.card()).find((el) => text(el) === what));
    return [asked(b).length - before, ...b.toasts];
  };
  const FAR = 'До этой вещи не дотянуться: подойдите ближе';
  for (const id of ['far', 'up', 'afar']) for (const what of ['В руку', 'Бросить']) assert.deepEqual(press(id, what), [0, FAR], `${id}: ${what}`);
  for (const id of ['near', 'shelf', 'his', 'mine', 'riding', 'flying']) assert.deepEqual(press(id, 'В руку'), [1], id);
});

test('of two figurines of his own the one that gets to the thing takes it', () => {
  const b = setup({ chars: [sheet('rin', 'Рин')], tokens: [token('t-rin', 'rin'), token('t-two', 'rin', { p: [7, 0, 0] })] });
  b.show([shape('knife', { p: [8, 0, 0], traits: { control: { who: 'party', may: ['carry'] }, portable: {} } })]);
  b.pick('knife');
  click(buttons(b.card()).find((el) => text(el) === 'В руку'));
  assert.deepEqual(asked(b).at(-1).op, { kind: 'give', id: 'knife', to: 't-two' });
});

test('an open card follows the rights: the switch of the GM and the figurine of his own on the scene', () => {
  const b = setup({ chars: [sheet('akira', 'Акира')], tokens: [token('t-akira', 'akira')] });
  b.show([shape('crate', { traits: { control: { who: 'party', may: ['move'] } } })]);
  const has = () => {
    dom.flush();
    const block = b.card()?.querySelector('.hold-card') ?? null;
    return block !== null && buttons(block).some((el) => text(el) === 'Переставить');
  };
  b.pick('crate');
  assert.ok(has());
  b.delta({ env: { block: true, handsOff: true, undo: null, redo: null } });
  assert.ok(!has(), 'the switch turned on while the card is open');
  b.delta({ env: { block: true, undo: null, redo: null } });
  assert.ok(has(), 'the switch turned off while the card is open');
  b.delta({ tokens: [{ ...token('t-akira', 'akira'), hidden: true }] });
  assert.ok(!has(), 'no figurine of his own shown: not in the party');
});

// ── when a card shows ───────────────────────────────────────────────────────

test('nothing before the first snapshot and nothing without a selection', () => {
  const b = setup();
  assert.equal(b.card(), null);
  b.show([shape('a')]);
  assert.equal(b.card(), null);
  const host = b.hud.querySelector('.obj-card-host');
  assert.ok(host, 'the host waits in the page');
  assert.equal(host.children.length, 0);
});

test('the card stands over the bottom panel, in the region above it', () => {
  const b = setup();
  b.show([shape('a')]);
  b.pick('a');
  const host = b.card().parentNode;
  assert.ok(host.classList.contains('obj-card-host'));
  assert.equal(host.parentNode.className, 'sh-above');
});

// ── an object ───────────────────────────────────────────────────────────────

test('an intact object: name, «Объект», the line for players, no state and no number', () => {
  const b = setup();
  b.show([shape('a')]);
  b.pick('a');
  const c = b.card();
  assert.ok(c);
  assert.equal(c.getAttribute('aria-label'), 'Объект: Ящик');
  assert.equal(text(c.querySelector('.obj-card-name')), 'Ящик');
  assert.equal(text(c.querySelector('.obj-card-kind')), 'Объект');
  assert.equal(text(c.querySelector('.obj-card-note')), 'Старый ящик, крышка заколочена.');
  assert.equal(c.querySelector('.obj-card-state'), null);
  assert.doesNotMatch(text(c), /\d/);
});

test('a damaged, a badly damaged and a destroyed object show their wear in words and no number; the card follows the store', () => {
  const b = setup();
  b.show([shape('a', { wear: 1 })]);
  b.pick('a');
  assert.equal(text(b.card().querySelector('.obj-card-state')), 'Повреждено');
  assert.doesNotMatch(text(b.card()), /\d/);
  b.delta({ objects: [shape('a', { rev: 2, wear: 2 })] });
  assert.equal(text(b.card().querySelector('.obj-card-state')), 'Сильно повреждено');
  assert.doesNotMatch(text(b.card()), /\d/);
  b.delta({ objects: [shape('a', { rev: 3, wear: 2, wreck: { at: Date.now() - 1000, colors: ['#808080'], pieces: [] } })] });
  assert.ok(b.card(), 'the card of a broken object stays open');
  assert.equal(text(b.card().querySelector('.obj-card-state')), 'Разрушено');
  assert.doesNotMatch(text(b.card()), /\d/);
  assert.doesNotMatch(b.card().getAttribute('aria-label'), /\d/);
});

test('digits of the name and the note are the only ones in an object card', () => {
  const b = setup();
  b.show([shape('a', { name: 'Ящик 7', note: 'Метка 12 на боку.', wear: 1 })]);
  b.pick('a');
  const rest = text(b.card()).replace('Ящик 7', '').replace('Метка 12 на боку.', '');
  assert.doesNotMatch(rest, /\d/);
});

test('a GM view of an object shows the same public lines and none of its numbers', () => {
  const b = setup({ role: 'gm' });
  b.show([gmView(shape('a', { wear: 1 }))]);
  b.pick('a');
  const c = b.card();
  assert.match(text(c), /Повреждено/);
  assert.doesNotMatch(text(c), /\d/);
});

// ── a zone ──────────────────────────────────────────────────────────────────

test('a zone with a caster and a counter: «Зона», «от: {имя}» and «осталось раундов: {n}»', () => {
  const b = setup();
  b.show([zone('z', { by: 'Юлий', rounds: { left: 2, of: 3 } })]);
  b.pick('z');
  const c = b.card();
  assert.equal(c.getAttribute('aria-label'), 'Зона: Туман');
  assert.equal(text(c.querySelector('.obj-card-kind')), 'Зона');
  assert.equal(text(c.querySelector('.obj-card-by')), 'от: Юлий');
  assert.equal(text(c.querySelector('.obj-card-rounds')), 'осталось раундов: 2');
  assert.equal(text(c.querySelector('.obj-card-note')), 'Густой серый туман.');
  assert.doesNotMatch(text(c).replace('осталось раундов: 2', ''), /\d/, 'the counter is the only number');
  b.delta({ objects: [zone('z', { rev: 2, by: 'Юлий', rounds: { left: 1, of: 3 } })] });
  assert.equal(text(b.card().querySelector('.obj-card-rounds')), 'осталось раундов: 1');
});

test('a zone without a counter and a caster has neither line', () => {
  const b = setup();
  b.show([zone('z')]);
  b.pick('z');
  const c = b.card();
  assert.equal(text(c.querySelector('.obj-card-kind')), 'Зона');
  assert.equal(c.querySelector('.obj-card-by'), null);
  assert.equal(c.querySelector('.obj-card-rounds'), null);
  assert.doesNotMatch(text(c), /от:|осталось|\d/);
});

// ── a prop of the page's own build ──────────────────────────────────────────

test('a prop of the scene file that nobody touched shows its name and note from the file; a record wins once it comes', () => {
  const b = setup();
  b.show([]);
  b.pick('bar');
  const c = b.card();
  assert.ok(c);
  assert.equal(c.getAttribute('aria-label'), 'Объект: Стойка');
  assert.equal(text(c.querySelector('.obj-card-note')), 'Длинная стойка с медными кольцами.');
  assert.equal(text(c.querySelector('.obj-card-kind')), 'Объект');
  b.delta({ objects: [shape('bar', { body: { kind: 'piece' }, name: 'Барная стойка', note: '', p: [0, 0, 0], wear: 1 })] });
  assert.equal(text(b.card().querySelector('.obj-card-name')), 'Барная стойка');
  assert.equal(b.card().querySelector('.obj-card-note'), null);
  assert.equal(text(b.card().querySelector('.obj-card-state')), 'Повреждено');
});

// ── sections and the wide card ──────────────────────────────────────────────

test('the text for players is drawn by its sections: «# Заголовок» heads one, an empty line parts paragraphs', () => {
  const b = setup();
  b.show([shape('a', { note: 'Тяжёлая дверь.\n\n# Ручка\nЛатунная, холодная.\n- царапины\n- след ключа' })]);
  b.pick('a');
  const note = b.card().querySelector('.obj-card-note');
  assert.deepEqual(note.querySelectorAll('.note-head').map(text), ['Ручка']);
  assert.deepEqual(note.querySelectorAll('.note-para').map(text), ['Тяжёлая дверь.', 'Латунная, холодная.']);
  assert.deepEqual(note.querySelectorAll('li').map(text), ['царапины', 'след ключа']);
});

test('a shown stash reads under «Внутри» by its sections; without one the card has no such part', () => {
  const b = setup();
  b.show([shape('a', { traits: { container: { inside: 'Три серебряные монеты.\n\n- записка\n- ключ', shown: true } } }), shape('b')]);
  b.pick('a');
  const part = b.card().querySelector('.obj-card-inside');
  assert.ok(part);
  assert.equal(text(part.querySelector('.obj-card-inside-head')), 'Внутри');
  assert.deepEqual(part.querySelectorAll('.note-para').map(text), ['Три серебряные монеты.']);
  assert.deepEqual(part.querySelectorAll('li').map(text), ['записка', 'ключ']);
  b.pick('b');
  assert.equal(b.card().querySelector('.obj-card-inside'), null);
});

test('the GM\'s card shows «Внутри» only once players see it too', () => {
  const b = setup({ role: 'gm' });
  b.show([
    gmView(shape('a'), { traits: { container: { inside: 'Монеты' } } }),
    gmView(shape('b'), { traits: { container: { inside: 'Ключ', shown: true } } }),
  ]);
  b.pick('a');
  assert.equal(b.card().querySelector('.obj-card-inside'), null);
  b.pick('b');
  assert.equal(text(b.card().querySelector('.obj-card-inside .note-para')), 'Ключ');
});

test('angle brackets of a text stay text: no element is made of them', () => {
  const b = setup();
  b.show([shape('a', { note: '<b>жирно</b> <img src=x>' })]);
  b.pick('a');
  const note = b.card().querySelector('.obj-card-note');
  assert.equal(note.querySelector('b'), null);
  assert.equal(note.querySelector('img'), null);
  assert.equal(text(note), '<b>жирно</b> <img src=x>');
});

test('«Развернуть» opens the card in the dock tab «Объект», which follows the selection; the small card steps aside', () => {
  const b = setup({ role: 'gm' });
  b.show([gmView(shape('a')), gmView(shape('b', { name: 'Бочка', p: [10, 0, 8] }))]);
  b.layer.setExtra((id) => html`<button class="gm-x">${id}</button>`);
  b.pick('a');
  const dock = b.app.ctx.ui.shell.dock;
  click(b.card().querySelector('.obj-card-wide'));
  dom.flush();
  assert.equal(dock.current(), 'object');
  const wide = () => b.app.ctx.ui.shell.dock.root.querySelector('.obj-wide');
  assert.equal(text(wide().querySelector('.obj-card-name')), 'Ящик');
  assert.equal(text(wide().querySelector('.gm-x')), 'a', 'the GM block comes along');
  assert.ok(b.card() === null, 'one card of an object at a time');
  b.pick('b');
  assert.equal(text(wide().querySelector('.obj-card-name')), 'Бочка');
  dock.hide();
  dom.flush();
  assert.ok(wide() === null);
  assert.equal(text(b.card().querySelector('.obj-card-name')), 'Бочка', 'with the dock closed the small card is back');
});

test('a pinned wide card stays on its object while the selection moves; the other object gets the small card', () => {
  const b = setup();
  b.show([shape('a'), shape('b', { name: 'Бочка', p: [10, 0, 8] })]);
  b.pick('a');
  click(b.card().querySelector('.obj-card-wide'));
  dom.flush();
  const wide = () => b.app.ctx.ui.shell.dock.root.querySelector('.obj-wide');
  const pin = () => wide().querySelector('.obj-wide-pin');
  assert.equal(text(pin()), 'Закрепить');
  click(pin());
  dom.flush();
  assert.equal(pin().getAttribute('aria-pressed'), 'true');
  b.pick('b');
  assert.equal(text(wide().querySelector('.obj-card-name')), 'Ящик');
  assert.equal(text(b.card().querySelector('.obj-card-name')), 'Бочка');
  b.layer.select(null);
  dom.flush();
  assert.equal(text(wide().querySelector('.obj-card-name')), 'Ящик');
  click(pin());
  dom.flush();
  assert.ok(wide() === null);
  assert.equal(text(b.app.ctx.ui.shell.dock.root.querySelector('.obj-wide-empty')), 'Выберите объект на сцене.');
});

// ── closing ─────────────────────────────────────────────────────────────────

test('«Закрыть» closes the card and drops the selection; a player card has no other control than «Развернуть»', () => {
  const b = setup();
  b.show([shape('a')]);
  b.pick('a');
  const all = buttons(b.card());
  assert.deepEqual(all.map((el) => el.getAttribute('aria-label')), ['Развернуть', 'Закрыть']);
  click(all[1]);
  dom.flush();
  assert.equal(b.layer.selected(), null);
  assert.equal(b.card(), null);
});

test('while a figurine or a place is chosen for the thing, the card is its head with «Отмена», which gives the choice up', () => {
  const b = setup();
  let mode = null;
  const told = [];
  const turn = (id) => {
    mode = id;
    for (const fn of told) fn(id);
    dom.flush();
  };
  Object.assign(b.app.ctx.input, { mode: () => mode, onMode: (fn) => (told.push(fn), () => {}), leave: (id) => id === mode && turn(null) });
  mountObjectCard(b.table, b.layer);
  const card = () => b.hud.querySelectorAll('.obj-card').at(-1);
  b.show([shape('a')]);
  b.pick('a');
  const whole = buttons(card()).length;
  for (const id of ['player-object-hand', 'object-hand']) {
    turn(id);
    assert.deepEqual(buttons(card()).map((el) => text(el)), ['Отмена'], id);
    assert.equal(card().querySelector('.obj-card-note'), null);
    click(buttons(card())[0]);
    assert.equal(mode, null);
    assert.equal(buttons(card()).length, whole);
  }
  turn('ruler');
  assert.equal(buttons(card()).length, whole, 'another tool leaves the card as it is');
});

test('another player on the same page has neither the thing chosen before him nor the aim taken for it', async () => {
  const b = setup();
  let mode = 'player-object-hand';
  Object.assign(b.app.ctx.input, { mode: () => mode, leave: (id) => id === mode && (mode = null) });
  b.show([shape('a')]);
  b.pick('a');
  const name = async (to, carried) => {
    b.socket.answer('rename', () => ({ ok: true, name: to, carried }));
    await b.store.rename(to, true);
    dom.flush();
  };
  await name('Рин', 1);
  assert.deepEqual([mode, b.layer.selected()], ['player-object-hand', 'a'], 'the same person under a name put right');
  await name('Мио', 0);
  assert.deepEqual([mode, b.layer.selected(), b.card()], [null, null, null]);
});

test('Escape closes the card', () => {
  const b = setup();
  b.show([shape('a')]);
  b.pick('a');
  assert.equal(b.app.key('Escape'), true);
  dom.flush();
  assert.equal(b.card(), null);
  assert.equal(b.app.key('Escape'), false, 'with no card Escape goes on');
});

test('a selected object that leaves the store leaves no card', () => {
  const b = setup();
  b.show([shape('a')]);
  b.pick('a');
  b.delta({ gone: { objects: ['a'] } });
  dom.flush();
  assert.equal(b.card(), null);
});

test('selecting a figurine drops the object card, and selecting an object drops the figurine', () => {
  const b = setup({ chars: [charCard('mirra', 'Мирра')], tokens: [token('m1', 'mirra')] });
  b.show([shape('a')]);
  b.pick('a');
  assert.ok(b.card());
  b.store.select('m1');
  dom.flush();
  assert.equal(b.card(), null);
  b.pick('a');
  assert.ok(b.card());
  assert.equal(b.store.selection(), null);
});

// ── the game master's block ─────────────────────────────────────────────────

test('the block of setExtra is drawn at the end of the card, also when it is set while the card is open', () => {
  const b = setup({ role: 'gm' });
  b.show([gmView(shape('a')), gmView(shape('b', { name: 'Бочка', p: [10, 0, 8] }))]);
  b.pick('a');
  assert.equal(b.card().querySelector('.obj-card-extra'), null);
  b.layer.setExtra((id) => html`<button class="gm-x">${id}</button>`);
  dom.flush();
  const extra = b.card().querySelector('.obj-card-extra');
  assert.ok(extra);
  assert.equal(text(extra.querySelector('.gm-x')), 'a');
  assert.equal(b.card().children.at(-1), extra);
  b.pick('b');
  assert.equal(text(b.card().querySelector('.gm-x')), 'b');
  b.layer.setExtra(null);
  dom.flush();
  assert.equal(b.card().querySelector('.obj-card-extra'), null);
});

test('a player card has no block of the game master', () => {
  const b = setup();
  b.show([shape('a')]);
  b.pick('a');
  assert.equal(b.card().querySelector('.obj-card-extra'), null);
});

// ── phone ───────────────────────────────────────────────────────────────────

test('on a phone a long line for players is clipped with «Ещё», which unfolds it; a short one has no «Ещё»', () => {
  dom.setMedia(PHONE, true);
  const b = setup();
  b.show([shape('a'), shape('b', { name: 'Бочка', p: [10, 0, 8] })]);
  b.pick('a');
  const note = () => b.card().querySelector('.obj-card-note');
  const more = () => [...buttons(b.card())].find((el) => text(el) === 'Ещё') ?? null;
  assert.ok(note().classList.contains('obj-card-clip'));
  assert.equal(more(), null, 'a line that fits has no «Ещё»');

  Object.assign(note(), { scrollHeight: 140, clientHeight: 76 });
  dom.resized();
  dom.flush();
  assert.ok(more());
  assert.equal(buttons(b.card()).length, 3, 'three tab stops: «Развернуть», «Закрыть» and «Ещё»');
  click(more());
  dom.flush();
  assert.equal(more(), null);
  assert.equal(note().classList.contains('obj-card-clip'), false);

  b.pick('b');
  assert.ok(note().classList.contains('obj-card-clip'), 'another object starts folded again');
});

test('on a wide screen the line for players is never clipped', () => {
  const b = setup();
  b.show([shape('a')]);
  b.pick('a');
  const note = b.card().querySelector('.obj-card-note');
  assert.equal(note.classList.contains('obj-card-clip'), false);
  Object.assign(note, { scrollHeight: 140, clientHeight: 76 });
  dom.resized();
  dom.flush();
  assert.equal(buttons(b.card()).length, 2);
});

test('dispose takes the card and its host off the page', () => {
  const b = setup();
  b.show([shape('a')]);
  b.pick('a');
  b.layer.dispose();
  dom.flush();
  assert.equal(b.hud.querySelector('.obj-card-host'), null);
  assert.equal(b.card(), null);
});
