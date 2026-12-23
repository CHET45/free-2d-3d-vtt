// The pieces of a scene file: b.object, the registry over the merged batches, lifting, hiding and settling ranges,
// footprints, fits, surfaces and frames of sides and the face pick.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createBuilder } from './scene.ts';
import { room } from './room.ts';
import { createScenePieces, faceOf } from './scene-pieces.ts';

function materials() {
  const made = {};
  return new Proxy(made, { get: (_t, k) => (made[k] ??= new THREE.MeshStandardMaterial({ name: String(k) })) });
}

const wood = new THREE.MeshStandardMaterial({ color: 0x8b5a2b, name: 'wood' });
const stone = new THREE.MeshStandardMaterial({ color: 0x777777, name: 'stone' });
const ORIGIN = [-3, 0, -2];
const SQUARE = [[0, 0], [6, 0], [6, 4], [0, 4]];

function builder(extra = {}) {
  const scene = new THREE.Scene();
  const def = { title: 't', views: [{ id: 'v', label: 'v', position: [0, 5, 5], target: [0, 0, 0] }], build() {}, origin: ORIGIN, ...extra };
  const { builder: b, finish } = createBuilder(def, scene, materials());
  return { b, finish, scene };
}

/** The tavern in small: a room with a door and a window, a bar of three parts, and untagged clutter. */
function tavern({ objects = true, outline = SQUARE, changed } = {}) {
  const { b, finish, scene } = builder();
  room(b, {
    outline, height: 3, cut: 1.2, outer: b.m.siding, inner: b.m.plaster, trim: b.m.darkWood, floor: b.m.floor,
    openings: [{ wall: outline.length - 2, at: 2, width: 1.2, height: 2.2 }, { wall: outline.length - 2, at: 4.5, width: 1, height: 2, sill: 0.9 }],
  });
  const bar = (k) => {
    k.block(1, 1, 0.5, wood, 2, 0, 1.5, 0.5);
    k.cyl(0.2, 0.2, 0.8, stone, 4, 0, 1, 12);
    k.rod(new THREE.Vector3(1, 0.2, 3), new THREE.Vector3(2, 1, 3.5), 0.05, wood, 6);
  };
  if (objects) b.object({ id: 'bar', name: 'Стойка', note: 'Длинная стойка.' }, bar);
  else bar(b.kit());
  const k = b.kit();
  k.block(0.4, 0.4, 0.4, wood, 5, 0, 3);
  k.block(0.3, 0.3, 0.3, stone, 5.1, 0.4, 3);
  k.block(0.4, 0.4, 0.4, wood, 1, 0, 0.5);
  const built = finish();
  scene.updateMatrixWorld(true);
  return { b, built, scene, pieces: createScenePieces(built, changed ? { changed } : undefined) };
}

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const level = (built) => built.levels[0].group;
const meshesOf = (o) => {
  const out = [];
  o.traverse((c) => c.isMesh && out.push(c));
  return out;
};
const partsOf = (built, tag) => built.batches.flatMap((x) => x.parts).filter((p) => p.tag === tag);

function rangeOf(part) {
  const a = part.mesh.geometry.attributes.position.array;
  return a.slice(part.start * 3, (part.start + part.count) * 3);
}

// ── b.object ────────────────────────────────────────────────────────────────

test('b.object throws on a repeated id, an id that fails isId and a nested call', () => {
  const { b, finish } = builder();
  b.object({ id: 'bar', name: 'Стойка' }, (k) => k.block(1, 1, 1, wood, 0, 0, 0));
  assert.throws(() => b.object({ id: 'bar', name: 'Ещё' }, () => {}), /"bar"/);
  assert.throws(() => b.object({ id: 'a'.repeat(41), name: 'Длинное' }, () => {}), /a{41}/);
  assert.throws(() => b.object({ id: 'con', name: 'Устройство' }, () => {}), /"con"/);
  assert.throws(() => b.object({ id: 'Bar2', name: 'Заглавная' }, () => {}), /Bar2/);
  assert.throws(() => b.object({ id: 'outer', name: 'Снаружи' }, () => b.object({ id: 'inner', name: 'Внутри' }, () => {})), /inner/);
  // the nested throw leaves the builder usable and the kit untagged
  b.object({ id: 'after', name: 'После' }, (k) => k.block(1, 1, 1, wood, 2, 0, 0));
  b.kit().block(1, 1, 1, wood, 4, 0, 0);
  const built = finish();
  assert.deepEqual(built.batches.find((x) => x.level === 'ground').parts.map((p) => p.tag), ['bar', 'after', null]);
  assert.deepEqual([...built.pieces.keys()], ['bar', 'outer', 'after']);
});

