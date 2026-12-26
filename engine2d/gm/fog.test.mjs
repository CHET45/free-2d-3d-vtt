// «Туман» without a mouse at the last corner: Enter closes the shape, and the hint of the tool says so.

import { dom } from '../../engine/table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { settle, snapshot, tableBench } = await import('../../engine/table/ui/bench.mjs');
const { createFloors } = await import('../../engine/floors/core.ts');
const { mountFogTool2d } = await import('./fog.ts');

beforeEach(() => dom.reset());

test('Enter closes the polygon of the fog, not before its third corner; the hint names the key', async () => {
  const b = tableBench({ role: 'gm', name: 'Ведущий' });
  const { ctx } = b.app;
  let mode = null;
  Object.assign(ctx, {
    root: document.createElement('div'), map: { grid: { step: 1.5 }, places: [] }, floors: createFloors({ places: [], image: '' }),
    toMap: (x, y) => [x / 10, y / 10], toScreen: (x, z) => [x * 10, z * 10], addDraw: () => () => {},
  });
  Object.assign(ctx.input, { enter: (m) => { mode = m; }, leave() { mode = null; }, mode: () => mode?.id ?? null, onMode: () => () => {} });
  const keys = [];
  ctx.input.bindKey = (code, fn) => (keys.push([code, fn]), () => {});
  mountFogTool2d(b.table, { mirror: { mask: () => ({ base: 'open', actions: [] }) }, setDraft() {}, onChange: () => () => {} });
  b.connect(snapshot({ you: { role: 'gm', name: 'Ведущий' } }));
  b.socket.answer('mask:set', () => ({ ok: true, changed: true, actions: 1, points: 3 }));
  keys.find(([code]) => code === 'KeyF')[1]({ code: 'KeyF', repeat: false });
  assert.match(b.app.hints.at(-1), /двойной щелчок или Enter замыкает/);
  const corner = (x, y) => mode.click({ id: 1, x, y, button: 0, buttons: 0, mouse: true });
  const enter = () => mode.key({ code: 'Enter', key: 'Enter', repeat: false });
  corner(0, 0);
  corner(100, 0);
  assert.equal(enter(), false, 'two corners are no shape');
  corner(100, 100);
  assert.equal(enter(), true);
  await settle();
  assert.deepEqual(b.socket.requests('mask:set').map((q) => q.op.action), [{ kind: 'poly', mode: 'close', points: [[0, 0], [10, 0], [10, 10]] }]);
});
