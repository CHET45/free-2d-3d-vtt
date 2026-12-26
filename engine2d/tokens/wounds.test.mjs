// What a player is told of an enemy on the flat map: the plate of the disc carries the step or the opened numbers, and
// follows them. The real table and store on a fake socket and the real layer; the map's view is a stand-in.

import { dom } from '../../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { card, settle, snapshot, tableBench, token } = await import('../../engine/table/ui/bench.mjs');
const { attachTokens2d } = await import('./layer.ts');
const { createFloors } = await import('../../engine/floors/core.ts');

test('the plate of an enemy on the flat map: a word, another word, the numbers, nothing', async () => {
  dom.reset();
  const b = tableBench({ role: 'spectator' });
  const { ctx } = b.app;
  const root = document.createElement('div');
  document.body.appendChild(root);
  Object.assign(ctx, {
    map: { grid: { step: 1.5, offset: [0, 0], show: true, snap: true }, places: [] }, size: { w: 60, h: 45 }, root, state: {},
    floors: createFloors({ places: [], image: '' }), floorButtons: { hint() {}, setOpener() {}, dispose() {} },
    toMap: (x, y) => [x / 10, y / 10], toScreen: (x, z) => [x * 10, z * 10], view: () => ({ x: 30, z: 22, scale: 10 }), setView() {},
    room: () => ({ x: 0, y: 0, w: 600, h: 450 }), lookAt() {}, locked: () => false,
    addDraw: () => () => {}, addFrame: () => () => {}, markDirty() {}, setFigureAt() {}, onView: () => () => {}, onToggle: () => () => {},
  });
  ctx.input.layer = () => () => {};
  attachTokens2d(b.table);
  const foe = (over) => token('t-foe', 'foe', { p: [3.75, 0, 3.75], ...over });
  b.connect(snapshot({ you: { role: 'spectator' }, chars: [card('foe', 'Гоблин', { kind: 'npc', hp: null })], tokens: [foe({ wounds: 'whole' })] }));
  await settle();
  const hp = () => ctx.ui.labelLayer.querySelector('.tk-hp');
  const word = () => (hp().hidden ? null : hp().querySelector('.tk-hp-num').textContent);
  assert.equal(word(), 'цел');
  const next = (over) => {
    b.delta({ tokens: [foe(over)] });
    dom.flush();
    return word();
  };
  assert.equal(next({ wounds: 'hurt' }), 'ранен');
  assert.equal(next({ wounds: 'low' }), 'еле стоит');
  assert.equal(next({ wounds: 'low', down: true }), 'повержен');
  assert.equal(next({ hp: { hp: 3, hpMax: 40, hpTemp: 0 } }), '3 / 40');
  assert.equal(next({}), null);
});
