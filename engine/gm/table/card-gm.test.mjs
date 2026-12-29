// The GM's chip beside the name in the bottom panel: «виден» or «скрыт», a button that hides or shows the figurine.

import { dom, click, press, text, type } from '../../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench, token } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { cutText, gmFigurineRows, gmVitalsChip, vitalsChipState } = await import('./card-gm.ts');

beforeEach(() => dom.reset());

test('a visible figurine says «виден» and hides; a hidden one says «скрыт» and shows; none: no chip', () => {
  assert.deepEqual(vitalsChipState({ id: 't1', hidden: false }), { text: 'виден', title: 'Видна игрокам. Щёлкните, чтобы скрыть', hidden: true });
  assert.deepEqual(vitalsChipState({ id: 't1', hidden: true }), { text: 'скрыт', title: 'Скрыта от игроков. Щёлкните, чтобы показать', hidden: false });
  assert.equal(vitalsChipState(undefined), null);
});

function gmBench(hidden) {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { unique: false })], tokens: [token('g1', 'goblin', { hidden, label: 'Гоблин 1' })] }));
  b.table.slots.vitalsChip = gmVitalsChip(b.table);
  b.table.refresh();
  b.store.select('g1');
  dom.flush();
  return b;
}

const chipOf = (b) => b.hud.querySelector('.sh-vitals .vit-nm .gm-vchip');

test('the chip stands beside the name; one click sends the hide request once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = gmBench(false);
  const chip = chipOf(b);
  assert.equal(text(chip), 'виден');
  click(chip);
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(b.socket.requests('token:patch'), [{ id: 'g1', hidden: true }]);
  assert.match(b.socket.rids('token:patch')[0], /^\S{1,64}$/, 'under a request id, so a repeat is answered once');
  assert.equal(text(chipOf(b)), 'скрыт');
});

test('a hidden figurine\'s chip shows it again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = gmBench(true);
  assert.equal(text(chipOf(b)), 'скрыт');
  click(chipOf(b));
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(b.socket.requests('token:patch'), [{ id: 'g1', hidden: false }]);
});

test('no other GM button is left in the panel: «Убрать» and «Ещё одна» live in the console', () => {
  const b = gmBench(false);
  const labels = b.hud.querySelector('.sh-vitals').querySelectorAll('button').map(text);
  assert.equal(labels.some((l) => /Убрать|Ещё одна|Скрыть|Показать/.test(l)), false);
});

test('«Состояние…» of the menu: a condition with its rounds in three presses; one that is on opens there', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = tableBench({ role: 'gm', name: '' });
  const vitals = { hp: 7, hpMax: 7, hpTemp: 0, counters: [] };
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { unique: false })], tokens: [token('g1', 'goblin', { label: 'Гоблин 1', vitals, conditions: [] })] }));
  b.table.slots.figurineRows = gmFigurineRows(b.table);
  const pop = () => b.hud.querySelector('.sh-pop');
  const press = (label) => {
    click([...pop().querySelectorAll('button')].find((x) => text(x).trim() === label));
    dom.flush();
  };
  const menu = () => {
    b.table.records.figurineMenu('g1', 300, 200);
    dom.flush();
  };
  menu();
  press('Состояние…');
  press('2');
  press('Ошеломлён');
  assert.equal(pop().hidden, true);
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(b.socket.requests('token:patch'), [{ id: 'g1', conditions: [{ id: 'stunned', set: { rounds: 2 } }] }]);
  menu();
  press('Состояние…');
  press('Ошеломлён · ещё 2 р.');
  press('Снять');
  assert.deepEqual(b.store.token('g1').conditions, []);
});

