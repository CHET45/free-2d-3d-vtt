import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownLights } from './layer.ts';

/** A token layer with one figurine in hand: `at` answers where the hand holds it, `rest` where the table has it. */
function layer() {
  const spots = new Map([['t-own', [2, 3] as [number, number]], ['t-other', [9, 9] as [number, number]]]);
  return {
    ids: () => [...spots.keys()],
    at: (id: string): [number, number] | null => (id === 't-own' ? [40, 40] : spots.get(id) ?? null),
    rest: (id: string): [number, number] | null => spots.get(id) ?? null,
    radius: () => 0.75,
  };
}

test('the light stays at the figurine\'s spot by the table while the hand drags it under the fog', () => {
  const lights = ownLights(layer(), (id) => id === 't-own');
  assert.deepEqual(lights, [{ id: 't-own', x: 2, z: 3, r: 0.75 }]);
});

test('only the player\'s own figurines are lit; one gone from the page lights nothing', () => {
  const l = layer();
  assert.deepEqual(ownLights({ ...l, rest: () => null }, () => true), []);
  assert.deepEqual(ownLights(l, () => false), []);
});
