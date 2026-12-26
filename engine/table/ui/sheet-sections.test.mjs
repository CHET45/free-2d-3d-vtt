// A10: every section of the approved mockup's #p-sheet on the character file v2 — the numbers of
// B2 with their mark when set by hand, «Игра» without fields, «Правка» with fields that commit through the sheet's ops,
// «только мои», ⊕ and «на панель» through F1's slot, «На панели», «Особенности», «Достаток», the sections of one's own,
// «Экспорт», folding, «О себе» with the visibility of each block, and the dice of «Вид».

import { dom, byText, click, press, text, type, FakeEvent } from './fake-html.mjs';
import { gm, LOOK, settle, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { defaultCharacter } from '../../../shared/model.ts';
import { sheetCalc } from '../../../shared/sheet-calc.ts';
import { nameKey } from '../../../shared/ids.ts';
import { EN } from '../../../shared/lang/en.ts';

const { bonusText, exportFile } = await import('./sheet-sections.ts');
const { ENERGY_WORDS } = await import('../state/magic.ts');
const { limitsLine } = await import('./sheet.ts');

beforeEach(() => dom.reset());
afterEach(() => {
  delete globalThis.getSelection;
});

const drawer = (b) => b.hud.querySelector('.sheet');
const section = (b, id) => drawer(b).querySelector(`.sheet-body [data-tab="${id}"]`);
const fieldOf = (root, label) => root.querySelector(`[aria-label="${label}"]`);
const popBox = (b) => {
  const box = b.hud.querySelector('.sh-pop');
  return box && !box.hidden ? box : null;
};
const heading = (root, title) => root.querySelectorAll('h4').find((h) => text(h).startsWith(title));
/** The texts of an element's children, one by one, as a person reads them apart. */
const words = (el) => el.childNodes.filter((n) => n.nodeType === 1 || n.nodeType === 3).map(text).filter(Boolean).join(' ');
const tab = (b, label) => drawer(b).querySelectorAll('.sheet-tabs button').find((el) => text(el) === label);

function edit(b) {
  click(drawer(b).querySelectorAll('.sheet-mode button').find((el) => text(el) === 'Правка'));
  dom.flush();
}

/** Юлий's file v2 with every section filled. */
function yuliFile(owner = 'Аня') {
  const c = defaultCharacter('yuli', 'pc', 'Юлий', owner, LOOK);
  c.stats = [12, 14, 12, 10, 16, 8];
  c.level = 2;
  c.class = 'Стратег';
  c.saves = [0, 0, 0, 0, 1, 0];
  c.skills = { perception: 1, stealth: 2 };
  c.customSkills = [{ id: 'c1', name: 'Взлом', stat: 1, prof: 0 }];
  c.overrides = { initiative: 5 };
  c.attacks = [{ id: 'a1', name: 'Удар кулаком', stat: 0, prof: true, hit: 0, damage: '1d4+1 дроб.', range: '5 фт', note: '', bonuses: [] }];
  c.vitals = {
    hp: 7, hpMax: 7, hpTemp: 0,
    counters: [
      { id: 'ce', name: 'Проклятая энергия', cur: 3, max: 5, reset: 'long', pinned: true },
      { id: 'lim', name: 'Лимит Созидания', cur: 1, max: 5, reset: 'short', pinned: false },
    ],
  };
  c.features = [
    { id: 'f1', name: 'Созидание', source: 'class', when: 'action', text: 'Создаёт простой предмет.', counter: 'lim', bonuses: [] },
    { id: 'f2', name: 'Острый глаз', source: 'origin', when: 'passive', text: '', counter: null, bonuses: [{ to: 'skill', ref: 'perception', n: 1, stat: null }] },
  ];
  c.wealth = 2;
  c.sections = [{
    id: 's1', title: 'Записная книжка', rows: [
      { id: 'r1', kind: 'text', label: 'Девиз', text: 'Вперёд' },
      { id: 'r2', kind: 'number', label: 'Монеты', n: 12 },
      { id: 'r3', kind: 'counter', label: 'Лимит', counter: 'lim' },
      { id: 'r4', kind: 'roll', label: 'Удача', formula: '1d6+1' },
      { id: 'r5', kind: 'list', label: 'Языки', items: ['японский', 'английский'] },
    ],
  }];
  return c;
}

const view = (c, level = 'sheet') => {
  const calc = sheetCalc(c, () => true);
  if (level === 'gm') return gm(c.id, c.name, { ...c, view: 'gm', rev: 1, calc });
  const { gmNotes: _g, ...rest } = c;
  return sheet(c.id, c.name, { ...rest, view: 'sheet', rev: 1, calc });
};

function player(c = yuliFile(), o = {}) {
  localStorage.setItem('dnd3d-char:аня', c.id);
  const b = tableBench();
  b.connect(snapshot({ chars: [view(c)], tokens: [token('t-yuli', c.id)], settings: o.settings }));
  b.socket.answer('roll', () => ({ ok: true, id: 'r1', t0: 1, until: 4001 }));
  b.socket.answer('char:patch', () => ({ ok: true, rev: 2 }));
  b.table.openSheet({ char: c.id, token: null });
  dom.flush();
  return b;
}

async function sent(b, t) {
  t.mock.timers.tick(700);
  await settle();
  return b.socket.requests('char:patch').flatMap((r) => r.set.ops ?? []);
}

// ── numbers ──

test('the tiles of «Бой» are the server\'s numbers; a number set by hand carries ✎, and its title tells the calculation', () => {
  const b = player();
  const main = section(b, 'main');
  const tiles = main.querySelectorAll('.kv .card');
  assert.deepEqual(tiles.map((x) => text(x.querySelector('small'))), ['Инициатива', 'Сл техник', 'Атака ПЭ', 'Пасс. Восприятие', 'Бонус мастерства']);
  const init = tiles[0];
  assert.equal(text(init.querySelector('b')), '+5✎');
  assert.ok(init.querySelector('.sheet-pin'));
  assert.equal(init.getAttribute('title'), 'Инициатива 5: задано вручную; по расчёту 2 = Ловкость 2');
  // passive Perception: 10 + the skill (Мудрость 3 + мастерство 2 + «Острый глаз» 1)
  assert.equal(text(tiles[3].querySelector('b')), '16');
  assert.equal(tiles[3].querySelector('.sheet-pin'), null);
  // a tile that does not roll shows what it is made of
  click(tiles[3]);
  dom.flush();
  assert.match(text(popBox(b)), /Пасс\. Восприятие 16/);
  // the skill row carries the feature's bonus, as the mockup says («Бонус уже учтён в числе навыка»)
  const perception = main.querySelectorAll('.sk').find((x) => text(x).startsWith('Восприятие'));
  assert.equal(text(perception), 'Восприятие +6');
  assert.match(perception.getAttribute('title'), /Острый глаз \+1/);
});

test('«Игра» renders no field in any tab while every section is filled; «Правка» renders them', () => {
  const b = player();
  for (const id of ['main']) assert.equal(section(b, id).querySelectorAll('input, select').length, 0, id);
  // «О себе»: the texts change in «Игра» (spec), in text areas; no input
  assert.equal(section(b, 'bio').querySelectorAll('input, select').length, 0);
  assert.equal(section(b, 'bio').querySelectorAll('textarea').length, 8);
  edit(b);
  const main = section(b, 'main');
  for (const label of ['Уровень', 'Класс', 'Происхождение', 'Профессия', 'Характеристика ПЭ', 'СИЛ', 'Инициатива', 'Защита', 'Атака: Удар кулаком',
    'Название: Проклятая энергия', 'Сброс: Проклятая энергия', 'Уровень достатка', 'Заголовок раздела']) assert.ok(fieldOf(main, label), label);
  assert.ok(section(b, 'bio').querySelectorAll('input').length >= 8, 'the blocks are renamed in «Правка»');
});

test('«Правка» commits every field through the sheet\'s ops: stats, proficiency, own skills, numbers set by hand, head line', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = player();
  edit(b);
  const main = section(b, 'main');
  type(fieldOf(main, 'Класс'), 'Воин');
  press(fieldOf(main, 'Класс'), 'Enter');
  const ce = fieldOf(main, 'Характеристика ПЭ');
  ce.value = '4';
  ce.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  click(fieldOf(main, 'Владение: Атлетика'));
  click(fieldOf(main, 'Владение: Спасбросок СИЛ'));
  click(byText(main.querySelectorAll('.g3 .card')[3], 'button', '+ навык'));
  dom.flush();
  type(fieldOf(main, 'Инициатива'), '');
  press(fieldOf(main, 'Инициатива'), 'Enter');
  type(fieldOf(main, 'Защита'), '14');
  press(fieldOf(main, 'Защита'), 'Enter');
  // the head line follows at once (an optimistic edit)
  assert.match(text(drawer(b).querySelector('.sheet-line1')), /Воин/);
  const ops = await sent(b, t);
  const added = ops.find((o) => o.op === 'add');
  assert.deepEqual(ops.filter((o) => o.op !== 'add'), [
    { op: 'set', set: { class: 'Воин' } },
    { op: 'set', set: { ceAbility: 4 } },
    { op: 'skill', id: 'athletics', prof: 1 },
    { op: 'set', set: { saves: [1, 0, 0, 0, 1, 0] } },
    { op: 'override', key: 'initiative', value: null },
    { op: 'override', key: 'defense', value: 14 },
  ]);
  assert.equal(added.list, 'customSkills');
  assert.deepEqual({ ...added.item, id: undefined }, { id: undefined, name: 'Свой навык', stat: 3, prof: 0 });
});

