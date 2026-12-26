// The left part of the bottom panel (rebuild plan, Task 5): avatar, name, the grid of bars, the chips; the read-only
// shape; the phone pill that moved here from the old card.

import { dom, click, press, text } from './fake-html.mjs';
import { card, gm, settle, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { html } from 'lit-html';

const { mountVitals } = await import('./vitals.ts');

beforeEach(() => dom.reset());

const { PHONE } = await import('../../shell/phone.ts');
const vitOf = (root) => root.querySelector('.sh-vitals .vit') ?? root.querySelector('.vit');
const popOf = (b) => {
  const box = b.hud.querySelector('.sh-pop');
  return box && !box.hidden ? box : null;
};
const ilyaCounters = [
  { id: 'ce', name: 'Проклятая энергия', cur: 3, max: 5 },
  { id: 'luck', name: 'Удача', cur: 1, max: 3 },
  { id: 'rage', name: 'Ярость', cur: 0, max: null },
];
const many = (n) => Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, name: `Счётчик ${i + 1}`, cur: i, max: 30 }));
const buttonsOf = (root) => [...root.querySelectorAll('button')];
const byLabel = (root, label) => buttonsOf(root).find((el) => el.getAttribute('aria-label') === label);

function player(vitals = {}, extra = {}, more = {}) {
  localStorage.setItem('dnd3d-char:аня', 'ilya');
  const b = tableBench();
  const chars = [
    sheet('ilya', 'Илья Дружинин', { vitals: { hp: 23, hpMax: 31, hpTemp: 0, counters: ilyaCounters, ...vitals }, ...more }),
    card('mirra', 'Мирра'),
    card('mahito', 'Махито', { kind: 'npc', hp: null, owner: null }),
  ];
  b.connect(snapshot({ chars, ...extra }));
  return b;
}

/** A second left part on its own host with a fixed form, beside the table's own. */
function mounted(b, rows, maxColumns) {
  const host = document.createElement('div');
  b.hud.appendChild(host);
  const view = mountVitals(host, b.table, { rows: () => rows, maxColumns: () => maxColumns });
  return { host, view };
}

test('nothing before the first snapshot, and nothing with no selection and no character played', () => {
  const b = tableBench();
  assert.equal(vitOf(b.hud), null);
  b.connect(snapshot({ chars: [card('mirra', 'Мирра')] }));
  assert.equal(vitOf(b.hud), null);
  assert.equal(b.hud.querySelector('.vitals-host').childNodes.filter((n) => n.nodeType === 1).length, 0);
});

test('Илья with three counters: exactly four bars, no field, no old card, the chips «Защита» and speed', () => {
  const b = player();
  const v = vitOf(b.hud);
  assert.ok(v);
  assert.equal(v.querySelectorAll('.bar').length, 4);
  assert.equal(v.querySelectorAll('input').length, 0);
  assert.equal(b.hud.querySelector('.sh-vitals .card'), null);
  assert.equal(b.hud.querySelector('.sh-vitals').querySelectorAll('input').length, 0);
  assert.match(text(v.querySelector('.vit-name')), /Илья Дружинин/);
  assert.match(text(v.querySelector('.bar.hp')), /23 \/ 31/);
  const chips = v.querySelectorAll('.vch .sh-chip').map(text);
  assert.deepEqual(chips, ['Защита 15', '9 м · 30 фт']);
  // the chips column carries the class the shell measures it by (shell.ts measure)
  assert.ok(v.querySelector('.vch').classList.contains('sh-chips'));
  // no fold, no «Лист», nothing of the GM
  assert.equal(buttonsOf(v).some((el) => text(el) === 'Лист' || /карточку/.test(el.getAttribute('aria-label') ?? '')), false);
  // a character without a figurine says so beside the name
  assert.match(text(v.querySelector('.vit-nm')), /Не на сцене/);
});