test('b.object tags the kit of its level for the calls inside it and nothing else', () => {
  const { b, finish } = builder({ levels: [{ id: 'low', name: 'Низ', y: 0 }, { id: 'up', name: 'Верх', y: 3 }] });
  b.kit('up').push(1, 3, 1);
  b.object({ id: 'chest', name: 'Сундук', level: 'up' }, (k) => k.block(1, 0.5, 0.6, wood, 0, 0, 0));
  b.kit('up').pop();
  b.kit('up').block(1, 1, 1, wood, 5, 3, 5);
  const built = finish();
  assert.deepEqual(built.pieces.get('chest'), { def: { id: 'chest', name: 'Сундук', level: 'up' }, kind: 'thing', level: 'up' });
  const up = built.batches.find((x) => x.level === 'up');
  assert.deepEqual(up.parts.map((p) => p.tag), ['chest', null]);
  // at whatever transform the kit has now
  assert.ok(near(up.parts[0].box.min.y, 3) && near(up.parts[0].box.min.x, 0.5));
});

test('a scene with objects builds the meshes the same calls build without them', () => {
  const a = tavern({ objects: true });
  const b = tavern({ objects: false });
  const dump = (built) => [level(built), built.roof, built.scenery, ...built.walls.map((w) => w.upper)].map((g) => meshesOf(g).map((m) => ({
    name: m.parent.name, material: m.material.name, position: Array.from((m.geometry.index ? m.geometry.toNonIndexed() : m.geometry).attributes.position.array),
  })));
  assert.deepEqual(dump(a.built), dump(b.built));
  assert.equal(meshesOf(level(a.built)).length, meshesOf(level(b.built)).length);
  // the scenery is listed under level null
  assert.ok(a.built.batches.some((x) => x.level === null));
});

// ── the registry ────────────────────────────────────────────────────────────

test('list, get and rooms name the things, sides and floors with their defs', () => {
  const { built, pieces } = tavern();
  const keys = pieces.list().map((p) => p.key).sort();
  assert.deepEqual(keys, ['bar', 'room-floor', 'room-wall-0', 'room-wall-1', 'room-wall-2', 'room-wall-3']);
  assert.deepEqual(pieces.get('bar').def, { name: 'Стойка', note: 'Длинная стойка.', solid: true, walk: false });
  assert.equal(pieces.get('bar').kind, 'thing');
  assert.equal(pieces.get('bar').level, 'ground');
  assert.deepEqual(pieces.get('room-wall-1').def, { name: 'Стена', note: '', solid: true, walk: false });
  assert.equal(pieces.get('room-wall-1').kind, 'wall');
  assert.equal(pieces.get('room-floor').kind, 'floor');
  assert.equal(pieces.get('room-floor').def.name, 'Пол');
  assert.equal(pieces.get('nothing'), undefined);
  assert.equal(pieces.rooms(), built.rooms);
});

test('a piece has its world box, its pivot and one part per kit call with colour and footprint', () => {
  const { built, pieces } = tavern();
  const bar = pieces.get('bar');
  const own = partsOf(built, 'bar');
  const world = new THREE.Box3();
  for (const p of own) world.union(p.box.clone().translate(new THREE.Vector3(...ORIGIN)));
  assert.ok(bar.box.min.distanceTo(world.min) < 1e-9 && bar.box.max.distanceTo(world.max) < 1e-9);
  assert.ok(bar.pivot.distanceTo(new THREE.Vector3((world.min.x + world.max.x) / 2, world.min.y, (world.min.z + world.max.z) / 2)) < 1e-9);
  assert.equal(bar.parts.length, 3);
  assert.deepEqual(bar.parts.map((p) => p.color), ['#8b5a2b', '#777777', '#8b5a2b']);
  // a box turned about the upright axis keeps its turn
  const [box, disc, rod] = bar.parts.map((p) => p.foot);
  assert.equal(box.kind, 'box');
  assert.ok(near(box.c[0], -1) && near(box.c[1], -0.5) && near(box.half[0], 0.5) && near(box.half[1], 0.25) && near(box.ry, 0.5));
  assert.ok(near(box.y0, 0) && near(box.y1, 1));
  // a kit cylinder is a disc
  assert.equal(disc.kind, 'disc');
  assert.ok(near(disc.c[0], 1) && near(disc.c[1], -1) && near(disc.r, 0.2) && near(disc.y0, 0) && near(disc.y1, 0.8));
  // a rod is tilted: the box of its vertices in the world's axes
  const rb = bar.parts[2].box;
  assert.equal(rod.kind, 'box');
  assert.equal(rod.ry, 0);
  assert.ok(near(rod.c[0], (rb.min.x + rb.max.x) / 2) && near(rod.c[1], (rb.min.z + rb.max.z) / 2));
  assert.ok(near(rod.half[0], (rb.max.x - rb.min.x) / 2) && near(rod.half[1], (rb.max.z - rb.min.z) / 2));
  assert.ok(near(rod.y0, rb.min.y) && near(rod.y1, rb.max.y));
});

