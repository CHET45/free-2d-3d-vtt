import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeLook } from './figure.ts';
import { nameKey } from './ids.ts';
import { defaultCharacter, defaultSettings, DEFAULT_SWITCHES } from './model.ts';
import type { Ability, Character, Look, Token } from './model.ts';
import {
  CHAR_PATCH_RULES, mayAct, mayAddToken, mayCast, mayClaim, mayCreateChar, mayDeleteChar, mayDropEffect, mayMoveToken, mayPatchChar,
  mayPatchToken, mayRelease, mayRemoveToken, mayUpload,
} from './permissions.ts';
import type { Switches, Verdict } from './permissions.ts';
import type { CharPatch, ErrCode } from './protocol.ts';
import type { Actor } from './view.ts';

const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });
const GM: Actor = { role: 'gm' };
const OWNER = player('Катя');
const OTHER = player('Юки');
const SPECTATOR: Actor = { role: 'spectator' };

const look = (scale = 1): Look => ({ ...normalizeLook({}), scale });
const char = (id: string, kind: 'pc' | 'npc', owner: string | null, extra: Partial<Character> = {}): Character =>
  ({ ...defaultCharacter(id, kind, id, owner, look()), ...extra });

const PC = char('rin', 'pc', 'Катя', { abilities: ['punch', 'bolt'] });
const FREE = char('free', 'pc', null);
const TAKEN = char('yuki', 'pc', 'Юки');
const NPC = char('curse', 'npc', null, { unique: false });
const TEMPLATE = char('pet', 'npc', 'Катя', { unique: false });

const tok = (char: Character, extra: Partial<Token> = {}): Token =>
  ({ id: `t-${char.id}`, char: char.id, p: [0, 0, 0], ry: 0, hidden: false, label: null, vitals: char.unique ? null : char.vitals, ...extra });

// Target and fx as a file gives them.
const PUNCH = { id: 'punch', name: 'Удар', target: JSON.parse('{"kind":"token"}'), fx: JSON.parse('{"blocks":[]}') } as Ability;
const OTHER_ABILITY = { ...PUNCH, id: 'wave' } as Ability;

// creating opened by the campaign; the default keeps it closed (the GM gives characters out)
const OPEN: Switches = { settings: { ...DEFAULT_SWITCHES }, policy: { ...defaultSettings().policy, playerCreate: true } };
const LOCKED: Switches = { ...OPEN, settings: { ...OPEN.settings, lockSheets: true } };
const policy = (p: Partial<Switches['policy']>): Switches => ({ ...OPEN, policy: { ...OPEN.policy, ...p } });

type Expect = 'ok' | ErrCode;
const said = (v: Verdict): Expect => (v.ok ? 'ok' : v.code);

