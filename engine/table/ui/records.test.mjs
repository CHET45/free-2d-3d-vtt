// The dock tab «Записи» (the approved mockup's #p-rec), the quick note (#quick, :272, the key N)
// and «Записать» on a figurine: the views on the real table and store, the server played by the test.

import { dom, byText, click, FakeEvent, press, text, type } from './fake-html.mjs';
import { card, gm, settle, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { defaultCharacter, defaultSettings, defaultSheetV2 } from '../../../shared/model.ts';
import { sheetCalc } from '../../../shared/sheet-calc.ts';
import { localDay } from '../state/records.ts';

beforeEach(() => dom.reset());

const pane = (b) => b.hud.querySelector('.rec');
const dock = (b) => b.app.ctx.ui.shell.dock;
const quickBox = (b) => b.hud.querySelector('.rec-quick');
const sectionButton = (b, label) => byText(pane(b), '.rec-sub button', label);
const visible = (b) => pane(b).querySelectorAll('.rec-section').find((el) => !el.hasAttribute('hidden'));
const items = (b) => visible(b).querySelectorAll('.rec-item');
const ops = (b) => b.socket.requests('char:patch').flatMap((r) => r.set.ops ?? []);

const TODAY = localDay(Date.now());
const legacyCampaign = () => {
  const c = defaultSettings();
  delete c.session;
  return c;
};
const RECORDS = {
  people: [
    { id: 'p1', name: 'Мирра Тест', portrait: null, char: 'mirra', who: 'Слишком много знает про люк', attitude: 'unknown', met: 'двор таверны', session: 4, notes: 'Дерётся двумя руками.', tags: [], vis: 'me', by: 'аня' },
    { id: 'p2', name: 'Акира', portrait: null, char: null, who: 'Бронежилет. Должен мне обед.', attitude: 'ally', met: '', session: null, notes: '', tags: [], vis: 'party' },
  ],
  diary: [
    { id: 'd3', session: 3, date: '2026-11-08', title: '', text: '', quick: [], vis: 'gm' },
    { id: 'd4', session: 4, date: '2026-11-15', title: '', text: 'Видели @Мирра Тест', quick: [{ at: new Date(2026, 10, 15, 21, 31).getTime(), text: 'Пришли в таверну' }], vis: 'me', by: 'аня' },
  ],
  inventory: { vis: { аня: 'party' }, items: [
    { id: 'i1', name: 'Бронежилет', qty: 1, where: 'body', worn: true, note: '', bonuses: [], attack: null, ability: null, counter: null, by: 'аня' },
    { id: 'i2', name: 'Аптечка', qty: 2, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null, by: 'аня' },
  ] },
  pages: [{ id: 'notes', title: 'Заметки', text: 'Старые заметки из поля заметок', vis: 'gm' }, { id: 'goals', title: 'Цели', text: '', vis: 'party' }],
};

function owner(records = RECORDS, more = {}) {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.socket.answer('char:patch', () => ({ ok: true }));
  b.connect(snapshot({
    campaign: legacyCampaign(),
    chars: [sheet('yuli', 'Юлий', { ...defaultSheetV2('Аня'), records }), card('mirra', 'Мирра', { portrait: 'abcdefabcdefabcdefab.png' })],
    tokens: [token('t-yuli', 'yuli'), token('t-meg', 'mirra')],
    ...more,
  }));
  return b;
}

function openRec(b) {
  b.app.key('KeyJ');
  dom.flush();
}

test('on a phone or a tablet the quick note line speaks of no key', (t) => {
  const was = globalThis.matchMedia;
  t.after(() => { globalThis.matchMedia = was; });
  globalThis.matchMedia = (query) => ({ matches: query === '(pointer: coarse)', media: query, addEventListener() {}, removeEventListener() {} });
  const b = owner();
  openRec(b);
  assert.equal(pane(b).children[0].getAttribute('placeholder'), 'Быстрая запись в дневник сессии');
});

test('«Записи» is the dock tab after «Лист», with the button and the key J; the quick note line on top, four sections, people first', () => {
  const b = owner();
  const tabs = dock(b).root.querySelectorAll('.sh-tab').map(text);
  assert.deepEqual(tabs.slice(0, 2), ['Лист', 'Записи']);
  openRec(b);
  assert.equal(dock(b).current(), 'records');
  const first = pane(b).children[0];
  assert.equal(first.tagName, 'INPUT');
  assert.equal(first.getAttribute('placeholder'), 'Быстрая запись в дневник сессии (клавиша N)');
  assert.deepEqual(pane(b).querySelectorAll('.rec-sub button').map(text), ['Люди и существа', 'Дневник', 'Инвентарь', 'Страницы']);
  assert.equal(sectionButton(b, 'Люди и существа').getAttribute('aria-pressed'), 'true');
  // the hint and the cards of the mockup
  assert.ok(text(pane(b)).includes('Правый клик по фигурке на сцене, «Записать»'));
  const [meg, akira] = items(b);
  assert.equal(text(meg.querySelector('.rec-t .rec-n')), 'Мирра Тест');
  assert.deepEqual(meg.querySelectorAll('.rec-t .sh-chip').map(text), ['неизвестно', 'только мне']);
  assert.equal(text(meg.querySelector('.rec-line')), 'Сессия 4, двор таверны. Слишком много знает про люк');
  assert.deepEqual(akira.querySelectorAll('.rec-t .sh-chip').map(text), ['союзник', 'партии']);
  assert.ok(byText(visible(b), 'button', '+ карточка'));
  // a dock button with the key hint, after «Лист»
  const labels = b.hud.querySelectorAll('.sh-buttons .sh-btn').map((el) => el.getAttribute('title') ?? '');
  assert.ok(labels.some((l) => l.startsWith('Записи')), labels.join(' | '));
  b.app.key('KeyJ');
  dom.flush();
  assert.equal(dock(b).current(), null, 'J closes it again');
});

test('a long section has a search over its text with «+» beside it; a new card, a link and another section end the search', () => {
  const long = { ...RECORDS, inventory: { ...RECORDS.inventory, items: Array.from({ length: 60 }, (_, i) => ({ ...RECORDS.inventory.items[1], id: `it${i}`, name: `Вещь ${i}`, note: i === 9 ? 'Нашли в колодце' : '' })) },
    diary: Array.from({ length: 24 }, (_, i) => ({ ...RECORDS.diary[0], id: `dd${i}`, session: i + 1, vis: 'me', by: 'аня', title: '', text: i === 3 ? 'Видели @Акира' : '', quick: i === 5 ? [{ at: 0, text: 'Сломался мост' }] : [] })) };
  const b = owner(long);
  openRec(b);
  assert.equal(pane(b).querySelector('.rec-find'), null, 'two cards need no search');
  const go = (label) => { click(sectionButton(b, label)); dom.flush(); };
  const find = (query) => { type(pane(b).querySelector('.rec-find input'), query); dom.flush(); return items(b).map((x) => text(x.querySelector('.rec-n'))); };
  go('Инвентарь');
  assert.equal(items(b).length, 60);
  assert.deepEqual(find('колодц'), ['Вещь 9']);
  assert.deepEqual(find('нет такого'), []);
  assert.match(text(visible(b)), /Ничего не нашлось/);
  // a found thing given another name stays under the hand that writes it, until other words are looked for
  find('колодц');
  b.delta({ chars: [sheet('yuli', 'Юлий', { ...defaultSheetV2('Аня'), rev: 9, records: { ...long, inventory: { ...long.inventory, items: long.inventory.items.map((x, i) => (i === 9 ? { ...x, name: 'Ключ', note: 'Из воды' } : x)) } } })] });
  dom.flush();
  assert.deepEqual(items(b).map((x) => text(x.querySelector('.rec-n'))), ['Ключ']);
  assert.deepEqual(find('колодцы'), []);
  // «+» stands once, above the list
  assert.equal(visible(b).querySelectorAll('.rec-add').length, 1);
  click(pane(b).querySelector('.rec-find .rec-add'));
  dom.flush();
  assert.equal(pane(b).querySelector('.rec-find input').value, '');
  find('колодц');
  go('Дневник');
  assert.equal(items(b).length, 24);
  assert.equal(find('мост').length, 1);
  assert.equal(find('сессия 12').length, 1);
  find('акира');
  click(items(b)[0].querySelector('.rec-at'));
  dom.flush();
  assert.equal(items(b).length, 2, 'the card of the link, among all the cards');
});

test('a card opens on a click on its head: notes, where it is mentioned in the diary, «показать на сцене»', () => {
  const b = owner();
  openRec(b);
  const meg = items(b)[0];
  // the head is a button, so Enter and Tab reach it as well as a click
  assert.equal(meg.querySelector('.rec-t').tagName, 'BUTTON');
  assert.equal(meg.querySelector('.rec-t').getAttribute('aria-expanded'), 'false');
  click(meg.querySelector('.rec-t'));
  dom.flush();
  const open = items(b)[0];
  assert.ok(open.classList.contains('open'));
  assert.equal(open.querySelector('.rec-t').getAttribute('aria-expanded'), 'true');
  assert.equal(open.querySelector('textarea[aria-label="Заметки"]').value, 'Дерётся двумя руками.');
  assert.ok(text(open).includes('упоминается: Дневник, сессия 4'));
  click(byText(open, 'button', 'показать на сцене'));
  assert.equal(b.app.flights.length, 1, 'the camera goes to the figurine');
});

test('the diary: entries newest first, «Сессия 4 · 15 ноября», the quick lines with their time, mentions as links', () => {
  const b = owner();
  openRec(b);
  click(sectionButton(b, 'Дневник'));
  dom.flush();
  const [d4, d3] = items(b);
  assert.equal(text(d4.querySelector('.rec-t .rec-n')), 'Сессия 4 · 15 ноября');
  assert.equal(text(d4.querySelector('.rec-q')), '21:31 Пришли в таверну');
  assert.deepEqual(d3.querySelectorAll('.rec-t .sh-chip').map(text), ['ведущему']);
  const link = d4.querySelector('.rec-at');
  assert.equal(text(link), '@Мирра Тест');
  click(link);
  dom.flush();
  assert.equal(sectionButton(b, 'Люди и существа').getAttribute('aria-pressed'), 'true');
  assert.ok(items(b)[0].classList.contains('open'), 'the link opens the card');
});

test('«Страницы» show the old notes on the page «Заметки» (ruling M8); the inventory its items and who sees them', () => {
  const b = owner();
  openRec(b);
  click(sectionButton(b, 'Страницы'));
  dom.flush();
  const [notes, goals] = items(b);
  assert.equal(text(notes.querySelector('.rec-t .rec-n')), 'Заметки');
  assert.deepEqual(notes.querySelectorAll('.rec-t .sh-chip').map(text), ['ведущему']);
  assert.ok(text(notes).includes('Старые заметки из поля заметок'));
  assert.deepEqual(goals.querySelectorAll('.rec-t .sh-chip').map(text), ['партии']);
  click(notes.querySelector('.rec-t'));
  dom.flush();
  assert.equal(items(b)[0].querySelector('textarea').value, 'Старые заметки из поля заметок');

  click(sectionButton(b, 'Инвентарь'));
  dom.flush();
  const [vest, kit] = items(b);
  assert.deepEqual(vest.querySelectorAll('.rec-t .sh-chip').map(text), ['надет']);
  assert.deepEqual(kit.querySelectorAll('.rec-t .sh-chip').map(text), ['в сумке', '× 2']);
  assert.equal(visible(b).querySelector('.rec-invvis button[aria-pressed="true"]').textContent.trim(), 'партии');
});

const openInv = (b) => {
  openRec(b);
  click(sectionButton(b, 'Инвентарь'));
  dom.flush();
  click(items(b)[0].querySelector('.rec-t'));
  dom.flush();
  return items(b)[0];
};
const choose = (el, value) => { el.value = value; el.dispatchEvent(new FakeEvent('change', { bubbles: true })); };

test('the owner gives his item an attack and a bonus; the ability is the GM\'s to give', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = owner();
  const last = async () => { t.mock.timers.tick(1000); await settle(); dom.flush(); return ops(b).at(-1); };
  const card = openInv(b);
  assert.ok(card.querySelector('.rec-gives'));
  assert.equal(card.querySelector('[name="item-ability"]'), null);
  click(card.querySelector('[name="item-attack"]'));
  dom.flush();
  const damage = items(b)[0].querySelector('[name="item-damage"]');
  type(damage, 'сильно');
  damage.dispatchEvent(new FakeEvent('blur'));
  assert.match(b.toasts.at(-1), /«сильно». Пишите кубики/);
  type(damage, '1d6+2');
  damage.dispatchEvent(new FakeEvent('blur'));
  assert.deepEqual(await last(), { op: 'patch', list: 'items', id: 'i1', set: { attack: { name: 'Бронежилет', stat: 0, prof: true, hit: 0, damage: '1d6+2', range: '', note: '' } } });
  click(byText(items(b)[0], 'button', '+ бонус'));
  assert.deepEqual((await last()).set, { bonuses: [{ to: 'defense', ref: null, n: 1, stat: null }] });
});

