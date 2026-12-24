import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERMISSIVE_HOOKS } from '../hooks.ts';
import type { Issue } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import type { Id, ObjectBody, ObjectsFile, Piece, SceneObject, UndoStep, Vec2, Vec3, Wreck } from '../model.ts';
import { withHp } from './legacy.ts';
import { migrate } from '../migrate.ts';
import { ORDER, printAbility, printObjects } from '../stable-json.ts';
import { parseAbilityFile, parseObjectsFile } from '../validate.ts';
import { fromLegacy, legacyOf } from './v1-kit.ts';
import type { LegacyObject } from './v1-kit.ts';

// Every shape in this file is valid, with numbers already on the grid the readers round to, so that a round trip is exact.
const BOX: ObjectBody = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.95, 1.85, 0.8], at: [0, 0.05, 0], color: '#b3262d', mat: 'metal' }] } };
const MODEL: ObjectBody = { kind: 'shape', shape: { kind: 'model', asset: '0123456789abcdef0123.glb', yaw: 90, height: 1.8, color: '#888888' } };
const LOOK = { body: 'haze', pattern: 'flames', fill: 0.5, edge: 0.8, motion: 'drift' } as const;
const ZONE: ObjectBody = { kind: 'zone', area: { shape: 'circle', r: 1.5 }, h: 2, look: { ...LOOK }, color: '#ff6600' };
const PIECE_BODY: ObjectBody = { kind: 'piece', frame: [1.25, -2, 1.571] };
/** Another thing of the scene file, without a frame. */
const THING: ObjectBody = { kind: 'piece' };

/** A convex outline of n points on a circle: it never crosses itself. */
const roundOutline = (n: number, r: number): Vec2[] =>
  Array.from({ length: n }, (_, i) => [Math.round(r * Math.cos((2 * Math.PI * i) / n) * 1000) / 1000 + 0, Math.round(r * Math.sin((2 * Math.PI * i) / n) * 1000) / 1000 + 0]);
const tubePoints = (n: number): Vec3[] => Array.from({ length: n }, (_, i) => [i * 0.125, Math.round(Math.sin(i) * 1000) / 1000 + 0, 0.5]);
const prism = (axis: 'y' | 'z', outline: Vec2[], h: number): ObjectBody => ({ kind: 'shape', shape: { kind: 'prism', axis, outline, h, color: '#cccccc', mat: 'glass' } });
const tube = (n: number): ObjectBody => ({ kind: 'shape', shape: { kind: 'tube', pts: tubePoints(n), r: 0.05, color: '#123456' } });
const WALL = prism('z', [[0, 0], [3, 0], [3, 2.5], [0, 2.5]], 0.2);

const QS: Array<Piece['q']> = [[0.6, 0, 0, 0.8], [0, 0.8, 0, 0.6], [0, 0, 0, 1]];
/** A rough block of 8 corners and 6 faces, as a break makes. */
function block(i: number, c = 0): Piece {
  const a = 120 + (i % 7) * 37;
  const b = 95 + (i % 5) * 41;
  return {
    c, o: [1.25 + i * 0.011, 0.5, -2.375], v: [-a, -b, -a, a, -b, -a, a, b, -a, -a, b, -a, -a, -b, a, a, -b, a, a, b, a, -a, b, a],
    f: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]], p: [2.5 + i * 0.013, 0.104, -1.875], q: QS[i % 3],
  };
}
const wreck = (at: number, n: number, hpBefore: number | null = null): Wreck => ({ at, hpBefore, colors: ['#b3262d', '#2b2b2f'], pieces: Array.from({ length: n }, (_, i) => block(i, i % 2)) });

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

const file = (objects: SceneObject[], extra: Partial<ObjectsFile> = {}): ObjectsFile => ({ scene: 'example', block: true, seq: 0, objects, undo: [], redo: [], ...extra });

/** As the store reads a file: migrated to the current version (a file without "v" is version 1), then parsed. */
function parsed(raw: unknown, refs = {}): { value: ObjectsFile; warnings: Issue[] } {
  const m = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? migrate('objects', raw as Record<string, unknown>) : null;
  const r = parseObjectsFile(m?.ok ? m.raw : raw, 'example', refs);
  assert.ok(r.ok, JSON.stringify(!r.ok && r.issues));
  return { value: r.value, warnings: r.warnings };
}

