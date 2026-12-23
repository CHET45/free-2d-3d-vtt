import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FloorsView } from '../../shared/map2d.ts';
import { createFloors } from './core.ts';

const floor = (id: string, y: number) => ({ id, name: id, y, places: [], image: `/${id}.png`, picture: { w: 10, h: 10 } });
const view = (...floors: ReturnType<typeof floor>[]): FloorsView => ({ ground: 'Зал', floors });

test('a map without floors is one floor, and every height is on it', () => {
  const f = createFloors({ places: [], image: '/a.png' }, 'Этаж 1');
  assert.equal(f.list().length, 1);
  assert.ok(f.here(0) && f.here(40));
  f.show(3);
  assert.equal(f.at(), 0);
});

test('the floor looked at stays when others come and go, and is left when it goes itself', () => {
  const f = createFloors({ places: [], image: '/a.png' });
  let told = 0;
  f.onChange(() => told++);
  f.take(view(floor('top', 6)));
  f.show(1);
  assert.equal(f.now().id, 'top');
  assert.equal(told, 2);
  f.take(view(floor('mid', 3), floor('top', 6)));
  assert.deepEqual([f.at(), f.now().id, f.list()[0].name], [2, 'top', 'Зал']);
  assert.deepEqual([f.here(6), f.here(5.6), f.here(3), f.of(3.2), f.of(1)], [true, true, false, 1, 0]);
  // the same list again is no news
  f.take(view(floor('mid', 3), floor('top', 6)));
  assert.equal(told, 3);
  f.take(null);
  assert.deepEqual([f.at(), f.list().length], [0, 1]);
});

test('the floors the GM opened are told apart', () => {
  const f = createFloors({ places: [], image: '/a.png' });
  f.take({ ...view(floor('mid', 3), floor('top', 6)), shown: ['mid'] });
  assert.deepEqual([f.open('mid'), f.open('top')], [true, false]);
});
