// Rolls from the tray «Кубики», the rows of the sheet and the label over the bottom panel (master plan C2; the approved
// mockup's #dice, #toast, #abil and «Бой»).

import { dom, byText, click, press, text, type, FakeEvent } from './fake-html.mjs';
import { campaign, card, gm, LOOK, settle, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { defaultCharacter } from '../../../shared/model.ts';
import { sheetCalc } from '../../../shared/sheet-calc.ts';
import { starter } from '../../../shared/starter.ts';
import { AGAIN_MS } from './turn-end.ts';

beforeEach(() => dom.reset());
afterEach(() => {
  delete globalThis.getSelection;
});

const buttons = (b) => b.hud.querySelector('.sh-buttons');
const byLabel = (root, label) => root.querySelectorAll('button').find((x) => x.getAttribute('aria-label') === label);
const popBox = (b) => {
  const box = b.hud.querySelector('.sh-pop');
  return box && !box.hidden ? box : null;
};
const rolls = (b) => b.socket.requests('roll');

/** Юлий's file: Ловкость 14, Мудрость 16, proficient in Wisdom saves and Perception, an own skill, two attacks. */
function yuliFile(owner = 'Аня') {
  const c = defaultCharacter('yuli', 'pc', 'Юлий', owner, LOOK);
  c.stats = [12, 14, 12, 10, 16, 8];
  c.level = 1;
  c.saves = [0, 0, 0, 0, 1, 0];
  c.skills = { perception: 1, stealth: 2 };
  c.customSkills = [{ id: 'c1', name: 'Взлом', stat: 1, prof: 0 }];
  c.attacks = [
    { id: 'a1', name: 'Удар кулаком', stat: 0, prof: true, hit: 0, damage: '1d4+1', range: '5 фт', note: '', bonuses: [] },
    { id: 'a2', name: 'Пустой выпад', stat: null, prof: false, hit: 0, damage: 'по ситуации', range: '', note: '', bonuses: [] },
  ];
  return c;
}

function sheetView(owner = 'Аня') {
  const c = yuliFile(owner);
  const calc = sheetCalc(c, () => true);
  const { gmNotes: _gm, ...rest } = c;
  return sheet('yuli', 'Юлий', { ...rest, view: 'sheet', rev: 1, calc });
}

function player() {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.connect(snapshot({ campaign: { ...campaign(), energy: true }, chars: [sheetView()], tokens: [token('t-yuli', 'yuli')] }));
  b.socket.answer('roll', () => ({ ok: true, id: 'r1', t0: 1, until: 4001 }));
  return b;
}

function openTray(b) {
  click(byLabel(buttons(b), 'Кубики'));
  dom.flush();
  return popBox(b);
}

// ── the tray ──

test('«Кубики» stands first among the buttons and opens the tray of the mockup: seven dice, the formula, «Кто видит бросок»', () => {
  const b = player();
  const labels = buttons(b).querySelectorAll('.sh-btn').map((x) => x.getAttribute('aria-label'));
  assert.equal(labels[0], 'Кубики');
  assert.equal(labels[1], 'Инструменты');
  const pop = openTray(b);
  assert.ok(pop, 'the tray opens in the shell\'s popover');
  assert.deepEqual(pop.querySelectorAll('.dice-tray-dice button').map(text), ['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100']);
  assert.equal(pop.querySelector('input.dice-formula').getAttribute('placeholder'), 'Формула: 2d6+3');
  assert.equal(text(pop.querySelector('h6')), 'КТО ВИДИТ БРОСОК');
  assert.deepEqual(pop.querySelectorAll('.sh-seg button').map(text), ['Все', 'Ведущий', 'Только я']);
  assert.equal(pop.querySelector('.sh-seg button[aria-pressed="true"]').textContent, 'Все');
});

test('a die of the tray rolls for the player\'s character, seen by everyone by default', async () => {
  const b = player();
  click(byText(openTray(b), 'button', 'd20'));
  await settle();
  assert.deepEqual(rolls(b), [{ formula: '1d20', label: 'd20', vis: 'all', from: { kind: 'free', ref: '' }, char: 'yuli', token: 't-yuli' }]);
  assert.ok(popBox(b), 'the tray stays open for the next throw');
});

test('«Ведущий» is taken for the next rolls and kept in the browser for the next visit', async () => {
  const b = player();
  const pop = openTray(b);
  click(byText(pop, '.sh-seg button', 'Ведущий'));
  dom.flush();
  assert.equal(popBox(b).querySelector('.sh-seg button[aria-pressed="true"]').textContent, 'Ведущий');
  click(byText(popBox(b), 'button', 'd6'));
  await settle();
  assert.equal(rolls(b)[0].vis, 'gm');
  assert.equal(localStorage.getItem('dnd3d-roll-vis:player'), 'gm');
  assert.equal(b.table.rolls.vis(), 'gm');
});

test('the formula rolls on Enter; a formula the dice cannot throw is told under the field and sends nothing', async () => {
  const b = player();
  const field = openTray(b).querySelector('input.dice-formula');
  type(field, '2к6 + 3');
  press(field, 'Enter');
  await settle();
  assert.deepEqual(rolls(b).map((r) => [r.formula, r.label]), [['2к6 + 3', '2к6 + 3']]);
  type(field, '2d7');
  press(field, 'Enter');
  await settle();
  assert.equal(rolls(b).length, 1);
  assert.match(text(popBox(b).querySelector('[role="alert"]')), /d7/);
  // typing again clears the message
  type(field, '1d8');
  dom.flush();
  assert.equal(popBox(b).querySelector('[role="alert"]'), null);
});

test('a refused formula is no longer told once the tray was closed and opened again', () => {
  const b = player();
  const field = openTray(b).querySelector('input.dice-formula');
  type(field, '2d7');
  press(field, 'Enter');
  dom.flush();
  assert.ok(popBox(b).querySelector('[role="alert"]'));
  click(byLabel(buttons(b), 'Кубики'));
  dom.flush();
  assert.equal(popBox(b) === null, true, 'closed');
  const again = openTray(b);
  assert.equal(again.querySelector('[role="alert"]') === null, true, 'the old message is gone');
  assert.equal(again.querySelector('input.dice-formula').getAttribute('aria-invalid'), 'false');
});

test('the GM\'s tray says «Все, Никто, Только я» and rolls free', async () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm' }, chars: [gm('skarna', 'Скарна')] }));
  b.socket.answer('roll', () => ({ ok: true, id: 'r1', t0: 1, until: 4001 }));
  const pop = openTray(b);
  assert.deepEqual(pop.querySelectorAll('.sh-seg button').map(text), ['Все', 'Никто', 'Только я']);
  click(byText(pop, '.sh-seg button', 'Никто'));
  click(byText(popBox(b), 'button', 'd100'));
  await settle();
  assert.deepEqual(rolls(b), [{ formula: '1d100', label: 'd100', vis: 'gm', from: { kind: 'free', ref: '' } }]);
  assert.equal(localStorage.getItem('dnd3d-roll-vis:gm'), 'gm');
});

