// The behaviours of an object: one registry, and only the new behaviours
// live in `traits` for now — `control` (who of the players may do what) and `portable` (may be taken in hand). The old
// fields stay where they are until the migration of the file.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Issue } from '../../issue.ts';
import type { Id, ObjectBody, ObjectsFile, SceneObject } from '../../model.ts';
import { printObjects } from '../../stable-json.ts';
import { parseObjectsFile } from '../../validate.ts';
import { objectOp } from '../../validate/objects.ts';
import { viewObject } from '../../view.ts';
import { addObjects, isPristine, patchObject } from '../rules.ts';
import { TRAITS, traitFits } from './index.ts';
import { fromLegacy } from '../v1-kit.ts';
import type { LegacyObject } from '../v1-kit.ts';

const BOX: ObjectBody = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#886644' }] } };
const ZONE: ObjectBody = { kind: 'zone', area: { shape: 'circle', r: 1.5 }, h: 2, look: { body: 'haze', pattern: 'flames', fill: 0.5, edge: 0.8, motion: 'drift' }, color: '#ff6600' };
const WALL: ObjectBody = { kind: 'piece', frame: [0, 0, 0] };
const PIECE: ObjectBody = { kind: 'piece' };

function obj(id: Id, body: ObjectBody, extra: Partial<LegacyObject> = {}): SceneObject {
  const scene = body.kind === 'piece';
  return fromLegacy({
    id, body, tpl: null, base: scene ? { name: `Имя ${id}`, note: '', solid: true, walk: false } : null,
    name: `Имя ${id}`, note: '', gmNotes: '', p: [0, 0, 0], ry: 0, s: 1, hidden: false, gone: false,
    solid: body.kind !== 'zone', walk: false, hp: 0, hpMax: 0, tough: 0, shatter: false, aura: null, wreck: null,
    rounds: null, by: '', ability: null, cast: null, since: 0, ...extra,
  }, true);
}
const file = (...objects: SceneObject[]): ObjectsFile => ({ scene: 'example', block: true, seq: 0, objects, undo: [], redo: [] });

test('every behaviour of the registry has its id, a reader, a key order, a fresh value, a view and a rule of bodies', () => {
  assert.deepEqual([...TRAITS.keys()].sort(), ['aura', 'container', 'control', 'door', 'hp', 'jjk.cursed', 'jjk.made', 'jjk.memo', 'lasting', 'lever', 'light', 'origin', 'picture', 'portable', 'route', 'states', 'trap']);
  for (const [id, def] of TRAITS) {
    assert.equal(def.id, id);
    assert.equal(typeof def.read, 'function', id);
    assert.ok(Array.isArray(def.order.keys), id);
    assert.equal(typeof def.fresh, 'function', id);
    assert.equal(typeof def.view, 'function', id);
    assert.equal(typeof def.fits, 'function', id);
  }
});

test('control fits everything but the walls and floors of a room; portable only a figure or a scene thing', () => {
  assert.deepEqual([BOX, ZONE, PIECE, WALL].map((body) => traitFits('control', body)), [true, true, true, false]);
  assert.deepEqual([BOX, ZONE, PIECE, WALL].map((body) => traitFits('portable', body)), [true, false, true, false]);
  assert.equal(traitFits('nonsense', BOX), false);
});

test('the file keeps the behaviours; one that does not read or does not fit its body goes with a warning; an unknown one stays', () => {
  const raw = JSON.parse(JSON.stringify(file(
    obj('crate', BOX, { traits: { control: { who: 'party', may: ['move', 'operate'] }, portable: {} } }),
    obj('cart', BOX, { traits: { control: { who: ['ilya', 'mio'], may: ['move', 'fly'] } } as never }),
    obj('fog', ZONE, { traits: { portable: {} } }),
    obj('chest', BOX, { traits: { 'pack.mark': { x: 1 } } }),
    obj('plain', BOX, { traits: {} }),
  )));
  const r = parseObjectsFile(raw, 'example');
  assert.ok(r.ok);
  const by = (id: Id) => r.value.objects.find((o) => o.id === id) as SceneObject;
  assert.deepEqual(by('crate').traits, { control: { who: 'party', may: ['move', 'operate'] }, portable: {} });
  assert.deepEqual(by('cart').traits, {});
  assert.deepEqual(by('fog').traits, {});
  assert.deepEqual(by('chest').traits, { 'pack.mark': { x: 1 } });
  assert.deepEqual(by('plain').traits, {});
  const paths = r.warnings.map((i) => i.path);
  assert.ok(paths.includes('/objects/1/traits/control'), paths.join());
  assert.ok(paths.includes('/objects/2/traits/portable'), paths.join());
  assert.ok(paths.includes('/objects/3/traits/pack.mark'), paths.join());
});

