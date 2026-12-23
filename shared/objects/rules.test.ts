import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS } from '../limits.ts';
import type { Id, ObjectBody, ObjectsFile, Piece, SceneObject, UndoStep } from '../model.ts';
import { hpOf } from './legacy.ts';
import type { ObjectInit, ObjectPatch, WreckInit } from '../protocol.ts';
import { undoStepBytes } from '../stable-json.ts';
import {
  addObjects, breakObject, dropPending, isPristine, mendObject, patchObject, plural, record, redo, removeObjects,
  resetObjects, restoreObjects, restPieces, stateOf, sweepWrecks, tickRounds, undo, wearOf,
} from './rules.ts';
import { fromLegacy, legacyOf } from './v1-kit.ts';
import type { LegacyObject } from './v1-kit.ts';

// Every shape here is valid, so the tests hold against the lenient seed of shapes.ts and against its strict successor.
const BOX: ObjectBody = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#886644' }] } };
const MODEL: ObjectBody = { kind: 'shape', shape: { kind: 'model', asset: '0123456789abcdef0123.glb', yaw: 0, height: 1.8, color: '#888888' } };
const prism = (axis: 'y' | 'z', h: number): ObjectBody => ({
  kind: 'shape', shape: { kind: 'prism', axis, outline: [[0, 0], [2, 0], [2, 1], [0, 1]], h, color: '#cccccc' },
});
const WALL = prism('z', 0.2);
const LOOK = { body: 'haze', pattern: 'flames', fill: 0.5, edge: 0.8, motion: 'drift' } as const;
const ZONE: ObjectBody = { kind: 'zone', area: { shape: 'circle', r: 1.5 }, h: 2, look: { ...LOOK }, color: '#ff6600' };
const PIECE_BODY: ObjectBody = { kind: 'piece' };
/** Another thing of the scene file, without a frame. */
const THING: ObjectBody = { kind: 'piece' };

const empty = (): ObjectsFile => ({ scene: 'example', block: true, seq: 0, objects: [], undo: [], redo: [] });

/** A record of version 2, given in the old fields (shared/objects/legacy.ts). */
function obj(id: Id, body: ObjectBody, extra: Partial<LegacyObject> = {}): SceneObject {
  const scene = body.kind === 'piece';
  return fromLegacy({
    id, body, tpl: null, base: scene ? { name: `Имя ${id}`, note: '', solid: true, walk: false } : null,
    name: `Имя ${id}`, note: '', gmNotes: '', p: [0, 0, 0], ry: 0, s: 1, hidden: false, gone: false,
    solid: body.kind !== 'zone', walk: false, hp: 0, hpMax: 0, tough: 0, shatter: false, aura: null, wreck: null,
    rounds: null, by: '', ability: null, cast: null, since: 0, ...extra,
  });
}

const withObjects = (...objects: SceneObject[]): ObjectsFile => ({ ...empty(), objects });
/** The record in the old fields, for the assertions. */
const find = (f: ObjectsFile, id: Id): LegacyObject => legacyOf(f.objects.find((o) => o.id === id) as SceneObject);
const rec = (f: ObjectsFile, id: Id) => f.objects.find((o) => o.id === id) as SceneObject;

function cube(c = 0): Piece {
  return { c, o: [1, 0, 1], v: [0, 0, 0, 100, 0, 0, 0, 100, 0, 0, 0, 100], f: [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]], p: [1, 0, 1], q: [0, 0, 0, 1] };
}
const wreckOf = (n: number): WreckInit => ({ colors: ['#886644'], pieces: Array.from({ length: n }, () => cube()) });

function ok<T>(v: T | string): T {
  assert.equal(typeof v, 'object', `expected a file, got ${String(v)}`);
  return v as T;
}

// ── States ───────────────────────────────────────────────────────────────────

test('wearOf at every edge', () => {
  const table: Array<[number, number, 0 | 1 | 2]> = [
    [5, 0, 0], [-1, 0, 0], [3, -2, 0], [10, 10, 0], [11, 10, 0], [6, 10, 1], [9, 10, 1], [5, 10, 2], [0, 10, 2], [-3, 10, 2], [3, 5, 1], [2, 5, 2],
  ];
  for (const [hp, hpMax, wear] of table) assert.equal(wearOf(hp, hpMax), wear, `${hp}/${hpMax}`);
});

test('stateOf: destroyed with a wreck whatever the hit points, else by the wear', () => {
  const wreck = { at: 1, hpBefore: 4, colors: [], pieces: [] };
  assert.equal(stateOf(obj('s', BOX, { hp: 10, hpMax: 10, wreck })), 'destroyed');
  assert.equal(stateOf(obj('s', BOX, { hp: 0, hpMax: 0, wreck })), 'destroyed');
  assert.equal(stateOf(obj('s', BOX, { hp: 6, hpMax: 10, wreck: null })), 'damaged');
  assert.equal(stateOf(obj('s', BOX, { hp: 0, hpMax: 10, wreck: null })), 'damaged');
  assert.equal(stateOf(obj('s', BOX, { hp: 10, hpMax: 10, wreck: null })), 'intact');
  assert.equal(stateOf(obj('s', BOX, { hp: 0, hpMax: 0, wreck: null })), 'intact');
});

// ── Adding ───────────────────────────────────────────────────────────────────

