import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { parseFormula } from '../../../shared/dice.ts';
import type { RollEvent, RollSaid } from '../../../shared/protocol.ts';
import type { CalcNum, SheetCalc } from '../../../shared/sheet-calc.ts';
import {
  attackRoll, castRolls, cellRoll, d20, damageFormula, disadvantaged, deathSaveRoll, isLong, modsRule, readVis, requestOf, rollName, rollToast, sheetRoll, timesDice, visLabel, VIS_CHOICES,
} from './rolls.ts';
import type { RollChar } from './rolls.ts';
import { ENERGY_WORDS } from './magic.ts';

const n = (value: number): CalcNum => ({ value, parts: [], override: null });

/** Илья: the numbers as the server would send them, only those a roll reads. */
const calc = {
  mods: [1, 2, 1, 3, 3, 0],
  saves: [n(1), n(2), n(3), n(5), n(3), n(0)],
  skills: { perception: n(5), stealth: n(4), athletics: n(-1) },
  custom: { c1: n(7) },
  initiative: n(2),
  ceAttack: n(5),
  hits: { a1: n(3), a2: n(-2) },
} as unknown as SheetCalc;
const ilya: RollChar = {
  id: 'ilya',
  calc,
  customSkills: [{ id: 'c1', name: 'Взлом', stat: 1, prof: 1 }],
  attacks: [
    { id: 'a1', name: 'Удар кулаком', damage: '1d4+1' },
    { id: 'a2', name: 'Созданный клинок', damage: '1d8+3 руб.' },
    { id: 'a3', name: 'Пустой', damage: 'по ситуации' },
  ],
};

describe('what a roll is called', () => {
  const from = (kind: 'free' | 'skill' | 'save' | 'init' | 'attack', ref: string, label: string) => rollName({ label, from: { kind, ref } });
  test('a row every sheet has is named on the page that reads it, whatever words the roll came with', () => {
    assert.equal(from('skill', 'stealth', 'Stealth'), 'Скрытность');
    assert.equal(from('init', '', 'Initiative'), 'Инициатива');
    const death = deathSaveRoll('ilya');
    assert.equal(rollName({ label: 'Death save', from: death.from }), 'Спасбросок от смерти');
  });
  test('an ability, an attack and a making rolled on an English page read in Russian on this one', () => {
    const said = (label: string, s: RollSaid) => rollName({ label, from: null, said: s });
    assert.equal(said('Fire Bolt: to hit', { kind: 'cast', of: 'Огненный снаряд', part: 'hit' }), 'Огненный снаряд: попадание');
    assert.equal(said('Sword, damage', { kind: 'damage', of: 'Sword' }), 'Sword, урон');
    assert.equal(said('Sword, damage', { kind: 'damage', of: 'Sword', crit: true }), 'Sword, критический урон');
    assert.equal(said('Construction “Chest”: Intelligence, DC 14', { kind: 'make', thing: 'Сундук', dc: 14 }), 'Созидание «Сундук»: Интеллект, Сл 14');
  });
  test('what a person has named keeps its words, and a roll without a name stays without one', () => {
    assert.equal(from('skill', 'c1', 'Взлом'), 'Взлом');
    assert.equal(from('attack', 'a1', 'Удар кулаком'), 'Удар кулаком');
    assert.equal(rollName({ label: '', from: null }), '');
  });
});

describe('formulas', () => {
  test('a d20 with a modifier, with advantage and disadvantage; every text parses', () => {
    assert.equal(d20(5, null), '1d20+5');
    assert.equal(d20(0, null), '1d20');
    assert.equal(d20(-1, null), '1d20-1');
    assert.equal(d20(3, 'adv'), '2d20kh1+3');
    assert.equal(d20(-2, 'dis'), '2d20kl1-2');
    for (const f of ['1d20+5', '1d20', '1d20-1', '2d20kh1+3', '2d20kl1-2']) assert.equal(parseFormula(f).ok, true, f);
  });

  test('damage as typed: the formula, or the formula before the words that follow it; null when there is none', () => {
    assert.equal(damageFormula('1d4+1'), '1d4+1');
    assert.equal(damageFormula('1d8+3 руб.'), '1d8+3');
    assert.equal(damageFormula('2d6 + 3 колющий'), '2d6 + 3');
    assert.equal(damageFormula('по ситуации'), null);
    assert.equal(damageFormula(''), null);
  });
});

