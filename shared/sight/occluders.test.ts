// The dynamic occluders the server hands the sight core: one turned box per object whose state hides what lies behind
// it, from the frame its scene file built it in (a piece) or its shape (a drawn object); and the
// splitters, every door and named state in its closed pose whatever it stands in now.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Mech, SceneObject, Vec3 } from '../model.ts';
import { stepTo, withState } from '../objects/mech.ts';
import type { SightFrame } from './file.ts';
import { occludersOf, splittersOf } from './occluders.ts';
import { fromLegacy } from '../objects/v1-kit.ts';
import type { LegacyObject } from '../objects/v1-kit.ts';

function obj(id: string, o: Partial<LegacyObject> = {}): SceneObject {
  return fromLegacy({
    id, body: { kind: 'piece' }, tpl: null, base: null, name: id, note: '', gmNotes: '', p: [0, 0, 0], ry: 0, s: 1, hidden: false,
    gone: false, solid: true, walk: false, hp: 0, hpMax: 0, tough: 0, shatter: false, aura: null, wreck: null, rounds: null, by: '',
    ability: null, cast: null, since: 0, ...o,
  }, true);
}

/** A door 1 m wide, 2.2 m high, 10 cm thick, built standing in its frame at (4, 0, 2), hinged at its left edge. */
const DOOR_FRAME: SightFrame = { key: 'door-hub', origin: [4, 0, 2], min: [-0.5, 0, -0.05], max: [0.5, 2.2, 0.05] };
const door = (o: Partial<LegacyObject> = {}) => obj('door-hub', {
  mech: { kind: 'door', hinge: [-0.5, 0], angle: Math.PI / 2 }, state: { v: 'closed', from: 'closed', since: 0 }, ...o,
});
const src = { origin: [-7, 0, -5] as Vec3, frames: new Map([[DOOR_FRAME.key, DOOR_FRAME]]) };
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

test('a closed door is a box filling its frame where it was built; locked too; open and broken are none', () => {
  const [box] = occludersOf([door()], src);
  assert.equal(box.id, 'door-hub');
  assert.deepEqual(box.center, [4, 1.1, 2]);
  assert.deepEqual(box.half, [0.5, 1.1, 0.05]);
  assert.equal(box.yaw, 0);
  assert.equal(occludersOf([door({ state: { v: 'locked', from: 'closed', since: 0 } })], src).length, 1);
  const open = door({ state: stepTo({ v: 'closed', from: 'closed', since: 0 }, 'open', 5) });
  assert.deepEqual(occludersOf([open], src), []);
  assert.deepEqual(occludersOf([door({ wreck: { at: 1, hpBefore: null, colors: [], pieces: [] } })], src), []);
});

test('a moved and turned door turns its box with it about its pivot; yaw in degrees as three.js rotation.y', () => {
  const [box] = occludersOf([door({ p: [1, 0, 0], ry: Math.PI / 2 })], src);
  assert.ok(near(box.yaw!, 90));
  assert.ok(near(box.center[0], 5) && near(box.center[1], 1.1) && near(box.center[2], 2));
});

test('gone objects hide nothing; hidden ones still do; objects without states, levers and zones are no occluders', () => {
  assert.deepEqual(occludersOf([door({ gone: true })], src), []);
  assert.equal(occludersOf([door({ hidden: true })], src).length, 1);
  const lever = obj('lever-1', { mech: { kind: 'lever', hinge: [0, 0, 0], axis: 'x', angle: -1 }, state: { v: 'up', from: 'up', since: 0 } });
  const plain = obj('door-hub');
  assert.deepEqual(occludersOf([lever, plain], src), []);
});

test('a piece the geometry has no frame for is no occluder; a drawn shape has its own frame', () => {
  assert.deepEqual(occludersOf([door({ id: 'other' })], src), []);
  const shape = obj('obj00000001', {
    body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [2, 1, 0.2], at: [0, 0, 0], color: '#777777' }] } },
    p: [3, 0, 3],
    mech: { kind: 'states', ms: 1000, states: [{ id: 'up', label: 'Вверх' }, { id: 'down', label: 'Вниз', p: [0, -1, 0], sight: false }] },
    state: { v: 'up', from: 'up', since: 0 },
  });
  const [box] = occludersOf([shape], src);
  assert.ok(box !== undefined);
  assert.ok(near(box.half[0], 1) && near(box.half[2], 0.1));
  assert.ok(near(box.center[0], 3) && near(box.center[2], 3));
  assert.deepEqual(occludersOf([withState(shape, { v: 'down', from: 'up', since: 0 })], src), []);
});

