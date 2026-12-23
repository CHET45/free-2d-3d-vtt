// engine/table/ui/who-sees.test.mjs
// «Кто видит» at the foot of the tools menu (mockup #tools): the choices of each page and one
// choice for every tool of the page (the ruler, the mark), remembered on this page (acceptance of wave 4).

import { dom, click, text } from './fake-html.mjs';
import { snapshot, tableBench } from './bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { WHO_SEES_CHOICES, createWhoSees, readWhoSees, whoSeesKey } from './who-sees.ts';

beforeEach(() => dom.reset());

const byLabel = (root, label) => [...root.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === label);
const openTools = (b) => click(byLabel(b.hud.querySelector('.sh-buttons'), 'Инструменты'));
const pop = (b) => b.hud.querySelector('.sh-pop');
const segButtons = (b) => [...pop(b).querySelectorAll('.sh-who .sh-seg button')];
const pressed = (b) => segButtons(b).filter((x) => x.getAttribute('aria-pressed') === 'true').map((x) => text(x));
const heading = (b) => text(pop(b).querySelector('.sh-who h6'));
const toolRow = (b, label) => [...pop(b).querySelectorAll('[role="menuitemcheckbox"]')].find((x) => text(x).includes(label));

test('a player chooses among all, the GM and only me; the GM among all, the players and only me', () => {
  assert.deepEqual(WHO_SEES_CHOICES.player, [['all', 'Все'], ['gm', 'Ведущий'], ['me', 'Только я']]);
  assert.deepEqual(WHO_SEES_CHOICES.gm, [['all', 'Все'], ['players', 'Игроки'], ['me', 'Только я']]);
});

test('what is stored reads per page: one choice; a choice of the other page, an unknown value or broken text is «Все»', () => {
  assert.equal(readWhoSees('"me"', 'player'), 'me');
  assert.equal(readWhoSees('"gm"', 'player'), 'gm');
  assert.equal(readWhoSees('"players"', 'player'), 'all');
  assert.equal(readWhoSees('"players"', 'gm'), 'players');
  assert.equal(readWhoSees('5', 'gm'), 'all');
  assert.equal(readWhoSees('[1,2]', 'gm'), 'all');
  assert.equal(readWhoSees('{oops', 'gm'), 'all');
  assert.equal(readWhoSees(null, 'gm'), 'all');
  assert.notEqual(whoSeesKey('player'), whoSeesKey('gm'));
});

test('a choice kept per tool before reads as the mark\'s, else the ruler\'s, and is kept again as the one choice', () => {
  assert.equal(readWhoSees('{"ruler":"me","mark":"gm"}', 'player'), 'gm');
  assert.equal(readWhoSees('{"ruler":"me"}', 'player'), 'me');
  assert.equal(readWhoSees('{"ruler":"players","mark":"gm"}', 'gm'), 'players', 'a mark\'s value this page does not offer is passed over');
  assert.equal(readWhoSees('{"__proto__":"me"}', 'gm'), 'all');
  const kept = new Map([[whoSeesKey('player'), '{"ruler":"all","mark":"me"}']]);
  const w = createWhoSees({ role: 'player', prefs: { get: (k) => kept.get(k) ?? null, set: (k, v) => kept.set(k, v) }, redraw() {} });
  assert.equal(w.get(), 'me');
  assert.equal(kept.get(whoSeesKey('player')), '"me"');
});

test('one choice for every tool, «Все» until one is made; a choice is kept and told', () => {
  const kept = new Map();
  const prefs = { get: (k) => kept.get(k) ?? null, set: (k, v) => kept.set(k, v) };
  let redraws = 0;
  const w = createWhoSees({ role: 'gm', prefs, redraw: () => redraws++ });
  const told = [];
  w.onChange((v) => told.push(v));
  assert.equal(w.get(), 'all');
  w.set('me');
  assert.equal(w.get(), 'me');
  // G2 may name the tool it sends for: every tool reads the one choice
  assert.equal(w.get('ruler'), 'me');
  assert.equal(w.get('mark'), 'me');
  // a value the GM's page does not offer changes nothing, nor does the same value again
  w.set('gm');
  w.set('me');
  assert.equal(w.get(), 'me');
  assert.deepEqual(told, ['me']);
  assert.equal(redraws, 1);
  assert.equal(kept.get(whoSeesKey('gm')), '"me"');
  // the next page of this browser starts from it
  const again = createWhoSees({ role: 'gm', prefs, redraw() {} });
  assert.equal(again.get(), 'me');
});

test('a player\'s tools menu ends with «КТО ВИДИТ»: Все, Ведущий, Только я, «Все» pressed', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  openTools(b);
  const block = pop(b).querySelector('.sh-who');
  assert.ok(block, 'the block is in the menu');
  // after the tool rows, as in the mockup
  const kids = [...pop(b).children];
  assert.ok(kids.indexOf(block) > kids.indexOf(toolRow(b, 'Линейка')));
  assert.equal(heading(b), 'КТО ВИДИТ');
  assert.equal(pop(b).querySelector('.sh-who .sh-seg').getAttribute('aria-label'), 'Кто видит');
  assert.deepEqual(segButtons(b).map((x) => text(x)), ['Все', 'Ведущий', 'Только я']);
  assert.deepEqual(pressed(b), ['Все']);
  assert.equal(b.table.whoSees.get(), 'all');
});

test('the GM\'s block offers Все, Игроки, Только я', () => {
  const b = tableBench({ role: 'gm', name: '' });
  b.connect(snapshot({ you: { role: 'gm', name: '' } }));
  openTools(b);
  assert.deepEqual(segButtons(b).map((x) => text(x)), ['Все', 'Игроки', 'Только я']);
});

test('a choice in the block is the page\'s one choice, kept on this page, and the menu stays open on it', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  openTools(b);
  click(segButtons(b).find((x) => text(x) === 'Только я'));
  assert.equal(b.app.ctx.ui.shell.pop.isOpen(), true);
  assert.deepEqual(pressed(b), ['Только я']);
  assert.equal(b.table.whoSees.get(), 'me');
  assert.equal(localStorage.getItem(whoSeesKey('player')), '"me"');
});

test('with no tool on, a choice made holds for the tool turned on next; the heading names no tool', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  let on = false;
  b.table.hudButtons.addTool({ id: 'mark', label: 'Метка', key: 'M', active: () => on, toggle: () => (on = !on) });
  openTools(b);
  click(segButtons(b).find((x) => text(x) === 'Ведущий'));
  click(toolRow(b, 'Метка'));
  openTools(b); // a tool in hand closed it
  assert.equal(heading(b), 'КТО ВИДИТ');
  assert.deepEqual(pressed(b), ['Ведущий']);
  b.app.setToggle('ruler', true);
  dom.flush();
  assert.deepEqual(pressed(b), ['Ведущий']);
  assert.equal(b.table.whoSees.get('mark'), 'gm');
  assert.equal(b.table.whoSees.get('ruler'), 'gm');
});

test('the tools button is outlined while a tool is on', () => {
  const b = tableBench();
  b.connect(snapshot({}));
  const tools = byLabel(b.hud.querySelector('.sh-buttons'), 'Инструменты');
  assert.equal(tools.classList.contains('active'), false);
  b.app.setToggle('ruler', true);
  dom.flush();
  assert.equal(tools.classList.contains('active'), true);
  b.app.setToggle('ruler', false);
  dom.flush();
  assert.equal(tools.classList.contains('active'), false);
});