/** The file as it comes from the disk: through its text. */
const fromText = (f: ObjectsFile) => JSON.parse(printObjects(f));

function fullFile(): ObjectsFile {
  const objects = [
    obj('locker', BOX, {
      tpl: 'locker', name: 'Шкафчик 3', note: 'Помятый, дверца приоткрыта.', gmNotes: 'Внутри записка.', p: [1.5, 0, -2.25], ry: -1.571, s: 1.25,
      hp: 3, hpMax: 10, tough: 5, shatter: true, aura: { r: 1.2, h: 0.5, look: { ...LOOK, body: 'flat' }, color: '#00ff00' }, since: 1000,
    }),
    obj('door', PIECE_BODY, { p: [0, 0, 0.5], base: { name: 'Дверь', note: 'Старая', solid: true, walk: false }, name: 'Дверь', note: 'Старая', hp: 0, hpMax: 12, wreck: wreck(4000, 3, 12) }),
    obj('floor', THING, { gone: true }),
    obj('fire', ZONE, { solid: true, rounds: { left: 2, of: 3 }, by: 'Катя', ability: 'fire-bolt', cast: { id: 'k1', token: 't1', char: 'yuki' }, since: 3500 }),
    obj('wall', WALL, { hidden: true, hp: 9, hpMax: 9 }),
    obj('rope', tube(12), { walk: false, solid: false }),
    obj('statue', MODEL),
    obj('dais', prism('y', roundOutline(8, 1.5), 0.3), { solid: false, walk: true }),
    obj('beam', { kind: 'zone', area: { shape: 'poly', pts: [[0, 0], [2, 0], [2, 1]] }, h: 3, look: { ...LOOK, body: 'wall' }, color: '#3366ff' }),
  ];
  const undo: UndoStep[] = [
    { label: 'объект «Шкафчик 3»', at: 900, objects: [{ id: 'locker', was: null }] },
    { label: 'разрушение «Дверь»', at: 4000, objects: [{ id: 'door', was: obj('door', PIECE_BODY, { hp: 12, hpMax: 12 }) }] },
    { label: 'преграды', at: 4100, objects: [], block: true },
  ];
  const redo: UndoStep[] = [{ label: 'хиты «Шкафчик 3»', at: 5000, objects: [{ id: 'locker', was: withHp(objects[0], { hp: 1 }) }] }];
  return file(objects, { block: false, seq: 17, undo, redo });
}

// ── The parser ───────────────────────────────────────────────────────────────

test('an empty file is the empty state', () => {
  const empty = { scene: 'example', block: true, seq: 0, objects: [], undo: [], redo: [] };
  assert.deepEqual(parsed({}), { value: empty, warnings: [] });
  assert.deepEqual(parsed({ v: 1 }), { value: empty, warnings: [] });
  assert.deepEqual(parsed({ v: 1, ...empty }).value, empty);
  const other = parseObjectsFile({ scene: 'другая' }, 'example');
  assert.ok(!other.ok && other.issues[0].code === 'id-mismatch');
});

test('a full file makes a round trip through printObjects unchanged, in the order of 6.1', () => {
  const f = fullFile();
  const text = printObjects(f);
  const back = parsed(JSON.parse(text));
  assert.deepEqual(back.warnings, []);
  assert.deepEqual(back.value, f);
  assert.equal(printObjects(back.value), text);
  const raw = JSON.parse(text);
  assert.deepEqual(Object.keys(raw), ['v', 'scene', 'block', 'seq', 'objects', 'undo', 'redo']);
  assert.equal(raw.v, 2);
  const declared = ['id', 'body', 'tpl', 'base', 'name', 'note', 'gmNotes', 'p', 'ry', 's', 'hidden', 'gone', 'solid', 'walk', 'since', 'wreck', 'traits'];
  for (const o of raw.objects) assert.deepEqual(Object.keys(o), declared);
  assert.deepEqual(Object.keys(raw.objects[0].traits), ['hp', 'aura']);
  assert.deepEqual(Object.keys(raw.objects[0].traits.hp), ['cur', 'max', 'tough', 'at0']);
  assert.deepEqual(Object.keys(raw.objects[3].traits), ['lasting', 'origin']);
  assert.deepEqual(Object.keys(raw.objects[1].wreck), ['at', 'hpBefore', 'colors', 'pieces']);
  assert.deepEqual(Object.keys(raw.objects[1].wreck.pieces[0]), ['c', 'o', 'v', 'f', 'p', 'q']);
  assert.deepEqual(Object.keys(raw.undo[2]), ['label', 'at', 'objects', 'block']);
  assert.deepEqual(Object.keys(raw.objects[3].traits.origin.cast), ['id', 'token', 'char']);
  assert.deepEqual(Object.keys(raw.objects[3].body), ['kind', 'area', 'h', 'look', 'color']);
});

