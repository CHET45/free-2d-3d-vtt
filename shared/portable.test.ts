import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultLook } from './figure.ts';
import { defaultCharacter } from './model.ts';
import type { Ability, Character } from './model.ts';
import { makePortable, portableAbilityIds, portableAssetBytes, portableAssetIds, printPortable, readPortable } from './portable.ts';
import type { PortableAsset } from './portable.ts';
import { artId, glb, modelId, picture } from './portable-fixtures.ts';
import { HOOKS } from './schema.ts';
import { applySheetOps } from './sheet-ops.ts';
import { readsItem } from './sheet.ts';
import { parseCharacterFile } from './validate.ts';

const char = () => defaultCharacter('rin', 'pc', 'Рин', 'Ира', defaultLook());
function ability(id = 'flash'): Ability {
  return {
    id, name: 'Вспышка', icon: { glyph: '✦', color: '#8090ff' }, description: 'Вспыхивает свет.',
    source: null, gmNotes: '', cost: 'Действие', range: null, target: { kind: 'self' },
    roll: { hit: 'ce', damage: '1d6', save: { stat: 1, half: true } }, fx: { blocks: [{ type: 'beat', id: 'flash', at: 0 }] },
    status: 'draft', remarks: [],
  };
}

function file(c: Character, abilities: unknown[] = [], assets: unknown[] = []) {
  return { format: 'jjk-character', version: 1, character: { ...c, v: 2 }, abilities, assets,
    statLabels: ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'] };
}

function issue(raw: unknown, path: string, code: string): void {
  const r = readPortable(JSON.stringify(raw));
  assert.equal(r.ok, false, JSON.stringify(r.ok ? r.warnings : r.issues));
  assert.ok(r.issues.some((i) => i.path === path && i.code === code), JSON.stringify(r.issues));
}

test('round trip carries current sheet, ability animation and custom stat labels', () => {
  const c = char();
  c.level = 8;
  c.stats[2] = 15;
  c.abilities = ['flash'];
  c.bar.cells = [{ kind: 'technique', id: 'flash' }];
  const a = ability();
  const labels = ['А', 'Б', 'В', 'Г', 'Д', 'Е'];
  const b = makePortable(c, [a], [], labels);
  const text = printPortable(b);
  assert.equal(JSON.parse(text).character.v, 2);
  const r = readPortable(text);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.value.character.level, 8);
  assert.equal(r.value.character.stats[2], 15);
  assert.deepEqual(r.value.character.bar.cells, [{ kind: 'technique', id: 'flash' }]);
  assert.deepEqual(r.value.abilities, [a]);
  assert.deepEqual(r.value.statLabels, labels);
  assert.equal(printPortable(r.value), text);
});

test('the mark of stat names typed by the GM goes with the file, and a file without it reads as untouched', () => {
  const typed = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'];
  const own = readPortable(printPortable(makePortable(char(), [], [], typed, [], undefined, true)));
  assert.equal(own.ok, true, JSON.stringify(own));
  assert.deepEqual([own.value.statLabels, own.value.statLabelsOwn, own.warnings], [typed, true, []]);
  const plain = readPortable(printPortable(makePortable(char(), [], [], typed)));
  assert.equal(plain.ok && plain.value.statLabelsOwn, undefined);
  assert.equal(JSON.parse(printPortable(makePortable(char(), [], [], typed))).statLabelsOwn, undefined, 'older tables read the file as before');
});

test('a spoiled mark of typed stat names is skipped with a warning, and the names are read as untouched', () => {
  const typed = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'];
  for (const spoiled of [false, 'true', 1, null, {}]) {
    const file = { ...JSON.parse(printPortable(makePortable(char(), [], [], typed))), statLabelsOwn: spoiled };
    const r = readPortable(JSON.stringify(file));
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual([r.value.statLabels, r.value.statLabelsOwn], [typed, undefined]);
    assert.deepEqual(r.warnings.map((w) => [w.path, w.level]), [['/statLabelsOwn', 'warn']], JSON.stringify(spoiled));
  }
});