test('the printed file puts traits last, control before portable, each value on one line', () => {
  const text = printObjects(file(obj('crate', BOX, { traits: { portable: {}, control: { may: ['move'], who: 'party' } as never } })));
  const at = text.indexOf('"traits"');
  assert.ok(at > text.indexOf('"since"'));
  assert.ok(text.indexOf('"control"', at) < text.indexOf('"portable"', at));
  assert.ok(text.includes('"control": {"who":"party","may":["move"]}'), text);
});

test('a player sees the known behaviours and nothing of an unknown one; the GM sees all', () => {
  const o = obj('crate', BOX, { traits: { control: { who: ['ilya'], may: ['carry'] }, portable: {}, 'jjk.secret': { what: 'ключ' } } });
  const pub = viewObject(o, 1, 'public', true, true, true, (id) => id === 'ilya');
  assert.equal(pub.view, 'public');
  assert.deepEqual((pub as { traits?: unknown }).traits, { control: { who: ['ilya'], may: ['carry'] }, portable: {} });
  assert.deepEqual((viewObject(o, 1, 'public') as { traits?: unknown }).traits, { portable: {} }, 'a grant to somebody else\'s character is not told');
  assert.deepEqual((viewObject(o, 1, 'gm') as SceneObject).traits, o.traits);
  assert.equal('traits' in viewObject(obj('plain', BOX), 1, 'public'), false);
});

test('a scene piece with a behaviour is no longer pristine: players must get it', () => {
  assert.equal(isPristine(obj('door', PIECE)), true);
  assert.equal(isPristine(obj('door', PIECE, { traits: { control: { who: 'party', may: ['operate'] } } })), false);
});

test('add and patch set behaviours; null takes one off; one that does not fit the body is refused', () => {
  const added = addObjects(file(), [{ body: BOX, name: 'Ящик', p: [0, 0, 0], traits: { portable: {} } }], ['crate'], 5);
  assert.notEqual(added, 'limit');
  const f = added as ObjectsFile;
  assert.deepEqual(f.objects[0].traits, { portable: {} });
  const given = patchObject(f, 'crate', { traits: { control: { who: 'party', may: ['move', 'operate'] } } }, 6) as ObjectsFile;
  assert.deepEqual(given.objects[0].traits, { portable: {}, control: { who: 'party', may: ['move', 'operate'] } });
  const taken = patchObject(given, 'crate', { traits: { control: null, portable: null } }, 7) as ObjectsFile;
  assert.deepEqual(taken.objects[0].traits, {});
  assert.equal(patchObject(file(obj('fog', ZONE)), 'fog', { traits: { portable: {} } }, 8), 'bad-input');
});

test('a request names only known behaviours, with values that read', () => {
  const ok = objectOp({ kind: 'patch', id: 'crate', set: { traits: { control: { who: ['ilya'], may: ['dismiss'] }, portable: null } } }, '/op', [], {});
  assert.deepEqual(ok, { kind: 'patch', id: 'crate', set: { traits: { control: { who: ['ilya'], may: ['dismiss'] }, portable: null } } });
  const out: Issue[] = [];
  assert.equal(objectOp({ kind: 'patch', id: 'crate', set: { traits: { 'pack.mark': {} } } }, '/op', out, {}), undefined);
  assert.equal(objectOp({ kind: 'patch', id: 'crate', set: { traits: { control: { who: 'party', may: ['move', 'move'] } } } }, '/op', [], {}), undefined);
  assert.equal(objectOp({ kind: 'add', items: [{ body: ZONE, name: 'Туман', p: [0, 0, 0], traits: { portable: {} } }] }, '/op', [], {}), undefined);
});

