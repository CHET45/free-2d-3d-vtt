// The list of a take from a stash on a page: an ability whose does is take opens what the caster's sheet keeps «в
// тайнике техники» before its aim; an item without a model cannot be picked, one already out says so; a pick sends
// stash:take and lets the cast go; «Ничего» cancels; every other ability goes to the step before it in the slot.

import { dom, click } from '../../../ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { attachStash } = await import('./stash.ts');

beforeEach(() => dom.reset());

const item = (id, name, thing, where = 'stash') => ({ id, name, qty: 1, where, worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null, by: '', ...(thing ? { thing } : {}) });

function bench(o = {}) {
  const above = document.createElement('div');
  document.body.appendChild(above);
  const sent = [];
  const toasts = [];
  const renames = [];
  const ti = { id: 'ti', records: { inventory: { vis: {}, items: [item('camera', 'Камера со штативом', 'made-laptop'), item('rug', 'Ковёр'), item('gun', 'Пистолет', 'made-pistol', 'body')] } } };
  const abilities = { 'esoteric-take': { id: 'esoteric-take', name: 'Достать из рисунка', does: { kind: 'take' } }, construct: { id: 'construct', name: 'Созидание', does: null } };
  const table = {
    ctx: { ui: { shell: { hud: { above } } } },
    slots: { castPrelude: o.before },
    toast: (t) => toasts.push(t),
    store: {
      ability: (id) => abilities[id],
      charOf: (token) => (token === 't-ti' ? ti : undefined),
      objects: () => o.objects ?? [],
      on: (topics, fn) => (topics === 'me' && renames.push(fn), () => {}),
      wire: { request: async (event, req) => (sent.push([event, Object.fromEntries(Object.entries(req).filter(([k]) => k !== 'rid'))]), { ok: true, id: 'o1' }) },
    },
  };
  return { table, above, sent, toasts, renames };
}

const buttons = (root) => [...root.querySelectorAll('button')];

test('take: the stored items before the aim; no model cannot be picked; a pick sends stash:take and the cast goes on', async () => {
  const out = { id: 'x', view: 'public', name: 'Камера со штативом', traits: { 'jjk.made': { char: 'ti', cost: 0, item: 'camera' } }, wreck: null, since: 1 };
  const { table, above, sent, toasts } = bench({ objects: [out] });
  const layer = attachStash(table);
  const pending = table.slots.castPrelude('t-ti', 'esoteric-take');
  assert.ok(pending instanceof Promise);
  assert.deepEqual(layer.picking(), { caster: 't-ti', items: 2 });
  const rows = above.querySelectorAll('.made-item');
  assert.equal(rows.length, 2, 'only what is kept in the stash');
  assert.match(rows[0].textContent, /Камера со штативом/);
  assert.match(rows[0].textContent, /уже на столе: 1/);
  assert.equal(rows[1].disabled, true, 'an item with no model cannot come out');
  assert.match(rows[1].textContent, /нет модели/);
  click(rows[0]);
  const step = await pending;
  assert.equal(typeof step, 'function');
  assert.equal(await step({ point: null, token: null, targets: [], dest: null }), true);
  assert.deepEqual(sent, [['stash:take', { caster: 't-ti', ability: 'esoteric-take', item: 'camera' }]]);
  assert.deepEqual(toasts, ['В руке: «Камера со штативом»']);
  assert.equal(layer.picking(), null);
  layer.dispose();
});

test('take: the list goes with the player it was opened for', async () => {
  const { table, renames } = bench();
  const layer = attachStash(table);
  const pending = table.slots.castPrelude('t-ti', 'esoteric-take');
  for (const fn of renames) fn();
  assert.equal(layer.picking(), null);
  assert.equal(await pending, null);
  layer.dispose();
});

test('take: «Ничего» cancels; another ability goes to the step before; dispose gives the slot back', async () => {
  const seen = [];
  const before = (token, ability) => (seen.push(ability), undefined);
  const { table, above } = bench({ before });
  const layer = attachStash(table);
  const pending = table.slots.castPrelude('t-ti', 'esoteric-take');
  click(buttons(above).find((b) => b.textContent.trim() === 'Ничего'));
  assert.equal(await pending, null);
  assert.equal(table.slots.castPrelude('t-ti', 'construct'), undefined);
  assert.deepEqual(seen, ['construct']);
  layer.dispose();
  assert.equal(table.slots.castPrelude, before);
});
