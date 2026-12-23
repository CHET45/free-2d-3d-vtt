import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFECT_TABLES } from './defects-data.ts';
import { defectLines, MAX_ROLLED, rollDefects } from './defects-roll.ts';

const TABLE = DEFECT_TABLES[0];
const dice = (...faces: number[]) => () => faces.shift() ?? 1;

test('every table has twenty rows', () => {
  for (const t of DEFECT_TABLES) assert.deepEqual(t.rows.map((r) => r.n), Array.from({ length: 20 }, (_, i) => i + 1));
});

test('a number rolled twice takes the next free one above, at the top the nearest free below', () => {
  assert.deepEqual(rollDefects(TABLE, 3, false, dice(3, 16, 3)).rows.map((r) => r.n), [3, 16, 4]);
  assert.deepEqual(rollDefects(TABLE, 3, false, dice(20, 20, 20)).rows.map((r) => r.n), [20, 19, 18]);
  assert.deepEqual(rollDefects(TABLE, 2, false, dice(7, 9)).faces, [7, 9]);
});

test('a natural 1 adds one from the dangerous half; never more than ten in all', () => {
  const r = rollDefects(TABLE, 2, true, (sides) => (sides === 10 ? 4 : 5));
  assert.deepEqual(r.faces, [5, 5, 14]);
  assert.deepEqual(r.rows.map((x) => x.n), [5, 6, 14]);
  assert.equal(rollDefects(TABLE, 30, true, () => 1).rows.length, MAX_ROLLED);
  assert.equal(rollDefects(TABLE, 0, false, () => 1).rows.length, 0);
});

test('the lines: a head, then one per defect with ◆ for cursed energy, each within the limit', () => {
  const lines = defectLines(TABLE, rollDefects(TABLE, 2, false, dice(7, 18)), 500);
  assert.equal(lines[0], 'Дефекты «Общая»: 2 — броски 7, 18 → 7, 18');
  assert.match(lines[1], /^7\. ◆ Холод — /);
  assert.match(lines[2], /^18\. ◆ Зов — /);
  assert.ok(defectLines(TABLE, rollDefects(TABLE, 1, false, dice(1)), 20).every((l) => l.length <= 20));
});
