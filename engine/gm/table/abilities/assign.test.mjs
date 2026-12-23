// The assignment checklist: player characters first, a search, ticks that append to or take from a character's list.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { char } from './fixtures.mjs';

const { assignRows, toggled } = await import('./assign.ts');

const chars = [
  char('goblin', { kind: 'npc', name: 'Гоблин', abilities: ['bolt'] }),
  char('mio', { name: 'Мио', owner: 'Аня', abilities: ['slam'] }),
  char('akira', { name: 'Акира', owner: 'Боря', abilities: ['bolt', 'slam'] }),
  char('full', { kind: 'npc', name: 'Толпа', abilities: Array.from({ length: 40 }, (_, i) => `a${i}`) }),
];

test('player characters come first, each group by name, with a tick where the character has the ability', () => {
  const rows = assignRows(chars, 'bolt', '');
  assert.deepEqual(rows.map((r) => r.id), ['akira', 'mio', 'goblin', 'full']);
  assert.deepEqual(rows.map((r) => r.checked), [true, false, true, false]);
  assert.equal(rows[0].owner, 'Боря');
  assert.equal(rows[3].full, true, 'a character with forty abilities takes no more');
  assert.equal(rows[0].full, false);
});

test('the search looks at the name and the player', () => {
  assert.deepEqual(assignRows(chars, 'bolt', 'аня').map((r) => r.id), ['mio']);
  assert.deepEqual(assignRows(chars, 'bolt', 'гоб').map((r) => r.id), ['goblin']);
});

test('a characters list without the abilities member (a player view) is left out', () => {
  const card = { view: 'card', rev: 1, id: 'x', kind: 'pc', owner: null, name: 'Икс', subtitle: '', portrait: null, look: chars[0].look, hp: null };
  assert.deepEqual(assignRows([card], 'bolt', ''), []);
});

test('a tick appends the ability at the end, an untick takes it out, the rest keeps its order', () => {
  assert.deepEqual(toggled(['slam', 'wave'], 'bolt', true), ['slam', 'wave', 'bolt']);
  assert.deepEqual(toggled(['slam', 'bolt', 'wave'], 'bolt', false), ['slam', 'wave']);
  assert.deepEqual(toggled(['bolt'], 'bolt', true), ['bolt']);
});