test('with the sheets locked the player finds no editor he could not use', () => {
  const b = owner(RECORDS, { settings: { lockSheets: true } });
  assert.equal(openInv(b).querySelector('.rec-gives'), null);
});

test('the GM picks the ability of an item; in the bag its line says what to do with it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = tableBench({ role: 'gm', name: '' });
  b.socket.answer('char:patch', () => ({ ok: true }));
  const rec = (over = {}) => ({ ...RECORDS, inventory: { vis: {}, items: [{ ...RECORDS.inventory.items[0], id: 'wand', name: 'Жезл', by: '', ...over }] } });
  const rin = (records, rev = 1) => gm('rin', 'Рин', { ...defaultSheetV2('Аня'), kind: 'pc', unique: true, owner: 'Аня', records, rev });
  const spark = { view: 'gm', rev: 1, id: 'spark', name: 'Искра', icon: { glyph: '✦', color: '#ffffff' }, description: '', cost: '', range: null, target: { kind: 'self' }, source: null, gmNotes: '', fx: { blocks: [] }, status: 'draft', remarks: [], effective: 'draft' };
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [rin(rec())], tokens: [token('t-rin', 'rin')], abilities: [spark] }));
  b.table.store.select('t-rin');
  const card = openInv(b);
  choose(card.querySelector('[name="item-ability"]'), 'spark');
  t.mock.timers.tick(1000);
  await settle();
  assert.deepEqual(ops(b).at(-1), { op: 'patch', list: 'items', id: 'wand', set: { ability: 'spark' } });
  b.delta({ chars: [rin(rec({ ability: 'spark', where: 'bag', worn: false }), 5)] });
  dom.flush();
  assert.match(text(items(b)[0]), /Искра.*сейчас не применить: возьмите предмет в руки/);
});

