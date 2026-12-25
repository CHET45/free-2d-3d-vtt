import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DICE_SIDES, diceOf, evaluate, formatFormula, parseFormula, rollFormula } from './dice.ts';
import type { Formula } from './dice.ts';
import { LIMITS } from './limits.ts';

function ok(src: string): Formula {
  const r = parseFormula(src);
  if (!r.ok) assert.fail(`${src}: ${r.msg}`);
  return r.formula;
}

function bad(src: string): string {
  const r = parseFormula(src);
  assert.equal(r.ok, false, `${src} was accepted`);
  return r.ok ? '' : r.msg;
}

test('NdM, constants, plus and minus, in canonical form', () => {
  assert.equal(formatFormula(ok('2d6+3')), '2d6+3');
  assert.equal(formatFormula(ok(' d20 ')), '1d20');
  assert.equal(formatFormula(ok('1D8 - 1')), '1d8-1');
  assert.equal(formatFormula(ok('2к6 + 1к4 − 2')), '2d6+1d4-2');
  assert.equal(formatFormula(ok('8Д6+2д4kh1')), '8d6+2d4kh1');
  assert.equal(formatFormula(ok('-1d4+5')), '-1d4+5');
  assert.equal(formatFormula(ok('+1d10')), '1d10');
  assert.equal(formatFormula(ok('d%')), '1d100');
  assert.equal(formatFormula(ok('3 + 1d12')), '3+1d12');
  assert.deepEqual(ok('2d6+3').terms, [
    { kind: 'dice', sign: 1, count: 2, sides: 6, keep: null },
    { kind: 'const', sign: 1, value: 3 },
  ]);
});

test('kh and kl: advantage and disadvantage, with or without a count', () => {
  assert.deepEqual(ok('2d20kh1+5').terms[0], { kind: 'dice', sign: 1, count: 2, sides: 20, keep: { mode: 'high', n: 1 } });
  assert.deepEqual(ok('2d20kl').terms[0], { kind: 'dice', sign: 1, count: 2, sides: 20, keep: { mode: 'low', n: 1 } });
  assert.equal(formatFormula(ok('4d6KH3')), '4d6kh3');
  assert.equal(formatFormula(ok('2d20kl')), '2d20kl1');
  bad('2d20kh0');
  bad('2d20kh3');
  bad('2d20k');
  bad('2d20kx1');
  bad('5kh1');
});

test('every die from d4 to d100, and nothing else', () => {
  assert.deepEqual([...DICE_SIDES], [4, 6, 8, 10, 12, 20, 100]);
  for (const s of DICE_SIDES) assert.equal(formatFormula(ok(`1d${s}`)), `1d${s}`);
  for (const s of [0, 1, 2, 3, 5, 7, 13, 30, 1000]) bad(`1d${s}`);
});

test('limits: dice count, constants, terms, length; a formula has at least one die', () => {
  assert.equal(ok(`${LIMITS.rollDice}d6`).terms.length, 1);
  bad(`${LIMITS.rollDice + 1}d6`);
  bad(`${LIMITS.rollDice}d6+1d4`);
  bad('0d6');
  assert.equal(formatFormula(ok(`1d4+${LIMITS.rollConst}`)), `1d4+${LIMITS.rollConst}`);
  bad(`1d4+${LIMITS.rollConst + 1}`);
  const many = Array(LIMITS.rollTerms).fill('1d4').join('+');
  ok(many);
  bad(`${many}+1`);
  bad(`1d4+${'0'.repeat(LIMITS.rollFormula)}1`);
  assert.match(bad('5'), /кубик/);
  assert.match(bad(''), /\S/);
});

test('syntax that is refused, with a Russian reason', () => {
  for (const src of ['2d', 'd', '2d6+', '+', '2d6++1', '2d6 3', '2x6', '2d6*2', '1d6.5', '(1d6)', '2d6+-1', 'кубик', '1d20 kh1']) {
    assert.match(bad(src), /[а-яё]/i, src);
  }
});

test('the dice to throw, in order', () => {
  assert.deepEqual(diceOf(ok('2d20kh1+1d4-1d6+3')), [20, 20, 4, 6]);
  assert.deepEqual(diceOf(ok('d%')), [100]);
});

test('evaluation from a given sequence of faces', () => {
  const r = evaluate(ok('2d6+3'), [4, 5]);
  assert.equal(r.total, 12);
  assert.deepEqual(r.parts, [
    { kind: 'dice', sign: 1, sides: 6, faces: [4, 5], kept: [true, true], keep: null, value: 9 },
    { kind: 'const', sign: 1, value: 3 },
  ]);
  assert.equal(evaluate(ok('1d8-1d4-2'), [3, 4]).total, -3);
  assert.equal(evaluate(ok('-1d4+5'), [4]).total, 1);
});

test('advantage keeps the highest, disadvantage the lowest; a tie keeps the first', () => {
  const adv = evaluate(ok('2d20kh1+5'), [7, 15]);
  assert.equal(adv.total, 20);
  assert.deepEqual(adv.parts[0], { kind: 'dice', sign: 1, sides: 20, faces: [7, 15], kept: [false, true], keep: { mode: 'high', n: 1 }, value: 15 });
  assert.equal(evaluate(ok('2d20kl1'), [7, 15]).total, 7);
  assert.deepEqual((evaluate(ok('2d20kh1'), [9, 9]).parts[0] as { kept: boolean[] }).kept, [true, false]);
  assert.deepEqual((evaluate(ok('2d20kl1'), [9, 9]).parts[0] as { kept: boolean[] }).kept, [true, false]);
  const stats = evaluate(ok('4d6kh3'), [1, 6, 3, 1]);
  assert.equal(stats.total, 10);
  assert.deepEqual((stats.parts[0] as { kept: boolean[] }).kept, [true, true, true, false]);
});

test('a sequence that does not fit the formula is an error', () => {
  const f = ok('2d6+1d20');
  assert.throws(() => evaluate(f, [1, 2]), RangeError);
  assert.throws(() => evaluate(f, [1, 2, 3, 4]), RangeError);
  assert.throws(() => evaluate(f, [7, 2, 3]), RangeError);
  assert.throws(() => evaluate(f, [0, 2, 3]), RangeError);
  assert.throws(() => evaluate(f, [1.5, 2, 3]), RangeError);
  assert.doesNotThrow(() => evaluate(f, [6, 6, 20]));
});

test('rollFormula draws each die from its own sides', () => {
  const asked: number[] = [];
  const r = rollFormula(ok('2d20kh1+1d4+2'), (sides) => {
    asked.push(sides);
    return sides;
  });
  assert.deepEqual(asked, [20, 20, 4]);
  assert.equal(r.total, 26);
});