test('the proficiency mark of a skill goes none → владение → компетентность → none; a save only none ↔ владение', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = player();
  edit(b);
  const dot = () => fieldOf(section(b, 'main'), 'Владение: Скрытность');
  assert.match(dot().getAttribute('title'), /^компетентность; клик: нет владения/);
  click(dot());
  dom.flush();
  click(dot());
  dom.flush();
  click(fieldOf(section(b, 'main'), 'Владение: Спасбросок МДР'));
  const ops = await sent(b, t);
  assert.deepEqual(ops, [{ op: 'skill', id: 'stealth', prof: 0 }, { op: 'skill', id: 'stealth', prof: 1 }, { op: 'set', set: { saves: [0, 0, 0, 0, 0, 0] } }]);
});

test('a computed number in «Правка» opens its popover: the addends, a number set by hand, «По расчёту» clears it; nothing rolls', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = player();
  edit(b);
  const main = section(b, 'main');
  assert.equal(main.querySelectorAll('.rr').length, 0, 'no row rolls in «Правка»');
  click(fieldOf(main, 'Восприятие: +6'));
  dom.flush();
  assert.match(text(popBox(b)), /Восприятие 6.*Мудрость.*Бонус мастерства.*Острый глаз/);
  type(fieldOf(popBox(b), 'Восприятие: вручную'), '9');
  click(byText(popBox(b), 'button', 'Задать'));
  dom.flush();
  click(fieldOf(main, 'Удар кулаком: попадание: +3'));
  dom.flush();
  assert.ok(fieldOf(popBox(b), 'Характеристика атаки'), 'the attack\'s own parts are edited there');
  click(byText(popBox(b), 'button', 'По расчёту'));
  const ops = await sent(b, t);
  assert.deepEqual(ops, [{ op: 'override', key: 'skill.perception', value: 9 }]);
  assert.equal(b.socket.requests('roll').length, 0);
});

// ── «только мои», ⊕ ──

test('«только мои» hides the skills without proficiency, keeps the saves, and is kept by the page', () => {
  const b = player();
  const main = () => section(b, 'main');
  const only = byText(main(), 'button', 'только мои');
  assert.equal(only.getAttribute('aria-pressed'), 'false');
  assert.equal(main().querySelectorAll('.g3 .sk').length, 6 + 18 + 1);
  click(only);
  dom.flush();
  assert.deepEqual(main().querySelectorAll('.g3 .sk').filter((x) => !x.classList.contains('sv')).map((x) => text(x).replace(/ [+−]\d+$/, '')), ['Скрытность', 'Восприятие']);
  assert.equal(main().querySelectorAll('.g3 .sk.sv').length, 6);
  assert.equal(localStorage.getItem('dnd3d-sheet-only'), '1');
  dom.reset();
  localStorage.setItem('dnd3d-sheet-only', '1');
  const c = player();
  assert.equal(byText(section(c, 'main'), 'button', 'только мои').getAttribute('aria-pressed'), 'true');
});

