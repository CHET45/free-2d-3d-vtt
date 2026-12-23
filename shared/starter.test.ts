import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStarter } from './starter.ts';

const made = () => {
  const s = createStarter();
  s.use({ 'Двор': 'Yard', 'Искры': 'Sparks', 'Знает про мост.\nМолчит.': 'Knows of the bridge.\nKeeps silent.' });
  return s;
};

test('the texts of the starter content are put in, whole and only in the fields of words', () => {
  const v = made().fill({ places: [{ id: 'Двор', name: 'Двор', note: 'Двор и сад' }], library: [{ name: 'Искры', body: { model: 'Искры' } }] });
  assert.deepEqual(v, { places: [{ id: 'Двор', name: 'Yard', note: 'Двор и сад' }], library: [{ name: 'Sparks', body: { model: 'Искры' } }] });
});

test('people keep their names and words', () => {
  const v = {
    you: { name: 'Искры' }, roster: [{ name: 'Искры' }], players: [{ name: 'Искры' }],
    chars: [{ kind: 'pc', name: 'Искры' }, { kind: 'npc', name: 'Искры' }],
    journal: [{ kind: 'say', by: 'Искры', text: 'Двор' }, { kind: 'cast', cast: { by: 'Искры', ability: 'Искры' } }],
  };
  const before = structuredClone(v);
  made().fill(v);
  before.chars[1].name = 'Sparks';
  before.journal[1].cast!.ability = 'Sparks';
  assert.deepEqual(v, before);
});

test('the text the server has is found again by its translation', () => {
  const s = made();
  assert.equal(s.original('Knows of the bridge.\nKeeps silent.'), 'Знает про мост.\nМолчит.');
  assert.equal(s.original('My own note'), 'My own note');
});

test('without a dictionary nothing changes', () => {
  const s = createStarter();
  assert.deepEqual(s.fill({ name: 'Двор' }), { name: 'Двор' });
  assert.equal(s.original('Yard'), 'Yard');
  assert.equal(s.fill(null), null);
});