test('a refused roll is told as a toast', async () => {
  const b = player();
  b.socket.answer('roll', () => ({ ok: false, code: 'rate' }));
  click(byText(openTray(b), 'button', 'd4'));
  await settle();
  assert.match(b.toasts.at(-1), /^Бросок не удался/);
});

// ── the label over the bottom panel ──

const shownRoll = (o = {}) => ({
  id: 'r9', t0: 1, until: 4001, by: 'Аня', role: 'player', formula: '1d20+5', label: 'Восприятие', vis: 'gm', from: null,
  char: { id: 'yuli', name: 'Юлий' }, parts: [], total: 17, ...o,
});

test('a roll shown to this page puts the mockup\'s label over the bottom panel; it only tells, and fades on its own', () => {
  const b = player();
  b.socket.fire('roll', shownRoll());
  dom.flush();
  const box = b.hud.querySelector('.sh-above .roll-toasts');
  assert.ok(box.classList.contains('sh-pass'), 'a press on the label reaches the scene');
  const labels = box.querySelectorAll('.roll-toast');
  assert.deepEqual(labels.map(text), ['Юлий: Восприятие 17 · только ведущему']);
  labels[0].dispatchEvent(new FakeEvent('animationend'));
  assert.equal(box.querySelectorAll('.roll-toast').length, 0);
});

test('the roller\'s own throw shows no label before the server shows the roll', () => {
  const b = player();
  b.socket.fire('roll:throw', shownRoll());
  dom.flush();
  assert.equal(b.hud.querySelectorAll('.roll-toast').length, 0);
});

test('a revealed critical hit has an impact banner and an emphasized result, never before reveal', () => {
  const b = player();
  const critical = shownRoll({ from: { kind: 'attack', ref: 'a1' }, total: 25,
    parts: [{ kind: 'dice', sign: 1, sides: 20, faces: [20], kept: [true], keep: null, value: 20 }] });
  b.socket.fire('roll:throw', critical);
  assert.equal(b.hud.querySelectorAll('.roll-toast-critical').length, 0);
  b.socket.fire('roll', critical);
  const banner = b.hud.querySelector('.roll-toast-critical');
  assert.ok(banner);
  assert.match(text(banner), /Критическое попадание/);
  assert.equal(text(banner.querySelector('.roll-critical-total')), '25');
  assert.match(text(banner), /только ведущему/);
});