test('«Имя этой фигурки»: Enter or «Назвать» gives it, an empty field brings the character’s name back, the same name asks nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { unique: false }), gm('rin', 'Рин', { kind: 'pc', owner: 'Мио' })], tokens: [token('g1', 'goblin', { label: 'Гоблин 1' }), token('t-rin', 'rin')] }));
  b.table.slots.figurineRows = gmFigurineRows(b.table);
  const pop = () => b.hud.querySelector('.sh-pop');
  b.socket.answer('token:patch', () => ({ ok: true }));
  const field = (id) => {
    b.table.records.figurineMenu(id, 300, 200);
    dom.flush();
    return pop().querySelector('.gm-name-in');
  };
  const sent = async () => {
    t.mock.timers.tick(1000);
    await settle();
    return b.socket.requests('token:patch').length;
  };
  let input = field('g1');
  assert.deepEqual([input.value, input.getAttribute('placeholder')], ['Гоблин 1', 'Гоблин']);
  press(input, 'Enter');
  assert.equal(pop().hidden, true);
  assert.equal(await sent(), 0);
  input = field('g1');
  input.value = '  Одноглазый   гоблин ';
  press(input, 'Enter');
  assert.equal(b.store.nameOf('g1'), 'Одноглазый гоблин');
  await sent();
  assert.deepEqual(b.socket.requests('token:patch').at(-1), { id: 'g1', label: 'Одноглазый гоблин' });
  input = field('g1');
  input.value = ' ';
  click([...pop().querySelectorAll('button')].find((x) => text(x) === 'Назвать'));
  assert.equal(b.store.nameOf('g1'), 'Гоблин');
  await sent();
  assert.deepEqual(b.socket.requests('token:patch').at(-1), { id: 'g1', label: null });
  assert.ok(field('t-rin'), 'a player’s character too, for the GM');
});

test('«Имя этой фигурки» among others of its kind: an empty field gives the number back, and the field says which', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({
    you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { unique: false })],
    tokens: [token('g1', 'goblin'), token('g2', 'goblin', { label: 'Гоблин 2' }), token('g3', 'goblin', { label: 'Главарь' })],
  }));
  b.table.slots.figurineRows = gmFigurineRows(b.table);
  b.socket.answer('token:patch', () => ({ ok: true }));
  const name = async (id, typed) => {
    b.table.records.figurineMenu(id, 300, 200);
    dom.flush();
    const input = b.hud.querySelector('.sh-pop').querySelector('.gm-name-in');
    const said = [input.getAttribute('placeholder'), /вернёт «(.*)»/.exec(input.getAttribute('title'))[1]];
    assert.equal(said[0], said[1]);
    input.value = typed;
    const before = b.socket.requests('token:patch').length;
    press(input, 'Enter');
    t.mock.timers.tick(1000);
    await settle();
    return [said[0], ...b.socket.requests('token:patch').slice(before).map((r) => r.label)];
  };
  assert.deepEqual(await name('g2', ''), ['Гоблин 2'], 'it keeps the number it has');
  assert.deepEqual(await name('g3', ''), ['Гоблин 3', 'Гоблин 3']);
  assert.deepEqual(await name('g3', 'Гоблин'), ['Гоблин 3', null], 'the bare name is typed by hand');
});

test('the empty name of a figurine in sight tells nothing of the hidden ones of its kind, and sends nothing when nothing changed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({
    you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { unique: false })],
    tokens: [token('g0', 'goblin'), token('g1', 'goblin', { label: 'Главарь' }), token('g2', 'goblin', { label: 'Гоблин 2', hidden: true }), token('g3', 'goblin', { label: 'Стрелок', hidden: true })],
  }));
  b.table.slots.figurineRows = gmFigurineRows(b.table);
  b.socket.answer('token:patch', () => ({ ok: true }));
  const empty = async (id) => {
    b.table.records.figurineMenu(id, 300, 200);
    dom.flush();
    const input = b.hud.querySelector('.gm-name-in');
    input.value = '';
    press(input, 'Enter');
    t.mock.timers.tick(1000);
    await settle();
    return [input.getAttribute('placeholder'), b.socket.requests('token:patch').at(-1)?.label];
  };
  b.socket.fire('delta', { tokens: [token('g1', 'goblin', { label: 'Главарь', hidden: true })] });
  dom.flush();
  assert.deepEqual(await empty('g0'), ['Гоблин', undefined]);
  b.socket.fire('delta', { tokens: [token('g1', 'goblin', { label: 'Главарь' })] });
  dom.flush();
  assert.deepEqual(await empty('g1'), ['Гоблин 2', 'Гоблин 2'], 'one in sight, and the number of the hidden one is not stepped over');
  assert.deepEqual(await empty('g3'), ['Гоблин 3', 'Гоблин 3'], 'a hidden one is numbered after all of them');
});

