// The cells of the bottom panel as stored in the character's `bar`: positions, putting, taking off, swapping, and the
// cells a GM's assignment brings or takes away.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellKey, clearCell, fitBar, placeCell, sameCell, swapCells, syncAssigned, trimCells } from './bar.ts';
import type { Bar, BarCell } from './model.ts';

const tech = (id: string): BarCell => ({ kind: 'technique', id });
const roll = (r: string): BarCell => ({ kind: 'roll', roll: r });

test('a cell is known by its kind and what it names; a formula by its dice and label', () => {
  assert.equal(cellKey(tech('a')), 'technique:a');
  assert.equal(cellKey({ kind: 'attack', id: 'a' }), 'attack:a');
  assert.equal(cellKey(roll('skill.stealth')), 'roll:skill.stealth');
  assert.equal(cellKey({ kind: 'formula', formula: '2d6', label: 'Огонь' }), 'formula:2d6|Огонь');
  assert.ok(sameCell(tech('a'), { kind: 'technique', id: 'a' }));
  assert.ok(!sameCell(tech('a'), { kind: 'item', id: 'a' }));
});

test('trailing empty cells are not stored', () => {
  assert.deepEqual(trimCells([tech('a'), null, tech('b'), null, null]), [tech('a'), null, tech('b')]);
  assert.deepEqual(trimCells([null, null]), []);
});

test('putting a cell at a position past the end fills the gap with empty cells', () => {
  assert.deepEqual(placeCell([tech('a')], tech('b'), 3), [tech('a'), null, null, tech('b')]);
  assert.deepEqual(placeCell([tech('a'), tech('b')], tech('c'), 1), [tech('a'), tech('c')]);
});

test('taking a cell off leaves its place empty; the last one shortens the list', () => {
  assert.deepEqual(clearCell([tech('a'), tech('b'), tech('c')], 1), [tech('a'), null, tech('c')]);
  assert.deepEqual(clearCell([tech('a'), tech('b')], 1), [tech('a')]);
  assert.deepEqual(clearCell([tech('a')], 5), [tech('a')]);
});

test('two cells swap; a cell moved onto an empty one leaves its own place empty', () => {
  assert.deepEqual(swapCells([tech('a'), tech('b'), tech('c')], 0, 2), [tech('c'), tech('b'), tech('a')]);
  assert.deepEqual(swapCells([tech('a'), tech('b')], 0, 4), [null, tech('b'), null, null, tech('a')]);
  assert.deepEqual(swapCells([tech('a')], 0, 0), [tech('a')]);
});

test('the stored rows and cells in a row only have to hold the cells: kept when they do, grown when they do not', () => {
  assert.deepEqual(fitBar([tech('a')], { rows: 1, cols: 6 }), { rows: 1, cols: 6, cells: [tech('a')] });
  const seven = Array.from({ length: 7 }, (_, i) => tech(`a${i}`));
  const fit = fitBar(seven, { rows: 1, cols: 6 });
  assert.ok(fit.rows * fit.cols >= 7);
  assert.ok(fit.rows <= 4 && fit.cols <= 40);
  assert.equal(fit.cells.length, 7);
  const many = Array.from({ length: 30 }, (_, i) => tech(`a${i}`));
  const wide = fitBar(many, { rows: 1, cols: 6 });
  assert.ok(wide.rows * wide.cols >= 30 && wide.rows <= 4);
});

test('a technique the GM assigns comes onto the first empty cell; one he takes away leaves its cells', () => {
  const bar: Bar = { rows: 1, cols: 6, cells: [tech('a'), null, tech('b'), roll('init')] };
  const next = syncAssigned(bar, ['a', 'b'], ['b', 'c']);
  // the place «a» left is the first empty one
  assert.deepEqual(next.cells, [tech('c'), null, tech('b'), roll('init')]);
  // nothing changed: the same bar
  assert.equal(syncAssigned(bar, ['a', 'b'], ['b', 'a']), bar);
});

test('an assigned technique already on the panel is not put there twice; with no empty cell it goes after the last', () => {
  const bar: Bar = { rows: 1, cols: 6, cells: [tech('a'), tech('c')] };
  assert.deepEqual(syncAssigned(bar, ['a'], ['a', 'c']).cells, [tech('a'), tech('c')]);
  assert.deepEqual(syncAssigned(bar, ['a'], ['a', 'd']).cells, [tech('a'), tech('c'), tech('d')]);
});
