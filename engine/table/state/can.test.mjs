// The rows of the server's permission matrix that the panels mirror, as data: who, what they look at,
// the switches and the campaign policy give what is enabled. The server stays the judge.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { access, canAct, canCast, canClaim, canCreate, canEnter, canUpload, isMine } from './can.ts';

const GM = { role: 'gm', name: '' };
const ANYA = { role: 'player', name: 'Аня' };
const GUEST = { role: 'spectator', name: '' };

const LOOK = { kind: 'standee', color: '#c8644a', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };
const BODY = {
  rev: 1, id: 'yuli', kind: 'pc', owner: 'Аня', name: 'Юлий', subtitle: '', portrait: null, look: LOOK,
};
const SHEET_PART = {
  unique: true, stats: [10, 10, 10, 10, 10, 10], defense: 10, speed: 30,
  vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [] }, notes: '', abilities: [],
};
/** What the three kinds of viewer hold of one character. */
const card = (over = {}) => ({ view: 'card', ...BODY, hp: { hp: 10, hpMax: 10, hpTemp: 0 }, ...over });
const sheet = (over = {}) => ({ view: 'sheet', ...BODY, ...SHEET_PART, ...over });
const whole = (over = {}) => ({ view: 'gm', ...BODY, ...SHEET_PART, gmNotes: '', ...over });

const switches = (over = {}) => ({ camLock: false, marks: false, lockSheets: false, ...over });
const campaign = (policy = {}) => ({
  title: 'Кампания',
  statLabels: ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'],
  policy: { claims: true, playerCreate: true, playerUploads: true, playerModels: false, playerDraw: true, anyDevice: false, maxOwned: 4, ...policy },
});

test('a character is mine when I am a player and hold its sheet', () => {
  assert.equal(isMine(ANYA, sheet()), true);
  assert.equal(isMine(ANYA, card()), false);
  assert.equal(isMine(GM, whole()), false);
  assert.equal(isMine(GUEST, card()), false);
});

test('char:patch: who may edit a sheet, and how much of it', () => {
  const rows = [
    ['the GM edits everything', GM, whole(), switches(), 'full'],
    ['the GM is not stopped by the lock', GM, whole(), switches({ lockSheets: true }), 'full'],
    ['the owner edits everything', ANYA, sheet(), switches(), 'full'],
    ['under the lock the owner keeps the current values', ANYA, sheet(), switches({ lockSheets: true }), 'vitals'],
    ['another player only reads the card', ANYA, card({ owner: 'Боря' }), switches(), 'none'],
    ['a spectator only reads the card', GUEST, card(), switches(), 'none'],
  ];
  for (const [title, me, char, s, expected] of rows) assert.equal(access(me, char, s), expected, title);
});

/** A fight as the page reads it: the figurine t1 stands in an entry that acts, or waits, or in none. */
const fight = (acting) => ({ order: [{ tokens: ['t1'], acting }, { tokens: ['t9'], acting: !acting }] });

test('canAct: the GM and the owner at any moment; nobody else (players act freely)', () => {
  const rows = [
    ['the GM', GM, whole(), true],
    ['the GM, whatever the character is', GM, undefined, true],
    ['the owner', ANYA, sheet(), true],
    ['another player', ANYA, card({ owner: 'Боря' }), false],
    ['a figurine whose character is unknown', ANYA, undefined, false],
    ['a spectator', GUEST, card(), false],
  ];
  for (const [title, me, char, expected] of rows) assert.equal(canAct(me, char), expected, title);
});

test('cast: who may cast with a figurine', () => {
  const rows = [
    ['the GM', GM, whole(), true],
    ['the GM with a template', GM, whole({ kind: 'npc', unique: false, owner: null }), true],
    ['the owner', ANYA, sheet(), true],
    ['another player', ANYA, card({ owner: 'Боря' }), false],
    ['a figurine whose character is unknown', ANYA, undefined, false],
    ['a spectator', GUEST, card(), false],
  ];
  for (const [title, me, char, expected] of rows) assert.equal(canCast(me, char), expected, title);
});

test('token:add: a player puts one figurine of an own unique character on the scene', () => {
  const rows = [
    ['own, unique, not on the scene', ANYA, sheet(), 0, true],
    ['already on the scene', ANYA, sheet(), 1, false],
    ['a template is placed by the GM only', ANYA, sheet({ kind: 'npc', unique: false }), 0, false],
    ['a character of another player', ANYA, card({ owner: 'Боря' }), 0, false],
    ['the GM places through the place mode', GM, whole(), 0, false],
    ['a spectator', GUEST, card(), 0, false],
  ];
  for (const [title, me, char, visible, expected] of rows) assert.equal(canEnter(me, char, visible), expected, title);
});

test('char:claim: a player takes a free player character', () => {
  const free = card({ owner: null });
  const rows = [
    ['a free PC', ANYA, free, campaign(), 0, true],
    ['claims are switched off', ANYA, free, campaign({ claims: false }), 0, false],
    ['one below the limit', ANYA, free, campaign({ maxOwned: 2 }), 1, true],
    ['at the limit', ANYA, free, campaign({ maxOwned: 2 }), 2, false],
    ['the character has an owner', ANYA, card({ owner: 'Боря' }), campaign(), 0, false],
    ['an NPC is never claimed', ANYA, card({ kind: 'npc', owner: null, hp: null }), campaign(), 0, false],
    ['already mine', ANYA, sheet(), campaign(), 1, false],
    ['the GM assigns an owner instead', GM, whole({ owner: null }), campaign(), 0, false],
    ['a spectator', GUEST, free, campaign(), 0, false],
  ];
  for (const [title, me, char, c, owned, expected] of rows) assert.equal(canClaim(me, char, c, owned), expected, title);
});

test('char:create: who may make a new character', () => {
  const rows = [
    ['the GM', GM, campaign(), switches(), 0, true],
    ['the GM, whatever the policy says', GM, campaign({ playerCreate: false, maxOwned: 1 }), switches({ lockSheets: true }), 9, true],
    ['a player', ANYA, campaign(), switches(), 0, true],
    ['creating is switched off', ANYA, campaign({ playerCreate: false }), switches(), 0, false],
    ['sheets are locked', ANYA, campaign(), switches({ lockSheets: true }), 0, false],
    ['one below the limit', ANYA, campaign(), switches(), 3, true],
    ['at the limit', ANYA, campaign(), switches(), 4, false],
    ['a spectator', GUEST, campaign(), switches(), 0, false],
  ];
  for (const [title, me, c, s, owned, expected] of rows) assert.equal(canCreate(me, c, s, owned), expected, title);
});

test('asset:ticket: who may upload what', () => {
  const rows = [
    ['the GM, a picture', GM, 'image', campaign({ playerUploads: false }), true],
    ['the GM, a model', GM, 'model', campaign(), true],
    ['a player, a picture', ANYA, 'image', campaign(), true],
    ['a player, pictures switched off', ANYA, 'image', campaign({ playerUploads: false }), false],
    ['a player, a model', ANYA, 'model', campaign(), false],
    ['a player, models switched on', ANYA, 'model', campaign({ playerModels: true }), true],
    ['models do not open pictures', ANYA, 'image', campaign({ playerUploads: false, playerModels: true }), false],
    ['a spectator, a picture', GUEST, 'image', campaign(), false],
    ['a spectator, a model', GUEST, 'model', campaign({ playerModels: true }), false],
  ];
  for (const [title, me, kind, c, expected] of rows) assert.equal(canUpload(me, kind, c), expected, title);
});