describe('the keys of a click (spec «Броски из листа», the mockup\'s rollD20)', () => {
  test('Shift advantage, Ctrl disadvantage, Alt only the GM, Alt+Shift only me, nothing: the tray\'s choice', () => {
    const k = (shift: boolean, ctrl: boolean, alt: boolean) => modsRule({ shift, ctrl, alt });
    assert.deepEqual(k(false, false, false), { adv: null, vis: null });
    assert.deepEqual(k(true, false, false), { adv: 'adv', vis: null });
    assert.deepEqual(k(false, true, false), { adv: 'dis', vis: null });
    assert.deepEqual(k(false, false, true), { adv: null, vis: 'gm' });
    // Alt+Shift is a visibility, not an advantage
    assert.deepEqual(k(true, false, true), { adv: null, vis: 'me' });
    assert.deepEqual(k(false, true, true), { adv: 'dis', vis: 'gm' });
    assert.deepEqual(k(true, true, false), { adv: 'adv', vis: null });
  });
});

describe('the rows of the sheet', () => {
  test('a stat\'s check, its save, a skill, an own skill, initiative and the cursed energy attack', () => {
    assert.deepEqual(sheetRoll(ilya, 'stat.3', ENERGY_WORDS), { kind: 'd20', mod: 3, label: 'Проверка Интеллекта', from: { kind: 'ability', ref: '3' }, char: 'ilya' });
    assert.deepEqual(sheetRoll(ilya, 'save.1', ENERGY_WORDS), { kind: 'd20', mod: 2, label: 'Спасбросок Ловкости', from: { kind: 'save', ref: '1' }, char: 'ilya' });
    assert.deepEqual(sheetRoll(ilya, 'skill.perception', ENERGY_WORDS), { kind: 'd20', mod: 5, label: 'Восприятие', from: { kind: 'skill', ref: 'perception' }, char: 'ilya' });
    assert.deepEqual(sheetRoll(ilya, 'custom.c1', ENERGY_WORDS), { kind: 'd20', mod: 7, label: 'Взлом', from: { kind: 'skill', ref: 'custom.c1' }, char: 'ilya' });
    assert.deepEqual(sheetRoll(ilya, 'init', ENERGY_WORDS), { kind: 'd20', mod: 2, label: 'Инициатива', from: { kind: 'init', ref: '' }, char: 'ilya' });
    assert.deepEqual(sheetRoll(ilya, 'ce', ENERGY_WORDS), { kind: 'd20', mod: 5, label: 'Атака ПЭ', said: { kind: 'magic', energy: true }, from: { kind: 'attack', ref: 'ce' }, char: 'ilya' });
  });

  test('a row the sheet does not have rolls nothing', () => {
    for (const ref of ['stat.6', 'save.x', 'skill.flying', 'skill.history', 'custom.zz', 'hp', '']) assert.equal(sheetRoll(ilya, ref, ENERGY_WORDS), null, ref);
  });

  test('an attack\'s hit and its damage are two rolls', () => {
    assert.deepEqual(attackRoll(ilya, 'a1', 'hit'), { kind: 'd20', mod: 3, label: 'Удар кулаком', from: { kind: 'attack', ref: 'a1' }, char: 'ilya' });
    assert.deepEqual(attackRoll(ilya, 'a2', 'damage'), { kind: 'formula', formula: '1d8+3', label: 'Созданный клинок, урон', said: { kind: 'damage', of: 'Созданный клинок' }, from: { kind: 'damage', ref: 'a2' }, char: 'ilya' });
    assert.equal(attackRoll(ilya, 'a3', 'damage'), null, 'damage without a formula');
    assert.equal(attackRoll(ilya, 'gone', 'hit'), null);
  });
});