test('the key order of a hand-shuffled file is put right by the printer', () => {
  const f = fullFile();
  const shuffled = JSON.parse(printObjects(f), (_key, v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v));
  assert.equal(printObjects(parsed(shuffled).value), printObjects(f));
});

test('each broken thing is left out with one warning that names its path, and the rest loads', () => {
  const raw = fromText(fullFile());
  delete raw.objects[2].name;
  raw.objects[1].wreck.colors = 'red';
  raw.undo[1].label = '';
  raw.redo[0].objects[0].was.id = 'other';
  const { value, warnings } = parsed(raw);
  assert.deepEqual(warnings.map((w) => [w.path, w.level]).sort(), [
    ['/objects/1/wreck', 'warn'], ['/objects/2', 'warn'],
    ['/redo/0', 'warn'], ['/undo/1', 'warn'],
  ]);
  assert.deepEqual(value.objects.map((o) => o.id), ['locker', 'door', 'fire', 'wall', 'rope', 'statue', 'dais', 'beam']);
  assert.equal(value.objects[1].wreck, null);
  assert.deepEqual(value.undo.map((s) => s.label), ['объект «Шкафчик 3»', 'преграды']);
  assert.deepEqual(value.redo, []);
  const notList = parsed({ objects: { a: 1 } });
  assert.deepEqual([notList.value.objects, notList.warnings.map((w) => w.path)], [[], ['/objects']]);
  const badSeq = parsed({ seq: -4, block: 'да' });
  assert.deepEqual([badSeq.value.seq, badSeq.value.block, badSeq.warnings.map((w) => w.path).sort()], [0, true, ['/block', '/seq']]);
});

test('unknown keys are dropped at every level, without a word', () => {
  const raw = fromText(fullFile());
  const mark = { stray: 'МЕТКА' };
  for (const at of [raw, raw.objects[0], raw.objects[0].body, raw.objects[0].body.shape, raw.objects[0].body.shape.parts[0],
    raw.objects[1].base, raw.objects[1].wreck, raw.objects[1].wreck.pieces[0],
    raw.objects[3].body.area, raw.undo[1], raw.undo[1].objects[0],
    raw.undo[1].objects[0].was, raw.objects[2].body]) Object.assign(at, mark);
  const { value, warnings } = parsed(raw);
  assert.deepEqual(warnings, []);
  assert.ok(!JSON.stringify(value).includes('stray'));
  assert.deepEqual(value, fullFile());
});