test('addObjects fills the defaults of 3.3 and stamps since', () => {
  const f = ok(addObjects(empty(), [{ body: BOX, name: 'Шкафчик', p: [1, 0, 2], traits: { hp: { cur: 8, max: 8, tough: 0, at0: 'break' } } }], ['a1'], 500));
  assert.deepEqual(f.objects, [{
    id: 'a1', body: BOX, tpl: null, base: null, name: 'Шкафчик', note: '', gmNotes: '', p: [1, 0, 2], ry: 0, s: 1, hidden: false, gone: false,
    solid: true, walk: false, since: 500, wreck: null, traits: { hp: { cur: 8, max: 8, tough: 0, at0: 'break' } },
  }]);
  assert.equal(f.seq, 0, 'a transition does not journal');
  const zone = ok(addObjects(empty(), [{ body: ZONE, name: 'Огонь', p: [0, 0, 0], traits: { lasting: { left: 3, of: 3 } } }], ['z1'], 1));
  assert.deepEqual([find(zone, 'z1').solid, find(zone, 'z1').walk, find(zone, 'z1').rounds, find(zone, 'z1').shatter], [false, false, { left: 3, of: 3 }, false]);
  const given = ok(addObjects(empty(), [{ body: BOX, name: 'Ящик', p: [0, 0, 0], traits: { hp: { cur: 3, max: 8, tough: 0, at0: 'stay' } }, tpl: 'crate' }], ['b'], 1));
  assert.deepEqual([find(given, 'b').hp, find(given, 'b').shatter, find(given, 'b').rounds, find(given, 'b').tpl], [3, false, null, 'crate']);
});

test('a low prism of axis y is a platform; a high one and an upright one stop figurines', () => {
  const f = ok(addObjects(empty(), [
    { body: prism('y', 0.5), name: 'Помост', p: [0, 0, 0] },
    { body: prism('y', 0.6), name: 'Стол', p: [0, 0, 0] },
    { body: prism('z', 0.2), name: 'Стена', p: [0, 0, 0] },
    { body: prism('y', 0.5), name: 'Плита', p: [0, 0, 0], solid: true, walk: false },
  ], ['a', 'b', 'c', 'd'], 1));
  assert.deepEqual(f.objects.map((o) => [o.solid, o.walk]), [[false, true], [true, false], [true, false], [true, false]]);
});

test('addObjects: a piece takes its own id, others the next of ids; base for a piece only', () => {
  const items: ObjectInit[] = [
    { body: BOX, name: 'Ящик', p: [0, 0, 0] },
    { id: 'locker-3', body: PIECE_BODY, name: 'Шкафчик 3', note: 'Помятый', p: [0, 0, 0], solid: false },
  ];
  const f = ok(addObjects(empty(), items, ['n1'], 7));
  assert.deepEqual(f.objects.map((o) => o.id), ['n1', 'locker-3']);
  assert.equal(find(f, 'n1').base, null);
  assert.deepEqual(find(f, 'locker-3').base, { name: 'Шкафчик 3', note: 'Помятый', solid: false, walk: false });
  assert.ok(isPristine(rec(f, 'locker-3')));
});

test('an item for a piece key that has a record changes nothing', () => {
  const f = withObjects(obj('locker-3', PIECE_BODY, { gmNotes: 'моё' }));
  assert.equal(addObjects(f, [{ id: 'locker-3', body: PIECE_BODY, name: 'Другое', p: [0, 0, 0] }], [], 9), f);
  const twice = ok(addObjects(empty(), [
    { id: 'door', body: PIECE_BODY, name: 'Дверь', p: [0, 0, 0] }, { id: 'door', body: PIECE_BODY, name: 'Дверь 2', p: [0, 0, 0] },
  ], [], 9));
  assert.deepEqual(twice.objects.map((o) => o.name), ['Дверь']);
});

test('addObjects refuses past the caps of objects, zones and model shapes', () => {
  const many = (n: number, body: ObjectBody) => Array.from({ length: n }, (_, i) => obj(`o${i}`, body));
  assert.equal(addObjects(withObjects(...many(LIMITS.objects, BOX)), [{ body: BOX, name: 'x', p: [0, 0, 0] }], ['x'], 1), 'limit');
  assert.equal(addObjects(withObjects(...many(LIMITS.zones, ZONE)), [{ body: ZONE, name: 'x', p: [0, 0, 0] }], ['x'], 1), 'limit');
  assert.notEqual(addObjects(withObjects(...many(LIMITS.zones - 1, ZONE)), [{ body: ZONE, name: 'x', p: [0, 0, 0] }], ['x'], 1), 'limit');
  assert.equal(addObjects(withObjects(...many(LIMITS.objectModels, MODEL)), [{ body: MODEL, name: 'x', p: [0, 0, 0] }], ['x'], 1), 'limit');
  assert.notEqual(addObjects(withObjects(...many(LIMITS.objectModels, MODEL)), [{ body: BOX, name: 'x', p: [0, 0, 0] }], ['x'], 1), 'limit');
});

// ── Patching ─────────────────────────────────────────────────────────────────

test('patchObject sets the hit points as one behaviour, and null takes them off', () => {
  const f = withObjects(obj('a', BOX));
  const hp = { cur: 4, max: 10, tough: 0, at0: 'break' } as const;
  const set = ok(patchObject(f, 'a', { traits: { hp } }, 1));
  assert.deepEqual(rec(set, 'a').traits.hp, hp);
  assert.deepEqual([find(set, 'a').hp, find(set, 'a').hpMax, find(set, 'a').shatter], [4, 10, true]);
  const off = ok(patchObject(set, 'a', { traits: { hp: null } }, 1));
  assert.equal('hp' in rec(off, 'a').traits, false);
});

