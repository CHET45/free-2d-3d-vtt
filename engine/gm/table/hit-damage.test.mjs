// The damage of an attack on the stand-in document: its label waits before the GM for the figurine chosen on the scene and
// one press takes the hit points; the same row stands at the line of the roll in the journal.

import { byText, click, dom, press, text, type } from '../../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench, token } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { mountHitDamage } = await import('./hit-damage.ts');

beforeEach(() => dom.reset());

const own = (hp, hpTemp = 0) => ({ hp, hpMax: 20, hpTemp, counters: [] });
const damage = (id, total, extra = {}) => ({
  id, t0: 1, until: 2, by: '', role: 'gm', formula: '1d6', label: 'Лук, урон', vis: 'all', from: { kind: 'damage', ref: 'a1' }, said: { kind: 'damage', of: 'Лук' },
  char: { id: 'goblin', name: 'Гоблин' }, figure: { token: 'g1', name: 'Гоблин 1' }, parts: [], total, ...extra,
});

function bench({ role = 'gm', mounted = role === 'gm' } = {}) {
  const b = tableBench(role === 'gm' ? { role, name: '' } : {});
  if (mounted) mountHitDamage(b.table);
  b.connect(snapshot({
    you: { role, name: role === 'gm' ? '' : 'Аня' },
    chars: [gm('goblin', 'Гоблин'), gm('rin', 'Рин', { kind: 'pc', unique: true, owner: 'Аня' })],
    tokens: [token('g1', 'goblin', { vitals: own(7), label: 'Гоблин 1' }), token('g2', 'goblin', { vitals: own(7), label: 'Гоблин 2' }), token('t-rin', 'rin', { vitals: own(12, 3) })],
  }));
  const labels = () => b.hud.querySelectorAll('.roll-toast');
  const say = () => labels().map(text);
  const deal = (i = 0) => labels()[i]?.querySelector('.hit-deal') ?? null;
  const choose = (id) => { b.table.store.select(id); dom.flush(); };
  const roll = (...a) => { b.socket.fire('roll', damage(...a)); dom.flush(); };
  const sent = async () => {
    // the edits of a moment wait to go out together
    await new Promise((done) => setTimeout(done, 200));
    dom.flush();
    return b.socket.requests('token:patch').map((r) => [r.id, r.vitals]);
  };
  return { b, labels, say, deal, choose, roll, sent };
}
const later = () => new Promise((done) => setTimeout(done, 500));

test('the label waits for the target, the figurine chosen on the scene; one press takes the hit points and the label goes', async () => {
  const o = bench();
  o.choose('g1');
  o.roll('d1', 5);
  assert.deepEqual(o.say(), ['Гоблин 1: Лук, урон 5Выберите, кому×'], 'the one that struck is no target');
  assert.equal(o.deal() === null, true);
  o.choose('t-rin');
  assert.equal(text(o.deal()), 'Нанести урон: Рин');
  assert.deepEqual(await o.sent(), [], 'nothing is dealt before the press');
  click(o.deal());
  dom.flush();
  assert.equal(o.labels().length, 0);
  assert.deepEqual(await o.sent(), [['t-rin', { hp: 10, hpTemp: 0, was: { hp: 12, hpTemp: 3 } }]], 'the temporary ones first');
  assert.equal(o.b.socket.requests('token:patch')[0].step.split('@')[1], 'r-d1', 'the step names the line, and the server marks it');
});

test('the number may be changed; an empty or a zero one deals nothing', async () => {
  const o = bench();
  o.choose('t-rin');
  o.roll('d1', 5);
  const field = o.labels()[0].querySelector('input');
  assert.equal(field.value, '5');
  type(field, '');
  dom.flush();
  assert.equal(o.deal().disabled, true);
  type(field, '2');
  dom.flush();
  click(o.deal());
  assert.deepEqual(await o.sent(), [['t-rin', { hp: 12, hpTemp: 1, was: { hp: 12, hpTemp: 3 } }]]);
});

test('Escape in the label leaves the number or the button, and the target stays chosen', () => {
  const o = bench();
  o.choose('t-rin');
  o.roll('d1', 5);
  for (const el of [o.labels()[0].querySelector('input'), o.deal()]) {
    el.focus();
    press(el, 'Escape');
    dom.flush();
    assert.equal(document.activeElement === el, false);
    assert.equal(o.b.table.store.selection(), 't-rin');
    assert.equal(o.labels().length, 1);
  }
});

