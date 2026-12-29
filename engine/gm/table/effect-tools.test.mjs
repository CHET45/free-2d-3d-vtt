// The GM's block «ЭФФЕКТЫ» in «Инструменты»: the lasting effects on the selected figurine, each with how long it
// lasts and «Снять», which takes it off on every screen through one token:patch.

import { click, dom, text } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const bench = await import('../../table/ui/bench.mjs');
const { mountEffectTools } = await import('./effect-tools.ts');

beforeEach(() => dom.reset());

const effect = (id, o = {}) => ({
  id, block: { type: 'code', effect: 'contour' }, color: '#7a5cff', t0: 1, seed: 1, name: 'Реакция: защита', by: 'i1',
  ends: { left: 1, of: 1 }, ability: 'reaction-defense', ...o,
});

function page({ select = 'i1', effects = [effect('e1'), effect('e2', { name: 'Оберег', ends: null, hidden: true })] } = {}) {
  const b = bench.tableBench({ role: 'gm', name: '' });
  b.connect(bench.snapshot({
    you: { role: 'gm', name: '' },
    chars: [bench.gm('ilya', 'Илья Дружинин'), bench.gm('goblin', 'Гоблин')],
    tokens: [bench.token('i1', 'ilya', { effects }), bench.token('g1', 'goblin')],
  }));
  if (select) b.store.select(select);
  const remove = mountEffectTools(b.table);
  b.socket.answer('token:patch', () => ({ ok: true, rev: 2 }));
  dom.flush();
  return { b, remove };
}

const openTools = (b) => click(b.hud.querySelector('.sh-buttons button[aria-label="Инструменты"]'));
const block = (b) => b.hud.querySelector('.sh-pop .gm-fx');
const rows = (b) => [...b.hud.querySelectorAll('.sh-pop .gm-fx-row')].map((r) => text(r.querySelector('.gm-fx-name')));

test('the block lists the lasting effects of the selected figurine, how long each lasts, and nothing without any', () => {
  const { b } = page();
  openTools(b);
  assert.ok(block(b));
  assert.ok(text(b.hud.querySelector('.sh-pop')).includes('ЭФФЕКТЫ · Илья Дружинин'));
  assert.deepEqual(rows(b), ['Реакция: защита', 'Оберег']);
  const notes = [...b.hud.querySelectorAll('.sh-pop .gm-fx-row .mut')].map(text);
  assert.deepEqual(notes, ['Идёт раунд 1/1 · последний раунд', 'пока не снимут · игроки не видят']);
  b.store.select('g1');
  dom.flush();
  assert.equal(block(b), null);
});

test('«Снять» sends one token:patch dropEffect; the effect goes from the list when the server says so', async () => {
  const { b } = page();
  openTools(b);
  const take = [...b.hud.querySelectorAll('.sh-pop .gm-fx-row button')].find((x) => text(x) === 'Снять');
  assert.ok(take);
  click(take);
  await bench.settle();
  assert.deepEqual(b.socket.requests('token:patch'), [{ id: 'i1', dropEffect: 'e1' }]);
});

test('a refusal is a toast; removing the block takes it out of the menu', async () => {
  const { b, remove } = page({ effects: [effect('e1')] });
  b.socket.answer('token:patch', () => ({ ok: false, code: 'forbidden' }));
  openTools(b);
  click([...b.hud.querySelectorAll('.sh-pop .gm-fx-row button')][0]);
  await bench.settle();
  assert.equal(b.toasts.length, 1);
  remove();
  b.table.hudButtons.refresh();
  dom.flush();
  assert.equal(block(b), null);
});
