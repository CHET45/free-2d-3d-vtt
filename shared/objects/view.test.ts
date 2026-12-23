import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameKey, newId } from '../ids.ts';
import { defaultSettings, DEFAULT_SWITCHES } from '../model.ts';
import type { Id, ObjectBody, ObjectsFile, ObjectStop, SceneObject } from '../model.ts';
import { mayEditObjects } from '../permissions.ts';
import { OBJECT_FIELDS, TRAIT_COPY, objectLevel, objectShown, viewEnv, viewObject, viewOf } from '../view.ts';
import type { ObjectInit } from '../protocol.ts';
import type { Actor, ObjectLevel, WorldRead } from '../view.ts';
import { addObjects, breakObject, patchObject, record } from './rules.ts';
import { TRAITS } from './traits/index.ts';
import { fromLegacy } from './v1-kit.ts';
import type { LegacyObject } from './v1-kit.ts';

const GM: Actor = { role: 'gm' };
const KATYA: Actor = { role: 'player', name: 'Катя', key: nameKey('Катя') };
const SPECTATOR: Actor = { role: 'spectator' };
const BELOW: Actor[] = [KATYA, SPECTATOR];

// Every shape here is valid.
const BOX: ObjectBody = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#886644' }] } };
const WALL: ObjectBody = { kind: 'shape', shape: { kind: 'prism', axis: 'z', outline: [[0, 0], [3, 0], [3, 2.5], [0, 2.5]], h: 0.2, color: '#cccccc' } };
const LOOK = { body: 'haze', pattern: 'flames', fill: 0.5, edge: 0.8, motion: 'drift' } as const;
const ZONE: ObjectBody = { kind: 'zone', area: { shape: 'circle', r: 1.5 }, h: 2, look: { ...LOOK }, color: '#ff6600' };
const PIECE: ObjectBody = { kind: 'piece', frame: [1.25, -2, 1.571] };
/** Another thing of the scene file, without a frame. */
const THING: ObjectBody = { kind: 'piece' };

function obj(id: Id, body: ObjectBody, extra: Partial<LegacyObject> = {}): SceneObject {
  const scene = body.kind === 'piece';
  return fromLegacy({
    id, body, tpl: null, base: scene ? { name: `Имя ${id}`, note: '', solid: true, walk: false } : null,
    name: `Имя ${id}`, note: '', gmNotes: '', p: [0, 0, 0], ry: 0, s: 1, hidden: false, gone: false,
    solid: body.kind !== 'zone', walk: false, hp: 0, hpMax: 0, tough: 0, shatter: false, aura: null, wreck: null,
    rounds: null, by: '', ability: null, cast: null, since: 0, ...extra,
  }, true);
}

const cube = () => ({ c: 0, o: [1, 0, 1] as [number, number, number], v: [0, 0, 0, 100, 0, 0, 0, 100, 0, 0, 0, 100], f: [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]], p: [1, 0, 1] as [number, number, number], q: [0, 0, 0, 1] as [number, number, number, number] });

/** A world of objects only; revisions encode id and level, so a test sees which one a view carries. */
function world(objects: SceneObject[], head: { block?: boolean; seq?: number; undo?: string | null; redo?: string | null } = {}): WorldRead {
  return {
    scene: 'example', settings: { ...DEFAULT_SWITCHES }, campaign: defaultSettings(),
    char: () => undefined, chars: () => [], token: () => undefined, tokens: () => [], tokensOf: () => [],
    ability: () => undefined, abilities: () => [], rev: () => 0, asset: () => undefined,
    objects: () => objects,
    object: (id) => objects.find((o) => o.id === id),
    envHead: () => ({ block: head.block ?? true, seq: head.seq ?? 0, undo: head.undo ?? null, redo: head.redo ?? null }),
    objectRev: (id, level) => (level === 'gm' ? 1000 : 2000) + objects.findIndex((o) => o.id === id),
  };
}

const worldOf = (f: ObjectsFile) =>
  world(f.objects, { block: f.block, seq: f.seq, undo: f.undo.at(-1)?.label ?? null, redo: f.redo.at(-1)?.label ?? null });

// ── Rights and levels ────────────────────────────────────────────────────────

test('mayEditObjects: the GM alone', () => {
  assert.deepEqual(mayEditObjects(GM), { ok: true });
  assert.deepEqual(mayEditObjects(KATYA), { ok: false, code: 'forbidden' });
  assert.deepEqual(mayEditObjects(SPECTATOR), { ok: false, code: 'forbidden' });
});