test('a kit cylinder with an odd number of segments is a disc on its axis with its full radius', () => {
  const { b, finish, scene } = builder();
  b.object({ id: 'barrel', name: 'Бочка' }, (k) => {
    k.push(1, 0, 2, 0.7);
    k.cyl(0.35, 0.35, 0.9, wood, 0.5, 0.1, 0, 7);
    k.cyl(0.2, 0.3, 0.5, stone, -0.5, 0, 0.4, 5);
    k.pop();
  });
  const built = finish();
  scene.updateMatrixWorld(true);
  const [big, cone] = createScenePieces(built).get('barrel').parts.map((p) => p.foot);
  const at = (x, z) => {
    const v = new THREE.Vector3(x, 0, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.7);
    return [1 + v.x + ORIGIN[0], 2 + v.z + ORIGIN[2]];
  };
  assert.equal(big.kind, 'disc');
  const c = at(0.5, 0);
  assert.ok(near(big.c[0], c[0]) && near(big.c[1], c[1]) && near(big.r, 0.35));
  assert.ok(near(big.y0, 0.1) && near(big.y1, 1));
  assert.equal(cone.kind, 'disc');
  const d = at(-0.5, 0.4);
  assert.ok(near(cone.c[0], d[0]) && near(cone.c[1], d[1]) && near(cone.r, 0.3));
});

// ── lift, hide, settle ──────────────────────────────────────────────────────

test('lift copies the piece, writes its ranges to their first vertex and keeps everything else and the bounds', () => {
  const { built, pieces } = tavern();
  const own = partsOf(built, 'bar');
  const meshes = [...new Set(own.map((p) => p.mesh))];
  const before = new Map(meshes.map((m) => [m, Float32Array.from(m.geometry.attributes.position.array)]));
  const spheres = new Map(meshes.map((m) => [m, m.geometry.boundingSphere.clone()]));
  const boxes = new Map(meshes.map((m) => [m, new THREE.Box3().setFromBufferAttribute(m.geometry.attributes.position)]));
  const copied = own.map((p) => rangeOf(p));

  const lifted = pieces.lift('bar');
  assert.ok(lifted);
  assert.equal(lifted.upper, null);
  assert.equal(lifted.group.name, 'piece-bar');
  assert.equal(lifted.group.parent, level(built));
  assert.equal(pieces.state('bar'), 'lifted');
  assert.equal(pieces.lift('bar'), lifted);
  // the origin of the group is the pivot, in the level's frame
  const pivotLocal = pieces.get('bar').pivot.clone().sub(new THREE.Vector3(...ORIGIN));
  assert.ok(lifted.group.position.distanceTo(pivotLocal) < 1e-9);
  // the copies hold the same points, the same materials
  const got = meshesOf(lifted.group);
  assert.deepEqual(got.map((m) => m.material.name).sort(), ['stone', 'wood']);
  const points = got.flatMap((m) => {
    const a = m.geometry.attributes.position.array;
    const out = [];
    for (let i = 0; i < a.length; i += 3) out.push([a[i] + pivotLocal.x, a[i + 1] + pivotLocal.y, a[i + 2] + pivotLocal.z].map((v) => v.toFixed(5)).join());
    return out;
  }).sort();
  const want = copied.flatMap((a) => {
    const out = [];
    for (let i = 0; i < a.length; i += 3) out.push([a[i], a[i + 1], a[i + 2]].map((v) => v.toFixed(5)).join());
    return out;
  }).sort();
  assert.deepEqual(points, want);
  // the merged ranges are degenerate at their own first vertex; every other vertex is as it was
  for (const m of meshes) {
    const a = m.geometry.attributes.position.array;
    const old = before.get(m);
    const mine = own.filter((p) => p.mesh === m);
    for (let v = 0; v < a.length / 3; v++) {
      const part = mine.find((p) => v >= p.start && v < p.start + p.count);
      for (let c = 0; c < 3; c++) assert.equal(a[v * 3 + c], part ? old[part.start * 3 + c] : old[v * 3 + c]);
    }
    assert.ok(m.geometry.boundingSphere.equals(spheres.get(m)));
    assert.ok(boxes.get(m).containsBox(new THREE.Box3().setFromBufferAttribute(m.geometry.attributes.position)));
  }

  pieces.settle('bar');
  assert.equal(pieces.state('bar'), 'merged');
  assert.equal(lifted.group.parent, null);
  for (const m of meshes) assert.deepEqual(new Uint8Array(m.geometry.attributes.position.array.buffer), new Uint8Array(before.get(m).buffer));
});