test('⊕ of a row and «на панель» of an attack put the cell on the panel through F1 table.bar and roll nothing; one ⊕ per row, none in «Правка» or without the right', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = player();
  const main = () => section(b, 'main');
  const perception = main().querySelectorAll('.g3 .sk').find((x) => text(x).startsWith('Восприятие'));
  // the sign is the style's (rolls.css ::before): the button has no text, so the row is not drawn with two ⊕
  assert.deepEqual(perception.querySelectorAll('.qp').map((q) => [q.getAttribute('aria-label'), text(q)]), [['На панель: Восприятие', '']]);
  click(fieldOf(main(), 'На панель: Восприятие'));
  click(fieldOf(main(), 'На панель: Спасбросок МДР'));
  click(byText(main().querySelector('table.attacks'), 'button', 'на панель'));
  await settle();
  const cells = (await sent(b, t)).filter((o) => o.op === 'cell').map((o) => o.cell);
  assert.deepEqual(cells, [{ kind: 'roll', roll: 'skill.perception' }, { kind: 'roll', roll: 'save.4' }, { kind: 'attack', id: 'a1' }]);
  assert.equal(b.socket.requests('roll').length, 0);
  edit(b);
  assert.equal(main().querySelectorAll('.qp').length, 0, 'no ⊕ in «Правка»');
  click(drawer(b).querySelectorAll('.sheet-mode button').find((el) => text(el) === 'Игра'));
  dom.flush();
  b.table.bar.canEdit = () => false;
  b.table.refresh();
  dom.flush();
  assert.equal(main().querySelectorAll('.qp').length, 0);
  assert.equal(byText(main(), 'button', 'на панель'), null);
});

// ── «Ресурсы» ──

test('«Ресурсы»: the mockup\'s table; «На панели» toggles `pinned` in «Игра»; «Правка» sets the reset; a template\'s figurine shows it read only', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = player();
  const res = () => section(b, 'main').querySelector('table.sheet-res');
  assert.deepEqual(res().querySelectorAll('th').map(text), ['Счётчик', 'Сейчас', 'Сброс', 'На панели']);
  assert.deepEqual(res().querySelectorAll('tr.counter-play').map((r) => r.querySelectorAll('td').map(text)), [
    ['Проклятая энергия', '− 3 / 5 +', 'длинный', 'да'],
    ['Лимит Созидания', '− 1 / 5 +', 'короткий', 'нет'],
  ]);
  click(byText(res().querySelectorAll('tr.counter-play')[1], 'button', 'нет'));
  dom.flush();
  assert.equal(text(res().querySelectorAll('tr.counter-play')[1].querySelectorAll('td')[3]), 'да');
  // the head shows it at once among the counters on the panel
  assert.equal(drawer(b).querySelectorAll('.sheet-ces .sheet-ce').length, 2);
  edit(b);
  const reset = fieldOf(res(), 'Сброс: Лимит Созидания');
  reset.value = 'long';
  reset.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  assert.match(text(res()), /\+ счётчик/);
  assert.match(text(res()), /2 из 24/);
  const ops = await sent(b, t);
  assert.deepEqual(ops, [{ op: 'counter', id: 'lim', pinned: true }, { op: 'counter', id: 'lim', reset: 'long' }]);

  dom.reset();
  const g = tableBench({ role: 'gm', name: '' });
  const goblin = defaultCharacter('goblin', 'npc', 'Гоблин', null, LOOK);
  goblin.unique = false;
  goblin.vitals = { hp: 5, hpMax: 5, hpTemp: 0, counters: [{ id: 'x', name: 'Ярость', cur: 1, max: 2, reset: 'long', pinned: true }] };
  g.connect(snapshot({ you: { role: 'gm' }, chars: [view(goblin, 'gm')], tokens: [token('g1', 'goblin', { vitals: { ...goblin.vitals } })] }));
  g.table.openSheet({ char: 'goblin', token: 'g1' });
  dom.flush();
  const row = section(g, 'main').querySelector('tr.counter-play');
  assert.equal(row.querySelectorAll('td')[3].querySelector('button'), null);
  assert.equal(text(row.querySelectorAll('td')[3]), 'да');
});

// ── «Особенности» ──

test('features: a click opens the text, the linked counter and the bonus chips; «Правка» edits the name, the source and the bonuses', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = player();
  const feats = () => {
    const h = heading(section(b, 'main'), 'Особенности');
    const out = [];
    for (let n = h.nextSibling; n && !(n.tagName === 'H4'); n = n.nextSibling) if (n.nodeType === 1 && n.classList.contains('item')) out.push(n);
    return out;
  };
  assert.deepEqual(feats().map((f) => words(f.querySelector('.t'))), ['Созидание класс действие', 'Острый глаз происхождение пассив']);
  click(feats()[0].querySelector('.t'));
  click(feats()[1].querySelector('.t'));
  dom.flush();
  assert.match(text(feats()[0].querySelector('.more')), /Создаёт простой предмет\..*связан со счётчиком: Лимит Созидания/);
  assert.match(text(feats()[1].querySelector('.more')), /Даёт бонус: Восприятие \+1/);
  edit(b);
  const ed = feats()[1].querySelector('.more');
  type(fieldOf(ed, 'Название особенности: Острый глаз'), 'Зоркость');
  press(fieldOf(ed, 'Название особенности: Острый глаз'), 'Enter');
  const src = fieldOf(ed, 'Источник');
  src.value = 'feat';
  src.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  dom.flush();
  click(byText(feats()[1].querySelector('.more'), 'button', '+ бонус'));
  dom.flush();
  const second = feats()[1].querySelectorAll('.sheet-bonus')[1];
  const stat = fieldOf(second, 'Модификатор');
  stat.value = '1';
  stat.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  dom.flush();
  click(byText(section(b, 'main'), 'button', '+ особенность'));
  const ops = await sent(b, t);
  assert.deepEqual(ops.slice(0, 4), [
    { op: 'patch', list: 'features', id: 'f2', set: { name: 'Зоркость' } },
    { op: 'patch', list: 'features', id: 'f2', set: { source: 'feat' } },
    { op: 'patch', list: 'features', id: 'f2', set: { bonuses: [{ to: 'skill', ref: 'perception', n: 1, stat: null }, { to: 'defense', ref: null, n: 1, stat: null }] } },
    { op: 'patch', list: 'features', id: 'f2', set: { bonuses: [{ to: 'skill', ref: 'perception', n: 1, stat: null }, { to: 'defense', ref: null, n: 1, stat: 1 }] } },
  ]);
  assert.equal(ops[4].op, 'add');
  assert.equal(ops[4].list, 'features');
  assert.equal(ops[4].item.name, 'Новая особенность');
  assert.equal(bonusText({ to: 'defense', ref: null, n: 1, stat: 1 }, { customSkills: [], attacks: [] }, ENERGY_WORDS), 'Защита +1 + мод. Ловкости');
  assert.equal(bonusText({ to: 'save', ref: '2', n: 0, stat: 4 }, { customSkills: [], attacks: [] }, ENERGY_WORDS), 'Спасбросок Телосложения + мод. Мудрости');
});

