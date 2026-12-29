// The party on both pages: a column of round portraits with a hit point line, labels on hover (the
// approved mockup's #party).

import { dom, click, text } from './fake-html.mjs';
import { card, gm, sheet, snapshot, tableBench, token } from './bench.mjs';
import { PARTY_GAP, partyHeight, placeParty } from './party.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';

beforeEach(() => dom.reset());

const strip = (b) => b.hud.querySelector('.party');
const members = (b) => strip(b).querySelectorAll('.party-m');
const label = (m) => text(m.querySelector('.party-nm'));

function table(extra = {}) {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.connect(snapshot({
    chars: [
      card('mirra', 'Мирра'),
      sheet('yuli', 'Юлий'),
      card('panfil', 'Панфил'),
      card('mahito', 'Махито', { kind: 'npc', owner: null, hp: null }),
    ],
    tokens: [token('m1', 'mirra', { p: [2, 0, 3] }), token('t1', 'yuli'), token('x1', 'mahito')],
    ...extra,
  }));
  return b;
}

test('the column waits for the first snapshot, then lists player characters on the scene, the viewer first', () => {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const empty = tableBench();
  assert.equal(text(strip(empty)), '');
  dom.reset();

  const b = table();
  const list = members(b);
  assert.deepEqual(list.map(label), ['Юлий · 23 / 31', 'Мирра · 23 / 31']);
  assert.ok(list[0].classList.contains('mine'));
  assert.equal(strip(b).getAttribute('aria-label'), 'Отряд');
});

test('a member is a round portrait with a hit point line under it and a glass label beside it', () => {
  const b = table();
  const [m] = members(b);
  const face = m.querySelector('.party-face');
  assert.ok(face.querySelector('.avatar'));
  assert.ok(face.querySelector('.hpbar'));
  assert.equal(face.querySelector('.hpbar .hp-high').getAttribute('style'), 'width:74.2%');
  const nm = m.querySelector('.party-nm');
  assert.ok(nm.classList.contains('sh-glass'));
  assert.equal(text(nm), 'Юлий · 23 / 31');
  // the label is hidden at rest, so the button names itself
  assert.equal(m.getAttribute('aria-label'), 'Юлий · 23 / 31');
});

test('a member whose view carries no hit points has no line and its label is the name alone', () => {
  localStorage.setItem('dnd3d-char:аня', 'yuli');
  const b = tableBench();
  b.connect(snapshot({ chars: [card('panfil', 'Панфил', { hp: null })], tokens: [token('p1', 'panfil')] }));
  const [m] = members(b);
  assert.equal(m.querySelector('.hpbar'), null);
  assert.equal(label(m), 'Панфил');
  assert.equal(m.getAttribute('aria-label'), 'Панфил');
});

test('a click on a member selects that figurine and turns the camera to it', () => {
  const b = table();
  click(members(b)[1]);
  assert.equal(b.store.selection(), 'm1');
  assert.deepEqual(b.app.flights.at(-1).target, [2, 0, 3]);
  dom.flush();
  assert.ok(members(b)[1].classList.contains('selected'));
});

test('a member flies to its figurine; a character of the party without a figurine on this page has no flight, only the entrance', () => {
  // Panfil is another player's character whose figurine this page does not hold
  const b = table({ tokens: [token('m1', 'mirra', { p: [2, 0, 3] })] });
  const list = members(b);
  assert.deepEqual(list.map((m) => m.title), ['Юлий — не на сцене. Щёлкните, чтобы выйти', '']);
  assert.equal(list.some((m) => text(m).includes('Панфил')), false);

  click(list[0]);
  assert.equal(b.socket.requests('token:add').length, 1);
  assert.deepEqual(b.app.flights, []);

  click(list[1]);
  assert.deepEqual(b.app.flights.map((f) => f.target), [[2, 0, 3]]);
});

test('the character played without a figurine is dimmed with a plus, and a click brings it onto the scene', () => {
  const b = table({ tokens: [token('m1', 'mirra')] });
  const [mine] = members(b);
  assert.ok(mine.classList.contains('away'));
  assert.equal(mine.title, 'Юлий — не на сцене. Щёлкните, чтобы выйти');
  assert.ok(mine.querySelector('.party-face .plus'));
  assert.equal(label(mine), 'Юлий · 23 / 31');
  click(mine);
  assert.equal(b.socket.requests('token:add').length, 1);
});