test('N2, N3, N6, N7 and N12 are fitted by the parser', () => {
  const raw = fromText(file([
    obj('a', BOX, { gone: true, rounds: { left: 1, of: 2 }, cast: { id: 'k', token: 't', char: null }, base: { name: 'x', note: '', solid: true, walk: false } }),
    obj('z1', ZONE, { rounds: { left: 0, of: 3 } }),
    obj('z2', ZONE, { rounds: { left: 5, of: 3 } }),
    obj('z3', ZONE, { rounds: { left: 2000, of: 1500 } }),
    obj('b', BOX),
    obj('c', BOX),
    obj('p', PIECE_BODY, { name: 'Дверь', note: 'Скрипит', solid: false, walk: true, hidden: true, gone: true }),
  ]));
  delete raw.objects[6].base;
  raw.objects[0].traits.hp = { cur: 3.7, max: 0 };
  raw.objects[4].traits.hp = { cur: 200_000, max: -5 };
  raw.objects[5].traits.hp = { cur: -20_000, max: 150_000 };
  const { value, warnings } = parsed(raw);
  // a counter of rounds suits a zone alone
  assert.deepEqual(warnings.map((w) => w.path), ['/objects/0/traits/lasting']);
  const by = (id: Id) => legacyOf(value.objects.find((o) => o.id === id) as SceneObject);
  assert.deepEqual([by('a').gone, by('a').rounds, by('a').cast, by('a').base, by('a').hp], [false, null, null, null, 4]);
  assert.deepEqual([by('z1').rounds, by('z2').rounds, by('z3').rounds], [{ left: 1, of: 3 }, { left: 3, of: 3 }, { left: 999, of: 999 }]);
  assert.deepEqual([by('b').hp, by('b').hpMax, by('c').hp, by('c').hpMax], [LIMITS.hp[1], 0, LIMITS.hp[0], LIMITS.hpMax[1]]);
  const p = by('p');
  assert.deepEqual(p.base, { name: 'Дверь', note: 'Скрипит', solid: false, walk: true });
  assert.deepEqual([p.gone, p.hidden], [true, false]);
});

test('missing members take their defaults, the solid and the platform by the body', () => {
  const { value, warnings } = parsed({
    objects: [
      { id: 'a', body: BOX, name: 'Ящик', hpMax: 6 },
      { id: 'z', body: ZONE, name: 'Огонь' },
      { id: 'd', body: prism('y', [[0, 0], [1, 0], [1, 1]], 0.4), name: 'Помост' },
      { id: 'p', body: { kind: 'piece' }, name: 'Дверь', note: 'Скрипит' },
    ],
  });
  assert.deepEqual(warnings, []);
  assert.deepEqual(value.objects[0], obj('a', BOX, { name: 'Ящик', hp: 6, hpMax: 6, shatter: true }));
  assert.deepEqual([value.objects[1].solid, value.objects[1].walk], [false, false]);
  assert.deepEqual([value.objects[2].solid, value.objects[2].walk], [false, true]);
  assert.deepEqual(value.objects[3].base, { name: 'Дверь', note: 'Скрипит', solid: true, walk: false });
});

test('every cap: objects, zones, models, pieces, the pieces of a wreck, the steps', () => {
  const boxes = parsed(fromText(file(Array.from({ length: LIMITS.objects + 1 }, (_, i) => obj(`o${i}`, BOX)))));
  assert.equal(boxes.value.objects.length, LIMITS.objects);
  assert.deepEqual(boxes.warnings.map((w) => w.path), [`/objects/${LIMITS.objects}`]);
  const zones = parsed(fromText(file(Array.from({ length: LIMITS.zones + 2 }, (_, i) => obj(`z${i}`, ZONE)))));
  assert.equal(zones.value.objects.length, LIMITS.zones);
  assert.equal(zones.warnings.length, 2);
  const models = parsed(fromText(file([...Array.from({ length: LIMITS.objectModels + 1 }, (_, i) => obj(`m${i}`, MODEL)), obj('a', BOX)])));
  assert.deepEqual(models.value.objects.map((o) => o.id).slice(-2), [`m${LIMITS.objectModels - 1}`, 'a']);
  const dup = parsed(fromText(file([obj('a', BOX, { name: 'Первый' }), obj('a', BOX, { name: 'Второй' })])));
  assert.deepEqual([dup.value.objects.map((o) => o.name), dup.warnings.map((w) => w.path)], [['Первый'], ['/objects/1']]);
  const wrecks = Array.from({ length: 32 }, (_, i) => obj(`b${i}`, BOX, { wreck: wreck(1000 + i, LIMITS.wreckPieces) }));
  const pieces = parsed(fromText(file(wrecks)));
  const counts = pieces.value.objects.map((o) => o.wreck?.pieces.length);
  assert.equal(counts.reduce((n, c) => (n ?? 0) + (c ?? 0), 0), 31 * LIMITS.wreckPieces);
  assert.equal(counts[31], 0, 'the newest wreck is emptied first');
  assert.ok(pieces.value.objects[31].wreck !== null, 'the wreck stays');
  const fat = fromText(file([obj('b', BOX, { wreck: wreck(1, 3) })]));
  fat.objects[0].wreck.pieces = Array.from({ length: LIMITS.wreckPieces + 1 }, (_, i) => block(i));
  assert.equal(parsed(fat).value.objects[0].wreck?.pieces.length, LIMITS.wreckPieces);
  const steps = Array.from({ length: LIMITS.objectUndo + 5 }, (_, i): UndoStep => ({ label: `шаг ${i}`, at: i, objects: [] }));
  const journal = parsed(fromText(file([], { undo: steps, redo: steps.slice(0, 3) })));
  assert.equal(journal.value.undo.length, LIMITS.objectUndo);
  assert.equal(journal.value.undo[0].label, 'шаг 5');
  assert.equal(journal.value.redo.length, 3);
});