test('the counters are told apart by name; one without a maximum has no fill and no « / »', () => {
  const b = player();
  const bars = vitOf(b.hud).querySelectorAll('.bar.ce');
  assert.deepEqual(bars.map((x) => text(x.querySelector('.bn'))), ['Проклятая энергия', 'Удача', 'Ярость']);
  assert.equal(text(bars[0].querySelector('.bv')), '3 / 5');
  assert.equal(bars[0].querySelector('i').getAttribute('style'), 'width:60.0%');
  assert.equal(bars[2].querySelector('i'), null);
  assert.equal(text(bars[2].querySelector('.bv')), '0');
  assert.doesNotMatch(text(bars[2]), /\//);
});

test('a long counter name stays whole in the bar\'s text and its title', () => {
  const long = 'Проклятая энергия особого назначения для очень длинных имён!'.slice(0, 60);
  assert.equal(long.length, 60);
  const b = player({ counters: [{ id: 'x', name: long, cur: 2, max: 9 }] });
  const bar = vitOf(b.hud).querySelector('.bar.ce');
  assert.equal(text(bar.querySelector('.bn')), long);
  assert.equal(bar.title, long);
  assert.equal(bar.querySelector('.mid').title, `${long}: 2 / 9`);
});

test('temporary hit points stand in the hit point bar', () => {
  const b = player({ hp: 7, hpMax: 7, hpTemp: 3 });
  const hp = vitOf(b.hud).querySelector('.bar.hp');
  assert.equal(text(hp.querySelector('.bv')), '7 / 7');
  assert.equal(text(hp.querySelector('.tm')), '+3 врем.');
  assert.equal(text(hp.querySelector('.tm-short')), '+3', 'under a finger the word gives its room to the number');
  assert.equal(hp.querySelector('.mid').title, 'Урон, лечение, временные хиты. Сейчас: 7 / 7, +3 врем.');
});

test('minus and plus change hit points by 1, by 5 with Shift; a counter stays within 0 and its maximum', () => {
  const b = player();
  const v = () => vitOf(b.hud);
  click(byLabel(v(), 'Убавить хиты'));
  assert.equal(b.store.hpOf({ char: 'ilya', token: null }).hp, 22);
  click(byLabel(v(), 'Убавить хиты'), { shiftKey: true });
  assert.equal(b.store.hpOf({ char: 'ilya', token: null }).hp, 17);
  click(byLabel(v(), 'Прибавить хиты'), { shiftKey: true });
  assert.equal(b.store.hpOf({ char: 'ilya', token: null }).hp, 22);
  const ce = () => b.store.countersOf({ char: 'ilya', token: null }).find((c) => c.id === 'ce').cur;
  click(byLabel(v(), 'Прибавить: Проклятая энергия'), { shiftKey: true });
  assert.equal(ce(), 5);
  click(byLabel(v(), 'Убавить: Проклятая энергия'));
  assert.equal(ce(), 4);
});

test('the number of a counter opens the number popover; «+1» and Enter change it and close the popover', () => {
  const b = player();
  const mid = vitOf(b.hud).querySelectorAll('.bar.ce')[1].querySelector('.mid');
  click(mid);
  const pop = popOf(b);
  assert.ok(pop);
  const input = pop.querySelector('input');
  assert.equal(input.value, '1');
  assert.equal(document.activeElement, input);
  input.value = '+1';
  press(input, 'Enter');
  assert.equal(b.store.countersOf({ char: 'ilya', token: null }).find((c) => c.id === 'luck').cur, 2);
  assert.equal(popOf(b), null);
  // an exact value, and a value beyond the maximum by a sign stops there
  click(vitOf(b.hud).querySelectorAll('.bar.ce')[1].querySelector('.mid'));
  popOf(b).querySelector('input').value = '+9';
  press(popOf(b).querySelector('input'), 'Enter');
  assert.equal(b.store.countersOf({ char: 'ilya', token: null }).find((c) => c.id === 'luck').cur, 3);
  click(vitOf(b.hud).querySelectorAll('.bar.ce')[1].querySelector('.mid'));
  popOf(b).querySelector('input').value = 'abc';
  press(popOf(b).querySelector('input'), 'Enter');
  assert.equal(popOf(b).querySelector('input').getAttribute('aria-invalid'), 'true');
});

test('the hit point number opens the hit point popover, focused on its field', () => {
  const b = player();
  click(vitOf(b.hud).querySelector('.bar.hp .mid'));
  const pop = popOf(b);
  assert.ok(pop);
  assert.equal(pop.getAttribute('aria-label'), 'Урон, лечение, временные хиты');
  assert.equal(document.activeElement, pop.querySelector('input'));
  // a second click on the same number closes it
  click(vitOf(b.hud).querySelector('.bar.hp .mid'));
  assert.equal(popOf(b), null);
});

test('24 counters at one row and three columns: six cells, the last «ещё 20», and its list holds all 24', async () => {
  const b = player({ counters: many(24) });
  const { host } = mounted(b, 1, 3);
  const v = host.querySelector('.vit');
  const cols = v.querySelectorAll('.vit-col');
  assert.equal(cols.length, 3);
  assert.deepEqual(cols.map((c) => c.querySelectorAll('.bar').length), [2, 2, 2]);
  const more = v.querySelector('.bar.more');
  assert.equal(text(more), 'ещё 20');
  assert.equal(cols[2].querySelectorAll('.bar')[1], more);
  click(more);
  const pop = popOf(b);
  assert.ok(pop);
  const rows = pop.querySelectorAll('.vit-lrow');
  assert.equal(rows.length, 24);
  assert.equal(text(rows[23].querySelector('.vit-lname')), 'Счётчик 24');
  // every minus and plus of the list answers, and the list follows the store
  click(byLabel(rows[23], 'Убавить: Счётчик 24'));
  assert.equal(b.store.countersOf({ char: 'ilya', token: null }).find((c) => c.id === 'c24').cur, 22);
  // the list is drawn again just after the panel's paint
  await settle();
  assert.equal(text(popOf(b).querySelectorAll('.vit-lrow')[23].querySelector('.bv')), '22 / 30');
  click(byLabel(popOf(b).querySelectorAll('.vit-lrow')[0], 'Прибавить: Счётчик 1'));
  assert.equal(b.store.countersOf({ char: 'ilya', token: null }).find((c) => c.id === 'c1').cur, 1);
});

test('the list\'s number opens the number popover at the bar «ещё», which stays on the page', async () => {
  const b = player({ counters: many(24) });
  const { host } = mounted(b, 1, 3);
  click(host.querySelector('.bar.more'));
  click(popOf(b).querySelectorAll('.vit-lrow')[5].querySelector('.mid'));
  const pop = popOf(b);
  assert.ok(pop);
  assert.equal(pop.querySelector('.npop-name').textContent, 'Счётчик 6');
  pop.querySelector('input').value = '12';
  press(pop.querySelector('input'), 'Enter');
  assert.equal(b.store.countersOf({ char: 'ilya', token: null }).find((c) => c.id === 'c6').cur, 12);
  await settle();
});

test('a taller panel holds more bars per column; with room for all there is no «ещё»', () => {
  const b = player({ counters: many(9) });
  const four = mounted(b, 4, 2).host;
  assert.deepEqual(four.querySelectorAll('.vit-col').map((c) => c.querySelectorAll('.bar').length), [6, 4]);
  assert.equal(four.querySelector('.bar.more'), null);
});

test('width guard: the width class and style follow the column count only, never names or values', () => {
  const short = player({ counters: [{ id: 'a', name: 'А', cur: 1, max: 2 }] });
  const a = mounted(short, 1, 3).host.querySelector('.vit');
  dom.reset();
  const long = player({ hp: 99999, hpMax: 99999, hpTemp: 99999, counters: [{ id: 'a', name: 'Очень длинное имя счётчика на сорок знаков', cur: 999999, max: 999999 }] }, {}, { name: 'Илья Дружинин Скарна Рёмен Великий Проклятый Король' });
  const c = mounted(long, 1, 3).host.querySelector('.vit');
  assert.equal(a.className, c.className);
  assert.equal(a.getAttribute('style'), c.getAttribute('style'));
  assert.equal(a.className, 'vit vit-c1');
  dom.reset();
  const more = player({ counters: many(3) });
  const d = mounted(more, 1, 3).host.querySelector('.vit');
  assert.equal(d.className, 'vit vit-c2');
  assert.equal(d.getAttribute('style'), '--vit-cols:2');
});

test("the columns come from the panel's form: on the owner's 1300 px stage the bars take what the stage gives, the rest «ещё»", async () => {
  const b = player({ counters: many(6) });
  const shell = b.app.ctx.ui.shell;
  const cols = () => b.hud.querySelector('.sh-vitals .vit').querySelectorAll('.vit-col').length;
  // nothing laid out yet: everything stands
  assert.equal(cols(), 4);
  // a panel that measures as the browser lays it: 700 px besides the bars, 12.1em a column, the chips 110 px with the
  // gap before them (none at «Мелкие», where they do not show). The chips column the panel gives up leaves the flow and
  // keeps its box (shell.css); the fake DOM reads no style, so the shell takes its fallback gap of .6em before the chips
  const em = { s: 10.25, m: 12.5, l: 15 };
  const chipsW = () => (shell.size() === 's' ? 0 : 110);
  shell.hud.root.getBoundingClientRect = () => {
    const chips = b.hud.querySelector('.sh-vitals .sh-chips');
    if (chips) chips.getBoundingClientRect = () => ({ left: 0, top: 0, width: chipsW() && chipsW() - 0.6 * em[shell.size()], height: 40, right: 0, bottom: 40 });
    const width = 700 + cols() * 12.1 * em[shell.size()] + (shell.hud.root.classList.contains('sh-nochips') ? 0 : chipsW());
    return { left: 0, top: 0, width, height: 60, right: width, bottom: 60 };
  };
  Object.defineProperty(b.hud, 'clientWidth', { value: 1300, configurable: true });
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await Promise.resolve();
      dom.flush();
    }
  };
  shell.relayout();
  await settle();
  // four columns want 700 + 4 × 151.25 = 1305 px even without the chips: the chips go, then a column; the 120 px the
  // column leaves hold the chips again (1263.75 px of 1276)
  assert.equal(cols(), 3);
  assert.equal(shell.form().chips, true);
  assert.equal(text(b.hud.querySelector('.sh-vitals .bar.more')), 'ещё 2');
  shell.setSize('s');
  await settle();
  assert.equal(cols(), 4, 'smaller cells leave room for every column');
  assert.equal(b.hud.querySelector('.sh-vitals .bar.more'), null);
});