test('the features stop at their limit with «40 из 40»', () => {
  const c = yuliFile();
  c.features = Array.from({ length: 40 }, (_, i) => ({ id: `f${i}`, name: `О${i}`, source: 'other', when: 'passive', text: '', counter: null, bonuses: [] }));
  const b = player(c);
  edit(b);
  assert.equal(byText(section(b, 'main'), 'button', '+ особенность').disabled, true);
  assert.match(text(section(b, 'main')), /40 из 40/);
});

// ── «Достаток», own sections, «Экспорт», folding ──

test('the sheet of an opponent tells no wealth that nobody set, and no source of a feature that says nothing', () => {
  const c = yuliFile();
  Object.assign(c, { wealth: null, kind: 'npc', owner: null });
  c.features[0].source = 'other';
  const b = tableBench({ role: 'gm' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [view(c, 'gm')], tokens: [token('t-yuli', c.id)] }));
  b.table.openSheet({ char: c.id, token: null });
  dom.flush();
  const main = () => section(b, 'main');
  assert.equal(heading(main(), 'Достаток'), undefined);
  assert.doesNotMatch(text(main()), /прочее/);
  assert.match(text(main()), /происхождение/, 'one that says something stays');
  edit(b);
  assert.ok(fieldOf(main(), 'Уровень достатка'), '«Правка» can still set it');
  assert.match(text(main()), /прочее/);
});

test('«Достаток»: «что это значит?» opens the level\'s description and the buying rule, without sums; «Правка» sets the level', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = player();
  const w = () => section(b, 'main').querySelector('.sheet-wealth');
  assert.equal(text(w().querySelector('.t b')), 'Уровень достатка 2 из 6');
  click(byText(w(), 'button', 'что это значит?'));
  dom.flush();
  const rule = 'Предмет с уровнем цены 2 и ниже считается купленным, дороже — решает ведущий.';
  assert.equal(text(w().querySelector('.more')), rule);
  // what a level means is the GM's to say, for the whole campaign
  b.delta({ campaign: { ...b.store.campaign(), wealth: ['', '', 'снимает комнату.'] } });
  dom.flush();
  assert.equal(text(w().querySelector('.more')), `снимает комнату.${rule}`);
  assert.doesNotMatch(text(w()), /€|евро|\$/);
  edit(b);
  const pick = fieldOf(w(), 'Уровень достатка');
  pick.value = '4';
  pick.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  assert.deepEqual(await sent(b, t), [{ op: 'set', set: { wealth: 4 } }]);
});

test('a section of one\'s own shows its rows of every kind, a roll row rolls its formula; «Правка» adds sections and rows', async (t) => {
  const b = player();
  const main = section(b, 'main');
  const lines = heading(main, 'Записная книжка').nextSibling;
  const shown = (lines.nodeType === 1 ? lines : lines.nextSibling).querySelectorAll('.ln').map(words);
  assert.deepEqual(shown, ['Девиз Вперёд', 'Монеты 12', 'Лимит − 1 / 5 +', 'Удача 1d6+1', 'Языки японский английский']);
  click(byText(main, '.fld', '1d6+1'), { shiftKey: true });
  await settle();
  assert.deepEqual(b.socket.requests('roll'), [{ formula: '1d6+1', label: 'Удача', vis: 'all', from: { kind: 'free', ref: '' }, char: 'yuli', token: 't-yuli' }]);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  edit(b);
  const kind = section(b, 'main').querySelector('select.sheet-row-kind');
  kind.value = 'list';
  click(byText(section(b, 'main'), 'button', '+ строка'));
  click(byText(section(b, 'main'), 'button', '+ раздел'));
  assert.match(text(section(b, 'main')), /1 из 16/);
  const ops = await sent(b, t);
  assert.equal(ops[0].op, 'patch');
  assert.equal(ops[0].set.rows.length, 6);
  assert.equal(ops[0].set.rows[5].kind, 'list');
  assert.equal(ops[1].op, 'add');
  assert.equal(ops[1].list, 'sections');
});

test('«Экспорт» downloads the character file v2: the version first, without the view\'s own members', (t) => {
  const c = yuliFile();
  const file = exportFile(view(c));
  assert.equal(file.name, 'yuli.json');
  const data = JSON.parse(file.text);
  assert.equal(Object.keys(data)[0], 'v');
  assert.equal(data.v, 2);
  for (const k of ['view', 'rev', 'calc']) assert.equal(k in data, false, k);
  assert.deepEqual(data.features, c.features);
  const b = player();
  let blob = null;
  t.mock.method(URL, 'createObjectURL', (x) => {
    blob = x;
    return 'blob:x';
  });
  t.mock.method(URL, 'revokeObjectURL', () => {});
  click(byText(section(b, 'main'), 'button', 'Экспорт'));
  assert.ok(blob);
  assert.ok(b.toasts.includes('Файл персонажа сохранён: yuli.json'));
});

