import { dom } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInputCore } from '../../input-core.ts';

const { mountRecallTool } = await import('./recall.ts');

test('the recall tool picks a ground point and sends a single recovery operation with the authored fallback; Escape sends nothing', async () => {
  dom.reset();
  const input = createInputCore();
  const rows = [], sent = [];
  const item = { id: 'core', body: { kind: 'piece' }, name: 'Core', p: [0, 0, 0] };
  const table = {
    ctx: { input, pickGround: (x, y) => ({ x, y: 0, z: y }), ui: { shell: { pop: { close() {} } } } },
    hudButtons: { addTool: (r) => (rows.push(r), () => {}), refresh() {} },
    store: { objectSet: async (op) => (sent.push(op), { ok: true }) }, toast() {},
  };
  const off = mountRecallTool(table, { id: 'core', label: 'Recall Core', item: () => item });
  rows[0].toggle();
  const p = { id: 1, x: 3, y: 4, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0 };
  input.down(p); input.up({ ...p, buttons: 0, t: 10 });
  await Promise.resolve();
  assert.deepEqual(sent, [{ kind: 'recall', id: 'core', at: [3, 0, 4], item }]);
  assert.equal(input.mode(), null);
  rows[0].toggle();
  input.key({ code: 'Escape', key: 'Escape', shift: false, repeat: false });
  assert.equal(sent.length, 1);
  off();
});
