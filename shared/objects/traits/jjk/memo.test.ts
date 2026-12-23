import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Carrier, ObjectsFile, SceneObject } from '../../../model.ts';
import { holderOf, MEMO, rememberHolders, remembered, remembers } from './memo.ts';

const hand = (id: string): Carrier => ({ kind: 'token', id, offset: [0, 0, 0], ry: 0 });
const core = (carrier: Carrier | undefined, memo = { marks: 2, past: ['a'] }): SceneObject => ({ id: 'core', carrier, traits: { 'jjk.memo': memo } } as unknown as SceneObject);
const file = (o: SceneObject): ObjectsFile => ({ scene: 'x', block: true, seq: 0, objects: [o], undo: [], redo: [] });

test('memo: a figurine that lets it go is remembered first, at most two; a new holder starts at 0 marks; the ground keeps the marks', () => {
  assert.deepEqual(rememberHolders({ marks: 2, past: ['a'] }, 'b', 'c'), { marks: 0, past: ['b', 'a'] });
  assert.deepEqual(rememberHolders({ marks: 2, past: ['b', 'a'] }, 'c', 'd'), { marks: 0, past: ['c', 'b'] });
  assert.deepEqual(rememberHolders({ marks: 1, past: ['a'] }, 'b', null), { marks: 1, past: ['b', 'a'] });
  assert.deepEqual(rememberHolders({ marks: 1, past: ['b', 'a'] }, 'a', null), { marks: 1, past: ['a', 'b'] }, 'once, newest first');
  const same = { marks: 1, past: [] };
  assert.equal(rememberHolders(same, 'a', 'a'), same);
  assert.equal(MEMO.PAST, 2);
});

test('memo: remembered follows the change of carrier in the file; a correction by hand in the same change wins; remembers tells a past holder', () => {
  const was = file(core(hand('b')));
  const next = remembered(was, file(core(hand('c'))));
  assert.deepEqual(next.objects[0].traits['jjk.memo'], { marks: 0, past: ['b', 'a'] });
  assert.equal(holderOf(next.objects[0]), 'c');
  const corrected = remembered(was, file(core(hand('c'), { marks: 3, past: [] })));
  assert.deepEqual(corrected.objects[0].traits['jjk.memo'], { marks: 3, past: [] });
  assert.ok(remembers(next.objects[0], 'b'));
  assert.ok(!remembers(next.objects[0], 'c'));
  const unchanged = file(core(hand('b')));
  assert.equal(remembered(was, unchanged), unchanged);
});
