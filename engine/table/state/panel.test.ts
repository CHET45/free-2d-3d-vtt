// The left part of the bottom panel as arithmetic: bars in a column, the counter grid, hit point changes and the cells
// of the ability grid. How many columns the panel lets the grid take is the shell's (engine/shell/layout.ts panelForm).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BarCell, Counter } from '../../../shared/model.ts';
import { addPlan, applyDamage, applyHeal, applyTemp, barsPerColumn, counterGrid, cells, type Cell } from './panel.ts';

const counters = (n: number): Counter[] => Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, name: `Счётчик ${i + 1}`, cur: i, max: 10 }));
/** A grid as letters: hp, c<n> by id, «+N» for the bar «ещё N». */
const shape = (g: ReturnType<typeof counterGrid>): string[][] =>
  g.columns.map((col) => col.map((cell) => (cell.kind === 'hp' ? 'hp' : cell.kind === 'counter' ? cell.c.id : `+${cell.n}`)));

test('bars in a column follow the slot rows: 2, 2, 4, 6, never below 2', () => {
  assert.deepEqual([1, 2, 3, 4].map(barsPerColumn), [2, 2, 4, 6]);
  assert.equal(barsPerColumn(0), 2);
  assert.equal(barsPerColumn(9), 6, 'rows are 1..4');
});

test('no counters: one column with the hit points alone', () => {
  const g = counterGrid([], 2, 3);
  assert.deepEqual(shape(g), [['hp']]);
  assert.equal(g.more, 0);
});

test('three counters at two per column: hit points first, then column after column', () => {
  assert.deepEqual(shape(counterGrid(counters(3), 2, 5)), [['hp', 'c1'], ['c2', 'c3']]);
});

test('out of room: the last cell is «ещё N», N the counters it holds back', () => {
  const g = counterGrid(counters(24), 6, 2);
  const cells = g.columns.flat();
  assert.equal(g.columns.length, 2);
  assert.equal(cells.length, 12);
  assert.deepEqual(cells[11], { kind: 'more', n: 14 });
  assert.equal(cells.filter((c) => c.kind === 'counter').length, 10);
  assert.equal(g.more, 14);
  // with one row and three columns: six cells, four counters beside the hit points
  const small = counterGrid(counters(24), 2, 3);
  assert.deepEqual(shape(small), [['hp', 'c1'], ['c2', 'c3'], ['c4', '+20']]);
});

test('with room enough there is no «ещё»', () => {
  const g = counterGrid(counters(24), 6, 40);
  assert.equal(g.more, 0);
  assert.equal(g.columns.length, 5);
  assert.equal(g.columns.flat().some((c) => c.kind === 'more'), false);
  assert.equal(g.columns.flat().length, 25);
});

test('exactly full: every counter stands, no «ещё»', () => {
  assert.deepEqual(shape(counterGrid(counters(3), 2, 2)), [['hp', 'c1'], ['c2', 'c3']]);
});

test('damage takes temporary hit points first and stops at zero', () => {
  assert.deepEqual(applyDamage({ hp: 7, hpMax: 7, hpTemp: 3 }, 5), { hp: 5, hpTemp: 0 });
  assert.deepEqual(applyDamage({ hp: 7, hpMax: 7, hpTemp: 3 }, 2), { hp: 7, hpTemp: 1 });
  assert.deepEqual(applyDamage({ hp: 7, hpMax: 7, hpTemp: 3 }, 50), { hp: 0, hpTemp: 0 });
  assert.deepEqual(applyDamage({ hp: 7, hpMax: 7, hpTemp: 0 }, -4), { hp: 7, hpTemp: 0 }, 'a negative number is no damage');
});

test('healing stops at the maximum; a value already above it stays', () => {
  assert.deepEqual(applyHeal({ hp: 3, hpMax: 7, hpTemp: 0 }, 10), { hp: 7 });
  assert.deepEqual(applyHeal({ hp: 3, hpMax: 7, hpTemp: 0 }, 2), { hp: 5 });
  assert.deepEqual(applyHeal({ hp: 9, hpMax: 7, hpTemp: 0 }, 2), { hp: 9 });
});

