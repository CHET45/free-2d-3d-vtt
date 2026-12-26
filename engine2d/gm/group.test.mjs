// Several figurines at once on the bench: the real table and store on a fake socket and the real layer of figurines; the
// map's view and the canvas are stand-ins. A pixel is a map decimetre, a cell is a metre and a half.

import { click, dom, text } from '../../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { html } = await import('lit-html');
const { settle, snapshot, tableBench, token, gm: gmChar } = await import('../../engine/table/ui/bench.mjs');
const { gmFigurineRows } = await import('../../engine/gm/table/card-gm.ts');
const { attachTokens2d } = await import('../tokens/layer.ts');
const { GROUP_MAX, inFrame } = await import('../../engine/gm/table/figure-group.ts');
const { createFloors } = await import('../../engine/floors/core.ts');
const { groupSpots, mountGroup2d } = await import('./group.ts');

const GRID = { step: 1.5, offset: [0, 0], show: true, snap: true };

test('a frame takes the figurines whose middle is in it, drawn either way', () => {
  const all = [{ id: 'a', x: 1, z: 1 }, { id: 'b', x: 4, z: 2 }, { id: 'c', x: 9, z: 9 }];
  assert.deepEqual(inFrame(all, [0, 0], [5, 5]), ['a', 'b']);
  assert.deepEqual(inFrame(all, [5, 5], [0, 0]), ['a', 'b']);
  assert.deepEqual(inFrame(all, [5, 0], [0, 5]), ['a', 'b']);
  assert.deepEqual(inFrame(all, [2, 0], [3, 9]), []);
});

test('a group keeps its order: on the cells, off them, and at the edge of the map', () => {
  const group = [{ id: 'a', x: 0.75, z: 0.75, cells: 1 }, { id: 'b', x: 3.75, z: 0.75, cells: 1 }, { id: 'ogre', x: 6, z: 3, cells: 2 }];
  const at = (m) => Object.fromEntries(m);
  assert.deepEqual(at(groupSpots(group, 3, 1.5, GRID, 40, 30, false)), { a: [3.75, 2.25], b: [6.75, 2.25], ogre: [9, 4.5] });
  assert.deepEqual(at(groupSpots(group, 0.2, 0.1, GRID, 40, 30, true)).a.map((v) => +v.toFixed(2)), [0.95, 0.85]);
  // far past the edge: the way is shortened for all alike, nobody is pushed onto another
  const far = groupSpots(group, 500, 0, GRID, 40, 30, true);
  assert.ok(Math.abs(far.get('b')[0] - far.get('a')[0] - 3) < 1e-9);
  assert.equal(far.get('ogre')[0], 40);
  assert.equal(groupSpots([], 1, 1, GRID, 40, 30, false).size, 0);
});

function setup(tokens, chars = [gmChar('gob', 'Гоблин')]) {
  const b = tableBench({ role: 'gm', name: 'Ведущий' });
  const { ctx } = b.app;
  const layers = [];
  const keys = [];
  const draws = [];
  Object.assign(ctx, {
    map: { grid: GRID, places: [] }, size: { w: 60, h: 45 }, floors: createFloors({ places: [], image: '' }), floorButtons: { hint() {}, setOpener() {}, dispose() {} }, root: document.createElement('div'), state: {},
    toMap: (x, y) => [x / 10, y / 10], view: () => ({ x: 30, z: 22, scale: 10 }),
    addDraw: (layer, fn) => (draws.push({ layer, fn }), () => {}), room: () => ({ x: 0, y: 0, w: 600, h: 450 }), addFrame: () => () => {}, markDirty() {}, setFigureAt() {}, onView: () => () => {}, onToggle: () => () => {},
  });
  ctx.input.layer = (h, order) => (layers.push({ h, order }), () => {});
  ctx.input.bindKey = (code, fn, order = 0) => (keys.push({ code, fn, order }), () => {});
  b.table.slots.figurineRows = gmFigurineRows(b.table);
  b.layer = attachTokens2d(b.table);
  const onDraws = [];
  const { onDraw } = b.layer;
  b.layer.onDraw = (fn) => (onDraws.push(fn), onDraw(fn));
  b.group = mountGroup2d(b.table, b.layer);
  b.connect(snapshot({ you: { role: 'gm', name: 'Ведущий' }, chars, tokens }));
  const ptr = (x, z, o = {}) => ({ id: 1, x: x * 10, y: z * 10, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...o });
  const order = () => [...layers].sort((p, q) => q.order - p.order).map((l) => l.h);
  b.drag = (from, to, o = {}, how = 'drop') => {
    const g = order().map((h) => h.down?.(ptr(...from, o))).find(Boolean);
    if (!g) return false;
    if (how !== 'tap') g.move(ptr(...to, o));
    g.end(ptr(...to, o), how);
    return true;
  };
  /** The hand on a figurine: moved and let go by the test. */
  b.grip = (from, o = {}) => {
    const g = order().map((h) => h.down?.(ptr(...from, o))).find(Boolean);
    return { move: (to) => g.move(ptr(...to, o)), end: (to, how) => g.end(ptr(...to, o), how) };
  };
  b.drawn = () => onDraws;
  b.tap = (at, o) => b.drag(at, at, o, 'tap') || order().some((h) => h.click?.(ptr(...at, o)));
  b.key = (code) => [...keys].sort((p, q) => q.order - p.order).find((k) => k.code === code && k.fn({ code, repeat: false, shift: false }));
  b.finals = () => b.socket.requests('token:move').filter((r) => r.final);
  return b;
}
const SHIFT = { shift: true };
const goblins = (n, o = {}) => Array.from({ length: n }, (_, i) => token(`g${i}`, 'gob', { p: [0.75 + 1.5 * (i % 10), 0, 0.75 + 1.5 * Math.floor(i / 10)], ry: 0, hidden: false, ...o }));