test('a section folds by its heading, «▸» shows it folded, and the page keeps the fold', () => {
  const b = player();
  const head = () => section(b, 'main').querySelector('h4[data-fold="combat"]');
  assert.equal(head().querySelector('button').getAttribute('aria-expanded'), 'true');
  click(head().querySelector('button'));
  dom.flush();
  assert.equal(head().querySelector('button').getAttribute('aria-expanded'), 'false');
  assert.equal(text(head()), '▸Бой');
  assert.equal(section(b, 'main').querySelector('.kv'), null);
  assert.deepEqual(JSON.parse(localStorage.getItem('dnd3d-sheet-folds')), ['combat']);
  click(head().querySelector('button'));
  dom.flush();
  assert.ok(section(b, 'main').querySelector('.kv'));
});

// ── «О себе» ──

test('«О себе»: the eight blocks with their visibility; a text commits in «Игра»; the chip sets who sees it; «Правка» renames, adds, removes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const c = yuliFile();
  c.bio[0].vis = 'party';
  delete c.bio[0].by;
  c.bio[0].text = 'Вырос в Киото.';
  const b = player(c);
  click(tab(b, 'О себе'));
  dom.flush();
  const bio = () => section(b, 'bio');
  assert.deepEqual(bio().querySelectorAll('.sheet-bio-block h4').map(words).slice(0, 3), ['Предыстория партии', 'Характер только мне', 'Ценности и идеалы только мне']);
  assert.equal(fieldOf(bio(), 'Предыстория').value, 'Вырос в Киото.');
  type(fieldOf(bio(), 'Характер'), 'Спокойный.');
  t.mock.timers.tick(700);
  click(bio().querySelectorAll('.sheet-vis')[1]);
  dom.flush();
  assert.match(text(popBox(b)), /Файл персонажа лежит на компьютере ведущего/);
  click(byText(popBox(b), 'button', 'ведущему'));
  dom.flush();
  assert.equal(popBox(b), null);
  assert.equal(text(bio().querySelectorAll('.sheet-vis')[1]), 'ведущему');
  edit(b);
  type(fieldOf(bio(), 'Название блока: Цели'), 'Мечты');
  press(fieldOf(bio(), 'Название блока: Цели'), 'Enter');
  click(byText(bio(), 'button', '+ блок'));
  const remove = bio().querySelectorAll('.sheet-bio-block')[7].querySelector('button[title="Убрать блок"]');
  click(remove);
  click(remove);
  const ops = await sent(b, t);
  assert.deepEqual(ops.slice(0, 3), [
    { op: 'patch', list: 'bio', id: 'character', set: { text: 'Спокойный.' } },
    { op: 'patch', list: 'bio', id: 'character', set: { vis: 'gm' } },
    { op: 'patch', list: 'bio', id: 'goals', set: { title: 'Мечты' } },
  ]);
  assert.equal(ops[3].op, 'add');
  assert.deepEqual({ ...ops[3].item, id: undefined }, { id: undefined, title: 'Новый блок', text: '', vis: 'me' });
  assert.deepEqual(ops[4], { op: 'remove', list: 'bio', id: 'undisclosed' });
});

test('on an English page the title of a block every sheet has is shown in English and kept as it was', async () => {
  const { blockTitle, titleKept } = await import('./sheet-bio.ts');
  const word = (s) => EN[s] ?? s;
  assert.equal(blockTitle({ title: 'Предыстория' }, word), 'Backstory');
  assert.equal(titleKept('Backstory', word), 'Предыстория', 'a press on Enter over an unchanged title renames nothing');
  assert.equal(titleKept('Dreams', word), 'Dreams');
  // a word of the dictionary that a person has typed for a block of their own is not the table's to translate
  assert.equal(blockTitle({ title: 'Хиты' }, word), 'Хиты');
  for (const b of defaultCharacter('x', 'X').bio) assert.notEqual(blockTitle(b, word), b.title, b.title);
});

test('«Правка» of «О себе»: a block\'s title field takes its line, the visibility switch and «Убрать» go together after it, right-aligned (acc2)', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../table.css', import.meta.url), 'utf8');
  const b = player(yuliFile());
  click(tab(b, 'О себе'));
  edit(b);
  dom.flush();
  const h4 = section(b, 'bio').querySelector('.sheet-bio-block h4');
  // the handle, the title field and one group of controls: no spacer that would share the free room with the field
  assert.deepEqual(h4.children.map((e) => e.getAttribute('class')), ['sheet-drag', 'inp sheet-bio-title', 'sheet-bio-edit']);
  const group = h4.querySelector('.sheet-bio-edit');
  assert.ok(group.querySelector('.sheet-bio-vis'));
  assert.ok(group.querySelector('button[title="Убрать блок"]'));
  // the field asks for a readable width (the mockup's heading: the whole title, Georgia 15px), so in the 404 px of the
  // dock the controls (233 + 103) wrap under it and the field fills the line; the group keeps to the right
  assert.match(css, /(^|\n)\.sheet-bio-title \{[^}]*flex: 1 1 12em;/);
  assert.match(css, /(^|\n)\.sheet-bio-edit \{[^}]*margin-inline-start: auto;/);
  assert.doesNotMatch(css, /(^|\n)\.sheet-bio-title \{[^}]*flex: 1;/);
});

