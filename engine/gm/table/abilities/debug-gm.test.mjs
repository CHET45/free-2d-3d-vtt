// What the GM page hands window.__fx: its abilities by id, with revision, problems and status.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ability, fakeStore, problem } from './fixtures.mjs';

const { gmDebugAbilities } = await import('./debug-gm.ts');
const { createEntryStore } = await import('./store.ts');

test('ids, versions, problems and status come from the entries', () => {
  const store = fakeStore({
    abilities: [ability('bolt', { rev: 3, effective: 'changed', status: 'approved' })],
    problems: [problem('bolt'), problem('gone', { serving: 'nothing' })],
  });
  const d = gmDebugAbilities(createEntryStore(store));
  assert.deepEqual(d.list().sort(), ['bolt', 'gone']);
  const bolt = d.get('bolt');
  assert.equal(bolt.ability.id, 'bolt');
  assert.equal(bolt.rev, 3);
  assert.equal(bolt.status, 'changed');
  assert.equal(bolt.problems[0].code, 'range');
  const gone = d.get('gone');
  assert.equal(gone.ability, null);
  assert.equal(gone.rev, 0);
  assert.equal(gone.status, 'draft');
  assert.equal(d.get('nope'), null);
});

test('a change names the ids it touched, or every id when the whole list may have changed', () => {
  const store = fakeStore({ abilities: [ability('a'), ability('b')] });
  const d = gmDebugAbilities(createEntryStore(store));
  const heard = [];
  const off = d.onChange((id) => heard.push(id));
  store.emit('abilities', ['b']);
  store.emit('problems');
  assert.deepEqual(heard, ['b', 'a', 'b']);
  off();
  store.emit('abilities', ['a']);
  assert.equal(heard.length, 3);
});
