import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultLook } from '../../shared/figure.ts';
import { ownRigs } from './look-rigs.ts';

const SCENE = { puppet: {}, curse: {} };

test('a player picks no rig in the workshop: a rig is the GM\'s to give (shared/permissions.ts rigKept)', () => {
  assert.deepEqual(ownRigs(defaultLook('pc'), SCENE), []);
});

test('a rig the GM gave stays shown as the only one, under its Russian name', () => {
  const look = { ...defaultLook('pc'), kind: 'rig' as const, rig: 'curse' };
  assert.deepEqual(ownRigs(look, SCENE), [{ id: 'curse', label: 'Проклятие' }]);
});

test('a rig the arena does not have is offered nowhere (the page warns about it)', () => {
  const look = { ...defaultLook('pc'), kind: 'rig' as const, rig: 'dragon' };
  assert.deepEqual(ownRigs(look, SCENE), []);
});