test('medium quality keeps the critical result prominent with a quiet impact', () => {
  const b = player();
  b.table.ctx.quality = { info: () => ({ preset: 'medium' }) };
  b.socket.fire('roll', shownRoll({ from: { kind: 'attack', ref: 'a1' }, total: 25,
    parts: [{ kind: 'dice', sign: 1, sides: 20, faces: [20], kept: [true], keep: null, value: 20 }] }));
  const banner = b.hud.querySelector('.roll-toast-critical');
  assert.ok(banner.classList.contains('roll-critical-quiet'));
  assert.equal(text(banner.querySelector('.roll-critical-total')), '25');
});

const hit = (o = {}) => shownRoll({ id: 'h1', label: 'Удар кулаком', vis: 'all', from: { kind: 'attack', ref: 'a1' }, formula: '1d20+3',
  parts: [{ kind: 'dice', sign: 1, sides: 20, faces: [14], kept: [true], keep: null, value: 14 }], ...o });
const natural = [{ kind: 'dice', sign: 1, sides: 20, faces: [20], kept: [true], keep: null, value: 20 }];
const damageOn = (b) => b.hud.querySelectorAll('.roll-toast button').filter((x) => text(x) === 'Урон');

test('one\'s own hit has «Урон» on its label and in the journal: one press, one damage, and nobody\'s hit points change', async () => {
  const b = player();
  b.app.ctx.ui.shell.dock.show('journal');
  b.socket.fire('roll', hit());
  dom.flush();
  const inJournal = () => byText(b.hud.querySelector('.msgs'), 'button', 'Урон');
  assert.ok(inJournal());
  assert.equal(damageOn(b).length, 1);
  click(damageOn(b)[0]);
  await settle();
  dom.flush();
  assert.deepEqual(rolls(b).map((r) => [r.formula, r.said, r.vis, r.char]), [['1d4+1', { kind: 'damage', of: 'Удар кулаком', hit: 'h1' }, 'all', 'yuli']]);
  assert.equal(damageOn(b).length, 0);
  assert.equal(inJournal(), null, 'gone from the journal with it');
  assert.equal(b.socket.requests('char:patch').length, 0);
});

test('«Урон» after a natural twenty throws the dice twice and says so; a hidden hit has a hidden damage', async () => {
  const b = player();
  b.socket.fire('roll', hit({ parts: natural, vis: 'gm' }));
  click(damageOn(b)[0]);
  await settle();
  assert.deepEqual(rolls(b).map((r) => [r.formula, r.said, r.vis]), [['2d4+1', { kind: 'damage', of: 'Удар кулаком', hit: 'h1', crit: true }, 'gm']]);
});

test('no «Урон»: another\'s hit, the hit of an ability, a skill, an attack without dice; a refused damage may be rolled again', async () => {
  const b = player();
  for (const o of [{ by: 'Боря' }, { by: '', role: 'gm' }, { said: { kind: 'cast', of: 'Вспышка', part: 'hit' } }, { from: { kind: 'skill', ref: 'stealth' } }, { from: { kind: 'attack', ref: 'a2' } }]) {
    b.socket.fire('roll', hit(o));
    assert.equal(damageOn(b).length, 0, JSON.stringify(o));
  }
  b.socket.answer('roll', () => ({ ok: false, code: 'rate' }));
  b.socket.fire('roll', hit({ id: 'h2' }));
  assert.ok(b.table.rolls.damageOf(hit({ id: 'h2' })));
  await b.table.rolls.damage(hit({ id: 'h2' }));
  assert.ok(b.table.rolls.damageOf(hit({ id: 'h2' })), 'nothing was rolled');
});

