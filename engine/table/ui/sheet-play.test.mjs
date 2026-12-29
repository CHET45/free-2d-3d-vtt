// B3 on the sheet: the conditions in the head («+ состояние» and a chip per condition), the death saves at 0 hit points
// and below, the rests that list what they return and return it only after confirmation.

import { dom, byText, click, text, type } from './fake-html.mjs';
import { card, gm, settle, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

beforeEach(() => dom.reset());

const counter = (id, name, cur, max, reset) => ({ id, name, cur, max, reset, pinned: false });
const COUNTERS = [
  counter('ce', 'Проклятая энергия', 1, 5, 'long'),
  counter('limit', 'Лимит Созидания', 3, 5, 'short'),
  counter('ammo', 'Патроны', 12, 15, 'none'),
];
const V2 = { conditions: [], deathSaves: { ok: 0, fail: 0 }, records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages: [] } };

const drawer = (b) => b.hud.querySelector('.sheet');
const popBox = (b) => b.hud.querySelector('.sh-pop');
const conds = (b) => drawer(b).querySelector('.sheet-row2 .sheet-conds');
/** The chips a person sees: the forms the head keeps out of the flow to measure them (`sheet-out`, A10) are not shown. */
const shownChips = (b) => conds(b).querySelectorAll('.sh-chip').filter((x) => !x.classList.contains('sheet-out'));

function opened(extra = {}, o = {}) {
  localStorage.setItem('dnd3d-char:аня', 'ilya');
  const b = tableBench();
  b.connect(snapshot({ chars: [sheet('ilya', 'Илья', { ...V2, ...extra }), card('akira', 'Акира')], settings: o.settings }));
  b.table.openSheet({ char: 'ilya', token: null });
  dom.flush();
  return b;
}

async function sent(b, t) {
  t.mock.timers.tick(150);
  await settle();
  return b.socket.requests('char:patch').map((r) => r.set);
}

test('the head carries a chip per condition, then «+ состояние»; another player\'s card shows neither', () => {
  const b = opened({ conditions: [{ id: 'poisoned', n: null, rounds: null }, { id: 'exhaustion', n: 2, rounds: null }, { id: 'Горит', n: null, rounds: { left: 1, of: 2 } }] });
  assert.deepEqual(shownChips(b).map(text), ['Отравлен', 'Истощение 2', 'Горит · последний раунд', '+ состояние']);
  b.table.openSheet({ char: 'akira', token: null });
  dom.flush();
  assert.equal(conds(b), null);
});

test('«+ состояние» lists the catalog without the ones on; a press puts one on at once and sends one op', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = opened({ conditions: [{ id: 'poisoned', n: null, rounds: null }] });
  click(byText(conds(b), 'button', '+ состояние'));
  dom.flush();
  const names = popBox(b).querySelectorAll('.cond-pick').map(text);
  assert.equal(names.length, 14);
  assert.ok(!names.includes('Отравлен'));
  click(byText(popBox(b), 'button', 'Сбит с ног'));
  dom.flush();
  assert.equal(popBox(b).hidden, true);
  assert.deepEqual(shownChips(b).map(text), ['Отравлен', 'Сбит с ног', '+ состояние']);
  assert.deepEqual(await sent(b, t), [{ ops: [{ op: 'condition', id: 'prone', set: {} }] }]);
});

test('the game master reads that «Невидим» is a mark and where a figure is hidden; a player reads no such thing', () => {
  const said = (o) => {
    dom.reset();
    const b = tableBench(o.bench);
    b.connect(snapshot(o.snap));
    b.table.openSheet({ char: 'guard', token: null });
    dom.flush();
    click(byText(conds(b), 'button', '+ состояние'));
    dom.flush();
    const title = byText(popBox(b), 'button', 'Невидим').getAttribute('title') ?? '';
    click(byText(popBox(b), 'button', 'Невидим'));
    dom.flush();
    click(byText(conds(b), 'button', 'Невидим'));
    dom.flush();
    return [title, text(popBox(b))].map((x) => /«Скрыть от игроков»/.test(x));
  };
  assert.deepEqual(said({ bench: { role: 'gm', name: '' }, snap: { you: { role: 'gm', name: '' }, chars: [gm('guard', 'Страж', V2)] } }), [true, true]);
  assert.deepEqual(said({ bench: {}, snap: { chars: [sheet('guard', 'Страж', V2)] } }), [false, false]);
});

