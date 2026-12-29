import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultCharacter } from './model.ts';
import type { Attack, Bonus, Character, Feature, Item } from './model.ts';
import { HIDDEN_FEATURE, HIDDEN_ITEM, baseDefense, bonusValue, defenseBase, finalDefense, itemActive, modifier, profBonus, sheetCalc, STAT_NAMES } from './sheet-calc.ts';
import type { CalcSource } from './sheet-calc.ts';
import { SKILLS } from './sheet.ts';

const LOOK = { kind: 'standee', color: '#888888', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 } as Character['look'];

function char(over: Partial<Character> = {}): Character {
  return { ...defaultCharacter('rin', 'pc', 'Рин', 'Катя', LOOK), ...over };
}
const bonus = (to: Bonus['to'], n: number, o: Partial<Bonus> = {}): Bonus => ({ to, ref: null, n, stat: null, ...o });
const feature = (id: string, name: string, bonuses: Bonus[]): Feature => ({ id, name, source: 'feat', when: 'passive', text: '', counter: null, bonuses });
const item = (id: string, name: string, bonuses: Bonus[], o: Partial<Item> = {}): Item => ({
  id, name, qty: 1, where: 'bag', worn: false, note: 'заметка предмета', bonuses, attack: null, ability: null, counter: null, by: 'катя', ...o,
});
const attack = (id: string, o: Partial<Attack> = {}): Attack => ({
  id, name: 'Удар', stat: 0, prof: true, hit: 0, damage: '1d6', range: '5 фт', note: '', bonuses: [], ...o,
});
const inv = (items: Item[]) => ({ people: [], diary: [], inventory: { vis: {}, items }, pages: [] });
const all = () => true;

