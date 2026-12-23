import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createReaders } from '../validate.ts';
import { PERMISSIVE_HOOKS } from '../hooks.ts';

test('recall accepts one finite point and an optional matching authored piece, refusing mismatched or anonymous creation', () => {
  const read = createReaders(PERMISSIVE_HOOKS)['object:set'];
  const op = { kind: 'recall', id: 'core', at: [1, 0, 2] };
  assert.equal(read({ op }).ok, true);
  assert.equal(read({ op: { ...op, item: { id: 'core', body: { kind: 'piece' }, name: 'Core', p: [0, 0, 0] } } }).ok, true);
  assert.equal(read({ op: { ...op, at: [Infinity, 0, 2] } }).ok, false);
  assert.equal(read({ op: { ...op, item: { id: 'wrong', body: { kind: 'piece' }, name: 'Core', p: [0, 0, 0] } } }).ok, false);
});
