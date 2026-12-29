// The plates as the layer of figurines places them, on a stand-in of the page: neighbours part at rest, and nobody's plate
// changes its place while something moves.

import assert from 'node:assert/strict';
import { test } from 'node:test';

const brush = () => new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => ({ width: 40, addColorStop() {} })), set: (o, k, v) => ((o[k] = v), true) });
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: brush }) };

const { drawFigures } = await import('./draw.ts');
const { createState } = await import('./state.ts');
const { TURN_COLOR } = await import('./paint.ts');

/** Where on the screen the mark of a turn was painted: the middle of its wedges, «x,y». */
function turnMarks(paint) {
  const at = [];
  let points = [];
  const g = brush();
  g.beginPath = () => { points = []; };
  g.moveTo = (x, y) => points.push([x, y]);
  g.fill = () => {
    if (g.fillStyle === TURN_COLOR) at.push([0, 1].map((k) => Math.round(points.reduce((s, q) => s + q[k], 0) / points.length)).join(','));
  };
  paint(g);
  return at;
}

let role = 'gm';

/** Figurines a cell of 60 px apart; every plate with a name is 90 by 22. */
function page(...spots) {
  if (spots[0] === 'cross') spots = [['up', 0, 0], ['mid', 0, 1.5], ['low', 0, 3], ['l', -1.5, 1.5], ['r', 1.5, 1.5]];
  const state = createState();
  for (const [id, x, z, pc = false] of spots) {
    state.entries.set(id, { d: { id, name: id, monogram: id, pc, own: false, hidden: false, look: null, p: [x, 0, z] }, x, z, ox: 0, oz: 0, ry: 0, cells: 1, r: 0.65, plate: null, picture: null, height: 0 });
  }
  let selected = null;
  let turn = null;
  let last = [];
  const draws = {};
  const table = {
    role, store: { selection: () => selected, turn: () => turn },
    ctx: { state: {}, map: { grid: { step: 1.5 } }, ui: { shell: { strip: { getBoundingClientRect: () => ({ width: 0, height: 0 }) }, onChange() {} } }, markDirty() {}, coverPlaces() {}, addDraw: (layer, fn) => ((draws[layer] = fn), () => {}) },
  };
  drawFigures(table, state, { size: () => ({ w: 90, h: 22 }), measureNames() {}, nameSize: () => ({ w: 90, h: 22 }), wordSize: () => ({ w: 70, h: 12 }), placeScreen: (items) => { last = [...items]; } }, new Set());
  return {
    state, table, layers: draws,
    select: (id) => { selected = id; },
    turnOf: (id) => { turn = id === null ? null : { round: 1, queue: { at: id, list: [] } }; },
    turns: () => turnMarks((g) => { for (const layer of ['tokens', 'over']) draws[layer](g, { view: { x: 0, z: 0, scale: 40 }, screen: { w: 800, h: 600 }, pad: 0, dpr: 1, moving: false, toScreen: (x, z) => [100 + x * 40, 100 + z * 40] }); }),
    /** One picture: «a:over b:under c:-», the last for one without its name. */
    draw(over = {}) {
      const scale = over.scale ?? 40;
      draws.tokens(brush(), { view: { x: 0, z: 0, scale }, screen: { w: 800, h: 600 }, pad: 0, dpr: 1, moving: false, toScreen: (x, z) => [100 + x * scale, 100 + z * scale], ...over });
      return last.map((i) => `${i.id}:${i.level === 'name' ? (i.under ? 'under' : 'over') : i.level === 'full' ? 'full' : i.wants.includes('word') && !i.quiet ? `word ${i.under ? 'under' : 'over'}` : '-'}`).join(' ');
    },
  };
}

const move = (p, id, x, z) => {
  const e = p.state.entries.get(id);
  e.d = { ...e.d, p: [x, 0, z] };
  return e;
};

test('two neighbours: the second name goes under its disc, at rest only', () => {
  const p = page(['a', 0, 0], ['b', 1.5, 0]);
  assert.equal(p.draw({ moving: true }), 'a:over b:over');
  assert.equal(p.draw(), 'a:over b:under');
  assert.equal(p.draw({ moving: true }), 'a:over b:under', 'and stays there when the map moves');
});

test('while a figurine glides nobody changes; who came gives way, who stood keeps his place', () => {
  const p = page(['new', 6, 0, true], ['a', 0, 0], ['b', 1.5, 0]);
  p.draw();
  const e = move(p, 'new', 3, 0);
  for (const x of [5, 4, 3.2]) {
    e.x = x;
    assert.equal(p.draw(), 'new:over a:over b:under');
  }
  e.x = 3;
  assert.equal(p.draw(), 'new:over a:over b:under');
  const f = move(p, 'new', -1.5, 0);
  f.x = -1.5;
  assert.equal(p.draw(), 'new:under a:over b:under');
});