test('patchObject: gone clears hidden, and showing stamps since', () => {
  const gone = ok(patchObject(withObjects(obj('p', PIECE_BODY, { hidden: true })), 'p', { gone: true }, 1));
  assert.deepEqual([find(gone, 'p').gone, find(gone, 'p').hidden], [true, false]);
  const shown = ok(patchObject(withObjects(obj('a', BOX, { hidden: true, since: 10 })), 'a', { hidden: false }, 500));
  assert.equal(find(shown, 'a').since, 500);
  const again = ok(patchObject(withObjects(obj('a', BOX, { since: 10 })), 'a', { hidden: false, name: 'Новое' }, 500));
  assert.equal(find(again, 'a').since, 10, 'an object already shown keeps its moment');
  const hidden = ok(patchObject(withObjects(obj('a', BOX, { since: 10 })), 'a', { hidden: true }, 500));
  assert.equal(find(hidden, 'a').since, 10);
});

test('patchObject refuses a body of another kind, any body of a piece, gone of a shape, rounds of no zone', () => {
  const f = withObjects(obj('a', BOX), obj('z', ZONE), obj('p', PIECE_BODY));
  const cases: Array<[Id, ObjectPatch]> = [
    ['a', { body: { kind: 'zone', area: { shape: 'circle', r: 1 }, h: 1, look: { ...LOOK }, color: '#ffffff' } }],
    ['z', { body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'ball', r: 1, at: [0, 1, 0], color: '#ffffff' }] } } }],
    ['p', { body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'ball', r: 1, at: [0, 1, 0], color: '#ffffff' }] } } }],
    ['a', { gone: true }],
    ['z', { gone: false }],
    ['a', { traits: { lasting: { left: 1, of: 2 } } }],
    ['p', { traits: { lasting: { left: 1, of: 2 } } }],
  ];
  for (const [id, set] of cases) assert.equal(patchObject(f, id, set, 1), 'bad-input', JSON.stringify(set));
  assert.equal(patchObject(f, 'nobody', { name: 'x' }, 1), 'not-found');
  const models = withObjects(...Array.from({ length: LIMITS.objectModels }, (_, i) => obj(`m${i}`, MODEL)), obj('a', BOX));
  assert.equal(patchObject(models, 'a', { body: MODEL as Extract<ObjectBody, { kind: 'shape' }> }, 1), 'bad-input');
  assert.notEqual(patchObject(models, 'm0', { body: MODEL as Extract<ObjectBody, { kind: 'shape' }> }, 1), 'bad-input');
});

test('patchObject applies members, takes a new body of the same kind and returns the same file for no change', () => {
  const f = withObjects(obj('a', BOX), obj('z', ZONE, { rounds: { left: 2, of: 3 } }));
  const moved = ok(patchObject(f, 'a', { p: [1, 2, 3], ry: 0.5, s: 2, name: 'Новый', traits: { aura: { r: 1, h: 1, look: { ...LOOK }, color: '#00ff00' } } }, 1));
  assert.deepEqual([find(moved, 'a').p, find(moved, 'a').ry, find(moved, 'a').s, find(moved, 'a').name], [[1, 2, 3], 0.5, 2, 'Новый']);
  assert.equal(rec(moved, 'z'), rec(f, 'z'));
  const zone = ok(patchObject(f, 'z', { traits: { lasting: null }, body: { ...ZONE, h: 4 } as Extract<ObjectBody, { kind: 'zone' }> }, 1));
  assert.deepEqual([find(zone, 'z').rounds, (find(zone, 'z').body as { h: number }).h], [null, 4]);
  assert.equal(patchObject(f, 'a', { name: 'Имя a', p: [0, 0, 0] }, 1), f);
});

test('removeObjects deletes the named records and passes over the rest', () => {
  const f = withObjects(obj('a', BOX), obj('b', BOX));
  assert.deepEqual(removeObjects(f, ['a', 'x']).objects.map((o) => o.id), ['b']);
  assert.equal(removeObjects(f, ['x']), f);
});

// ── Pristine ─────────────────────────────────────────────────────────────────

test('isPristine: a fresh piece is; every member a player sees ends it; the GM-only members do not', () => {
  const piece = obj('p', PIECE_BODY);
  assert.ok(isPristine(piece));
  assert.ok(isPristine(obj('c', THING)));
  assert.ok(!isPristine(obj('a', BOX)));
  assert.ok(!isPristine(obj('z', ZONE)));
  const ending: Array<Partial<LegacyObject>> = [
    { hidden: true }, { gone: true }, { p: [0, 0.1, 0] }, { ry: 0.2 }, { s: 1.5 }, { hp: 4, hpMax: 10 },
    { wreck: { at: 1, hpBefore: null, colors: [], pieces: [] } }, { aura: { r: 1, h: 1, look: { ...LOOK }, color: '#ffffff' } },
    { name: 'Другое' }, { note: 'Пыльный' }, { solid: false }, { walk: true },
  ];
  for (const extra of ending) assert.ok(!isPristine(fromLegacy({ ...legacyOf(piece), ...extra })), JSON.stringify(extra));
  const his: Array<Partial<LegacyObject>> = [{ hp: 10, hpMax: 10 }, { hp: 12, hpMax: 10 }, { tough: 5 }, { shatter: true }, { gmNotes: 'тайник внутри' }];
  for (const extra of his) assert.ok(isPristine(fromLegacy({ ...legacyOf(piece), ...extra })), JSON.stringify(extra));
});

// ── Breaking and mending ─────────────────────────────────────────────────────

