// The height of a figurine: what «Высота…» takes as typed, and how a table file keeps it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTableFile } from '../../shared/validate/table.ts';
import { readHeight } from './height.ts';

test('«Высота…» takes whole feet from 0 to 1000', () => {
  assert.deepEqual(['0', ' 30 ', '1000'].map(readHeight), [0, 30, 1000]);
  for (const bad of ['', '-5', '2.5', '2,5', '1001', 'высоко']) assert.equal(readHeight(bad), undefined, bad);
});

test('a table file keeps a height; none, 0 or a broken one is a figurine on the floor', () => {
  const t = (height: unknown) => ({ id: 't', char: 'rin', p: [0, 0, 0], ...(height === undefined ? {} : { height }) });
  const r = parseTableFile({ scene: 'x', tokens: [t(30), t(undefined), t(0), t(-5), t(2.5)].map((x, i) => ({ ...x, id: `t${i}` })) }, 'x');
  assert.ok(r.ok);
  assert.deepEqual(r.value.tokens.map((x) => x.height), [30, undefined, undefined, undefined, undefined]);
  assert.deepEqual(r.value.tokens.map((x) => 'height' in x), [true, false, false, false, false]);
  assert.equal(r.warnings.filter((i) => i.msg.includes('высота убрана')).length, 2, 'what does not read is said');
});
