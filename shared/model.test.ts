import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultLook } from './figure.ts';
import { BIO_BLOCKS, DEFAULT_SWITCHES, defaultBio, defaultCharacter, defaultSettings } from './model.ts';

test('a new character has the defaults of a file that says only kind and name', () => {
  const look = defaultLook();
  const npc = defaultCharacter('curse-2', 'npc', 'Болотник 2 яруса', null, look);
  assert.deepEqual(npc, {
    id: 'curse-2', kind: 'npc', unique: false, owner: null, name: 'Болотник 2 яруса', subtitle: '', portrait: null, look,
    stats: [10, 10, 10, 10, 10, 10], defense: 10, speed: 30, vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [] },
    notes: '', gmNotes: '', abilities: [],
    // version 2
    level: 1, class: '', origin: '', profession: '', ceAbility: null, saves: [0, 0, 0, 0, 0, 0], skills: {}, customSkills: [],
    overrides: {}, conditions: [], deathSaves: { ok: 0, fail: 0 }, attacks: [], features: [], sections: [], wealth: null,
    bio: defaultBio(null), dice: { body: '#2b2b33', digits: '#ffffff', material: 'plastic' }, bar: { rows: 1, cols: 6, cells: [] },
    records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages: [] },
  });
  assert.deepEqual(Object.keys(npc), [
    'id', 'kind', 'unique', 'owner', 'name', 'subtitle', 'portrait', 'look', 'stats', 'defense', 'speed', 'vitals', 'notes', 'gmNotes', 'abilities',
    'level', 'class', 'origin', 'profession', 'ceAbility', 'saves', 'skills', 'customSkills', 'overrides', 'conditions', 'deathSaves',
    'attacks', 'features', 'sections', 'wealth', 'bio', 'dice', 'bar', 'records',
  ]);
  // the eight blocks of «О себе»: a sheet nobody owns has nobody to keep them private, so they are the GM's; an owner's are
  // private and theirs
  assert.deepEqual(npc.bio.map((b) => [b.title, b.vis, b.text, b.by]), BIO_BLOCKS.map((b) => [b.title, 'gm', '', undefined]));
  assert.equal(npc.bio.length, 8);
  const pc = defaultCharacter('rin', 'pc', 'Рин', 'Катя', look);
  assert.ok(pc.bio.every((b) => b.vis === 'me' && b.by === 'катя'));
  assert.deepEqual(pc.records.inventory, { vis: {}, items: [] });
  assert.ok(defaultCharacter('x', 'pc', 'X', null, look).bio.every((b) => b.vis === 'gm'));
});

test('a player character is always unique and keeps its owner', () => {
  const pc = defaultCharacter('rin', 'pc', 'Рин', 'Катя', defaultLook('pc'));
  assert.equal(pc.unique, true);
  assert.equal(pc.owner, 'Катя');
});

test('two new characters share no array and no vitals', () => {
  const a = defaultCharacter('a', 'npc', 'A', null, defaultLook());
  const b = defaultCharacter('b', 'npc', 'B', null, defaultLook());
  a.stats[0] = 18;
  a.vitals.hp = 1;
  a.vitals.counters.push({ id: 'c1', name: 'ПЭ', cur: 1, max: null, reset: 'none', pinned: true });
  a.abilities.push('cursed-strike');
  assert.deepEqual(b.stats, [10, 10, 10, 10, 10, 10]);
  assert.deepEqual(b.vitals, { hp: 10, hpMax: 10, hpTemp: 0, counters: [] });
  assert.deepEqual(b.abilities, []);
});

test('campaign settings start with claims and uploads open for players, creating closed, without models', () => {
  const s = defaultSettings();
  assert.deepEqual(s, {
    title: 'Кампания',
    session: 1,
    statLabels: ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'],
    policy: { claims: true, playerCreate: false, playerUploads: true, playerModels: false, playerDraw: true, anyDevice: false, maxOwned: 4, playerMessages: true, showWounds: false },
  });
  s.statLabels[0] = 'STR';
  s.policy.maxOwned = 1;
  assert.equal(defaultSettings().statLabels[0], 'СИЛ');
  assert.equal(defaultSettings().policy.maxOwned, 4);
});

test('the default switches are off (the 2D grid on) and cannot be changed in place', () => {
  assert.deepEqual(DEFAULT_SWITCHES, { camLock: false, lockSheets: false, grid: true });
  assert.ok(Object.isFrozen(DEFAULT_SWITCHES));
  const copy = { ...DEFAULT_SWITCHES };
  copy.lockSheets = true;
  assert.equal(DEFAULT_SWITCHES.lockSheets, false);
});