test('legacy sheets migrate and report missing media and ability definitions', () => {
  const r = readPortable(JSON.stringify({ kind: 'pc', id: 'rin', name: 'Рин', owner: 'Ира', notes: 'Мои старые записи.',
    portrait: artId, abilities: ['flash'], defense: 16, subtitle: '5 ур., разведчик' }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.value.character.overrides.defense, 16);
  assert.equal(r.value.character.level, 5);
  assert.deepEqual(r.value.character.records.pages, [{ id: 'notes', title: 'Заметки', text: 'Мои старые записи.', vis: 'gm' }]);
  assert.deepEqual(r.value.character.bar.cells, [{ kind: 'technique', id: 'flash' }]);
  assert.ok(r.warnings.some((i) => i.code === 'ref' && i.path === '/character/portrait'));
  assert.ok(r.warnings.some((i) => i.code === 'ref' && i.path === '/character/abilities/0'));
});

test('missing dependencies make a versioned bundle invalid', () => {
  const c = char();
  c.look.model = modelId;
  c.abilities = ['flash'];
  issue(file(c), '/character/look/model', 'ref');
  issue(file(c), '/character/abilities/0', 'ref');
});

test('format and schema versions are checked independently', () => {
  const raw = file(char());
  issue({ ...raw, format: 'other' }, '/format', 'format');
  issue({ ...raw, version: 2 }, '/version', 'version');
  issue({ ...raw, character: { ...raw.character, v: 99 } }, '/character/v', 'version');
});

test('duplicate resource IDs and invalid IDs are rejected', () => {
  const c = char();
  c.abilities = ['flash'];
  c.portrait = artId;
  issue(file(c, [ability(), ability()], [picture]), '/abilities/1/id', 'id');
  issue(file(c, [ability()], [picture, picture]), '/assets/1/id', 'id');
  issue(file(c, [{ ...ability(), id: '../flash' }], [picture]), '/abilities/0/id', 'format');
  issue(file(c, [ability()], [{ ...picture, id: 'broken.png' }]), '/assets/0/id', 'format');
});

test('unrelated definitions and files are excluded from export and invalid on read', () => {
  const c = char();
  const b = makePortable(c, [ability()], [picture]);
  assert.deepEqual(b.abilities, []);
  assert.deepEqual(b.assets, []);
  issue(file(c, [ability()]), '/abilities/0/id', 'ref');
  issue(file(c, [], [picture]), '/assets/0/id', 'ref');
});

test('owner export keeps their own private records and removes GM and other authors’ metadata', () => {
  const c = char();
  c.gmNotes = 'hidden gm secret';
  c.privateRolls = true;
  c.abilities = ['flash'];
  const blocks = [
    { id: 'self', title: 'Notes', text: 'owner secret', vis: 'me' as const, by: 'ира', gmMeta: 'hidden nested' },
    { id: 'former', title: 'Notes', text: 'hidden former owner', vis: 'me' as const, by: 'мария' },
    { id: 'gm', title: 'Notes', text: 'hidden gm block', vis: 'me' as const, by: '' },
    { id: 'shared', title: 'Notes', text: 'owner and GM', vis: 'gm' as const },
  ];
  c.bio = blocks;
  c.records.pages = blocks;
  c.records.inventory.vis = { ира: 'me', мария: 'me' };
  const item: Character['records']['inventory']['items'][number] = {
    id: 'tool', name: 'owner item', qty: 1, where: 'bag', worn: false,
    note: '', bonuses: [], attack: null, ability: null, counter: null, by: 'ира',
  };
  c.records.inventory.items = [item, { ...item, id: 'other', name: 'hidden item', by: 'мария' }];
  const original = ability();
  const a = {
    ...original, status: 'approved' as const, approvedTag: '1234567890123456', gmNotes: 'hidden ability notes',
    source: 'hidden source', remarks: [{ at: 1, text: 'hidden remark', done: false }],
    roll: { ...original.roll, hidden: 'hidden roll secret', save: { stat: 1, half: true as const, hidden: 'hidden save secret' } },
    fx: { blocks: [{ ...original.fx.blocks[0], note: 'hidden fx note' }] },
  };
  const bundle = makePortable({ ...c, hidden: 'hidden unknown' } as Character, [a], []);
  const text = printPortable(bundle);
  assert.doesNotMatch(text, /hidden|"(gmNotes|privateRolls|source|status|approvedTag|remarks|leaves)"/);
  assert.deepEqual(bundle.character.bio.map((b) => b.id), ['self', 'shared']);
  assert.deepEqual(bundle.character.records.pages.map((p) => p.id), ['self', 'shared']);
  assert.deepEqual(bundle.character.records.inventory.vis, { ира: 'me' });
  assert.equal(bundle.character.records.inventory.items[0].name, 'owner item');
  assert.equal(bundle.abilities[0].status, 'draft');
  assert.deepEqual(bundle.abilities[0].roll, { hit: 'ce', damage: '1d6', save: { stat: 1, half: true } });
  assert.equal(a.fx.blocks[0].note, 'hidden fx note');
});

test('binary media are embedded for portrait, look and people records', () => {
  const c = char();
  c.portrait = c.look.image = artId;
  c.look.kind = 'model';
  c.look.model = modelId;
  c.records.people = [{ id: 'ally', name: 'Союзник', portrait: artId, char: 'another', who: '', attitude: 'ally',
    met: '', session: null, notes: '', tags: [], vis: 'me', by: 'ира' }];
  const model = glb();
  assert.deepEqual(portableAssetIds(c), [artId, modelId]);
  const r = readPortable(printPortable(makePortable(c, [], [picture, model])));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.value.assets, [picture, model]);
  assert.equal(Buffer.from(portableAssetBytes(r.value.assets[1])).toString('ascii', 0, 4), 'glTF');
  assert.equal(r.value.character.records.people[0].portrait, artId);
});