test('the GM\'s page gets no block «только мне» of a player (the server\'s view) and may only narrow «партии» to «ведущему»', async () => {
  const { memoryWorld } = await import('../../../server/world.ts');
  const { viewOf } = await import('../../../shared/view.ts');
  const { DEFAULT_SWITCHES, defaultSettings } = await import('../../../shared/model.ts');
  const c = yuliFile('Аня');
  c.bio[0] = { ...c.bio[0], vis: 'party', text: 'для всех' };
  delete c.bio[0].by;
  c.bio[1] = { ...c.bio[1], vis: 'gm', text: 'ведущему' };
  delete c.bio[1].by;
  c.bio[2] = { ...c.bio[2], vis: 'me', by: nameKey('Аня'), text: 'МЕТКА-ЛИЧНОЕ' };
  const w = memoryWorld({ chars: [c], tokens: [], settings: { ...DEFAULT_SWITCHES }, campaign: defaultSettings() });
  const gmView = viewOf(w, { role: 'gm' }).chars.find((x) => x.id === 'yuli');
  assert.doesNotMatch(JSON.stringify(gmView), /МЕТКА-ЛИЧНОЕ/);
  const g = tableBench({ role: 'gm', name: '' });
  g.connect(snapshot({ you: { role: 'gm' }, chars: [gmView] }));
  g.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  click(tab(g, 'О себе'));
  dom.flush();
  const bio = section(g, 'bio');
  assert.doesNotMatch(text(bio), /МЕТКА-ЛИЧНОЕ|Ценности и идеалы/);
  edit(g);
  const segOf = (title) => fieldOf(section(g, 'bio'), `Кто видит: ${title}`);
  const state = (title) => segOf(title).querySelectorAll('button').map((x) => `${text(x)}${x.disabled ? '×' : ''}`);
  assert.deepEqual(state('Предыстория'), ['только мне×', 'ведущему', 'партии']);
  assert.deepEqual(state('Характер'), ['только мне×', 'ведущему', 'партии×']);
});

// ── «Вид» ──

test('the removed appearance tab keeps the saved dice look without an editor or incidental edits', () => {
  const b = player();
  const dice = structuredClone(b.store.char('yuli').dice);
  b.table.openSheet({ char: 'yuli', token: null }, { tab: 'look' });
  dom.flush();
  edit(b);
  assert.equal(tab(b, 'Вид'), undefined);
  assert.equal(section(b, 'look'), null);
  assert.deepEqual(b.store.char('yuli').dice, dice);
  assert.deepEqual(b.socket.requests('char:patch'), []);
});


test('the skills under each stat stand in the mockup\'s order (#abil)', () => {
  const b = player();
  const cards = section(b, 'main').querySelectorAll('.g3 .card');
  const names = (i) => cards[i].querySelectorAll('.sk').filter((x) => !x.classList.contains('sv')).map((x) => text(x).replace(/ [+−]\d+$/, ''));
  assert.deepEqual(names(4), ['Восприятие', 'Проницательность', 'Медицина', 'Выживание', 'Уход за животными']);
  assert.deepEqual(names(5), ['Убеждение', 'Обман', 'Запугивание', 'Выступление']);
  assert.deepEqual(names(3), ['Анализ', 'История', 'Магия', 'Природа', 'Религия']);
});

test('a player\'s private item that gives Защита +1 reaches the GM\'s sheet as «скрытый предмет +1» only: its name is in no text, title, «Ресурсы» row or «Экспорт»', async () => {
  const { memoryWorld } = await import('../../../server/world.ts');
  const { viewOf } = await import('../../../shared/view.ts');
  const { DEFAULT_SWITCHES, defaultSettings } = await import('../../../shared/model.ts');
  const c = yuliFile('Аня');
  c.vitals = { ...c.vitals, counters: [...c.vitals.counters, { id: 'charge', name: 'Заряды', cur: 2, max: 3, reset: 'none', pinned: false }] };
  c.records = {
    ...c.records,
    inventory: {
      vis: { [nameKey('Аня')]: 'me' },
      items: [{ id: 'amulet', name: 'МЕТКА-АМУЛЕТ', qty: 1, where: 'body', worn: true, note: 'МЕТКА-ЗАМЕТКА', bonuses: [{ to: 'defense', ref: null, n: 1, stat: null }], attack: null, ability: null, counter: 'charge', by: nameKey('Аня') }],
    },
  };
  const w = memoryWorld({ chars: [c], tokens: [], settings: { ...DEFAULT_SWITCHES }, campaign: defaultSettings() });
  const gmView = viewOf(w, { role: 'gm' }).chars.find((x) => x.id === 'yuli');
  assert.doesNotMatch(JSON.stringify(gmView), /МЕТКА/);
  const g = tableBench({ role: 'gm', name: '' });
  g.connect(snapshot({ you: { role: 'gm' }, chars: [gmView] }));
  g.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  const d = drawer(g);
  // Защита 12 + 1 from the hidden item
  assert.equal(text(d.querySelector('.sheet-def')), 'Защита 13');
  click(d.querySelector('.sheet-def'));
  dom.flush();
  assert.match(text(popBox(g)), /скрытый предмет\s*\+1/);
  // the counter's row has no chip naming the item it belongs to
  const row = section(g, 'main').querySelectorAll('tr.counter-play').find((r) => text(r).startsWith('Заряды'));
  assert.equal(text(row.querySelector('td')), 'Заряды');
  // nothing on the page — texts, titles, labels — and nothing in «Экспорт» names it
  for (const tabId of ['main', 'bio']) {
    click(tab(g, { main: 'Персонаж', bio: 'О себе', look: 'Вид' }[tabId]));
    dom.flush();
    const all = [g.hud, ...g.hud.querySelectorAll('*')];
    const said = all.flatMap((el) => [el.nodeType === 1 ? text(el) : '', ...(el.getAttributeNames?.() ?? []).map((n) => el.getAttribute(n))]).join('\n');
    assert.doesNotMatch(said, /МЕТКА/, tabId);
  }
  edit(g);
  for (const label of ['Персонаж', 'О себе']) {
    click(tab(g, label));
    dom.flush();
    const all = [g.hud, ...g.hud.querySelectorAll('*')];
    const said = all.flatMap((el) => [text(el), ...(el.getAttributeNames?.() ?? []).map((n) => el.getAttribute(n)), el.value ?? '']).join(' | ');
    assert.doesNotMatch(said, /МЕТКА/, `«Правка», ${label}`);
  }
  assert.doesNotMatch(exportFile(gmView).text, /МЕТКА/);
  // the owner reads it: her own page names the item and the counter's chip
  const ownView = viewOf(w, { role: 'player', name: 'Аня', key: nameKey('Аня') }).chars.find((x) => x.id === 'yuli');
  assert.match(exportFile(ownView).text, /МЕТКА-АМУЛЕТ/);
});

