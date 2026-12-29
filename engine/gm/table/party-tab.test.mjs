// The console's section «Партия» (the approved mockup's #g-party; spec «Экран ведущего»): a row per
// player character — character and player, hit points with «−» and «+», Защита, passive Perception, cursed energy — then
// the players with no character; the names fly to the figurine and open the sheet. Players act freely (owner, 18
// November): no column of who may act, no permission out of turn.

import { dom, click, text, type } from '../../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench, token } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { mountPartyTab, partyLines, partyRows } from './party-tab.ts';

beforeEach(() => dom.reset());

function tab() {
  const body = document.createElement('div');
  document.body.appendChild(body);
  const shown = [];
  const hidden = [];
  return { id: 'party', body, setBadge() {}, onShow: (fn) => shown.push(fn), onHide: (fn) => hidden.push(fn), show: () => shown.forEach((fn) => fn()) };
}

const num = (value) => ({ value, parts: [], override: null });
// the whole shape the server sends (shared/sheet-calc.ts SheetCalc): the sheet tab reads every part of it
const calc = (defense, passive) => ({ mods: [0, 0, 0, 0, 0, 0], prof: num(2), saves: [0, 1, 2, 3, 4, 5].map(() => num(0)), skills: {}, custom: {}, initiative: num(0), passive: num(passive), ceDc: num(10), ceAttack: num(2), defense: num(defense), hits: {} });
// the fields of a v2 sheet the sheet tab reads beside calc
const v2 = { customSkills: [], saves: [0, 0, 0, 0, 0, 0], skills: {}, attacks: [], features: [], items: [], conditions: [], deathSaves: { ok: 0, fail: 0 } };
const ce = (cur, max) => ({ id: 'proklyataya-energiya', name: 'Проклятая энергия', cur, max, reset: 'long', pinned: true });
const vit = (hp, hpMax, counters = []) => ({ hp, hpMax, hpTemp: 0, counters });

function chars() {
  return [
    gm('akira', 'Акира', { kind: 'pc', owner: 'Baz', vitals: vit(10, 10, [ce(3, 5)]), calc: calc(13, 12), ...v2 }),
    gm('ilya', 'Илья Дружинин', { kind: 'pc', owner: 'Moonbeam', vitals: vit(7, 7, [ce(5, 5)]), calc: calc(13, 15), ...v2 }),
    gm('yuna', 'Юна', { kind: 'pc', owner: 'l1nden', vitals: vit(5, 10, [ce(2, 4)]), calc: calc(11, 10), ...v2 }),
    gm('free', 'Свободный', { kind: 'pc', owner: null, vitals: vit(8, 8) }),
    gm('guard', 'Страж'),
  ];
}

function bench(settings = {}, o = {}) {
  const b = tableBench({ role: 'gm', name: '' });
  const snap = snapshot({
    you: { role: 'gm', name: '' },
    settings,
    chars: o.chars ?? chars(),
    tokens: [token('t-akira', 'akira', { p: [3, 0, 3] }), token('t-ilya', 'ilya'), token('t-guard', 'guard')],
  });
  snap.roster = o.roster ?? [{ name: 'Baz', screens: 1 }, { name: 'Moonbeam', screens: 1 }, { name: 'Юки', screens: 2 }];
  if (o.turn) snap.table.turn = o.turn;
  b.connect(snap);
  const t = tab();
  mountPartyTab(t, b.table);
  t.show();
  dom.flush();
  return { ...b, t, rows: () => [...t.body.querySelectorAll('tr.pt-row')] };
}

const cells = (row) => row.querySelectorAll('td').map(text);
const rowOf = (b, char) => b.rows().find((r) => r.dataset.char === char);

test('the table: Персонаж, Хиты, Защ., Воспр., ПЭ; nothing of who may act', () => {
  const b = bench();
  assert.deepEqual(b.t.body.querySelectorAll('th').map(text), ['Персонаж', 'Хиты', 'Защ.', 'Воспр.', 'ПЭ']);
  assert.match(text(b.t.body.querySelector('.pt-note')), /Игроки действуют свободно/);
  assert.equal(b.t.body.querySelector('.pt-act'), null);
});

test('the order of turns is begun from here, and the words follow it', async () => {
  const b = bench();
  const block = () => b.t.body.querySelector('.pt-turns');
  assert.match(text(block()), /Начинается бой\? Включите порядок ходов/);
  click(block().querySelector('button'));
  await settle();
  assert.deepEqual(b.socket.requests('turn:set'), [{ op: { kind: 'queue', on: true } }]);
  b.delta({ turn: { round: 1, queue: { list: [], at: null } } });
  dom.flush();
  assert.match(text(block()), /Бой идёт по порядку ходов/);
  assert.equal(b.t.body.querySelector('.pt-note'), null, '«Следующий раунд» of the note is not on the bar now');
  const offer = block().querySelector('.turn-join');
  assert.match(text(offer), /Добавить нескрытых и бросить инициативу/);
  click(offer);
  await settle();
  const { op } = b.socket.requests('turn:set').at(-1);
  assert.equal(op.kind, 'join');
  assert.equal(op.roll, true);
  assert.equal(op.tokens.some((id) => b.store.token(id).hidden), false);
  b.delta({ turn: { round: 1, queue: { list: op.tokens.map((token) => ({ token, init: 9 })), at: null } } });
  dom.flush();
  assert.equal(block().querySelector('button'), null);
});