test('objectLevel per actor, flag and body', () => {
  const cases: Array<[SceneObject, ObjectLevel | null]> = [
    [obj('a', BOX), 'public'], [obj('a', BOX, { hidden: true }), null], [obj('z', ZONE), 'public'], [obj('z', ZONE, { hidden: true }), null],
    [obj('p', PIECE), null], [obj('c', THING), null], [obj('p', PIECE, { hidden: true }), 'absent'], [obj('p', PIECE, { gone: true }), 'absent'],
    [obj('c', THING, { hidden: true }), 'absent'], [obj('c', THING, { gone: true }), 'absent'], [obj('p', PIECE, { p: [0, 0, 1] }), 'public'],
  ];
  for (const [o, level] of cases) {
    assert.equal(objectLevel(GM, o), 'gm');
    for (const a of BELOW) assert.equal(objectLevel(a, o), level, `${a.role} ${JSON.stringify(o).slice(0, 80)}`);
  }
});

test('a pristine piece gets a view again after each member that ends it, and not after one of the GM', () => {
  const ending: Array<Partial<LegacyObject>> = [
    { p: [0, 0.1, 0] }, { ry: 0.2 }, { s: 1.5 }, { hp: 4, hpMax: 10 }, { wreck: { at: 1, hpBefore: 3, colors: [], pieces: [] } },
    { aura: { r: 1, h: 1, look: { ...LOOK }, color: '#ffffff' } }, { name: 'Другое' }, { note: 'Пыльный' }, { solid: false }, { walk: true },
  ];
  for (const body of [PIECE, THING]) {
    for (const extra of ending) assert.equal(objectLevel(KATYA, obj('x', body, extra)), 'public', JSON.stringify(extra));
    for (const extra of [{ hp: 10, hpMax: 10 }, { tough: 5 }, { shatter: true }, { gmNotes: 'тайник' }]) {
      assert.equal(objectLevel(KATYA, obj('x', body, extra)), null, JSON.stringify(extra));
    }
  }
});

test('objectShown: the GM always; anyone else when neither hidden nor gone, a pristine piece included', () => {
  const cases: Array<[SceneObject, boolean]> = [
    [obj('a', BOX), true], [obj('a', BOX, { hidden: true }), false], [obj('p', PIECE), true], [obj('p', PIECE, { gone: true }), false],
    [obj('p', PIECE, { hidden: true }), false],
  ];
  for (const [o, shown] of cases) {
    assert.equal(objectShown(GM, o), true);
    for (const a of BELOW) assert.equal(objectShown(a, o), shown);
  }
});

// ── Views ────────────────────────────────────────────────────────────────────

test('a player\'s list is ordered by since, then by id; the GM\'s is in stored order', () => {
  const objects = [obj('c', BOX, { since: 50 }), obj('b', BOX, { since: 10 }), obj('a', BOX, { since: 50 }), obj('d', BOX, { since: 5, hidden: true })];
  const w = world(objects);
  for (const a of BELOW) assert.deepEqual(viewEnv(w, a)?.objects.map((o) => o.id), ['b', 'a', 'c']);
  assert.deepEqual(viewEnv(w, GM)?.objects.map((o) => o.id), ['c', 'b', 'a', 'd']);
});

test('an object hidden at T0, broken at T1 and shown at T2 holds no number below T2 in a player\'s view', () => {
  const T0 = 1000;
  const T1 = 5000;
  const T2 = 9000;
  let f: ObjectsFile = { scene: 'example', block: true, seq: 0, objects: [], undo: [], redo: [] };
  f = addObjects(f, [{ body: WALL, name: 'Стена', p: [0, 0, 0], hidden: true, traits: { hp: { cur: 10, max: 10, tough: 0, at0: 'break' } } }], ['w'], T0) as ObjectsFile;
  f = breakObject(f, 'w', undefined, { colors: ['#cccccc'], pieces: [cube()] }, T1 + 300) as ObjectsFile;
  assert.equal(viewEnv(worldOf(f), KATYA), null);
  f = patchObject(f, 'w', { hidden: false }, T2) as ObjectsFile;
  const view = viewEnv(worldOf(f), KATYA)?.objects[0];
  assert.ok(view !== undefined && view.view === 'public');
  assert.equal(view.since, T2);
  assert.equal(view.wreck?.at, T2);
  const gm = viewEnv(worldOf(f), GM)?.objects[0];
  assert.ok(gm !== undefined && gm.view === 'gm');
  assert.deepEqual([gm.wreck?.at, gm.wreck?.hpBefore], [T1 + 300, 10]);
  const later = obj('x', BOX, { since: 100, wreck: { at: 900, hpBefore: null, colors: [], pieces: [] } });
  assert.equal((viewObject(later, 1, 'public') as { wreck: { at: number } }).wreck.at, 900, 'a wreck younger than since keeps its moment');
});