test('hide writes the ranges without a group; settle puts them back', () => {
  const { built, pieces } = tavern();
  const own = partsOf(built, 'bar');
  const copies = own.map((p) => Float32Array.from(rangeOf(p)));
  const children = level(built).children.length;
  pieces.hide('bar');
  assert.equal(pieces.state('bar'), 'hidden');
  assert.equal(level(built).children.length, children);
  for (const p of own) {
    const a = rangeOf(p);
    for (let i = 3; i < a.length; i++) assert.equal(a[i], a[i % 3]);
  }
  // lifted from hidden, then hidden again: the group goes away, the ranges stay written
  const lifted = pieces.lift('bar');
  assert.equal(pieces.state('bar'), 'lifted');
  pieces.hide('bar');
  assert.equal(lifted.group.parent, null);
  pieces.settle('bar');
  own.forEach((p, i) => assert.deepEqual(rangeOf(p), copies[i]));
  assert.equal(pieces.state('bar'), 'merged');
  assert.equal(pieces.state('nothing'), 'merged');
  assert.equal(pieces.lift('nothing'), null);
});

test("every change of the merged meshes is told, so the scene's shadow map is drawn again; a call that changes nothing is not", () => {
  let told = 0;
  const { pieces } = tavern({ changed: () => told++ });
  const step = (fn) => {
    const was = told;
    fn();
    return told - was;
  };
  assert.equal(step(() => pieces.settle('bar')), 0, 'settling a merged piece changes nothing');
  assert.ok(step(() => pieces.lift('bar')) > 0, 'a lift takes the piece out of the merged mesh');
  assert.equal(step(() => pieces.lift('bar')), 0);
  assert.equal(step(() => pieces.hide('bar')), 0, 'lifted to hidden: the ranges stay written');
  // the end of a move or a mechanism: the piece goes back into the merged mesh, whose map was drawn without it
  assert.ok(step(() => pieces.settle('bar')) > 0, 'settle puts the piece back into the merged mesh');
  assert.ok(step(() => pieces.hide('bar')) > 0);
  assert.ok(step(() => pieces.settle('bar')) > 0);
  const side = 'room-wall-2';
  assert.ok(step(() => pieces.showFrame(side, 0, false)) > 0, 'a frame hidden');
  assert.ok(step(() => pieces.showFrame(side, 0, true)) > 0, 'a frame shown again');
  assert.ok(step(() => pieces.setSurface(side, { lower: null, upper: null })) > 0, 'a surface drawn from other meshes');
  assert.ok(step(() => pieces.setSurface(side, null)) > 0, 'a surface as built again');
  assert.equal(step(() => pieces.setSurface(side, null)), 0);
});

test('a ray that hit the piece in the merged mesh misses it after lift and hits the group', () => {
  const { built, pieces, scene } = tavern();
  const ray = new THREE.Raycaster(new THREE.Vector3(-1, 5, -0.5), new THREE.Vector3(0, -1, 0));
  const first = ray.intersectObject(level(built), true)[0];
  assert.ok(first.object.isMesh);
  assert.equal(pieces.pieceAt(first.object, first.faceIndex), 'bar');
  assert.ok(near(first.point.y, 1));
  const lifted = pieces.lift('bar');
  scene.updateMatrixWorld(true);
  const after = ray.intersectObject(level(built), true)[0];
  let p = after.object;
  while (p && p !== lifted.group) p = p.parent;
  assert.equal(p, lifted.group);
  assert.ok(near(after.point.y, 1));
  assert.equal(pieces.pieceAt(after.object, after.faceIndex), null);
  assert.ok(ray.intersectObject(first.object, false).every((h) => pieces.pieceAt(h.object, h.faceIndex) !== 'bar'));
});