test('a GM who tries a fight alone, with no player\'s character, finds the order of turns here too', async () => {
  const b = bench({}, { chars: [gm('guard', 'Страж')], roster: [] });
  assert.match(text(b.t.body), /Игроков пока нет/);
  click(b.t.body.querySelector('.pt-turns button'));
  await settle();
  assert.deepEqual(b.socket.requests('turn:set').at(-1).op, { kind: 'queue', on: true });
  b.delta({ turn: { round: 1, queue: { list: [], at: null } } });
  dom.flush();
  assert.equal(text(b.t.body.querySelector('.pt-turns .turn-join')), 'Добавить нескрытых и бросить инициативу');
});

test('every player character has a row with its numbers: the player and whether online, hit points, Защита, Восприятие, ПЭ', () => {
  const b = bench();
  assert.deepEqual(b.rows().map((r) => r.dataset.char ?? `игрок ${r.dataset.name}`), ['akira', 'ilya', 'free', 'yuna', 'игрок Юки']);
  assert.deepEqual(cells(rowOf(b, 'ilya')).slice(0, 5), ['Илья ДружининMoonbeam · на связи', '− 7 / 7 +', '13', '15', '5/5']);
  assert.deepEqual(cells(rowOf(b, 'yuna')).slice(0, 5), ['Юнаl1nden · не в сети', '− 5 / 10 +', '11', '10', '2/4']);
  assert.equal(text(rowOf(b, 'free').querySelector('.pt-who')), 'без игрока');
  assert.equal(rowOf(b, 'free').querySelectorAll('td')[4].textContent, '—', 'no counter of cursed energy');
  assert.equal(rowOf(b, 'yuna').querySelector('.pt-mini i').getAttribute('style'), 'width:50.0%');
  assert.deepEqual(partyLines(b.store).map((l) => [l.name, l.defense, l.passive, l.ce]), [
    ['Акира', 13, 12, '3/5'], ['Илья Дружинин', 13, 15, '5/5'], ['Свободный', 12, null, null], ['Юна', 11, 10, '2/4'], ['Юки', null, null, null],
  ]);
});

test('a ready character given to a player is in the party like one made for him, a template with nobody is not', () => {
  const given = gm('guard', 'Страж', { owner: 'Юки', vitals: vit(11, 11), calc: calc(16, 12), ...v2 });
  const b = bench({}, { chars: [...chars().filter((c) => c.id !== 'guard'), given, gm('wolf', 'Волк')] });
  assert.deepEqual(b.rows().map((r) => r.dataset.char ?? `игрок ${r.dataset.name}`), ['akira', 'ilya', 'free', 'guard', 'yuna']);
  assert.deepEqual(cells(rowOf(b, 'guard')).slice(0, 4), ['СтражЮки · на связи', '− 11 / 11 +', '16', '12']);
  // Юки has a character now: no row of a player with none
  assert.deepEqual(partyRows(b.store).find((r) => r.name === 'Юки').chars, [{ id: 'guard', name: 'Страж', token: 't-guard' }]);
});

test('a table without cursed energy has no column for it', () => {
  const plain = chars().map((c) => ({ ...c, vitals: { ...c.vitals, counters: [] } }));
  assert.deepEqual([...bench({}, { chars: plain }).t.body.querySelectorAll('th')].map(text), ['Персонаж', 'Хиты', 'Защ.', 'Воспр.']);
});

test('the column «ПЭ» follows a renamed counter by its resource id', () => {
  const list = chars();
  list[0] = gm('akira', 'Акира', { kind: 'pc', owner: 'Baz', vitals: vit(10, 10, [{ ...ce(3, 5), name: 'Запас', resource: 'cursed-energy' }]), calc: calc(13, 12), ...v2 });
  const b = bench({}, { chars: list });
  assert.equal(partyLines(b.store).find((l) => l.char === 'akira')?.ce, '3/5');
  assert.equal(cells(rowOf(b, 'akira'))[4], '3/5');
});

test('«−» and «+» change the hit points by one, by five with Shift, within zero and the maximum', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = bench();
  const minus = () => rowOf(b, 'yuna').querySelector('button[aria-label="Убавить хиты: Юна"]');
  click(minus());
  dom.flush();
  assert.equal(text(rowOf(b, 'yuna').querySelector('.pt-mini span')), '4 / 10');
  click(rowOf(b, 'yuna').querySelector('button[aria-label="Прибавить хиты: Юна"]'), { shiftKey: true });
  dom.flush();
  assert.equal(text(rowOf(b, 'yuna').querySelector('.pt-mini span')), '9 / 10');
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(b.socket.requests('char:patch').at(-1), { id: 'yuna', set: { vitals: { hp: 9, was: { hp: 5 } } } });
});

