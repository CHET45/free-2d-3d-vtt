import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compactConditionSteps, CONDITIONS, conditionId, conditionLabel, conditionName, reviveConditions, tickConditions, withCondition } from './conditions.ts';
import { LIMITS } from './limits.ts';
import type { Condition } from './model.ts';

const cond = (id: string, n: number | null = null, rounds: number | null = null): Condition => ({
  id, n, rounds: rounds === null ? null : { left: rounds, of: rounds },
});

test('the catalog holds the fifteen conditions of D&D 5e, each with a Russian name; only exhaustion counts', () => {
  assert.equal(CONDITIONS.length, 15);
  assert.equal(new Set(CONDITIONS.map((c) => c.id)).size, 15);
  assert.equal(conditionName('poisoned'), 'Отравлен');
  assert.deepEqual(CONDITIONS.filter((c) => c.counted).map((c) => c.id), ['exhaustion']);
  // a name typed by hand is its own name
  assert.equal(conditionName('Горит'), 'Горит');
});

test('a typed name finds the catalog by id or by name in any case; anything else stays as typed, trimmed', () => {
  assert.equal(conditionId('Отравлен'), 'poisoned');
  assert.equal(conditionId('  отравлен '), 'poisoned');
  assert.equal(conditionId('PRONE'), 'prone');
  assert.equal(conditionId('  Горит  '), 'Горит');
  assert.equal(conditionId('   '), null);
  assert.equal(conditionId('x'.repeat(LIMITS.label + 1)), null);
});

test('a label: the name, the count, and the rounds left in words; never «1/2», which read as a half', () => {
  assert.equal(conditionLabel({ id: 'frightened', n: null, rounds: { left: 2, of: 2 } }), 'Испуган · ещё 2 р.');
  assert.equal(conditionLabel({ id: 'exhaustion', n: 2, rounds: { left: 3, of: 3 } }), 'Истощение 2 · ещё 3 р.');
  assert.equal(conditionLabel(cond('poisoned')), 'Отравлен');
  assert.equal(conditionLabel(cond('exhaustion', 2)), 'Истощение 2');
  assert.equal(conditionLabel({ id: 'stunned', n: null, rounds: { left: 1, of: 2 } }), 'Ошеломлён · последний раунд');
});

test('withCondition adds, changes and removes one condition; the others keep their places', () => {
  const list = [cond('poisoned'), cond('prone')];
  const r1 = withCondition(list, 'stunned', { rounds: 2 });
  assert.ok(r1.ok);
  assert.deepEqual(r1.list, [cond('poisoned'), cond('prone'), cond('stunned', null, 2)]);
  const r2 = withCondition(r1.list, 'prone', { n: 3 });
  assert.ok(r2.ok);
  assert.deepEqual(r2.list[1], cond('prone', 3));
  // a change of the count keeps the rounds
  const ticked = { ...r2.list[2], rounds: { left: 1, of: 2 } };
  const kept = withCondition([r2.list[0], r2.list[1], ticked], 'stunned', { n: 2 });
  assert.ok(kept.ok);
  assert.deepEqual(kept.list[2].rounds, { left: 1, of: 2 });
  // a new number of rounds starts over; null takes the duration away
  const r3 = withCondition(r2.list, 'stunned', { rounds: null });
  assert.ok(r3.ok);
  assert.deepEqual(r3.list[2], cond('stunned'));
  const r4 = withCondition(r3.list, 'poisoned', null);
  assert.ok(r4.ok);
  assert.deepEqual(r4.list.map((c) => c.id), ['prone', 'stunned']);
  // removing what is not there changes nothing
  const r5 = withCondition(r4.list, 'blinded', null);
  assert.ok(r5.ok);
  assert.equal(r5.list, r4.list);
  assert.equal(list.length, 2, 'the given list is never written to');
});

test('withCondition refuses a seventeenth condition', () => {
  const full = Array.from({ length: LIMITS.conditions }, (_, i) => cond(`c${i}`));
  const r = withCondition(full, 'poisoned', {});
  assert.equal(r.ok, false);
  assert.ok(withCondition(full, 'c3', { n: 2 }).ok, 'a change of one that is there still goes');
});

test('a tick takes the rounds passed off the conditions with a duration; those that run out go; going back gives them back up to their total', () => {
  const list = [cond('poisoned'), cond('stunned', null, 2), cond('prone', null, 1)];
  const one = tickConditions(list, () => 1);
  assert.deepEqual(one.list, [cond('poisoned'), { id: 'stunned', n: null, rounds: { left: 1, of: 2 } }]);
  assert.deepEqual(one.out, ['prone']);
  const two = tickConditions(one.list, () => 1);
  assert.deepEqual(two.list, [cond('poisoned')]);
  assert.deepEqual(two.out, ['stunned']);
  const back = tickConditions(one.list, () => -5);
  assert.deepEqual(back.list[1], cond('stunned', null, 2));
  // nothing to tick: the same list
  assert.equal(tickConditions(list, () => 0).list, list);
  assert.equal(tickConditions([cond('poisoned')], () => 3).list.length, 1);
});

test('a condition that runs out is handed back with what is left of it, and the table going back past that round revives it', () => {
  const one = tickConditions([cond('stunned', null, 1), cond('prone', null, 2)], () => 1);
  assert.deepEqual(one.gone, [{ id: 'stunned', n: null, rounds: { left: 0, of: 1 } }]);
  // another round later it is further gone; going back one round is not enough, two are
  const later = reviveConditions(one.list, one.gone, () => 1);
  assert.deepEqual(later.list, one.list);
  assert.deepEqual(later.gone[0].rounds, { left: -1, of: 1 });
  const half = reviveConditions(later.list, later.gone, () => -1);
  assert.deepEqual(half.gone[0].rounds, { left: 0, of: 1 });
  const back = reviveConditions(half.list, half.gone, () => -1);
  assert.deepEqual(back.list.map((c) => c.id), ['prone', 'stunned']);
  assert.deepEqual(back.list[1], cond('stunned', null, 1));
  assert.deepEqual(back.gone, []);
  // one put on again by hand meanwhile is not doubled: the lapsed copy is forgotten
  const again = reviveConditions([cond('stunned', null, 3)], one.gone, () => -1);
  assert.deepEqual(again, { list: [cond('stunned', null, 3)], gone: [] });
  // nothing gone: the same list
  const same = [cond('prone')];
  assert.equal(reviveConditions(same, [], () => -1).list, same);
});

test('condition steps waiting to be sent fold by id: the last change of each, a removal kept before a new one; never more than the reader takes', () => {
  const steps = [
    { id: 'prone', set: {} }, { id: 'prone', set: { n: 2 } }, { id: 'stunned', set: { rounds: 2 } }, { id: 'stunned', set: null },
    { id: 'poisoned', set: null }, { id: 'poisoned', set: { rounds: 1 } }, { id: 'prone', set: { rounds: 3 } },
  ];
  assert.deepEqual(compactConditionSteps(steps), [
    { id: 'stunned', set: null },
    { id: 'poisoned', set: null }, { id: 'poisoned', set: { rounds: 1 } },
    { id: 'prone', set: { n: 2, rounds: 3 } },
  ]);
  const many = Array.from({ length: 100 }, (_, i) => ({ id: `c${i % 40}`, set: i % 2 === 0 ? {} : null }));
  assert.ok(compactConditionSteps(many).length <= LIMITS.conditionSteps);
  assert.equal(LIMITS.conditionSteps, 32);
});