test('a name too long is cut between the signs, never through an emoji', (t) => {
  assert.equal(cutText('я'.repeat(41), 40), 'я'.repeat(40));
  assert.equal(cutText(`${'я'.repeat(39)}\u{1f642}`, 40), 'я'.repeat(39));
  assert.equal(cutText(`${'я'.repeat(38)}\u{1f642}`, 40), `${'я'.repeat(38)}\u{1f642}`);
  const family = '\u{1f468}\u{200d}\u{1f469}\u{200d}\u{1f467}';
  assert.equal(cutText(`${'я'.repeat(35)}${family}`, 40), 'я'.repeat(35));
  // Firefox before 125; not `t.mock.property`, which Node 22 has not
  const own = Object.getOwnPropertyDescriptor(Intl, 'Segmenter');
  t.after(() => Object.defineProperty(Intl, 'Segmenter', own));
  Object.defineProperty(Intl, 'Segmenter', { ...own, value: undefined });
  assert.equal(cutText(`${'я'.repeat(39)}\u{1f642}`, 40), 'я'.repeat(39));
});

test('the field of the name cuts what is typed or pasted over its length at once', () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { unique: false })], tokens: [token('g1', 'goblin')] }));
  b.table.slots.figurineRows = gmFigurineRows(b.table);
  b.table.records.figurineMenu('g1', 300, 200);
  dom.flush();
  const input = b.hud.querySelector('.gm-name-in');
  type(input, `${'я'.repeat(39)}\u{1f642}`);
  assert.equal(input.value, 'я'.repeat(39));
});

test('damage and healing stand in the menu of one figurine, temporary hit points first; a wrong number is said, one without hit points has no row', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = tableBench({ role: 'gm', name: '' });
  const vitals = { hp: 7, hpMax: 9, hpTemp: 2, counters: [] };
  b.connect(snapshot({
    you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { unique: false }), gm('post', 'Столб', { unique: false })],
    tokens: [token('g1', 'goblin', { vitals, conditions: [] }), token('g2', 'goblin', { vitals, conditions: [] }), token('p1', 'post', { vitals: { ...vitals, hp: 0, hpMax: 0 }, conditions: [] })],
  }));
  b.table.slots.figurineRows = gmFigurineRows(b.table);
  const pop = () => b.hud.querySelector('.sh-pop');
  const menu = (id) => {
    b.table.records.figurineMenu(id, 300, 200);
    dom.flush();
    return pop().querySelector('.hpop-in');
  };
  const press = (label) => {
    click([...pop().querySelectorAll('button')].find((x) => text(x).trim() === label));
    dom.flush();
  };
  let input = menu('g1');
  press('Нанести урон');
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(pop().hidden, false);
  input.value = '5';
  press('Нанести урон');
  assert.equal(pop().hidden, true);
  assert.deepEqual([b.store.token('g1').vitals.hp, b.store.token('g1').vitals.hpTemp, b.store.token('g2').vitals.hp], [4, 0, 7]);
  input = menu('g1');
  input.value = '20';
  press('Вылечить');
  assert.equal(b.store.token('g1').vitals.hp, 9, 'no more than the most');
  assert.equal(menu('p1') ?? null, null);
});

test('«Показать хиты игрокам» of the menu and back; no such row for a character of a player', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = tableBench({ role: 'gm', name: '' });
  const vitals = { hp: 7, hpMax: 7, hpTemp: 0, counters: [] };
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { unique: false }), gm('rin', 'Рин', { kind: 'pc', owner: 'Мио' })],
    tokens: [token('g1', 'goblin', { label: 'Гоблин 1', vitals }), token('t-rin', 'rin'), token('g2', 'goblin', { vitals: { ...vitals, hp: 0, hpMax: 0 } })] }));
  b.table.slots.figurineRows = gmFigurineRows(b.table);
  const row = (id, label) => {
    b.table.records.figurineMenu(id, 300, 200);
    dom.flush();
    return [...b.hud.querySelectorAll('.sh-pop [role="menuitem"]')].find((x) => text(x).includes(label));
  };
  const asked = async () => {
    t.mock.timers.tick(150);
    await settle();
    return b.socket.requests('token:patch');
  };
  assert.equal(row('t-rin', 'хиты игрокам'), undefined);
  assert.equal(row('g2', 'хиты игрокам'), undefined, 'nothing to show without hit points');
  click(row('g1', 'Показать хиты игрокам'));
  assert.deepEqual(await asked(), [{ id: 'g1', openHp: true }]);
  assert.equal(b.store.token('g1').openHp, true);
  click(row('g1', 'Не показывать хиты игрокам'));
  assert.equal('openHp' in b.store.token('g1'), false);
});