const GM_KEYS = (Object.keys(OBJECT_FIELDS) as Array<keyof SceneObject>).filter((k) => OBJECT_FIELDS[k] === 'gm');

test('the public view has no key of the GM and its wrecks no hpBefore; the GM view is the record itself', () => {
  const o = obj('w', WALL, {
    tpl: 'stone-wall', gmNotes: 'секрет', hp: 3, hpMax: 10, tough: 5, shatter: true, ability: 'fire',
    wreck: { at: 1, hpBefore: 4, colors: ['#cccccc'], pieces: [cube()] }, rounds: null, by: 'Катя', since: 7,
  });
  const pub = viewObject(o, 3, 'public');
  assert.deepEqual(Object.keys(pub), ['view', 'rev', 'id', 'body', 'name', 'note', 'p', 'ry', 's', 'solid', 'walk', 'since', 'wreck', 'traits', 'wear']);
  for (const key of GM_KEYS) assert.ok(!Object.hasOwn(pub, key), key);
  assert.ok(!JSON.stringify(pub).includes('hpBefore'));
  assert.equal((pub as { wear: number }).wear, 2);
  assert.deepEqual((pub as { traits: unknown }).traits, { origin: { by: 'Катя' } }, 'the ability of the cast belongs to the GM');
  const gm = viewObject(o, 4, 'gm');
  assert.deepEqual(gm, { view: 'gm', rev: 4, ...structuredClone(o), wear: 2 });
});

test('every behaviour has a view, and a player gets nothing of the GM: no hit points, a lock reads closed, no lever link', () => {
  for (const [id, def] of TRAITS) {
    assert.equal(typeof def.view, 'function', id);
    assert.ok(Object.hasOwn(TRAIT_COPY, id), `${id}: the views copy it member by member`);
  }
  const door = obj('d', BOX, {
    hp: 6, hpMax: 10, tough: 3, shatter: true, since: 100,
    traits: { door: { hinge: [0.5, 0], angle: 1.5, state: { v: 'locked', from: 'open', since: 300 } } },
  });
  const v = viewObject(door, 1, 'public');
  assert.ok(v.view === 'public');
  assert.deepEqual(v.traits, { door: { hinge: [0.5, 0], angle: 1.5, state: { v: 'closed', from: 'open', since: 300 } } });
  assert.equal(v.wear, 1);
  assert.ok(!JSON.stringify(v).includes('tough') && !JSON.stringify(v).includes('locked'));
  const lever = obj('l', BOX, {
    since: 500,
    traits: { lever: { hinge: [0, 1, 0], axis: 'x', angle: 0.6, link: { target: 'd', down: 'open', up: 'closed' }, state: { v: 'down', from: 'up', since: 200 } } },
  });
  const lv = viewObject(lever, 1, 'public');
  assert.ok(lv.view === 'public');
  assert.deepEqual(lv.traits, { lever: { hinge: [0, 1, 0], axis: 'x', angle: 0.6, state: { v: 'down', from: 'down', since: 500 } } }, 'nothing older than since');
  const gm = viewObject(lever, 1, 'gm');
  assert.ok(gm.view === 'gm');
  assert.deepEqual(gm.traits.lever?.link, { target: 'd', down: 'open', up: 'closed' });
});

test('the public behaviours reach a player whole: stops, rounds, the effect, the marks of JJK', () => {
  const look = { r: 1, h: 2, look: { ...LOOK }, color: '#ffffff' };
  const zone = obj('z', ZONE, { traits: { lasting: { left: 2, of: 3 }, aura: look, origin: { by: '', ability: 'fire', cast: { id: 'k', token: 't', char: 'c' } } } });
  const zv = viewObject(zone, 1, 'public');
  assert.ok(zv.view === 'public');
  assert.deepEqual(zv.traits, { lasting: { left: 2, of: 3 }, aura: look }, 'an origin without a name tells a player nothing');
  const stops: ObjectStop[] = [{ id: 'a', label: 'Вверху', p: [0, 2, 0], ry: 0 }, { id: 'b', label: 'Внизу', p: [0, 0, 0], ry: 0 }];
  const thing = obj('t', BOX, { traits: { route: { stops }, 'jjk.cursed': {}, 'jjk.memo': { marks: 1, past: ['x'] }, 'jjk.made': { char: 'c', cost: 2 } } });
  const tv = viewObject(thing, 1, 'public');
  assert.ok(tv.view === 'public');
  assert.deepEqual(tv.traits, { route: { stops }, 'jjk.cursed': {}, 'jjk.memo': { marks: 1, past: ['x'] }, 'jjk.made': { char: 'c', cost: 2 } });
});