/** The permission matrix of S1 §8 with the contract's changes, one row per question: what is asked, and the answer. */
const MATRIX: Array<[string, () => Verdict, Expect]> = [
  // char:create
  ['gm creates an npc from a copy', () => mayCreateChar(GM, { kind: 'npc', name: 'x', from: 'curse', init: { gmNotes: { base: '0000000000000000', text: '' } } }, LOCKED, 99), 'ok'],
  ['player does not create a pc with a sheet of ops', () => mayCreateChar(OWNER, { kind: 'pc', name: 'x', init: { look: look(1.2), ops: [{ op: 'set', set: { level: 20 } }] } }, OPEN, 3), 'forbidden'],
  ['player creates a pc', () => mayCreateChar(OWNER, { kind: 'pc', name: 'x', init: { look: look(1.2) } }, OPEN, 3), 'ok'],
  ['player creates an npc', () => mayCreateChar(OWNER, { kind: 'npc', name: 'x' }, OPEN, 0), 'forbidden'],
  ['player copies a character', () => mayCreateChar(OWNER, { kind: 'pc', name: 'x', from: 'rin' }, OPEN, 0), 'forbidden'],
  ['player creates under the default policy', () => mayCreateChar(OWNER, { kind: 'pc', name: 'x' }, { ...OPEN, policy: defaultSettings().policy }, 0), 'forbidden'],
  ['player creates while creation is off', () => mayCreateChar(OWNER, { kind: 'pc', name: 'x' }, policy({ playerCreate: false }), 0), 'forbidden'],
  ['player creates while sheets are locked', () => mayCreateChar(OWNER, { kind: 'pc', name: 'x' }, LOCKED, 0), 'locked'],
  ['player creates at the limit', () => mayCreateChar(OWNER, { kind: 'pc', name: 'x' }, OPEN, 4), 'limit'],
  ['player creates under a lower limit', () => mayCreateChar(OWNER, { kind: 'pc', name: 'x' }, policy({ maxOwned: 1 }), 1), 'limit'],
  ['player creates with gm notes', () => mayCreateChar(OWNER, { kind: 'pc', name: 'x', init: { gmNotes: { base: '0000000000000000', text: 'x' } } }, OPEN, 0), 'forbidden'],
  ['player creates a giant', () => mayCreateChar(OWNER, { kind: 'pc', name: 'x', init: { look: look(3) } }, OPEN, 0), 'forbidden'],
  ['player creates with abilities', () => mayCreateChar(OWNER, { kind: 'pc', name: 'x', init: { abilities: ['punch'] } }, OPEN, 0), 'forbidden'],
  ['spectator creates', () => mayCreateChar(SPECTATOR, { kind: 'pc', name: 'x' }, OPEN, 0), 'forbidden'],

  // char:patch, the owner
  ['owner renames', () => mayPatchChar(OWNER, PC, { name: 'Рин' }, OPEN), 'ok'],
  ['owner renames under lock', () => mayPatchChar(OWNER, PC, { name: 'Рин' }, LOCKED), 'locked'],
  ['owner changes stats under lock', () => mayPatchChar(OWNER, PC, { stats: [1, 2, 3, 4, 5, 6] }, LOCKED), 'locked'],
  ['owner changes the portrait under lock', () => mayPatchChar(OWNER, PC, { portrait: null }, LOCKED), 'locked'],
  ['owner sets hp and temporary hp under lock', () => mayPatchChar(OWNER, PC, { vitals: { hp: 3, hpTemp: 1 } }, LOCKED), 'ok'],
  ['owner sets max hp under lock', () => mayPatchChar(OWNER, PC, { vitals: { hpMax: 30 } }, LOCKED), 'locked'],
  ['owner sets max hp unlocked', () => mayPatchChar(OWNER, PC, { vitals: { hpMax: 30 } }, OPEN), 'ok'],
  ['owner sets a counter value under lock', () => mayPatchChar(OWNER, PC, { counters: [{ op: 'set', id: 'c1', cur: 2 }] }, LOCKED), 'ok'],
  ['owner renames a counter under lock', () => mayPatchChar(OWNER, PC, { counters: [{ op: 'set', id: 'c1', cur: 2, name: 'x' }] }, LOCKED), 'locked'],
  ['owner adds a counter under lock', () => mayPatchChar(OWNER, PC, { counters: [{ op: 'add', name: 'x', cur: 0, max: null }] }, LOCKED), 'locked'],
  ['owner reorders counters under lock', () => mayPatchChar(OWNER, PC, { counters: [{ op: 'order', ids: [] }] }, LOCKED), 'locked'],
  ['owner adds a counter unlocked', () => mayPatchChar(OWNER, PC, { counters: [{ op: 'add', name: 'x', cur: 0, max: null }, { op: 'remove', id: 'c' }] }, OPEN), 'ok'],
  ['owner edits notes under lock', () => mayPatchChar(OWNER, PC, { notes: { base: '0000000000000000', text: 'x' } }, LOCKED), 'ok'],
  ['owner reorders the hotbar under lock', () => mayPatchChar(OWNER, PC, { abilities: ['bolt', 'punch'] }, LOCKED), 'ok'],
  ['owner adds an ability', () => mayPatchChar(OWNER, PC, { abilities: ['bolt', 'punch', 'wave'] }, OPEN), 'forbidden'],
  ['owner drops an ability', () => mayPatchChar(OWNER, PC, { abilities: ['bolt'] }, OPEN), 'forbidden'],
  ['owner swaps an ability for another', () => mayPatchChar(OWNER, PC, { abilities: ['bolt', 'wave'] }, OPEN), 'forbidden'],
  ['owner edits gm notes', () => mayPatchChar(OWNER, PC, { gmNotes: { base: '0000000000000000', text: 'x' } }, OPEN), 'forbidden'],
  ['owner gives the character away', () => mayPatchChar(OWNER, PC, { owner: 'Юки' }, OPEN), 'forbidden'],
  ['owner turns it into an npc', () => mayPatchChar(OWNER, PC, { kind: 'npc' }, OPEN), 'forbidden'],
  ['owner flips unique', () => mayPatchChar(OWNER, TEMPLATE, { unique: true }, OPEN), 'forbidden'],
  ['owner scales within the player range', () => mayPatchChar(OWNER, PC, { look: look(1.5) }, OPEN), 'ok'],
  ['owner scales beyond the player range', () => mayPatchChar(OWNER, PC, { look: look(1.6) }, OPEN), 'forbidden'],
  ['owner keeps a scale the gm set', () => mayPatchChar(OWNER, char('big', 'pc', 'Катя', { look: look(3) }), { look: { ...look(3), color: '#ffffff' } }, OPEN), 'ok'],
  ['owner changes the look under lock', () => mayPatchChar(OWNER, PC, { look: look(1) }, LOCKED), 'locked'],
  ['owner sends an empty patch under lock', () => mayPatchChar(OWNER, PC, {}, LOCKED), 'ok'],
  // char:patch, everyone else
  ['gm changes anything under lock', () => mayPatchChar(GM, PC, { gmNotes: { base: '0000000000000000', text: 'x' }, owner: null, kind: 'npc', unique: false, abilities: ['wave'] }, LOCKED), 'ok'],
  ['another player edits a pc', () => mayPatchChar(OTHER, PC, { vitals: { hp: 1 } }, OPEN), 'forbidden'],
  ['another player edits an npc', () => mayPatchChar(OTHER, NPC, { vitals: { hp: 1 } }, OPEN), 'not-found'],
  ['a spectator edits a pc', () => mayPatchChar(SPECTATOR, PC, { notes: { base: '0000000000000000', text: 'x' } }, OPEN), 'forbidden'],

  // char:claim and char:release
  ['player claims a free pc', () => mayClaim(OTHER, FREE, OPEN, 0), 'ok'],
  ['player claims a taken pc', () => mayClaim(OWNER, TAKEN, OPEN, 0), 'taken'],
  ['player claims their own pc again', () => mayClaim(OWNER, PC, OPEN, 1), 'ok'],
  ['player claims while claims are off', () => mayClaim(OTHER, FREE, policy({ claims: false }), 0), 'forbidden'],
  ['player claims at the limit', () => mayClaim(OTHER, FREE, OPEN, 4), 'limit'],
  ['player claims an npc', () => mayClaim(OTHER, NPC, OPEN, 0), 'not-found'],
  ['gm claims', () => mayClaim(GM, FREE, OPEN, 0), 'forbidden'],
  ['spectator claims', () => mayClaim(SPECTATOR, FREE, OPEN, 0), 'forbidden'],
  ['owner releases', () => mayRelease(OWNER, PC), 'ok'],
  ['gm releases', () => mayRelease(GM, PC), 'ok'],
  ['another player releases a pc', () => mayRelease(OTHER, PC), 'forbidden'],
  ['another player releases an npc', () => mayRelease(OTHER, TEMPLATE), 'not-found'],

  // char:delete
  ['gm deletes', () => mayDeleteChar(GM), 'ok'],
  ['player deletes', () => mayDeleteChar(OWNER), 'forbidden'],
  ['spectator deletes', () => mayDeleteChar(SPECTATOR), 'forbidden'],

  // token:add
  ['owner puts down their figurine', () => mayAddToken(OWNER, PC, { count: 1, hidden: false, label: false }, 0), 'ok'],
  ['owner puts down a second one', () => mayAddToken(OWNER, PC, { count: 1, hidden: false, label: false }, 1), 'limit'],
  ['owner puts down two at once', () => mayAddToken(OWNER, PC, { count: 2, hidden: false, label: false }, 0), 'forbidden'],
  ['owner puts down a hidden one', () => mayAddToken(OWNER, PC, { count: 1, hidden: true, label: false }, 0), 'forbidden'],
  ['owner labels it', () => mayAddToken(OWNER, PC, { count: 1, hidden: false, label: true }, 0), 'forbidden'],
  ['owner puts down a template', () => mayAddToken(OWNER, TEMPLATE, { count: 1, hidden: false, label: false }, 0), 'forbidden'],
  ['another player puts down a pc', () => mayAddToken(OTHER, PC, { count: 1, hidden: false, label: false }, 0), 'forbidden'],
  ['a spectator puts down an npc', () => mayAddToken(SPECTATOR, NPC, { count: 1, hidden: false, label: false }, 0), 'not-found'],

  // token:move and token:remove
  ['owner moves their figurine', () => mayMoveToken(OWNER, tok(PC), PC), 'ok'],
  ['owner moves a figurine of their template', () => mayMoveToken(OWNER, tok(TEMPLATE), TEMPLATE), 'ok'],
  ['owner moves their hidden figurine', () => mayMoveToken(OWNER, tok(PC, { hidden: true }), PC), 'not-found'],
  ['another player moves a figurine they see', () => mayMoveToken(OTHER, tok(PC), PC), 'forbidden'],
  ['another player moves a hidden figurine', () => mayMoveToken(OTHER, tok(NPC, { hidden: true }), NPC), 'not-found'],
  ['a spectator moves a figurine', () => mayMoveToken(SPECTATOR, tok(PC), PC), 'forbidden'],
  ['owner removes their figurine', () => mayRemoveToken(OWNER, tok(PC), PC), 'ok'],
  ['owner removes their hidden figurine', () => mayRemoveToken(OWNER, tok(PC, { hidden: true }), PC), 'not-found'],
  ['another player removes a figurine', () => mayRemoveToken(OTHER, tok(PC), PC), 'forbidden'],

  // token:patch
  ['gm hides and labels', () => mayPatchToken(GM, tok(NPC), NPC, { id: 't-curse', hidden: true, label: 'x' }, LOCKED), 'ok'],
  ['owner hides their figurine', () => mayPatchToken(OWNER, tok(TEMPLATE), TEMPLATE, { id: 't-pet', hidden: true }, OPEN), 'forbidden'],
  ['owner labels their figurine', () => mayPatchToken(OWNER, tok(TEMPLATE), TEMPLATE, { id: 't-pet', label: 'x' }, OPEN), 'forbidden'],
  ['owner opens the hit points of their figurine', () => mayPatchToken(OWNER, tok(TEMPLATE), TEMPLATE, { id: 't-pet', openHp: true }, OPEN), 'forbidden'],
  ['owner tells the others that their figurine has fallen', () => mayPatchToken(OWNER, tok(TEMPLATE), TEMPLATE, { id: 't-pet', toldDown: true }, OPEN), 'forbidden'],
  ['a spectator or a television tells that a figurine has fallen', () => mayPatchToken(SPECTATOR, tok(NPC), NPC, { id: 't-curse', toldDown: true }, OPEN), 'forbidden'],
  ['owner puts an aura on their figurine', () => mayPatchToken(OWNER, tok(TEMPLATE), TEMPLATE, { id: 't-pet', aura: { r: 10, color: '#ff8800' } }, OPEN), 'forbidden'],
  ['owner sets hp of a template token under lock', () => mayPatchToken(OWNER, tok(TEMPLATE), TEMPLATE, { id: 't-pet', vitals: { hp: 1 }, counters: [{ op: 'set', id: 'c', cur: 1 }] }, LOCKED), 'ok'],
  ['owner sets max hp of a template token under lock', () => mayPatchToken(OWNER, tok(TEMPLATE), TEMPLATE, { id: 't-pet', vitals: { hpMax: 9 } }, LOCKED), 'locked'],
  ['owner adds a counter to a template token under lock', () => mayPatchToken(OWNER, tok(TEMPLATE), TEMPLATE, { id: 't-pet', counters: [{ op: 'add', name: 'x', cur: 0, max: null }] }, LOCKED), 'locked'],
  ['owner sets max hp of a template token unlocked', () => mayPatchToken(OWNER, tok(TEMPLATE), TEMPLATE, { id: 't-pet', vitals: { hpMax: 9 } }, OPEN), 'ok'],
  ['owner patches vitals of a unique token', () => mayPatchToken(OWNER, tok(PC), PC, { id: 't-rin', vitals: { hp: 1 } }, OPEN), 'forbidden'],
  ['another player patches a template token', () => mayPatchToken(OTHER, tok(TEMPLATE), TEMPLATE, { id: 't-pet', vitals: { hp: 1 } }, OPEN), 'forbidden'],
  ['another player patches a hidden token', () => mayPatchToken(OTHER, tok(NPC, { hidden: true }), NPC, { id: 't-curse', vitals: { hp: 1 } }, OPEN), 'not-found'],

  // cast: rights by assignment, never by status
  ['gm casts any ability with any figurine, dry, with an fx', () => mayCast(GM, tok(NPC, { hidden: true }), NPC, OTHER_ABILITY, { fx: true, dry: true }), 'ok'],
  ['owner casts an assigned ability', () => mayCast(OWNER, tok(PC), PC, PUNCH, { fx: false, dry: false }), 'ok'],
  ['owner casts a draft', () => mayCast(OWNER, tok(PC), PC, { ...PUNCH, status: 'draft' }, { fx: false, dry: false }), 'ok'],
  ['owner never casts an assigned one only the GM casts', () => mayCast(OWNER, tok(PC), PC, { ...PUNCH, castBy: 'gm' }, { fx: false, dry: false }), 'not-found'],
  ['gm casts one only the GM casts with the owner\'s figurine', () => mayCast(GM, tok(PC), PC, { ...PUNCH, castBy: 'gm' }, { fx: false, dry: false }), 'ok'],
  ['owner casts an ability changed after approval', () => mayCast(OWNER, tok(PC), PC, { ...PUNCH, status: 'approved', approvedTag: '0000000000000000' }, { fx: false, dry: false }), 'ok'],
  ['owner casts with a template figurine of theirs', () => mayCast(OWNER, tok(TEMPLATE), { ...TEMPLATE, abilities: ['punch'] }, PUNCH, { fx: false, dry: false }), 'ok'],
  ['owner casts an unassigned ability', () => mayCast(OWNER, tok(PC), PC, OTHER_ABILITY, { fx: false, dry: false }), 'not-found'],
  ['owner casts with an fx of their own', () => mayCast(OWNER, tok(PC), PC, PUNCH, { fx: true, dry: false }), 'not-found'],
  ['owner casts a dry preview', () => mayCast(OWNER, tok(PC), PC, PUNCH, { fx: false, dry: true }), 'not-found'],
  ['owner casts with their hidden figurine', () => mayCast(OWNER, tok(PC, { hidden: true }), PC, PUNCH, { fx: false, dry: false }), 'not-found'],
  ['another player casts with someone else’s figurine', () => mayCast(OTHER, tok(PC), PC, PUNCH, { fx: false, dry: false }), 'not-found'],
  ['a spectator casts', () => mayCast(SPECTATOR, tok(PC), PC, PUNCH, { fx: false, dry: false }), 'not-found'],
  ['gm casts without a figurine', () => mayCast(GM, null, null, PUNCH, { fx: false, dry: false }), 'not-found'],
  ['gm casts an ability that does not exist', () => mayCast(GM, tok(PC), PC, undefined, { fx: false, dry: false }), 'not-found'],

  // uploads
  ['gm uploads a model', () => mayUpload(GM, 'model', OPEN), 'ok'],
  ['player uploads a picture', () => mayUpload(OWNER, 'image', OPEN), 'ok'],
  ['player uploads a picture while uploads are off', () => mayUpload(OWNER, 'image', policy({ playerUploads: false })), 'forbidden'],
  ['player uploads a model by default', () => mayUpload(OWNER, 'model', OPEN), 'forbidden'],
  ['player uploads a model when allowed', () => mayUpload(OWNER, 'model', policy({ playerModels: true })), 'ok'],
  ['spectator uploads', () => mayUpload(SPECTATOR, 'image', OPEN), 'forbidden'],
];