test('a hit whose damage is in the journal offers no second one: after a reload, from another page, rolled by hand', () => {
  const dealt = (o) => shownRoll({ id: 'd1', label: 'Удар кулаком, урон', formula: '1d4+1', vis: 'all', from: { kind: 'damage', ref: 'a1' }, ...o });
  const left = (...list) => {
    const b = player();
    b.socket.fire('journal:history', list.map((roll) => ({ id: roll.id, at: roll.t0, kind: 'roll', roll })));
    return list.filter((e) => b.table.rolls.damageOf(e)).map((e) => e.id);
  };
  const said = (id) => ({ kind: 'damage', of: 'Удар кулаком', hit: id });
  assert.deepEqual(left(hit()), ['h1']);
  assert.deepEqual(left(hit(), dealt({ said: said('h1') })), []);
  assert.deepEqual(left(hit(), hit({ id: 'h2' }), dealt({ said: said('h1') })), ['h2'], 'two hits, the damage of the first');
  assert.deepEqual(left(hit(), dealt()), [], 'rolled from the sheet, or kept by an older table');
  assert.deepEqual(left(hit(), dealt(), hit({ id: 'h2' })), ['h2'], 'the next hit of that attack');
  for (const other of [{ by: 'Боря' }, { role: 'gm', by: 'Ведущий' }]) assert.deepEqual(left(hit(), dealt({ said: said('h1'), ...other })), ['h1'], `named by another: ${JSON.stringify(other)}`);
  for (const other of [{ from: { kind: 'damage', ref: 'a2' } }, { by: 'Боря' }, { figure: { token: 't9', name: 'Другая' } }]) assert.deepEqual(left(hit(), dealt(other)), ['h1'], JSON.stringify(other));

  const b = player();
  b.socket.fire('roll', hit());
  assert.equal(damageOn(b).length, 1);
  b.socket.fire('roll', dealt({ said: said('h1') }));
  assert.equal(damageOn(b).length, 0, 'the label lets go of its button when the damage comes from another page');
});

test('the label of a hit waits for its «Урон» past any number of seconds and goes with ×, the next attack of the same figurine, the next turn and its figurine', () => {
  const b = player();
  const labels = () => b.hud.querySelectorAll('.roll-toast').map((x) => x.dataset.roll);
  const turn = (at, extra = {}) => b.socket.fire('delta', { turn: { round: 1, queue: { at, list: [{ token: 't-yuli' }, { token: 'x' }] }, ...extra } });
  turn('t-yuli');
  b.socket.fire('roll', hit());
  b.hud.querySelector('.roll-toast').dispatchEvent(Object.assign(new FakeEvent('animationend'), { animationName: 'roll-in' }));
  assert.deepEqual(labels(), ['h1'], 'the animation it comes with is not its end');
  click(byLabel(b.hud.querySelector('.roll-toast'), 'Закрыть'));
  assert.deepEqual(labels(), []);
  b.socket.fire('roll', hit({ id: 'h2' }));
  b.socket.fire('roll', hit({ id: 'h3' }));
  assert.deepEqual(labels(), ['h3'], 'a missed one is over with the next attack');
  // the phone slept and woke in the same turn
  const wakes = snapshot({ campaign: { ...campaign(), energy: true }, chars: [sheetView()], tokens: [token('t-yuli', 'yuli')] });
  wakes.table.turn = { round: 1, queue: { at: 't-yuli', list: [{ token: 't-yuli' }, { token: 'x' }] } };
  b.socket.fire('snapshot', { ...wakes, journal: ['h2', 'h3'].map((id) => ({ id: `r-${id}`, at: 1, kind: 'roll', roll: hit({ id }) })) });
  assert.deepEqual(labels(), ['h3']);
  assert.equal(damageOn(b).length, 1);
  turn('t-yuli', { queue: { at: 't-yuli', list: [{ token: 't-yuli', init: 4 }] } });
  assert.deepEqual(labels(), ['h3'], 'the same turn');
  turn('x');
  assert.deepEqual(labels(), []);
  b.socket.fire('roll', hit({ id: 'h4' }));
  b.socket.fire('delta', { gone: { tokens: ['t-yuli'] } });
  assert.deepEqual(labels(), []);
});

test('at most three labels at once, the newest at the bottom', () => {
  const b = player();
  for (let i = 1; i <= 5; i++) b.socket.fire('roll', shownRoll({ id: `r${i}`, total: i }));
  dom.flush();
  assert.deepEqual(b.hud.querySelectorAll('.roll-toast').map((x) => text(x).split(' ').at(-4)), ['3', '4', '5']);
});

test('an authoritative reset snapshot removes old roll labels before any new roll', () => {
  const b = player();
  b.socket.fire('roll', shownRoll());
  assert.equal(b.hud.querySelectorAll('.roll-toast').length, 1);
  b.socket.fire('snapshot', snapshot({ chars: [sheetView()], tokens: [token('t-yuli', 'yuli')], casts: [] }));
  assert.equal(b.hud.querySelectorAll('.roll-toast').length, 0);
  b.socket.fire('roll', shownRoll({ id: 'after' }));
  assert.equal(b.hud.querySelectorAll('.roll-toast').length, 1);
});

// ── the rows of the sheet ──

