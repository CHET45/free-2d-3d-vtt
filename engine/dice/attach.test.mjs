import { dom } from '../table/ui/fake-html.mjs';
import { snapshot, tableBench } from '../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

registerHooks({ load(url, context, nextLoad) {
  if (url.endsWith('/engine/dice/view.ts')) return { format: 'module', source: 'export const createDiceView = () => globalThis.__resetDiceView();', shortCircuit: true };
  return nextLoad(url, context);
} });
const { attachDice } = await import('./attach.ts');

test('a real full snapshot clears the active dice renderer without a late landed acknowledgement; new throws still work', () => {
  dom.reset();
  const b = tableBench();
  const frames = new Set();
  b.table.ctx.addFrame = (hook) => (frames.add(hook), () => frames.delete(hook));
  b.table.ctx.device = { weak: false };
  const groups = new Set();
  let next = 0, disposed = 0;
  globalThis.__resetDiceView = () => ({ canvas: document.createElement('canvas'), resize: () => ({ halfX: 15, halfZ: 4 }),
    add() { const n = ++next; groups.add(n); return n; }, pose() {}, settle() {}, remove: (n) => groups.delete(n), render() {}, lost: () => false, dispose: () => disposed++ });
  const layer = attachDice(b.table);
  b.connect(snapshot());
  const now = Date.now();
  const ev = { id: 'before', t0: now, until: now + 4000, by: 'Аня', role: 'player', formula: '1d20', label: 'Attack', vis: 'all', from: null,
    parts: [{ kind: 'dice', sign: 1, sides: 20, faces: [14], kept: [true], keep: null, value: 14 }], total: 14 };
  b.socket.fire('roll:throw', ev);
  assert.equal(layer.throws().length, 1);
  assert.ok(frames.size > 0);
  b.socket.fire('snapshot', { ...snapshot(), casts: [] });
  assert.deepEqual(layer.throws(), []);
  assert.equal(groups.size, 0);
  assert.equal(frames.size, 0);
  assert.equal(disposed, 0, 'the reusable renderer remains alive');
  assert.deepEqual(b.socket.requests('roll:landed'), []);
  b.socket.fire('roll:throw', { ...ev, id: 'after' });
  assert.deepEqual(layer.throws().map((r) => r.id), ['after']);
  layer.dispose();
  delete globalThis.__resetDiceView;
});