test('a figurine of somebody else: avatar, name and the hit point bar, nothing to press, no counters, no chips', () => {
  const b = player({}, { tokens: [token('m1', 'mirra')] });
  b.store.select('m1');
  dom.flush();
  const v = vitOf(b.hud);
  assert.ok(v.classList.contains('vit-ro'));
  assert.match(text(v), /Мирра/);
  assert.match(text(v.querySelector('.bar.hp')), /23 \/ 31/);
  assert.equal(v.querySelectorAll('button').length, 0);
  assert.equal(v.querySelectorAll('.bar').length, 1);
  assert.equal(v.querySelector('.vch'), null);
  assert.equal(v.querySelectorAll('input').length, 0);
});

test('an NPC seen by a player shows its label and no hit points', () => {
  const b = player({}, { tokens: [token('x1', 'mahito', { label: 'Проклятие 3' })] });
  b.store.select('x1');
  dom.flush();
  const v = vitOf(b.hud);
  assert.match(text(v), /Проклятие 3/);
  assert.equal(v.querySelector('.bar'), null);
});

test('an NPC seen by a player shows how wounded it is, or the numbers the GM opened, once they come', () => {
  const b = player({}, { tokens: [token('x1', 'mahito', { wounds: 'low' })] });
  b.store.select('x1');
  dom.flush();
  assert.match(text(vitOf(b.hud)), /еле стоит/);
  assert.equal(vitOf(b.hud).querySelector('.bar'), null);
  b.delta({ tokens: [token('x1', 'mahito', { hp: { hp: 4, hpMax: 40, hpTemp: 0 } })] });
  dom.flush();
  assert.match(text(vitOf(b.hud).querySelector('.bar.hp')), /4 \/ 40/);
  assert.equal(vitOf(b.hud).querySelectorAll('button').length, 0);
  assert.doesNotMatch(text(vitOf(b.hud)), /еле стоит/);
});