test('the permission matrix: every question gets its answer', () => {
  const wrong = MATRIX.filter(([, ask, expected]) => said(ask()) !== expected).map(([what, ask, expected]) => `${what}: ${said(ask())}, expected ${expected}`);
  assert.deepEqual(wrong, []);
});

test('every field of a character patch has a rule, and the GM-only fields are the ones the model keeps from players', () => {
  const fields: Array<keyof CharPatch> = [
    'name', 'subtitle', 'portrait', 'look', 'stats', 'defense', 'speed', 'nightSight', 'vitals', 'counters', 'notes', 'abilities', 'gmNotes', 'owner', 'kind', 'unique',
  ];
  assert.deepEqual(Object.keys(CHAR_PATCH_RULES).sort(), [...fields].sort());
  assert.deepEqual(Object.keys(CHAR_PATCH_RULES).filter((k) => CHAR_PATCH_RULES[k as keyof CharPatch] === 'gm').sort(), ['gmNotes', 'kind', 'nightSight', 'owner', 'unique']);
});

test('a patch is all or nothing: one field the owner may not change refuses the whole patch', () => {
  assert.deepEqual(mayPatchChar(OWNER, PC, { vitals: { hp: 3 }, gmNotes: { base: '0000000000000000', text: 'x' } }, OPEN), { ok: false, code: 'forbidden' });
  assert.deepEqual(mayPatchChar(OWNER, PC, { vitals: { hp: 3 }, name: 'x' }, LOCKED), { ok: false, code: 'locked' });
  assert.deepEqual(mayPatchChar(OWNER, PC, { vitals: { hp: 3 }, notes: { base: '0000000000000000', text: 'x' } }, LOCKED), { ok: true });
});