test('no room for the name: the figurine waits without it until the map is closer', () => {
  const p = page('cross');
  const near = p.draw({ scale: 34 });
  assert.match(near, /:-/);
  assert.equal(p.draw({ scale: 34 }), near, 'a second look changes nothing');
  assert.equal(p.draw({ scale: 80 }), 'up:over mid:over low:over l:over r:over');
});

test('pointing at one of a tight crowd, or choosing it, changes nobody else, and it is as it was after', () => {
  for (const id of ['up', 'mid', 'low', 'l', 'r']) {
    for (const how of ['hover', 'choose']) {
      const p = page('cross');
      const before = p.draw({ scale: 34 });
      const aim = (x) => (how === 'hover' ? (p.state.hovered = x) : p.select(x));
      aim(id);
      assert.equal(p.draw({ scale: 34 }), before.replace(new RegExp(`${id}:[a-z-]+`), `${id}:full`), `${how} ${id}`);
      aim(null);
      assert.equal(p.draw({ scale: 34 }), before, `after ${how} ${id}`);
    }
  }
});

test('in a tight crowd the one whose turn it is and one\'s own figurine are named', () => {
  const p = page('cross');
  p.draw({ scale: 34 });
  const without = p.draw({ scale: 34 }).split(' ').find((x) => /:(-|word)/.test(x)).split(':')[0];
  p.turnOf(without);
  assert.match(p.draw({ scale: 34 }), new RegExp(`\\b${without}:(over|under)`));
  p.turnOf(null);
  p.draw({ scale: 34 });
  const e = p.state.entries.get(without);
  e.d = { ...e.d, own: true };
  assert.match(p.draw({ scale: 34 }), new RegExp(`\\b${without}:(over|under)`));
});

test('a player\'s own figurine keeps its name however far out the map is; the others are discs there', (t) => {
  t.after(() => { role = 'gm'; });
  role = 'player';
  const p = page(['a', 0, 0], ['mine', 6, 0, true], ['ally', 12, 0, true]);
  const e = p.state.entries.get('mine');
  e.d = { ...e.d, own: true };
  assert.equal(p.draw({ scale: 19 }), 'a:- mine:over ally:-');
  e.d = { ...e.d, own: false };
  assert.equal(p.draw({ scale: 19 }), 'a:- mine:- ally:-');
});

test('on a television the party is named in a crowd of enemies, who give way', (t) => {
  const was = globalThis.location;
  t.after(() => { globalThis.location = was; role = 'gm'; });
  role = 'player';
  // the enemies stood there first
  const come = () => {
    const p = page(['up', 0, 0], ['low', 0, 3], ['l', -1.5, 1.5], ['r', 1.5, 1.5], ['hero', 0, 1.5, true]);
    const hero = p.state.entries.get('hero');
    p.state.entries.delete('hero');
    p.draw({ scale: 34 });
    p.state.entries.set('hero', hero);
    return p.draw({ scale: 34 });
  };
  assert.match(come(), /hero:(-|word)/, 'a page that is no television: who came gives way');
  globalThis.location = { search: '?tv' };
  assert.match(come(), /hero:(over|under)/);
});

test('no name on the face of a figurine an effect has; one the fog closes tells nothing by its neighbour', () => {
  const p = page(['a', 0, 0], ['low', 0, 1.5]);
  p.state.poses = new Map([['a', { dx: 0, dz: 0, scale: 1, alpha: 1, turn: 0, chrome: false }]]);
  assert.equal(p.draw({ scale: 34 }), 'a:- low:under');
  p.state.poses = new Map();
  const q = page(['a', 0, 0], ['low', 0, 1.5]);
  q.state.plateHidden = (id) => id === 'a';
  assert.equal(q.draw({ scale: 34 }), 'a:- low:over');
});

test('from afar the words of the wounded part as names do, and what has no room keeps its bar', () => {
  const p = page(['a', 0, 0], ['b', 1.5, 0], ['c', 0.75, 1.5]);
  for (const e of p.state.entries.values()) e.d.wounds = 'low';
  p.table.role = 'player';
  assert.equal(p.draw({ scale: 30 }), 'a:word over b:- c:word over', 'under b lies the face of c');
  p.state.entries.delete('c');
  assert.equal(p.draw({ scale: 30 }), 'a:word over b:word under');
  p.state.entries.get('b').d.wounds = 'whole';
  assert.equal(p.draw({ scale: 30 }), 'a:word over b:-');
});