test('a side lifts as two groups, the second inside its upper; switching that off hides the upper band', () => {
  const { built, pieces, scene } = tavern();
  const side = built.rooms[0].sides[2];
  const lifted = pieces.lift('room-wall-2');
  assert.ok(lifted.upper);
  assert.equal(lifted.group.parent, level(built));
  assert.equal(lifted.upper.parent, side.upper);
  assert.ok(meshesOf(lifted.group).length > 0 && meshesOf(lifted.upper).length > 0);
  // the merged upper band of the side is written away
  for (const p of built.batches.flatMap((x) => x.parts).filter((q) => q.mesh.parent === side.upper)) {
    const a = rangeOf(p);
    for (let i = 3; i < a.length; i++) assert.equal(a[i], a[i % 3]);
  }
  const drawn = () => {
    const out = new Set();
    scene.traverseVisible((o) => o.isMesh && out.add(o));
    return out;
  };
  side.upper.visible = false;
  const seen = drawn();
  assert.ok(meshesOf(lifted.upper).every((m) => !seen.has(m)));
  assert.ok(meshesOf(lifted.group).every((m) => seen.has(m)));
  side.upper.visible = true;
  assert.ok(meshesOf(lifted.upper).every((m) => drawn().has(m)));
  pieces.settle('room-wall-2');
  assert.equal(lifted.upper.parent, null);
  assert.equal(lifted.group.parent, null);
});

test('triangles answers the points of one part as built, in world metres, even while it is lifted', () => {
  const { built, pieces } = tavern();
  const own = partsOf(built, 'bar');
  const disc = pieces.get('bar').parts[1];
  const part = own.find((p) => p.mesh.material === stone);
  const want = Array.from(rangeOf(part)).map((v, i) => v + ORIGIN[i % 3]);
  pieces.hide('bar');
  const tri = pieces.triangles('bar', 1);
  assert.ok(tri instanceof Float32Array);
  assert.equal(tri.length, part.count * 3);
  tri.forEach((v, i) => assert.ok(near(v, want[i], 1e-5)));
  assert.ok(disc.box.containsPoint(new THREE.Vector3(tri[0], tri[1], tri[2])));
  assert.equal(pieces.triangles('nothing', 0).length, 0);
  assert.equal(pieces.triangles('bar', 7).length, 0);
});

// ── sides and floors ────────────────────────────────────────────────────────

test('fits: true without a frame, true for the side\'s own frame, false after a vertex was added before it', () => {
  const a = tavern();
  const frame = a.built.rooms[0].sides[2].frame;
  assert.equal(a.pieces.fits('room-wall-2', { kind: 'piece' }), true);
  assert.equal(a.pieces.fits('bar', { kind: 'piece' }), true);
  assert.equal(a.pieces.fits('room-wall-2', { kind: 'piece', frame }), true);
  assert.equal(a.pieces.fits('room-wall-2', { kind: 'piece', frame: [frame[0] + 0.04, frame[1], frame[2] + 0.009] }), true);
  assert.equal(a.pieces.fits('room-wall-2', { kind: 'piece', frame: [frame[0] + 0.06, frame[1], frame[2]] }), false);
  assert.equal(a.pieces.fits('room-wall-2', { kind: 'piece', frame: [frame[0], frame[1], frame[2] + 0.02] }), false);
  assert.equal(a.pieces.fits('nothing', { kind: 'piece' }), false);
  // a vertex in the middle of the back side: what was side 2 is side 3 now, and side 2 stands elsewhere
  const b = tavern({ outline: [[0, 0], [3, 0], [6, 0], [6, 4], [0, 4]] });
  assert.equal(b.pieces.fits('room-wall-2', { kind: 'piece', frame }), false);
  assert.equal(b.pieces.fits('room-wall-3', { kind: 'piece', frame }), true);
});