test('breakObject remembers the hit points and leaves a second break alone', () => {
  const f = withObjects(obj('a', BOX, { hp: 7, hpMax: 10 }), obj('b', BOX));
  const broken = ok(breakObject(f, 'a', undefined, wreckOf(2), 1300));
  assert.deepEqual([find(broken, 'a').hp, find(broken, 'a').wreck?.hpBefore, find(broken, 'a').wreck?.at, find(broken, 'a').wreck?.pieces.length], [0, 7, 1300, 2]);
  assert.equal(breakObject(broken, 'a', -3, wreckOf(1), 2000), broken);
  const below = ok(breakObject(f, 'a', -3, wreckOf(0), 1));
  assert.equal(find(below, 'a').hp, -3);
  const none = ok(breakObject(f, 'b', undefined, wreckOf(0), 1));
  assert.deepEqual([find(none, 'b').hp, find(none, 'b').wreck?.hpBefore], [0, null]);
  assert.equal(breakObject(f, 'x', undefined, wreckOf(0), 1), 'not-found');
});

test('breakObject refuses past the pieces of the scene', () => {
  const full = withObjects(
    ...Array.from({ length: LIMITS.pieces / LIMITS.wreckPieces }, (_, i) => obj(`w${i}`, BOX, { wreck: { at: 1, hpBefore: null, ...wreckOf(LIMITS.wreckPieces) } })),
    obj('a', BOX),
  );
  const have = full.objects.reduce((n, o) => n + (o.wreck?.pieces.length ?? 0), 0);
  const room = LIMITS.pieces - have;
  assert.equal(breakObject(full, 'a', undefined, wreckOf(room + 1), 1), 'limit');
  assert.notEqual(breakObject(full, 'a', undefined, wreckOf(room), 1), 'limit');
});

test('mendObject gives back hpBefore above zero, else the maximum', () => {
  const at = (hpBefore: number | null) => withObjects(obj('a', BOX, { hp: 0, hpMax: 10, wreck: { at: 1, hpBefore, colors: [], pieces: [] } }));
  assert.deepEqual([find(ok(mendObject(at(7), 'a')), 'a').hp, find(ok(mendObject(at(7), 'a')), 'a').wreck], [7, null]);
  assert.equal(find(ok(mendObject(at(0), 'a')), 'a').hp, 10);
  assert.equal(find(ok(mendObject(at(-2), 'a')), 'a').hp, 10);
  assert.equal(find(ok(mendObject(at(null), 'a')), 'a').hp, 10);
  const whole = withObjects(obj('a', BOX));
  assert.equal(mendObject(whole, 'a'), whole);
  assert.equal(mendObject(whole, 'x'), 'not-found');
});

test('sweepWrecks empties the pieces of the objects and keeps the wrecks', () => {
  const f = withObjects(
    obj('w', WALL, { wreck: { at: 1, hpBefore: 3, ...wreckOf(2) } }),
    obj('b', BOX, { wreck: { at: 1, hpBefore: null, ...wreckOf(1) } }),
  );
  const one = sweepWrecks(f, ['w']);
  assert.deepEqual([find(one, 'w').wreck?.pieces, find(one, 'w').wreck?.hpBefore], [[], 3]);
  assert.equal(rec(one, 'b'), rec(f, 'b'));
  const all = sweepWrecks(f, null);
  assert.deepEqual(find(all, 'b').wreck?.pieces, []);
  assert.equal(sweepWrecks(all, null), all);
});

test('restPieces replaces p and q of the named pieces of a wreck, and passes over what does not exist', () => {
  const f = withObjects(obj('w', WALL, { wreck: { at: 1, hpBefore: null, ...wreckOf(2) } }), obj('b', BOX));
  const r = restPieces(f, [
    { id: 'w', pieces: [{ i: 1, p: [3, 0, 3], q: [0, 1, 0, 0] }, { i: 9, p: [1, 1, 1], q: [0, 0, 0, 1] }] },
    { id: 'x', pieces: [{ i: 0, p: [4, 0, 4], q: [0, 0, 1, 0] }] },
    { id: 'b', pieces: [{ i: 0, p: [4, 0, 4], q: [0, 0, 1, 0] }] },
  ]);
  assert.deepEqual(r.ids, ['w']);
  const w = find(r.file, 'w');
  assert.deepEqual([w.wreck?.pieces[1].p, w.wreck?.pieces[1].q, w.wreck?.pieces[1].o, w.wreck?.pieces[1].v], [[3, 0, 3], [0, 1, 0, 0], [1, 0, 1], cube().v]);
  assert.deepEqual(w.wreck?.pieces[0], cube());
  const none = restPieces(f, [{ id: 'x', pieces: [{ i: 0, p: [0, 0, 0], q: [0, 0, 0, 1] }] }]);
  assert.deepEqual(none, { file: f, ids: [] });
});

// ── Restore and reset ────────────────────────────────────────────────────────

test('restoreObjects deletes a record of a piece and makes any other whole in its place', () => {
  const f = withObjects(
    obj('p', PIECE_BODY, { p: [1, 0, 0] }), obj('c', THING, { hidden: true }),
    obj('w', WALL, { p: [2, 0, 2], name: 'Стена', hp: 0, hpMax: 9, wreck: { at: 1, hpBefore: 4, colors: [], pieces: [] } }),
  );
  const r = restoreObjects(f, ['p', 'c', 'w', 'x']);
  assert.deepEqual(r.objects.map((o) => o.id), ['w']);
  const w = find(r, 'w');
  assert.deepEqual([w.wreck, w.hp, w.p, w.name], [null, 9, [2, 0, 2], 'Стена']);
  assert.equal(restoreObjects(f, ['x']), f);
});