test('two attacks wait side by side, each for the figurine chosen at its press; a double click never deals the other', async () => {
  const o = bench();
  o.roll('d1', 5);
  o.roll('d2', 7, { by: 'Аня', role: 'player', char: { id: 'rin', name: 'Рин' }, figure: undefined, said: { kind: 'damage', of: 'Меч' } });
  o.choose('t-rin');
  assert.deepEqual([text(o.deal(0)), o.deal(1) === null], ['Нанести урон: Рин', true]);
  o.choose('g2');
  assert.deepEqual([text(o.deal(0)), text(o.deal(1))], ['Нанести урон: Гоблин 2', 'Нанести урон: Гоблин 2']);
  click(o.deal(1));
  dom.flush();
  assert.equal(o.labels().length, 1);
  click(o.deal(0));
  assert.deepEqual(await o.sent(), [['g2', { hp: 0, hpTemp: 0, was: { hp: 7, hpTemp: 0 } }]], 'the second click fell on the label that took its place');
  await later();
  o.choose('t-rin');
  click(o.deal(0));
  assert.deepEqual((await o.sent()).length, 2);
});

test('the label goes with «×», with the one that struck, with a new snapshot, and when another page of the GM dealt it', () => {
  const o = bench();
  const gone = (how) => {
    assert.equal(o.labels().length, 0, how);
  };
  o.roll('d1', 5);
  click(byText(o.labels()[0], 'button', '×'));
  gone('closed');
  o.roll('d2', 5);
  o.b.socket.fire('journal:line', { id: 'r-d2', at: 1, kind: 'roll', roll: damage('d2', 5), dealt: 1 });
  gone('dealt elsewhere');
  o.roll('d3', 5);
  o.b.socket.fire('delta', { gone: { tokens: ['g1'] } });
  dom.flush();
  gone('the figurine is off the scene');
  o.roll('d4', 5, { figure: { token: 'g2', name: 'Гоблин 2' } });
  assert.equal(o.labels().length, 1);
  o.b.socket.fire('snapshot', snapshot({ you: { role: 'gm', name: '' }, casts: [] }));
  gone('another scene');
});

test('at most two wait and a passing label never pushes them out; the damage of an ability and a heal do not wait', () => {
  const o = bench();
  for (const i of [1, 2, 3]) o.roll(`d${i}`, i, { figure: { token: 'g2', name: 'Гоблин 2' } });
  assert.deepEqual(o.labels().map((x) => x.dataset.roll), ['d2', 'd3']);
  for (const i of [4, 5]) o.roll(`d${i}`, i, { said: { kind: 'cast', of: 'Огненный шар', part: 'damage' } });
  assert.deepEqual(o.labels().map((x) => x.dataset.roll), ['d2', 'd3', 'd5']);
  assert.equal(o.labels()[2].querySelectorAll('button').length, 0);
});

test('the line in the journal deals it too, and wears the mark of the server; a player has neither', async () => {
  const o = bench();
  o.choose('t-rin');
  o.roll('d1', 5);
  click(byText(o.labels()[0], 'button', '×'));
  o.b.app.ctx.ui.shell.dock.show('journal');
  dom.flush();
  await settle();
  const button = () => o.b.hud.querySelector('.msgs .jr-reply');
  assert.equal(text(button()), 'Нанести урон');
  click(button());
  dom.flush();
  const pop = o.b.hud.querySelector('.sh-pop');
  click(pop.querySelector('.hit-deal'));
  dom.flush();
  assert.equal(pop.hidden, true);
  assert.equal((await o.sent()).length, 1);
  o.b.socket.fire('journal:line', { id: 'r-d1', at: 1, kind: 'roll', roll: damage('d1', 5), dealt: 1 });
  dom.flush();
  assert.equal(text(button()), 'Нанести урон ✓');

  dom.reset();
  const p = bench({ role: 'player' });
  p.choose('g1');
  p.roll('d1', 5);
  assert.deepEqual(p.say(), ['Гоблин 1: Лук, урон 5']);
});