// ── reordering in «Правка» (A10 I3; «перетаскивай») ──

const pointer = (el, type, x, y) => el.dispatchEvent(new FakeEvent(type, { bubbles: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, pointerId: 1, pointerType: 'touch' }));

test('«Правка»: a feature, an attack, a section and a block of «О себе» move by ↑/↓ on their handle through the `order` op; «Игра» has no handles', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const c = yuliFile();
  c.attacks.push({ id: 'a2', name: 'Пинок', stat: 0, prof: false, hit: 0, damage: '1d4', range: '5 фт', note: '', bonuses: [] });
  c.sections.push({ id: 's2', title: 'Второй', rows: [] });
  const b = player(c);
  assert.equal(drawer(b).querySelectorAll('.sheet-drag').length, 0, 'nothing to drag in «Игра»');
  edit(b);
  const main = () => section(b, 'main');
  press(fieldOf(main(), 'Переставить: Острый глаз'), 'ArrowUp');
  press(fieldOf(main(), 'Переставить: Удар кулаком'), 'ArrowDown');
  press(fieldOf(main(), 'Переставить: Второй'), 'ArrowUp');
  // the order shows at once; the last one stays last: nothing is sent
  dom.flush();
  assert.deepEqual(main().querySelectorAll('h4.sheet-sec-edit').map((h) => h.getAttribute('data-id')), ['s2', 's1']);
  press(fieldOf(main(), 'Переставить: Записная книжка'), 'ArrowDown');
  click(tab(b, 'О себе'));
  dom.flush();
  press(fieldOf(section(b, 'bio'), 'Переставить: Секрет'), 'ArrowUp');
  const ops = (await sent(b, t)).filter((o) => o.op === 'order');
  assert.deepEqual(ops, [
    { op: 'order', list: 'features', ids: ['f2', 'f1'] },
    { op: 'order', list: 'attacks', ids: ['a2', 'a1'] },
    { op: 'order', list: 'sections', ids: ['s2', 's1'] },
    { op: 'order', list: 'bio', ids: ['backstory', 'character', 'ideals', 'morals', 'bonds', 'goals', 'undisclosed', 'appearance'] },
  ]);
  assert.match(limitsLine(), /добавляйте, перетаскивайте и удаляйте строки и разделы/);
});

test('«Правка»: a drag of a handle with a mouse or a finger drops the row where the pointer lets go (found by position), rows of a section too', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = player();
  edit(b);
  const main = () => section(b, 'main');
  const rowsOf = (list) => main().querySelectorAll(`[data-reorder-item="${list}"]`);
  // the page lays the features one under the other, 40 px each, from y 0
  document.elementFromPoint = (x, y) => rowsOf('features')[Math.floor(y / 40)] ?? rowsOf('rows:s1')[Math.floor((y - 400) / 30)] ?? null;
  try {
    const handle = fieldOf(main(), 'Переставить: Созидание');
    pointer(handle, 'pointerdown', 10, 10);
    pointer(handle, 'pointermove', 10, 30);
    pointer(handle, 'pointermove', 10, 50);
    assert.ok(rowsOf('features')[1].classList.contains('drop-over'));
    pointer(handle, 'pointerup', 10, 50);
    dom.flush();
    // a section's rows: the fifth onto the first
    const rowHandle = fieldOf(main(), 'Переставить: Языки');
    pointer(rowHandle, 'pointerdown', 10, 400 + 4 * 30 + 5);
    pointer(rowHandle, 'pointermove', 10, 405);
    pointer(rowHandle, 'pointerup', 10, 405);
    // a press without a move moves nothing
    pointer(handle, 'pointerdown', 10, 10);
    pointer(handle, 'pointerup', 10, 10);
  } finally {
    delete document.elementFromPoint;
  }
  const ops = await sent(b, t);
  assert.deepEqual(ops[0], { op: 'order', list: 'features', ids: ['f2', 'f1'] });
  assert.equal(ops[1].op, 'patch');
  assert.deepEqual(ops[1].set.rows.map((r) => r.id), ['r5', 'r1', 'r2', 'r3', 'r4']);
  assert.equal(ops.length, 2);
});

test('the GM reorders the blocks of «О себе» he sees: the order op names his visible ids only, never a player\'s private one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { memoryWorld } = await import('../../../server/world.ts');
  const { viewOf } = await import('../../../shared/view.ts');
  const { DEFAULT_SWITCHES, defaultSettings } = await import('../../../shared/model.ts');
  const c = yuliFile('Аня');
  c.bio = c.bio.map((x, i) => (i < 2 ? { id: x.id, title: x.title, text: '', vis: 'party' } : x));
  const w = memoryWorld({ chars: [c], tokens: [], settings: { ...DEFAULT_SWITCHES }, campaign: defaultSettings() });
  const gmView = viewOf(w, { role: 'gm' }).chars.find((x) => x.id === 'yuli');
  const g = tableBench({ role: 'gm', name: '' });
  g.connect(snapshot({ you: { role: 'gm' }, chars: [gmView] }));
  g.socket.answer('char:patch', () => ({ ok: true, rev: 2 }));
  g.table.openSheet({ char: 'yuli', token: null });
  dom.flush();
  edit(g);
  click(tab(g, 'О себе'));
  dom.flush();
  press(fieldOf(section(g, 'bio'), 'Переставить: Характер'), 'ArrowUp');
  const ops = (await sent(g, t)).filter((o) => o.op === 'order');
  assert.deepEqual(ops, [{ op: 'order', list: 'bio', ids: ['character', 'backstory'] }]);
});

// ── minors of the review ──

test('«Правка»: a number set by hand out of its range is marked on the page and not sent (m1)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = player();
  edit(b);
  const def = fieldOf(section(b, 'main'), 'Защита');
  type(def, '300');
  press(def, 'Enter');
  assert.equal(def.getAttribute('aria-invalid'), 'true');
  type(fieldOf(section(b, 'main'), 'Инициатива'), '1000');
  press(fieldOf(section(b, 'main'), 'Инициатива'), 'Enter');
  assert.deepEqual((await sent(b, t)).filter((o) => o.op === 'override'), []);
});