test('resetObjects: scene deletes the records of pieces, all empties the scene', () => {
  const f = withObjects(obj('p', PIECE_BODY), obj('a', BOX), obj('c', THING), obj('z', ZONE));
  assert.deepEqual(resetObjects(f, 'scene').objects.map((o) => o.id), ['a', 'z']);
  assert.deepEqual(resetObjects(f, 'all').objects, []);
  const placed = withObjects(obj('a', BOX));
  assert.equal(resetObjects(placed, 'scene'), placed);
  assert.equal(resetObjects(empty(), 'all').objects.length, 0);
});

// ── Counters ─────────────────────────────────────────────────────────────────

test('tickRounds moves standing counters by the turns passed', () => {
  const at = (left: number, of = 3) => withObjects(obj('z', ZONE, { rounds: { left, of } }), obj('n', ZONE), obj('b', BOX));
  const cases: Array<[number, number, number | 'out' | 'same']> = [
    [3, 1, 2], [2, -1, 3], [3, -1, 'same'], [3, 2, 1], [3, 0, 'same'], [1, -5, 3], [1, 1, 'out'], [2, 5, 'out'], [3, 3, 'out'],
  ];
  for (const [left, n, after] of cases) {
    const f = at(left);
    const r = tickRounds(f, () => n);
    if (after === 'same') {
      assert.deepEqual(r, { file: f, ids: [], out: [] }, `${left} ${n}`);
    } else if (after === 'out') {
      assert.deepEqual([r.file.objects.map((o) => o.id), r.ids, r.out], [['n', 'b'], [], ['z']], `${left} ${n}`);
    } else {
      assert.deepEqual([find(r.file, 'z').rounds, r.ids, r.out], [{ left: after, of: 3 }, ['z'], []], `${left} ${n}`);
    }
  }
});

test('a zone that ran out never comes back by going back', () => {
  const f = withObjects(obj('z', ZONE, { rounds: { left: 1, of: 3 } }));
  const gone = tickRounds(f, () => 1).file;
  const back = tickRounds(gone, () => -1);
  assert.deepEqual([back.file.objects, back.ids, back.out], [[], [], []]);
});

test('tickRounds asks the count per zone, which follows the anchor of each', () => {
  const f = withObjects(obj('a', ZONE, { rounds: { left: 2, of: 2 } }), obj('b', ZONE, { rounds: { left: 2, of: 2 } }));
  const r = tickRounds(f, (o) => (o.id === 'a' ? 1 : 0));
  assert.deepEqual([find(r.file, 'a').rounds, find(r.file, 'b'), r.ids], [{ left: 1, of: 2 }, find(f, 'b'), ['a']]);
});

test('dropPending takes back a zone of a stopped cast that has not appeared and leaves one that has', () => {
  const cast = (id: Id) => ({ id, token: 't1', char: 'c1' });
  const f = withObjects(
    obj('ahead', ZONE, { cast: cast('k1'), since: 2000 }), obj('shown', ZONE, { cast: cast('k1'), since: 500 }),
    obj('other', ZONE, { cast: cast('k2'), since: 2000 }), obj('his', ZONE, { since: 2000 }),
  );
  const r = dropPending(f, ['k1'], 1000);
  assert.deepEqual([r.file.objects.map((o) => o.id), r.ids], [['shown', 'other', 'his'], ['ahead']]);
  assert.deepEqual(dropPending(f, ['k9'], 1000), { file: f, ids: [] });
});

test('plural by the number', () => {
  const forms = ['объект', 'объекта', 'объектов'] as const;
  const table: Array<[number, string]> = [[1, 'объект'], [2, 'объекта'], [5, 'объектов'], [11, 'объектов'], [21, 'объект'], [22, 'объекта'], [25, 'объектов']];
  for (const [n, word] of table) assert.equal(plural(n, forms), word, String(n));
});

// ── The journal ──────────────────────────────────────────────────────────────

test('record remembers the named records as they are now and grows seq', () => {
  const f = withObjects(obj('a', BOX, { hp: 5, hpMax: 5 }));
  const r = record(f, 'хиты «Имя a»', ['a', 'new', 'a'], 1000);
  assert.equal(r.seq, 1);
  assert.deepEqual(r.undo, [{ label: 'хиты «Имя a»', at: 1000, objects: [{ id: 'a', was: rec(f, 'a') }, { id: 'new', was: null }] }]);
  assert.deepEqual(r.objects, f.objects);
  const block = record(f, 'преграды', [], 1000, { block: true });
  assert.deepEqual(block.undo[0], { label: 'преграды', at: 1000, objects: [], block: true });
});

test('a patch joins the newest step with its label and object inside ten seconds, and not after eleven', () => {
  const f0 = withObjects(obj('a', BOX, { hp: 5, hpMax: 5 }), obj('b', BOX));
  const f1 = ok(patchObject(record(f0, 'хиты «a»', ['a'], 1000, { join: true }), 'a', { traits: { hp: { cur: 4, max: 5, tough: 0, at0: 'stay' } } }, 1000));
  const f2 = ok(patchObject(record(f1, 'хиты «a»', ['a'], 10_999, { join: true }), 'a', { traits: { hp: { cur: 3, max: 5, tough: 0, at0: 'stay' } } }, 10_999));
  assert.equal(f2.undo.length, 1);
  assert.equal(hpOf(f2.undo[0].objects[0].was as SceneObject).hp, 5, 'the older was stays');
  assert.equal(f2.seq, 2);
  const late = record(f1, 'хиты «a»', ['a'], 12_000, { join: true });
  assert.equal(late.undo.length, 2);
  const other = record(f1, 'правка «a»', ['a'], 2000, { join: true });
  assert.equal(other.undo.length, 2);
  const two = record(record(f0, 'перемещение', ['a', 'b'], 1000, { join: true }), 'перемещение', ['a', 'b'], 2000, { join: true });
  assert.equal(two.undo.length, 2);
  const otherObject = record(f1, 'хиты «a»', ['b'], 2000, { join: true });
  assert.equal(otherObject.undo.length, 2);
  for (const label of ['разрушение «a»', 'починка «a»', 'удаление «a»']) {
    const twice = record(record(f0, label, ['a'], 1000), label, ['a'], 2000);
    assert.equal(twice.undo.length, 2, label);
  }
});