function openSheet(b) {
  b.table.openSheet({ char: 'yuli', token: 't-yuli' });
  dom.flush();
  return b.hud.querySelector('.sheet [data-tab="main"]');
}
const row = (main, label) => main.querySelectorAll('.rr').find((x) => text(x).startsWith(label));

test('«Персонаж» in «Игра» shows the mockup\'s stats and skills from the server\'s numbers, with the hint of the keys', () => {
  const b = player();
  const main = openSheet(b);
  const cards = main.querySelectorAll('.g3 .card');
  assert.equal(cards.length, 6);
  // Ловкость 14: +2; the save, then the skills of that stat and the own skill under it
  assert.deepEqual(cards[1].querySelectorAll('.rr').map(text), ['ЛОВ 14 +2', 'Спасбросок +2', 'Акробатика +2', 'Ловкость рук +2', 'Скрытность +6', 'Взлом +2']);
  // Мудрость 16: proficient save and Perception carry the dot
  assert.deepEqual(cards[4].querySelectorAll('.sk.p').map(text), ['Спасбросок +5', 'Восприятие +5']);
  assert.equal(text(cards[5].querySelector('.ab')), 'ХАР 8 −1');
  assert.match(text(main.querySelector('.roll-hint')), /Shift преимущество · Ctrl помеха · Alt только ведущему · Alt \+ Shift только себе/);
  assert.deepEqual(main.querySelectorAll('.kv .card small').map(text), ['Инициатива', 'Сл техник', 'Атака ПЭ', 'Пасс. Восприятие', 'Бонус мастерства']);
});

test('a finger is told of what it has instead of the keys', () => {
  const before = globalThis.matchMedia;
  globalThis.matchMedia = (q) => ({ matches: q === '(pointer: coarse)', addEventListener() {}, removeEventListener() {} });
  try {
    const hint = text(openSheet(player()).querySelector('.roll-hint'));
    assert.match(hint, /внизу листа/);
    assert.doesNotMatch(hint, /Shift|Ctrl|Alt/);
  } finally {
    globalThis.matchMedia = before;
  }
});

test('a click on a skill rolls it for the character over the tray\'s choice; Shift, Ctrl, Alt and Alt+Shift as the spec says', async () => {
  const b = player();
  const main = openSheet(b);
  const perception = row(main, 'Восприятие');
  click(perception);
  click(perception, { shiftKey: true });
  click(perception, { ctrlKey: true });
  click(perception, { altKey: true });
  click(perception, { altKey: true, shiftKey: true });
  await settle();
  const from = { kind: 'skill', ref: 'perception' };
  assert.deepEqual(rolls(b), [
    { formula: '1d20+5', label: 'Восприятие', vis: 'all', from, char: 'yuli', token: 't-yuli' },
    { formula: '2d20kh1+5', label: 'Восприятие', vis: 'all', from, char: 'yuli', token: 't-yuli' },
    { formula: '2d20kl1+5', label: 'Восприятие', vis: 'all', from, char: 'yuli', token: 't-yuli' },
    { formula: '1d20+5', label: 'Восприятие', vis: 'gm', from, char: 'yuli', token: 't-yuli' },
    { formula: '1d20+5', label: 'Восприятие', vis: 'me', from, char: 'yuli', token: 't-yuli' },
  ]);
});

test('the stat\'s check, its save, initiative, the cursed energy attack and an own skill roll their numbers', async () => {
  const b = player();
  const main = openSheet(b);
  click(main.querySelectorAll('.g3 .card')[1].querySelector('.ab'));
  click(row(main, 'Спасбросок +5'));
  click(main.querySelectorAll('.kv .card.rr').find((x) => text(x).startsWith('Инициатива')));
  click(main.querySelectorAll('.kv .card.rr').find((x) => text(x).startsWith('Атака ПЭ')));
  click(row(main, 'Взлом'));
  await settle();
  assert.deepEqual(rolls(b).map((r) => [r.label, r.formula, r.from.kind, r.from.ref]), [
    ['Проверка Ловкости', '1d20+2', 'ability', '1'],
    ['Спасбросок Мудрости', '1d20+5', 'save', '4'],
    ['Инициатива', '1d20+2', 'init', ''],
    ['Атака ПЭ', '1d20+2', 'attack', 'ce'],
    ['Взлом', '1d20+2', 'skill', 'custom.c1'],
  ]);
});