test('a name typed by hand with rounds goes on as typed; a catalog name typed goes on by its id', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = opened();
  click(byText(conds(b), 'button', '+ состояние'));
  dom.flush();
  type(popBox(b).querySelector('input[aria-label="Своё состояние"]'), 'Горит');
  type(popBox(b).querySelector('input[aria-label="Раундов"]'), '2');
  click(byText(popBox(b), 'button', 'Добавить'));
  dom.flush();
  click(byText(conds(b), 'button', '+ состояние'));
  dom.flush();
  type(popBox(b).querySelector('input[aria-label="Своё состояние"]'), 'ослеплён');
  click(byText(popBox(b), 'button', 'Добавить'));
  dom.flush();
  const ops = (await sent(b, t)).flatMap((s) => s.ops);
  assert.deepEqual(ops, [{ op: 'condition', id: 'Горит', set: { rounds: 2 } }, { op: 'condition', id: 'blinded', set: {} }]);
});

test('the rounds stand over the catalog: a button and a condition put it on for that long; a wrong number puts nothing on', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = opened();
  const rounds = () => popBox(b).querySelector('input[aria-label="Раундов"]');
  const quick = (n) => popBox(b).querySelectorAll('.cond-term').find((x) => text(x) === n);
  click(byText(conds(b), 'button', '+ состояние'));
  dom.flush();
  click(quick('2'));
  assert.equal(rounds().value, '2');
  assert.equal(quick('2').getAttribute('aria-pressed'), 'true');
  click(quick('2'));
  assert.equal(rounds().value, '', 'a second press takes the duration away');
  type(rounds(), 'два');
  click(byText(popBox(b), 'button', 'Ошеломлён'));
  assert.equal(rounds().getAttribute('aria-invalid'), 'true');
  assert.equal(popBox(b).hidden, false);
  click(quick('3'));
  assert.equal(rounds().getAttribute('aria-invalid'), null);
  click(byText(popBox(b), 'button', 'Ошеломлён'));
  dom.flush();
  assert.equal(popBox(b).hidden, true);
  assert.deepEqual(await sent(b, t), [{ ops: [{ op: 'condition', id: 'stunned', set: { rounds: 3 } }] }]);
});

test('a chip opens its condition: the count, the rounds and «Снять»; each sends one op', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = opened({ conditions: [{ id: 'exhaustion', n: 2, rounds: null }] });
  click(byText(conds(b), 'button', 'Истощение 2'));
  dom.flush();
  click(popBox(b).querySelector('button[aria-label="Прибавить"]'));
  dom.flush();
  assert.equal(text(shownChips(b)[0]), 'Истощение 3');
  type(popBox(b).querySelector('input[aria-label="Раундов"]'), '3');
  click(byText(popBox(b), 'button', 'Задать'));
  dom.flush();
  click(byText(conds(b), 'button', 'Истощение 3 · ещё 3 р.'));
  dom.flush();
  click(byText(popBox(b), 'button', 'Снять'));
  dom.flush();
  assert.deepEqual(shownChips(b).map(text), ['+ состояние']);
  const ops = (await sent(b, t)).flatMap((s) => s.ops);
  assert.deepEqual(ops, [
    { op: 'condition', id: 'exhaustion', set: { n: 3 } },
    { op: 'condition', id: 'exhaustion', set: { rounds: 3 } },
    { op: 'condition', id: 'exhaustion', set: null },
  ]);
});

test('death saves show at 0 hit points and below only; a mark sets the count, a press on the last one takes it back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const up = opened({ vitals: { hp: 1, hpMax: 7, hpTemp: 0, counters: [] } });
  assert.equal(drawer(up).querySelector('.sheet-death'), null);
  dom.reset();
  const b = opened({ vitals: { hp: 0, hpMax: 7, hpTemp: 0, counters: [] }, deathSaves: { ok: 1, fail: 0 } });
  const death = () => drawer(b).querySelector('.sheet-row2 .sheet-death');
  assert.ok(death());
  assert.deepEqual(death().querySelectorAll('.death-marks').map((x) => [text(x).trim(), x.querySelectorAll('button').length]), [['успехи', 3], ['провалы', 3]]);
  const ok = () => death().querySelectorAll('button[data-kind="ok"]');
  assert.deepEqual(ok().map((x) => x.getAttribute('aria-pressed')), ['true', 'false', 'false']);
  click(ok()[1]);
  dom.flush();
  assert.deepEqual(ok().map((x) => x.getAttribute('aria-pressed')), ['true', 'true', 'false']);
  click(death().querySelectorAll('button[data-kind="fail"]')[0]);
  dom.flush();
  click(ok()[1]);
  dom.flush();
  const sets = (await sent(b, t)).flatMap((s) => s.ops).map((op) => op.set.deathSaves);
  assert.deepEqual(sets, [{ ok: 2, fail: 0 }, { ok: 2, fail: 1 }, { ok: 1, fail: 1 }]);
});

