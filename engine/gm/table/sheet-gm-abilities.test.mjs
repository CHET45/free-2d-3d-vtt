// The GM's block «Назначить способности» at the end of a sheet's tab «Персонаж» in «Правка» (flow G5 step 4).

import { dom, FakeEvent, byText, click, text } from '../../table/ui/fake-html.mjs';
import { card, gm, snapshot, tableBench } from '../../table/ui/bench.mjs';
import { nothing } from 'lit-html';
import { defaultCharacter } from '../../../shared/model.ts';
import { sheetCalc } from '../../../shared/sheet-calc.ts';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { gmBlockFor, gmSheetExtra, moveAbility, toggleAbility } = await import('./sheet-gm.ts');

beforeEach(() => dom.reset());

const ability = (id, name, effective = 'approved', extra = {}) => ({
  view: 'gm', rev: 1, id, name, icon: { glyph: '◎', color: '#3a86c8' }, description: '', cost: '', range: null,
  target: { kind: 'self' }, source: null, gmNotes: '', fx: { blocks: [] }, status: effective === 'draft' ? 'draft' : 'approved',
  remarks: [], effective, ...extra,
});

function bench({ abilities = ['fist'], views = [ability('fist', 'Кулак'), ability('blue', 'Синий', 'draft'), ability('amp', 'Усиление', 'changed')] } = {}) {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { abilities })], abilities: views }));
  b.table.slots.sheetExtra = gmSheetExtra(b.table);
  b.table.openSheet({ char: 'goblin', token: null }, { tab: 'main' });
  dom.flush();
  click(byText(b.hud.querySelector('.sheet'), '.sheet-mode button', 'Правка'));
  dom.flush();
  return b;
}

const block = (b) => b.hud.querySelector('.sheet [data-tab="main"] .gm-abilities');
const rows = (b) => block(b).querySelectorAll('.gm-ability');
const row = (b, name) => rows(b).find((el) => text(el.querySelector('.gm-ability-name')) === name);
const box = (b, name) => row(b, name).querySelector('input[type="checkbox"]');
const assigned = (b) => b.store.char('goblin').abilities;
const toggle = (input) => {
  input.checked = !input.checked;
  input.dispatchEvent(new FakeEvent('change', { bubbles: true }));
};

test('the block belongs to the tabs «О себе» and «Персонаж» of a character the GM sees whole', () => {
  const look = { kind: 'standee', color: '#3366cc', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };
  const whole = { view: 'gm', id: 'rin', kind: 'npc', unique: true, owner: null, name: 'Рин', look, abilities: [] };
  assert.equal(gmBlockFor('main', whole)?.id, 'rin');
  assert.equal(gmBlockFor('main', { ...whole, view: 'card' }), null);
});

test('a tick goes to the end, a cleared box leaves, a step stops at the ends; the input is never changed', () => {
  const list = Object.freeze(['a', 'b', 'c']);
  assert.deepEqual(toggleAbility(list, 'd', true), ['a', 'b', 'c', 'd']);
  assert.deepEqual(toggleAbility(list, 'b', true), ['a', 'b', 'c']);
  assert.deepEqual(toggleAbility(list, 'b', false), ['a', 'c']);
  assert.deepEqual(moveAbility(list, 'b', -1), ['b', 'a', 'c']);
  assert.deepEqual(moveAbility(list, 'b', 1), ['a', 'c', 'b']);
  assert.deepEqual(moveAbility(list, 'a', -1), ['a', 'b', 'c']);
  assert.deepEqual(moveAbility(list, 'c', 1), ['a', 'b', 'c']);
  assert.deepEqual(moveAbility(list, 'x', 1), ['a', 'b', 'c']);
});

test('every ability is listed: the assigned ones in hotbar order and checked, then the others by name, with the marks', () => {
  const b = bench({ abilities: ['fist', 'amp'] });
  assert.equal(text(block(b).querySelector('.gm-block-title')), 'Назначить способности');
  assert.deepEqual(rows(b).map((el) => text(el.querySelector('.gm-ability-name'))), ['Кулак', 'Усиление', 'Синий']);
  assert.deepEqual(rows(b).map((el) => el.querySelector('input[type="checkbox"]').checked), [true, true, false]);
  assert.equal(text(row(b, 'Синий').querySelector('.gm-ability-mark')), 'черновик');
  assert.equal(text(row(b, 'Усиление').querySelector('.gm-ability-mark')), 'изменено после проверки');
  assert.equal(row(b, 'Кулак').querySelector('.gm-ability-mark'), null);
  assert.equal(row(b, 'Синий').querySelector('button[aria-label="Выше в панели"]'), null, 'only assigned ones have an order');
});