test('figurines of one sheet: the menu of each says what the numbers of them all do', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = tableBench({ role: 'gm', name: '' });
  const vitals = { hp: 7, hpMax: 7, hpTemp: 0, counters: [] };
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('boss', 'Вожак', { vitals })],
    tokens: [token('b1', 'boss', { openHp: true, vitals: null }), token('b2', 'boss', { vitals: null })] }));
  b.table.slots.figurineRows = gmFigurineRows(b.table);
  b.table.records.figurineMenu('b2', 300, 200);
  dom.flush();
  const row = [...b.hud.querySelectorAll('.sh-pop [role="menuitem"]')].find((x) => text(x).includes('хиты игрокам'));
  assert.equal(text(row), 'Не показывать хиты игрокам');
  assert.match(row.getAttribute('title'), /^Лист у этих фигурок общий/);
  click(row);
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(b.socket.requests('token:patch'), [{ id: 'b2', openHp: false }]);
});

test('the menu of a figurine opens its sheet, hides it, and takes it off the scene when asked twice', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = gmBench(false);
  b.table.slots.figurineRows = gmFigurineRows(b.table);
  const row = (label) => [...b.hud.querySelectorAll('.sh-pop [role="menuitem"]')].find((x) => text(x).includes(label));
  const menu = () => {
    b.table.records.figurineMenu('g1', 300, 200);
    dom.flush();
  };
  menu();
  assert.ok(row('Открыть лист') && row('Записать'));
  click(row('Скрыть от игроков'));
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(b.socket.requests('token:patch'), [{ id: 'g1', hidden: true }]);
  assert.equal(b.hud.querySelector('.sh-pop').hidden, true);
  menu();
  assert.ok(row('Показать игрокам'));
  click(row('Убрать со сцены'));
  assert.equal(b.socket.requests('token:remove').length, 0);
  // another menu asks anew
  menu();
  click(row('Убрать со сцены'));
  click(row('Точно убрать?'));
  await settle();
  assert.deepEqual(b.socket.requests('token:remove'), [{ ids: ['g1'] }]);
});

test('a figurine under a name of its own says when another one of its character gives the real name away', () => {
  const warned = (tokens, id) => {
    const b = tableBench({ role: 'gm', name: '' });
    b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { unique: false }), gm('rin', 'Рин', { kind: 'pc', owner: 'Мио' })], tokens }));
    b.table.slots.figurineRows = gmFigurineRows(b.table);
    b.table.records.figurineMenu(id, 300, 200);
    dom.flush();
    return b.hud.querySelector('.sh-pop').querySelector('.gm-name-open')?.textContent ?? null;
  };
  const TEXT = 'У этого персонажа есть фигурка без подписи: игроки видят настоящее имя';
  assert.equal(warned([token('g1', 'goblin'), token('g3', 'goblin', { label: 'Главарь' })], 'g3'), TEXT);
  assert.equal(warned([token('g2', 'goblin', { label: 'Гоблин 2' }), token('g3', 'goblin', { label: 'Главарь' })], 'g3'), TEXT, 'a number after the name tells it too');
  assert.equal(warned([token('g1', 'goblin'), token('g3', 'goblin', { label: 'Главарь' })], 'g1'), null, 'only under the name that hides');
  assert.equal(warned([token('g1', 'goblin', { hidden: true }), token('g3', 'goblin', { label: 'Главарь' })], 'g3'), null, 'a hidden one tells the players nothing');
  assert.equal(warned([token('g3', 'goblin', { label: 'Главарь' }), token('g4', 'goblin', { label: 'Тень' })], 'g3'), null);
  assert.equal(warned([token('r1', 'rin'), token('r2', 'rin', { label: 'Тень' })], 'r2'), null, 'the card of a player\u2019s character is public anyway');
});