beforeEach(() => dom.reset());

test('Shift adds and takes out, the figurine chosen before is the first; Escape and a click aside let the group go', () => {
  const b = setup(goblins(4));
  const at = (i) => [0.75 + 1.5 * i, 0.75];
  b.tap(at(0));
  assert.equal(b.table.store.selection(), 'g0');
  b.tap(at(1), SHIFT);
  b.tap(at(2), SHIFT);
  assert.deepEqual(b.group.ids(), ['g0', 'g1', 'g2']);
  b.tap(at(0), SHIFT);
  assert.deepEqual(b.group.ids(), ['g1', 'g2']);
  assert.equal(b.table.store.selection(), 'g1');
  b.key('Escape');
  assert.deepEqual(b.group.ids(), []);
  assert.equal(b.table.store.selection(), 'g1', 'the first Escape keeps the one chosen');
  b.tap(at(2), SHIFT);
  b.tap([30, 30]);
  assert.deepEqual(b.group.ids(), []);
  b.tap(at(1), SHIFT);
  b.tap(at(2), SHIFT);
  b.tap(at(3));
  assert.deepEqual(b.group.ids(), [], 'another figurine chosen without Shift');
});

test('a frame takes hidden figurines too, and no more than a group holds', () => {
  const b = setup([...goblins(3), token('spy', 'gob', { p: [0.75, 0, 3.75], ry: 0, hidden: true })]);
  b.drag([0, 0], [20, 5], SHIFT);
  assert.deepEqual(b.group.ids().sort(), ['g0', 'g1', 'g2', 'spy']);
  assert.equal(b.finals().length, 0, 'nothing moves');
  const many = setup(goblins(60));
  many.drag([0, 0], [59, 44], SHIFT);
  assert.equal(many.group.ids().length, GROUP_MAX);
});

test('one dragged takes the others along; each lands once, one after the other on the wire, and the group stays', async () => {
  const b = setup(goblins(30));
  b.drag([0, 0], [20, 10], SHIFT);
  assert.equal(b.group.ids().length, 30);
  b.drag([2.25, 0.75], [8.25, 6.75]);
  await settle();
  const ends = b.finals();
  assert.equal(new Set(ends.map((r) => r.id)).size, 30);
  assert.equal(ends.length, 30);
  for (const r of ends) {
    const i = Number(r.id.slice(1));
    assert.ok(Math.hypot(r.p[0] - (6.75 + 1.5 * (i % 10)), r.p[2] - (6.75 + 1.5 * Math.floor(i / 10))) < 1e-6, `${r.id}: ${r.p}`);
  }
  assert.ok(b.socket.requests('token:move').filter((r) => !r.final).every((r) => r.id === 'g1'), 'only the one in hand is streamed');
  assert.equal(b.group.ids().length, 30);
});