test('a player cannot tell a character they may not see from one that does not exist', () => {
  const hidden = mayMoveToken(OTHER, tok(NPC, { hidden: true }), NPC);
  const unseenNpc = mayPatchChar(OTHER, NPC, { vitals: { hp: 1 } }, OPEN);
  assert.deepEqual(hidden, unseenNpc);
  assert.deepEqual(hidden, { ok: false, code: 'not-found' });
  // a refused cast always reads the same, whatever the reason
  const casts = [
    mayCast(OWNER, tok(PC), PC, OTHER_ABILITY, { fx: false, dry: false }),
    mayCast(OWNER, tok(PC), PC, PUNCH, { fx: true, dry: false }),
    mayCast(OTHER, tok(PC), PC, PUNCH, { fx: false, dry: false }),
    mayCast(OWNER, tok(PC, { hidden: true }), PC, PUNCH, { fx: false, dry: false }),
  ];
  for (const v of casts) assert.deepEqual(v, { ok: false, code: 'not-found' });
});

test('mayAct: the GM and the owner, at any moment; nobody else (players act freely)', () => {
  const rows: Array<[string, boolean, boolean]> = [
    ['the GM', mayAct(GM, null), true],
    ['the owner', mayAct(OWNER, 'Катя'), true],
    ['the owner, the name in another case and with a space', mayAct(OWNER, 'катя '), true],
    ['somebody who is not the owner', mayAct(OTHER, 'Катя'), false],
    ['a spectator', mayAct(SPECTATOR, 'Катя'), false],
    ['a character without an owner', mayAct(OWNER, null), false],
  ];
  for (const [what, got, want] of rows) assert.equal(got, want, what);
});

