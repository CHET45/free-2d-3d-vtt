import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStarter } from './starter.ts';

const made = () => {
  const s = createStarter();
  s.use({
    'Двор': 'Yard', 'Искры': 'Sparks', 'Знает про мост.\nМолчит.': 'Knows of the bridge.\nKeeps silent.', 'Воздух трещит.': 'The air crackles.', 'Улица': 'Street', 'Постоялый двор': 'The Inn',
  }, { ids: ['yard', 'upstairs', 'keeper'], titles: ['Постоялый двор'] });
  return s;
};

test('the texts of the starter content are put in, whole and only in the fields of words', () => {
  const v = made().fill({ places: [{ id: 'yard', name: 'Двор', note: 'Двор и сад' }], library: [{ name: 'Искры', body: { model: 'Искры' } }] });
  assert.deepEqual(v, { places: [{ id: 'yard', name: 'Yard', note: 'Двор и сад' }], library: [{ name: 'Sparks', body: { model: 'Искры' } }] });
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

test('a thing goes back into the words of the file only where this page translated it', () => {
  const s = made();
  const at = (id: string, name: string, note: string) => s.fill({ objects: [{ id, name, note, gmNotes: '' }] }).objects[0];
  const theirs = at('o-1', 'Искры', 'Воздух трещит.');
  assert.deepEqual([theirs.name, theirs.note], ['Sparks', 'The air crackles.']);
  assert.deepEqual([s.originalOf('o-1', theirs.name), s.originalOf('o-1', theirs.note)], ['Искры', 'Воздух трещит.']);
  const own = at('o-2', 'Sparks', '');
  assert.deepEqual([own.name, s.originalOf('o-2', own.name)], ['Sparks', 'Sparks'], 'a word of the GM that reads as a translation');
  assert.equal(at('o-3', 'Искры', '').name, 'Искры', 'a thing of his own with a word of the starter content and no note');
  at('o-1', 'Sparks', 'My note');
  assert.equal(s.originalOf('o-1', 'Sparks'), 'Sparks', 'renamed since');
});

test('without a dictionary nothing changes', () => {
  const s = createStarter();
  assert.deepEqual(s.fill({ name: 'Двор' }), { name: 'Двор' });
  assert.equal(s.original('Yard'), 'Yard');
  assert.equal(s.fill(null), null);
});

test('the words of the GM stay his, also those that the starter content has', () => {
  const own = {
    meta: { title: 'Двор', subtitle: 'Двор' },
    map: { ground: 'Двор', places: [{ id: 'place-1', name: 'Двор', note: '' }], floors: [{ id: 'floor-1', name: 'Двор', y: 3, places: [{ id: 'place-2', name: 'Двор', note: 'Улица' }] }] },
    chars: [{ id: 'a', kind: 'npc', name: 'Искры', subtitle: '', gmNotes: 'Двор и сад', records: [{ id: 'r', name: 'Двор' }] }],
    objects: [{ id: 'b', name: 'Искры', note: '', gmNotes: '', traits: { trap: { armed: true, note: 'Двор' } } }],
    abilities: [{ id: 'c', name: 'Искры', description: 'Мои искры', source: '', fx: { blocks: [{ block: 'text', text: 'Искры' }] } }],
    encounters: [{ id: 'd', name: 'Двор', figures: [] }],
    deck: [{ asset: 'x', title: 'Двор' }],
  };
  const was = structuredClone(own);
  assert.deepEqual(made().fill(own), was);
});

test('what came with the table is known by its id or by a long text of its own, whatever else the GM changed', () => {
  const got = made().fill({
    meta: { title: 'Постоялый двор' },
    map: { ground: 'Постоялый двор', places: [{ id: 'yard', name: 'Двор', note: 'Моя заметка' }], floors: [{ id: 'upstairs', name: 'Двор', y: 3, places: [] }] },
    chars: [{ id: 'keeper', kind: 'npc', name: 'Искры', subtitle: '', gmNotes: 'Моё' }, { id: 'copy', kind: 'npc', name: 'Искры', gmNotes: 'Знает про мост.\nМолчит.' }],
    library: [{ id: 'sparks', group: 'Улица', name: 'Искры', note: 'Воздух трещит.' }, { id: 'mine', group: 'Улица', name: 'Искры', note: '' }],
    casts: [{ id: 'k', name: 'Искры' }],
  });
  assert.deepEqual(got, {
    meta: { title: 'The Inn' },
    map: { ground: 'The Inn', places: [{ id: 'yard', name: 'Yard', note: 'Моя заметка' }], floors: [{ id: 'upstairs', name: 'Yard', y: 3, places: [] }] },
    chars: [{ id: 'keeper', kind: 'npc', name: 'Sparks', subtitle: '', gmNotes: 'Моё' }, { id: 'copy', kind: 'npc', name: 'Sparks', gmNotes: 'Knows of the bridge.\nKeeps silent.' }],
    library: [{ id: 'sparks', group: 'Street', name: 'Sparks', note: 'The air crackles.' }, { id: 'mine', group: 'Street', name: 'Искры', note: '' }],
    casts: [{ id: 'k', name: 'Sparks' }],
  });
});

test('a name the program gave is read in the language of the page and kept in the one it is stored in, until the GM gives another', () => {
  const s = createStarter();
  s.called('door-2', 'Дверь 2', 'Door 2');
  const door = (name: string) => s.fill({ table: { objects: [{ id: 'door-2', name, note: '' }] } }).table.objects[0].name;
  assert.equal(door('Дверь 2'), 'Door 2');
  assert.equal(s.originalOf('door-2', 'Door 2'), 'Дверь 2');
  assert.equal(door('Погреб'), 'Погреб');
  assert.equal(s.originalOf('door-2', 'Погреб'), 'Погреб');
  assert.equal(s.originalOf('door-3', 'Door 2'), 'Door 2');
  assert.deepEqual(s.fill({ id: 'other', name: 'Дверь 2', note: '' }), { id: 'other', name: 'Дверь 2', note: '' });
});