test('an attack\'s hit and its damage are separate fields, each rolls its own; a damage without dice is no button', async () => {
  const b = player();
  const main = openSheet(b);
  const rows = main.querySelectorAll('table.attacks tr');
  // the fifth column holds «на панель»
  assert.deepEqual(rows[0].querySelectorAll('th').map(text), ['Атака', 'Попадание', 'Урон', 'Дальность', '']);
  const [hit, dmg] = rows[1].querySelectorAll('.fld');
  assert.equal(text(hit), '+3');
  assert.equal(text(dmg), '1d4+1');
  click(hit, { shiftKey: true });
  click(dmg, { shiftKey: true });
  await settle();
  assert.deepEqual(rolls(b).map((r) => [r.label, r.formula, r.from.kind]), [
    ['Удар кулаком', '2d20kh1+3', 'attack'],
    ['Удар кулаком, урон', '1d4+1', 'damage'],
  ]);
  assert.equal(rows[2].querySelectorAll('.fld').length, 1, 'only the hit of «Пустой выпад» rolls');
});

test('a row rolls from the keyboard too, with the keys held', async () => {
  const b = player();
  const perception = row(openSheet(b), 'Восприятие');
  assert.equal(perception.getAttribute('role'), 'button');
  assert.equal(perception.getAttribute('tabindex'), '0');
  press(perception, 'Enter', { altKey: true });
  press(perception, ' ');
  press(perception, 'a');
  await settle();
  assert.deepEqual(rolls(b).map((r) => r.vis), ['gm', 'all']);
});

test('a key held down on a row rolls once, not once per repeat', async () => {
  const b = player();
  const perception = row(openSheet(b), 'Восприятие');
  press(perception, 'Enter');
  press(perception, 'Enter', { repeat: true });
  press(perception, 'Enter', { repeat: true });
  await settle();
  assert.equal(rolls(b).length, 1);
});

test('with text selected in the sheet a click rolls nothing; a held key keeps the press from selecting text', async () => {
  const b = player();
  const main = openSheet(b);
  const perception = row(main, 'Восприятие');
  globalThis.getSelection = () => ({ isCollapsed: false, anchorNode: perception, toString: () => 'Восприятие' });
  click(perception);
  await settle();
  assert.equal(rolls(b).length, 0);
  let cleared = 0;
  globalThis.getSelection = () => ({ isCollapsed: true, anchorNode: null, toString: () => '', removeAllRanges: () => cleared++ });
  const down = new FakeEvent('mousedown', { bubbles: true, shiftKey: true });
  perception.dispatchEvent(down);
  assert.equal(down.defaultPrevented, true);
  const plain = new FakeEvent('mousedown', { bubbles: true });
  perception.dispatchEvent(plain);
  assert.equal(plain.defaultPrevented, false, 'a plain press may start a selection');
});

test('«Следующий d20» gives one roll advantage or disadvantage without the keys; damage does not spend it, a failure gives it back', async () => {
  const b = player();
  const main = openSheet(b);
  const pick = (word) => {
    click(byText(main.querySelector('.next-roll'), 'button', word));
    dom.flush();
  };
  const on = () => text(main.querySelector('.next-roll button[aria-pressed="true"]'));
  assert.equal(on(), 'обычно');
  pick('преимущество');
  assert.equal(on(), 'преимущество');
  click(byText(openTray(b), 'button', 'd6'));
  await settle();
  dom.flush();
  assert.equal(on(), 'преимущество', 'a die that is no d20 leaves it');
  click(row(main, 'Скрытность'));
  await settle();
  dom.flush();
  assert.equal(on(), 'обычно');
  pick('преимущество');
  click(byText(popBox(b), 'button', 'd20'));
  await settle();
  dom.flush();
  assert.equal(on(), 'обычно', 'the d20 of the tray takes it as well');
  click(row(main, 'Скрытность'));
  pick('помеха');
  b.socket.answer('roll', () => ({ ok: false, error: 'rate' }));
  click(row(main, 'Скрытность'));
  await settle();
  dom.flush();
  assert.equal(on(), 'помеха');
  assert.deepEqual(rolls(b).map((r) => r.formula), ['1d6', '2d20kh1+6', '2d20kh1', '1d20+6', '2d20kl1+6']);
});