test('N opens the quick line over the bottom panel from anywhere; Enter writes a timed line into tonight’s entry, making it', async () => {
  const b = owner();
  assert.equal(quickBox(b).hidden, true);
  assert.equal(b.app.key('KeyN'), true);
  dom.flush();
  const box = quickBox(b);
  assert.equal(box.hidden, false);
  const input = box.querySelector('input');
  assert.equal(document.activeElement, input);
  assert.equal(input.getAttribute('placeholder'), 'Быстрая запись в дневник сессии. Enter — сохранить');
  assert.equal(dock(b).current(), null, 'the sheet does not open');
  type(input, 'Под стойкой люк');
  press(input, 'Enter');
  // nothing is claimed before the server answers
  assert.notEqual(b.toasts.at(-1), 'Записано в дневник сессии 5 — видите только вы');
  await settle();
  assert.equal(quickBox(b).hidden, true);
  assert.equal(b.toasts.at(-1), 'Записано в дневник сессии 5 — видите только вы');
  const sent = ops(b);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0].op, 'add');
  assert.deepEqual({ ...sent[0].item, id: 'x' }, { id: 'x', session: 5, date: TODAY, title: '', text: '', quick: [], vis: 'me' });
  assert.deepEqual(sent[1], { op: 'quick', id: sent[0].item.id, text: 'Под стойкой люк' });
});

/** The page loads anew in the same tab, as at a move to another scene. */
function anew(b, open = owner) {
  b.hud.remove();
  b = open();
  openRec(b);
  return b;
}
const line = (b) => pane(b).querySelector('.rec-qin');

test('a quick line begun before the page loads anew stands in the field again, and is gone once written', async () => {
  let b = owner();
  openRec(b);
  type(line(b), 'Под стойкой');
  b = anew(b);
  assert.equal(line(b).value, 'Под стойкой');
  b.app.key('KeyN');
  const quick = quickBox(b).querySelector('input');
  assert.equal(quick.value, 'Под стойкой', 'the key N opens it with the same words');
  type(quick, 'Под стойкой люк');
  assert.equal(line(b).value, 'Под стойкой люк');
  press(quick, 'Escape');
  assert.equal(line(b).value, 'Под стойкой', 'Escape takes back only what was typed since');
  press(line(b), 'Enter');
  await settle();
  assert.equal(line(b).value, '');
  assert.equal(line(anew(b)).value, '');
});

test('a quick line under way as the page went is not offered again when it is in the diary', async () => {
  const diary = (texts) => ({ ...RECORDS, diary: [{ ...RECORDS.diary[1], quick: texts.map((x) => ({ at: 0, text: x })) }] });
  let b = owner(diary(['Дождь']));
  b.socket.answer('char:patch', () => new Promise(() => {}));
  openRec(b);
  type(line(b), 'Дождь');
  press(line(b), 'Enter');
  await settle();
  b = anew(b, () => owner(diary(['Дождь'])));
  assert.equal(line(b).value, 'Дождь', 'it did not come: the line written before is not this one');
  b = anew(b, () => owner(diary(['Дождь', 'Дождь'])));
  assert.equal(line(b).value, '');
});

test('a quick line stays with its character and with who wrote it', () => {
  const two = (over = {}) => owner(RECORDS, { chars: [
    sheet('yuli', 'Рин', { ...defaultSheetV2('Аня'), records: RECORDS }), sheet('mirra', 'Мио', { ...defaultSheetV2('Аня'), records: RECORDS })], ...over });
  let b = two();
  openRec(b);
  type(line(b), 'письмо у Рин');
  localStorage.setItem('dnd3d-char:аня', 'mirra');
  b.hud.remove();
  b = tableBench();
  b.connect(snapshot({ campaign: legacyCampaign(), chars: [sheet('mirra', 'Мио', { ...defaultSheetV2('Аня'), records: RECORDS })], tokens: [token('t-meg', 'mirra')] }));
  openRec(b);
  assert.equal(line(b).value, '', 'another character');
  b = anew(b, two);
  assert.equal(line(b).value, 'письмо у Рин');
  b.hud.remove();
  localStorage.setItem('dnd3d-char:гром', 'yuli');
  b = tableBench({ name: 'Гром' });
  b.connect(snapshot({ campaign: legacyCampaign(), you: { role: 'player', name: 'Гром' }, chars: [sheet('yuli', 'Рин', { ...defaultSheetV2('Гром'), records: RECORDS })], tokens: [token('t-yuli', 'yuli')] }));
  openRec(b);
  assert.equal(line(b).value, '', 'another player at the same computer');
});

test('after another name on the same page the quick line starts with that player\'s, and the former\'s waits for him', async () => {
  const b = owner();
  const name = async (to) => {
    b.socket.answer('rename', () => {
      b.delta({ chars: [sheet('yuli', 'Рин', { ...defaultSheetV2(to), records: RECORDS })] });
      return { ok: true, name: to, carried: 0 };
    });
    await b.store.rename(to, true);
    await settle();
    dom.flush();
  };
  openRec(b);
  type(line(b), 'письмо спрятано');
  b.app.key('KeyN');
  await name('Гром');
  assert.equal(quickBox(b).hidden, true, 'the line over the panel closes');
  assert.equal(line(b).value, '');
  b.app.key('KeyN');
  assert.equal(quickBox(b).querySelector('input').value, '');
  type(quickBox(b).querySelector('input'), 'дождь');
  await name('Аня');
  assert.equal(line(b).value, 'письмо спрятано');
  await name('Гром');
  assert.equal(line(b).value, 'дождь');
});