test('at 0 hit points the panel of a player\'s character offers the death save first, till three marks end it', async () => {
  const V2 = { conditions: [], records: { people: [], diary: [], inventory: { vis: {}, items: [] }, pages: [] } };
  const b = player({ hp: 0 }, { tokens: [token('t1', 'ilya')] }, { ...V2, deathSaves: { ok: 2, fail: 1 } });
  b.socket.answer('roll', () => ({ ok: true, id: 'r1', t0: 1, until: 4001 }));
  b.store.select('t1');
  dom.flush();
  const chips = () => vitOf(b.hud).querySelector('.vch').children;
  assert.match(text(chips()[0]), /^Спасбросок от смерти$/);
  click(chips()[0]);
  await settle();
  assert.deepEqual(b.socket.requests('roll').map((r) => [r.formula, r.char, r.token, r.from.ref]), [['1d20', 'ilya', 't1', 'death']]);
  for (const over of [{ deathSaves: { ok: 3, fail: 1 } }, { vitals: { hp: 1, hpMax: 31, hpTemp: 0, counters: [] }, deathSaves: { ok: 0, fail: 0 } }]) {
    b.delta({ chars: [sheet('ilya', 'Илья Дружинин', { rev: 2, vitals: { hp: 0, hpMax: 31, hpTemp: 0, counters: [] }, ...V2, ...over })] });
    dom.flush();
    assert.doesNotMatch(text(vitOf(b.hud)), /Спасбросок/);
  }
});

