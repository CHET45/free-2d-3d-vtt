// What reaches an English page from a table where others play in Russian: the names of rolls, the titles of hidden things
// that are shown, the reasons of refusals. Each is said by the reader's page; a text a person typed stays as it is.

import '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

document.documentElement.lang = 'en';
const { bothWords, lang, titleHere } = await import('../../../shared/i18n.ts');
const { castRolls, rollName, rollToast, sheetRoll } = await import('../state/rolls.ts');
const { SPELL_WORDS } = await import('../state/magic.ts');
const { lineView } = await import('./journal-lines.ts');
const { errorText, refusalText } = await import('./errors.ts');

const roll = (o) => ({
  id: 'r', t0: 0, until: 4000, by: 'Аня', role: 'player', formula: '1d20+5', label: '', vis: 'all', from: null, char: { id: 'ruta', name: 'Рута' },
  parts: [], total: 17, ...o,
});

test('a skill rolled on a Russian page reads in English', () => {
  assert.equal(lang(), 'en');
  const perception = roll({ label: 'Восприятие', from: { kind: 'skill', ref: 'perception' } });
  assert.equal(rollToast(perception), 'Рута: Perception 17');
  const line = lineView({ id: 'l', at: 0, kind: 'roll', roll: perception }, { role: 'gm', name: '', authorOf: () => null, colorOfToken: () => null, colorOfChar: () => null, rangeOf: () => null });
  assert.equal(line.body.label, 'Perception');
});

test('so do an ability, an attack of the sheet, the attack with magic and the check of a making', () => {
  const said = (label, s) => rollName({ label, from: { kind: 'attack', ref: 'x' }, said: s });
  assert.equal(said('Кулак ветра: попадание', { kind: 'cast', of: 'Кулак ветра', part: 'hit' }), 'Кулак ветра: to hit', 'a name of the table’s own');
  assert.equal(said('Огненный снаряд: урон', { kind: 'cast', of: 'Огненный снаряд', part: 'damage' }), 'Fire Bolt: damage', 'a spell of the kit');
  assert.equal(said('', { kind: 'cast', of: 'Кулак ветра', part: 'far' }), 'Кулак ветра: to hit, long range');
  assert.equal(said('Меч, урон', { kind: 'damage', of: 'Меч' }), 'Меч, damage', 'an attack a person wrote on the sheet');
  assert.equal(said('Атака заклинанием', { kind: 'magic', energy: false }), SPELL_WORDS.attack);
  assert.equal(said('Созидание «Сундук»: Интеллект, Сл 14', { kind: 'make', thing: 'Сундук', dc: 14 }), 'Construction “Chest”: Intelligence, DC 14');
});

test('a free text of a roll stays as it was typed', () => {
  assert.equal(rollName({ label: 'на удачу', from: { kind: 'free', ref: '' } }), 'на удачу');
  assert.equal(rollName({ label: 'Удар кулаком', from: { kind: 'attack', ref: 'a1' } }), 'Удар кулаком');
});

test('an English page sends the parts beside its own words, the name as the file has it', () => {
  const c = { id: 'ruta', calc: { mods: [], saves: [], skills: {}, custom: {}, initiative: { value: 0 }, ceAttack: { value: 4 }, hits: {} }, customSkills: [], attacks: [] };
  const [hit] = castRolls(c, { id: 'wind', name: 'Кулак ветра', roll: { hit: 'ce' } });
  assert.deepEqual([hit.label, hit.said], ['Кулак ветра: to hit', { kind: 'cast', of: 'Кулак ветра', part: 'hit' }]);
  assert.deepEqual(sheetRoll(c, 'ce', SPELL_WORDS).said, { kind: 'magic', energy: false });
});

test('a hidden thing shown by a Russian page has its title in the language of the reader', () => {
  const titles = { ru: 'Следы сажи на полу', en: 'Traces of soot on the floor' };
  assert.equal(titleHere({ title: titles.ru, titles }), titles.en);
  assert.equal(titleHere({ title: 'Тайник' }), 'Тайник', 'an author’s own title');
  assert.deepEqual(bothWords('Нет такого текста'), { ru: 'Нет такого текста', en: 'Нет такого текста' });
});

test('a refusal says its reason in English: the sheet the server did not take, the world that changed meanwhile', () => {
  assert.equal(errorText({ code: 'bad-input', msg: 'имя не длиннее 40 символов' }), 'the server did not accept the value: the name is 40 characters at most');
  assert.doesNotMatch(refusalText({ code: 'stale', msg: 'Состояние мира уже изменилось. Игровое действие из прежней сессии отменено.' }), /[а-я]/i);
});