test('a quick line on its way as the name changes is gone for its writer, and the next player\'s stays', async () => {
  const b = owner();
  b.socket.answer('char:patch', undefined);
  b.socket.answer('rename', (req) => ({ ok: true, name: req.to, carried: 0 }));
  openRec(b);
  type(line(b), 'письмо');
  press(line(b), 'Enter');
  await settle();
  b.delta({ chars: [sheet('yuli', 'Рин', { ...defaultSheetV2('Гром'), records: RECORDS })] });
  await b.store.rename('Гром', true);
  await settle();
  type(line(b), 'дождь');
  b.socket.waiting.find((w) => w.event === 'char:patch').done(null, { ok: true });
  await settle();
  assert.equal(line(b).value, 'дождь');
  b.delta({ chars: [sheet('yuli', 'Рин', { ...defaultSheetV2('Аня'), records: RECORDS })] });
  await b.store.rename('Аня', true);
  await settle();
  assert.equal(line(b).value, '');
});

test('a quick line sent while a new name is on its way waits for the answer, and is not written for the next player', async () => {
  const b = owner();
  b.socket.answer('char:patch', undefined);
  const wrote = () => b.socket.requests('char:patch').length;
  openRec(b);
  type(line(b), 'письмо');
  const ask = async (name, carried) => {
    b.socket.answer('rename', undefined);
    const renaming = b.store.rename(name, true);
    await settle();
    press(line(b), 'Enter');
    await settle();
    assert.equal(wrote(), 0, 'nothing goes before the answer');
    b.delta({ chars: [sheet('yuli', 'Рин', { ...defaultSheetV2(name), records: RECORDS })] });
    b.socket.waiting.findLast((w) => w.event === 'rename').done(null, { ok: true, name, carried });
    await renaming;
    await settle();
  };
  await ask('Гром', 0);
  assert.equal(wrote(), 0);
  assert.equal(line(b).value, '');
  assert.equal(b.toasts.at(-1), 'Не отправлено: здесь теперь Гром. Написанное ждёт в этой вкладке под именем «Аня»');
  b.delta({ chars: [sheet('yuli', 'Рин', { ...defaultSheetV2('Аня'), records: RECORDS })] });
  b.socket.answer('rename', () => ({ ok: true, name: 'Аня', carried: 0 }));
  await b.store.rename('Аня', true);
  await settle();
  assert.equal(line(b).value, 'письмо');
  await ask('Мио', 1);
  assert.equal(wrote(), 1, 'the character came along: the same person');
});

test('a name put right takes the character and the quick line along, one on its way too', async () => {
  const b = owner();
  b.socket.answer('char:patch', undefined);
  const name = async (to) => {
    b.socket.answer('rename', () => {
      b.delta({ chars: [sheet('yuli', 'Рин', { ...defaultSheetV2(to), records: RECORDS })] });
      return { ok: true, name: to, carried: 1 };
    });
    await b.store.rename(to, true);
    await settle();
  };
  openRec(b);
  type(line(b), 'письмо');
  await name('Гром');
  assert.equal(line(b).value, 'письмо');
  press(line(b), 'Enter');
  await settle();
  await name('Аня');
  b.socket.waiting.find((w) => w.event === 'char:patch').done(null, { ok: true });
  await settle();
  assert.equal(line(b).value, '');
  assert.ok(b.toasts.at(-1).startsWith('Записано'), b.toasts.at(-1));
  assert.equal(line(anew(b)).value, '');
});

test('a refused quick line keeps its text in the line and says why', async () => {
  const b = owner();
  b.socket.answer('char:patch', () => ({ ok: false, code: 'limit', path: '/ops/1', msg: 'строк быстрой записи не больше 200' }));
  b.app.key('KeyN');
  dom.flush();
  const input = quickBox(b).querySelector('input');
  type(input, 'не пропади');
  press(input, 'Enter');
  await settle();
  assert.equal(quickBox(b).hidden, false);
  assert.equal(input.value, 'не пропади');
  assert.ok(b.toasts.at(-1).startsWith('Не записано'), b.toasts.at(-1));
});

test('campaign session drives new cards, diary entries and quick notes while historical numbers stay unchanged', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const records = { ...RECORDS, diary: [{ ...RECORDS.diary[1], date: TODAY, session: 50 }] };
  const b = owner(records, { campaign: { ...defaultSettings(), session: 8 } });
  openRec(b);
  assert.ok(text(pane(b)).includes('Сессия 4'), 'existing card keeps its edited number');
  click(byText(visible(b), 'button', '+ карточка'));
  click(sectionButton(b, 'Дневник'));
  dom.flush();
  assert.ok(text(pane(b)).includes('Сессия 50'));
  click(byText(visible(b), 'button', '+ запись'));
  t.mock.timers.tick(1000);
  await settle();
  const added = ops(b).filter(o => o.op === 'add');
  assert.deepEqual(added.map(o => [o.list, o.item.session]), [['people', 8], ['diary', 8]]);
  b.app.key('KeyN');
  dom.flush();
  const input = quickBox(b).querySelector('input');
  type(input, 'сессия восемь');
  press(input, 'Enter');
  await settle();
  assert.ok(ops(b).filter(o => o.op === 'add' && o.list === 'diary').every(o => o.item.session === 8));
  assert.equal(ops(b).some(o => o.op === 'quick' && o.id === 'd4'), false, 'today in session 50 is not reused');
  assert.equal(records.diary[0].session, 50);
});

test('N in the clean scene does nothing and takes the key, so no letter of it reaches a shortcut', () => {
  const b = owner();
  b.app.ctx.ui.shell.setClean(true);
  assert.equal(b.app.key('KeyN'), true);
  dom.flush();
  assert.equal(quickBox(b).hidden, true);
  // nor does a figurine's menu open there
  b.table.records.figurineMenu('t-meg', 300, 200);
  dom.flush();
  assert.equal(b.hud.querySelector('.sh-pop').hidden, true);
});

test('a double click on a figurine opens the sheet to who may read it: the GM any, a player his own', () => {
  const b = owner();
  const opened = [];
  b.table.openSheet = (o) => void opened.push(o);
  assert.equal(b.table.records.figurineSheet('t-meg'), false, 'somebody else’s');
  assert.equal(b.table.records.figurineSheet('nobody'), false);
  assert.equal(b.table.records.figurineSheet('t-yuli'), true);
  assert.deepEqual(opened, [{ char: 'yuli', token: 't-yuli' }]);
  assert.equal(b.table.store.selection(), 't-yuli');
  b.app.ctx.ui.shell.setClean(true);
  assert.equal(b.table.records.figurineSheet('t-yuli'), false);
  const g = tableBench({ role: 'gm', name: '' });
  g.table.openSheet = (o) => void opened.push(o);
  g.connect(snapshot({ campaign: legacyCampaign(), you: { role: 'gm', name: '' }, chars: [gm('mirra', 'Мирра')], tokens: [token('t-meg', 'mirra')] }));
  assert.equal(g.table.records.figurineSheet('t-meg'), true);
  assert.deepEqual(opened.at(-1), { char: 'mirra', token: 't-meg' });
});