test('a figurine that is not of the group is dragged alone and lets the group go', async () => {
  const b = setup(goblins(3));
  b.tap([0.75, 0.75], SHIFT);
  b.tap([2.25, 0.75], SHIFT);
  b.drag([3.75, 0.75], [9.75, 9.75]);
  await settle();
  assert.deepEqual(b.finals().map((r) => r.id), ['g2']);
  assert.deepEqual(b.group.ids(), []);
});

test('a drag given up leaves the others where they were', async () => {
  const b = setup(goblins(3));
  b.drag([0, 0], [20, 5], SHIFT);
  b.drag([0.75, 0.75], [9.75, 9.75], {}, 'cancel');
  await settle();
  assert.deepEqual(b.finals().map((r) => r.id), ['g0'], 'only the one in hand goes back');
  assert.deepEqual(b.group.ids().sort(), ['g0', 'g1', 'g2']);
});

test('the disc goes with the hand and the others beside it; what would land and what is told goes from cell to cell', () => {
  const b = setup(goblins(2));
  b.drag([0, 0], [4, 2], SHIFT);
  const near = (at, x, z) => assert.ok(Math.hypot(at[0] - x, at[1] - z) < 1e-9, `${at} is not ${x}, ${z}`);
  let told = 0;
  const { moveToken } = b.table.store;
  b.table.store.moveToken = (...a) => (told++, moveToken(...a));
  const g = b.grip([0.75, 0.75]);
  g.move([3.1, 0.9]);
  near(b.layer.at('g0'), 3.1, 0.9);
  near(b.layer.landing('g0'), 3.75, 0.75);
  // the light of a player's own figurine and the fog ask this one: it stays where the figurine was taken
  near(b.layer.rest('g0'), 0.75, 0.75);
  for (const fn of b.drawn()) fn();
  near([b.layer.visual('g1').x, b.layer.visual('g1').z], 4.6, 0.9);
  g.move([3.3, 0.8]);
  g.move([4.2, 0.7]);
  near(b.layer.at('g0'), 4.2, 0.7);
  assert.equal(told, 1, 'within a cell nothing is told');
  g.end([4.2, 0.7], 'drop');
  // it stands on its cell at once, and its disc glides there from the hand
  near(b.layer.rest('g0'), 3.75, 0.75);
  near(b.layer.at('g0'), 4.2, 0.7);
  assert.deepEqual(b.finals().map((r) => r.p[0]), [3.75, 5.25]);
});

test('a drag given up under the fog: the figurine stands where it was taken at once, only its disc glides back', () => {
  const b = setup(goblins(1));
  const g = b.grip([0.75, 0.75]);
  g.move([20, 20]);
  g.end([20, 20], 'cancel');
  assert.deepEqual(b.layer.rest('g0'), [0.75, 0.75]);
  assert.deepEqual(b.layer.at('g0').map((v) => Math.round(v)), [20, 20]);
});

test('the menu of one of them hides, hurts and takes off them all, asked once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const own = (hp) => ({ vitals: { hp, hpMax: 10, hpTemp: 0, conditions: [], counters: [] } });
  const b = setup([token('a', 'gob', { p: [0.75, 0, 0.75], hidden: false, ...own(10) }), token('b', 'gob', { p: [2.25, 0, 0.75], hidden: true, ...own(3) }),
    token('c', 'boss', { p: [3.75, 0, 0.75], hidden: false }), token('d', 'boss', { p: [5.25, 0, 0.75], hidden: false }), token('far', 'gob', { p: [30, 0, 30], hidden: false })],
  [gmChar('gob', 'Гоблин'), gmChar('boss', 'Вождь')]);
  const row = (label) => [...b.hud.querySelectorAll('.sh-pop button')].find((x) => text(x).includes(label));
  const menu = (id) => {
    b.table.records.figurineMenu(id, 10, 10);
    dom.flush();
  };
  b.drag([0, 0], [20, 5], SHIFT);
  menu('far');
  assert.ok(row('Скрыть от игроков') && !row('Скрыть всех'), 'a figurine that is not of the group has its own menu');
  menu('a');
  assert.match(text(b.hud.querySelector('.sh-pop')), /ВЫБРАНО ФИГУРОК: 4/);
  click(row('Скрыть всех'));
  t.mock.timers.tick(200);
  await settle();
  assert.deepEqual(b.socket.requests('token:patch').map((r) => [r.id, r.hidden]), [['a', true], ['c', true], ['d', true]]);
  const marks = new Set(b.socket.requests('token:patch').map((r) => r.step));
  assert.ok(marks.size === 1 && !marks.has(undefined), 'one press is one step for Ctrl+Z');
  menu('b');
  const input = b.hud.querySelector('.sh-pop input');
  click(row('Урон всем'));
  assert.equal(input.getAttribute('aria-invalid'), 'true', 'no number, no damage');
  input.value = '4';
  click(row('Урон всем'));
  const hp = (id) => b.table.store.hpOf({ char: b.table.store.token(id).char, token: id }).hp;
  assert.deepEqual(['a', 'b'].map(hp), [6, 0]);
  menu('b');
  const before = hp('c');
  b.hud.querySelector('.sh-pop input').value = '1';
  click(row('Урон всем'));
  assert.equal(hp('c'), before - 1, 'the two figurines of one sheet share its hit points: hurt once');
  menu('a');
  click(row('Убрать всех'));
  assert.equal(b.socket.requests('token:remove').length, 0);
  click(row('Точно убрать 4?'));
  await settle();
  assert.deepEqual(b.socket.requests('token:remove').map((r) => [...r.ids].sort()), [['a', 'b', 'c', 'd']]);
});

