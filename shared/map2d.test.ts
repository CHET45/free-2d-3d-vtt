import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { floorAt, heightRefusal, mapHeight, placesOutside, playersMap, playersPlaces, readMap2d, sameShape } from './map2d.ts';
import { LIMITS } from './limits.ts';

test('a map with the grid and places left out gets the defaults', () => {
  const r = readMap2d({ v: 1, image: 'map.png', width: 30 });
  assert.ok(r.ok);
  assert.deepEqual(r.value, { v: 1, image: 'map.png', width: 30, grid: { step: 1.5, offset: [0, 0], show: true, snap: true }, places: [] });
});

test('the grid offset is taken inside one step', () => {
  const r = readMap2d({ v: 1, image: 'm.webp', width: 30, grid: { step: 1.5, offset: [2, -0.5], show: false } });
  assert.ok(r.ok);
  assert.deepEqual(r.value.grid, { step: 1.5, offset: [0.5, 1], show: false, snap: true });
});

test('every problem is named by its pointer', () => {
  const r = readMap2d({
    v: 2, image: '../secret.webp', width: -1, grid: { step: 0 },
    places: [{ id: 'a', name: 'А', at: [1, 1] }, { id: 'a', name: 'Б', at: [1, 1] }, { id: 'Bad', name: 'В', at: [0, 0] }, { id: 'c', name: 'Г', at: [-1, 0] }, { id: 'd', name: 'Д', at: [1, LIMITS.world + 1] }],
  });
  assert.ok(!r.ok);
  assert.deepEqual(r.issues.map((i) => i.path), ['/v', '/image', '/width', '/grid/step', '/places/1/id', '/places/2/id', '/places/3/at', '/places/4/at']);
});

test('the height comes from the picture and places past the edge are warned', () => {
  assert.equal(mapHeight(30, 1334, 2000), 44.978);
  const r = readMap2d({ v: 1, image: 'm.webp', width: 30, places: [{ id: 'in', name: 'В', at: [15, 40] }, { id: 'out', name: 'З', at: [15, 50] }] });
  assert.ok(r.ok);
  assert.deepEqual(placesOutside(r.value, 45).map((i) => i.path), ['/places/1/at']);
});

test('the crypt of the repository reads: its secret door is the GM\'s and no player gets the hoard', () => {
  const r = readMap2d(JSON.parse(readFileSync(new URL('../scenes/example-crypt/map.json', import.meta.url), 'utf8')));
  assert.ok(r.ok, JSON.stringify(!r.ok && r.issues));
  assert.deepEqual(placesOutside(r.value, mapHeight(24, 1536, 1152)), []);
  assert.deepEqual(r.value.walls?.filter((w) => w.secret).map((w) => [w.door, w.gm]), [['door-secret', true]]);
  assert.equal(playersMap(r.value).places.some((p) => p.id === 'hoard'), false);
  // a secret door is the GM's whether the file says so or not, a wall is never one
  const walls = [{ a: [0, 0], b: [1, 0], door: 'd', secret: true }, { a: [0, 0], b: [0, 1], secret: true }];
  const odd = readMap2d({ v: 1, image: 'm.webp', width: 30, walls });
  assert.deepEqual(odd.ok && odd.value.walls, [{ a: [0, 0], b: [1, 0], door: 'd', gm: true, secret: true }, { a: [0, 0], b: [0, 1] }]);
});

test('the example map of the repository reads', () => {
  const raw = JSON.parse(readFileSync(new URL('../scenes/example-2d/map.json', import.meta.url), 'utf8'));
  const r = readMap2d(raw);
  assert.ok(r.ok, JSON.stringify(!r.ok && r.issues));
  assert.equal(r.value.width, 24);
  assert.deepEqual(placesOutside(r.value, mapHeight(24, 1536, 1152)), []);
});

test('a map no taller than the world: a narrow picture with a wide map is refused in words', () => {
  assert.equal(heightRefusal(30, 44.978), null);
  const h = mapHeight(LIMITS.world, 1000, 2000);
  assert.match(heightRefusal(LIMITS.world, h) ?? '', /высотой/);
});

