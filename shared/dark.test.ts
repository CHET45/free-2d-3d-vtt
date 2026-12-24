// The rule of sight in the dark, with points of a scene and of a flat map.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DARK_FEET, isDark, litBy, ownRange, seesPoint, within } from './dark.ts';
import type { Lamp } from './dark.ts';
import { LIMITS } from './limits.ts';
import { feetToMetres } from './units.ts';

test('dark at night by the time the GM chose, else by the scene’s own; dusk is not dark; always and never are what they say', () => {
  const at = (when: 'never' | 'night' | 'always') => ({ when, range: 9 });
  assert.equal(isDark(undefined, 'night', 'night'), false, 'a campaign from before the darkness');
  assert.equal(isDark(at('never'), 'night', undefined), false);
  assert.equal(isDark(at('always'), 'day', undefined), true);
  for (const [chosen, own, is] of [
    ['night', undefined, true], ['day', 'night', false], ['dusk', 'night', false], ['scene', 'night', true], [undefined, 'night', true],
    [undefined, undefined, false], ['scene', undefined, false],
  ] as const) assert.equal(isDark(at('night'), chosen, own), is, `${chosen} over ${own}`);
});

test('a point is seen within the range, or lit; never past what stops the line', () => {
  const yes = () => true, no = () => false;
  const eye = [0, 1.6, 0], near = [3, 0, 0], far = [30, 0, 0];
  assert.equal(seesPoint(eye, undefined, far, () => assert.fail('nobody asks for the lamps by day'), yes), true);
  assert.equal(seesPoint(eye, undefined, near, no, no), false);
  assert.equal(seesPoint(eye, 9, near, no, yes), true);
  assert.equal(seesPoint(eye, 9, near, yes, no), false);
  assert.equal(seesPoint(eye, 9, far, no, yes), false);
  assert.equal(seesPoint(eye, 9, far, yes, yes), true);
  assert.equal(seesPoint(eye, 9, far, yes, no), false);
});

test('a lamp lights what is within its reach and in a clear line from it; points of a flat map have two numbers', () => {
  const lamps: Lamp[] = [{ id: 'a', at: [0, 0], r: 5 }, { id: 'b', at: [20, 0], r: 2 }];
  const asked: string[] = [];
  const clear = (l: Lamp) => {
    asked.push(l.id);
    return l.id === 'b';
  };
  assert.equal(litBy([3, 0], lamps, clear), false, 'a wall stands between');
  assert.equal(litBy([21, 0], lamps, clear), true);
  assert.equal(litBy([10, 0], lamps, clear), false);
  assert.deepEqual(asked, ['a', 'b'], 'the line is asked for lamps near enough alone');
  assert.equal(within([0, 0, 0], [0, 3, 4], 5), true);
  assert.equal(within([0, 0, 0], [0, 3, 4], 4.9), false);
});

test('one sees by himself as far as the place lets everybody, his night sight or the lamp in his hand reach, whichever is the farthest', () => {
  assert.equal(ownRange(9, undefined), 9);
  assert.equal(ownRange(9, {}, 6), 9);
  assert.equal(ownRange(9, { nightSight: 60 }), feetToMetres(60));
  assert.equal(ownRange(9, { nightSight: 5 }, 12), 12);
});

test('the range offered first is one the settings take', () => {
  const m = feetToMetres(DARK_FEET);
  assert.ok(m >= LIMITS.darkRange[0] && m <= LIMITS.darkRange[1]);
});