test('on a phone the open sheet has «Закончил ход» at its foot while the turn is his; one press, and it goes everywhere', async () => {
  const b = player();
  b.socket.answer('turn:set', () => ({ ok: true }));
  const main = openSheet(b);
  const done = () => main.querySelector('.next-roll .sheet-turn-done');
  const turn = (at) => { b.socket.fire('delta', { turn: { round: 1, queue: { at, list: [{ token: 't-yuli', init: 9 }, { token: 'x', init: 3 }] } } }); dom.flush(); };
  turn('t-yuli');
  assert.equal(done(), null, 'a computer has the strip of turns beside the sheet');
  const was = globalThis.matchMedia;
  globalThis.matchMedia = (query) => ({ matches: /max-width: 760px/.test(query), media: query, addEventListener() {}, removeEventListener() {} });
  try {
    turn('x');
    assert.equal(done(), null);
    turn('t-yuli');
    const press = done();
    assert.equal(text(press), 'Закончил ход');
    click(press);
    click(press);
    await settle();
    dom.flush();
    assert.deepEqual(b.socket.requests('turn:set').map((q) => q.op), [{ kind: 'done', round: 1, at: 't-yuli' }]);
    assert.equal(done().disabled, true, 'it keeps its place, or a row of the sheet would come up under the second tap');
    turn('x');
    assert.equal(done().disabled, true);
    await new Promise((over) => setTimeout(over, AGAIN_MS + 400));
    dom.flush();
    assert.equal(done(), null);
  } finally {
    globalThis.matchMedia = was;
  }
});

test('on a phone nothing between the strip «Следующий d20» and the page of the dock scrolls, so it stays at the lower edge', () => {
  const css = readFileSync(new URL('../table.css', import.meta.url), 'utf8');
  for (const [, body] of css.matchAll(/\.sheet-inner\s*\{([^}]*)\}/g)) assert.doesNotMatch(body, /overflow[^:]*:[^;]*(hidden|auto|scroll)/);
});

test('«Правка» keeps the fields of the numbers and rolls nothing', () => {
  const b = player();
  openSheet(b);
  click(b.hud.querySelectorAll('.sheet-mode button').find((el) => text(el) === 'Правка'));
  dom.flush();
  const main = b.hud.querySelector('.sheet [data-tab="main"]');
  assert.equal(main.querySelectorAll('.rr').length, 0);
  assert.ok(main.querySelector('input[aria-label="СИЛ"]'));
});

test('the GM rolls from the sheet of any character, for that character', async () => {
  const b = tableBench({ role: 'gm', name: '' });
  const c = yuliFile();
  b.connect(snapshot({ you: { role: 'gm' }, chars: [gm('yuli', 'Юлий', { ...c, view: 'gm', rev: 1, calc: sheetCalc(c, () => true) })] }));
  b.socket.answer('roll', () => ({ ok: true, id: 'r1', t0: 1, until: 4001 }));
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  click(row(b.hud.querySelector('.sheet [data-tab="main"]'), 'Скрытность'), { altKey: true });
  await settle();
  assert.deepEqual(rolls(b), [{ formula: '1d20+6', label: 'Скрытность', vis: 'gm', from: { kind: 'skill', ref: 'stealth' }, char: 'yuli' }]);
});

test('the GM has «Урон» on his own hits alone, and it is for the figurine that struck', async () => {
  const b = tableBench({ role: 'gm', name: '' });
  const c = yuliFile();
  b.connect(snapshot({ you: { role: 'gm' }, chars: [gm('yuli', 'Юлий', { ...c, view: 'gm', rev: 1, calc: sheetCalc(c, () => true) })] }));
  b.socket.fire('roll', hit());
  assert.equal(damageOn(b).length, 0, 'the player rolls his own');
  b.socket.fire('roll', hit({ id: 'h2', by: '', role: 'gm', figure: { token: 't-2', name: 'Юлий 2' } }));
  click(damageOn(b)[0]);
  await settle();
  assert.deepEqual(rolls(b).map((r) => [r.formula, r.char, r.token]), [['1d4+1', 'yuli', 't-2']]);
});

test('of several figurines of a sheet the roll names the one the sheet is open for, chosen or not', async () => {
  const b = tableBench({ role: 'gm', name: '' });
  const c = yuliFile();
  b.connect(snapshot({
    you: { role: 'gm' }, chars: [gm('yuli', 'Юлий', { ...c, view: 'gm', rev: 1, calc: sheetCalc(c, () => true) })],
    tokens: [token('t-1', 'yuli', { label: 'Юлий 1' }), token('t-2', 'yuli', { label: 'Юлий 2' })],
  }));
  b.socket.answer('roll', () => ({ ok: true, id: 'r1', t0: 1, until: 4001 }));
  const stealth = () => row(b.hud.querySelector('.sheet [data-tab="main"]'), 'Скрытность');
  b.table.openSheet({ char: 'yuli', token: 't-2' });
  dom.flush();
  click(stealth());
  // the sheet of the character alone: the chosen one's, and nobody's without one
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  click(stealth());
  b.table.store.select('t-1');
  b.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  click(stealth());
  await settle();
  assert.deepEqual(rolls(b).map((r) => r.token), ['t-2', undefined, 't-1']);
});

