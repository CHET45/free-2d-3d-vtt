// The picker of a make on a page: «Созидание» lists its catalog with prices in ПЭ, «Реакцией» and
// «Без броска»; an ability whose does is make without pay («Достать из списка») lists the items of its list without any
// price or check and sends make for the pick; an ability that makes nothing goes to the step before it in the slot.

import { dom, click } from '../../../ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { attachMade } = await import('./made.ts');

beforeEach(() => dom.reset());

const entry = (id, name, cost, group = 'Снаряжение') => ({ id, group, name, note: '', cost, tier: 'I', dc: null, size: 'маленький', extra: 0, price: cost });

function bench(o = {}) {
  const above = document.createElement('div');
  document.body.appendChild(above);
  const sent = [];
  const toasts = [];
  const abilities = {
    construct: { id: 'construct', name: 'Созидание', does: null },
    fetch: { id: 'fetch', name: 'Достать', does: { kind: 'make', from: { list: 'gear' } } },
    swap: { id: 'swap', name: 'Обмен', does: { kind: 'swap' } },
  };
  const lists = { gear: [entry('rope', 'Верёвка', 0)], construct: [entry('made-knife', 'Нож', 1, 'Оружие')] };
  const table = {
    ctx: { ui: { shell: { hud: { above } } }, input: { leave: () => {} } },
    slots: { castPrelude: o.before },
    toast: (t) => toasts.push(t),
    rolls: { vis: () => 'all' },
    store: {
      ability: (id) => abilities[id],
      charOf: (token) => (token === 't-ilya' ? { id: 'ilya' } : undefined),
      countersOf: () => [{ id: 'proklyataya-energiya', name: 'Проклятая энергия', cur: 7, max: 7, reset: 'long', pinned: true }],
      object: () => undefined,
      on: () => () => {},
      wire: {
        request: async (event, req) => {
          sent.push([event, req]);
          if (event === 'construct:list') return { ok: true, items: lists[req.list ?? 'construct'] };
          return { ok: true, id: 'o1', price: event === 'make' ? 0 : 1 };
        },
      },
    },
  };
  return { table, above, sent, toasts };
}

const AIM = { point: [1, 0, 1], token: null, targets: [], dest: null };

test('«Достать из списка»: the items of the list without a price or a check; the pick sends make with the point', async () => {
  const { table, above, sent, toasts } = bench();
  const layer = attachMade(table, { select: () => {} });
  const pending = table.slots.castPrelude('t-ilya', 'fetch');
  assert.ok(pending instanceof Promise);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(sent, [['construct:list', { list: 'gear' }]]);
  assert.match(above.textContent, /Достать/);
  assert.doesNotMatch(above.textContent, /ПЭ/);
  assert.doesNotMatch(above.textContent, /Реакцией|Без броска/);
  const rows = above.querySelectorAll('.made-item');
  assert.equal(rows.length, 1);
  click(rows[0]);
  const step = await pending;
  assert.equal(await step(AIM), true);
  assert.deepEqual(sent[1], ['make', { caster: 't-ilya', ability: 'fetch', item: 'rope', at: [1, 0, 1] }]);
  assert.deepEqual(toasts, ['На столе: «Верёвка»']);
  layer.dispose();
});

test('«Созидание» keeps its catalog with prices in ПЭ, «Реакцией» and «Без броска», and its own request', async () => {
  const { table, above, sent } = bench();
  const layer = attachMade(table, { select: () => {} });
  const pending = table.slots.castPrelude('t-ilya', 'construct');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(sent, [['construct:list', {}]]);
  assert.match(above.textContent, /1 ПЭ/);
  assert.match(above.textContent, /Реакцией/);
  click(above.querySelectorAll('.made-item')[0]);
  const step = await pending;
  assert.equal(await step(AIM), true);
  assert.equal(sent[1][0], 'construct');
  assert.equal(sent[1][1].item, 'made-knife');
  layer.dispose();
});

test('an ability that makes nothing goes to the step before', () => {
  const seen = [];
  const { table } = bench({ before: (token, ability) => (seen.push(ability), undefined) });
  const layer = attachMade(table, { select: () => {} });
  assert.equal(table.slots.castPrelude('t-ilya', 'swap'), undefined);
  assert.deepEqual(seen, ['swap']);
  layer.dispose();
});