test('the selected own figurine shows the same bars without «Не на сцене»', () => {
  const b = player({}, { tokens: [token('t1', 'ilya')] });
  b.store.select('t1');
  dom.flush();
  const v = vitOf(b.hud);
  assert.doesNotMatch(text(v), /Не на сцене/);
  assert.equal(v.querySelectorAll('.bar').length, 4);
});

test('with sheets locked a player still changes hit points and counters', () => {
  const b = player({}, { settings: { lockSheets: true } });
  assert.equal(b.store.access('ilya'), 'vitals');
  click(byLabel(vitOf(b.hud), 'Убавить хиты'));
  assert.equal(b.store.hpOf({ char: 'ilya', token: null }).hp, 22);
  click(byLabel(vitOf(b.hud), 'Прибавить: Удача'));
  assert.equal(b.store.countersOf({ char: 'ilya', token: null }).find((c) => c.id === 'luck').cur, 2);
});

test('the GM edits the figurine of a template from the panel and sees the chip of the slot', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const b = tableBench({ role: 'gm', name: '' });
  const vitals = { hp: 7, hpMax: 7, hpTemp: 0, counters: [] };
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин', { unique: false })], tokens: [token('g1', 'goblin', { vitals, label: 'Гоблин 1' })] }));
  b.table.slots.vitalsChip = (target) => html`<button class="sh-chip gm-act">${target.token}</button>`;
  b.table.refresh();
  b.store.select('g1');
  dom.flush();
  const v = vitOf(b.hud);
  assert.match(text(v.querySelector('.vit-name')), /Гоблин 1/);
  assert.equal(text(v.querySelector('.vit-nm .gm-act')), 'g1');
  click(byLabel(v, 'Убавить хиты'));
  t.mock.timers.tick(150);
  await settle();
  assert.deepEqual(b.socket.requests('token:patch'), [{ id: 'g1', vitals: { hp: 6, was: { hp: 7 } } }]);
});

test('the GM with nothing selected: the left part is absent', () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин')], tokens: [token('g1', 'goblin')] }));
  assert.equal(vitOf(b.hud), null);
});

test('on a phone the dock is a pill of the character played: its avatar opens the sheet, minus and plus change HP', () => {
  dom.setMedia(PHONE, true);
  const b = player({}, { tokens: [token('t1', 'ilya'), token('m1', 'mirra')] });
  b.store.select('m1');
  dom.flush();
  const pill = b.hud.querySelector('.sh-vitals .pill');
  assert.ok(pill);
  assert.equal(vitOf(b.hud), null);
  assert.match(text(pill), /23 \/ 31/);
  click(pill.querySelector('button[aria-label="Убавить"]'));
  assert.equal(b.store.hpOf({ char: 'ilya', token: 't1' }).hp, 22);
  click(pill.querySelector('button[aria-label="К фигурке"]'));
  assert.equal(b.store.selection(), 't1');
  click(pill.querySelector('.pill-avatar'));
  dom.flush();
  assert.equal(b.app.ctx.ui.shell.dock.current(), 'sheet');
});

test('on a phone the pill of a character not on the scene is dimmed and brings it in', () => {
  dom.setMedia(PHONE, true);
  const b = player();
  const avatarButton = b.hud.querySelector('.pill.away .pill-avatar');
  assert.ok(avatarButton);
  click(avatarButton);
  assert.equal(b.socket.requests('token:add').length, 1);
});