test('a double click on the dimmed member sends one request while the first is unanswered', () => {
  const b = table({ tokens: [token('m1', 'mirra')] });
  const [mine] = members(b);
  click(mine);
  click(mine);
  assert.equal(b.socket.requests('token:add').length, 1);
});

test('without a link a character cannot be brought in from the column, and the member says why', () => {
  const b = table({ tokens: [token('m1', 'mirra')] });
  assert.equal(members(b)[0].disabled, false);
  assert.equal(members(b)[0].title, 'Юлий — не на сцене. Щёлкните, чтобы выйти');

  dom.reset();
  const c = table({ tokens: [token('m1', 'mirra')] });
  c.drop();
  assert.equal(members(c)[0].disabled, true);
  assert.equal(members(c)[0].title, 'Нет связи с сервером');
});

test('while the server is away the column keeps its last state, dimmed', () => {
  const b = table();
  b.drop();
  assert.equal(members(b).length, 2);
  assert.ok(strip(b).querySelector('.party-row').classList.contains('dim'));
});

test('without player characters on the scene and none played the column is empty', () => {
  const b = tableBench();
  b.connect(snapshot({ chars: [card('mirra', 'Мирра')] }));
  assert.equal(members(b).length, 0);
});

test('the GM page has the party too: every player character on the scene, a click selects and flies', () => {
  const b = tableBench({ role: 'gm', name: 'Ведущий' });
  b.connect(snapshot({
    you: { role: 'gm', name: 'Ведущий' },
    chars: [
      gm('mirra', 'Мирра', { kind: 'pc', owner: 'Боря' }),
      gm('yuli', 'Юлий', { kind: 'pc', owner: 'Аня', vitals: { hp: 4, hpMax: 10, hpTemp: 0, counters: [] } }),
      gm('mahito', 'Махито'),
    ],
    tokens: [token('m1', 'mirra', { p: [2, 0, 3] }), token('t1', 'yuli'), token('x1', 'mahito')],
  }));
  assert.ok(b.hud.querySelector('.sh-party .party'));
  const list = members(b);
  assert.deepEqual(list.map(label).sort(), ['Мирра · 10 / 10', 'Юлий · 4 / 10']);
  assert.equal(list.some((m) => m.querySelector('.plus')), false);
  const mirra = list.find((m) => label(m).startsWith('Мирра'));
  click(mirra);
  assert.equal(b.store.selection(), 'm1');
  assert.deepEqual(b.app.flights.at(-1).target, [2, 0, 3]);
  // the existing bands: a share of 0.4 is at half or below
  const yuli = list.find((m) => label(m).startsWith('Юлий'));
  assert.ok(yuli.querySelector('.hpbar .hp-mid'));
});

test('the column stands between the top-left block and the bottom panel, centred on the stage while it fits there', () => {
  // six members of 40 px: 6 × 47 + 5 × 8 + 4 = 326 px
  assert.equal(partyHeight(6, 40), 326);
  assert.equal(partyHeight(0, 40), 0);
  // 1300 × 812: the scene button ends at 46, the bottom panel starts at 812 - 10 - 92
  const room = { stage: 812, above: 46, below: 710, count: 6 };
  assert.deepEqual(placeParty(room), { y: 243, max: 457, size: 40 });
  // a tall top-left block pushes the column down instead of letting it run under the block
  const tall = placeParty({ ...room, above: 300 });
  assert.equal(tall.y, 300 + PARTY_GAP);
  assert.equal(tall.y + tall.max, 710 - PARTY_GAP);
  // a tall bottom panel pushes it up
  const high = placeParty({ ...room, below: 450 });
  assert.equal(high.y + partyHeight(6, 40), 450 - PARTY_GAP);
});

test('when the members do not fit, portraits go to 32 px, and then the column scrolls in the free height', () => {
  // 7 × 47 + 6 × 8 + 4 = 381 does not fit into 360; 7 × 39 + 6 × 8 + 4 = 325 does
  const small = placeParty({ stage: 600, above: 110, below: 490, count: 7 });
  assert.equal(small.size, 32);
  assert.equal(small.y >= 120 && small.y + partyHeight(7, 32) <= 480, true);
  // twenty do not fit even then: the column takes the whole free height and scrolls
  const many = placeParty({ stage: 600, above: 110, below: 490, count: 20 });
  assert.deepEqual(many, { y: 120, max: 360, size: 32 });
  // no free height at all never gives a negative box
  assert.deepEqual(placeParty({ stage: 300, above: 200, below: 150, count: 2 }), { y: 210, max: 0, size: 32 });
});