test('mayDropEffect: the GM; the owner of the bearer or of the caster; nobody else; a hidden one is nobody\'s to see', () => {
  const effect = { id: 'e1', block: { type: 'code' as const, effect: 'contour' }, color: '#ffffff', t0: 0, seed: 1, ability: 'ward', name: 'Оберег', by: 't-yuki', ends: null };
  const bearer = tok(NPC);
  assert.deepEqual(mayDropEffect(GM, bearer, NPC, effect, TAKEN), { ok: true });
  assert.deepEqual(mayDropEffect(OTHER, bearer, NPC, effect, TAKEN), { ok: true }, 'Юки cast it');
  assert.deepEqual(mayDropEffect(OWNER, bearer, NPC, effect, TAKEN), { ok: false, code: 'forbidden' });
  assert.deepEqual(mayDropEffect(OWNER, tok(PC), PC, effect, TAKEN), { ok: true }, 'Катя bears it');
  assert.deepEqual(mayDropEffect(OTHER, bearer, NPC, { ...effect, hidden: true }, TAKEN), { ok: false, code: 'not-found' });
  assert.deepEqual(mayDropEffect(OWNER, tok(PC, { hidden: true }), PC, effect, TAKEN), { ok: false, code: 'not-found' });
  assert.deepEqual(mayDropEffect(OWNER, tok(PC), PC, undefined, undefined), { ok: true }, 'taken off already: nothing changes');
  assert.deepEqual(mayDropEffect(OTHER, bearer, NPC, undefined, undefined), { ok: false, code: 'not-found' });
});