test('a figurine moving does not draw the open tab again (the owner’s performance rule)', () => {
  const b = owner();
  openRec(b);
  const before = b.table.records.paints();
  b.delta({ tokens: [token('t-meg', 'mirra', { rev: 2, p: [3, 0, 1] })] });
  b.delta({ tokens: [token('t-meg', 'mirra', { rev: 3, p: [4, 0, 1] })] });
  dom.flush();
  assert.equal(b.table.records.paints(), before);
});

test('only the section on the screen is drawn, and mentions are looked up for open cards only', () => {
  const b = owner();
  openRec(b);
  assert.equal(pane(b).querySelectorAll('.rec-section').length, 1);
  assert.equal(text(pane(b)).includes('упоминается'), false);
  click(items(b)[0].querySelector('.rec-t'));
  dom.flush();
  assert.ok(text(pane(b)).includes('упоминается: Дневник, сессия 4'));
});

test('an entry’s session number and date and a card’s session number are edited in place', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = owner();
  openRec(b);
  click(items(b)[0].querySelector('.rec-t'));
  dom.flush();
  const cardSession = items(b)[0].querySelector('input[aria-label="Сессия"]');
  assert.equal(cardSession.value, '4');
  type(cardSession, '7');
  press(cardSession, 'Enter');
  click(sectionButton(b, 'Дневник'));
  dom.flush();
  click(items(b)[0].querySelector('.rec-t'));
  dom.flush();
  const entrySession = items(b)[0].querySelector('input[aria-label="Сессия"]');
  const entryDate = items(b)[0].querySelector('input[aria-label="Дата"]');
  assert.equal(entrySession.value, '4');
  assert.equal(entryDate.value, '2026-11-15');
  type(entrySession, '9');
  press(entrySession, 'Enter');
  type(entryDate, '2026-10-02');
  press(entryDate, 'Enter');
  t.mock.timers.tick(1000);
  await settle();
  const sent = ops(b);
  assert.deepEqual(sent.find((o) => o.list === 'people'), { op: 'patch', list: 'people', id: 'p1', set: { session: 7 } });
  assert.deepEqual(sent.filter((o) => o.list === 'diary').map((o) => o.set), [{ session: 9 }, { date: '2026-10-02' }]);
});

test('the quick line: Escape closes it with nothing written; an empty Enter writes nothing', () => {
  const b = owner();
  b.app.key('KeyN');
  dom.flush();
  const input = quickBox(b).querySelector('input');
  press(input, 'Enter');
  assert.equal(quickBox(b).hidden, false);
  type(input, 'передумал');
  press(input, 'Escape');
  dom.flush();
  assert.equal(quickBox(b).hidden, true);
  assert.deepEqual(ops(b), []);
  // opened again it starts empty; Escape from outside the line closes it before anything else
  b.app.key('KeyN');
  dom.flush();
  assert.equal(quickBox(b).querySelector('input').value, '');
  quickBox(b).querySelector('input').blur();
  assert.equal(b.app.key('Escape'), true);
  dom.flush();
  assert.equal(quickBox(b).hidden, true);
});

test('«Записать» on a figurine makes a card with its name, portrait and the session; a second time opens that card', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const records = { ...RECORDS, people: [], diary: [{ id: 'd5', session: 5, date: TODAY, title: '', text: '', quick: [], vis: 'me', by: 'аня' }] };
  const b = owner(records);
  b.table.records.figurineMenu('t-meg', 300, 200);
  dom.flush();
  const box = b.hud.querySelector('.sh-pop');
  assert.equal(box.hidden, false);
  click(byText(box, 'button', 'Записать'));
  dom.flush();
  // shown at once, before the server answers
  assert.equal(dock(b).current(), 'records', 'the card is shown at once');
  assert.ok(items(b)[0].classList.contains('open'));
  assert.equal(text(items(b)[0].querySelector('.rec-n')), 'Мирра');
  assert.equal(b.toasts.at(-1), 'Карточка «Мирра» записана — видите только вы');
  t.mock.timers.tick(1000);
  await settle();
  const [add] = ops(b);
  assert.equal(add.op, 'add');
  assert.equal(add.list, 'people');
  assert.deepEqual({ ...add.item, id: 'x' }, { id: 'x', name: 'Мирра', portrait: 'abcdefabcdefabcdefab.png', char: 'mirra', who: '', attitude: 'unknown', met: '', session: 5, notes: '', tags: [] });
  // the server's delta brings the card; the figurine is hidden from this player afterwards: the card stays
  const made = { ...add.item, vis: 'me', by: 'аня' };
  b.delta({ chars: [sheet('yuli', 'Юлий', { ...defaultSheetV2('Аня'), rev: 2, records: { ...records, people: [made] } })], gone: { tokens: ['t-meg'] } });
  assert.equal(text(items(b)[0].querySelector('.rec-n')), 'Мирра');
  // the second time (the figurine back): nothing new, the card opens
  b.delta({ tokens: [token('t-meg', 'mirra', { rev: 3 })] });
  dock(b).hide();
  opened(b);
  b.table.records.write('t-meg');
  dom.flush();
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(ops(b).length, 1);
  assert.equal(dock(b).current(), 'records');
  assert.ok(items(b)[0].classList.contains('open'));
});

/** Folds every open card, as a person does by clicking their heads. */
function opened(b) {
  for (const el of b.hud.querySelectorAll('.rec-item.open')) click(el.querySelector('.rec-t'));
  dom.flush();
}

function gmBench(records = { ...RECORDS, people: [RECORDS.people[1]] }) {
  const b = tableBench({ role: 'gm', name: '' });
  b.socket.answer('char:patch', () => ({ ok: true }));
  const v = { ...gm('yuli', 'Юлий'), kind: 'pc', owner: 'Аня', ...defaultSheetV2(), records };
  b.connect(snapshot({ campaign: legacyCampaign(), you: { role: 'gm', name: '' }, chars: [v, gm('mirra', 'Мирра')], tokens: [token('t-yuli', 'yuli'), token('t-meg', 'mirra')] }));
  return b;
}

