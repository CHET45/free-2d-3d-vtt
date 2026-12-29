// «Техники» of the sheet, at a table without cursed energy «Способности» (the approved mockup's #techs): the assigned abilities as `.item.x`
// rows in the order of the panel — glyph and name, the cost as chips; a click opens the description, the range and «на
// панель» (F1's slot); the GM's block of assigning under them in «Правка» (`sheetExtra('main', …)`).

import { dom, byText, click, text } from './fake-html.mjs';
import { card, gm, sheet, snapshot, tableBench } from './bench.mjs';
import { html } from 'lit-html';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

beforeEach(() => dom.reset());

const drawer = (b) => b.hud.querySelector('.sheet');
const tabs = (b) => drawer(b).querySelectorAll('.sheet-tabs button');
const section = (b) => drawer(b).querySelector('.sheet-body [data-tab="main"] .sheet-techs');
const main = (b) => drawer(b).querySelector('.sheet-body [data-tab="main"]');
const rows = (b) => section(b).querySelectorAll('.item');

const ability = (id, name, extra = {}) => ({
  view: 'public', rev: 1, id, name, icon: { glyph: '◎', color: '#3a86c8' }, description: '', cost: '',
  range: null, target: { kind: 'self' }, ...extra,
});
const BLUE = ability('blue', 'Синий', { cost: '2 ПЭ, действие', range: 60, target: { kind: 'point' }, description: 'Тянет всё к точке.' });
const FIST = ability('fist', 'Расходящийся кулак', { icon: { glyph: '✊', color: '#e04040' } });
const asGm = (a, effective) => ({ ...a, view: 'gm', source: null, gmNotes: '', fx: { blocks: [] }, status: 'draft', remarks: [], effective });

function owner(abilities = ['fist', 'blue'], views = [BLUE, FIST], more = {}) {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий', { abilities, ...more }), card('mirra', 'Мирра')], abilities: views }));
  return b;
}

test('the old tab id «abilities» opens «Персонаж», where the techniques stand under their heading', () => {
  const b = owner();
  b.table.openSheet({ char: 'yuli', token: null }, { tab: 'abilities' });
  dom.flush();
  assert.deepEqual(tabs(b).map(text), ['Персонаж', 'О себе']);
  assert.equal(main(b).hidden, false);
  assert.ok(main(b).querySelectorAll('h4').some((h) => text(h) === 'Способности'));
  click(byText(drawer(b), '.sheet-tabs button', 'О себе'));
  dom.flush();
  assert.equal(main(b).hidden, true);
});

test('the rows follow the order of the panel: glyph and name, the cost as chips; a click opens the description and the range', () => {
  const b = owner();
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  assert.equal(rows(b).length, 2);
  assert.deepEqual(rows(b).map((r) => text(r.querySelector('.t b'))), ['✊ Расходящийся кулак', '◎ Синий']);
  assert.deepEqual(rows(b)[1].querySelectorAll('.t .sh-chip').map(text), ['2 ПЭ', 'действие']);
  assert.equal(rows(b)[1].querySelector('.more'), null, 'closed until clicked');
  click(rows(b)[1].querySelector('.t'));
  dom.flush();
  const open = rows(b)[1];
  assert.ok(open.classList.contains('open'));
  assert.equal(text(open.querySelector('.more .sheet-text')), 'Тянет всё к точке.');
  assert.equal(text(open.querySelector('.more .ln .sh-chip')), 'дальность: 18 м (60 фт)');
  assert.ok(byText(open, 'button', 'на панель'), 'the owner may put it on the panel');
  assert.equal(section(b).querySelectorAll('input, textarea').length, 0);
  assert.equal(text(section(b).querySelector('.hint')), 'Способности назначает ведущий.');
  click(open.querySelector('.t'));
  dom.flush();
  assert.equal(rows(b)[1].querySelector('.more'), null);
});