test('add puts the records that fell into the newest step when it is younger than ten seconds', () => {
  const f0 = withObjects(obj('a', BOX), obj('b', BOX), obj('c', BOX));
  const f1 = record(f0, 'разрушение «a»', ['a'], 1000);
  const joined = record(f1, 'обломки осели', ['b', 'a'], 5000, { add: true });
  assert.equal(joined.undo.length, 1);
  assert.deepEqual(joined.undo[0].objects.map((o) => o.id), ['a', 'b']);
  assert.equal(joined.undo[0].label, 'разрушение «a»');
  const own = record(f1, 'обломки осели', ['c'], 11_001, { add: true });
  assert.deepEqual(own.undo.map((s) => s.label), ['разрушение «a»', 'обломки осели']);
  assert.deepEqual(record(f0, 'обломки осели', ['c'], 1000, { add: true }).undo.map((s) => s.label), ['обломки осели']);
});

test('the journal keeps the newest objectUndo steps', () => {
  let f = withObjects(obj('a', BOX));
  for (let i = 0; i < LIMITS.objectUndo + 5; i++) f = record(f, `шаг ${i}`, ['a'], i * 20_000);
  assert.equal(f.undo.length, LIMITS.objectUndo);
  assert.equal(f.undo[0].label, 'шаг 5');
  assert.equal(f.seq, LIMITS.objectUndo + 5);
});

const journalBytes = (f: ObjectsFile) => [...f.undo, ...f.redo].reduce((n, s) => n + undoStepBytes(s), 0);
const heavy = (id: Id, size: number) => obj(id, BOX, { gmNotes: 'x'.repeat(size) });

test('the journal and the redo list together stay under objectUndoBytes; record drops the oldest steps', () => {
  const ids = Array.from({ length: 20 }, (_, i) => `o${i}`);
  let f = withObjects(...ids.map((id) => heavy(id, 8000)));
  for (let i = 0; i < 12; i++) f = record(f, `шаг ${i}`, ids, i * 20_000);
  assert.ok(f.undo.length < 12 && f.undo.length > 1);
  assert.equal(f.undo[f.undo.length - 1].label, 'шаг 11');
  assert.ok(journalBytes(f) <= LIMITS.objectUndoBytes);
  const alone = record(withObjects(...ids.map((id) => heavy(id, 60_000)), ...ids.map((id) => heavy(`x${id}`, 60_000))), 'сброс сцены', [...ids, ...ids.map((id) => `x${id}`)], 1);
  assert.deepEqual(alone.undo, [], 'a step that does not fit empties the journal');
});

test('undo drops the oldest redo steps first when the two lists outgrow the bytes', () => {
  const ids = Array.from({ length: 20 }, (_, i) => `o${i}`);
  const small = ids.map((id) => heavy(id, 4000));
  const step = (label: string, size: number): UndoStep => ({ label, at: 1, objects: ids.map((id) => ({ id, was: heavy(id, size) })) });
  // four large steps and a small one fit; the small one coming back as a large redo step does not
  const f: ObjectsFile = {
    ...withObjects(...ids.map((id) => heavy(id, 20_000))),
    undo: [step('u1', 20_000), step('u2', 20_000), step('u3', 4000)],
    redo: [step('r1', 20_000), step('r2', 20_000)],
  };
  assert.ok(journalBytes(f) <= LIMITS.objectUndoBytes);
  const r = undo(f);
  assert.ok(r !== null);
  assert.ok(journalBytes(r.file) <= LIMITS.objectUndoBytes);
  assert.deepEqual(r.file.undo.map((s) => s.label), ['u1', 'u2']);
  assert.deepEqual(r.file.redo.map((s) => s.label), ['r2', 'u3']);
  assert.deepEqual(r.file.objects.map((o) => o.gmNotes.length), small.map((o) => o.gmNotes.length));
});

test('a journaled change empties the redo list', () => {
  const f0 = withObjects(obj('a', BOX));
  const f1 = ok(patchObject(record(f0, 'правка «a»', ['a'], 1), 'a', { name: 'Б' }, 1));
  const back = undo(f1);
  assert.ok(back !== null && back.file.redo.length === 1);
  assert.deepEqual(record(back.file, 'правка «a»', ['a'], 2).redo, []);
});

/** A journaled change, as the operations make one: record, then the transition. */
function change(f: ObjectsFile, label: string, ids: Id[], now: number, run: (f: ObjectsFile) => ObjectsFile | string, o?: { block?: boolean; join?: boolean; add?: boolean }): ObjectsFile {
  return ok(run(record(f, label, ids, now, o)));
}