test('the modifier of a score and the proficiency bonus of a level', () => {
  assert.deepEqual([0, 1, 8, 9, 10, 11, 12, 13, 14, 15, 20, 30].map(modifier), [-5, -5, -1, -1, 0, 0, 1, 1, 2, 2, 5, 10]);
  assert.deepEqual([1, 4, 5, 8, 9, 12, 13, 16, 17, 20].map(profBonus), [2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
  assert.deepEqual(STAT_NAMES, ['Сила', 'Ловкость', 'Телосложение', 'Интеллект', 'Мудрость', 'Харизма']);
  assert.equal(bonusValue(bonus('defense', 1), [10, 14, 10, 10, 10, 10]), 1);
  assert.equal(bonusValue(bonus('defense', 1, { stat: 1 }), [10, 14, 10, 10, 10, 10]), 3);
});

test('Защита is 10 + the Dexterity modifier, a part each, no override', () => {
  const c = sheetCalc(char({ stats: [10, 14, 10, 10, 10, 10] }), all);
  assert.deepEqual(c.defense, { value: 12, parts: [{ label: 'База', n: 10, base: true }, { label: 'Ловкость', n: 2 }], override: null });
  assert.equal(sheetCalc(char({ stats: [10, 7, 10, 10, 10, 10] }), all).defense.value, 8);
});

test('an override replaces the value; the parts still carry the calculation; clearing it brings the sum back', () => {
  const pinned = sheetCalc(char({ stats: [15, 13, 14, 10, 8, 12], overrides: { defense: 13 } }), all);
  assert.equal(pinned.defense.value, 13);
  assert.equal(pinned.defense.override, 13);
  assert.deepEqual(pinned.defense.parts, [{ label: 'База', n: 10, base: true }, { label: 'Ловкость', n: 1 }]);
  const cleared = sheetCalc(char({ stats: [15, 13, 14, 10, 8, 12], overrides: {} }), all);
  assert.deepEqual([cleared.defense.value, cleared.defense.override], [11, null]);
});

test('a feature\'s bonus always counts; an item\'s while it is worn or in hand; a bonus may add a modifier', () => {
  const c = char({
    stats: [10, 14, 16, 10, 10, 10],
    features: [feature('tough', 'Стойкость', [bonus('defense', 0, { stat: 2 })])],
    records: inv([
      item('shield', 'Щит', [bonus('defense', 2)], { where: 'hands' }),
      item('ring', 'Кольцо', [bonus('defense', 1)], { where: 'body', worn: true }),
      item('cloak', 'Плащ', [bonus('defense', 1)], { where: 'bag' }),
      item('amulet', 'Амулет', [bonus('defense', 1)], { where: 'home', worn: false }),
      // marked worn but put away: not on the character, no bonus
      item('helmet', 'Шлем', [bonus('defense', 1)], { where: 'bag', worn: true }),
      item('boots', 'Сапоги', [bonus('defense', 1)], { where: 'home', worn: true }),
    ]),
  });
  const d = sheetCalc(c, all).defense;
  assert.deepEqual(d.parts, [
    { label: 'База', n: 10, base: true }, { label: 'Ловкость', n: 2 }, { label: 'Стойкость', n: 3 },
    { label: 'Щит', n: 2, note: 'в руках' }, { label: 'Кольцо', n: 1, note: 'надет' },
  ]);
  assert.equal(d.value, 18);
  assert.equal(finalDefense(c), 18);
});

test('a bonus the viewer may not read shows as a hidden item or feature with its value and no other text', () => {
  const c = char({
    stats: [10, 14, 10, 10, 10, 10],
    features: [feature('secret', 'Тайная черта', [bonus('defense', 1)])],
    records: inv([item('vest', 'Тайный жилет', [bonus('defense', 2)], { worn: true, where: 'body', by: 'боря' })]),
  });
  const reads = (_s: CalcSource) => false;
  const d = sheetCalc(c, reads).defense;
  assert.deepEqual(d.parts.slice(2), [{ label: HIDDEN_FEATURE, n: 1 }, { label: HIDDEN_ITEM, n: 2 }]);
  assert.equal(d.value, 15);
  const text = JSON.stringify(sheetCalc(c, reads));
  for (const word of ['Тайн', 'жилет', 'заметка', 'боря']) assert.ok(!text.includes(word), word);
  assert.deepEqual([HIDDEN_ITEM, HIDDEN_FEATURE], ['скрытый предмет', 'скрытая особенность']);
});

test('saves and skills: the modifier, proficiency once, expertise twice, bonuses aimed at all or at one; overrides', () => {
  const c = char({
    level: 5, stats: [16, 12, 10, 10, 14, 10], saves: [1, 0, 0, 0, 2, 0], skills: { athletics: 1, perception: 2 },
    customSkills: [{ id: 'driving', name: 'Вождение', stat: 1, prof: 1 }],
    features: [feature('lucky', 'Везение', [bonus('save', 1), bonus('skill', 2, { ref: 'stealth' }), bonus('skill', 1, { ref: 'custom.driving' }), bonus('save', 5, { ref: '4' })])],
    overrides: { 'save.2': 9, 'skill.history': 7, 'custom.driving': 4 },
  });
  const r = sheetCalc(c, all);
  assert.equal(r.prof.value, 3);
  assert.deepEqual(r.saves[0], { value: 7, parts: [{ label: 'Сила', n: 3 }, { label: 'Бонус мастерства', n: 3 }, { label: 'Везение', n: 1 }], override: null });
  assert.equal(r.saves[1].value, 2);
  assert.deepEqual([r.saves[2].value, r.saves[2].override], [9, 9]);
  assert.deepEqual(r.saves[4].parts, [
    { label: 'Мудрость', n: 2 }, { label: 'Бонус мастерства ×2', n: 6 }, { label: 'Везение', n: 1 }, { label: 'Везение', n: 5 },
  ]);
  assert.equal(r.saves[4].value, 14);
  assert.equal(r.saves.length, 6);
  assert.deepEqual(Object.keys(r.skills), SKILLS.map((s) => s.id));
  assert.deepEqual(r.skills.athletics.parts, [{ label: 'Сила', n: 3 }, { label: 'Бонус мастерства', n: 3 }]);
  assert.equal(r.skills.perception.value, 2 + 6);
  assert.deepEqual(r.skills.stealth.parts, [{ label: 'Ловкость', n: 1 }, { label: 'Везение', n: 2 }]);
  assert.equal(r.skills.acrobatics.value, 1);
  assert.deepEqual([r.skills.history.value, r.skills.history.override], [7, 7]);
  assert.deepEqual(r.custom.driving, {
    value: 4, parts: [{ label: 'Ловкость', n: 1 }, { label: 'Бонус мастерства', n: 3 }, { label: 'Везение', n: 1 }], override: 4,
  });
});

test('initiative and passive Perception; passive follows the Perception skill with its override', () => {
  const c = char({
    stats: [10, 12, 10, 10, 16, 10], skills: { perception: 1 },
    features: [feature('alert', 'Бдительность', [bonus('initiative', 2), bonus('passive', 5)])],
  });
  const r = sheetCalc(c, all);
  assert.deepEqual(r.initiative, { value: 3, parts: [{ label: 'Ловкость', n: 1 }, { label: 'Бдительность', n: 2 }], override: null });
  assert.deepEqual(r.passive, {
    value: 20, parts: [{ label: 'База', n: 10, base: true }, { label: 'Восприятие', n: 5 }, { label: 'Бдительность', n: 5 }], override: null,
  });
  const o = sheetCalc({ ...c, overrides: { 'skill.perception': 0, initiative: 2 } }, all);
  assert.equal(o.passive.value, 15);
  assert.deepEqual([o.initiative.value, o.initiative.override], [2, 2]);
  assert.deepEqual([sheetCalc({ ...c, overrides: { passive: 11 } }, all).passive.value], [11]);
});

test('the proficiency override feeds every number that uses it', () => {
  const c = char({ level: 1, stats: [10, 10, 10, 10, 16, 10], saves: [1, 0, 0, 0, 0, 0], ceAbility: 4, overrides: { prof: 4 } });
  const r = sheetCalc(c, all);
  assert.deepEqual(r.prof, { value: 4, parts: [{ label: 'Уровень 1', n: 2 }], override: 4 });
  assert.equal(r.saves[0].value, 4);
  assert.equal(r.ceDc.value, 8 + 4 + 3);
});

test('the DC and the attack of cursed energy follow ceAbility; without one, no modifier', () => {
  const c = char({ level: 2, stats: [10, 10, 10, 10, 16, 10], ceAbility: 4, features: [feature('f', 'Фокус', [bonus('ceDc', 1), bonus('ceAttack', 2)])] });
  const r = sheetCalc(c, all);
  assert.deepEqual(r.ceDc, {
    value: 14, parts: [{ label: 'База', n: 8, base: true }, { label: 'Бонус мастерства', n: 2 }, { label: 'Мудрость', n: 3 }, { label: 'Фокус', n: 1 }], override: null,
  });
  assert.deepEqual(r.ceAttack, { value: 7, parts: [{ label: 'Бонус мастерства', n: 2 }, { label: 'Мудрость', n: 3 }, { label: 'Фокус', n: 2 }], override: null });
  const none = sheetCalc({ ...c, ceAbility: null, features: [] }, all);
  assert.deepEqual([none.ceDc.value, none.ceAttack.value], [10, 2]);
  assert.deepEqual(none.ceAttack.parts, [{ label: 'Бонус мастерства', n: 2 }]);
  const pinned = sheetCalc({ ...c, overrides: { ceDc: 11, ceAttack: 3 } }, all);
  assert.deepEqual([pinned.ceDc.value, pinned.ceAttack.value], [11, 3]);
});

test('an attack hit: modifier, proficiency, its own addition and bonuses, the bonuses of features and items aimed at it; override', () => {
  const c = char({
    stats: [16, 14, 10, 10, 10, 10],
    attacks: [
      attack('fist', { hit: 1, bonuses: [bonus('hit', 1), bonus('defense', 9)] }),
      attack('knife', { stat: 1, prof: false }),
      attack('rock', { stat: null, prof: false }),
    ],
    features: [feature('brawl', 'Драчун', [bonus('hit', 1, { ref: 'fist' })])],
    records: inv([item('glove', 'Перчатка', [bonus('hit', 1)], { worn: true, where: 'body' })]),
    overrides: { 'hit.knife': 9 },
  });
  const r = sheetCalc(c, all);
  assert.deepEqual(r.hits.fist, {
    value: 3 + 2 + 1 + 1 + 1 + 1,
    parts: [
      { label: 'Сила', n: 3 }, { label: 'Бонус мастерства', n: 2 }, { label: 'Прибавка', n: 1 }, { label: 'Удар', n: 1 },
      { label: 'Драчун', n: 1 }, { label: 'Перчатка', n: 1, note: 'надет' },
    ],
    override: null,
  });
  assert.deepEqual([r.hits.knife.value, r.hits.knife.override], [9, 9]);
  assert.deepEqual(r.hits.knife.parts, [{ label: 'Ловкость', n: 2 }, { label: 'Перчатка', n: 1, note: 'надет' }]);
  assert.deepEqual(r.hits.rock, { value: 1, parts: [{ label: 'Перчатка', n: 1, note: 'надет' }], override: null });
});

test('the attack of an item is counted as the same attack of the sheet, for whoever reads the item', () => {
  const at = { name: 'Удар', stat: 0, prof: true, hit: 1, damage: '1d6', range: '', note: '' };
  const blade = item('blade', 'Клинок', [bonus('hit', 3)], { where: 'hands', attack: at });
  const c = char({
    stats: [16, 10, 10, 10, 10, 10], attacks: [attack('fist', { ...at })], features: [feature('sharp', 'Меткость', [bonus('hit', 2)])],
    records: inv([blade, item('rope', 'Верёвка', [])]), overrides: { 'hit.fist': 20 },
  });
  const own = sheetCalc({ ...c, overrides: {} }, all).hits;
  assert.equal(own.fist.value, 3 + 2 + 1 + 2 + 3);
  assert.deepEqual(own['item.blade'], own.fist);
  assert.deepEqual(Object.keys(own), ['fist', 'item.blade'], 'nothing for an item without an attack');
  assert.equal(sheetCalc(c, all).hits['item.blade'].value, 11, 'a number set by hand is the one attack\'s');
  const other = sheetCalc(c, (s) => s.kind !== 'item');
  assert.deepEqual(Object.keys(other.hits), ['fist']);
  assert.ok(!JSON.stringify(other).includes('blade') && !JSON.stringify(other).includes('Клинок'));
});

test('bonuses to the hit point maximum and speed are not numbers of the sheet; nothing else is computed', () => {
  const c = char({ features: [feature('big', 'Здоровяк', [bonus('hpMax', 5), bonus('speed', 10)])] });
  const r = sheetCalc(c, all);
  assert.deepEqual(Object.keys(r).sort(), ['ceAttack', 'ceDc', 'custom', 'defense', 'hits', 'initiative', 'mods', 'passive', 'prof', 'saves', 'skills'].sort());
  assert.ok(!JSON.stringify(r).includes('Здоровяк'));
  assert.deepEqual(r.mods, [0, 0, 0, 0, 0, 0]);
});

test('an item counts in hand, or worn while carried: not worn on the body, not worn in the bag or at home; «своё» counts as carried', () => {
  const rows: Array<[Item['where'], boolean, boolean]> = [
    ['hands', false, true], ['hands', true, true], ['body', true, true], ['body', false, false], ['own', true, true], ['own', false, false],
    ['bag', true, false], ['bag', false, false], ['home', true, false], ['home', false, false],
  ];
  for (const [where, worn, counts] of rows) assert.equal(itemActive({ where, worn }), counts, `${where} ${worn}`);
});

test('the base Защита is one function: sheetCalc starts from it and the migration of version 1 reads it', () => {
  const stats = [15, 13, 14, 10, 8, 12];
  assert.deepEqual(defenseBase(stats), [{ label: 'База', n: 10, base: true }, { label: 'Ловкость', n: 1 }]);
  assert.equal(baseDefense(stats), 11);
  const c = sheetCalc(char({ stats }), all);
  assert.deepEqual(c.defense.parts.slice(0, 2), defenseBase(stats));
  assert.equal(c.defense.value, baseDefense(stats));
});
