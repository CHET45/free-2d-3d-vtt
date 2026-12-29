// What each kind of cell of the bottom panel shows and does, and what the picker behind «+» offers (master plan F1;
// spec «Ячейки»; the approved mockup's LIB, picker() and detail()).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BarCell, Character } from '../../../shared/model.ts';
import { defaultCharacter } from '../../../shared/model.ts';
import { sheetCalc } from '../../../shared/sheet-calc.ts';
import type { AbilityView, CharSheet } from '../../../shared/view.ts';
import { barCells, cellInfo, pickerGroups, short } from './cells.ts';
import { ENERGY_WORDS } from './magic.ts';

const LOOK = { color: '#3a86c8', image: null, model: null, scale: 1, outfit: null } as unknown as Character['look'];
const LABELS = ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'];

const ability = (id: string, name: string, glyph = '火'): AbilityView => ({
  view: 'public', rev: 1, id, name, icon: { glyph, color: '#e04040' }, description: 'Сгусток пламени.', cost: '2 ПЭ',
  range: 150, target: { kind: 'point' },
} as unknown as AbilityView);
const ABILITIES = new Map([['fire', ability('fire', 'Огненный шар')], ['cut', ability('cut', 'Рассечение', '斬')]]);
const deps = { ability: (id: string) => ABILITIES.get(id), statLabels: LABELS, magic: ENERGY_WORDS };

/** Илья: ЛОВ 14, an attack, a feature, two items (a gun with an attack, a dagger with an ability), a roll row of his own. */
function ilya(bar: Array<BarCell | null> = []): CharSheet {
  const c = defaultCharacter('ilya', 'pc', 'Илья Дружинин', 'Moonbeam', LOOK);
  c.stats = [12, 14, 12, 17, 16, 11];
  c.ceAbility = 3;
  c.abilities = ['fire'];
  c.skills = { stealth: 1 };
  c.attacks = [{ id: 'blade', name: 'Созданный клинок', stat: 1, prof: true, hit: 0, damage: '1d8+3 руб.', range: '1,5 м', note: '', bonuses: [] }];
  c.features = [{ id: 'make', name: 'Созидание', source: 'class', when: 'action', text: 'Создаёт простой предмет.', counter: null, bonuses: [] }];
  c.records.inventory.items = [
    { id: 'gun', name: 'Пистолет', qty: 1, where: 'hands', worn: false, note: '', bonuses: [], ability: null, counter: null, by: '',
      attack: { name: 'Пистолет', stat: 1, prof: true, hit: 0, damage: '1d10+2 колющ.', range: '15 / 45 м', note: '' } },
    { id: 'dagger', name: 'Проклятый кинжал', qty: 1, where: 'hands', worn: false, note: '', bonuses: [], attack: null, ability: 'cut', counter: null, by: '' },
  ];
  c.sections = [{ id: 's1', title: 'Своё', rows: [{ id: 'r1', kind: 'roll', label: 'Огонь', formula: '3d6' }] }];
  c.bar = { rows: 1, cols: 6, cells: bar };
  const { gmNotes: _gm, ...rest } = c;
  return { ...rest, view: 'sheet', rev: 1, calc: sheetCalc(c, () => true) } as CharSheet;
}

test('a technique shows its glyph and aims its ability; one that is not assigned names nothing', () => {
  const info = cellInfo(ilya(), { kind: 'technique', id: 'fire' }, deps);
  assert.equal(info.glyph, '火');
  assert.equal(info.long, false);
  assert.equal(info.name, 'Огненный шар');
  assert.equal(info.cast, 'fire');
  assert.equal(info.roll, null);
  assert.equal(info.missing, null);
  assert.equal(cellInfo(ilya(), { kind: 'technique', id: 'cut' }, deps).missing, 'Способность недоступна');
});

test('an item\'s ability aims that ability and says which item it is from', () => {
  const info = cellInfo(ilya(), { kind: 'item', id: 'dagger' }, deps);
  assert.equal(info.cast, 'cut');
  assert.equal(info.glyph, '斬');
  assert.equal(info.name, 'Рассечение');
  assert.ok(info.chips.includes('предмет: Проклятый кинжал'));
  assert.equal(cellInfo(ilya(), { kind: 'item', id: 'gun' }, deps).missing, 'У предмета нет способности');
  // its file is broken or gone
  const unsent = { ability: (id: string) => (id === 'cut' ? undefined : ABILITIES.get(id)), statLabels: LABELS, magic: ENERGY_WORDS };
  const hidden = cellInfo(ilya(), { kind: 'item', id: 'dagger' }, unsent);
  assert.equal(hidden.missing, 'Способность предмета не найдена');
  assert.equal(hidden.name, 'Проклятый кинжал');
  assert.ok(cellInfo(ilya(), { kind: 'item', id: 'nope' }, deps).missing);
  const put = ilya();
  put.records.inventory.items[1]!.where = 'bag';
  const away = cellInfo(put, { kind: 'item', id: 'dagger' }, deps);
  assert.deepEqual([away.cast, away.glyph], [null, '斬']);
  assert.equal(away.missing, 'Возьмите «Проклятый кинжал» в руки или наденьте: «Записи», «Инвентарь»');
});