test('undo takes back an add, a removal, a patch and the switch; redo gives the file before each undo', () => {
  const start = withObjects(obj('a', BOX, { hp: 5, hpMax: 5 }), obj('w', WALL, { hp: 9, hpMax: 9 }));
  const steps: Array<[string, (f: ObjectsFile) => ObjectsFile, Id[]]> = [
    ['объект «Ящик»', (f) => change(f, 'объект «Ящик»', ['n1'], 1000, (x) => addObjects(x, [{ body: BOX, name: 'Ящик', p: [1, 0, 1] }], ['n1'], 1000)), ['n1']],
    ['удаление «a»', (f) => change(f, 'удаление «a»', ['a'], 2000, (x) => removeObjects(x, ['a'])), ['a']],
    ['хиты «w»', (f) => change(f, 'хиты «w»', ['w'], 3000, (x) => patchObject(x, 'w', { traits: { hp: { cur: 2, max: 9, tough: 0, at0: 'stay' } }, name: 'Треснувшая' }, 3000)), ['w']],
    ['преграды', (f) => change(f, 'преграды', [], 4000, (x) => ({ ...x, block: false }), { block: true }), []],
    ['разрушение «w»', (f) => change(f, 'разрушение «w»', ['w'], 5000, (x) => breakObject(x, 'w', undefined, wreckOf(3), 5300)), ['w']],
  ];
  for (const [label, run, ids] of steps) {
    const before = run(start);
    const back = undo(before);
    assert.ok(back !== null, label);
    assert.deepEqual([back.label, back.ids], [label, ids]);
    assert.deepEqual(sorted(back.file.objects), sorted(start.objects), label);
    assert.equal(back.file.block, start.block, label);
    assert.equal(back.file.seq, before.seq + 1);
    assert.deepEqual(back.file.undo, []);
    const forth = redo(back.file);
    assert.ok(forth !== null, label);
    assert.deepEqual([forth.label, forth.ids], [label, ids]);
    assert.deepEqual(sorted(forth.file.objects), sorted(before.objects), label);
    assert.equal(forth.file.block, before.block, label);
    assert.deepEqual(forth.file.redo, []);
    assert.equal(forth.file.undo.length, 1);
    assert.equal(forth.file.seq, before.seq + 2);
  }
  assert.equal(undo(start), null);
  assert.equal(redo(start), null);
});

const sorted = (objects: SceneObject[]) => [...objects].sort((a, b) => (a.id < b.id ? -1 : 1));

// ── The seeded loop ──────────────────────────────────────────────────────────

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function invariants(f: ObjectsFile, where: string): void {
  const ids = f.objects.map((o) => o.id);
  assert.equal(new Set(ids).size, ids.length, `${where}: N1 ids`);
  assert.ok(f.objects.length <= LIMITS.objects, `${where}: N1 objects`);
  assert.ok(f.objects.filter((o) => o.body.kind === 'zone').length <= LIMITS.zones, `${where}: N1 zones`);
  assert.ok(f.objects.filter((o) => o.body.kind === 'shape' && o.body.shape.kind === 'model').length <= LIMITS.objectModels, `${where}: N1 models`);
  let pieces = 0;
  for (const o of f.objects.map(legacyOf)) {
    const scene = o.body.kind === 'piece';
    if (o.body.kind === 'shape' || o.body.kind === 'zone') assert.equal(o.gone, false, `${where}: N2`);
    for (const w of [o.wreck]) {
      if (w === null) continue;
      pieces += w.pieces.length;
      for (const p of w.pieces) {
        assert.ok(p.c >= 0 && p.c < w.colors.length, `${where}: N5 colour`);
        assert.ok(p.f.every((loop) => loop.every((i) => i < p.v.length / 3)), `${where}: N5 faces`);
        assert.ok(Math.abs(Math.hypot(...p.q) - 1) < 0.01, `${where}: N5 quaternion`);
      }
    }
    if (o.rounds !== null) {
      assert.equal(o.body.kind, 'zone', `${where}: N6 body`);
      assert.ok(o.rounds.left >= LIMITS.zoneRounds[0] && o.rounds.left <= o.rounds.of && o.rounds.of <= LIMITS.zoneRounds[1], `${where}: N6 range`);
    }
    assert.ok(o.hp >= LIMITS.hp[0] && o.hp <= LIMITS.hp[1] && o.hpMax >= LIMITS.hpMax[0] && o.hpMax <= LIMITS.hpMax[1], `${where}: N7`);
    assert.equal(o.base !== null, scene, `${where}: N12 base`);
    assert.ok(o.cast === null || o.body.kind === 'zone', `${where}: N12 cast`);
  }
  assert.ok(pieces <= LIMITS.pieces, `${where}: N4`);
  assert.ok(f.undo.length <= LIMITS.objectUndo && f.redo.length <= LIMITS.objectUndo, `${where}: N8 steps`);
  assert.ok(journalBytes(f) <= LIMITS.objectUndoBytes, `${where}: N8 bytes`);
}

const BODIES: ObjectBody[] = [BOX, WALL, ZONE, MODEL, prism('y', 0.4)];

