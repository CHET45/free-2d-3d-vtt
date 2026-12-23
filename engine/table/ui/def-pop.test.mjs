// «Защита» of the bottom panel: the chip is a button that opens the mockup's #defpop with the numbers the server sent.

import { dom, click, text, FakeEvent } from './fake-html.mjs';
import { gm, settle, sheet, snapshot, tableBench, token } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { render } from 'lit-html';

const { calcBreakdown, signed, DEF_POP_WIDTH } = await import('./def-pop.ts');

beforeEach(() => dom.reset());

const popOf = (b) => {
  const box = b.hud.querySelector('.sh-pop');
  return box && !box.hidden ? box : null;
};
const chipOf = (b) => b.hud.querySelector('.vch .vch-def');
/** Each line as «label value»: the label in .sp, the value after it (a flex gap parts them on the page). */
const lines = (pop) => pop.querySelectorAll('.ln').map((ln) => {
  const label = text(ln.querySelector('.sp'));
  return `${label} ${text(ln).slice(label.length).trim()}`;
});

const BASE = { label: 'База', n: 10, base: true };
const DEX = { label: 'Ловкость', n: 2 };
const num = (parts, override = null) => ({ value: override ?? parts.reduce((s, p) => s + p.n, 0), parts, override });
/** A view's numbers with only Защита filled in, as the server would send it. */
const calc = (defense) => ({ defense });

function player(defense) {
  localStorage.setItem('dnd3d-char:аня', 'ilya');
  const b = tableBench();
  b.connect(snapshot({ chars: [sheet('ilya', 'Илья Дружинин', { defense: defense.value, calc: calc(defense) })] }));
  return b;
}

test('the chip shows the server\'s number and opens «Защита N» with a line per addend and the hint, 250 px wide', () => {
  const b = player(num([BASE, DEX, { label: 'Бронежилет', n: 1, note: 'надет' }]));
  const chip = chipOf(b);
  assert.equal(chip.tagName, 'BUTTON');
  assert.equal(text(chip), 'Защита 13');
  assert.equal(chip.getAttribute('aria-haspopup'), 'dialog');
  click(chip);
  dom.flush();
  const pop = popOf(b);
  assert.ok(pop);
  assert.equal(pop.style.width, `${DEF_POP_WIDTH}px`);
  assert.equal(pop.style.padding, '10px');
  assert.equal(text(pop.querySelector('.defpop b')), 'Защита 13');
  assert.deepEqual(lines(pop), ['База 10', 'Ловкость +2', 'Бронежилет (надет) +1']);
  assert.equal(text(pop.querySelector('.ln .mut')), '(надет)');
  assert.match(text(pop.querySelector('.defpop-hint')), /^Сними предмет в инвентаре, и число пересчитается\. Вручную число задаётся в «Правке» листа, раздел «Бой»\.$/);
  assert.equal(pop.querySelector('.defpop-pin'), null);
  assert.equal(chip.getAttribute('aria-expanded'), 'true');
  // a second press closes it
  click(chipOf(b));
  assert.equal(popOf(b), null);
});

test('Escape and a press outside close it', () => {
  const b = player(num([BASE, DEX]));
  click(chipOf(b));
  assert.ok(popOf(b));
  assert.equal(b.app.ctx.ui.shell.pop.escape(), true);
  assert.equal(popOf(b), null);
  click(chipOf(b));
  assert.ok(popOf(b));
  b.hud.querySelector('.vit-name').dispatchEvent(new FakeEvent('pointerdown', { bubbles: true }));
  assert.equal(popOf(b), null);
});

test('an override is marked, the calculation stays below it with its sum, the hint says the number is set by hand', () => {
  const b = player(num([BASE, { label: 'Ловкость', n: 1 }], 13));
  assert.equal(text(chipOf(b)), 'Защита 13');
  click(chipOf(b));
  dom.flush();
  const pop = popOf(b);
  assert.equal(text(pop.querySelector('.defpop b')), 'Защита 13');
  assert.equal(text(pop.querySelector('.defpop-pin')), '· задано вручную');
  assert.deepEqual(lines(pop), ['База 10', 'Ловкость +1', 'По расчёту 11']);
  // no control to clear it exists before A10's «Правка»: the hint says only that it is set by hand
  assert.equal(text(pop.querySelector('.defpop-hint')), 'Число задано вручную. Очистить его можно в «Правке» листа, раздел «Бой».');
});

test('the open popover follows the server: an item taken off leaves its line and the number at once', async () => {
  const b = player(num([BASE, DEX, { label: 'Щит', n: 2, note: 'в руках' }]));
  click(chipOf(b));
  dom.flush();
  assert.equal(text(popOf(b).querySelector('.defpop b')), 'Защита 14');
  b.delta({ chars: [sheet('ilya', 'Илья Дружинин', { rev: 2, defense: 12, calc: calc(num([BASE, DEX])) })] });
  await settle();
  assert.equal(text(chipOf(b)), 'Защита 12');
  assert.ok(popOf(b));
  assert.equal(text(popOf(b).querySelector('.defpop b')), 'Защита 12');
  assert.deepEqual(lines(popOf(b)), ['База 10', 'Ловкость +2']);
});