test('new temporary hit points replace the old ones', () => {
  assert.deepEqual(applyTemp(4), { hpTemp: 4 });
  assert.deepEqual(applyTemp(0), { hpTemp: 0 });
  assert.deepEqual(applyTemp(-3), { hpTemp: 0 });
});

const tech = (id: string): BarCell => ({ kind: 'technique', id });
const techs = (n: number): BarCell[] => Array.from({ length: n }, (_, i) => tech(`a${i + 1}`));
const at = (c: Cell): number | null => (c.kind === 'more' ? null : c.at);

test('cells: positions fill the grid row by row; empty positions stay empty; the digit is the position\'s', () => {
  assert.deepEqual(cells([tech('a1'), null, tech('a3')], 6, 1), [
    { kind: 'cell', at: 0, cell: tech('a1'), digit: '1' },
    { kind: 'empty', at: 1 },
    { kind: 'cell', at: 2, cell: tech('a3'), digit: '3' },
    { kind: 'empty', at: 3 },
    { kind: 'empty', at: 4 },
    { kind: 'empty', at: 5 },
  ]);
});

test('cells: filled positions past the grid make its last cell «+N» with every filled one from there on', () => {
  const out = cells(techs(12), 6, 1);
  assert.equal(out.length, 6);
  assert.deepEqual(out.slice(0, 5).map((c) => (c.kind === 'cell' ? c.digit : null)), ['1', '2', '3', '4', '5']);
  assert.deepEqual(out[5], { kind: 'more', items: techs(12).slice(5).map((cell, i) => ({ at: 5 + i, cell })) });
  // a gap past the grid is skipped by «+N»
  const gap = cells([...techs(6), null, tech('x')], 6, 1)[5];
  assert.deepEqual(gap, { kind: 'more', items: [{ at: 5, cell: tech('a6') }, { at: 7, cell: tech('x') }] });
});

test('cells: two rows hold twelve; the digits run 1–9, then 0, then none', () => {
  const out = cells(techs(12), 6, 2);
  assert.equal(out.length, 12);
  assert.ok(out.every((c) => c.kind === 'cell'));
  assert.deepEqual(out.map((c) => (c.kind === 'cell' ? c.digit : 'x')), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', null, null]);
});

test('cells: an empty bar gives empty cells; exactly full needs no «+N»; a grid without cells holds nothing', () => {
  assert.deepEqual(cells([], 6, 1), Array.from({ length: 6 }, (_, i) => ({ kind: 'empty', at: i })));
  assert.deepEqual(cells(techs(6), 6, 1).map(at), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(cells(techs(3), 1, 1), [{ kind: 'more', items: techs(3).map((cell, i) => ({ at: i, cell })) }]);
  assert.deepEqual(cells(techs(3), 0, 1), []);
  assert.deepEqual(cells(techs(3), 6, 0), []);
});

test('adding: the chosen empty cell, else the first empty one shown, else a new row (up to four), else no room', () => {
  const two = [tech('a'), null, tech('b')];
  assert.deepEqual(addPlan(two, tech('c'), 6, 1, 4), { ok: true, at: 4, rows: 1, cells: [tech('a'), null, tech('b'), null, tech('c')] });
  assert.deepEqual(addPlan(two, tech('c'), 6, 1), { ok: true, at: 1, rows: 1, cells: [tech('a'), tech('c'), tech('b')] });
  // no empty cell in the row of six: a second row, its first cell
  assert.deepEqual(addPlan(techs(6), tech('c'), 6, 1), { ok: true, at: 6, rows: 2, cells: [...techs(6), tech('c')] });
  // a filled position already waits past the grid: the first free one after it
  const over = addPlan([...techs(6), tech('x')], tech('c'), 6, 1);
  assert.equal(over.ok && over.at, 7);
  assert.equal(over.ok && over.rows, 2);
  assert.deepEqual(addPlan(techs(24), tech('c'), 6, 4), { ok: false, why: 'full' });
});

test('adding a cell that is on the panel already says where it is', () => {
  assert.deepEqual(addPlan([null, tech('a')], { kind: 'technique', id: 'a' }, 6, 1), { ok: false, why: 'dup', at: 1 });
});
