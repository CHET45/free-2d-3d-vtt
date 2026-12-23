// Step 6 of the objects plan: the rule `does` `make` of an ability file and the mark `lists` of a library item read and
// print in a fixed order; what does not read is refused with its path.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Issue } from '../issue.ts';
import { ORDER, printJson } from '../stable-json.ts';
import { abilityDoes, libraryItemFile } from '../validate.ts';

const read = (v: unknown) => {
  const out: Issue[] = [];
  return { value: abilityDoes(v, '/does', out, {}), errors: out.filter((i) => i.level === 'error').map((i) => i.path) };
};

test('does make: a list or the stash, an optional price from a counter, a check, an owner', () => {
  assert.deepEqual(read({ kind: 'make', from: { list: 'gear' } }).value, { kind: 'make', from: { list: 'gear' } });
  const full = { kind: 'make', from: { list: 'construct' }, pay: { counter: 'proklyataya-energiya', extra: 2 }, check: true, owner: true };
  assert.deepEqual(read(full).value, full);
  assert.deepEqual(read({ kind: 'make', from: { stash: true } }).value, { kind: 'make', from: { stash: true } });
  assert.deepEqual(read({ kind: 'make' }).errors, ['/does/from']);
  assert.deepEqual(read({ kind: 'make', from: {} }).errors, ['/does/from']);
  assert.deepEqual(read({ kind: 'make', from: { list: 'gear', stash: true } }).errors, ['/does/from']);
  assert.deepEqual(read({ kind: 'make', from: { stash: false } }).errors, ['/does/from']);
  assert.deepEqual(read({ kind: 'make', from: { list: 'Not An Id' } }).errors, ['/does/from/list']);
  assert.deepEqual(read({ kind: 'make', from: { list: 'gear' }, pay: {} }).errors, ['/does/pay/counter']);
  assert.deepEqual(read({ kind: 'make', from: { list: 'gear' }, pay: { counter: 'ce', extra: 99 } }).errors, ['/does/pay/extra']);
});

test('the printed order of does make: kind, from, pay, check, owner', () => {
  const text = printJson({ id: 'x', does: { owner: true, check: true, pay: { extra: 1, counter: 'ce' }, from: { list: 'gear' }, kind: 'make' } }, ORDER.ability);
  assert.ok(text.indexOf('"kind"') < text.indexOf('"from"') && text.indexOf('"from"') < text.indexOf('"pay"'));
  assert.ok(text.indexOf('"pay"') < text.indexOf('"check"') && text.indexOf('"check"') < text.indexOf('"owner"'));
  assert.ok(text.indexOf('"counter"') < text.indexOf('"extra"'));
});

const libFile = (extra: object) => ({
  id: 'rope', group: 'Снаряжение', name: 'Верёвка', note: '', hp: 1, tough: 0,
  body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.3, 0.2, 0.2], at: [0, 0, 0], color: '#888888' }] } },
  ...extra,
});

test('a library item may name the lists it is in; a bad name is refused; the mark prints before the price', () => {
  const out: Issue[] = [];
  const item = libraryItemFile(libFile({ lists: ['gear', 'construct'], cost: 2 }), 'rope', out);
  assert.deepEqual(item?.lists, ['gear', 'construct']);
  assert.deepEqual(out.filter((i) => i.level === 'error'), []);
  const none = libraryItemFile(libFile({}), 'rope', []);
  assert.equal(none !== undefined && Object.hasOwn(none, 'lists'), false);
  const bad: Issue[] = [];
  libraryItemFile(libFile({ lists: ['Bad Name'] }), 'rope', bad);
  assert.ok(bad.some((i) => i.path.startsWith('/lists')), JSON.stringify(bad));
  const text = printJson(item, ORDER.library);
  assert.ok(text.indexOf('"note"') < text.indexOf('"lists"') && text.indexOf('"lists"') < text.indexOf('"cost"'));
});