test('the GM sees whose records he reads and follows the selection; on an owned sheet he cannot open a player’s «ведущему» wider (M10)', () => {
  const b = gmBench({ ...RECORDS, people: [RECORDS.people[1], { ...RECORDS.people[1], id: 'p3', name: 'Назар', vis: 'gm' }] });
  openRec(b);
  assert.ok(text(pane(b)).includes('Выберите фигурку'));
  b.store.select('t-yuli');
  dom.flush();
  assert.equal(text(pane(b).querySelector('.rec-who .mut')), 'Записи: Юлий');
  assert.deepEqual(pane(b).querySelectorAll('.rec-who .rec-pick button').map(text), ['только мне', 'ведущему', 'партии']);
  click(items(b)[1].querySelector('.rec-t'));
  dom.flush();
  const seg = items(b)[1].querySelectorAll('.rec-vis button');
  assert.deepEqual(seg.map(text), ['только мне', 'ведущему', 'партии']);
  assert.deepEqual(seg.map((x) => x.disabled === true), [true, false, true]);
  assert.ok(items(b)[1].querySelector('.rec-vis').getAttribute('title').includes('Видимость выбирает автор'));
  // a «партии» card may be narrowed to «ведущему»
  click(items(b)[0].querySelector('.rec-t'));
  dom.flush();
  assert.deepEqual(items(b)[0].querySelectorAll('.rec-vis button').map((x) => x.disabled === true), [true, false, false]);
});

test('«Записать» after a figurine got a name asks whether it is the one written down: its card takes the name, or a new one is made', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const goblin = (id, label) => token(id, 'gob', { label });
  const known = [{ ...RECORDS.people[0], id: 'g3', name: 'Гоблин 3', char: 'gob' }, { ...RECORDS.people[0], id: 'g2', name: 'Гоблин 2', char: 'gob' }];
  const b = owner({ ...RECORDS, people: known }, {
    chars: [sheet('yuli', 'Юлий', { ...defaultSheetV2('Аня'), records: { ...RECORDS, people: known } }), card('gob', 'Гоблин')],
    tokens: [token('t-yuli', 'yuli'), goblin('t2', 'Гоблин 2'), goblin('t3', 'Одноглазый'), goblin('t4', 'Гоблин 4')],
  });
  const pop = () => b.hud.querySelector('.sh-pop');
  const sent = async () => {
    t.mock.timers.tick(1000);
    await settle();
    dom.flush();
    return ops(b);
  };
  b.table.records.write('t3');
  dom.flush();
  const [same, fresh, ...rest] = pop().querySelectorAll('button');
  assert.match(text(same), /Да, это «Гоблин 3» Сессия 4, двор таверны\./);
  assert.deepEqual([text(fresh).trim(), rest], ['Нет, новая карточка', []]);
  assert.deepEqual(await sent(), [], 'nothing is written before the answer');
  click(same);
  assert.equal(b.toasts.at(-1), 'Карточка «Гоблин 3» теперь «Одноглазый»');
  const [edit, ...none] = await sent();
  assert.deepEqual([edit.list, edit.id, edit.set, none], ['people', 'g3', { name: 'Одноглазый' }, []]);
  assert.equal(items(b).length, 2);
  const cards = [{ ...known[0], name: 'Одноглазый' }, known[1]];
  b.delta({ chars: [sheet('yuli', 'Юлий', { ...defaultSheetV2('Аня'), rev: 2, records: { ...RECORDS, people: cards } })] });
  for (const id of ['t3', 't2']) {
    b.table.records.write(id);
    dom.flush();
    assert.equal(pop().hidden, true, 'the card carries its name');
  }
  // one called by hand while a card of another stands without its figurine: a new one, when the author says so
  b.delta({ tokens: [goblin('t4', 'Стрелок')], gone: { tokens: ['t2'] } });
  b.table.records.write('t4');
  dom.flush();
  click(byText(pop(), 'button', 'Нет, новая карточка'));
  assert.equal(b.toasts.at(-1), 'Карточка «Стрелок» записана — видите только вы');
  assert.deepEqual((await sent()).slice(1).map((op) => [op.op, op.item.name]), [['add', 'Стрелок']]);
});

test('«Записать» on a figurine without a number asks about the cards with one, each with what is in it', () => {
  const known = [{ ...RECORDS.people[0], id: 'a', name: 'Гоблин 2', char: 'gob', session: 3, met: '', who: '', notes: 'Хромает' }, { ...RECORDS.people[0], id: 'b', name: 'Гоблин 2', char: 'gob', session: 4, met: '', who: '', notes: '' }];
  const b = owner({ ...RECORDS, people: known }, {
    chars: [sheet('yuli', 'Юлий', { ...defaultSheetV2('Аня'), records: { ...RECORDS, people: known } }), card('gob', 'Гоблин')],
    tokens: [token('t-yuli', 'yuli'), token('t1', 'gob')],
  });
  b.table.records.write('t1');
  dom.flush();
  assert.deepEqual([...b.hud.querySelectorAll('.rec-which button')].map((x) => text(x.querySelector('small'))), ['Сессия 3. Хромает', 'Сессия 4']);
});

test('the GM’s N writes «только мне» by default and the toast names who reads; picking «ведущему» names the owner', async () => {
  const b = gmBench();
  b.store.select('t-yuli');
  b.app.key('KeyN');
  dom.flush();
  const box = quickBox(b);
  assert.deepEqual(box.querySelectorAll('.rec-pick button').map(text), ['только мне', 'ведущему', 'партии']);
  assert.equal(box.querySelector('.rec-pick button[aria-pressed="true"]').textContent.trim(), 'только мне');
  type(box.querySelector('input'), 'двойной агент');
  press(box.querySelector('input'), 'Enter');
  await settle();
  const [add] = ops(b);
  assert.equal(add.item.vis, 'me');
  assert.equal(b.toasts.at(-1), 'Записано в дневник «Юлий», сессия 5 — видит только ведущий');
  b.app.key('KeyN');
  dom.flush();
  click(byText(quickBox(b), '.rec-pick button', 'ведущему'));
  type(quickBox(b).querySelector('input'), 'для Ани');
  press(quickBox(b).querySelector('input'), 'Enter');
  await settle();
  assert.equal(ops(b).at(-2).item.vis, 'gm');
  assert.equal(b.toasts.at(-1), 'Записано в дневник «Юлий», сессия 5 — видят ведущий и владелец (Аня)');
  // «Записать» takes the same pick and says it
  b.table.records.write('t-meg');
  assert.equal(b.toasts.at(-1), 'Карточка «Мирра» записана — видят ведущий и владелец (Аня)');
});

test('another player’s character is not a subject: the tab says so and N writes nothing', () => {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.connect(snapshot({ chars: [card('kei', 'Кэй', { bio: [], records: RECORDS })], tokens: [token('t-kei', 'kei')] }));
  openRec(b);
  assert.ok(text(pane(b)).includes('Записи появятся'), text(pane(b)));
  b.app.key('KeyN');
  dom.flush();
  assert.equal(quickBox(b).hidden, true);
  assert.equal(b.toasts.at(-1), 'Быстрая запись: нет персонажа, в чей дневник писать');
});