test('an ability that names its counter says what a cast takes and what is left', () => {
  const choice = { kind: 'energy', counter: 'zaryady', min: 1, max: 1 };
  const vitals = { ...sheet('yuli', 'Юлий').vitals, counters: [{ id: 'c1', name: 'Заряды', cur: 2, max: 3, color: '#88aaff', reset: 'long' }] };
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.connect(snapshot({ chars: [sheet('yuli', 'Юлий', { abilities: ['blue', 'fist', 'far'], vitals })], abilities: [
    { ...BLUE, choice: { ...choice, name: 'Заряды' } }, { ...FIST, choice: { ...choice, counter: 'yachejki', name: 'Ячейки', max: 3 } }, ability('far', 'Далеко', { choice }),
  ] }));
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  const chips = (i) => {
    click(rows(b)[i].querySelector('.t'));
    dom.flush();
    return rows(b)[i].querySelectorAll('.more .ln .sh-chip').map(text);
  };
  assert.ok(chips(0).includes('«Заряды»: тратит 1, есть 2'));
  assert.ok(chips(1).includes('«Ячейки»: тратит 1–3'));
  assert.ok(!chips(2).some((x) => x.includes('тратит')), 'the price of such a one is in the words of its card');
});

test('«на панель» of a technique goes through F1 table.bar; a viewer who may not change the panel gets none', () => {
  const b = owner();
  const put = [];
  b.table.bar.add = (char, cell) => put.push([char, cell]);
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  click(rows(b)[0].querySelector('.t'));
  dom.flush();
  click(byText(rows(b)[0], 'button', 'на панель'));
  assert.deepEqual(put, [['yuli', { kind: 'technique', id: 'fist' }]]);
  b.table.bar.canEdit = () => false;
  b.table.refresh();
  dom.flush();
  assert.equal(byText(rows(b)[0], 'button', 'на панель'), null);
});

test('no techniques: «Пока ни одной.»; an id the server did not send is not shown to a player', () => {
  const b = owner([], []);
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  assert.equal(text(section(b).querySelector('.empty')), 'Пока ни одной.');

  dom.reset();
  const c = owner(['secret', 'blue'], [BLUE]);
  c.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  assert.deepEqual(rows(c).map((el) => text(el.querySelector('.t b'))), ['◎ Синий']);
});

test('the GM sees the marks, a missing ability by its id, and in «Правка» the block of the slot under the techniques', () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({
    you: { role: 'gm', name: '' },
    chars: [gm('goblin', 'Гоблин', { abilities: ['blue', 'gone', 'fist'] })],
    abilities: [asGm(BLUE, 'draft'), asGm(FIST, 'changed')],
  }));
  b.table.slots.sheetExtra = (which) => html`<div class="gm-extra">${which}</div>`;
  b.table.openSheet({ char: 'goblin', token: null });
  dom.flush();
  assert.equal(section(b).querySelector('.gm-extra'), null, 'assigning is «Правка»');
  click(byText(drawer(b), '.sheet-mode button', 'Правка'));
  dom.flush();
  const [blue, gone, fist] = rows(b);
  assert.equal(text(blue.querySelector('.sheet-draft')), 'черновик');
  assert.match(text(gone.querySelector('.t b')), /Способность не найдена/);
  assert.equal(text(gone.querySelector('.ability-id')), 'gone');
  assert.equal(text(fist.querySelector('.sheet-draft')), 'изменено после проверки');
  assert.equal(section(b).querySelector('.hint'), null, 'the GM is the one who assigns');
  assert.equal(text(section(b).querySelector('.gm-extra')), 'main');
});

test('a technique with a drawn emblem shows its picture before the name', () => {
  const drawn = ability('blue', 'Синий', { icon: { glyph: '◎', color: '#3a86c8', frame: 'technique', svg: "<circle cx='32' cy='32' r='9'/>" } });
  const b = owner(['fist', 'blue'], [drawn, FIST]);
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  const blue = rows(b).find((r) => text(r.querySelector('.t b')).includes('Синий'));
  assert.ok(blue.querySelector('.t b img.ab-icon'));
  assert.equal(blue.querySelector('.ability-glyph-t'), null);
});

