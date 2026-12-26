// A prepared encounter: the arrangement it keeps and its file.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrangement, faceNumber, kept, plainLabel } from './encounter.ts';
import type { Encounter } from './encounter.ts';
import type { Vec3 } from './model.ts';
import { printEncounter } from './stable-json.ts';
import { parseEncounterFile } from './validate.ts';

const at = (...p: Vec3[]): Vec3[] => arrangement(p.map((q) => ({ p: q }))).map((f) => f.at);

test('offsets go from the figurine nearest to the middle, the order is kept', () => {
  assert.deepEqual(at([10, 0, 10], [11.5, 0, 10], [14.5, 0.5, 13]), [[-1.5, 0, 0], [0, 0, 0], [3, 0.5, 3]]);
  assert.deepEqual(at([7, 2, 7]), [[0, 0, 0]]);
  assert.deepEqual(at(), []);
  assert.deepEqual(at([0.1, 0, 0], [0.4, 0, 0]), [[0, 0, 0], [0.3, 0, 0]], 'no tails of floating point');
});

test('without a name of its own a figurine goes by its number when others of its kind stand there', () => {
  const goblin = { name: 'Гоблин', unique: false };
  assert.equal(plainLabel(goblin, 'Гоблин 2', []), null, 'nobody to mix it up with');
  assert.equal(plainLabel(goblin, 'Гоблин 2', ['Пост 12']), null);
  assert.equal(plainLabel(goblin, 'Гоблин 2', ['Гоблин 5']), 'Гоблин 2');
  assert.equal(plainLabel(goblin, 'Пост 12', ['Гоблин 1', 'Гоблин 3', 'Главарь']), 'Гоблин 2');
  assert.equal(plainLabel(goblin, 'Главарь', [null]), 'Гоблин 2');
  // the others the players do not see are not told of by a number
  assert.equal(plainLabel(goblin, null, ['Гоблин 2', 'Гоблин 3'], []), null);
  assert.equal(plainLabel(goblin, 'Главарь', ['Гоблин 2', 'Гоблин 3'], []), null);
  assert.equal(plainLabel(goblin, 'Главарь', [null, 'Гоблин 2', 'Гоблин 3'], ['Гоблин 3']), 'Гоблин 1');
  assert.equal(plainLabel(goblin, 'Гоблин 4', ['Гоблин 2'], []), 'Гоблин 4', 'a number they have read already stays');
  assert.equal(plainLabel({ name: 'Рин', unique: true }, 'Тень', [null, 'Рин 2']), null);
});

test('the number on a face is the one the table gave, never one of the GM\'s own words', () => {
  assert.deepEqual([null, 'Гоблин', 'Гоблин 3', 'Гоблин 12', 'Одноглазый', 'Пост 12', 'Гоблин 03'].map((l) => faceNumber('Гоблин', l)), [null, null, 3, 12, null, null, null]);
});

test('who is kept: no player’s character, no summoned one, one of a unique; a number is given anew, a word stays', () => {
  const chars: Record<string, { name: string; unique: boolean; owner: string | null }> = {
    wolf: { name: 'Волк', unique: false, owner: null }, chief: { name: 'Вожак 2', unique: true, owner: null }, hero: { name: 'Рин', unique: true, owner: 'Аня' },
  };
  const f = (char: string, x: number, label: string | null, more = {}) => ({ char, p: [x, 0, 0] as Vec3, ry: 0, label, ...more });
  const list = kept([f('wolf', 4, 'Волк 10'), f('wolf', 2, 'Волк 2'), f('hero', 0, null), f('chief', 0, 'Вожак 2'), f('chief', 9, null), f('wolf', 6, 'Одноглазый'), f('wolf', 1, null, { summon: {} }), f('lost', 1, null)], (id) => chars[id]);
  assert.deepEqual(list.map((x) => [x.figure.char, x.figure.label, x.from.p[0], x.figure.at[0]]), [['chief', 'Вожак 2', 0, -2], ['wolf', null, 2, 0], ['wolf', null, 4, 2], ['wolf', 'Одноглазый', 6, 4]]);
});

const FILE: Encounter = { id: 'ambush', name: 'Засада у моста', figures: [{ char: 'wolf', at: [0, 0, 0], ry: 0, label: null }, { char: 'chief', at: [1.5, 0, -3], ry: 1.571, label: 'Вожак' }] };

test('the file reads back as it was written, one figurine per line', () => {
  const printed = printEncounter(FILE);
  assert.deepEqual(parseEncounterFile(JSON.parse(printed), 'ambush'), { ok: true, value: FILE, warnings: [] });
  assert.equal(printed.split('\n').filter((l) => l.includes('"char"')).length, 2);
  assert.ok(printed.startsWith('{\n  "v": 1,\n  "id": "ambush"'));
});

test('a character without a file is a warning, a file with nobody or under another id an error', () => {
  const lost = parseEncounterFile(FILE, 'ambush', { character: (id) => id === 'wolf' });
  assert.ok(lost.ok);
  assert.deepEqual(lost.warnings.map((w) => [w.path, w.code, w.level]), [['/figures/1/char', 'ref', 'warn']]);
  assert.equal(parseEncounterFile({ ...FILE, figures: [] }, 'ambush').ok, false);
  assert.equal(parseEncounterFile(FILE, 'raid').ok, false);
  assert.equal(parseEncounterFile({ ...FILE, figures: [{ char: 'wolf' }] }, 'ambush').ok, false);
});
