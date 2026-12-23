import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RollEvent } from '../../../shared/protocol.ts';
import { isCriticalHit, rollToast } from './rolls.ts';

const roll = (faces: number[], kept: boolean[], kind = 'attack'): RollEvent => ({
  id: 'r', t0: 0, until: 4000, by: 'Анна', role: 'player', formula: '2d20kh1+5', label: 'Удар', vis: 'gm',
  from: { kind, ref: 'hit' } as RollEvent['from'], char: { id: 'c', name: 'Акира' }, total: 25,
  parts: [{ kind: 'dice', sign: 1, sides: 20, faces, kept, keep: { mode: 'high', n: 1 }, value: 20 }],
});

test('critical hit reads the kept natural d20, not its total or a discarded advantage die', () => {
  assert.equal(isCriticalHit(roll([7, 20], [false, true])), true);
  assert.equal(isCriticalHit(roll([20, 7], [false, true])), false);
  assert.equal(isCriticalHit({ ...roll([15], [true]), total: 20 }), false);
  assert.equal(isCriticalHit(roll([20], [true], 'save')), false);
  assert.equal(isCriticalHit(roll([20], [true], 'damage')), false);
  assert.equal(isCriticalHit(roll([1], [true])), false);
  assert.equal(isCriticalHit(roll([20, 12], [true, true])), false);
  assert.match(rollToast(roll([20], [true])), /Критическое попадание/);
  assert.match(rollToast(roll([20], [true])), /только ведущему/);
});