test('«Тайник» fits a figure or a scene thing; its contents reach players only once the GM shows them', () => {
  assert.deepEqual([BOX, ZONE, PIECE, WALL].map((body) => traitFits('container', body)), [true, false, true, false]);
  const closed = obj('chest', BOX, { traits: { container: { inside: 'Три серебряные монеты и записка.' } } });
  const v = viewObject(closed, 1, 'public');
  assert.ok(v.view === 'public');
  assert.equal(v.traits, undefined, 'a closed stash tells players nothing');
  const shown = obj('chest', BOX, { traits: { container: { inside: 'Три серебряные монеты и записка.', shown: true } } });
  const w = viewObject(shown, 1, 'public');
  assert.ok(w.view === 'public');
  assert.deepEqual(w.traits, { container: { inside: 'Три серебряные монеты и записка.' } });
  assert.ok(isPristine(obj('box', PIECE, { traits: { container: { inside: 'пусто' } } })), 'an untold stash keeps a piece untouched for players');
  assert.ok(!isPristine(obj('box', PIECE, { traits: { container: { inside: 'пусто', shown: true } } })));
  assert.equal(objectOp({ kind: 'patch', id: 'chest', set: { traits: { container: { inside: 'x', shown: false } } } }, '', [], {}) === undefined, true, 'shown is true or absent');
});

test('«Ловушка» fits a zone, a figure or a scene thing; players never learn of it', () => {
  assert.deepEqual([BOX, ZONE, PIECE, WALL].map((body) => traitFits('trap', body)), [true, true, true, false]);
  const plate = obj('plate', ZONE, { traits: { trap: { armed: true, note: 'Ловкость Сл 13, 2к6 колющего' } } });
  const v = viewObject(plate, 1, 'public');
  assert.ok(v.view === 'public');
  assert.equal(v.traits, undefined);
  assert.ok(isPristine(obj('floor-plate', PIECE, { traits: { trap: { armed: true, note: '' } } })));
  assert.ok(TRAITS.get('trap')?.secret === true && TRAITS.get('container')?.secret === true);
  assert.ok(TRAITS.get('control')?.secret !== true);
  const text = printObjects(file(plate));
  assert.ok(text.includes('"trap": {"armed":true,"note":"Ловкость Сл 13, 2к6 колющего"}'), text);
});

test('light: a thing or a zone, a reach within the limits, a colour of the list; players get it as it is', () => {
  const light = TRAITS.get('light');
  assert.ok(light && light.secret !== true);
  assert.deepEqual([BOX, ZONE, PIECE, WALL].map((body) => traitFits('light', body)), [true, true, false, false]);
  const torch = { r: 9, tone: 'fire', on: true };
  assert.deepEqual(light.read(torch, '', [], {}), torch);
  assert.equal(light.read({ ...torch, r: 0 }, '', [], {}), undefined);
  assert.equal(light.read({ ...torch, r: 500 }, '', [], {}), undefined);
  assert.equal(light.read({ ...torch, tone: 'red' }, '', [], {}), undefined);
  assert.equal(light.read({ r: 9, tone: 'fire' }, '', [], {}), undefined, 'whether it burns is said');
  const v = viewObject(obj('t', BOX, { traits: { light: torch } } as Partial<LegacyObject>), 1, 'public');
  assert.ok(v.view === 'public');
  assert.deepEqual(v.traits, { light: torch });
});

test('picture: two images of the store, a thing only, players get it as it is', () => {
  const pic = TRAITS.get('picture');
  assert.ok(pic && pic.secret !== true);
  assert.deepEqual([BOX, ZONE, PIECE, WALL].map((body) => traitFits('picture', body)), [true, false, false, false]);
  const out: Issue[] = [];
  const top = '0123456789abcdef0123.webp';
  const card = 'abcdef0123456789abcd.webp';
  assert.deepEqual(pic.read({ top, card }, '', out, {}), { top, card });
  assert.deepEqual(pic.read({ top }, '', out, {}), { top });
  assert.equal(out.length, 0);
  assert.equal(pic.read({ card }, '', [], {}), undefined, 'the picture from above is required');
  assert.equal(pic.read({ top: 'x.glb' }, '', [], {}), undefined, 'an image, not a model');
  assert.deepEqual(pic.view({ top, card }, { since: 0 }), { top, card });
  const o = obj('p', BOX, { traits: { picture: { top } } } as Partial<LegacyObject>);
  const v = viewObject(o, 1, 'public');
  assert.ok(v.view === 'public');
  assert.deepEqual(v.traits, { picture: { top } });
});
