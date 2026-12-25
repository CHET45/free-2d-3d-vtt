// The rule a page measures by: the campaign's on a map with cells, the straight line anywhere else.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Diagonal } from '../../shared/diagonal.ts';
import { defaultSettings } from '../../shared/model.ts';
import { followMeasure, measureNow } from './measure.ts';

test('a map with cells follows the campaign, one without them and a page let go measure straight', () => {
  let diagonal: Diagonal | undefined;
  const heard: Array<() => void> = [];
  const store = {
    campaign: () => ({ ...defaultSettings(), diagonal }),
    on: (_topic: string, fn: () => void) => (heard.push(fn), () => {}),
  } as unknown as Parameters<typeof followMeasure>[0];
  let drawn = 0;
  const off = followMeasure(store, { step: 2, show: true, snap: false }, () => drawn++);
  assert.deepEqual(measureNow(), { rule: 'straight', step: 2 });
  diagonal = 'one';
  heard[0]();
  assert.deepEqual([measureNow().rule, drawn], ['one', 2]);
  off();
  assert.equal(measureNow().rule, 'straight');
  followMeasure(store, { step: 2, show: false, snap: false })();
  assert.equal(measureNow().step, 0);
});
