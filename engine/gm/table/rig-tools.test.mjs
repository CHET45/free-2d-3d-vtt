// The GM's block «ФИГУРКА» in «Инструменты»: the scene's buttons for the acts and states of the selected rig figurine.
// An act without an aim goes at once, one with an aim waits for a click on a figurine or a place; a state switches or
// steps through its numbers; everything is one token:patch the server stamps.

import { click, dom, text } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const bench = await import('../../table/ui/bench.mjs');
const { RIG_AIM_MODE, mountRigTools, withState } = await import('./rig-tools.ts');

beforeEach(() => dom.reset());

const RIG_LOOK = { ...bench.LOOK, kind: 'rig', rig: 'puppet' };
const CONTROLS = {
  puppet: {
    acts: [{ id: 'strike', label: 'Удар', aim: 'any' }, { id: 'wave', label: 'Помахать' }, { id: 'grab', label: 'Схватить', aim: 'token' }],
    states: [{ id: 'held', label: 'Схвачен' }, { id: 'glow', label: 'Свечение', values: [1, 2, 3] }],
  },
};

function page({ select = 'p1', tokenExtra = {} } = {}) {
  const b = bench.tableBench({ role: 'gm', name: '' });
  b.connect(bench.snapshot({
    you: { role: 'gm', name: '' },
    chars: [bench.gm('puppet', 'Кукла', { look: { ...RIG_LOOK } }), bench.gm('goblin', 'Гоблин')],
    tokens: [bench.token('p1', 'puppet', tokenExtra), bench.token('g1', 'goblin')],
  }));
  let mode = null;
  Object.assign(b.app.ctx.input, {
    enter: (m) => {
      mode?.exit?.('replaced');
      mode = m;
    },
    leave: (id) => {
      if (mode?.id !== id) return;
      const was = mode;
      mode = null;
      was.exit?.('leave');
    },
    mode: () => mode?.id ?? null,
  });
  const picks = { token: null, point: null };
  if (select) b.store.select(select);
  const remove = mountRigTools(b.table, {
    controls: (rig) => CONTROLS[rig] ?? null,
    pickToken: () => picks.token,
    pickPoint: () => picks.point,
  });
  b.socket.answer('token:patch', () => ({ ok: true, rev: 2 }));
  dom.flush();
  return { b, picks, remove, mode: () => mode };
}

const openTools = (b) => click(b.hud.querySelector('.sh-buttons button[aria-label="Инструменты"]'));
const block = (b) => b.hud.querySelector('.sh-pop .gm-rig');
const button = (b, label) => [...b.hud.querySelectorAll('.sh-pop .gm-rig button')].find((x) => text(x) === label);

test('the block names the selected rig figurine and shows its scene\'s acts and states; nothing for a plain one', () => {
  const { b } = page();
  openTools(b);
  assert.ok(block(b));
  assert.ok(text(b.hud.querySelector('.sh-pop')).includes('ФИГУРКА · Кукла'));
  assert.deepEqual([...b.hud.querySelectorAll('.gm-rig-act')].map(text), ['Удар', 'Помахать', 'Схватить']);
  assert.ok(button(b, 'Схвачен'));
  assert.ok(button(b, 'Нет') && button(b, '3'));
  b.store.select('g1');
  dom.flush();
  assert.equal(block(b), null);
  b.store.select(null);
  dom.flush();
  assert.equal(block(b), null);
});

test('an act without an aim is one request at once; Снять действие clears the current one', async () => {
  const { b } = page({ tokenExtra: { act: { id: 'wave', t0: 5 } } });
  openTools(b);
  click(button(b, 'Помахать'));
  await bench.settle();
  assert.deepEqual(b.socket.requests('token:patch'), [{ id: 'p1', act: { id: 'wave' } }]);
  click(button(b, 'Снять действие'));
  await bench.settle();
  assert.deepEqual(b.socket.requests('token:patch')[1], { id: 'p1', act: null });
});

test('an act with an aim waits for a click: a figurine, else a place; Escape-like leaving sends nothing', async () => {
  const { b, picks, mode } = page();
  openTools(b);
  click(button(b, 'Удар'));
  assert.equal(mode().id, RIG_AIM_MODE);
  assert.ok(b.app.hints.at(-1).startsWith('Удар:'));
  // nothing under the pointer: the mode stays and says what to click
  mode().click({ x: 10, y: 10 });
  assert.equal(mode()?.id, RIG_AIM_MODE);
  picks.token = 'g1';
  mode().click({ x: 10, y: 10 });
  await bench.settle();
  assert.equal(mode(), null);
  assert.deepEqual(b.socket.requests('token:patch'), [{ id: 'p1', act: { id: 'strike', target: { token: 'g1' } } }]);
  // a place, when the act may aim at one
  picks.token = null;
  picks.point = [1, 0.5, 2];
  openTools(b);
  click(button(b, 'Удар'));
  mode().click({ x: 1, y: 1 });
  await bench.settle();
  assert.deepEqual(b.socket.requests('token:patch')[1], { id: 'p1', act: { id: 'strike', target: { p: [1, 0.5, 2] } } });
  // an act that aims at a figurine only does not take a place
  openTools(b);
  click(button(b, 'Схватить'));
  mode().click({ x: 1, y: 1 });
  assert.equal(mode()?.id, RIG_AIM_MODE);
  b.app.ctx.input.leave(RIG_AIM_MODE);
  await bench.settle();
  assert.equal(b.socket.requests('token:patch').length, 2);
});

test('a state switches on and off; a numbered one steps; each click sends that one change', async () => {
  const { b } = page({ tokenExtra: { states: [{ id: 'glow', n: 1 }] } });
  openTools(b);
  assert.equal(button(b, '1').getAttribute('aria-pressed'), 'true');
  assert.equal(button(b, 'Схвачен').getAttribute('aria-pressed'), 'false');
  click(button(b, 'Схвачен'));
  await bench.settle();
  assert.deepEqual(b.socket.requests('token:patch')[0], { id: 'p1', state: { id: 'held' } });
  // a second click before the server's echo: one change of its own, not a list from the stale copy
  click(button(b, '3'));
  await bench.settle();
  assert.deepEqual(b.socket.requests('token:patch')[1], { id: 'p1', state: { id: 'glow', n: 3 } });
  click(button(b, 'Нет'));
  await bench.settle();
  assert.deepEqual(b.socket.requests('token:patch')[2], { id: 'p1', state: { id: 'glow', n: null } });
  // the server's change shows in the open menu
  b.delta({ tokens: [bench.token('p1', 'puppet', { rev: 3, states: [{ id: 'held' }] })] });
  assert.equal(button(b, 'Схвачен').getAttribute('aria-pressed'), 'true');
});

test('withState sets, replaces and takes away one state, keeping the order', () => {
  assert.deepEqual(withState(undefined, 'held', true), [{ id: 'held' }]);
  assert.deepEqual(withState([{ id: 'a' }, { id: 'b', n: 1 }], 'b', 2), [{ id: 'a' }, { id: 'b', n: 2 }]);
  assert.deepEqual(withState([{ id: 'a' }, { id: 'b', n: 1 }], 'a', null), [{ id: 'b', n: 1 }]);
});

test('a refusal is told; removing the block takes it out of the menu', async () => {
  const { b, remove } = page();
  b.socket.answer('token:patch', () => ({ ok: false, code: 'forbidden' }));
  openTools(b);
  click(button(b, 'Помахать'));
  await bench.settle();
  assert.equal(b.toasts.length, 1);
  remove();
  b.table.hudButtons.refresh();
  dom.flush();
  assert.equal(block(b), null);
});
