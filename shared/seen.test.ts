// shared/seen.test.ts
// The one rule of visibility (spec «Видимость: одно правило»): for a viewer and a thing, one of four levels.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeLook } from './figure.ts';
import { nameKey } from './ids.ts';
import { defaultCharacter } from './model.ts';
import type { Character, Id, ObjectBody, SceneObject, Token } from './model.ts';
import { objectLevel, objectShown, seenLevel, tokenLevel } from './view.ts';
import type { Actor, Subject } from './view.ts';
import { fromLegacy } from './objects/v1-kit.ts';
import type { LegacyObject } from './objects/v1-kit.ts';

const GM: Actor = { role: 'gm' };
const KATYA: Actor = { role: 'player', name: 'Катя', key: nameKey('Катя') };
const SPECTATOR: Actor = { role: 'spectator' };
const BELOW: Actor[] = [KATYA, SPECTATOR];

const char = (id: Id, owner: string | null): Character =>
  defaultCharacter(id, owner === null ? 'npc' : 'pc', `Имя ${id}`, owner, normalizeLook({}));
const RIN = char('rin', 'Катя');
const GUARD = char('guard', null);
const tok = (id: Id, c: Id, hidden = false): Token => ({ id, char: c, p: [0, 0, 0], ry: 0, hidden, label: null, vitals: null });

const BOX: ObjectBody = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#886644' }] } };
const PIECE: ObjectBody = { kind: 'piece', frame: [1.25, -2, 1.571] };
function obj(id: Id, body: ObjectBody, extra: Partial<LegacyObject> = {}): SceneObject {
  const scene = body.kind === 'piece';
  return fromLegacy({
    id, body, tpl: null, base: scene ? { name: `Имя ${id}`, note: '', solid: true, walk: false } : null,
    name: `Имя ${id}`, note: '', gmNotes: '', p: [0, 0, 0], ry: 0, s: 1, hidden: false, gone: false,
    solid: true, walk: false, hp: 0, hpMax: 0, tough: 0, shatter: false, aura: null, wreck: null,
    rounds: null, by: '', ability: null, cast: null, since: 0, ...extra,
  }, true);
}


test('a figurine is seen unless hidden; the GM sees a hidden one; one without its character goes to nobody', () => {
  const shown: Subject = { kind: 'token', token: tok('t1', 'rin'), char: RIN };
  const hidden: Subject = { kind: 'token', token: tok('t2', 'guard', true), char: GUARD };
  const orphan: Subject = { kind: 'token', token: tok('t3', 'gone'), char: undefined };
  for (const a of BELOW) {
    assert.equal(seenLevel(a, shown), 'seen');
    assert.equal(seenLevel(a, hidden), 'none');
    assert.equal(seenLevel(a, orphan), 'none');
  }
  assert.equal(seenLevel(GM, hidden), 'seen');
  assert.equal(seenLevel(GM, orphan), 'none');
});

test('an object is none below the GM while hidden or gone', () => {
  for (const a of BELOW) {
    assert.equal(seenLevel(a, { kind: 'object', object: obj('o1', BOX) }), 'seen');
    assert.equal(seenLevel(a, { kind: 'object', object: obj('o2', BOX, { hidden: true }) }), 'none');
    assert.equal(seenLevel(a, { kind: 'object', object: obj('p1', PIECE, { gone: true }) }), 'none');
  }
  assert.equal(seenLevel(GM, { kind: 'object', object: obj('o2', BOX, { hidden: true }) }), 'seen');
});

test('tokenLevel, objectLevel and objectShown answer from the level function as they did before', () => {
  assert.equal(tokenLevel(KATYA, tok('t1', 'rin'), RIN), 'owner');
  assert.equal(tokenLevel(SPECTATOR, tok('t1', 'rin'), RIN), 'public');
  assert.equal(tokenLevel(KATYA, tok('t2', 'guard', true), GUARD), null);
  assert.equal(tokenLevel(GM, tok('t2', 'guard', true), GUARD), 'gm');
  assert.equal(tokenLevel(GM, tok('t3', 'gone'), undefined), null);
  assert.equal(objectLevel(KATYA, obj('o1', BOX)), 'public');
  assert.equal(objectLevel(KATYA, obj('o2', BOX, { hidden: true })), null);
  assert.equal(objectLevel(KATYA, obj('p1', PIECE, { hidden: true })), 'absent');
  assert.equal(objectLevel(KATYA, obj('p2', PIECE, { gone: true })), 'absent');
  assert.equal(objectLevel(GM, obj('p2', PIECE, { gone: true })), 'gm');
  assert.equal(objectShown(KATYA, obj('p2', PIECE, { gone: true })), false);
  assert.equal(objectShown(GM, obj('p2', PIECE, { gone: true })), true);
});
