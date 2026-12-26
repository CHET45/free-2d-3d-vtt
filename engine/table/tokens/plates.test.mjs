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
