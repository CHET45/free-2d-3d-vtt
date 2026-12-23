// The cover of a target from the one who aims at it, read off the walls as a hint (D&D 5e: half, three-quarters, total).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coverOf, coverLabel } from './cover.ts';
import type { Vec3 } from '../model.ts';

/**
 * A wall across x = 9.5, half a metre before the target, from z = zMin to zMax, up to `top` metres: a segment that crosses
 * it below the top is blocked.
 */
function wall(top: number, zMin = -50, zMax = 50) {
  const X = 9.5;
  return (a: Vec3, b: Vec3): boolean => {
    if ((a[0] - X) * (b[0] - X) > 0) return true;
    const t = (X - a[0]) / (b[0] - a[0]);
    const y = a[1] + (b[1] - a[1]) * t;
    const z = a[2] + (b[2] - a[2]) * t;
    return !(y < top && z > zMin && z < zMax);
  };
}

const caster = { feet: [0, 0, 0] as Vec3, r: 0.3, h: 1.8 };
const target = { feet: [10, 0, 0] as Vec3, r: 0.3, h: 1.8 };

test('nothing between: no cover', () => {
  assert.equal(coverOf(() => true, caster, target), 'none');
});

test('a wall to the waist is half cover; to the shoulders three-quarters; over the head total', () => {
  assert.equal(coverOf(wall(0.95), caster, target), 'half');
  assert.equal(coverOf(wall(1.5), caster, target), 'three');
  assert.equal(coverOf(wall(3), caster, target), 'full');
});

test('a low kerb under half of the body gives no cover', () => {
  assert.equal(coverOf(wall(0.3), caster, target), 'none');
});

test('the edge of a wall: the one who aims takes the better side, as a corner of his square in the rules', () => {
  // a high wall that ends at z = -0.1, before most of the target: its edge still shows past it to one shoulder
  const edge = wall(3, -0.1, 50);
  assert.equal(coverOf(edge, caster, target), 'half');
});

test('the labels say the grade and what the rules give for it', () => {
  assert.equal(coverLabel('none'), null);
  assert.equal(coverLabel('half'), 'укрытие ½ · +2 к Защите');
  assert.equal(coverLabel('three'), 'укрытие ¾ · +5 к Защите');
  assert.equal(coverLabel('full'), 'полное укрытие');
});