test('on a screen for fingers the death saves have a line of their own: what to do, the roll, marks to press', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  dom.setMedia('(pointer: coarse)', true);
  t.after(() => dom.setMedia('(pointer: coarse)', false));
  const b = opened({ vitals: { hp: 0, hpMax: 7, hpTemp: 0, counters: [] }, deathSaves: { ok: 0, fail: 2 } });
  assert.equal(drawer(b).querySelector('.sheet-row2 .sheet-death'), null, 'not among the conditions as well');
  const row = drawer(b).querySelector('.sheet-death-row');
  assert.match(text(row), /Спасброски от смерти.*10 и больше — успех.*Успехи.*Провалы/s);
  click(byText(row, 'button', 'Бросить d20'));
  await settle();
  const [spec] = b.socket.requests('roll');
  assert.deepEqual([spec.formula, spec.char, spec.from], ['1d20', 'ilya', { kind: 'free', ref: 'death' }]);
  click(row.querySelectorAll('button[data-kind="fail"]')[2]);
  dom.flush();
  assert.match(text(drawer(b).querySelector('.death-end')), /погиб/);
  assert.equal(byText(drawer(b).querySelector('.sheet-death-row'), 'button', 'Бросить d20') ?? null, null, 'nothing more to roll');
  assert.deepEqual((await sent(b, t)).flatMap((s) => s.ops).map((op) => op.set.deathSaves), [{ ok: 0, fail: 3 }]);
});

test('«Длинный отдых» lists the counters it returns and returns them only after «Вернуть»; hit points stay', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = opened({ vitals: { hp: 4, hpMax: 7, hpTemp: 0, counters: COUNTERS } });
  click(byText(drawer(b), 'button', 'Длинный отдых'));
  dom.flush();
  assert.deepEqual(popBox(b).querySelectorAll('.rest-line').map(text), ['Проклятая энергия 1 → 5', 'Лимит Созидания 3 → 5']);
  assert.match(text(popBox(b)), /Хиты отдых не трогает/);
  assert.deepEqual(await sent(b, t), [], 'nothing before the confirmation');
  click(byText(popBox(b), 'button', 'Вернуть'));
  dom.flush();
  assert.equal(popBox(b).hidden, true);
  assert.deepEqual(b.store.countersOf({ char: 'ilya', token: null }).map((c) => c.cur), [5, 5, 12]);
  assert.equal(b.store.hpOf({ char: 'ilya', token: null }).hp, 4);
  assert.deepEqual(await sent(b, t), [{ ops: [{ op: 'rest', kind: 'long' }] }]);
});

test('a rest with nothing to return says so and sends nothing; «Отмена» sends nothing either', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = opened({ vitals: { hp: 4, hpMax: 7, hpTemp: 0, counters: [counter('ce', 'ПЭ', 5, 5, 'long')] } });
  click(byText(drawer(b), 'button', 'Короткий отдых'));
  dom.flush();
  assert.match(text(popBox(b)), /Нечего возвращать/);
  assert.equal(byText(popBox(b), 'button', 'Вернуть'), null);
  click(byText(drawer(b), 'button', 'Длинный отдых'));
  dom.flush();
  assert.match(text(popBox(b)), /Нечего возвращать/);
  assert.deepEqual(await sent(b, t), []);
});

test('a locked sheet leaves conditions, death saves and rests to the owner; the GM gets them on any sheet', () => {
  const b = opened({ vitals: { hp: 0, hpMax: 7, hpTemp: 0, counters: COUNTERS } }, { settings: { lockSheets: true } });
  assert.ok(byText(conds(b), 'button', '+ состояние'));
  assert.ok(drawer(b).querySelector('.sheet-death button'));
  assert.ok(byText(drawer(b), 'button', 'Длинный отдых'));
  dom.reset();
  const g = tableBench({ role: 'gm', name: '' });
  g.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('guard', 'Страж', { ...V2, vitals: { hp: 3, hpMax: 9, hpTemp: 0, counters: COUNTERS } })] }));
  g.table.openSheet({ char: 'guard', token: null });
  dom.flush();
  assert.ok(byText(g.hud.querySelector('.sheet .sheet-conds'), 'button', '+ состояние'));
  assert.ok(byText(g.hud.querySelector('.sheet'), 'button', 'Короткий отдых'));
});