test('the height of the walls in the 3D view is read within its bounds, and the players get it', () => {
  const of = (wallHeight?: unknown) => readMap2d({ v: 1, image: 'map.webp', width: 24, ...(wallHeight === undefined ? {} : { wallHeight }) });
  const none = of();
  const high = of(2.7);
  assert.ok(none.ok && high.ok);
  assert.equal('wallHeight' in none.value, false);
  assert.equal(playersMap(high.value).wallHeight, 2.7);
  for (const bad of [0, 4.5, '3', null]) {
    const r = of(bad);
    assert.ok(!r.ok);
    assert.equal(r.issues[0].path, '/wallHeight');
  }
});

test('the dark of a map and its lamps, of every floor; a player is told of neither', () => {
  const r = readMap2d({ v: 1, image: 'm.webp', width: 30, sight: 9, dark: 'night', lamps: [{ at: [3, 4], r: 6 }], floors: [{ ...upstairs, lamps: [{ at: [1, 1], r: 2 }] }] });
  assert.ok(r.ok);
  assert.deepEqual([r.value.sight, r.value.dark, r.value.lamps, r.value.floors![0].lamps], [9, 'night', [{ at: [3, 4], r: 6 }], [{ at: [1, 1], r: 2 }]]);
  assert.doesNotMatch(JSON.stringify(playersMap(r.value)), /dark|lamps|sight/);
  const of = (over: object) => readMap2d({ v: 1, image: 'm.webp', width: 30, ...over });
  const old = of({ sight: 9 });
  assert.ok(old.ok && !('dark' in old.value) && !('lamps' in old.value));
  const lit = of({ dark: 'night', lamps: [] });
  assert.ok(lit.ok && !('dark' in lit.value) && !('lamps' in lit.value), 'without a distance it is not dark');
  for (const [over, path] of [
    [{ sight: 9, dark: 'always' }, '/dark'], [{ lamps: {} }, '/lamps'], [{ lamps: [{ at: [1], r: 2 }] }, '/lamps/0'], [{ lamps: [{ at: [1, 1], r: 0 }] }, '/lamps/0/r'],
    [{ lamps: Array.from({ length: 41 }, () => ({ at: [1, 1], r: 2 })) }, '/lamps'], [{ floors: [{ ...upstairs, lamps: [{ at: [1, 1] }] }] }, '/floors/0/lamps/0/r'],
  ] as const) {
    const bad = of(over);
    assert.ok(!bad.ok, JSON.stringify(over));
    assert.equal(bad.issues[0].path, path);
  }
  const out = of({ lamps: [{ at: [29, 25], r: 2 }] });
  assert.ok(out.ok);
  assert.equal(placesOutside(out.value, 20)[0].path, '/lamps/0/at');
});

const upstairs = { id: 'up', name: ' Второй ', y: 3, image: 'up.webp', places: [{ id: 'bed', name: 'Спальня', at: [3, 4] }], walls: [{ a: [0, 0], b: [5, 0], door: 'd2' }], entry: [2, 2] };