test('an item with an attack or an ability has «на панель» on that line; the panel gets the attack or the item\'s ability', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gun = { id: 'i3', name: 'Пистолет', qty: 1, where: 'hands', worn: false, note: '', bonuses: [], counter: null, by: 'аня', ability: null,
    attack: { name: 'Пистолет', stat: 1, prof: true, hit: 0, damage: '1d10+2', range: '15 м', note: '' } };
  const dagger = { id: 'i4', name: 'Проклятый кинжал', qty: 1, where: 'hands', worn: false, note: '', bonuses: [], counter: null, by: 'аня', attack: null, ability: 'cut' };
  const cut = { view: 'public', rev: 1, id: 'cut', name: 'Рассечение', icon: { glyph: '斬', color: '#e04040' }, description: '', cost: '', range: null, target: { kind: 'self' } };
  const b = owner({ ...RECORDS, inventory: { ...RECORDS.inventory, items: [...RECORDS.inventory.items, gun, dagger] } }, { abilities: [cut] });
  openRec(b);
  click(sectionButton(b, 'Инвентарь'));
  dom.flush();
  const [vest, , gunRow, daggerRow] = items(b);
  for (const row of [vest, gunRow, daggerRow]) click(row.querySelector('.rec-t'));
  dom.flush();
  const rows = items(b);
  assert.equal(byText(rows[0], 'button', 'на панель'), null, 'a vest has nothing to put on the panel');
  click(byText(rows[2], 'button', 'на панель'));
  assert.ok(text(rows[3]).includes('Рассечение'), 'the item\'s ability is named');
  click(byText(rows[3], 'button', 'на панель'));
  dom.flush();
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(ops(b).filter((op) => op.op === 'cell').map((op) => op.cell), [{ kind: 'attack', id: 'i3' }, { kind: 'item', id: 'i4' }]);
});

test('the attack of an item rolls from its card: a phone has no cells to roll it from', async (t) => {
  const was = globalThis.matchMedia;
  t.after(() => { globalThis.matchMedia = was; });
  globalThis.matchMedia = () => ({ matches: true, media: '', addEventListener() {}, removeEventListener() {} });
  const gun = { id: 'i3', name: 'Пистолет', qty: 1, where: 'hands', worn: false, note: '', bonuses: [], counter: null, by: 'аня', ability: null,
    attack: { name: 'Выстрел', stat: 1, prof: true, hit: 1, damage: '1d10+2', range: '15 м', note: '' } };
  const records = { ...RECORDS, inventory: { ...RECORDS.inventory, items: [gun] } };
  // a bonus to every hit counts for the item too
  const features = [{ id: 'f1', name: 'Меткость', source: 'feat', when: 'passive', text: '', counter: null, bonuses: [{ to: 'hit', ref: null, n: 2, stat: null }] }];
  const b = owner(records);
  b.delta({ chars: [sheet('yuli', 'Юлий', { ...defaultSheetV2('Аня'), rev: 9, records, calc: sheetCalc({ ...defaultCharacter('yuli', 'pc', 'Юлий', 'Аня', { color: '#888888', portrait: null }), features, records }, () => true) })] });
  b.socket.answer('roll', () => ({ ok: true }));
  openRec(b);
  click(sectionButton(b, 'Инвентарь'));
  dom.flush();
  click(items(b)[0].querySelector('.rec-t'));
  dom.flush();
  const [hit, damage] = items(b)[0].querySelectorAll('.rec-roll');
  assert.equal(text(hit), 'Выстрел +5');
  assert.equal(text(damage), 'урон 1d10+2');
  click(hit);
  await settle();
  click(damage);
  await settle();
  assert.deepEqual(b.socket.requests('roll').map((r) => r.from), [{ kind: 'attack', ref: 'item.i3' }, { kind: 'damage', ref: 'item.i3' }]);
  assert.equal(b.socket.requests('roll')[0].formula, '1d20+5', 'the journal gets the number of the card');
  click(byText(items(b)[0], 'button', 'на панель'));
  dom.flush();
  assert.match(b.toasts.at(-1), /ячейка 1\. Ячейки видны на компьютере и планшете$/);
});

test('a worn item put in the bag is not called worn, and «надеть» there puts it on the body; the player gives it bonuses, but not in a locked sheet', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const [vest] = RECORDS.inventory.items;
  const page = (settings) => {
    const b = owner({ ...RECORDS, inventory: { ...RECORDS.inventory, items: [{ ...vest, where: 'bag', bonuses: [{ to: 'defense', ref: null, n: 2, stat: null }] }] } }, settings ? { settings } : {});
    openRec(b);
    click(sectionButton(b, 'Инвентарь'));
    dom.flush();
    click(items(b)[0].querySelector('.rec-t'));
    dom.flush();
    return b;
  };
  const b = page();
  assert.match(text(items(b)[0].querySelector('.rec-t')), /в сумке/);
  assert.doesNotMatch(text(items(b)[0].querySelector('.rec-t')), /надет/);
  click(byText(items(b)[0], 'button', 'надеть'));
  const value = items(b)[0].querySelector('input[aria-label="Значение бонуса"]');
  value.value = '3';
  value.dispatchEvent(new FakeEvent('change', { bubbles: true }));
  click(byText(items(b)[0], 'button', '+ бонус'));
  t.mock.timers.tick(150);
  await settle();
  const set = Object.assign({}, ...ops(b).filter((op) => op.list === 'items').map((op) => op.set));
  assert.equal(set.worn, true);
  assert.equal(set.where, 'body');
  assert.deepEqual(set.bonuses, [{ to: 'defense', ref: null, n: 3, stat: null }, { to: 'defense', ref: null, n: 1, stat: null }]);
  dom.reset();
  const locked = page({ lockSheets: true });
  assert.equal(items(locked)[0].querySelector('input[aria-label="Значение бонуса"]'), null);
  assert.match(text(items(locked)[0]), /Даёт, пока надет или в руках:\s*Защита \+2/);
  assert.ok(byText(items(locked)[0], 'button', 'надеть'), 'an item is still put on');
});

