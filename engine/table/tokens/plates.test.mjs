// The nodes of the plates: what is measured for a name and for the word alone, and the bar that has room for no word.

import { dom } from '../ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { createPlates } = await import('./plates.ts');

test('sizes with the name and with the word alone are learnt once, whatever shows now; a quiet bar says so to the styles', () => {
  dom.reset();
  const layer = document.createElement('div');
  const plates = createPlates(layer);
  const data = { name: 'Гоблин', subtitle: '', color: '#fff', portrait: null, hp: null, hidden: false, problem: null, wounds: 'low' };
  plates.set('a', data);
  const node = layer.querySelector('.tk-plate');
  let read = 0;
  Object.defineProperty(node, 'offsetWidth', { get: () => (read++, node.dataset.level === 'name' ? 90 : 'quiet' in node.dataset ? 20 : 60) });
  const at = (more) => plates.placeScreen([{ id: 'a', x: 50, y: 50, distance: 1, level: 'dot', ...more }], 200, 200);
  at({ quiet: true });
  assert.equal(node.dataset.quiet, '');
  plates.measureNames(['a', 'nobody']);
  assert.deepEqual([plates.nameSize('a').w, plates.wordSize('a').w], [90, 60]);
  assert.deepEqual([node.dataset.level, node.dataset.quiet], ['dot', ''], 'as it was');
  const once = read;
  plates.measureNames(['a']);
  assert.equal(read, once);
  at({});
  assert.equal('quiet' in node.dataset, false);
  plates.set('a', { ...data, name: 'Гоблин-стрелок' });
  assert.equal(plates.nameSize('a'), null, 'other words: measured again');
});

test('the plates under their points are told with their places, the others are not', () => {
  dom.reset();
  const layer = document.createElement('div');
  const plates = createPlates(layer);
  const data = { name: 'Гоблин', subtitle: '', color: '#fff', portrait: null, hp: null, hidden: false, problem: null };
  for (const id of ['a', 'b', 'c']) plates.set(id, data);
  for (const node of layer.querySelectorAll('.tk-plate')) {
    Object.defineProperty(node, 'offsetWidth', { get: () => 60 });
    Object.defineProperty(node, 'offsetHeight', { get: () => 24 });
  }
  const at = (id, more) => ({ id, x: 50, y: 70, distance: 1, level: 'name', ...more });
  plates.placeScreen([at('a', { under: true }), at('b', {}), at('c', { under: true, level: 'off' })], 200, 200);
  assert.deepEqual(plates.under(), [{ id: 'a', x: 20, y: 70, w: 60, h: 24 }]);
});

test('a page of another size measures the plates again: the letters of the television follow its height', () => {
  dom.reset();
  const layer = document.createElement('div');
  const plates = createPlates(layer);
  plates.set('a', { name: 'Гоблин', subtitle: '', color: '#fff', portrait: null, hp: null, hidden: false, problem: null });
  let w = 60;
  const node = layer.querySelector('.tk-plate');
  Object.defineProperty(node, 'offsetWidth', { get: () => w });
  Object.defineProperty(node, 'offsetHeight', { get: () => w / 2 });
  const place = (size) => plates.placeScreen([{ id: 'a', x: 100, y: 70, distance: 1, level: 'name', under: true }], size, size);
  place(200);
  assert.deepEqual(plates.under(), [{ id: 'a', x: 70, y: 70, w: 60, h: 30 }]);
  w = 120;
  place(400);
  assert.deepEqual(plates.under(), [{ id: 'a', x: 40, y: 70, w: 120, h: 60 }]);
});
