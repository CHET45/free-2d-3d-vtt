// The table carried along when the map of a 2D scene gets another size, or a level another size or turn.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ObjectsFile } from '../shared/model.ts';
import { fitWorld, levelFit, stretch } from './map-fit.ts';
import { placeLevel } from '../shared/level.ts';
import type { LevelSetup } from '../shared/level.ts';
import { objectWorld, record } from './objects-testkit.ts';
import { emptyObjects } from './objects.ts';

const env = (): ObjectsFile => ({
  ...emptyObjects('example'),
  objects: [
    record('crate0000001', { p: [2, 0, 4] }),
    { ...record('cart00000001', { p: [1, 0.5, 1] }), traits: { route: { stops: [{ id: 'a', label: 'Склад', p: [3, 0, 3], ry: 0 }] } } },
  ],
  undo: [{ label: 'сдвиг', at: 1, objects: [{ id: 'crate0000001', was: record('crate0000001', { p: [1, 0, 1] }) }], tokens: [{ id: 't-kei', was: { p: [0, 0, 2], ry: 0 } }] }],
});

test('figurines, things, their stops, the undo and the fog land on the same spot of the picture', () => {
  const kept: string[] = [];
  const w = objectWorld({ env: env(), kept });
  w.setMask({ base: 'open', actions: [{ kind: 'poly', mode: 'close', points: [[0, 0], [4, 0], [4, 4]] }, { kind: 'stroke', mode: 'open', r: 1, points: [[2, 2]] }] });
  const masked = w.masked([3, 0, 1]);
  fitWorld(w, stretch(2, 2));
  assert.deepEqual([w.token('t-kei')?.p, w.token('t-shade')?.p], [[0, 0, 8], [8, 0, 0]]);
  assert.deepEqual([w.object('crate0000001')?.p, w.object('cart00000001')?.p], [[4, 0, 8], [2, 0.5, 2]]);
  assert.deepEqual(w.object('cart00000001')?.traits.route?.stops[0].p, [6, 0, 6]);
  assert.deepEqual(w.env.undo[0].objects[0].was?.p, [2, 0, 2]);
  assert.deepEqual(w.env.undo[0].tokens?.[0].was?.p, [0, 0, 4]);
  assert.deepEqual(w.mask().actions[0].points, [[0, 0], [8, 0], [8, 8]]);
  assert.deepEqual(w.mask().actions[1], { kind: 'stroke', mode: 'open', r: 2, points: [[4, 4]] });
  assert.equal(w.masked([6, 0, 2]), masked);
  assert.equal(kept.length, 1, 'the things as they were are in the backups');
});

test('another shape of the picture moves along each side by its own measure', () => {
  const w = objectWorld({ env: env() });
  fitWorld(w, stretch(1, 0.5));
  assert.deepEqual([w.token('t-kei')?.p, w.object('crate0000001')?.p], [[0, 0, 2], [2, 0, 2]]);
});

const near = (a: readonly number[], b: readonly number[]): void => assert.ok(a.every((x, k) => Math.abs(x - b[k]) < 0.002), `${a} is not ${b}`);
const LEVEL: LevelSetup = {
  scale: 1, turn: 0, box: { min: [-1, 0, -2], max: [5, 3, 2] },
  doors: [{ id: 'door-1', node: 'n1', hinge: [1, 2], angle: 90, free: true }],
};