test('a model shape whose asset is not a model of the index keeps its object with a warning', () => {
  const raw = fromText(file([obj('statue', MODEL), obj('a', BOX)]));
  const missing = parsed(raw, { asset: () => null });
  assert.deepEqual([missing.value.objects.length, missing.warnings.map((w) => [w.path, w.code])], [2, [['/objects/0/body/shape/asset', 'ref']]]);
  assert.deepEqual(parsed(raw, { asset: () => 'model' }).warnings, []);
});

// ── The printer ──────────────────────────────────────────────────────────────

test('a piece, a tube\'s points, an outline, the colours and a frame are each one line however long', () => {
  const big: Piece = { ...block(0), v: Array.from({ length: 3 * LIMITS.pieceVerts }, (_, i) => (i * 137) % 4000 - 2000), f: Array.from({ length: LIMITS.pieceFaces }, (_, i) => [i % 24, (i + 1) % 24, (i + 2) % 24]) };
  const f = file([
    obj('rope', tube(LIMITS.tubePoints)),
    obj('slab', prism('z', roundOutline(LIMITS.outlinePoints, 3), 0.2)),
    obj('door', PIECE_BODY, { wreck: { at: 1, hpBefore: null, colors: ['#111111', '#222222', '#333333', '#444444', '#555555', '#666666', '#777777', '#888888'], pieces: [big, block(1)] } }),
    obj('area', { kind: 'zone', area: { shape: 'poly', pts: roundOutline(LIMITS.outlinePoints, 10) }, h: 1, look: { ...LOOK }, color: '#ffffff' }),
  ]);
  const lines = printObjects(f).split('\n').map((l) => l.trim().replace(/,$/, ''));
  const rope = f.objects[0].body as { shape: { pts: Vec3[] } };
  const slab = f.objects[1].body as { shape: { outline: Vec2[] } };
  const area = f.objects[3].body as { area: { pts: Vec2[] } };
  for (const expected of [
    `"pts": ${JSON.stringify(rope.shape.pts)}`, `"outline": ${JSON.stringify(slab.shape.outline)}`, `"pts": ${JSON.stringify(area.area.pts)}`,
    JSON.stringify(big), JSON.stringify(block(1)),
    `"colors": ${JSON.stringify(f.objects[2].wreck?.colors)}`, `"frame": ${JSON.stringify([1.25, -2, 1.571])}`,
  ]) assert.ok(lines.includes(expected), expected.slice(0, 60));
  assert.ok(JSON.stringify(big).length > 100);
  assert.deepEqual(parsed(JSON.parse(printObjects(f))).value, f);
});

test('no order of today has the inline rule', () => {
  for (const [name, order] of Object.entries(ORDER)) {
    // the fog drawn by hand writes one action per line and an encounter one figurine, as the objects write their long lists
    if (name === 'objects' || name === 'library' || name === 'masks' || name === 'encounters') continue;
    assert.ok(!JSON.stringify(order).includes('inline'), name);
  }
});

