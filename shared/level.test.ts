// The level of a 3D scene made of a GLB file: what the players get of it, where it stands, and a level.json edited by hand.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeLevel, playersLevel, readLevel, sizeRefusal } from './level.ts';
import type { Level } from './level.ts';

const LEVEL: Level = {
  v: 1, file: 'level-0a1b2c3d.glb', scale: 1, turn: 0, box: { min: [-2, -1, -4], max: [8, 3, 2] }, cut: 2.5, entry: [0, 0, 0], light: 'dusk',
  doors: [{ id: 'door-1', node: 'n3', name: 'Дверь в погреб', hinge: [1, 2], angle: 90, free: true }],
  nodes: [{ node: 'n3', name: 'SECRET node' }], source: 'SECRET.glb', credits: 'SECRET author',
};
const near = (a: readonly number[], b: readonly number[]): void => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-9, `${a} is not ${b}`));

test('the players get what the scene is made of, and nothing the GM alone reads', () => {
  const marked = {
    ...LEVEL, note: 'SECRET', box: { ...LEVEL.box, note: 'SECRET' }, doors: [{ ...LEVEL.doors[0], note: 'SECRET', was: 'SECRET' }],
  };
  const page = playersLevel(marked);
  assert.doesNotMatch(JSON.stringify(page), /SECRET/);
  assert.deepEqual(page, { scale: 1, turn: 0, box: LEVEL.box, cut: 2.5, entry: [0, 0, 0], light: 'dusk', doors: LEVEL.doors });
  assert.deepEqual(playersLevel({ ...LEVEL, cut: null }).cut, null, 'no roof is said, not left to be found');
  const bare = { v: 1 as const, file: LEVEL.file, scale: 1, turn: 0, box: LEVEL.box, doors: [], nodes: [] };
  assert.deepEqual(Object.keys(playersLevel(bare)), ['scale', 'turn', 'box', 'doors']);
});

test('the players read the name of a storey only where the GM lets them', () => {
  const floors = [{ id: 'hall', y: 0, name: 'Зал', told: true as const }, { id: 'crypt', y: 2.5, name: 'SECRET crypt' }];
  const level = { ...LEVEL, box: { min: LEVEL.box.min, max: [8, 6, 2] as [number, number, number] }, floors };
  assert.deepEqual(readLevel(JSON.parse(JSON.stringify(level))), { ok: true, value: level });
  assert.deepEqual(playersLevel(level).floors, [{ id: 'hall', y: 0, name: 'Зал' }, { id: 'crypt', y: 2.5 }]);
});

test('the players get the places the GM tells of, and not his own', () => {
  const places = [{ id: 'chest', name: 'Сундук', note: 'Заперт.', at: [1, 0, 1] as [number, number, number] }, { id: 'trap', name: 'SECRET trap', note: 'SECRET', at: [2, 0, 1] as [number, number, number], gm: true as const }];
  const level = { ...LEVEL, places };
  assert.deepEqual(readLevel(JSON.parse(JSON.stringify(level))), { ok: true, value: level });
  assert.deepEqual(playersLevel(level).places, [places[0]]);
  assert.equal('places' in playersLevel({ ...LEVEL, places: [places[1]] }), false, 'nor that there is one');
});

test('a level stands with its corner at the zero of the world, whatever its turn and scale', () => {
  const straight = placeLevel(LEVEL);
  near(straight.size, [10, 4, 6]);
  near(straight.at([-2, -1, -4]), [0, 0, 0]);
  near(straight.at([0, 0, 0]), [2, 1, 4]);
  const turned = placeLevel({ ...LEVEL, turn: 90, scale: 0.5 });
  near(turned.size, [3, 2, 5]);
  // the turn of three.js about the vertical: x goes to -z
  near(turned.at([8, -1, -4]), [0, 0, 0]);
  near(turned.at([-2, 3, 2]), [3, 2, 5]);
  const askew = placeLevel({ ...LEVEL, turn: 45 });
  near([askew.size[0]], [16 * Math.SQRT1_2]);
  for (const x of [-2, 8]) for (const z of [-4, 2]) askew.at([x, 0, z]).forEach((v, k) => assert.ok(v >= -1e-9 && v <= askew.size[k] + 1e-9));
});