test('two quick changes before the page draws again keep both: a bonus\'s value then its modifier, two «+ строка» (m3)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = player();
  edit(b);
  const feat = section(b, 'main').querySelectorAll('[data-key="feat:f2"]')[0];
  click(feat.querySelector('.t'));
  dom.flush();
  const row = section(b, 'main').querySelector('[data-key="feat:f2"] .sheet-bonus');
  const value = fieldOf(row, 'Значение бонуса');
  value.value = '2';
  value.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  // no draw in between: the select still belongs to the old list
  const stat = fieldOf(row, 'Модификатор');
  stat.value = '4';
  stat.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  const add = byText(section(b, 'main'), 'button', '+ строка');
  click(add);
  click(add);
  const ops = await sent(b, t);
  const bonuses = ops.filter((o) => o.list === 'features').map((o) => o.set.bonuses);
  assert.deepEqual(bonuses.at(-1), [{ to: 'skill', ref: 'perception', n: 2, stat: 4 }]);
  const rows = ops.filter((o) => o.list === 'sections').map((o) => o.set.rows.length);
  assert.deepEqual(rows, [6, 7]);
});

test('the breakdown of Защита says where its number is set by hand: «Правка» of the sheet, «Бой» (m9)', () => {
  const b = player();
  click(drawer(b).querySelector('.sheet-def'));
  dom.flush();
  assert.match(text(popBox(b).querySelector('.defpop-hint')), /«Правке» листа, раздел «Бой»/);
});

test('a two-step button keeps both of its words in one cell while it asks again; a «×» asks with «×?» (m4)', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../table.css', import.meta.url), 'utf8');
  // the shared rule, for every panel, not the sheet's alone
  assert.match(css, /(^|\n)\.two-step \{[^}]*display: inline-grid/);
  assert.match(css, /(^|\n)\.two-step > span, \.two-step\[data-armed\] > span \{[^}]*grid-area: 1 \/ 1; display: inline/);
  const b = player();
  edit(b);
  const x = section(b, 'main').querySelector('button[title="Убрать счётчик"]');
  click(x);
  assert.ok(x.hasAttribute('data-armed'));
  assert.deepEqual([text(x.querySelector('.ts-label')), text(x.querySelector('.ts-confirm'))], ['×', '×?']);
});

// ── fix round 2 of A10 ──

test('after ↓ or ↑ the moved row\'s handle has the focus again, though the browser dropped it when the row\'s node moved', () => {
  const b = player();
  edit(b);
  const handle = (name) => fieldOf(section(b, 'main'), `Переставить: ${name}`);
  handle('Созидание').focus();
  press(handle('Созидание'), 'ArrowDown');
  // a browser drops the focus of a node that lit-html moves; the page must give it back after the draw
  handle('Созидание').blur();
  dom.flush();
  assert.equal(document.activeElement, handle('Созидание'));
  assert.deepEqual(section(b, 'main').querySelectorAll('[data-reorder-item="features"]').map((x) => x.getAttribute('data-id')), ['f2', 'f1']);
  press(handle('Созидание'), 'ArrowUp');
  handle('Созидание').blur();
  dom.flush();
  assert.equal(document.activeElement, handle('Созидание'));
  assert.deepEqual(section(b, 'main').querySelectorAll('[data-reorder-item="features"]').map((x) => x.getAttribute('data-id')), ['f1', 'f2']);
});

test('«на панель» of a feature puts the feature on the panel through table.bar; none without the right to change the panel', () => {
  const b = player();
  const put = [];
  b.table.bar.add = (char, cell) => put.push([char, cell]);
  const feat = () => section(b, 'main').querySelector('[data-key="feat:f1"]');
  click(feat().querySelector('.t'));
  dom.flush();
  const buttons = feat().querySelectorAll('button').filter((x) => text(x) === 'на панель');
  assert.equal(buttons.length, 1);
  click(buttons[0]);
  assert.deepEqual(put, [['yuli', { kind: 'feature', id: 'f1' }]]);
  b.table.bar.canEdit = () => false;
  b.table.refresh();
  dom.flush();
  assert.equal(feat().querySelectorAll('button').filter((x) => text(x) === 'на панель').length, 0);
});

test('two fingers on two handles drag apart: each pointer keeps its own drag', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const c = yuliFile();
  c.attacks.push({ id: 'a2', name: 'Пинок', stat: 0, prof: false, hit: 0, damage: '1d4', range: '5 фт', note: '', bonuses: [] });
  const b = player(c);
  edit(b);
  const main = () => section(b, 'main');
  const rowsOf = (list) => main().querySelectorAll(`[data-reorder-item="${list}"]`);
  // features at y 0–80, attacks at y 200–280, 40 px each
  document.elementFromPoint = (x, y) => (y < 200 ? rowsOf('features')[Math.floor(y / 40)] : rowsOf('attacks')[Math.floor((y - 200) / 40)]) ?? null;
  const at = (el, type, x, y, id) => el.dispatchEvent(new FakeEvent(type, { bubbles: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, pointerId: id, pointerType: 'touch' }));
  try {
    const f = fieldOf(main(), 'Переставить: Созидание');
    const a = fieldOf(main(), 'Переставить: Удар кулаком');
    at(f, 'pointerdown', 10, 10, 1);
    at(a, 'pointerdown', 10, 210, 2);
    at(f, 'pointermove', 10, 50, 1);
    at(a, 'pointermove', 10, 250, 2);
    at(f, 'pointerup', 10, 50, 1);
    at(a, 'pointerup', 10, 250, 2);
  } finally {
    delete document.elementFromPoint;
  }
  const ops = (await sent(b, t)).filter((o) => o.op === 'order');
  assert.deepEqual(ops, [{ op: 'order', list: 'features', ids: ['f2', 'f1'] }, { op: 'order', list: 'attacks', ids: ['a2', 'a1'] }]);
});