describe('the cells of the bottom panel (F1 calls this)', () => {
  test('a roll cell rolls its row, a formula cell its dice, an attack cell its hit; the others roll nothing', () => {
    assert.deepEqual(cellRoll(ilya, { kind: 'roll', roll: 'skill.stealth' }, ENERGY_WORDS), sheetRoll(ilya, 'skill.stealth', ENERGY_WORDS));
    assert.deepEqual(cellRoll(ilya, { kind: 'formula', formula: '3d6', label: 'Огонь' }, ENERGY_WORDS),
      { kind: 'formula', formula: '3d6', label: 'Огонь', from: { kind: 'free', ref: '' }, char: 'ilya' });
    assert.deepEqual(cellRoll(ilya, { kind: 'formula', formula: '2d4+1', label: '' }, ENERGY_WORDS).label, '2d4+1');
    assert.deepEqual(cellRoll(ilya, { kind: 'attack', id: 'a1' }, ENERGY_WORDS), attackRoll(ilya, 'a1', 'hit'));
    assert.equal(cellRoll(ilya, { kind: 'technique', id: 'x' }, ENERGY_WORDS), null);
    assert.equal(cellRoll(ilya, { kind: 'feature', id: 'x' }, ENERGY_WORDS), null);
  });

  test('an attack cell naming an item rolls the number the sheet counted for the item\'s attack', () => {
    const pistol = { stat: 1, prof: true, hit: 1, damage: '1d10+2 колющ.', range: '15 / 45 м', note: '', name: 'Пистолет' };
    const armed: RollChar = {
      ...ilya,
      calc: { ...calc, hits: { ...calc.hits, 'item.gun': n(6) } } as unknown as SheetCalc,
      stats: [12, 14, 12, 17, 16, 11],
      records: { inventory: { items: [{ id: 'gun', name: 'Пистолет', attack: pistol }, { id: 'rope', name: 'Верёвка', attack: null }] } },
    };
    // the server's number, additions "to every hit" in it: nothing is counted again here
    assert.deepEqual(cellRoll(armed, { kind: 'attack', id: 'gun' }, ENERGY_WORDS),
      { kind: 'd20', mod: 6, label: 'Пистолет', from: { kind: 'attack', ref: 'item.gun' }, char: 'ilya' });
    assert.deepEqual(attackRoll(armed, 'gun', 'damage'),
      { kind: 'formula', formula: '1d10+2', label: 'Пистолет, урон', said: { kind: 'damage', of: 'Пистолет' }, from: { kind: 'damage', ref: 'item.gun' }, char: 'ilya' });
    assert.equal(cellRoll(armed, { kind: 'attack', id: 'rope' }, ENERGY_WORDS), null, 'an item without an attack rolls nothing');
    assert.equal(cellRoll(ilya, { kind: 'attack', id: 'gun' }, ENERGY_WORDS), null, 'a sheet without the item rolls nothing');
  });
});

describe('the request', () => {
  test('the keys turn a row into the request: advantage on a d20 only, Alt over the tray\'s choice', () => {
    const skill = sheetRoll(ilya, 'skill.perception', ENERGY_WORDS)!;
    assert.deepEqual(requestOf(skill, { shift: true, ctrl: false, alt: false }, 'all'),
      { formula: '2d20kh1+5', label: 'Восприятие', vis: 'all', from: { kind: 'skill', ref: 'perception' }, char: 'ilya' });
    assert.equal(requestOf(skill, { shift: false, ctrl: false, alt: true }, 'all').vis, 'gm');
    assert.equal(requestOf(skill, { shift: true, ctrl: false, alt: true }, 'gm').vis, 'me');
    assert.equal(requestOf(skill, null, 'me').formula, '1d20+5');
    const dmg = attackRoll(ilya, 'a1', 'damage')!;
    assert.equal(requestOf(dmg, { shift: true, ctrl: false, alt: false }, 'all').formula, '1d4+1', 'damage has no advantage');
    const free = { kind: 'formula', formula: '1d6', label: 'd6', from: { kind: 'free', ref: '' }, char: null } as const;
    assert.equal('char' in requestOf(free, null, 'all'), false, 'a free roll sends no character');
  });
});