test('a level too big to play or too small to see is refused in words', () => {
  assert.equal(sizeRefusal(LEVEL), null);
  assert.match(sizeRefusal({ ...LEVEL, scale: 101 }) ?? '', /^уровень 1010 м в длину, больше 1000/);
  assert.match(sizeRefusal({ ...LEVEL, scale: 0.01 }) ?? '', /меньше полуметра/);
});

test('level.json is read whole, and what is wrong with it is said', () => {
  assert.deepEqual(readLevel(JSON.parse(JSON.stringify(LEVEL))), { ok: true, value: LEVEL });
  const door = LEVEL.doors[0];
  const wrong: Array<[object, RegExp]> = [
    [{ v: 2 }, /не описание/],
    [{ file: '../campaign/players.json' }, /file/],
    [{ file: 'level-0a1b2c3d.glb/..' }, /file/],
    [{ scale: 0 }, /scale/], [{ scale: '1' }, /scale/], [{ scale: Number.NaN }, /scale/],
    [{ turn: 400 }, /turn/],
    [{ box: { min: [0, 0, 0], max: [1, -1, 1] } }, /box/], [{ box: { min: [0, 0], max: [1, 1, 1] } }, /box/], [{ box: null }, /box/],
    [{ cut: 'x' }, /cut/], [{ cut: 500 }, /cut/], [{ entry: [1, 2] }, /entry/], [{ entry: [500, 0, 0] }, /entry/], [{ light: 'noon' }, /day, dusk, night/],
    [{ scale: 1000 }, /м в длину/],
    [{ floors: [{ id: 'one', y: 0 }] }, /floors/], [{ floors: [{ id: 'one', y: 0 }, { id: 'one', y: 2 }] }, /этаж 2 записан дважды/],
    [{ floors: [{ id: 'one', y: 0 }, { id: 'two', y: 1.5 }] }, /хотя бы 2 м/], [{ floors: [{ id: 'one', y: 2 }, { id: 'two', y: 0 }] }, /снизу вверх/],
    [{ floors: [{ id: 'one', y: 0 }, { id: 'two', y: 400 }] }, /высота этажа/], [{ floors: [{ id: 'one', y: 0 }, { id: 'two', y: 2, name: '' }] }, /этаж 2 записан неверно/],
    [{ places: {} }, /places/], [{ places: [{ id: 'one', name: ' ', at: [0, 0, 0] }] }, /место 1 записано неверно/], [{ places: [{ id: 'one', name: 'x', at: [0, 400, 0] }] }, /место 1: at/],
    [{ places: [1, 2].map(() => ({ id: 'one', name: 'x', at: [0, 0, 0] })) }, /место 2 записано дважды/],
    [{ doors: {} }, /doors/], [{ doors: Array.from({ length: 201 }, (_, i) => ({ ...door, id: `d-${i}`, node: `n${i}` })) }, /doors/],
    [{ doors: [{ ...door, id: '../x' }] }, /дверь 1 записана неверно/], [{ doors: [{ ...door, node: 'Door' }] }, /дверь 1/],
    [{ doors: [{ ...door, node: 'n999' }] }, /дверь 1: в модели нет части n999/], [{ nodes: [] }, /дверь 1/],
    [{ doors: [{ ...door, angle: 720 }] }, /дверь 1/], [{ doors: [{ ...door, free: 'yes' }] }, /дверь 1/], [{ doors: [null] }, /дверь 1/],
    [{ doors: [door, { ...door, id: 'other' }] }, /дверь 2 записана дважды/],
  ];
  for (const [change, why] of wrong) {
    const read = readLevel({ ...LEVEL, ...change });
    assert.ok(!read.ok, JSON.stringify(change));
    assert.match(read.msg, /^level\.json: /);
    assert.match(read.msg, why);
  }
  for (const raw of [null, [], 'x', 1]) assert.equal(readLevel(raw).ok, false);
  const kept = readLevel({ ...LEVEL, doors: [], nodes: [null, { node: 'n1' }, { node: 'n1', name: 'a', more: 1 }], source: 5 });
  assert.ok(kept.ok);
  assert.deepEqual(kept.value.nodes, [{ node: 'n1', name: 'a' }]);
  assert.equal(kept.value.source, undefined);
});
