// The picker of a make on a page: «Созидание» lists its catalog with prices in ПЭ, «Реакцией» and
// «Без броска»; an ability whose does is make without pay («Достать из списка») lists the items of its list without any
// price or check and sends make for the pick; an ability that makes nothing goes to the step before it in the slot.

import { dom, click } from '../../../ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

const { attachMade } = await import('./made.ts');

beforeEach(() => dom.reset());

const entry = (id, name, cost, group = 'Снаряжение') => ({ id, group, name, note: '', cost, tier: 'I', dc: null, size: 'маленький', extra: 0, price: cost });

function bench(o = {}) {
  const above = document.createElement('div');
  document.body.appendChild(above);
  const sent = [];
  const toasts = [];
  const rids = [];
  const on = [];
  const renames = [];
  const objects = [];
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
      objects: () => objects,
      on: (topics, fn) => ((topics === 'me' ? renames : on).push(fn), () => {}),
      wire: {
        request: async (event, req) => {
          sent.push([event, Object.fromEntries(Object.entries(req).filter(([k]) => k !== 'rid'))]);
          if (event === 'construct:list') return { ok: true, items: lists[req.list ?? 'construct'] };
          rids.push(req.rid);
          if (o.answer) return o.answer(rids.length);
          return { ok: true, id: 'o1', price: event === 'make' ? 0 : 1 };
        },
      },
    },
  };
  const seen = (...list) => {
    objects.push(...list);
    for (const fn of on) fn();
  };
  /** Another player on the same page. */
  const another = () => renames.forEach((fn) => fn());
  return { table, above, sent, toasts, rids, objects, seen, another };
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

test('the list goes with the player it was opened for, also one still on its way', async () => {
  const b = bench();
  const layer = attachMade(b.table, { select() {} });
  const open = b.table.slots.castPrelude('t-ilya', 'fetch');
  await new Promise((r) => setImmediate(r));
  assert.ok(layer.picking());
  b.another();
  assert.equal(await open, null);
  assert.equal(layer.picking(), null);
  const late = b.table.slots.castPrelude('t-ilya', 'fetch');
  b.another();
  assert.equal(await late, null);
  assert.equal(layer.picking(), null);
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

const SILENT = { ok: false, code: 'timeout' };
const rope = (id, char = 'ilya', name = 'Верёвка') => ({ id, view: 'public', name, traits: { 'jjk.made': { char, cost: 0 } } });
/** One press: the ability, the rope of its list, the place. */
async function press({ table, above }) {
  const pending = table.slots.castPrelude('t-ilya', 'fetch');
  await new Promise((r) => setImmediate(r));
  click(above.querySelector('.made-item'));
  return (await pending)(AIM);
}

test('a make without an answer goes again under the same id until the thing is seen; then the page says so and the next one is another', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const b = bench({ answer: (n) => (n === 1 || n === 3 ? SILENT : { ok: true, id: `o${n}`, price: 0 }) });
  b.objects.push(rope('old'));
  const layer = attachMade(b.table, { select: () => {} });
  assert.equal(await press(b), false);
  b.seen(rope('x', 'kei'), rope('y', 'ilya', 'Нож'));
  assert.equal(b.toasts.length, 1, 'another\'s, another thing, the one of before: not it');
  assert.equal(await press(b), true);
  assert.equal(b.rids[0], b.rids[1]);
  assert.equal(b.toasts.at(-1), 'Предмет «Верёвка» уже появился от прошлого нажатия. Для ещё одного нажмите снова');
  assert.equal(await press(b), false);
  b.seen(rope('o3'));
  assert.equal(b.toasts.at(-1), 'Предмет «Верёвка» появился: прошлое нажатие сработало');
  assert.equal(await press(b), true);
  assert.equal(b.rids.length, 3, 'pressed by the words that just went: nothing is sent');
  assert.equal(await press(b), true);
  assert.notEqual(b.rids[2], b.rids[3], 'wanted much later: a second rope');
  assert.equal(b.toasts.at(-1), 'На столе: «Верёвка»');
  layer.dispose();
});

test('a thing seen before its answer was given up is there: the cast goes on, and a press at once makes no other', async () => {
  const b = bench({ answer: (n) => {
    b.seen(rope(`o${n}`));
    return SILENT;
  } });
  const layer = attachMade(b.table, { select: () => {} });
  assert.equal(await press(b), true);
  assert.equal(await press(b), true);
  assert.equal(b.rids.length, 1);
  assert.deepEqual(b.toasts, ['Предмет «Верёвка» появился: прошлое нажатие сработало', 'Предмет «Верёвка» уже появился от прошлого нажатия. Для ещё одного нажмите снова']);
  layer.dispose();
});