test('on a phone the way onto the scene is written on a button; with the figurine there it goes', () => {
  dom.setMedia(PHONE, true);
  const b = player();
  const enter = b.hud.querySelector('.pill-enter');
  assert.equal(text(enter), 'Выйти на сцену');
  click(enter);
  assert.equal(b.socket.requests('token:add').length, 1);
  dom.reset();
  dom.setMedia(PHONE, true);
  assert.equal(player({}, { tokens: [token('t1', 'ilya')] }).hud.querySelector('.pill-enter'), null);
});

test('on a phone the pill of a character off the scene opens it (players act freely)', () => {
  dom.setMedia(PHONE, true);
  const b = player({});
  const pill = b.hud.querySelector('.pill.away .pill-avatar');
  assert.equal(pill.disabled, false);
  assert.equal(pill.getAttribute('aria-label'), 'Илья Дружинин — не на сцене. Щёлкните, чтобы выйти');
});

test('turning a tablet into a phone width redraws the part in its other form', () => {
  const b = player();
  assert.ok(vitOf(b.hud));
  dom.setMedia(PHONE, true);
  dom.flush();
  assert.equal(vitOf(b.hud), null);
  assert.ok(b.hud.querySelector('.pill'));
});

test('a popover of the part closes when the subject changes, so a number never lands on another character', async () => {
  const b = player({}, { tokens: [token('t1', 'ilya'), token('m1', 'mirra')] });
  b.store.select('t1');
  dom.flush();
  click(vitOf(b.hud).querySelector('.bar.hp .mid'));
  assert.ok(popOf(b));
  b.store.select('m1');
  dom.flush();
  await settle();
  assert.equal(popOf(b), null);
});

// The fake DOM lays nothing out: these read the rules of table.css that a browser applies to the bars and chips.
const { readFileSync } = await import('node:fs');
const css = readFileSync(new URL('../table.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The declarations of the rule whose selector list is exactly `selector`. */
function ruleOf(selector) {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].split(',').map((s) => s.trim()).join(', ') === selector) return m[2];
  }
  return null;
}

test('three-digit hit points with temporary points: the number stays whole, the temporary points give way, the title reads it all', () => {
  const b = player({ hp: 105, hpMax: 120, hpTemp: 15 });
  const mid = vitOf(b.hud).querySelector('.bar.hp .mid');
  assert.equal(text(mid.querySelector('.bv')), '105 / 120');
  assert.equal(text(mid.querySelector('.tm')), '+15 врем.');
  assert.equal(mid.title, 'Урон, лечение, временные хиты. Сейчас: 105 / 120, +15 врем.');
  const bv = ruleOf('.bar .bv');
  const tm = ruleOf('.bar .tm');
  assert.match(bv, /flex:\s*none/, 'the number never shrinks');
  assert.match(tm, /flex:\s*0 1 auto/);
  assert.match(tm, /min-width:\s*0/);
  assert.match(tm, /overflow:\s*hidden/);
  assert.match(tm, /text-overflow:\s*ellipsis/);
  assert.match(ruleOf('.bar .mid'), /overflow:\s*hidden/, 'nothing runs under «+»');
  // without temporary points the title has the reading alone
  dom.reset();
  const c = player({ hp: 7, hpMax: 9, hpTemp: 0 });
  assert.equal(vitOf(c.hud).querySelector('.bar.hp .mid').title, 'Урон, лечение, временные хиты. Сейчас: 7 / 9');
});

test('the chips «Защита» and speed end in «…» when cut: their text sits in a span that can', () => {
  const b = player();
  const chips = vitOf(b.hud).querySelectorAll('.vch .sh-chip');
  assert.equal(chips.length, 2);
  for (const chip of chips) assert.ok(chip.querySelector('.vch-t'));
  assert.equal(text(chips[0].querySelector('.vch-t')), 'Защита 15');
  const t = ruleOf('.vch .vch-t');
  assert.match(t, /text-overflow:\s*ellipsis/);
  assert.match(t, /min-width:\s*0/);
  assert.match(t, /overflow:\s*hidden/);
});

test('with no subject no separator stands at the panel\'s left edge', () => {
  assert.match(ruleOf('.sh-vitals:has(> .vitals-host:empty)'), /display:\s*none/);
  // the separators are elements of the shell; one after a part with nothing in it does not show (shell.css)
  const shellCss = readFileSync(new URL('../../shell/shell.css', import.meta.url), 'utf8');
  assert.ok(shellCss.includes('.sh-hud > .sh-part:not(:has(> :not(:empty))) + .sh-sep, .sh-hud > .sh-sep:not(:has(~ .sh-part > :not(:empty))) { display: none; }'));
  // the parts have no border of their own: no rule takes one away
  assert.equal(ruleOf('.sh-vitals:has(> .vitals-host:empty) + .sh-slots, .sh-vitals:has(> .vitals-host:empty) + .sh-slots:empty + .sh-buttons'), null);
});