test('setSurface hides the side\'s own ranges, puts upper into the cutaway group, and null restores', () => {
  const { built, pieces } = tavern();
  const side = built.rooms[0].sides[2];
  const own = partsOf(built, 'room-wall-2');
  const frame = partsOf(built, 'room-wall-2#f0');
  const copies = own.map((p) => Float32Array.from(rangeOf(p)));
  const frameCopies = frame.map((p) => Float32Array.from(rangeOf(p)));
  const lower = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), stone);
  const upper = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), stone);
  pieces.setSurface('room-wall-2', { lower, upper });
  assert.equal(upper.parent, side.upper);
  assert.equal(lower.parent, level(built));
  for (const p of own) {
    const a = rangeOf(p);
    for (let i = 3; i < a.length; i++) assert.equal(a[i], a[i % 3]);
  }
  // the frames stay as built
  frame.forEach((p, i) => assert.deepEqual(rangeOf(p), frameCopies[i]));
  pieces.setSurface('room-wall-2', null);
  assert.equal(upper.parent, null);
  assert.equal(lower.parent, null);
  own.forEach((p, i) => assert.deepEqual(rangeOf(p), copies[i]));
  // a floor takes its lower mesh under the level
  const slab = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), stone);
  pieces.setSurface('room-floor', { lower: slab, upper: null });
  assert.equal(slab.parent, level(built));
  pieces.setSurface('room-floor', null);
  assert.equal(slab.parent, null);
});

test('showFrame hides and shows the frame of one opening', () => {
  const { built, pieces } = tavern();
  const frame = partsOf(built, 'room-wall-2#f1');
  const other = partsOf(built, 'room-wall-2#f0');
  const copies = frame.map((p) => Float32Array.from(rangeOf(p)));
  const otherCopies = other.map((p) => Float32Array.from(rangeOf(p)));
  pieces.showFrame('room-wall-2', 1, false);
  for (const p of frame) {
    const a = rangeOf(p);
    for (let i = 3; i < a.length; i++) assert.equal(a[i], a[i % 3]);
  }
  other.forEach((p, i) => assert.deepEqual(rangeOf(p), otherCopies[i]));
  // a lifted side keeps the hidden frame hidden in its copy, and settling leaves the frame hidden
  const lifted = pieces.lift('room-wall-2');
  const frames = [...meshesOf(lifted.group), ...meshesOf(lifted.upper)].filter((m) => m.name === 'frame-1');
  assert.ok(frames.length > 0 && frames.every((m) => !m.visible));
  pieces.showFrame('room-wall-2', 1, true);
  assert.ok(frames.every((m) => m.visible));
  pieces.showFrame('room-wall-2', 1, false);
  pieces.settle('room-wall-2');
  for (const p of frame) {
    const a = rangeOf(p);
    for (let i = 3; i < a.length; i++) assert.equal(a[i], a[i % 3]);
  }
  pieces.showFrame('room-wall-2', 1, true);
  frame.forEach((p, i) => assert.deepEqual(rangeOf(p), copies[i]));
});

test('surfaceAt names the side or the floor that holds a point', () => {
  const { pieces } = tavern();
  const w = (x, y, z) => new THREE.Vector3(x + ORIGIN[0], y + ORIGIN[1], z + ORIGIN[2]);
  // inner face of the back side (z = 0 .. 0.02 inside the room)
  assert.equal(pieces.surfaceAt(w(3, 2, 0.02)), 'room-wall-0');
  // outer face of the right side
  assert.equal(pieces.surfaceAt(w(6.25, 1, 2)), 'room-wall-1');
  // floor top
  assert.equal(pieces.surfaceAt(w(3, 0, 2)), 'room-floor');
  // the bar, the air, the doorway
  assert.equal(pieces.surfaceAt(w(2, 1, 1.5)), null);
  assert.equal(pieces.surfaceAt(w(3, 2, 2)), null);
  assert.equal(pieces.surfaceAt(w(4, 1, 4.1)), null);
  assert.equal(pieces.surfaceAt(w(3, 0.5, 4)), 'room-wall-2');
});

// ── picks ────────────────────────────────────────────────────────

test('pieceAt answers a thing, never a side or untagged geometry', () => {
  const { built, pieces } = tavern();
  const all = built.batches.flatMap((x) => x.parts);
  const bar = all.find((p) => p.tag === 'bar');
  assert.equal(pieces.pieceAt(bar.mesh, bar.faceStart + 1), 'bar');
  const wall = all.find((p) => p.tag === 'room-wall-0');
  assert.equal(pieces.pieceAt(wall.mesh, wall.faceStart), null);
  const loose = all.find((p) => p.tag === null && p.mesh.parent?.name?.startsWith('level-'));
  assert.equal(pieces.pieceAt(loose.mesh, loose.faceStart), null);
  assert.equal(pieces.pieceAt(new THREE.Object3D(), 0), null);
});