test('the page places the column from the measured top-left block and bottom panel, and makes the portraits small when needed', () => {
  const b = table();
  const shell = b.app.ctx.ui.shell;
  const rect = (el, top, height) => { el.getBoundingClientRect = () => ({ left: 0, right: 100, top, bottom: top + height, width: 100, height }); };
  rect(b.hud, 0, 812);
  b.hud.size = { width: 1300, height: 812 };
  rect(shell.top, 10, 36);
  rect(shell.hud.root, 710, 92);
  shell.hud.root.size = { width: 600, height: 92 };
  shell.relayout();
  const region = shell.party;
  assert.ok(region.classList.contains('party-placed'));
  const two = placeParty({ stage: 812, above: 46, below: 710, count: 2 });
  assert.equal(region.style.getPropertyValue('--party-y'), `${two.y}px`);
  assert.equal(region.style.getPropertyValue('--party-max'), `${two.max}px`);
  assert.equal(strip(b).classList.contains('party-small'), false);

  // a top-left block that grows (notices under the row) leaves too little room for two portraits of 40 px
  rect(shell.top, 10, 640);
  dom.resized();
  assert.equal(strip(b).classList.contains('party-small'), true);
  assert.equal(region.style.getPropertyValue('--party-y'), `${650 + PARTY_GAP}px`);

  // the buttons of the floors come under the top-left block: the column begins below them
  rect(shell.top, 10, 150);
  const floors = document.createElement('div');
  floors.className = 'floors';
  rect(floors, 170, 200);
  b.hud.appendChild(floors);
  shell.relayout();
  assert.equal(region.style.getPropertyValue('--party-y'), `${370 + PARTY_GAP}px`);

  // a hidden page (no stage height) is not placed: the shell's centre rule stands
  rect(b.hud, 0, 0);
  shell.relayout();
  assert.equal(region.classList.contains('party-placed'), false);
});

test('the party stands in the left region of the shell and stays while a fight is on; its look is the mockup\'s', () => {
  const b = table();
  assert.ok(b.hud.querySelector('.sh-party .party'));
  document.body.classList.add('turn-on');
  dom.flush();
  assert.ok(strip(b));
  // The fake DOM reads no CSS: the column and the fight are the style sheets' part
  const css = readFileSync(new URL('../turns.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /turn-on[^{]*\.party/);
  const tableCss = readFileSync(new URL('../table.css', import.meta.url), 'utf8');
  assert.match(tableCss, /\.party-row \{ display: flex; flex-direction: column; gap: 8px;/);
  // round 40 px portrait with a 2 px dark border; a 40 × 4 line, radius 3, 3 px under it; no chip frame
  assert.match(tableCss, /\.party-face \.avatar \{[^}]*width: 40px; height: 40px;[^}]*border: 2px solid rgba\(0, 0, 0, \.5\)/);
  assert.match(tableCss, /\.party-face \.hpbar \{[^}]*width: 40px; height: 4px; margin-top: 3px; border-radius: 3px;/);
  assert.match(tableCss, /\.party-m \{[^}]*background: none; border: 0;/);
  assert.doesNotMatch(tableCss, /\.party-chip/);
  // the label shows on hover and on keyboard focus of the column; a mouse click focuses the button too (Chrome) and
  // the scene does not take the focus back (input.ts), so mere focus must leave the column dim and without labels
  assert.match(tableCss, /\.sh-party:hover \.party-nm, \.sh-party:has\(:focus-visible\) \.party-nm \{ display: block; \}/);
  const shellCss = readFileSync(new URL('../../shell/shell.css', import.meta.url), 'utf8');
  assert.match(shellCss, /\.sh-party:hover, \.sh-party:has\(:focus-visible\) \{ opacity: 1; \}/);
  assert.doesNotMatch(tableCss, /\.sh-party:focus-within/);
  assert.doesNotMatch(shellCss, /\.sh-party:focus-within/);
  // the portraits stand 12 px from the edge as in the mockup: the region at 10 plus the row's 2 px of padding, which
  // the focus ring needs; the «+» stays inside that padding, so the scrolling row clips nothing
  assert.match(tableCss, /\.hud > \.sh-party \{ left: 10px; \}/);
  assert.match(tableCss, /\.party-face \.plus \{ right: -2px;/);
  // an unplaced column (a hidden page) still has a bound
  assert.match(tableCss, /\.hud > \.sh-party:not\(\.party-placed\) \.party-row \{ max-height: calc\(100vh \/ var\(--ui, 1\) - 160px\); \}/);
});
