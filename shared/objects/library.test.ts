import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Issue } from '../issue.ts';
import type { LibraryItem, ObjectsFile } from '../model.ts';
import { ORDER } from '../stable-json.ts';
import { libraryItem } from '../validate.ts';
import { itemObject, LIBRARY_VERSION, parseLibraryFile, printLibraryItem } from './library.ts';
import { addObjects } from './rules.ts';
import { legacyOf } from './v1-kit.ts';

// Every shape in this file is valid: a wrong shape as an issue is pinned where the strict reader is.
const LOOK = { body: 'haze', pattern: 'flames', fill: 0.5, edge: 0.8, motion: 'drift' } as const;

function item(id: string, body: LibraryItem['body'], extra: Partial<LibraryItem> = {}): LibraryItem {
  return {
    id, group: 'Школа', name: 'Торговый автомат', note: 'Гудит и светится.', body, hp: 0, tough: 0, solid: true, walk: false, shatter: false,
    hidden: false, aura: null, rounds: null, ...extra,
  };
}

const ITEMS: LibraryItem[] = [
  item('vending-machine', { kind: 'shape', shape: { kind: 'parts', parts: [
    { kind: 'box', size: [0.95, 1.85, 0.8], at: [0, 0.05, 0], color: '#b3262d', mat: 'metal' },
    { kind: 'box', size: [0.6, 1, 0.04], at: [-0.12, 0.7, 0.4], ry: 0.5, color: '#9fd3e6', mat: 'glass' },
    { kind: 'cyl', r: 0.2, top: 0.1, h: 1, at: [0, 0, 0], color: '#2b2b2f' },
    { kind: 'ball', r: 0.3, at: [0, 1, 0], color: '#ffffff', mat: 'glow' },
  ] } }, { hp: 30, tough: 5, shatter: true, aura: { r: 1.2, h: 0.5, look: { ...LOOK }, color: '#00ff00' } }),
  item('statue', { kind: 'shape', shape: { kind: 'model', asset: '0123456789abcdef0123.glb', yaw: 270, height: 2.4, color: '#888888' } }, { hidden: true }),
  item('rope', { kind: 'shape', shape: { kind: 'tube', pts: [[0, 0, 0], [1, 0.5, 0], [2, 0, 1]], r: 0.05, color: '#123456', mat: 'matte' } }),
  item('dais', { kind: 'shape', shape: { kind: 'prism', axis: 'y', outline: [[0, 0], [3, 0], [3, 2.5], [0, 2.5]], h: 0.3, color: '#cccccc' } }, { solid: false, walk: true }),
  item('fire', { kind: 'zone', area: { shape: 'circle', r: 1.5 }, h: 2, look: { ...LOOK }, color: '#ff6600' }, { group: 'Эффекты', solid: false, rounds: 3 }),
  item('wall', { kind: 'zone', area: { shape: 'line', len: 9, w: 0.3 }, h: 3, look: { ...LOOK, body: 'wall' }, color: '#3366ff' }, { group: 'Эффекты' }),
  item('cone', { kind: 'zone', area: { shape: 'cone', len: 4.5, half: 0.524 }, h: 1, look: { ...LOOK, body: 'flat' }, color: '#ffffff' }, { solid: false }),
  item('mat', { kind: 'zone', area: { shape: 'rect', len: 2, w: 1 }, h: 0, look: { ...LOOK, pattern: 'grid' }, color: '#000000' }, { solid: false }),
  item('pool', { kind: 'zone', area: { shape: 'poly', pts: [[0, 0], [2, 0], [2, 1], [0, 1]] }, h: 0.5, look: { ...LOOK, pattern: 'pool' }, color: '#0044aa' }, { solid: false }),
];

function read(raw: unknown, id: string) {
  const r = parseLibraryFile(raw, id);
  assert.ok(r.ok, JSON.stringify(!r.ok && r.issues));
  return r;
}

test('a file of each body makes a round trip', () => {
  for (const it of ITEMS) {
    const text = printLibraryItem(it);
    const r = read(JSON.parse(text), it.id);
    assert.deepEqual(r.warnings, [], it.id);
    assert.deepEqual(r.value, it, it.id);
    assert.equal(printLibraryItem(r.value), text, it.id);
  }
});

