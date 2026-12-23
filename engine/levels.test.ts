import assert from 'node:assert/strict';
import { test } from 'node:test';
import { levelAt, levelFrom } from './levels.ts';

const level = (y: number, slack?: number) => ({ def: { y, ...(slack === undefined ? {} : { slack }) } });

test('a height is on the highest level it is not under by more than its slack', () => {
  const scene = [level(0), level(4)];
  assert.deepEqual([-2, 0, 2.9, 3, 9].map((y) => levelAt(scene, y)), [0, 0, 0, 1, 1]);
  assert.equal(levelAt(scene, 12.9, 10), 0, 'the origin of the scene lifts them all');
  assert.equal(levelAt([], 5), 0);
});

test('a floor of a raised map begins where the server says it does', async () => {
  const { FLOOR_SLACK, floorAt } = await import('../shared/map2d.ts');
  const floors = [{ y: 3 }, { y: 6 }];
  const levels = [level(0), ...floors.map((f) => level(f.y, FLOOR_SLACK))];
  for (const y of [0, 2.4, 2.5, 3, 5.49, 5.5, 8]) assert.equal(levelAt(levels, y), floorAt(floors, y), String(y));
  assert.equal(levelFrom(levels[1]), 2.5);
});