test('a tick adds the ability at the end of the hotbar, clearing it takes it away', () => {
  const b = bench();
  toggle(box(b, 'Синий'));
  assert.deepEqual(assigned(b), ['fist', 'blue']);
  dom.flush();
  toggle(box(b, 'Кулак'));
  assert.deepEqual(assigned(b), ['blue']);
});

test('clearing the first of two assigned abilities leaves every box showing the assignment', () => {
  const b = bench({ abilities: ['fist', 'amp'] });
  toggle(box(b, 'Кулак'));
  assert.deepEqual(assigned(b), ['amp']);
  dom.flush();
  const checks = () => rows(b).map((el) => [text(el.querySelector('.gm-ability-name')), el.querySelector('input[type="checkbox"]').checked]);
  assert.deepEqual(checks(), [['Усиление', true], ['Кулак', false], ['Синий', false]]);
  toggle(box(b, 'Синий'));
  dom.flush();
  assert.deepEqual(checks(), [['Усиление', true], ['Синий', true], ['Кулак', false]]);
});

test('up and down change the hotbar order; the ends cannot go further', () => {
  const b = bench({ abilities: ['fist', 'blue', 'amp'] });
  const up = (name) => row(b, name).querySelector('button[aria-label="Выше в панели"]');
  const down = (name) => row(b, name).querySelector('button[aria-label="Ниже в панели"]');
  assert.equal(up('Кулак').disabled, true);
  assert.equal(down('Усиление').disabled, true);
  click(down('Кулак'));
  assert.deepEqual(assigned(b), ['blue', 'fist', 'amp']);
  dom.flush();
  click(up('Усиление'));
  assert.deepEqual(assigned(b), ['blue', 'amp', 'fist']);
});

test('an assigned id without an ability shows as missing and can be taken away', () => {
  const b = bench({ abilities: ['gone', 'fist'] });
  const missing = rows(b)[0];
  assert.equal(text(missing.querySelector('.gm-ability-name')), 'Способность не найдена');
  assert.equal(text(missing.querySelector('.gm-ability-id')), 'gone');
  toggle(missing.querySelector('input[type="checkbox"]'));
  assert.deepEqual(assigned(b), ['fist']);
});

test('no abilities in the campaign: the line says where they come from', () => {
  const b = bench({ abilities: [], views: [] });
  assert.equal(text(block(b).querySelector('.gm-empty')), 'В кампании пока нет способностей. Они появляются из файлов в campaign/abilities.');
});

test('at the limit of a character no more can be ticked', () => {
  const many = Array.from({ length: 41 }, (_, i) => ability(`a${String(i).padStart(2, '0')}`, `Приём ${String(i).padStart(2, '0')}`));
  const b = bench({ abilities: many.slice(0, 40).map((a) => a.id), views: many });
  assert.equal(box(b, 'Приём 40').disabled, true);
  assert.equal(box(b, 'Приём 00').disabled, false);
});

test('the other tabs get no assignment block, and a character seen as a card gets nothing', () => {
  const b = bench();
  for (const tab of ['bio', 'look']) {
    assert.equal(b.hud.querySelector(`.sheet [data-tab="${tab}"] .gm-abilities`), null, tab);
  }
  assert.equal(byText(b.hud.querySelector('.sheet [data-tab="bio"]'), 'h3', 'Назначить способности'), null);
  const extra = gmSheetExtra(b.table);
  assert.equal(extra('main', { char: 'x', token: null }, card('x', 'Икс')), nothing);
});