test('a press on the numbers opens the window of the bottom panel: 17 of damage in one go, temporary points first', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const list = chars();
  list[2] = gm('yuna', 'Юна', { kind: 'pc', owner: 'l1nden', vitals: { ...vit(20, 30), hpTemp: 5 }, calc: calc(11, 10), ...v2 });
  const b = bench({}, { chars: list });
  const hp = () => rowOf(b, 'yuna').querySelector('.pt-hp');
  assert.match(hp().getAttribute('title'), /Временных хитов: 5/);
  click(hp());
  dom.flush();
  const pop = b.hud.querySelector('.sh-pop');
  type(pop.querySelector('.hpop-in'), '17');
  click(pop.querySelectorAll('button').find((x) => text(x) === 'Нанести урон'));
  dom.flush();
  assert.equal(pop.hidden, true);
  assert.equal(text(hp()), '8 / 30');
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(b.socket.requests('char:patch').at(-1), { id: 'yuna', set: { vitals: { hp: 8, hpTemp: 0, was: { hp: 20, hpTemp: 5 } } } });
  click(hp());
  assert.equal(pop.hidden, false);
  click(hp());
  assert.equal(pop.hidden, true, 'a second press closes it');
});

test('one row per player for those without a character: names on the line, one row per name key', () => {
  const b = bench();
  assert.deepEqual(partyRows(b.store).map((r) => [r.name, r.online, r.chars.map((c) => c.name)]), [
    ['Юки', true, []],
    ['Baz', true, ['Акира']],
    ['l1nden', false, ['Юна']],
    ['Moonbeam', true, ['Илья Дружинин']],
  ]);
  assert.deepEqual(b.rows().filter((r) => !r.dataset.char).map((r) => r.dataset.name), ['Юки']);
});

test('a character\'s name opens its sheet and flies to its figurine; one without a figurine opens the sheet only', () => {
  const b = bench();
  const sheets = [];
  b.table.openSheet = (t, o) => sheets.push([t, o]);
  click(rowOf(b, 'akira').querySelector('.pt-char'));
  assert.equal(b.store.selection(), 't-akira');
  assert.equal(b.app.flights.length, 1);
  assert.deepEqual(sheets, [[{ char: 'akira', token: 't-akira' }, undefined]]);
  click(rowOf(b, 'yuna').querySelector('.pt-char'));
  assert.deepEqual(sheets.at(-1), [{ char: 'yuna', token: null }, undefined]);
  assert.equal(b.store.selection(), 't-akira', 'no figurine: the selection stays');
  assert.equal(b.app.flights.length, 1);
});

test('a character at 0 hit points: the marks of the death saves stand under the name, the third failure is said once', () => {
  const at0 = (fail) => gm('akira', 'Акира', { kind: 'pc', owner: 'Baz', vitals: vit(0, 10), calc: calc(13, 12), ...v2, deathSaves: { ok: 1, fail } });
  const b = bench({}, { chars: [at0(2), gm('yuna', 'Юна', { kind: 'pc', owner: 'l1nden', vitals: vit(5, 10), calc: calc(11, 10), ...v2 })] });
  const said = [];
  b.table.toast = (m) => said.push(m);
  assert.equal(text(rowOf(b, 'akira').querySelector('.pt-death')), 'Спасброски от смерти: успехи 1, провалы 2');
  assert.equal(rowOf(b, 'yuna').querySelector('.pt-death'), null);
  const patch = (fail) => { b.socket.fire('delta', { chars: [at0(fail)] }); dom.flush(); };
  patch(3);
  assert.equal(text(rowOf(b, 'akira').querySelector('.pt-dead')), 'Спасброски от смерти: успехи 1, провалы 3 · погиб');
  patch(3);
  assert.deepEqual(said, ['Акира: третий провал спасброска от смерти']);
});

test('the third success of the death saves is said once: the character is stable', () => {
  const at0 = (ok) => gm('akira', 'Акира', { kind: 'pc', owner: 'Baz', vitals: vit(0, 10), calc: calc(13, 12), ...v2, deathSaves: { ok, fail: 1 } });
  const b = bench({}, { chars: [at0(2)] });
  const said = [];
  b.table.toast = (m) => said.push(m);
  for (const ok of [3, 3]) {
    b.socket.fire('delta', { chars: [at0(ok)] });
    dom.flush();
  }
  assert.deepEqual(said, ['Акира: третий успех, стабилен']);
});

test('on the real page a name in «Партия» shows that character in the sheet tab', () => {
  const b = bench();
  click(rowOf(b, 'yuna').querySelector('.pt-char'));
  dom.flush();
  assert.equal(b.app.ctx.ui.shell.dock.current(), 'sheet');
  assert.equal(b.hud.querySelector('.sheet .sheet-name').textContent.trim(), 'Юна');
});
