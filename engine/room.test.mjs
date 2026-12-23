// room() registers its sides and floor as pieces of the scene: keys, frames, openings, the cutaway group, the tags of
// the frames, and the throws that keep keys from moving between rooms.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createBuilder } from './scene.ts';
import { room } from './room.ts';

/** Materials stand-in: one material per name, made when first asked for. */
function materials() {
  const made = {};
  return new Proxy(made, { get: (_t, k) => (made[k] ??= new THREE.MeshStandardMaterial({ name: String(k) })) });
}

function builder(extra = {}) {
  const scene = new THREE.Scene();
  const def = { title: 't', views: [{ id: 'v', label: 'v', position: [0, 5, 5], target: [0, 0, 0] }], build() {}, ...extra };
  const { builder: b, finish } = createBuilder(def, scene, materials());
  return { b, finish, scene };
}

const SQUARE = [[0, 0], [6, 0], [6, 4], [0, 4]];

test('a single room without an id registers its sides and floor under "room"', () => {
  const { b, finish } = builder({ origin: [-3, 0, -2] });
  const r = room(b, {
    outline: SQUARE, height: 3, cut: 1.2, outer: b.m.siding, inner: b.m.plaster, trim: b.m.darkWood, floor: b.m.floor,
    openings: [{ wall: 2, at: 2, width: 1.2, height: 2.2 }, { wall: 2, at: 4.5, width: 1, height: 2, sill: 0.9 }],
  });
  const built = finish();
  assert.deepEqual([...built.pieces.keys()].sort(), ['room-floor', 'room-wall-0', 'room-wall-1', 'room-wall-2', 'room-wall-3']);
  assert.deepEqual(built.pieces.get('room-wall-1'), { def: null, kind: 'wall', level: 'ground' });
  assert.deepEqual(built.pieces.get('room-floor'), { def: null, kind: 'floor', level: 'ground' });
  assert.equal(built.rooms.length, 1);
  const info = built.rooms[0];
  assert.equal(info.id, 'room');
  assert.equal(info.sides.length, 4);
  info.sides.forEach((s, i) => {
    assert.equal(s.key, `room-wall-${i}`);
    assert.equal(s.name, 'Стена');
    assert.equal(s.level, 'ground');
    assert.equal(s.upper, r.walls[i]);
    assert.equal(s.upper, built.walls[i].upper);
    assert.equal(s.height, 3);
    assert.equal(s.cut, 1.2);
    assert.equal(s.t, 0.25);
    assert.equal(s.outer, b.m.siding);
    assert.equal(s.inner, b.m.plaster);
    assert.equal(s.trim, b.m.darkWood);
  });
  // side 1 runs from (6, 0) to (6, 4): its start in local metres, the angle of its length
  const s1 = info.sides[1];
  assert.deepEqual(s1.frame, [6, 0, -1.571]);
  assert.ok(s1.origin.distanceTo(new THREE.Vector3(3, 0, -2)) < 1e-9);
  assert.ok(Math.abs(s1.len - 4) < 1e-9);
  assert.ok(Math.abs(s1.ry + Math.PI / 2) < 1e-9);
  // openings as room() cut them
  assert.deepEqual(info.sides[2].openings.map((o) => [+o.s0.toFixed(6), +o.s1.toFixed(6), o.sill, o.top]), [[1.4, 2.6, 0, 2.2], [4, 5, 0.9, 2]]);
  assert.deepEqual(info.sides[0].openings, []);
  assert.equal(info.floor.key, 'room-floor');
  assert.equal(info.floor.name, 'Пол');
  assert.equal(info.floor.y, 0);
  assert.equal(info.floor.depth, 0.3);
  assert.equal(info.floor.material, b.m.floor);
  assert.deepEqual(info.floor.outline, SQUARE);
});

