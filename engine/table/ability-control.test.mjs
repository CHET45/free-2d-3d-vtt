// No casting from a phone: the control starts no aim there, whatever asks it to, and drops one when the page becomes a
// phone. The rest of the control is tested with the page's abilities (abilities.test.mjs, engine2d).

import { dom } from './ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { mountAbilityControl } = await import('./ability-control.ts');
const { PHONE } = await import('../shell/phone.ts');

beforeEach(() => dom.reset());

function bench(o = {}) {
  const log = [];
  const toasts = [];
  let active = null;
  const aiming = {
    begin: (card, caster) => {
      active = { ability: card.id, caster, ready: true, hint: '', touch: true };
      log.push('begin');
    },
    cancel: () => {
      if (active) log.push('cancel');
      active = null;
    },
    confirm: () => log.push('confirm'),
    active: () => active,
    onChange: () => () => {},
  };
  const table = {
    ctx: { state: {}, onToggle: () => () => {} },
    store: { canAct: () => true, phase: () => 'ready', ability: (id) => ({ id, target: { kind: 'token' }, range: 30, ...o.card }), charOf: () => o.char, countersOf: () => o.counters ?? [], token: () => undefined, on: () => () => {}, wire: { on() {} } },
    slots: o.slots ?? {},
    clock: { now: () => 0 },
    toast: (x) => toasts.push(x),
    refresh() {},
    phoneCasts: o.phoneCasts,
  };
  const control = mountAbilityControl(table, { aiming, casting: { request: () => new Promise(() => {}), snapshot() {} } });
  return { ...control, log, toasts };
}

test('on a phone no aim begins and the page says where abilities are cast', () => {
  dom.setMedia(PHONE, true);
  const b = bench();
  b.controller.start('t1', 'zap');
  assert.deepEqual(b.log, []);
  assert.equal(b.controller.state(), null);
  assert.deepEqual(b.toasts, ['Способности применяют с компьютера или планшета']);
  dom.setMedia(PHONE, false);
  b.controller.start('t1', 'zap');
  assert.deepEqual(b.log, ['begin'], 'and it follows the change');
});

test('an aim in the hand goes when the page becomes a phone', () => {
  const b = bench();
  b.controller.start('t1', 'zap');
  dom.setMedia(PHONE, true);
  assert.deepEqual(b.log, ['begin', 'cancel']);
  assert.equal(b.controller.state(), null);
});

test('the question how much to spend goes too, and its answer starts nothing', () => {
  const b = bench({ card: { choice: { counter: 'ce', min: 1, max: 3 } } });
  b.controller.start('t1', 'zap');
  const { choose } = b.controller.state();
  dom.setMedia(PHONE, true);
  assert.equal(b.controller.state(), null);
  choose.pick(2);
  assert.deepEqual(b.log, []);
});

test('a figure whose counters this page does not see: the question names the counter of the ability, not cursed energy', () => {
  const hint = (counter) => {
    const b = bench({ card: { choice: { counter, min: 1, max: 3 } } });
    b.controller.start('t1', 'zap');
    return b.controller.state().hint;
  };
  assert.equal(hint('fokus'), 'Сколько потратить: fokus');
  assert.equal(hint('ce'), 'Сколько потратить: Проклятая энергия');
});

test('an ability that asks something first does not aim on a page that became a phone meanwhile', async () => {
  let answer;
  const b = bench({ slots: { castPrelude: () => new Promise((r) => (answer = r)) } });
  b.controller.start('t1', 'zap');
  dom.setMedia(PHONE, true);
  answer(async () => true);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(b.log, []);
});

test('the workshop tries abilities on a phone too, and a control taken away follows nothing', () => {
  dom.setMedia(PHONE, true);
  const b = bench({ phoneCasts: true });
  b.controller.start('t1', 'zap');
  assert.deepEqual(b.log, ['begin']);
  b.dispose();
  dom.setMedia(PHONE, false);
  assert.deepEqual(b.log, ['begin']);
});

test('what the sheet cannot pay for is said before the aim, and no more is offered than there is', () => {
  const card = { choice: { counter: 'fokus', min: 1, max: 3 } };
  const char = { id: 'rin', stats: [10, 10, 10, 10, 10, 10], ceAbility: null, vitals: { counters: [] } };
  const start = (o) => {
    const b = bench({ char, ...o });
    b.controller.start('t1', 'dome');
    return b;
  };
  const fokus = (cur) => [{ id: 'fokus', name: 'Фокус', cur, max: 3 }];
  const poor = start({ card, counters: fokus(0) });
  assert.deepEqual([poor.log, poor.controller.state()], [[], null]);
  assert.match(poor.toasts[0], /Не хватает: «Фокус» 0, нужно 1/);
  const none = start({ card: { choice: { counter: 'proklyataya-energiya', min: 1, max: 1 } } });
  assert.deepEqual(none.log, []);
  assert.match(none.toasts[0], /На листе нет счётчика «Проклятая энергия»/);
  assert.match(start({ card }).toasts[0], /нет счётчика «fokus»/, 'the id will do as a name');
  assert.deepEqual(start({ card, counters: fokus(2) }).controller.state().choose.options, [1, 2]);
  assert.deepEqual(start({ card, counters: fokus(1) }).log, ['begin'], 'one point left: nothing to ask');
});
