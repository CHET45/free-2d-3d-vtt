import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS } from '../../shared/limits.ts';
import { chroniclePlaces } from './chronicle-places.ts';

const at = (x, y, z) => ({ x, y, z });

test('names and world points of the places, the GM places as the public ones', () => {
  assert.deepEqual(chroniclePlaces([{ name: 'Двор', target: at(1, 0, -2) }, { name: ' Тайник ', target: at(6, 1.5, 0) }]), [
    { name: 'Двор', p: [1, 0, -2] },
    { name: 'Тайник', p: [6, 1.5, 0] },
  ]);
  assert.deepEqual(chroniclePlaces(undefined), []);
});

test('zones come first as boxes with their centres; a turned or broken box is left out', () => {
  const out = chroniclePlaces([{ name: 'Двор', target: at(1, 0, -2) }], [
    { name: ' Склад ', min: [0, -1, 0], max: [4, 1, 2] },
    { name: 'Наоборот', min: [4, 0, 0], max: [0, 1, 1] },
    { name: 'Нечисло', min: [Number.NaN, 0, 0], max: [1, 1, 1] },
  ]);
  assert.deepEqual(out, [
    { name: 'Склад', p: [2, 0, 1], box: { min: [0, -1, 0], max: [4, 1, 2] } },
    { name: 'Двор', p: [1, 0, -2] },
  ]);
});

test('what the server would refuse is left out or cut', () => {
  const long = 'Ж'.repeat(LIMITS.chroniclePlaceName + 5);
  const out = chroniclePlaces([
    { name: '', target: at(0, 0, 0) },
    { name: 'Далеко', target: at(LIMITS.world + 1, 0, 0) },
    { name: 'Нечисло', target: at(Number.NaN, 0, 0) },
    { name: long, target: at(0, 0, 0) },
  ]);
  assert.deepEqual(out, [{ name: long.slice(0, LIMITS.chroniclePlaceName), p: [0, 0, 0] }]);
  const many = Array.from({ length: LIMITS.chroniclePlaces + 3 }, (_, i) => ({ name: `М${i}`, target: at(i, 0, 0) }));
  assert.equal(chroniclePlaces(many).length, LIMITS.chroniclePlaces);
});