test('on a phone the list says where abilities are cast from: there are neither cells nor an aim', (t) => {
  const said = (b) => { b.table.openSheet({ char: 'yuli', token: null }); dom.flush(); return text(section(b)).includes('Способности применяют с компьютера или планшета'); };
  assert.equal(said(owner()), false);
  dom.reset();
  const was = globalThis.matchMedia;
  globalThis.matchMedia = (query) => ({ matches: /max-width: 760px/.test(query), media: query, addEventListener() {}, removeEventListener() {} });
  t.after(() => { globalThis.matchMedia = was; });
  assert.equal(said(owner()), true);
});

test('at a table with cursed energy the section is «Техники»', () => {
  localStorage.setItem('dnd3d-char:аня', 'rin');
  const b = tableBench();
  const s = snapshot({ chars: [sheet('rin', 'Рин', { abilities: ['blue'] })], abilities: [BLUE] });
  s.table.campaign.energy = true;
  b.connect(s);
  b.table.openSheet({ char: 'rin', token: null });
  dom.flush();
  assert.ok(main(b).querySelectorAll('h4').some((h) => text(h) === 'Техники'));
  assert.equal(text(section(b).querySelector('.hint')), 'Техники назначает ведущий.');
});

test('on a phone the sheet begins with the ways to the attacks and to the abilities; the second unfolds them and goes there', async (t) => {
  const was = globalThis.matchMedia;
  const style = globalThis.getComputedStyle;
  t.after(() => { globalThis.matchMedia = was; globalThis.getComputedStyle = style; });
  globalThis.getComputedStyle = () => ({ position: 'sticky' });
  let b = owner();
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  assert.equal(main(b).querySelector('.sheet-jump'), null, 'a computer has the cells');
  dom.reset();
  globalThis.matchMedia = (query) => ({ matches: /max-width: 760px/.test(query), media: query, addEventListener() {}, removeEventListener() {} });
  b = owner();
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  click(main(b).querySelector('[data-fold="tech"] .sheet-fold'));
  dom.flush();
  assert.equal(section(b), null, 'folded');
  Object.defineProperty(main(b).closest('.sheet').querySelector('.sheet-head'), 'offsetHeight', { value: 165 });
  click(main(b).querySelector('.sheet-jump'));
  dom.flush();
  assert.ok(section(b));
  assert.equal(main(b).querySelector('[data-fold="tech"]').style.scrollMarginTop, '173px', 'its heading clears the head of the sheet');
  dom.reset();
  b = owner(undefined, undefined, { attacks: [{ id: 'bow', name: 'Короткий лук', stat: 1, prof: true, hit: 0, damage: '1d6', range: '', note: '', bonuses: [] }] });
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  assert.deepEqual(main(b).querySelectorAll('.sheet-jump').map(text), ['Атаки ↓', 'Способности ↓']);
  let went = null;
  Object.defineProperty(main(b).closest('.sheet').querySelector('.sheet-head'), 'offsetHeight', { value: 165 });
  const table = main(b).querySelector('table.attacks');
  table.scrollIntoView = (o) => { went = o; };
  click(main(b).querySelector('.sheet-jump'));
  dom.flush();
  assert.deepEqual(went, { block: 'start' });
  assert.equal(table.style.scrollMarginTop, '173px');
  click(main(b).querySelector('[data-fold="combat"] .sheet-fold'));
  dom.flush();
  assert.equal(main(b).querySelector('table.attacks'), null, 'folded');
  click(main(b).querySelector('.sheet-jump'));
  dom.flush();
  assert.equal(main(b).querySelector('table.attacks').style.scrollMarginTop, '173px', 'the section unfolds and the page goes there');
  dom.reset();
  b = owner([], []);
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  assert.equal(main(b).querySelector('.sheet-jump'), null, 'nothing to go to');
});
