// A floor of a level between the camera and what is drawn over the scene.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { veilOf } from './veil.ts';

test('a floor shown between the eye and a point veils it, a hole in it and an eye under it do not', () => {
  let asked = 0;
  // storeys at 0, 3 and 6; in the floor at 3 there is a hole over the stairs, x from 8 to 10
  const veil = veilOf([0, 3, 6], (p) => {
    asked++;
    if (p.y > 6) return { y: 6 };
    return { y: p.y > 3 && (p.x < 8 || p.x > 10) ? 3 : 1.5 };
  });
  const over = { x: 5, y: 12, z: 5 };
  assert.equal(veil({ x: 5, y: 2, z: 5 }, over, 0), false, 'the lowest is looked at: nothing over it is drawn');
  assert.equal(veil({ x: 5, y: 2, z: 5 }, over, 1), true);
  assert.equal(veil({ x: 5, y: 5, z: 5 }, over, 1), false, 'on the floor looked at');
  assert.equal(veil({ x: 5, y: 5, z: 5 }, over, 2), true);
  assert.equal(veil({ x: 9, y: 2, z: 5 }, { x: 9, y: 12, z: 5 }, 1), false, 'under the hole');
  assert.equal(veil({ x: 9, y: 2, z: 5 }, { x: 9, y: 12, z: 5 }, 2), true, 'the storey over it has none');
  assert.equal(veil({ x: 9, y: 2, z: 5 }, { x: 30, y: 9, z: 5 }, 1), true, 'from aside the edge of the hole hides it');
  assert.equal(veil({ x: 5, y: 2, z: 5 }, { x: 20, y: 2.5, z: 5 }, 1), false, 'the eye is under the floor as well');
  const before = asked;
  for (let i = 0; i < 100; i++) veil({ x: 5, y: 2, z: 5 }, over, 1);
  assert.equal(asked, before, 'a place is felt out once');
});