test('the clean scene (H) keeps the label of a roll: the stylesheet shows the labels while the rest of the interface is hidden', () => {
  const css = readFileSync(new URL('./rolls.css', import.meta.url), 'utf8');
  assert.match(css, /\.hud\.sh-clean [^{]*\.roll-toasts[^{]*\{[^}]*visibility:\s*visible/);
  // the label box stands in the shell's region over the panel, which the clean scene hides as a whole
  const b = player();
  assert.ok(b.hud.querySelector('.sh-above .roll-toasts'));
});

// ── another's ability in the same band ──

const used = (o = {}) => ({ id: 'c1', by: 'Мио', name: 'Волна грома', committed: true, caster: { token: 'm1', p: [0, 0, 0], ry: 0, height: 1 }, ...o });
const watching = (role = 'player') => {
  const b = tableBench({ role, name: role === 'gm' ? '' : 'Аня' });
  b.connect(snapshot({ you: role === 'gm' ? { role } : { role, name: 'Аня' }, chars: role === 'gm' ? [gm('mirra', 'Мирра')] : [card('mirra', 'Мирра')],
    tokens: ['m1', 'm2', 'm3', 'm4'].map((id, i) => token(id, 'mirra', { label: `Гром ${i + 1}` })) }));
  return b;
};
const band = (b) => b.hud.querySelectorAll('.roll-toasts .roll-toast').map(text);

test('another\'s ability: who and what; one\'s own, a trial and a figurine this page does not hold: nothing', () => {
  const b = watching();
  b.socket.fire('cast', used());
  assert.deepEqual(band(b), ['Гром 1: Волна грома']);
  b.socket.fire('cast', used({ id: 'c2', name: 'Искра' }));
  assert.deepEqual(band(b), ['Гром 1: Искра'], 'the last of a figurine stands for the ones before');
  b.socket.fire('cast', used({ id: 'c3', by: 'Аня', caster: { token: 'm2' } }));
  b.socket.fire('cast', used({ id: 'c4', committed: false, caster: { token: 'm2' } }));
  b.socket.fire('cast', used({ id: 'c5', caster: { token: 'hidden' } }));
  assert.deepEqual(band(b), ['Гром 1: Искра']);
  const g = watching('gm');
  g.socket.fire('cast', used({ by: '' }));
  assert.deepEqual(band(g), []);
  g.socket.fire('cast', used());
  assert.deepEqual(band(g), ['Гром 1: Волна грома']);
});

test('on an English page the damage of another\'s ability takes the place of its line too', () => {
  starter.use({ 'Громовая волна': 'Thunderwave' });
  const b = watching();
  b.socket.fire('cast', starter.fill(used({ id: 'm3', name: 'Громовая волна', caster: { token: 'm3' } })));
  assert.deepEqual(band(b), ['Гром 3: Thunderwave']);
  b.socket.fire('roll', shownRoll({ id: 'r1', vis: 'all', char: { id: 'mirra', name: 'Мирра' }, figure: { token: 'm3', name: 'Гром 3' }, from: { kind: 'damage', ref: '' }, said: { kind: 'cast', of: 'Громовая волна', part: 'damage' } }));
  assert.equal(band(b).length, 1);
});

test('a fight full of abilities takes two lines at most and never a roll\'s; its damage takes the line\'s place', () => {
  const b = watching();
  for (const id of ['m1', 'm2', 'm3']) b.socket.fire('cast', used({ id, caster: { token: id } }));
  assert.deepEqual(band(b), ['Гром 2: Волна грома', 'Гром 3: Волна грома']);
  b.socket.fire('roll', shownRoll({ id: 'r1', vis: 'all', char: { id: 'mirra', name: 'Мирра' }, figure: { token: 'm3', name: 'Гром 3' }, from: { kind: 'damage', ref: '' }, said: { kind: 'cast', of: 'Волна грома', part: 'damage' } }));
  assert.equal(band(b).length, 2);
  assert.equal(band(b)[0], 'Гром 2: Волна грома');
  b.socket.fire('roll', shownRoll({ id: 'r2' }));
  b.socket.fire('roll', shownRoll({ id: 'r3' }));
  assert.ok(band(b).every((x) => !x.startsWith('Гром 2')), 'an ability leaves before a roll');
  b.socket.fire('cast', used({ id: 'c9', caster: { token: 'm4' } }));
  assert.equal(band(b).length, 3);
  assert.ok(band(b).every((x) => !x.startsWith('Гром 4')));
});