test('the absent view has view, rev, id and body, and is the same for a hidden and a removed piece apart from rev', () => {
  const hidden = viewObject(obj('door', PIECE, { hidden: true, gmNotes: 'ключ под ковром', name: 'Тайная дверь' }), 5, 'absent');
  const gone = viewObject(obj('door', PIECE, { gone: true, p: [1, 0, 0] }), 6, 'absent');
  assert.deepEqual(Object.keys(hidden), ['view', 'rev', 'id', 'body']);
  assert.deepEqual(hidden, { view: 'absent', rev: 5, id: 'door', body: PIECE });
  assert.deepEqual({ ...gone, rev: 5 }, hidden);
});

/** Every object and array a value holds, the value itself included. */
function containers(v: unknown, into = new Set<object>()): Set<object> {
  if (typeof v === 'object' && v !== null) {
    into.add(v);
    for (const x of Object.values(v)) containers(x, into);
  }
  return into;
}

const RICH = (): SceneObject => obj('w', WALL, {
  aura: { r: 1, h: 1, look: { ...LOOK }, color: '#ffffff' },
  wreck: { at: 1, hpBefore: 4, colors: ['#cccccc'], pieces: [cube()] }, cast: null,
});

test('views share no object with the world', () => {
  const records = [RICH(), obj('z', ZONE, { rounds: { left: 2, of: 3 }, cast: { id: 'k', token: 't', char: null } }), obj('p', PIECE, { gone: true }),
    obj('c', THING, { p: [0, 1, 0] }), obj('t', { kind: 'shape', shape: { kind: 'tube', pts: [[0, 0, 0], [1, 1, 1]], r: 0.1, color: '#123456' } })];
  for (const o of records) {
    const held = containers(o);
    for (const level of ['gm', 'public', 'absent'] as const) {
      for (const part of containers(viewObject(o, 1, level))) assert.ok(!held.has(part), `${o.id} ${level}`);
    }
  }
});

test('a model\'s collision parts reach every view, member by member, so pages stop figurines where the server does', () => {
  const part = { kind: 'box' as const, size: [6, 0.2, 1.5] as [number, number, number], at: [0, 0.8, 0] as [number, number, number], ry: 0.25, color: '#888888' };
  const body: ObjectBody = { kind: 'shape', shape: { kind: 'model', asset: '0123456789abcdef0123.glb', yaw: 90, height: 1, color: '#888888', collide: [structuredClone(part)] } };
  const o = obj('bridge', body);
  Object.assign((body as { shape: { collide: object[] } }).shape.collide[0], { stray: 'МЕТКА' });
  for (const level of ['gm', 'public'] as const) {
    const v = viewObject(o, 1, level) as { body: ObjectBody };
    assert.deepEqual(v.body.kind === 'shape' && v.body.shape.kind === 'model' && v.body.shape.collide, [part], level);
  }
  const plain = viewObject(obj('statue', { kind: 'shape', shape: { kind: 'model', asset: '0123456789abcdef0123.glb', yaw: 0, height: 2, color: '#888888' } }), 1, 'public') as { body: { shape: object } };
  assert.equal(Object.hasOwn(plain.body.shape, 'collide'), false);
});

test('unknown keys of a record never reach a view (AM 15)', () => {
  const o = RICH() as unknown as Record<string, unknown> & SceneObject;
  const mark = { stray: 'МЕТКА' };
  Object.assign(o, mark);
  Object.assign(o.body, mark);
  Object.assign((o.body as { shape: object }).shape, mark);
  Object.assign(o.traits.aura as object, mark);
  Object.assign((o.traits.aura as { look: object }).look, mark);
  // a record of the old form: holes are no member any more
  Object.assign(o, { holes: [{ id: 'h1', shape: { kind: 'circle', c: [0.5, 0.5], r: 0.2 }, wreck: null }] });
  Object.assign(o.wreck as object, mark);
  Object.assign((o.wreck as { pieces: object[] }).pieces[0], mark);
  const zone = obj('z', ZONE, { rounds: { left: 1, of: 2 }, cast: { id: 'k', token: 't', char: null } });
  Object.assign((zone.body as { area: object }).area, mark);
  Object.assign(zone.traits.lasting as object, mark);
  Object.assign(zone.traits.origin!.cast as object, mark);
  const piece = obj('p', PIECE, { hidden: true });
  Object.assign(piece.base as object, mark);
  Object.assign(piece.body, mark);
  for (const record of [o, zone, piece]) {
    for (const level of ['gm', 'public', 'absent'] as const) {
      const text = JSON.stringify(viewObject(record, 1, level));
      assert.ok(!text.includes('stray') && !text.includes('holes'), `${record.id} ${level}`);
    }
  }
});