test('a long entry of the diary shows its beginning until «Показать целиком»; a short one, an open one and a found one are whole', () => {
  const line = 'Шли вдоль реки до самого моста и там увидели огонь. ';
  const quick = Array.from({ length: 12 }, (_, i) => ({ at: i * 60_000, text: `Строка ${i}` }));
  const b = owner({ ...RECORDS, diary: Array.from({ length: 12 }, (_, i) => ({ ...RECORDS.diary[0], id: `dd${i}`, session: i + 1, vis: 'me', by: 'аня', title: '', text: i === 2 ? 'Коротко' : line.repeat(20), quick: i === 1 ? quick : [] })) });
  openRec(b);
  click(sectionButton(b, 'Дневник'));
  dom.flush();
  // newest first: session 12 at the top
  const entry = (session) => items(b)[12 - session];
  const whole = (session) => byText(entry(session), 'button', 'Показать целиком');
  assert.ok(entry(1).querySelector('.rec-text').className.includes('rec-start'));
  assert.equal(whole(3), null);
  assert.equal(entry(3).querySelector('.rec-start'), null);
  assert.equal(entry(2).querySelectorAll('.rec-q').length, 3);
  click(whole(2));
  dom.flush();
  assert.equal(entry(2).querySelectorAll('.rec-q').length, 12);
  assert.equal(entry(2).querySelector('.rec-start'), null);
  assert.ok(entry(1).querySelector('.rec-start'), 'each by itself');
  click(byText(entry(2), 'button', 'Свернуть'));
  dom.flush();
  assert.equal(entry(2).querySelectorAll('.rec-q').length, 3);
  click(entry(1).querySelector('.rec-t'));
  dom.flush();
  assert.equal(entry(1).querySelector('textarea').value, line.repeat(20));
  assert.equal(whole(1), null);
  type(pane(b).querySelector('.rec-find input'), 'строка 11');
  dom.flush();
  assert.equal(items(b).length, 1);
  assert.equal(items(b)[0].querySelectorAll('.rec-q').length, 12, 'what was found is seen');
});

// ── «Передать» ──

const thing = (id, name, o = {}) => ({ id, name, qty: 1, where: 'bag', worn: false, note: '', bonuses: [], attack: null, ability: null, counter: null, by: 'аня', ...o });
const giver = (list, more = {}) => {
  const inventory = { vis: more.vis ?? {}, items: list };
  const b = owner({ ...RECORDS, inventory }, { chars: [
    sheet('yuli', 'Рин', { ...defaultSheetV2('Аня'), records: { ...RECORDS, inventory } }),
    card('grom', 'Гром', { owner: 'Мио' }), card('free', 'Ничей', { owner: null }), card('goblin', 'гоблин', { kind: 'npc', owner: null }), ...(more.chars ?? []),
  ] });
  openRec(b);
  click(sectionButton(b, 'Инвентарь'));
  dom.flush();
  return b;
};
const openThing = (b, name) => {
  const row = items(b).find((x) => text(x.querySelector('.rec-n')) === name);
  if (!row.querySelector('.rec-more')) click(row.querySelector('.rec-t'));
  dom.flush();
  return items(b).find((x) => text(x.querySelector('.rec-n')) === name);
};
test('«Передать»: to a character of another player, how many of a pile, and a second press that sends it', async () => {
  const b = giver([thing('rope', 'Верёвка', { qty: 3 })], { chars: [card('mio', 'Тень', { owner: 'Катя' })] });
  b.socket.answer('item:give', () => ({ ok: true }));
  click(byText(openThing(b, 'Верёвка'), 'button', 'Передать'));
  dom.flush();
  const box = () => pane(b).querySelector('.rec-give');
  assert.deepEqual(box().querySelectorAll('option').map(text), ['— выберите —', 'Гром (Мио)', 'Тень (Катя)'], 'neither the one nobody plays nor an opponent');
  assert.equal(box().querySelector('.btn.primary').disabled, true);
  choose(box().querySelector('select'), 'grom');
  dom.flush();
  const many = box().querySelector('input');
  for (const [value, off] of [['4', true], ['0', true], ['', true], ['1.5', true], ['2', false]]) {
    many.value = value;
    many.dispatchEvent(new Event('input'));
    dom.flush();
    assert.equal(box().querySelector('.btn.primary').disabled, off, value);
  }
  assert.deepEqual(b.socket.requests('item:give'), []);
  click(byText(box(), 'button', 'Передать: Гром'));
  await settle();
  dom.flush();
  assert.deepEqual(b.socket.requests('item:give'), [{ from: 'yuli', item: 'rope', to: 'grom', qty: 2 }]);
  assert.equal(box(), null);
});

test('a thing with an ability or a counter: the player reads whom to ask, and nothing is sent', () => {
  const b = giver([thing('wand', 'Жезл', { ability: 'spark' })]);
  click(byText(openThing(b, 'Жезл'), 'button', 'Передать'));
  dom.flush();
  const box = pane(b).querySelector('.rec-give');
  assert.match(text(box), /передаёт ведущий: попросите его/);
  assert.equal(box.querySelector('select'), null);
});

test('a receiver whose inventory is open to the party: said before the press; a thing of the GM’s goes by the GM’s choice', () => {
  const vis = (v) => ({ ...RECORDS, inventory: { vis: v, items: [] } });
  const b = giver([thing('rope', 'Верёвка'), thing('key', 'Ключ', { by: '' })], { chars: [card('mio', 'Тень', { owner: 'Катя', records: vis({ катя: 'party' }) })] });
  const says = (name, to) => {
    click(byText(openThing(b, name), 'button', 'Передать'));
    dom.flush();
    const box = pane(b).querySelector('.rec-give');
    choose(box.querySelector('select'), to);
    dom.flush();
    const said = /открыт партии/.test(text(pane(b).querySelector('.rec-give')));
    click(byText(pane(b).querySelector('.rec-give'), 'button', 'Отмена'));
    dom.flush();
    return said;
  };
  assert.deepEqual([says('Верёвка', 'mio'), says('Верёвка', 'grom'), says('Ключ', 'mio')], [true, false, false]);
});

test('a thing the GM reads says before the press that he reads it at the receiver’s too; one kept to himself, that he learns the name', () => {
  for (const [inventory, it, says] of [
    [{ аня: 'gm' }, thing('rope', 'Верёвка'), /увидит и у нового владельца/], [{}, thing('rope', 'Верёвка', { gmReads: true }), /увидит и у нового владельца/],
    [{ аня: 'me' }, thing('rope', 'Верёвка'), /Название и число увидит и ведущий/],
  ]) {
    const b = giver([it], { vis: inventory });
    click(byText(openThing(b, 'Верёвка'), 'button', 'Передать'));
    dom.flush();
    assert.match(text(pane(b).querySelector('.rec-give')), says);
  }
});

test('a thing the GM read before it was given says so to its new owner', () => {
  const b = giver([thing('rope', 'Верёвка', { gmReads: true }), thing('own', 'Своя')]);
  assert.match(text(openThing(b, 'Верёвка')), /видит и ведущий/);
  assert.doesNotMatch(text(openThing(b, 'Своя')), /видит и ведущий/);
});

test('nobody else at the table: no button', () => {
  const b = owner(RECORDS, { chars: [sheet('yuli', 'Рин', { ...defaultSheetV2('Аня'), records: RECORDS }), card('goblin', 'гоблин', { kind: 'npc', owner: null })] });
  openRec(b);
  click(sectionButton(b, 'Инвентарь'));
  dom.flush();
  assert.equal(byText(openThing(b, 'Аптечка'), 'button', 'Передать'), null);
});