test('the GM sees the true number with «скрытый предмет» and no name', () => {
  const b = tableBench({ role: 'gm', name: '' });
  const masato = gm('masato', 'Масато', { defense: 13, calc: calc(num([BASE, DEX, { label: 'скрытый предмет', n: 1 }])) });
  b.connect(snapshot({ you: { role: 'gm', name: '' }, chars: [masato], tokens: [token('t1', 'masato')] }));
  b.store.select('t1');
  dom.flush();
  assert.equal(text(chipOf(b)), 'Защита 13');
  click(chipOf(b));
  dom.flush();
  assert.deepEqual(lines(popOf(b)), ['База 10', 'Ловкость +2', 'скрытый предмет +1']);
});

test('a view from an older server, without the numbers: the chip shows `defense`, the popover the title and hint', () => {
  localStorage.setItem('dnd3d-char:аня', 'ilya');
  const b = tableBench();
  b.connect(snapshot({ chars: [sheet('ilya', 'Илья')] }));
  assert.equal(text(chipOf(b)), 'Защита 15');
  click(chipOf(b));
  dom.flush();
  assert.equal(text(popOf(b).querySelector('.defpop b')), 'Защита 15');
  assert.deepEqual(lines(popOf(b)), []);
});

test('the breakdown writes signs as the mockup: base without a sign, «+0», a minus for a negative addend', () => {
  assert.deepEqual([signed(2), signed(0), signed(-1)], ['+2', '+0', '−1']);
  const out = document.createElement('div');
  render(calcBreakdown('Инициатива', num([{ label: 'Ловкость', n: -1 }, { label: 'Бдительность', n: 2 }]), 'подсказка'), out);
  assert.deepEqual(lines(out), ['Ловкость −1', 'Бдительность +2']);
  assert.equal(text(out.querySelector('b')), 'Инициатива 1');
});

// ── a lasting effect's addend ───────────────────────────────────────────

const REACTION = (o = {}) => ({
  id: 'e1', block: { type: 'code', effect: 'contour' }, color: '#7a5cff', t0: 1, seed: 1, name: 'Реакция: защита', by: 't-ilya',
  ends: { left: 1, of: 1 }, defense: 'ce', ...o,
});

function bracing(effects, extra = {}) {
  localStorage.setItem('dnd3d-char:аня', 'ilya');
  const b = tableBench();
  // Мудрость 16 is the stat of cursed energy: +3
  const calcOf = { defense: num([BASE, DEX]), mods: [0, 2, 1, 1, 3, 2] };
  b.connect(snapshot({
    chars: [sheet('ilya', 'Илья Дружинин', { defense: 12, ceAbility: 4, calc: calcOf, ...extra })],
    tokens: [token('t-ilya', 'ilya', { effects })],
  }));
  return b;
}

test('while the reaction lasts on the figurine, Защита shows its addend with its source: the modifier of cursed energy', () => {
  const b = bracing([REACTION()]);
  assert.equal(text(chipOf(b)), 'Защита 15');
  click(chipOf(b));
  dom.flush();
  const pop = popOf(b);
  assert.equal(text(pop.querySelector('.defpop b')), 'Защита 15');
  assert.deepEqual(lines(pop), ['База 10', 'Ловкость +2', 'Реакция: защита (последний раунд) +3']);
});

test('a source the viewer may not know reads «скрытая особенность»; a number is added as it is; no addend, no line', () => {
  const b = bracing([REACTION({ name: null, defense: 2, ends: null })]);
  assert.equal(text(chipOf(b)), 'Защита 14');
  click(chipOf(b));
  dom.flush();
  assert.deepEqual(lines(popOf(b)), ['База 10', 'Ловкость +2', 'скрытая особенность (пока не снимут) +2']);
  dom.reset();
  const plain = bracing([REACTION({ defense: undefined })]);
  assert.equal(text(chipOf(plain)), 'Защита 12');
});

test('a template\'s figurines each show their own addend: the GM selects the braced one, then the other (fix round 1)', () => {
  const b = tableBench({ role: 'gm', name: '' });
  const vitals = { hp: 9, hpMax: 9, hpTemp: 0, counters: [] };
  b.connect(snapshot({
    you: { role: 'gm', name: '' },
    chars: [gm('curse', 'Проклятие', { unique: false, calc: { defense: num([BASE, { label: 'Ловкость', n: 1 }]), mods: [0, 1, 0, 0, 0, 0] } })],
    tokens: [
      token('c1', 'curse', { vitals, effects: [REACTION({ by: 'c1', name: 'Оберег', defense: 2, ends: null, ability: 'ward' })] }),
      token('c2', 'curse', { vitals }),
    ],
  }));
  b.store.select('c1');
  dom.flush();
  assert.equal(text(chipOf(b)), 'Защита 13');
  click(chipOf(b));
  dom.flush();
  assert.deepEqual(lines(popOf(b)), ['База 10', 'Ловкость +1', 'Оберег (пока не снимут) +2']);
  click(chipOf(b));
  b.store.select('c2');
  dom.flush();
  assert.equal(text(chipOf(b)), 'Защита 11', 'the other figurine of the template is not braced');
});
