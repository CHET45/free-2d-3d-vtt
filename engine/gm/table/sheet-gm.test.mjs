// The GM's block in a character's sheet: when it shows, and what changing the type sends.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gmBlockFor, kindPatch } from './sheet-gm.ts';

const look = { kind: 'standee', color: '#3366cc', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };
const gmChar = (over = {}) => ({
  view: 'gm', rev: 1, id: 'rin', kind: 'npc', unique: true, owner: null, name: 'Рин', subtitle: '', portrait: null, look,
  stats: [10, 10, 10, 10, 10, 10], defense: 10, speed: 30, vitals: { hp: 7, hpMax: 7, hpTemp: 0, counters: [] },
  notes: '', gmNotes: 'Знает про печать', abilities: [], ...over,
});

test('a player character is always one of a kind, so turning a character into one sends both', () => {
  assert.deepEqual(kindPatch('pc'), { kind: 'pc', unique: true });
  assert.deepEqual(kindPatch('npc'), { kind: 'npc' });
});

test('the block sits at the end of «О себе» and «Персонаж», and only for a character the GM sees whole', () => {
  assert.equal(gmBlockFor('bio', gmChar())?.id, 'rin');
  assert.equal(gmBlockFor('main', gmChar())?.id, 'rin');
  assert.equal(gmBlockFor('look', gmChar()), null);
  const card = { view: 'card', rev: 1, id: 'rin', kind: 'npc', owner: null, name: 'Рин', subtitle: '', portrait: null, look, hp: null };
  assert.equal(gmBlockFor('bio', card), null);
});