describe('visibility', () => {
  test('the tray offers «Все, Ведущий, Только я» to a player and «Все, Никто, Только я» to the GM', () => {
    assert.deepEqual(VIS_CHOICES.player, [['all', 'Все'], ['gm', 'Ведущий'], ['me', 'Только я']]);
    assert.deepEqual(VIS_CHOICES.gm, [['all', 'Все'], ['gm', 'Никто'], ['me', 'Только я']]);
  });

  test('a kept choice is read back; anything else is «Все»', () => {
    assert.equal(readVis('gm'), 'gm');
    assert.equal(readVis('me'), 'me');
    assert.equal(readVis(null), 'all');
    assert.equal(readVis('nobody'), 'all');
  });

  test('the mark of a visibility, by who rolled (the mockup\'s data-v)', () => {
    assert.equal(visLabel('all', 'player'), '');
    assert.equal(visLabel('gm', 'player'), 'только ведущему');
    assert.equal(visLabel('gm', 'gm'), 'скрыто от игроков');
    assert.equal(visLabel('me', 'player'), 'только себе');
    assert.equal(visLabel('me', 'gm'), 'только себе');
  });
});

describe('the label over the bottom panel', () => {
  const ev = (o: Partial<RollEvent>): RollEvent => ({
    id: 'r', t0: 0, until: 4000, by: 'Аня', role: 'player', formula: '1d20+5', label: 'Восприятие', vis: 'all', from: null, char: null,
    parts: [], total: 17, ...o,
  });
  test('who: the character, else the player, else «Ведущий»; what, the total, the mark of visibility', () => {
    assert.equal(rollToast(ev({ char: { id: 'ilya', name: 'Илья Дружинин' } })), 'Илья Дружинин: Восприятие 17');
    assert.equal(rollToast(ev({ char: { id: 'goblin', name: 'Гоблин' }, figure: { token: 't-g1', name: 'Гоблин 1' } })), 'Гоблин 1: Восприятие 17');
    assert.equal(rollToast(ev({ vis: 'gm' })), 'Аня: Восприятие 17 · только ведущему');
    assert.equal(rollToast(ev({ by: '', role: 'gm', vis: 'gm', label: '' })), 'Ведущий: 1d20+5 17 · скрыто от игроков');
    assert.equal(rollToast(ev({ vis: 'me', total: -1 })), 'Аня: Восприятие −1 · только себе');
  });
});