test('splitters: every door in its closed pose, open or broken, and each hiding named state; the list is sorted by id', () => {
  const open = door({ state: stepTo({ v: 'closed', from: 'closed', since: 0 }, 'open', 5) });
  const gate = obj('gate', {
    body: { kind: 'piece' },
    mech: { kind: 'states', ms: 1000, states: [{ id: 'down', label: 'Вниз' }, { id: 'up', label: 'Вверх', p: [0, 3, 0] }, { id: 'gone', label: 'Нет', p: [0, 9, 0], sight: false }] },
    state: { v: 'up', from: 'down', since: 0 },
  });
  const frames = new Map([[DOOR_FRAME.key, DOOR_FRAME], ['gate', { ...DOOR_FRAME, key: 'gate', origin: [0, 0, 0] as Vec3 }]]);
  const list = splittersOf([open, gate], { origin: [0, 0, 0], frames });
  assert.deepEqual(list.map((b) => b.id), ['door-hub', 'gate:down', 'gate:up']);
  assert.deepEqual(list[0].center, [4, 1.1, 2]);
  assert.ok(near(list[2].center[1], 4.1));
});

test('a thing the GM never touched has no record: it stands as built, in the first state its scene file declares', () => {
  const frames = new Map<string, SightFrame>([
    ['door-hub', { ...DOOR_FRAME, mech: { kind: 'door', hinge: [-0.5, 0], angle: Math.PI / 2 } }],
    ['shelf', { key: 'shelf', origin: [0, 0, 0], min: [-1, 0, -0.3], max: [1, 2.5, 0.3], prop: true }],
    ['stool', { key: 'stool', origin: [2, 0, 0], min: [-0.2, 0, -0.2], max: [0.2, 0.5, 0.2] }],
    ['gate', { key: 'gate', origin: [5, 0, 0], min: [-1, 0, -0.1], max: [1, 2, 0.1], mech: { kind: 'states', ms: 1000, states: [{ id: 'up', label: 'Вверх', p: undefined, sight: false }, { id: 'down', label: 'Вниз', p: [0, -2, 0] }] } }],
  ]);
  const untouched = { origin: [0, 0, 0] as Vec3, frames };
  assert.deepEqual(occludersOf([], untouched).map((b) => b.id), ['door-hub', 'shelf']);
  assert.deepEqual(splittersOf([], untouched).map((b) => b.id), ['door-hub', 'gate:down']);
  // once adopted and opened, the record decides; a prop moved by the table hides where it stands, broken it hides nothing
  const opened = door({ state: stepTo({ v: 'closed', from: 'closed', since: 0 }, 'open', 5) });
  const moved = obj('shelf', { p: [3, 0, 0] });
  const boxes = occludersOf([opened, moved], untouched);
  assert.deepEqual(boxes.map((b) => [b.id, b.center[0]]), [['shelf', 3]]);
  assert.deepEqual(occludersOf([obj('shelf', { wreck: { at: 1, hpBefore: null, colors: [], pieces: [] } })], untouched).map((b) => b.id), ['door-hub']);
});

test('a record without states takes its frame\'s, in their first state: a door adopted before the scene declared it still hides', () => {
  const mech: Mech = { kind: 'door', hinge: [-0.5, 0], angle: Math.PI / 2 };
  const frames = new Map<string, SightFrame>([['door-hub', { ...DOOR_FRAME, mech }]]);
  const withMech = { origin: [0, 0, 0] as Vec3, frames };
  // adopted without mech, moved 1 m: it hides where it stands now, and splits the cells there
  const bare = obj('door-hub', { p: [1, 0, 0] });
  assert.deepEqual(occludersOf([bare], withMech).map((b) => [b.id, b.center[0]]), [['door-hub', 5]]);
  assert.deepEqual(splittersOf([bare], withMech).map((b) => [b.id, b.center[0]]), [['door-hub', 5]]);
  // a record with its own states keeps them: opened, it hides nothing
  const opened = door({ state: stepTo({ v: 'closed', from: 'closed', since: 0 }, 'open', 5) });
  assert.deepEqual(occludersOf([opened], withMech), []);
  // a frame without states gives none: a bare record of a stool hides nothing
  assert.deepEqual(occludersOf([obj('door-hub')], src), []);
});