test('an attack rolls its hit, from the table of attacks or from an item; the card tells the damage', () => {
  const blade = cellInfo(ilya(), { kind: 'attack', id: 'blade' }, deps);
  assert.equal(blade.name, 'Созданный клинок');
  assert.equal(blade.roll?.kind, 'd20');
  assert.equal(blade.roll?.kind === 'd20' && blade.roll.mod, 4);
  assert.deepEqual(blade.chips, ['попадание +4', 'атака', '1,5 м']);
  assert.match(blade.desc, /1d8\+3 руб\./);
  assert.equal(blade.damage?.kind === 'formula' && blade.damage.formula, '1d8+3', 'rolled from the card');
  const gun = cellInfo(ilya(), { kind: 'attack', id: 'gun' }, deps);
  assert.equal(gun.name, 'Пистолет');
  assert.equal(gun.roll?.kind === 'd20' && gun.roll.mod, 4);
  assert.ok(gun.chips.includes('из инвентаря'));
  assert.ok(cellInfo(ilya(), { kind: 'attack', id: 'gone' }, deps).missing);
});

test('a cell tells one name from another: two words of it, and where two names begin alike, the word that differs', () => {
  assert.equal(short('Длинный меч'), 'Длинн\nмеч');
  assert.equal(short('Длинный лук', ['Длинный меч']), 'Длинн\nлук');
  assert.equal(short('Длинный меч', ['Длинный меч (двумя руками)']), 'Длинн\nмеч');
  assert.equal(short('Длинный меч (двумя руками)', ['Длинный меч']), 'Длинн\nдвумя');
  assert.equal(short('Скимитар'), 'Скими');
  assert.equal(short('Удар в спину'), 'Удар\nспину', 'a preposition says nothing');
  assert.equal(short('Меч +1', ['Меч']), 'Меч\n+1');
  assert.equal(short('1d6+2'), '1d6+2');
  assert.equal(short('«»'), '«»');
  const c = ilya();
  c.attacks = ['Длинный меч', 'Длинный меч двумя руками'].map((name, i) => ({ ...c.attacks[0], id: `a${i}`, name }));
  c.calc = sheetCalc(c as unknown as Character, () => true);
  assert.deepEqual(c.attacks.map((a) => cellInfo(c, { kind: 'attack', id: a.id }, deps).glyph), ['Длинн\nмеч', 'Длинн\nдвумя']);
});

test('a feature is «применено» and rolls nothing; its card names its source and when it is used', () => {
  const f = cellInfo(ilya(), { kind: 'feature', id: 'make' }, deps);
  assert.equal(f.feature, true);
  assert.equal(f.roll, null);
  assert.equal(f.cast, null);
  assert.deepEqual(f.chips, ['класс', 'действие']);
  assert.equal(f.desc, 'Создаёт простой предмет.');
});

test('a roll cell rolls its row of the sheet under a short glyph; a formula its dice', () => {
  const stealth = cellInfo(ilya(), { kind: 'roll', roll: 'skill.stealth' }, deps);
  assert.equal(stealth.name, 'Скрытность');
  assert.equal(stealth.glyph, 'Скрыт');
  assert.equal(stealth.long, true);
  assert.deepEqual(stealth.chips, ['d20 +4', 'навык']);
  assert.equal(cellInfo(ilya(), { kind: 'roll', roll: 'save.1' }, deps).glyph, 'СпЛОВ');
  assert.equal(cellInfo(ilya(), { kind: 'roll', roll: 'stat.3' }, deps).glyph, 'ИНТ');
  assert.equal(cellInfo(ilya(), { kind: 'roll', roll: 'init' }, deps).glyph, 'Иниц');
  const fire = cellInfo(ilya(), { kind: 'formula', formula: '3d6', label: 'Огонь' }, deps);
  assert.equal(fire.name, 'Огонь');
  assert.deepEqual(fire.roll, { kind: 'formula', formula: '3d6', label: 'Огонь', from: { kind: 'free', ref: '' }, char: 'ilya' });
  assert.ok(cellInfo(ilya(), { kind: 'roll', roll: 'custom.nope' }, deps).missing);
});

test('the cells of a sheet are its bar; a view from before the bar lays its abilities in order', () => {
  assert.deepEqual(barCells(ilya([null, { kind: 'roll', roll: 'init' }])), [null, { kind: 'roll', roll: 'init' }]);
  const old = { ...ilya(), bar: undefined } as unknown as CharSheet;
  assert.deepEqual(barCells(old), [{ kind: 'technique', id: 'fire' }]);
});

test('the picker offers everything not yet on the panel, in the mockup\'s groups', () => {
  const groups = pickerGroups(ilya([{ kind: 'technique', id: 'fire' }, { kind: 'roll', roll: 'skill.stealth' }]), deps);
  assert.deepEqual(groups.map((g) => g.title), ['ТЕХНИКИ И СПОСОБНОСТИ ПРЕДМЕТОВ', 'АТАКИ', 'ОСОБЕННОСТИ', 'БРОСКИ']);
  const [techs, attacks, features, rolls] = groups;
  assert.deepEqual(techs.rows.map((r) => r.cell), [{ kind: 'item', id: 'dagger' }], 'the technique on the panel is not offered');
  assert.deepEqual(attacks.rows.map((r) => r.cell), [{ kind: 'attack', id: 'blade' }, { kind: 'attack', id: 'gun' }]);
  assert.deepEqual(features.rows.map((r) => r.name), ['Созидание']);
  const names = rolls.rows.map((r) => r.name);
  assert.equal(names[0], 'Инициатива');
  assert.ok(names.includes('Атака ПЭ'));
  assert.ok(names.includes('Восприятие'));
  assert.ok(!names.includes('Скрытность'), 'on the panel already');
  assert.ok(names.includes('Спасбросок Ловкости'));
  assert.ok(names.includes('Проверка Силы'));
  assert.deepEqual(rolls.rows.at(-1)?.cell, { kind: 'formula', formula: '3d6', label: 'Огонь' });
});