test('the bands of a side carry its key, the frames their own tags, the floor its key', () => {
  const { b, finish } = builder();
  room(b, {
    outline: SQUARE, height: 3, cut: 1.2, outer: b.m.siding, inner: b.m.plaster, trim: b.m.darkWood, floor: b.m.floor,
    openings: [{ wall: 2, at: 2, width: 1.2, height: 2.2 }, { wall: 2, at: 4.5, width: 1, height: 2, sill: 0.9 }],
  });
  const built = finish();
  const level = built.batches.find((x) => x.level === 'ground' && x.parts.some((p) => p.tag === 'room-floor'));
  assert.ok(level, 'the level batch is listed');
  const tags = new Set(built.batches.flatMap((x) => x.parts.map((p) => p.tag)));
  for (const t of ['room-wall-0', 'room-wall-1', 'room-wall-2', 'room-wall-3', 'room-floor', 'room-wall-2#f0', 'room-wall-2#f1']) {
    assert.ok(tags.has(t), t);
  }
  assert.ok(![...tags].some((t) => t === null || /wall-[013]#f/.test(t)));
  // the upper band of side 2 lives in its own batch, under the same tag, and its parts are listed with the level
  const upper = built.rooms[0].sides[2].upper;
  const own = built.batches.filter((x) => x.parts.some((p) => upper.children.includes(p.mesh)));
  assert.equal(own.length, 1);
  assert.equal(own[0].level, 'ground');
  assert.ok(own[0].parts.every((p) => p.tag === 'room-wall-2' || p.tag.startsWith('room-wall-2#f')));
  // the frame of the door reaches above the cut line: part of it is in the upper band
  assert.ok(own[0].parts.some((p) => p.tag === 'room-wall-2#f0'));
  // the frame of a window is its head, its jambs below and above the cut line and its sill, all under one tag
  const frames = built.batches.flatMap((x) => x.parts).filter((p) => p.tag === 'room-wall-2#f1');
  assert.ok(frames.length >= 3);
});

test('the name of a room names its sides; the level and the height of the floor follow the RoomDef', () => {
  const { b, finish } = builder({ origin: [0, 1, 0], levels: [{ id: 'low', name: 'Низ', y: 0 }, { id: 'up', name: 'Верх', y: 3 }] });
  room(b, { id: 'attic', name: 'Стена чердака', outline: SQUARE, level: 'up', height: 2, outer: b.m.siding, floor: b.m.floor });
  const built = finish();
  const info = built.rooms[0];
  assert.equal(info.id, 'attic');
  assert.ok(info.sides.every((s) => s.name === 'Стена чердака' && s.level === 'up'));
  assert.equal(info.floor.key, 'attic-floor');
  assert.equal(info.floor.y, 4);
  assert.equal(info.sides[0].origin.y, 4);
  assert.equal(built.pieces.get('attic-wall-0').level, 'up');
});

test('a room without a floor registers no floor', () => {
  const { b, finish } = builder();
  room(b, { outline: SQUARE, height: 3, outer: b.m.siding });
  const built = finish();
  assert.equal(built.rooms[0].floor, null);
  assert.ok(!built.pieces.has('room-floor'));
});

test('a second room throws unless both rooms have ids', () => {
  {
    const { b } = builder();
    room(b, { outline: SQUARE, height: 3, outer: b.m.siding });
    assert.throws(() => room(b, { id: 'cellar', outline: SQUARE, height: 3, outer: b.m.siding }), /id/);
  }
  {
    const { b } = builder();
    room(b, { id: 'hall', outline: SQUARE, height: 3, outer: b.m.siding });
    assert.throws(() => room(b, { outline: SQUARE, height: 3, outer: b.m.siding }), /id/);
  }
  {
    const { b, finish } = builder();
    room(b, { id: 'hall', outline: SQUARE, height: 3, outer: b.m.siding, floor: b.m.floor });
    room(b, { id: 'cellar', outline: SQUARE, height: 3, outer: b.m.siding, floor: b.m.floor });
    const built = finish();
    assert.deepEqual(built.rooms.map((r) => r.id), ['hall', 'cellar']);
    assert.ok(built.pieces.has('hall-floor') && built.pieces.has('cellar-wall-3'));
  }
});

test('a room id of 32 characters, an id that fails isId and a key that is taken throw with the key', () => {
  const { b } = builder();
  assert.throws(() => room(b, { id: 'a'.repeat(32), outline: SQUARE, height: 3, outer: b.m.siding }), /a{32}/);
  const ok = builder();
  room(ok.b, { id: 'a'.repeat(31), outline: SQUARE, height: 3, outer: ok.b.m.siding });
  const bad = builder();
  assert.throws(() => room(bad.b, { id: 'Hall', outline: SQUARE, height: 3, outer: bad.b.m.siding }), /Hall/);
  const taken = builder();
  taken.b.object({ id: 'hall-floor', name: 'Ковёр' }, (k) => k.block(1, 0.02, 1, taken.b.m.cloth, 1, 0, 1));
  assert.throws(() => room(taken.b, { id: 'hall', outline: SQUARE, height: 3, outer: taken.b.m.siding, floor: taken.b.m.floor }), /hall-floor/);
});

test('a room inside an object leaves the object its tag', () => {
  const { b, finish } = builder();
  b.object({ id: 'booth', name: 'Будка' }, (k) => {
    k.block(1, 1, 1, b.m.darkWood, 1, 0, 1);
    room(b, { outline: SQUARE, height: 3, outer: b.m.siding });
    k.block(1, 1, 1, b.m.darkWood, 3, 0, 1);
  });
  const built = finish();
  const own = built.batches.flatMap((x) => x.parts).filter((p) => p.tag === 'booth');
  assert.equal(own.length, 2);
});
