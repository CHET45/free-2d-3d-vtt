// A character's name typed for a player's own: which characters it means.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { charsNamed } from './identity.ts';

const pc = (id, name, owner) => ({ id, name, owner, kind: 'pc' });
const CHARS = [
  pc('akira', 'Акира', 'Baz'),
  pc('dorin', 'Илья Дорин', 'Ember'),
  pc('osip', 'Осип', 'Ember'),
  pc('jj1', 'Илья Дружинин', 'Moonbeam'),
  pc('jj2', 'Илья Дружинин', 'Виталик'),
  pc('ti', 'Т.И.', 'Sp4rkw1re'),
  pc('free', 'Свободный', null),
  { id: 'curse', name: 'Проклятье', owner: null, kind: 'npc' },
];
const ids = (typed) => charsNamed(typed, CHARS).map((c) => c.id);

test('a whole character name, in any case and with stray spaces, names that character', () => {
  assert.deepEqual(ids('Акира'), ['akira']);
  assert.deepEqual(ids('  акира '), ['akira']);
  assert.deepEqual(ids('т.и.'), ['ti']);
  assert.deepEqual(ids('Илья Дружинин'), ['jj1', 'jj2']);
});

test('a word of the name stands for it only when no name is whole, from three letters on', () => {
  assert.deepEqual(ids('Дорин'), ['dorin']);
  assert.deepEqual(ids('илья'), ['dorin', 'jj1', 'jj2']);
  assert.deepEqual(ids('Ив'), []);
});

test('a player\'s own name, a free character, an NPC and an unknown name mean nobody', () => {
  assert.deepEqual(ids('Ember'), []);
  assert.deepEqual(ids('baz'), []);
  assert.deepEqual(ids('Свободный'), []);
  assert.deepEqual(ids('Проклятье'), []);
  assert.deepEqual(ids('Незнакомец'), []);
  assert.deepEqual(ids(''), []);
});
