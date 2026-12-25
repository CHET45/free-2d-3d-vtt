// «Аура…» of the menu: the window sends what is set in one step, to all the chosen; a wrong radius stays in the window.

import { dom, byText, click, FakeEvent, type } from '../../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench, token } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { render } = await import('lit-html');
const { gmFigurineRows } = await import('./card-gm.ts');
const { createFigureGroup } = await import('./figure-group.ts');
const { readFeet } = await import('./aura.ts');
const { auraRings } = await import('../../table/auras.ts');

beforeEach(() => dom.reset());

test('a radius as typed', () => {
  assert.deepEqual(['10', ' 7,5 ', '2.25', '', '0', '501', 'abc'].map(readFeet), [10, 7.5, 2.3, undefined, undefined, undefined, undefined]);
});

test('the rings of the table: metres, the larger first, those of the GM and of the hidden marked', () => {
  const aura = (r, gmOnly) => ({ r, color: '#ff8800', ...(gmOnly ? { gm: true } : {}) });
  const rings = auraRings([token('a', 'wolf'), token('b', 'wolf', { aura: aura(5) }), token('c', 'wolf', { aura: aura(10, true) }), token('d', 'wolf', { aura: aura(20), hidden: true })]);
  assert.deepEqual(rings.map((x) => [x.id, Math.round(x.r / 0.3048), x.secret]), [['d', 20, true], ['c', 10, true], ['b', 5, false]]);
});

test('the window: one step for all the chosen, what is set opens as it is, a wrong radius sends nothing', async () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.table.slots.figurineRows = gmFigurineRows(b.table);
  const group = createFigureGroup(b.table, () => {});
  b.connect(snapshot({
    you: { role: 'gm', name: '' }, chars: [gm('wolf', 'Волк', { unique: false })],
    tokens: [token('w1', 'wolf', { aura: { r: 7.5, color: '#ff8800', gm: true } }), token('w2', 'wolf'), token('w3', 'wolf', { aura: { r: 5, color: '#ff8800' } })],
  }));
  b.socket.answer('token:patch', () => ({ ok: true, rev: 2 }));
  const host = document.createElement('div');
  document.body.append(host);
  const open = (id) => {
    render(b.table.slots.figurineRows(id, { at: host, close() {}, redraw() {} }), host);
    click(byText(host, 'button', 'Аура'));
    return document.body.querySelector('.gm-aura');
  };
  /** What went out since the last look; an edit waits a moment for others. */
  let seen = 0;
  const sent = async (act) => {
    act();
    await new Promise((done) => setTimeout(done, 200));
    await settle();
    const all = b.socket.requests('token:patch');
    return all.slice(seen, (seen = all.length));
  };
  const submit = (form) => sent(() => form.dispatchEvent(new FakeEvent('submit', { bubbles: true, cancelable: true })));

  let form = open('w2');
  assert.equal(byText(form, 'button', 'Убрать ауру'), null, 'there is none');
  type(form.querySelector('.inp'), '0');
  assert.deepEqual(await submit(form), []);
  type(form.querySelector('.inp'), '15');
  const [one] = await submit(form);
  assert.deepEqual([one.id, one.aura.r, 'gm' in one.aura], ['w2', 15, false]);
  assert.equal(document.body.querySelector('.gm-aura'), null, 'closed');

  form = open('w1');
  assert.equal(form.querySelector('.inp').value, '7.5');
  click(byText(form, 'button', '30'));
  assert.deepEqual((await submit(form)).map((q) => q.aura), [{ r: 30, color: '#ff8800', gm: true }]);

  group.add(['w1', 'w2', 'w3']);
  form = open('w1');
  const pair = await sent(() => click(byText(form, 'button', 'Убрать ауру')));
  assert.deepEqual(pair.map((q) => [q.id, q.aura]), [['w1', null], ['w3', null]], 'who has none is not asked for');
  assert.ok(pair[0].step && pair[0].step === pair[1].step, 'one press of Ctrl+Z');
});
