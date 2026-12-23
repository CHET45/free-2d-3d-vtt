// Remarks: their order, the moment and block they name, and what a new one sends.

import assert from 'node:assert/strict';
import { test } from 'node:test';

const { blockRef, newRemark, remarkMoment, sortRemarks } = await import('./remarks.ts');

const fx = { blocks: [{ type: 'projectile', id: 'shot' }, { type: 'burst' }, { type: 'code', effect: 'gate-ring' }] };

test('open remarks come first, oldest first; resolved ones after them', () => {
  const list = [
    { at: 5, text: 'e', done: true },
    { at: 3, text: 'c', done: false },
    { at: 1, text: 'a', done: true },
    { at: 2, text: 'b', done: false },
  ];
  assert.deepEqual(sortRemarks(list).map((r) => r.text), ['b', 'c', 'a', 'e']);
});

test('a remark names its moment and its block as the GM saw them', () => {
  assert.equal(remarkMoment({ at: 1, text: '', done: false, t: 1.2, block: 'shot' }, fx), '1,2 с · блок 1, снаряд');
  assert.equal(remarkMoment({ at: 1, text: '', done: false, t: 0.95, block: 1 }, fx), '0,95 с · блок 2, взрыв');
  assert.equal(remarkMoment({ at: 1, text: '', done: false, block: 2 }, fx), 'блок 3, кольцо врат');
  assert.equal(remarkMoment({ at: 1, text: '', done: false, t: 2 }, fx), '2 с');
  assert.equal(remarkMoment({ at: 1, text: '', done: false, block: 'gone' }, fx), 'блок «gone»');
  assert.equal(remarkMoment({ at: 1, text: '', done: false }, fx), '');
});

test('a block is named by its id, else by its index', () => {
  assert.equal(blockRef(fx, 0), 'shot');
  assert.equal(blockRef(fx, 1), 1);
  assert.equal(blockRef(fx, 9), 9);
});

test('a new remark sends trimmed text, with the moment and block when it is pinned', () => {
  assert.deepEqual(newRemark('  добавь тряску ', null), { kind: 'add', text: 'добавь тряску' });
  assert.deepEqual(newRemark('ярче', { t: 0.9512, block: 'shot' }), { kind: 'add', text: 'ярче', t: 0.951, block: 'shot' });
  assert.deepEqual(newRemark('ярче', { t: null, block: 1 }), { kind: 'add', text: 'ярче', block: 1 });
  assert.deepEqual(newRemark('ярче', { t: 0.5, block: null }), { kind: 'add', text: 'ярче', t: 0.5 });
  assert.equal(newRemark('   ', null), undefined);
  assert.equal(newRemark('x'.repeat(2500), null).text.length, 2000);
});