describe('the dice of a cast', () => {
  const card = (roll: object | null) => ({ id: 'shot', name: 'Выстрел', roll: roll as never });
  test('an attack of the sheet gives the hit and the damage; the first one the caster has', () => {
    const r = castRolls(ilya, card({ attack: ['pistol', 'a2', 'a1'] }));
    assert.deepEqual(r.map((x) => [x.kind, x.kind === 'd20' ? x.mod : x.formula, x.label, x.from.kind, x.from.ref, x.char]), [
      ['d20', -2, 'Выстрел: попадание', 'attack', 'a2', 'ilya'],
      ['formula', '1d8+3', 'Выстрел: урон', 'damage', 'shot', 'ilya'],
    ]);
  });
  test('dice that heal are called healing', () => {
    const [r] = castRolls(ilya, card({ damage: '2d8+3', heals: true }));
    assert.deepEqual([r!.label, r!.said], ['Выстрел: лечение', { kind: 'cast', of: 'Выстрел', part: 'heal' }]);
  });
  test('what a card takes from the sheet: the modifier of its spells, its level, a die more from some levels', () => {
    const at = (c: Partial<RollChar>, roll: object) => castRolls({ ...ilya, ...c }, card(roll)).map((x) => x.kind === 'formula' && x.formula);
    assert.deepEqual(at({ ceAbility: 3 }, { damage: '1d8', plus: 'ce', heals: true }), ['1d8+3']);
    assert.deepEqual(at({ ceAbility: 5 }, { damage: '1d8', plus: 'ce' }), ['1d8'], 'a modifier of nothing');
    assert.deepEqual(at({ ceAbility: null }, { damage: '1d8', plus: 'ce' }), ['1d8'], 'the sheet names no ability: its DC and its attack have none either');
    assert.deepEqual(at({ level: 4 }, { damage: '1d10', plus: 'level' }), ['1d10+4']);
    const bolt = { damage: '1d10', grows: [5, 11, 17] };
    assert.deepEqual([1, 4, 5, 11, 20].map((level) => at({ level }, bolt)[0]), ['1d10', '1d10', '2d10', '3d10', '4d10']);
    assert.deepEqual(at({ level: 5 }, { damage: 'd6+2d4', grows: [2, 5] }), ['3d6+2d4'], 'the first dice alone');
    assert.deepEqual(castRolls(null, card({ ...bolt, plus: 'level' })).map((x) => x.kind === 'formula' && x.formula), ['1d10'], 'no sheet: as written');
  });
  test('ce rolls the attack of cursed energy; written formulas roll without a sheet too', () => {
    const ce = castRolls(ilya, card({ hit: 'ce', damage: '1d12' }));
    assert.deepEqual(ce.map((x) => (x.kind === 'd20' ? x.mod : x.formula)), [5, '1d12']);
    assert.deepEqual(castRolls(null, card({ hit: 'ce', damage: '1d4' })).map((x) => x.kind === 'formula' && x.formula), ['1d4']);
    assert.deepEqual(castRolls(null, card({ hit: '1d20+5', damage: '1d4' })).map((x) => x.kind === 'formula' && x.formula), ['1d20+5', '1d4']);
    assert.deepEqual(castRolls(ilya, card(null)), []);
  });
  test('doubles: each step of the state above the first doubles the damage dice', () => {
    assert.equal(timesDice('1d4+2', 4), '4d4+2');
    assert.equal(timesDice('d6', 2), '2d6');
    assert.equal(timesDice('1д4', 2), '2д4', 'the letter as typed');
    const at = (level: number | null) => castRolls(null, card({ hit: '1d20+5', damage: '1d4', doubles: 'smash' }), level).at(-1);
    assert.deepEqual([1, 2, 3, 4, null].map((l) => { const x = at(l); return x?.kind === 'formula' ? x.formula : null; }), ['1d4', '2d4', '4d4', '8d4', '1d4']);
    for (const f of ['2d4', '4d4', '8d4']) assert.ok(parseFormula(f).ok);
  });
  test('near: past the normal distance the hit rolls with disadvantage, the damage as before', () => {
    const shot = card({ attack: ['a2'], near: 100 });
    const at = (ft: number | null) => castRolls(ilya, shot, null, ft).map((x) => [x.kind === 'd20' ? `d20${x.mod}` : x.formula, x.label]);
    assert.deepEqual(at(100), [['d20-2', 'Выстрел: попадание'], ['1d8+3', 'Выстрел: урон']]);
    assert.deepEqual(at(100.4), at(100));
    assert.deepEqual(at(null), at(100));
    assert.deepEqual(at(150), [['2d20kl1-2', 'Выстрел: попадание, дальняя дистанция'], ['1d8+3', 'Выстрел: урон']]);
    const ce = castRolls(ilya, card({ hit: 'ce', near: 30 }), null, 40);
    assert.equal(ce[0].kind === 'formula' && ce[0].formula, '2d20kl1+5');
    const written = castRolls(null, card({ hit: '1d20+5', damage: '1d4', near: 50 }), null, 80);
    assert.deepEqual(written.map((x) => x.kind === 'formula' && x.formula), ['2d20kl1+5', '1d4']);
    assert.equal(castRolls(ilya, card({ attack: ['a2'] }), null, 500)[0].kind, 'd20');
  });
  test('isLong and disadvantaged', () => {
    assert.equal(isLong({ near: 50 }, 50.5), false);
    assert.equal(isLong({ near: 50 }, 51), true);
    assert.equal(isLong({}, 900), false);
    assert.equal(isLong(null, 900), false);
    assert.equal(disadvantaged('1d20+5'), '2d20kl1+5');
    assert.equal(disadvantaged('d20-1'), '2d20kl1-1');
    assert.equal(disadvantaged('1д20-1'), '2d20kl1-1');
    assert.equal(disadvantaged('2d20kh1+3'), '2d20kh1+3');
    assert.equal(disadvantaged('1d6'), '1d6');
    for (const f of ['2d20kl1+5', '2d20kl1-1']) assert.ok(parseFormula(f).ok);
  });
});
