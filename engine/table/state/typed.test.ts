import assert from 'node:assert/strict';
import { test } from 'node:test';
import { typedOf } from './typed.ts';

test('the words of an edit: long texts of every depth, neither ids nor numbers nor short words', () => {
  const long = 'Рин выросла у переправы и знает все броды.';
  assert.deepEqual(typedOf({ name: 'Рин', vitals: { hp: 3 } }), []);
  assert.deepEqual(typedOf({ portrait: 'a'.repeat(64) + '.webp' }), []);
  assert.deepEqual(typedOf({ notes: { base: 'не то, что печатали, а от чего считали', text: long } }), [long]);
  assert.deepEqual(typedOf({ ops: [
    { op: 'patch', list: 'features', id: 'abcdefghijkl', set: { text: long } },
    { op: 'patch', list: 'bio', id: 'x', set: { text: long } },
    { op: 'patch', list: 'sections', id: 'y', set: { rows: [{ kind: 'text', label: '', text: 'Знает старого паромщика по имени' }] } },
  ] }), [long, 'Знает старого паромщика по имени']);
});