test('corrupt base64, false MIME and externally linked GLB fail validation', () => {
  const c = char();
  c.portrait = artId;
  issue(file(c, [], [{ ...picture, data: 'a!b=' }]), '/assets/0/data', 'encoding');
  issue(file(c, [], [{ ...picture, data: 'AAAA' }]), '/assets/0/data', 'format');
  issue(file(c, [], [{ ...picture, mime: 'image/jpeg' }]), '/assets/0/mime', 'format');
  c.portrait = null;
  c.look.model = modelId;
  c.look.kind = 'model';
  issue(file(c, [], [glb({ buffers: [{ uri: 'https://example.org/remote.bin', byteLength: 4 }] })]), '/assets/0/data', 'format');
});

test('ability export includes the assigned definitions and those the owner\'s items give, not what mechanics reference', () => {
  const c = char();
  c.abilities = ['flash'];
  c.records.inventory.items = [{
    id: 'tool', name: 'Инструмент', qty: 1, where: 'hands', worn: true, note: '', bonuses: [],
    attack: null, ability: 'item-cast', counter: null, by: 'ира',
  }];
  const flash = { ...ability(), does: { kind: 'extend' as const, of: 'burn' } };
  const burn = ability('burn');
  const itemCast = ability('item-cast');
  assert.deepEqual(portableAbilityIds(c, [flash, burn, itemCast]), ['flash', 'item-cast']);
  const b = makePortable(c, [flash, burn, itemCast], []);
  assert.deepEqual(b.abilities.map((a) => a.id), ['flash', 'item-cast']);
  const r = readPortable(printPortable(b));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.value.abilities.map((a) => a.id), ['flash', 'item-cast']);
  // an item somebody else put there and keeps to himself gives nothing away
  c.records.inventory.vis = { мария: 'me' };
  c.records.inventory.items[0].by = 'мария';
  assert.deepEqual(makePortable(c, [flash, burn, itemCast], []).abilities.map((a) => a.id), ['flash']);
});