test('faceOf answers the point, a unit world normal, the mesh and the index of the face', () => {
  const g = new THREE.Group();
  g.position.set(1, 0, 0);
  g.rotation.set(0, 0, Math.PI / 2);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), wood);
  m.scale.set(3, 3, 3);
  g.add(m);
  g.updateMatrixWorld(true);
  const hit = new THREE.Raycaster(new THREE.Vector3(1, 0, 5), new THREE.Vector3(0, 0, -1)).intersectObject(g, true)[0];
  const face = faceOf(hit);
  assert.equal(face.object, m);
  assert.equal(face.faceIndex, hit.faceIndex);
  assert.ok(face.point.distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-9);
  assert.ok(near(face.normal.length(), 1));
  assert.ok(face.normal.distanceTo(new THREE.Vector3(0, 0, 1)) < 1e-9);
  assert.notEqual(face.point, hit.point);
  assert.equal(faceOf({ ...hit, face: null }), null);
});

test('a door, a lever and named states declared on b.object reach the piece in its own frame, angles in radians', () => {
  const { b, finish, scene } = builder();
  b.object({ id: 'door', name: 'Дверь', door: { hinge: [1.5, 1] } }, (k) => k.block(1, 2, 0.1, wood, 2, 0, 1));
  b.object({ id: 'lever', name: 'Рычаг', lever: { hinge: [5, 1, 1], angle: 45, axis: 'z', target: 'door' } }, (k) => k.block(0.1, 0.5, 0.1, wood, 5, 1, 1));
  b.object({ id: 'gate', name: 'Ворота', states: [{ id: 'down', label: 'Опустить' }, { id: 'up', label: 'Поднять', p: [0, 2.5, 0], solid: false }], ms: 1500 },
    (k) => k.block(2, 2, 0.2, stone, 8, 0, 1));
  b.object({ id: 'crate', name: 'Ящик' }, (k) => k.block(0.5, 0.5, 0.5, wood, 9, 0, 3));
  const built = finish();
  scene.updateMatrixWorld(true);
  const pieces = createScenePieces(built);
  const door = pieces.get('door');
  assert.deepEqual(door.def.mech, { kind: 'door', hinge: [-0.5, 0], angle: 1.571 });
  const lever = pieces.get('lever').def.mech;
  assert.equal(lever.kind, 'lever');
  assert.deepEqual([lever.axis, lever.angle, lever.link], ['z', 0.785, { target: 'door', down: 'open', up: 'closed' }]);
  assert.ok(near(lever.hinge[1], 1 - pieces.get('lever').pivot.y + ORIGIN[1], 1e-3));
  assert.deepEqual(pieces.get('gate').def.mech, {
    kind: 'states', ms: 1500, states: [{ id: 'down', label: 'Опустить' }, { id: 'up', label: 'Поднять', p: [0, 2.5, 0], solid: false }],
  });
  assert.equal(pieces.get('crate').def.mech, undefined);
});

test('b.object refuses a declaration the table would refuse', () => {
  const { b } = builder();
  const build = (k) => k.block(1, 1, 1, wood, 0, 0, 0);
  assert.throws(() => b.object({ id: 'a', name: 'А', door: { hinge: [0, 0] }, lever: { hinge: [0, 0, 0] } }, build), /one of door, lever and states/);
  assert.throws(() => b.object({ id: 'b', name: 'Б', states: [{ id: 'x', label: 'X' }] }, build), /2 to 8/);
  assert.throws(() => b.object({ id: 'f', name: 'Е', door: { hinge: [0, 0], angle: 0 } }, build), /cannot be 0/);
  assert.throws(() => b.object({ id: 'g', name: 'Ж', lever: { hinge: [0, 0, 0], angle: 360 } }, build), /cannot be 0/);
  assert.throws(() => b.object({ id: 'c', name: 'В', states: [{ id: 'x', label: 'X', p: [0, 1, 0] }, { id: 'y', label: 'Y' }] }, build), /first state/);
  assert.throws(() => b.object({ id: 'd', name: 'Г', states: [{ id: 'X Y', label: 'X' }, { id: 'y', label: 'Y' }] }, build), /state id/);
  assert.throws(() => b.object({ id: 'e', name: 'Д', states: [{ id: 'x', label: 'X' }, { id: 'x', label: 'Y' }] }, build), /twice/);
});