test('the long fight of 6.2 prints under 1 MB', (t) => {
  const objects: SceneObject[] = [];
  for (let i = 0; i < 25; i++) objects.push(obj(`broken-${i}`, BOX, { name: `Парта ${i}`, hp: 0, hpMax: 8, shatter: true, wreck: wreck(10_000 + i, 20, 8), since: i }));
  for (let i = 0; i < 10; i++) objects.push(obj(`zone-${i}`, ZONE, { name: `Зона ${i}`, rounds: { left: 2, of: 3 }, by: 'Катя', ability: 'fire', cast: { id: `k${i}`, token: 't1', char: 'yuki' } }));
  for (let i = 0; i < 5; i++) objects.push(obj(`wall-${i}`, WALL, { name: `Стена ${i}`, hp: 20, hpMax: 20 }));
  for (let i = 0; i < 3; i++) objects.push(obj(`rope-${i}`, tube(60)));
  for (let i = 0; i < 3; i++) objects.push(obj(`slab-${i}`, prism('y', roundOutline(40, 2), 0.3), { solid: false, walk: true }));
  for (let i = 0; i < 20; i++) objects.push(obj(`piece-${i}`, PIECE_BODY, { p: [0, 0, 0.25], gmNotes: 'Сдвинута в бою.' }));
  for (let i = 0; i < 14; i++) objects.push(obj(`thing-${i}`, BOX, { name: `Вещь ${i}`, note: 'Обычная вещь на полу.', hp: 5, hpMax: 5, shatter: true }));
  assert.equal(objects.length, 80);
  const undo: UndoStep[] = Array.from({ length: LIMITS.objectUndo }, (_, i) => ({
    label: `разрушение «Парта ${i}»`, at: 10_000 + i, objects: [{ id: objects[i].id, was: { ...withHp(objects[i], { hp: 8 }), wreck: null } }, { id: objects[25 + (i % 15)].id, was: objects[25 + (i % 15)] }],
  }));
  const text = printObjects(file(objects, { seq: 120, undo }));
  const bytes = new TextEncoder().encode(text).length;
  t.diagnostic(`the long fight: ${bytes} bytes`);
  assert.ok(bytes < 1_000_000, `${bytes} bytes`);
  assert.equal(parseObjectsFile(JSON.parse(text), 'example').ok, true);
});

// ── The ability file ─────────────────────────────────────────────────────────

const ABILITY = {
  v: 1, id: 'barrier', name: 'Барьер', status: 'draft', remarks: [], icon: { glyph: '✦', color: '#7a5cff' }, description: 'Стена силы.', source: null,
  gmNotes: '', cost: 'действие', range: 30, target: { kind: 'point' }, fx: { blocks: [] },
};

test('parseAbilityFile reads leaves; the printer puts it right after target; an ability without it prints as before', () => {
  const leaves = { look: { body: 'wall', pattern: 'hex', fill: 0.3, edge: 0.9, motion: 'pulse' }, height: 10, solid: true, rounds: 3 };
  const r = parseAbilityFile({ ...ABILITY, leaves }, 'barrier', PERMISSIVE_HOOKS);
  assert.ok(r.ok, JSON.stringify(!r.ok && r.issues));
  assert.deepEqual(r.value.leaves, leaves);
  const printed = Object.keys(JSON.parse(printAbility(r.value, PERMISSIVE_HOOKS)));
  assert.deepEqual(printed.slice(printed.indexOf('target'), printed.indexOf('target') + 3), ['target', 'leaves', 'fx']);
  const plain = parseAbilityFile(ABILITY, 'barrier', PERMISSIVE_HOOKS);
  assert.ok(plain.ok);
  assert.ok(!Object.hasOwn(plain.value, 'leaves'));
  const text = printAbility(plain.value, PERMISSIVE_HOOKS);
  assert.ok(!text.includes('leaves'));
  const keys = Object.keys(JSON.parse(text));
  assert.deepEqual(keys, ['v', 'id', 'name', 'status', 'remarks', 'icon', 'description', 'source', 'gmNotes', 'cost', 'range', 'target', 'fx']);
  const bad = parseAbilityFile({ ...ABILITY, leaves: { look: { body: 'cube' } } }, 'barrier', PERMISSIVE_HOOKS);
  assert.ok(!bad.ok && bad.issues.some((i) => i.path.startsWith('/leaves/look')));
});