test('«ещё» brings the list back while the number popover of a row stands at it', () => {
  const b = player({ counters: many(24) });
  const { host } = mounted(b, 1, 3);
  const more = host.querySelector('.bar.more');
  click(more);
  click(popOf(b).querySelectorAll('.vit-lrow')[2].querySelector('.mid'));
  assert.ok(popOf(b).querySelector('.npop'));
  click(more);
  assert.equal(popOf(b).querySelectorAll('.vit-lrow').length, 24);
  click(more);
  assert.equal(popOf(b), null);
});

/** The phone's pill of Илья on the scene with Мирра. */
function phonePill(vitals = {}, extra = {}) {
  dom.setMedia(PHONE, true);
  const b = player(vitals, { tokens: [token('t1', 'ilya'), token('m1', 'mirra')], ...extra });
  return { b, pill: () => b.hud.querySelector('.sh-vitals .pill') };
}

test('on a phone the number opens the damage and healing: 17 of damage is typed once', async () => {
  const { b, pill } = phonePill({ hpTemp: 5 });
  const hp = pill().querySelector('.pill-hp');
  assert.equal(text(hp), '23 / 31+5');
  click(hp);
  const input = popOf(b).querySelector('.hpop-in');
  assert.equal(input.getAttribute('inputmode'), 'numeric');
  // a change of the table meanwhile does not take the popover away
  b.store.select('m1');
  dom.flush();
  await settle();
  assert.ok(popOf(b));
  input.value = '17';
  click(buttonsOf(popOf(b)).find((el) => text(el) === 'Нанести урон'));
  assert.deepEqual([b.store.hpOf({ char: 'ilya', token: 't1' }).hp, b.store.hpOf({ char: 'ilya', token: 't1' }).hpTemp], [11, 0]);
  assert.equal(popOf(b), null);
});

test('on a phone the button of the pill lists the party: names, hit points, the camera to a figurine', async () => {
  const { b, pill } = phonePill();
  click(byLabel(pill(), 'Отряд'));
  const rows = () => [...popOf(b).querySelectorAll('.party-li')];
  assert.deepEqual(rows().map((r) => [text(r.querySelector('.party-li-name')), text(r.querySelector('.party-li-hp'))]),
    [['Илья Дружинин', '23 / 31'], ['Мирра', '23 / 31']]);
  // the list follows the table while it is open
  click(byLabel(pill(), 'Убавить'));
  dom.flush();
  await settle();
  assert.equal(text(rows()[0].querySelector('.party-li-hp')), '22 / 31');
  click(buttonsOf(rows()[1]).find((el) => text(el) === 'К фигурке'));
  assert.equal(b.store.selection(), 'm1');
  assert.equal(b.app.flights.length, 1);
  assert.equal(popOf(b), null);
});

test('the party of a phone: a member without known hit points is a name, the own character off the scene has the entrance', () => {
  dom.setMedia(PHONE, true);
  localStorage.setItem('dnd3d-char:аня', 'ilya');
  const b = tableBench();
  b.connect(snapshot({ chars: [sheet('ilya', 'Илья'), card('mirra', 'Мирра', { hp: null })], tokens: [token('m1', 'mirra')] }));
  click(byLabel(b.hud.querySelector('.pill.away'), 'Отряд'));
  const [own, other] = popOf(b).querySelectorAll('.party-li');
  assert.equal(other.querySelector('.party-li-hp'), null);
  click(buttonsOf(own).find((el) => text(el) === 'Выйти на сцену'));
  assert.equal(b.socket.requests('token:add').length, 1);
});

test('the GM on a phone keeps the selected figurine in the panel', () => {
  dom.setMedia(PHONE, true);
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [gm('goblin', 'Гоблин')], tokens: [token('g1', 'goblin')] }));
  b.store.select('g1');
  dom.flush();
  assert.match(text(vitOf(b.hud).querySelector('.vit-name')), /Гоблин/);
});