test('behaviours declared on b.object reach the piece as read; a piece without them has none', () => {
  const { b, finish, scene } = builder();
  b.object({ id: 'crate', name: 'Ящик', traits: { portable: {}, control: { who: 'party', may: ['move', 'carry'] } } }, (k) => k.block(0.5, 0.5, 0.5, wood, 9, 0, 3));
  b.object({ id: 'desk', name: 'Парта' }, (k) => k.block(1, 0.8, 0.6, wood, 2, 0, 2));
  const built = finish();
  scene.updateMatrixWorld(true);
  const pieces = createScenePieces(built);
  assert.deepEqual(pieces.get('crate').def.traits, { portable: {}, control: { who: 'party', may: ['move', 'carry'] } });
  assert.equal(pieces.get('desk').def.traits, undefined);
});

test('b.object refuses an unknown behaviour, one that does not read, and a secret one with where it belongs', () => {
  const { b } = builder();
  const build = (k) => k.block(1, 1, 1, wood, 0, 0, 0);
  assert.throws(() => b.object({ id: 'a', name: 'А', traits: { flying: {} } }, build), /Object "a": .*flying/);
  assert.throws(() => b.object({ id: 'b', name: 'Б', traits: { control: { who: 'party', may: [] } } }, build), /Object "b": .*control/);
  // the GM's own: scene.ts reaches the players' bundle
  assert.throws(() => b.object({ id: 'c', name: 'В', traits: { container: { inside: 'Тридцать монет' } } }, build), /Object "c": .*container.*g\.sheet/);
  assert.throws(() => b.object({ id: 'd', name: 'Г', traits: { trap: { armed: true, note: 'Игла' } } }, build), /Object "d": .*trap.*g\.sheet/);
});

test('stops declared on b.object reach the piece as displacements in metres and turns in radians; bad ones are refused', () => {
  const { b, finish, scene } = builder();
  b.object({ id: 'platform', name: 'Платформа', stops: [{ id: 'north', label: 'Север', p: [0, 0, -4.8768] }, { id: 'south', label: 'Юг' }, { id: 'turned', label: 'Повёрнута', ry: 90 }] },
    (k) => k.block(4, 0.2, 4, wood, 10, 0, 10));
  const built = finish();
  scene.updateMatrixWorld(true);
  const pieces = createScenePieces(built);
  assert.deepEqual(pieces.get('platform').def.stops, [
    { id: 'north', label: 'Север', p: [0, 0, -4.877], ry: 0 },
    { id: 'south', label: 'Юг', p: [0, 0, 0], ry: 0 },
    { id: 'turned', label: 'Повёрнута', p: [0, 0, 0], ry: 1.571 },
  ]);
  const { b: b2 } = builder();
  const build = (k) => k.block(1, 1, 1, wood, 0, 0, 0);
  assert.throws(() => b2.object({ id: 'a', name: 'А', stops: [{ id: 'x', label: 'X' }] }, build), /2 to 8 stops/);
  assert.throws(() => b2.object({ id: 'b', name: 'Б', stops: [{ id: 'x', label: 'X' }, { id: 'x', label: 'Y' }] }, build), /twice/);
  assert.throws(() => b2.object({ id: 'c', name: 'В', stops: [{ id: 'Север', label: 'X' }, { id: 'y', label: 'Y' }] }, build), /stop id/);
  assert.throws(() => b2.object({ id: 'd', name: 'Г', stops: [{ id: 'x', label: '' }, { id: 'y', label: 'Y' }] }, build), /label/);
});

test('ambient loops are decorative; one that moves a caster says so, and extra lights are collected', () => {
  const { b, finish } = builder();
  const lamp = new THREE.PointLight();
  b.animate(() => {});
  b.extraLight(lamp);
  const quiet = finish();
  assert.equal(quiet.tickers.length, 1);
  assert.equal(quiet.tickerShadows, false, 'by default a loop moves no caster');
  assert.deepEqual(quiet.extraLights, [lamp]);
  const second = builder();
  second.b.animate(() => {});
  second.b.animate(() => {}, { shadows: true });
  assert.equal(second.finish().tickerShadows, true);
});