test('dice that heal and the name of the counter an ability spends stay in the file', () => {
  const c = char();
  c.abilities = ['flash'];
  const a: Ability = { ...ability(), roll: { damage: '1d8+2', plus: 'level', grows: [5, 11], heals: true }, choice: { kind: 'energy', counter: 'zaryady', name: 'Заряды', min: 1, max: 1 } };
  const r = readPortable(printPortable(makePortable(c, [a], [])));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([r.value.abilities[0].roll, r.value.abilities[0].choice], [a.roll, a.choice]);
});

test('missing unassigned references round-trip as IDs without exposing their definitions', () => {
  const c = char();
  c.abilities = ['flash'];
  c.records.inventory.items = [{
    id: 'tool', name: 'Инструмент', qty: 1, where: 'hands', worn: true, note: '', bonuses: [],
    attack: null, ability: 'item-cast', counter: null, by: 'ира',
  }];
  const flash = { ...ability(), does: { kind: 'end' as const, of: 'burn' } };
  const r = readPortable(printPortable(makePortable(c, [flash], [])));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.value.abilities[0].does, { kind: 'end', of: 'burn' });
  assert.equal(r.value.character.records.inventory.items[0].ability, 'item-cast');
});

test('definitions nothing on the sheet gives are refused even when mechanics name them', () => {
  const c = char();
  c.abilities = ['flash'];
  c.records.inventory.items = [{
    id: 'tool', name: 'Инструмент', qty: 1, where: 'hands', worn: true, note: '', bonuses: [],
    attack: null, ability: 'item-cast', counter: null, by: 'ира',
  }];
  const flash = { ...ability(), does: { kind: 'extend' as const, of: 'burn' } };
  issue(file(c, [flash, ability('burn'), ability('item-cast')]), '/abilities/1/id', 'ref');
  issue(file(c, [flash, ability('item-cast'), ability('other')]), '/abilities/2/id', 'ref');
});


test('owners whose names match forbidden JSON keys retain their sheet and private records', () => {
  const c = char();
  c.owner = 'Constructor';
  c.bio = [{ id: 'notes', title: 'История', text: 'Текст владельца', vis: 'me', by: 'constructor' }];
  const b = makePortable(c, [], []);
  const r = readPortable(printPortable(b));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.value.character.owner, 'Constructor');
  assert.equal(r.value.character.bio[0].text, 'Текст владельца');
});

test('executable code and unknown effect types are rejected by the catalogue validator', () => {
  const c = char();
  c.abilities = ['flash'];
  const a = ability();
  issue(file(c, [{ ...a, fx: { blocks: [{ type: 'code', effect: 'custom-script', dur: 1 }] } }]),
    '/abilities/0/fx/blocks/0/effect', 'code');
});

test('an image over 8 MiB is rejected before binary inspection', () => {
  const c = char();
  c.portrait = artId;
  const data = Buffer.alloc(8 * 1024 * 1024 + 1).toString('base64');
  issue(file(c, [], [{ ...picture, data }]), '/assets/0/data', 'size');
});

const jpeg: PortableAsset = {
  id: '12345678901234567890.jpg', name: 'portrait.jpg', mime: 'image/jpeg',
  data: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8Af3//2Q==',
};
const webp: PortableAsset = {
  id: '12345678901234567890.webp', name: 'portrait.webp', mime: 'image/webp',
  data: 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAUAmJaQAA3AA/vz0AAA=',
};

for (const [asset, truncateAt] of [[picture, 24], [jpeg, -2], [webp, -2]] as const) {
  test(asset.mime + ' requires its full container after the dimensions header', () => {
    const c = char();
    c.portrait = asset.id;
    assert.equal(readPortable(JSON.stringify(file(c, [], [asset]))).ok, true);
    const data = Buffer.from(asset.data, 'base64').subarray(0, truncateAt).toString('base64');
    issue(file(c, [], [{ ...asset, data }]), '/assets/0/data', 'format');
  });
}

