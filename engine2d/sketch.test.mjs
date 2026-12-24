// «Карандаш» on a 2D map: what a gesture sends, whose lines the eraser takes, and when a player has the tool.
import { byText, click, dom } from '../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { render } = await import('lit-html');
const { createFloors } = await import('../engine/floors/core.ts');
const { attachSketch2d } = await import('./sketch.ts');
const tick = () => new Promise((r) => setImmediate(r));

function page({ role = 'gm', draws = true } = {}) {
  const sent = [];
  const wired = new Map();
  const topics = new Map();
  let mode = null;
  const tools = [];
  const policy = { playerDraw: draws };
  const ctx = {
    size: { w: 20, h: 10 }, floors: createFloors({ places: [], image: '' }), floorButtons: { hint() {}, setOpener() {}, dispose() {} }, ui: { flashHint() {} }, editing: () => false, device: { coarse: false }, markDirty() {}, addDraw: () => () => {},
    // a metre of the map is fifty pixels
    toMap: (x, y) => [x / 50, y / 50], view: () => ({ scale: 50 }),
    input: {
      mode: () => mode?.id ?? null, onMode: () => () => {}, bindKey: () => () => {},
      enter: (m) => (mode = m),
      leave(id) {
        if (mode?.id !== id) return;
        const m = mode;
        mode = null;
        m.exit();
      },
    },
  };
  const table = {
    ctx, role, toast: (t) => sent.push(['toast', t]),
    store: {
      campaign: () => ({ policy }), on: (t, fn) => (topics.set(t, fn), () => {}),
      wire: { on: (e, fn) => wired.set(e, fn), request: async (e, req) => (sent.push([e, req]), { ok: true, id: 'new', erased: 1 }) },
    },
    hudButtons: {
      refresh() {},
      addTool: (t) => (tools.push(t), () => tools.splice(tools.indexOf(t), 1)),
    },
  };
  attachSketch2d(table);
  const p = (x, y, button = 0) => ({ x, y, button });
  return {
    sent, tools, mode: () => mode, hear: (e, v) => wired.get(e)(v),
    allow(yes) {
      policy.playerDraw = yes;
      topics.get('campaign')();
    },
    drag(...at) {
      const g = mode.down(p(...at[0]));
      for (const a of at.slice(1)) g.move(p(...a));
      g.end(p(...at.at(-1)), at.length > 1 ? 'drop' : 'tap');
    },
    block() {
      const host = dom.document.createElement('div');
      render(tools[0].options(), host);
      return host;
    },
  };
}
const LINES = { sketch: [{ id: 'his', color: 0, parts: [[[1, 1], [5, 1]]] }, { id: 'own', color: 1, parts: [[[1, 2], [5, 2]]], mine: true }] };

beforeEach(() => dom.reset());

test('a stroke goes thinned and inside the map, in the colour chosen; a tap is a dot', async () => {
  const t = page();
  t.tools[0].toggle();
  assert.equal(t.mode().key({ code: 'Digit3' }), true);
  t.drag([50, 50], [100, 50], [150, 50], [200, 50], [-40, 50]);
  t.drag([250, 250]);
  await tick();
  const steps = t.sent.map(([, { step }]) => step);
  assert.deepEqual(t.sent, [
    ['sketch:draw', { color: 2, points: [[1, 1], [4, 1], [0, 1]], step: steps[0] }],
    ['sketch:draw', { color: 2, points: [[5, 5]], step: steps[1] }],
  ]);
  assert.notEqual(steps[0], steps[1], 'each line is a step of its own');
  assert.equal(t.mode().down({ x: 1, y: 1, button: 2 }), null);
  assert.equal(t.mode().down({ x: 1001, y: 1, button: 0 }), null, 'a line begins on the map');
});

test('the eraser of a player takes his own lines alone, the GM\'s any; Z takes back one\'s own last', async () => {
  for (const [role, gone] of [['player', ['own']], ['gm', ['his', 'own']]]) {
    const t = page({ role });
    t.hear('snapshot', LINES);
    t.tools[0].toggle();
    t.mode().key({ code: 'KeyX' });
    t.drag([150, 20], [150, 180]);
    await tick();
    assert.deepEqual(t.sent, [['sketch:erase', { ids: gone }]]);
    t.mode().key({ code: 'KeyZ' });
    await tick();
    assert.deepEqual(t.sent[1], ['sketch:erase', { ids: ['own'] }]);
  }
});

test('«Стереть всё» asks once more; there is nothing to erase on a clean map', async () => {
  const t = page();
  assert.equal(t.tools[0].active(), false, 'the strip is there while the pencil is in hand');
  t.tools[0].toggle();
  assert.equal(byText(t.block(), 'button', 'Стереть всё').disabled, true);
  t.hear('sketch', { put: LINES.sketch });
  click(byText(t.block(), 'button', 'Стереть всё'));
  assert.deepEqual(t.sent, []);
  click(byText(t.block(), 'button', 'Точно стереть'));
  await tick();
  assert.deepEqual(t.sent, [['sketch:clear', {}]]);
});

test('a player has the pencil while the GM lets the players draw', () => {
  const t = page({ role: 'player', draws: false });
  assert.equal(t.tools.length, 0);
  t.allow(true);
  assert.equal(t.tools.length, 1);
  t.tools[0].toggle();
  t.allow(false);
  assert.equal(t.tools.length, 0);
  assert.equal(t.mode(), null, 'the pencil is taken out of the hand');
  assert.equal(page({ role: 'spectator' }).tools.length, 0);
});