test("a template figurine's sheet shows that figurine's conditions and death saves, and changes them on the figurine", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const g = tableBench({ role: 'gm', name: '' });
  const own = { hp: 0, hpMax: 9, hpTemp: 0, counters: [] };
  g.connect(snapshot({
    you: { role: 'gm', name: '' },
    chars: [gm('curse', 'Проклятие', { ...V2, unique: false, vitals: { hp: 9, hpMax: 9, hpTemp: 0, counters: [] } })],
    tokens: [
      token('g1', 'curse', { label: 'Проклятие 1', vitals: own, conditions: [{ id: 'prone', n: null, rounds: null }], deathSaves: { ok: 1, fail: 0 } }),
      token('g2', 'curse', { label: 'Проклятие 2', vitals: { ...own, hp: 9 } }),
    ],
  }));
  const head = () => g.hud.querySelector('.sheet .sheet-conds');
  g.table.openSheet({ char: 'curse', token: 'g1' });
  dom.flush();
  assert.deepEqual(head().querySelectorAll('.sheet-cond').map(text), ['Сбит с ног']);
  const ok = () => head().querySelectorAll('button[data-kind="ok"]');
  assert.deepEqual(ok().map((x) => x.getAttribute('aria-pressed')), ['true', 'false', 'false']);
  click(ok()[1]);
  dom.flush();
  assert.deepEqual(ok().map((x) => x.getAttribute('aria-pressed')), ['true', 'true', 'false']);
  click(byText(head(), 'button', '+ состояние'));
  dom.flush();
  click(byText(g.hud.querySelector('.sh-pop'), 'button', 'Отравлен'));
  dom.flush();
  assert.deepEqual(head().querySelectorAll('.sheet-cond').map(text), ['Сбит с ног', 'Отравлен']);
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(g.socket.requests('char:patch'), [], 'the template is untouched');
  const sent = g.socket.requests('token:patch');
  assert.deepEqual(sent.map((r) => r.id), sent.map(() => 'g1'));
  assert.deepEqual(sent.flatMap((r) => r.conditions ?? []), [{ id: 'poisoned', set: {} }]);
  assert.deepEqual(sent.map((r) => r.deathSaves).filter(Boolean), [{ ok: 2, fail: 0 }]);
  // the other figurine: its own, none; standing, no death saves
  g.table.openSheet({ char: 'curse', token: 'g2' });
  dom.flush();
  assert.deepEqual(head().querySelectorAll('.sheet-cond').map(text), []);
  assert.equal(head().querySelector('.sheet-death'), null);
  // the template's own sheet (the defaults of new figurines) carries no conditions
  g.table.openSheet({ char: 'curse', token: null });
  dom.flush();
  assert.equal(head(), null);
});

test('«Задать» with an empty field changes nothing (the duration goes only by «Без срока»); exhaustion goes on at the first degree', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = opened({ conditions: [{ id: 'stunned', n: null, rounds: { left: 1, of: 2, from: null } }] });
  click(byText(conds(b), 'button', 'Ошеломлён'));
  dom.flush();
  const field = popBox(b).querySelector('input[aria-label="Раундов"]');
  click(byText(popBox(b), 'button', 'Задать'));
  dom.flush();
  assert.equal(field.getAttribute('aria-invalid'), 'true');
  assert.equal(popBox(b).hidden, false);
  assert.deepEqual(await sent(b, t), []);
  click(byText(popBox(b), 'button', 'Без срока'));
  dom.flush();
  click(byText(conds(b), 'button', '+ состояние'));
  dom.flush();
  click(byText(popBox(b), 'button', 'Истощение'));
  dom.flush();
  assert.deepEqual(conds(b).querySelectorAll('.sheet-cond').map(text), ['Ошеломлён', 'Истощение 1']);
  const ops = (await sent(b, t)).flatMap((s) => s.ops);
  assert.deepEqual(ops, [{ op: 'condition', id: 'stunned', set: { rounds: null } }, { op: 'condition', id: 'exhaustion', set: { n: 1 } }]);
});

test('three successes read «стабилен», three failures «погиб»; the table does nothing more by itself', () => {
  const ok3 = opened({ vitals: { hp: 0, hpMax: 7, hpTemp: 0, counters: [] }, deathSaves: { ok: 3, fail: 1 } });
  assert.match(text(drawer(ok3).querySelector('.sheet-death')), /стабилен/);
  dom.reset();
  const dead = opened({ vitals: { hp: -2, hpMax: 7, hpTemp: 0, counters: [] }, deathSaves: { ok: 1, fail: 3 } });
  assert.match(text(drawer(dead).querySelector('.sheet-death')), /погиб/);
});