test('of a level turned, made bigger, or both, everything keeps its spot and looks the way it looked', () => {
  for (const now of [{ ...LEVEL, turn: 90 }, { ...LEVEL, scale: 2 }, { ...LEVEL, scale: 0.5, turn: -30 }, { ...LEVEL, turn: 180, scale: 3 }]) {
    const w = objectWorld({ env: env() });
    const fit = levelFit(LEVEL, now);
    assert.ok(fit?.anew);
    fitWorld(w, fit);
    // t-kei stood at [0, 0, 4] and looked along +z; the crate at [2, 0, 4]
    const to = placeLevel(now);
    const spot = (x: number, y: number, z: number): number[] => to.at([x - 1, y, z - 2]);
    near(w.token('t-kei')!.p, spot(0, 0, 4));
    near(w.object('crate0000001')!.p, spot(2, 0, 4));
    near(w.object('cart00000001')!.p, spot(1, 0.5, 1));
    near(w.object('cart00000001')!.traits.route!.stops[0].p, spot(3, 0, 3));
    near(w.env.undo[0].tokens![0].was!.p, spot(0, 0, 2));
    const { ry } = w.token('t-kei')!;
    const [a, b] = [to.at([0, 0, 0]), to.at([0, 0, 1])];
    near([Math.sin(ry), Math.cos(ry)], [(b[0] - a[0]) / now.scale, (b[2] - a[2]) / now.scale]);
  }
  // the sky of the file comes back, the size stays: the corner of the level is that of the sky now
  const sky: LevelSetup = { ...LEVEL, box: { min: [-150, -150, -150], max: [150, 150, 150] } };
  for (const [was, now] of [[LEVEL, sky], [sky, LEVEL]]) {
    const w = objectWorld({ env: env() });
    const { shift } = placeLevel(was);
    const [x, y, z] = w.token('t-kei')!.p;
    const fit = levelFit(was, now);
    assert.ok(fit?.anew && !fit.still);
    fitWorld(w, fit);
    near(w.token('t-kei')!.p, placeLevel(now).at([x - shift[0], y - shift[1], z - shift[2]]));
  }
  assert.equal(levelFit(LEVEL, { ...LEVEL, light: 'night', cut: 2 }), null, 'nothing that stands there has to know');
  const stood = levelFit(LEVEL, { ...LEVEL, tip: 1, scale: 4 });
  assert.deepEqual([stood?.anew, stood?.at([1, 2, 3])], [true, [1, 2, 3]], 'of a level stood up from its side nothing keeps its spot');
});

test('a door somebody has opened follows its level: the hinge, the way it opens, who opens it, its name', () => {
  // the door stands from x = 1 to x = 2 of the file: its middle is half a metre off the hinge
  const opened = (): ObjectsFile => ({
    ...emptyObjects('example'),
    objects: [{
      ...record('door-1', { p: [0, 0, 0] }), body: { kind: 'piece' }, name: 'Дверь', base: { name: 'Дверь', note: '', solid: true, walk: false },
      traits: { control: { who: 'party', may: ['operate'] }, door: { hinge: [-0.5, 0], angle: Math.PI / 2, state: { v: 'open', from: 'shut', since: 1 } } },
    }],
  });
  const after = (now: LevelSetup) => {
    const w = objectWorld({ env: opened() });
    fitWorld(w, levelFit(LEVEL, now)!);
    return w.object('door-1')!;
  };
  near(after({ ...LEVEL, scale: 2 }).traits.door!.hinge, [-1, 0]);
  near(after({ ...LEVEL, turn: 90 }).traits.door!.hinge, [0, 0.5]);
  assert.deepEqual(after({ ...LEVEL, turn: 90 }).p, [0, 0, 0]);
  const said = levelFit(LEVEL, { ...LEVEL, doors: [{ ...LEVEL.doors[0], hinge: [2, 2], angle: -90, free: false, name: 'Чёрный ход' }] });
  assert.equal(said?.anew, undefined, 'the scene looks as it did');
  const door = after({ ...LEVEL, doors: [{ ...LEVEL.doors[0], hinge: [2, 2], angle: -90, free: false, name: 'Чёрный ход' }] });
  near(door.traits.door!.hinge, [0.5, 0]);
  assert.deepEqual([door.traits.door!.angle, door.traits.door!.state.v, door.traits.control, door.name], [-Math.PI / 2, 'open', undefined, 'Чёрный ход']);
});

test('a door the GM says is none leaves the table with what was known of it', () => {
  const door = { ...record('door-1', { p: [0, 0, 0] }), body: { kind: 'piece' as const }, traits: { door: { hinge: [-0.5, 0] as [number, number], angle: 1, state: { v: 'open' as const, from: 'shut' as const, since: 1 } } } };
  const crate = record('crate0000001', { p: [2, 0, 4] });
  const w = objectWorld({ env: { ...emptyObjects('example'), objects: [door, crate], undo: [{ label: 'открыта', at: 1, objects: [{ id: 'door-1', was: door }, { id: crate.id, was: crate }] }] } });
  const fit = levelFit(LEVEL, { ...LEVEL, doors: [] });
  assert.ok(fit && !fit.anew);
  fitWorld(w, fit);
  assert.deepEqual([w.object('door-1'), w.object(crate.id)?.p], [undefined, [2, 0, 4]]);
  assert.deepEqual(w.env.undo[0].objects.map((x) => x.id), [crate.id]);
});