/** One random journaled change, or the same file when the dice chose nothing that applies. */
function randomChange(f: ObjectsFile, rand: () => number, now: number, fresh: () => Id): ObjectsFile {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
  const some = f.objects.length > 0 ? pick(f.objects) : null;
  const roll = Math.floor(rand() * 12);
  const name = some?.name ?? '';
  const tryRun = (label: string, ids: Id[], run: (x: ObjectsFile) => ObjectsFile | string, o?: { block?: boolean; join?: boolean; add?: boolean }) => {
    const probe = run(f);
    if (typeof probe === 'string' || probe === f) return f;
    return change(f, label, ids, now, run, o);
  };
  if (roll === 0 || some === null) {
    const body = pick(BODIES);
    const id = fresh();
    const max = pick([0, 5, 10]);
    const rounds = body.kind === 'zone' ? pick([null, 1, 2, 3]) : null;
    const item: ObjectInit = {
      body, name: 'Новый', p: [Math.round(rand() * 10), 0, 0],
      traits: {
        ...(max > 0 ? { hp: { cur: max, max, tough: 0, at0: 'break' as const } } : {}),
        ...(rounds !== null ? { lasting: { left: rounds, of: rounds } } : {}),
      },
    };
    if (rand() < 0.3) {
      const key = `piece-${Math.floor(rand() * 6)}`;
      return tryRun('объект «Новый»', [key], (x) => addObjects(x, [{ id: key, body: PIECE_BODY, name: 'Часть', p: [0, 0, 0] }], [], now));
    }
    return tryRun('объект «Новый»', [id], (x) => addObjects(x, [item], [id], now));
  }
  const id = some.id;
  switch (roll) {
    case 1: {
      const set: ObjectPatch = pick<ObjectPatch>([
        { traits: { hp: { cur: Math.round(rand() * 12) - 2, max: 12, tough: 0, at0: 'break' } } }, { traits: { hp: pick([null, { cur: 6, max: 6, tough: 0, at0: 'break' as const }]) } },
        { name: pick(['А', 'Б']) }, { p: [Math.round(rand() * 5), 0, 1] },
        { hidden: rand() < 0.5 }, { ry: 0.5 }, { s: 2 },
      ]);
      if (some.body.kind === 'piece') set.gone = rand() < 0.5;
      if (some.body.kind === 'zone') set.traits = { ...set.traits, lasting: pick([null, { left: 1, of: 2 }, { left: 3, of: 3 }]) };
      return tryRun(`хиты «${name}»`, [id], (x) => patchObject(x, id, set, now), { join: true });
    }
    case 2:
      return tryRun(`удаление «${name}»`, [id], (x) => removeObjects(x, [id]));
    case 3:
      return tryRun(`разрушение «${name}»`, [id], (x) => breakObject(x, id, undefined, wreckOf(Math.floor(rand() * 4)), now + 300));
    case 4:
      return tryRun(`починка «${name}»`, [id], (x) => mendObject(x, id));
    case 5:
      return tryRun('уборка обломков', [id], (x) => sweepWrecks(x, [id]));
    case 6:
    case 7:
    case 8:
      return tryRun(`восстановление «${name}»`, [id], (x) => restoreObjects(x, [id]));
    case 9: {
      const going = f.objects.filter((o) => o.body.kind === 'piece').map((o) => o.id);
      return tryRun('сброс сцены', going, (x) => resetObjects(x, 'scene'));
    }
    case 10:
      return tryRun('преграды', [], (x) => ({ ...x, block: !x.block }), { block: true });
    default: {
      const n = pick([1, 2, -1]);
      const r = tickRounds(f, () => n);
      if (r.out.length === 0) return r.file;
      return change(f, `конец ${r.out.length} зон`, r.out, now, (x) => tickRounds(x, () => n).file);
    }
  }
}

test('a seeded loop of 300 random sequences keeps the invariants, undoes back to the start and redoes to the end', () => {
  const rand = mulberry32(20261114);
  let counter = 0;
  let undone = 0;
  const fresh = () => `id${(counter++).toString(36)}`;
  for (let run = 0; run < 300; run++) {
    const start: ObjectsFile = withObjects(obj('door', PIECE_BODY), obj('w0', WALL, { hp: 6, hpMax: 6 }), obj('b0', BOX));
    let f = start;
    let now = 1000;
    const length = 1 + Math.floor(rand() * LIMITS.objectUndo);
    let journaled = 0;
    for (let i = 0; i < length && journaled < LIMITS.objectUndo; i++) {
      now += Math.floor(rand() * 15_000);
      const before = f.seq;
      f = randomChange(f, rand, now, fresh);
      if (f.seq !== before) journaled++;
      invariants(f, `run ${run} step ${i}`);
    }
    const end = f;
    let steps = 0;
    for (let back = undo(f); back !== null; back = undo(f)) {
      f = back.file;
      steps++;
      invariants(f, `run ${run} undo ${steps}`);
    }
    assert.equal(steps, end.undo.length);
    undone += steps;
    assert.deepEqual([sorted(f.objects), f.block], [sorted(start.objects), start.block], `run ${run}: back to the start`);
    for (let forth = redo(f); forth !== null; forth = redo(f)) {
      f = forth.file;
      invariants(f, `run ${run} redo`);
    }
    assert.deepEqual([sorted(f.objects), f.block], [sorted(end.objects), end.block], `run ${run}: forward to the end`);
    assert.equal(f.undo.length, end.undo.length);
  }
  assert.ok(undone > 300 * 3, `the loop took back only ${undone} steps`);
});

test('a piece its scene file charges is adopted holding cursed energy (the Core from the start)', () => {
  const f = ok(addObjects(empty(), [
    { id: 'core', body: PIECE_BODY, name: 'Ядро', p: [0, 0, 0], traits: { 'jjk.memo': { marks: 0, past: [] }, 'jjk.cursed': {} } },
    { id: 'rack', body: PIECE_BODY, name: 'Стеллаж', p: [0, 0, 0] },
  ], [], 0));
  assert.equal(find(f, 'core').cursed, true);
  assert.equal('cursed' in find(f, 'rack'), false);
});