test('on the GM page «Игра» draws no GM block: no field, no «Удалить персонажа»; «Правка» draws them', () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { abilities: ['fist'] })], abilities: [ability('fist', 'Кулак')] }));
  b.table.slots.sheetExtra = gmSheetExtra(b.table);
  b.table.openSheet({ char: 'goblin', token: null });
  dom.flush();
  const sheet = b.hud.querySelector('.sheet');
  assert.equal(sheet.querySelectorAll('input').length, 0);
  assert.equal(byText(sheet, 'button', 'Удалить персонажа'), null);
  assert.equal(sheet.querySelector('.gm-block'), null);
  click(byText(sheet, '.sheet-mode button', 'Правка'));
  dom.flush();
  assert.ok(byText(sheet, 'button', 'Удалить персонажа'));
  assert.ok(sheet.querySelector('[data-tab="bio"] .gm-block'));
  assert.ok(sheet.querySelector('[data-tab="main"] .gm-abilities'));
});

test('an ability with a drawn emblem shows its picture in the list, the others their glyph', () => {
  const drawn = ability('fist', 'Кулак', 'approved', { icon: { glyph: '◎', color: '#3a86c8', frame: 'attack', svg: "<circle cx='32' cy='32' r='9'/>" } });
  const b = bench({ views: [drawn, ability('blue', 'Синий', 'draft')] });
  assert.ok(row(b, 'Кулак').querySelector('img.ab-icon'));
  assert.equal(row(b, 'Кулак').querySelector('.gm-ability-glyph'), null);
  assert.equal(text(row(b, 'Синий').querySelector('.gm-ability-glyph')), '◎');
});

// ── an empty list in «Игра» leads to where it is filled ───────────────────────

function emptyBench() {
  const b = tableBench({ role: 'gm', name: '' });
  // a character of the present form: an edit of its lists shows at once
  const file = defaultCharacter('goblin', 'npc', 'Гоблин', null, gm('x', 'x').look);
  const whole = gm('goblin', 'Гоблин', { ...file, view: 'gm', rev: 1, calc: sheetCalc(file, () => true), abilities: [] });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [whole], abilities: [ability('fist', 'Кулак')] }));
  b.table.slots.sheetExtra = gmSheetExtra(b.table);
  b.table.openSheet({ char: 'goblin', token: null }, { tab: 'main' });
  dom.flush();
  return b;
}
const mainTab = (b) => b.hud.querySelector('.sheet [data-tab="main"]');

test('no abilities in «Игра»: «Добавить» opens «Правка» on the list of the campaign with the first box in hand', () => {
  const b = emptyBench();
  assert.equal(block(b), null, 'the list of the campaign is only in «Правка»');
  const add = mainTab(b).querySelector('.sheet-techs .sheet-fill');
  assert.equal(text(add), 'Добавить');
  click(add);
  dom.flush();
  assert.equal(rows(b).length, 1);
  assert.equal(document.activeElement, box(b, 'Кулак'));
  assert.equal(mainTab(b).querySelector('.sheet-techs .sheet-fill'), null, 'not in «Правка»: the list is there already');
});

test('no attacks in «Игра»: the sheet says so, and «Добавить» makes one and opens «Правка» on its name', () => {
  const b = emptyBench();
  const line = mainTab(b).querySelector('.sheet-no-attacks');
  assert.match(text(line), /^Атак нет\./);
  click(line.querySelector('.sheet-fill'));
  dom.flush();
  const names = mainTab(b).querySelectorAll('.attacks .sheet-atk-edit .sheet-atk-name input');
  assert.deepEqual(names.map((el) => el.value), ['Новая атака']);
  assert.equal(document.activeElement, names[0], 'the name is typed at once');
  assert.equal(mainTab(b).querySelector('.sheet-no-attacks'), null);
});

test('a character with abilities and attacks has no «Добавить» in «Игра»', () => {
  const b = tableBench({ role: 'gm', name: '' });
  const attacks = [{ id: 'a1', name: 'Удар', stat: 0, prof: true, hit: 0, damage: '1d4', range: '5 фт', note: '', bonuses: [] }];
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { abilities: ['fist'], attacks })], abilities: [ability('fist', 'Кулак')] }));
  b.table.slots.sheetExtra = gmSheetExtra(b.table);
  b.table.openSheet({ char: 'goblin', token: null }, { tab: 'main' });
  dom.flush();
  assert.equal(mainTab(b).querySelector('.sheet-fill'), null);
});