test('the text starts with the version and has the keys of ORDER.library in order', () => {
  const raw = JSON.parse(printLibraryItem(ITEMS[0]));
  assert.equal(LIBRARY_VERSION, 1);
  // `cost`, `dc` and `defects` are written only for a thing of the catalog of «Созидание», `by` only for a player's thing,
  // `submitter` only in a draft
  // `mech`, `traits` and `lists` only when the item has them
  const construct = new Set(['lists', 'cost', 'dc', 'defects', 'by', 'submitter', 'mech', 'traits']);
  assert.deepEqual(Object.keys(raw), ORDER.library.keys.filter((k) => !construct.has(k)));
  const full: LibraryItem = {
    ...ITEMS[0], lists: ['construct'], cost: 2, dc: 14, defects: 'Огнестрел', by: 'hero', submitter: 'hero',
    mech: { kind: 'door', hinge: [-0.45, 0], angle: 1.571 }, traits: { portable: {} },
  };
  assert.deepEqual(Object.keys(JSON.parse(printLibraryItem(full))), ORDER.library.keys);
  assert.equal(raw.v, LIBRARY_VERSION);
  assert.ok(printLibraryItem(ITEMS[0]).startsWith('{\n  "v": 1,\n  "id": "vending-machine",\n  "group": "Школа",\n'));
});

test('a missing member takes its default, the solid and the platform by the body, shatter by the hit points', () => {
  const box = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#886644' }] } } as const;
  const bare = read({ name: 'Ящик', body: box }, 'crate');
  assert.deepEqual(bare.warnings, []);
  assert.deepEqual(bare.value, {
    id: 'crate', group: '', name: 'Ящик', note: '', body: box, hp: 0, tough: 0, solid: true, walk: false, shatter: false, hidden: false, aura: null, rounds: null,
  });
  assert.equal(read({ name: 'Ящик', body: box, hp: 6 }, 'crate').value.shatter, true);
  assert.deepEqual([read({ name: 'Зона', body: ITEMS[4].body }, 'z').value.solid, read({ name: 'Зона', body: ITEMS[4].body }, 'z').value.walk], [false, false]);
  const low = read({ name: 'Помост', body: ITEMS[3].body }, 'd').value;
  assert.deepEqual([low.solid, low.walk], [false, true]);
  const missing = parseLibraryFile({ body: box }, 'crate');
  assert.ok(!missing.ok && missing.issues.some((i) => i.path === '/name' && i.code === 'missing'));
});

test('an unknown key is kept with a warning and written after the known ones', () => {
  const r = read({ ...JSON.parse(printLibraryItem(ITEMS[2])), author: 'ведущий' }, 'rope');
  assert.deepEqual(r.warnings.map((w) => [w.path, w.code, w.level]), [['/author', 'unknown-key', 'warn']]);
  const keys = Object.keys(JSON.parse(printLibraryItem(r.value)));
  assert.equal(keys[keys.length - 1], 'author');
});

test('a newer version is refused, a broken one too; the id must equal the file name', () => {
  const raw = JSON.parse(printLibraryItem(ITEMS[1]));
  const newer = parseLibraryFile({ ...raw, v: 2 }, 'statue');
  assert.ok(!newer.ok && newer.issues[0].code === 'version' && newer.issues[0].path === '/v');
  for (const v of [0, 1.5, 'один']) {
    const r = parseLibraryFile({ ...raw, v }, 'statue');
    assert.ok(!r.ok && r.issues[0].code === 'version', String(v));
  }
  const other = parseLibraryFile(raw, 'other-name');
  assert.ok(!other.ok && other.issues.some((i) => i.path === '/id' && i.code === 'id-mismatch'));
  const notObject = parseLibraryFile([raw], 'statue');
  assert.ok(!notObject.ok && notObject.issues[0].code === 'type');
});

test('a wrong value is an issue with its pointer; a piece or a claim is no library body', () => {
  const raw = JSON.parse(printLibraryItem(ITEMS[4]));
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ ...raw, hp: -1 }, '/hp'], [{ ...raw, rounds: 0 }, '/rounds'], [{ ...raw, body: { ...raw.body, h: 99 } }, '/body/h'],
    [{ ...raw, body: { kind: 'piece' } }, '/body/kind'], [{ ...raw, body: { ...raw.body, extra: 1 } }, '/body/extra'],
  ];
  for (const [bad, path] of cases) {
    const r = parseLibraryFile(bad, 'fire');
    assert.ok(!r.ok && r.issues.some((i) => i.path === path && i.level === 'error'), path);
  }
});

// ── behaviours and the old states of a door ───

const BOX: LibraryItem['body'] = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#886644' }] } };

test('an item keeps its behaviours: they print after the sheet, in the order of the registry, and read back', () => {
  const crate = item('crate', BOX, { traits: { portable: {}, control: { who: 'party', may: ['move', 'carry'] } } });
  const text = printLibraryItem(crate);
  const r = read(JSON.parse(text), 'crate');
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.value, crate);
  assert.equal(printLibraryItem(r.value), text);
  const keys = Object.keys(JSON.parse(text));
  assert.equal(keys[keys.length - 1], 'traits');
  assert.deepEqual(Object.keys(JSON.parse(text).traits), ['control', 'portable']);
});

