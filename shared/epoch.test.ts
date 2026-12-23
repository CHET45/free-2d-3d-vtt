import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authoredPart, runtimeWrite } from './epoch.ts';
import type { CharSet } from './protocol.ts';

const set = (x: unknown) => x as CharSet;

test('a change of a sheet is split into its gameplay and the rest', () => {
  const cases: [string, CharSet, CharSet | null][] = [
    ['hit points alone', set({ vitals: { hp: 3 } }), null],
    ['hit points and a name', set({ vitals: { hp: 3 }, name: 'Рин' }), set({ name: 'Рин' })],
    ['what is left of a counter', set({ counters: [{ op: 'set', id: 'ce', cur: 1 }] }), null],
    ['a spent counter and a new one', set({ counters: [{ op: 'set', id: 'ce', cur: 1 }, { op: 'set', id: 'ce', name: 'ПЭ' }] }), set({ counters: [{ op: 'set', id: 'ce', name: 'ПЭ' }] })],
    ['a rest and a condition', set({ ops: [{ op: 'rest', kind: 'long' }, { op: 'condition', id: 'prone', set: {} }] }), null],
  ];
  for (const [title, of, kept] of cases) {
    assert.deepEqual(authoredPart(of), kept, title);
    assert.equal(runtimeWrite('char:patch', { id: 'rin', set: of }), true, title);
  }
  const authored = set({ name: 'Рин', notes: 'x', counters: [{ op: 'set', id: 'ce', max: 7 }] });
  assert.equal(authoredPart(authored), authored, 'the very same object');
  assert.equal(runtimeWrite('char:patch', { id: 'rin', set: authored }), false);
});

test('moves, casts and rolls belong to a world; settings do not', () => {
  for (const e of ['token:move', 'cast', 'roll', 'turn:set']) assert.equal(runtimeWrite(e, {}), true, e);
  assert.equal(runtimeWrite('settings', {}), false);
});