test('GLB with embedded buffer references needs a BIN chunk', () => {
  const c = char();
  c.look.model = modelId;
  const model = glb();
  const bytes = Buffer.from(model.data, 'base64');
  const jsonOnly = bytes.subarray(0, 20 + bytes.readUInt32LE(12));
  jsonOnly.writeUInt32LE(jsonOnly.length, 8);
  issue(file(c, [], [{ ...model, data: jsonOnly.toString('base64') }]), '/assets/0/data', 'format');
});

test('GLB views cannot read past the declared buffer', () => {
  const c = char();
  c.look.model = modelId;
  issue(file(c, [], [glb({ bufferViews: [{ buffer: 0, byteLength: 36, byteOffset: 4 }] })]),
    '/assets/0/data', 'format');
});

test('GLB files above the renderer limit are refused even below 32 MiB', () => {
  const c = char();
  c.look.model = modelId;
  const size = 32_001_000;
  issue(file(c, [], [glb({ buffers: [{ byteLength: size }] }, size)]), '/assets/0/data', 'size');
});

test('a full inventory round-trips after changing to an owner with a default visibility', () => {
  const c = char();
  const inv = c.records.inventory;
  for (let i = 0; i < 64; i++) {
    const by = 'author-' + i;
    inv.vis[by] = 'party';
    inv.items.push({ id: 'item-' + i, name: 'Предмет ' + i, qty: 1, where: 'bag', worn: false, note: '',
      bonuses: [], attack: null, ability: null, counter: null, by });
  }
  assert.equal(parseCharacterFile(c, c.id, HOOKS).ok, true);
  const r = readPortable(printPortable(makePortable(c, [], [])));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.value.character.records.inventory.items.length, 64);
  assert.deepEqual(r.value.character.records.inventory.vis, inv.vis);
});

test('an explicit inventory preference survives even if the owner has no items', () => {
  const c = char();
  c.records.inventory.vis.ира = 'party';
  const r = readPortable(printPortable(makePortable(c, [], [])));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.value.character.records.inventory.vis, { ира: 'party' });
});

test('explicit private inventory for a reserved owner key round-trips with private defaults', () => {
  for (const [owner, key] of [['Constructor', 'constructor'], ['Prototype', 'prototype'], ['__proto__', '__proto__']] as const) {
    const c = char();
    c.owner = owner;
    c.records.inventory.items = [{
      id: 'tool', name: 'Частный предмет', qty: 1, where: 'bag', worn: false, note: '', bonuses: [],
      attack: null, ability: null, counter: null, by: key,
    }];
    const edited = applySheetOps(c, [{ op: 'set', set: { inventoryVis: 'me' } }], key, { newId: () => 'fresh', now: () => 1 });
    assert.equal(edited.ok, true);
    assert.equal(Object.hasOwn(edited.next.records.inventory.vis, key), true);

    const r = readPortable(printPortable(makePortable(edited.next, [], [])));
    assert.equal(r.ok, true, JSON.stringify(r));
    const inventory = r.value.character.records.inventory;
    assert.deepEqual(inventory.vis, {});
    assert.deepEqual(inventory.items, c.records.inventory.items);
    assert.equal(readsItem(inventory, inventory.items[0], 'card', key), false);
    assert.equal(readsItem(inventory, inventory.items[0], 'sheet', key), true);
  }
});

test('export reports nondefault reserved author visibility rather than changing the preference', () => {
  const c = char();
  c.owner = 'Prototype';
  const edited = applySheetOps(c, [{ op: 'set', set: { inventoryVis: 'party' } }], 'prototype', { newId: () => 'fresh', now: () => 1 });
  assert.equal(edited.ok, true);
  assert.throws(() => makePortable(edited.next, [], []), /видимость инвентаря.*prototype/i);
  assert.equal(edited.next.records.inventory.vis.prototype, 'party');
});