test('in the menu of a group the rows of the one clicked stand under its name, after those of the group', () => {
  const b = setup(goblins(3));
  b.table.slots.figurineOwn = () => html`<button type="button">Высота…</button>`;
  const lines = (id) => {
    b.table.records.figurineMenu(id, 10, 10);
    dom.flush();
    return [...b.hud.querySelector('.sh-pop').querySelectorAll('h6, button')].map((x) => text(x).trim());
  };
  const alone = lines('g0');
  assert.deepEqual([alone[0], alone[1], alone[2], alone.at(-1)], ['ГОБЛИН', 'Открыть лист', 'Высота…', 'Записать']);
  b.drag([0, 0], [4, 2], SHIFT);
  assert.equal(b.group.ids().length, 3);
  const all = lines('g0');
  assert.equal(all[0], 'ВЫБРАНО ФИГУРОК: 3');
  assert.ok(all.indexOf('Убрать всех со сцены') < all.indexOf('ГОБЛИН'));
  assert.deepEqual(all.slice(all.indexOf('ГОБЛИН')), ['ГОБЛИН', 'Открыть лист', 'Высота…', 'Записать']);
});

test('the group goes into the order of turns by one row; «Убрать павших» takes the GM’s own at zero, never a player’s', async () => {
  const own = (hp) => ({ hidden: false, vitals: { hp, hpMax: 10, hpTemp: 0, conditions: [], counters: [] } });
  const at = (hp) => ({ vitals: { hp, hpMax: 10, hpTemp: 0, counters: [] } });
  const b = setup([token('a', 'gob', { p: [0.75, 0, 0.75], ...own(0) }), token('b', 'gob', { p: [2.25, 0, 0.75], ...own(3) }),
    token('c', 'boss', { p: [3.75, 0, 0.75], hidden: true }), token('hero', 'hero', { p: [5.25, 0, 0.75], hidden: false }), token('imp', 'imp', { p: [6.75, 0, 0.75], hidden: false }),
    token('wall', 'wall', { p: [8.25, 0, 0.75], hidden: false }), token('far', 'gob', { p: [30, 0, 30], ...own(0) })],
  [gmChar('gob', 'Гоблин'), gmChar('boss', 'Вождь', at(-2)), gmChar('hero', 'Мира', { kind: 'pc', owner: 'Аня', ...at(0) }), gmChar('imp', 'Бес', { owner: 'Аня', ...at(0) }),
    gmChar('wall', 'Стена', { vitals: { hp: 0, hpMax: 0, hpTemp: 0, counters: [] } })]);
  b.socket.answer('turn:set', () => ({ ok: true }));
  b.socket.answer('token:remove', () => ({ ok: true }));
  const row = (label) => [...b.hud.querySelectorAll('.sh-pop button')].find((x) => text(x).includes(label));
  const menu = () => {
    b.table.records.figurineMenu('a', 10, 10);
    dom.flush();
  };
  b.drag([0, 0], [20, 5], SHIFT);
  menu();
  click(row('В порядок ходов'));
  await settle();
  assert.deepEqual(b.socket.requests('turn:set').map((r) => ({ ...r.op, tokens: [...r.op.tokens].sort() })), [{ kind: 'join', tokens: ['a', 'b', 'c', 'hero', 'imp', 'wall'], roll: true }]);
  const list = ['a', 'b', 'c', 'hero', 'imp', 'wall'].map((id) => ({ token: id, ...(id === 'hero' ? {} : { init: 5 }) }));
  b.socket.fire('delta', { turn: { round: 1, queue: { at: null, list } } });
  dom.flush();
  menu();
  assert.equal(row('В порядок ходов'), undefined, 'all are there; a player whose number is not there rolls himself');
  click(row('Убрать павших (2)'));
  await settle();
  assert.deepEqual(b.socket.requests('token:remove').map((r) => [...r.ids].sort()), [['a', 'c']]);
  assert.match(b.toasts.at(-1), /Убрано павших: 2/);
});