test('in a file an unknown behaviour stays with a warning, one that does not read or suit the body goes with one', () => {
  const raw = JSON.parse(printLibraryItem(item('crate', BOX)));
  const kept = read({ ...raw, traits: { 'pack.mark': { cost: 1 }, portable: {} } }, 'crate');
  assert.deepEqual(kept.warnings.map((w) => [w.path, w.code, w.level]), [['/traits/pack.mark', 'unknown-key', 'warn']]);
  assert.deepEqual(kept.value.traits, { 'pack.mark': { cost: 1 }, portable: {} });
  assert.ok(printLibraryItem(kept.value).includes('"pack.mark": {'));

  const bad = read({ ...raw, traits: { control: { who: 'party', may: [] }, portable: {} } }, 'crate');
  assert.deepEqual(bad.warnings.map((w) => [w.path, w.level]), [['/traits/control', 'warn']]);
  assert.deepEqual(bad.value.traits, { portable: {} });

  const zone = JSON.parse(printLibraryItem(ITEMS[4]));
  const misfit = read({ ...zone, traits: { portable: {} } }, 'fire');
  assert.deepEqual(misfit.warnings.map((w) => [w.path, w.level]), [['/traits/portable', 'warn']]);
  assert.equal(Object.hasOwn(misfit.value, 'traits'), false);

  for (const empty of [{}, 5]) assert.equal(Object.hasOwn(read({ ...raw, traits: empty }, 'crate').value, 'traits'), false);
});

test('a request\'s item names known behaviours only, each suiting the body', () => {
  const ok = (v: unknown) => {
    const out: Issue[] = [];
    return { value: libraryItem(v, '', out, {}), errors: out.filter((i) => i.level === 'error').map((i) => i.path) };
  };
  const crate = item('crate', BOX, { traits: { trap: { armed: true, note: 'Игла с ядом' } } });
  assert.deepEqual(ok(crate).value, crate);
  assert.deepEqual(ok({ ...crate, traits: { 'pack.mark': {} } }).errors, ['/traits/pack.mark']);
  assert.deepEqual(ok({ ...ITEMS[4], traits: { portable: {} } }).errors, ['/traits/portable']);
});

test('an object placed from an item gets its behaviours made fresh, and its door', () => {
  const chest = item('chest', BOX, {
    mech: { kind: 'door', hinge: [-0.5, 0], angle: 1.571 },
    traits: { container: { inside: 'Тридцать монет', shown: true }, portable: {} },
  });
  const empty: ObjectsFile = { scene: 's', block: true, seq: 0, objects: [], undo: [], redo: [] };
  const f = addObjects(empty, [{ ...itemObject(chest), p: [1, 0, 2] }], ['chest-1'], 5);
  assert.ok(f !== 'limit');
  const o = f.objects[0];
  assert.equal(o.tpl, 'chest');
  assert.deepEqual(legacyOf(o).traits, { container: { inside: 'Тридцать монет', shown: true }, portable: {} });
  assert.notEqual(o.traits.container, chest.traits!.container);
  assert.deepEqual(legacyOf(o).mech, chest.mech);
  assert.deepEqual(legacyOf(o).state, { v: 'closed', from: 'closed', since: 5 });
  // without them the object has neither
  const bare = addObjects(empty, [{ ...itemObject(item('crate', BOX)), p: [0, 0, 0] }], ['crate-1'], 5);
  assert.ok(bare !== 'limit');
  assert.deepEqual(bare.objects[0].traits, {});
});

test('a door, a cage and named states read from a file; a lever\'s link and the states of a zone do not', () => {
  const raw = JSON.parse(printLibraryItem(item('door', BOX)));
  const door = { kind: 'door', hinge: [-0.45, 0], angle: 1.571 };
  assert.deepEqual(read({ ...raw, mech: door }, 'door').value.mech, door);
  const linked = parseLibraryFile({ ...raw, mech: { kind: 'lever', hinge: [0, 1, 0], axis: 'x', angle: -1, link: { target: 'gate', down: 'open', up: 'closed' } } }, 'door');
  assert.ok(!linked.ok && linked.issues.some((i) => i.path === '/mech/link' && i.level === 'error'));
  const zone = JSON.parse(printLibraryItem(ITEMS[4]));
  const z = parseLibraryFile({ ...zone, mech: door }, 'fire');
  assert.ok(!z.ok && z.issues.some((i) => i.path === '/mech' && i.level === 'error'));
});