test('the floors above the map: their own pictures, places and walls, one set of ids for the scene', () => {
  const base = { v: 1, image: 'm.webp', width: 30, places: [{ id: 'hall', name: 'Зал', at: [1, 1] }], walls: [{ a: [0, 0], b: [5, 0], door: 'd1' }] };
  const r = readMap2d({ ...base, ground: 'Первый', floors: [upstairs, { id: 'attic', name: 'Чердак', y: 6, image: 'attic.webp' }] });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.issues));
  assert.equal(r.value.ground, 'Первый');
  assert.deepEqual(r.value.floors, [
    { ...upstairs, name: 'Второй', places: [{ id: 'bed', name: 'Спальня', note: '', at: [3, 4] }] },
    { id: 'attic', name: 'Чердак', y: 6, image: 'attic.webp', places: [] },
  ]);
  assert.deepEqual(readMap2d(JSON.parse(JSON.stringify(r.value))), r);
  assert.deepEqual(placesOutside(r.value, 3).map((i) => i.path), ['/floors/0/places/0/at']);

  const bad = readMap2d({ ...base, floors: [
    { ...upstairs, y: 1 }, { ...upstairs, places: [{ id: 'hall', name: 'Ещё', at: [1, 1] }], walls: [{ a: [0, 0], b: [5, 0], door: 'd1' }] },
    { ...upstairs, id: 'x', y: 4, places: [], walls: [] }, { ...upstairs, id: 'y', y: 6.5, image: '../m.webp' },
  ] });
  assert.ok(!bad.ok);
  assert.deepEqual(bad.issues.map((i) => i.path), ['/floors/0/y', '/floors/1/id', '/floors/3/image']);
  const same = readMap2d({ ...base, floors: [{ ...upstairs, places: [{ id: 'hall', name: 'Ещё', at: [1, 1] }], walls: [{ a: [0, 0], b: [5, 0], door: 'd1' }] }] });
  assert.deepEqual(!same.ok && same.issues.map((i) => i.path).sort(), ['/floors/0/places/0/id', '/floors/0/walls/0/door']);
  assert.ok(!readMap2d({ ...base, floors: Array.from({ length: 9 }, (_, i) => ({ id: `f${i}`, name: 'Э', y: 2 + i * 2, image: 'a.webp' })) }).ok);
});

test('stairs lead to another floor of the same map; a player is told only which way', () => {
  const at = [2, 2];
  const upper = { id: 'up', name: 'Второй', y: 3, image: 'up.webp', places: [{ id: 'back', name: 'Вниз', at, to: { floor: null, at: [2, 9] } }] };
  const map = (to: unknown) => readMap2d({ v: 1, image: 'm.webp', width: 30, places: [{ id: 'steps', name: 'Лестница', at, to }], floors: [upper] });
  const r = map({ floor: 'up', at: [40, 3] });
  assert.ok(r.ok);
  assert.deepEqual(r.value.places[0].to, { floor: 'up', at: [40, 3] });
  assert.deepEqual(placesOutside(r.value, 5).map((i) => i.path), ['/places/0/to/at', '/floors/0/places/0/to/at']);
  assert.deepEqual(playersMap(r.value).places, [{ id: 'steps', name: 'Лестница', note: '', at, stairs: 'up' }]);
  assert.deepEqual(playersPlaces(r.value.floors![0].places, 3, r.value.floors!), [{ id: 'back', name: 'Вниз', note: '', at, stairs: 'down' }]);
  for (const [to, path] of [[{ floor: null, at }, '/places/0/to/floor'], [{ floor: 'attic', at }, '/places/0/to/floor'], [{ floor: 'up' }, '/places/0/to'], ['up', '/places/0/to']] as const) {
    const bad = map(to);
    assert.deepEqual(!bad.ok && bad.issues.map((i) => i.path), [path]);
  }
});

test('a player is told nothing of the floors with the map', () => {
  const r = readMap2d({ v: 1, image: 'm.webp', width: 30, ground: 'Первый', floors: [upstairs] });
  assert.ok(r.ok);
  assert.deepEqual(Object.keys(playersMap(r.value)).sort(), ['grid', 'image', 'places', 'v', 'width']);
});

test('a height is on the highest floor under it, the last step of the stairs too', () => {
  const floors = [{ y: 3 }, { y: 6 }];
  assert.deepEqual([-1, 0, 2.4, 2.6, 3, 5.4, 6, 40].map((y) => floorAt(floors, y)), [0, 0, 0, 1, 1, 1, 2, 2]);
  assert.equal(floorAt(undefined, 9), 0);
  assert.ok(sameShape({ w: 1000, h: 800 }, { w: 2000, h: 1605 }));
  assert.ok(!sameShape({ w: 1000, h: 800 }, { w: 1000, h: 830 }));
});