// ── The environment ──────────────────────────────────────────────────────────

test('viewEnv is null for a pristine world for a player and carries the journal for the GM alone', () => {
  const pristine = [obj('door', PIECE, { gmNotes: 'заперта', hp: 20, hpMax: 20 }), obj('floor', THING)];
  for (const a of BELOW) {
    assert.equal(viewEnv(world(pristine), a), null);
    assert.equal(viewEnv(world(pristine, { seq: 4, undo: 'правка «Дверь»', redo: 'хиты «Дверь»' }), a), null);
    assert.ok(!Object.hasOwn(viewOf(world(pristine, { seq: 4, undo: 'правка «Дверь»' }), a), 'env'));
  }
  assert.equal(viewEnv(world([]), GM), null);
  assert.ok(!Object.hasOwn(viewOf(world([]), GM), 'env'));
  const gm = viewEnv(world([], { seq: 4, undo: 'правка «Дверь»', redo: 'хиты «Дверь»' }), GM);
  assert.deepEqual(gm, { block: true, undo: { seq: 4, label: 'правка «Дверь»' }, redo: { seq: 4, label: 'хиты «Дверь»' }, objects: [] });
  const withPieces = viewEnv(world(pristine), GM);
  assert.deepEqual(withPieces?.objects.map((o) => [o.view, o.rev]), [['gm', 1000], ['gm', 1001]]);
  for (const a of [GM, ...BELOW]) assert.deepEqual(viewEnv(world([], { block: false }), a), { block: false, undo: null, redo: null, objects: [] });
  const visible = viewEnv(world([obj('a', BOX)], { seq: 2, undo: 'объект «a»' }), KATYA);
  assert.deepEqual([visible?.undo, visible?.redo, visible?.objects[0].rev], [null, null, 2000]);
  assert.deepEqual(viewOf(world([obj('a', BOX)]), KATYA).env, visible);
});

test('a player\'s view of a world with a hidden object equals the view without it, also after it was shown and hidden again', () => {
  let f: ObjectsFile = { scene: 'example', block: true, seq: 0, objects: [], undo: [], redo: [] };
  f = addObjects(f, [{ body: BOX, name: 'Ящик', p: [1, 0, 1] }, { body: ZONE, name: 'Огонь', p: [2, 0, 2], traits: { lasting: { left: 3, of: 3 } } }], ['box', 'fire'], 100) as ObjectsFile;
  const without = f;
  const hiddenItem: ObjectInit = { body: WALL, name: 'Тайник', p: [5, 0, 5], hidden: true, gmNotes: 'МЕТКА' };
  const withHidden = addObjects(record(f, 'объект «Тайник»', ['secret'], 200), [hiddenItem], ['secret'], 200) as ObjectsFile;
  const shownThenHidden = patchObject(patchObject(withHidden, 'secret', { hidden: false }, 300) as ObjectsFile, 'secret', { hidden: true }, 400) as ObjectsFile;
  for (const a of BELOW) {
    const base = viewOf(worldOf(without), a);
    for (const f2 of [withHidden, shownThenHidden]) {
      const w = worldOf(f2);
      // the revisions of the fake world follow the stored place, which the hidden record does not change for the others
      assert.deepEqual(viewOf(w, a), base);
      assert.ok(!JSON.stringify(viewOf(w, a)).includes('secret'));
    }
  }
  assert.equal(viewEnv(worldOf(withHidden), GM)?.objects.length, 3);
});

test('no server-made id equals or contains a library id', () => {
  const tpl = 'vending-machine';
  const ids = Array.from({ length: 50 }, () => newId());
  const f = addObjects({ scene: 'example', block: true, seq: 0, objects: [], undo: [], redo: [] },
    ids.map(() => ({ body: BOX, name: 'Торговый автомат', p: [0, 0, 0] as [number, number, number], tpl })), ids, 1) as ObjectsFile;
  assert.equal(f.objects.length, 50);
  for (const o of f.objects) {
    assert.equal(o.tpl, tpl);
    assert.ok(o.id !== tpl && !o.id.includes(tpl) && !o.id.includes('vending') && !o.id.includes('machine'), o.id);
    for (const a of BELOW) assert.ok(!JSON.stringify(viewEnv(worldOf(f), a)).includes(tpl));
  }
});