/** What a sheet's change needs to show at once on the page. */
const SHEET = { deathSaves: { ok: 0, fail: 0 }, records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages: [] } };

test('«Состояние всем…» puts it on each once and takes it off all; one who has it keeps its level and starts the rounds anew', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const own = (conditions) => ({ hidden: false, vitals: { hp: 5, hpMax: 10, hpTemp: 0, counters: [] }, conditions });
  const b = setup([token('a', 'gob', { p: [0.75, 0, 0.75], ...own([]) }), token('b', 'gob', { p: [2.25, 0, 0.75], ...own([{ id: 'exhaustion', n: 3, rounds: null }]) }),
    token('c', 'boss', { p: [3.75, 0, 0.75], hidden: false }), token('d', 'boss', { p: [5.25, 0, 0.75], hidden: false })],
  [gmChar('gob', 'Гоблин'), gmChar('boss', 'Вождь', { ...SHEET, conditions: [] })]);
  const pop = () => b.hud.querySelector('.sh-pop');
  const press = (label) => {
    click([...pop().querySelectorAll('button')].find((x) => text(x).trim() === label));
    dom.flush();
  };
  const open = () => {
    b.table.records.figurineMenu('a', 10, 10);
    dom.flush();
    press('Состояние всем…');
  };
  const sent = async () => {
    t.mock.timers.tick(200);
    await settle();
    return [b.socket.requests('token:patch').map((r) => [r.id, r.conditions]), b.socket.requests('char:patch').map((r) => [r.id, r.set.ops])];
  };
  b.drag([0, 0], [20, 5], SHIFT);
  open();
  press('2');
  click([...pop().querySelectorAll('.cond-pick')].find((x) => text(x) === 'Истощение'));
  assert.equal(pop().hidden, true);
  const [figures, sheets] = await sent();
  assert.deepEqual(figures, [['a', [{ id: 'exhaustion', set: { rounds: 2, n: 1 } }]], ['b', [{ id: 'exhaustion', set: { rounds: 2 } }]]]);
  assert.deepEqual(sheets, [['boss', [{ op: 'condition', id: 'exhaustion', set: { rounds: 2, n: 1 } }]]], 'the two figurines of one sheet share it');
  assert.equal(b.table.store.token('b').conditions[0].n, 3);
  open();
  assert.equal([...pop().querySelectorAll('.cond-pick')].some((x) => text(x) === 'Истощение'), false, 'all have it');
  press('Истощение');
  assert.equal(pop().hidden, false, 'another may be taken off or put on');
  await sent();
  assert.deepEqual(['a', 'b'].map((id) => b.table.store.token(id).conditions), [[], []]);
  assert.deepEqual(b.table.store.char('boss').conditions, []);
});

test('a finger chooses too, while «Несколько фигурок» holds the Shift: a touch, a frame, and an Alt that is only kept', () => {
  const b = setup(goblins(4));
  const at = (i) => [0.75 + 1.5 * i, 0.75];
  const KEPT = { mouse: false, shift: true, kept: true };
  b.tap(at(0), KEPT);
  b.tap(at(1), KEPT);
  assert.deepEqual(b.group.ids(), ['g0', 'g1']);
  b.drag([0, 3], [6, 0], { ...KEPT, alt: true });
  assert.equal(b.group.ids().length, 4);
});