test('whose turn it is has its mark where it stands or is carried; what is not to be seen here has none', () => {
  const p = page(['a', 0, 0], ['b', 1.5, 0]);
  assert.deepEqual(p.turns(), []);
  p.turnOf('b');
  assert.deepEqual(p.turns(), ['160,100']);
  p.state.drag = { id: 'b', from: [1.5, 0], to: [3, 3], hand: [3, 3], ry: 0 };
  assert.deepEqual(p.turns(), ['220,220']);
  p.state.drag = null;
  p.state.plateHidden = (id) => id === 'b';
  assert.deepEqual(p.turns(), [], 'under the fog');
  p.state.plateHidden = null;
  p.state.poses = new Map([['b', { dx: 0, dz: 0, scale: 1, alpha: 0, turn: 0, chrome: false }]]);
  assert.deepEqual(p.turns(), [], 'made invisible');
  p.turnOf('unseen');
  assert.deepEqual(p.turns(), []);
});

test('the read-out of a drag takes the count of the speed that stands under it', () => {
  const p = page(['a', 0, 0]);
  p.state.drag = { id: 'a', from: [0, 0], to: [10.653, 0], hand: [10.653, 0], ry: 0, moved: true };
  const read = () => {
    const said = [];
    const g = brush();
    g.fillText = (text) => said.push(text);
    g.measureText = () => ({ width: 40 });
    p.layers.tools(g, { view: { x: 0, z: 0, scale: 40 }, screen: { w: 800, h: 600 }, toScreen: (x, z) => [x, z] });
    return said;
  };
  assert.deepEqual(read(), ['10,7 м (36 фт) · 7,1 кл.']);
  p.state.note = { text: 'осталось 0 м (0 фт)', warn: false, way: { m: 10.653, mark: [35, true] } };
  assert.deepEqual(read(), ['10,5 м (35 фт) · 7,1 кл.', 'осталось 0 м (0 фт)']);
});

test('the one chosen or in hand moves nobody', () => {
  const p = page(['a', 0, 0], ['b', 1.5, 0]);
  p.draw();
  p.select('a');
  assert.equal(p.draw(), 'a:full b:under');
  p.select(null);
  assert.equal(p.draw(), 'a:over b:under');
  p.state.drag = { id: 'a', from: [0, 0], to: [0, 3], hand: [0, 3], ry: 0 };
  assert.equal(p.draw(), 'a:- b:under');
});

test('one of several alike has its number on the disc while the map does not say its name; a name the GM gave has none', () => {
  const p = page(['a', 0, 0], ['b', 3, 0], ['c', 6, 0], ['d', 9, 0]);
  const call = (id, name) => { p.state.entries.get(id).d = { ...p.state.entries.get(id).d, monogram: 'Гоблин', name }; };
  call('a', 'Гоблин');
  call('b', 'Гоблин 2');
  call('c', 'Одноглазый');
  call('d', 'Гоблин 13');
  const numbers = (scale) => {
    const said = [];
    const g = brush();
    g.fillText = (text) => said.push(text);
    p.layers.tokens(g, { view: { x: 0, z: 0, scale }, screen: { w: 800, h: 600 }, pad: 0, dpr: 1, moving: false, toScreen: (x, z) => [100 + x * scale, 100 + z * scale] });
    return said;
  };
  assert.deepEqual(numbers(20), ['2', '13'], 'far off: dots alone');
  assert.deepEqual(numbers(40), [], 'the names are on the plates');
  assert.deepEqual(numbers(10), [], 'too small for a number');
  p.select('b');
  assert.deepEqual(numbers(20), ['13'], 'the chosen one is named');
  p.select(null);
  p.table.ctx.state.labels = false;
  assert.deepEqual(numbers(20), [], 'the names are switched off');
  p.table.ctx.state.labels = true;
  p.state.plateHidden = (id) => id === 'd';
  assert.deepEqual(numbers(20), ['2'], 'under the fog');
});

test('the label of a place hears of the open plate over the chosen figurine and over the one under the mouse', () => {
  const p = page(['a', 0, 0], ['b', 1.5, 0]);
  let told = [];
  p.table.ctx.coverPlaces = (discs) => { told = discs.map((d) => d.plate !== null); };
  p.draw();
  assert.deepEqual(told, [false, false]);
  p.state.hovered = 'b';
  p.draw();
  assert.deepEqual(told, [false, true]);
  p.select('a');
  p.draw();
  assert.deepEqual(told, [true, true]);
});
