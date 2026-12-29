// The GM's keys of a fight, T and Shift + T: what they send, when they rest; and the sheet of keys in the help card, which
// names every key the page binds.

import { dom } from '../../table/ui/fake-html.mjs';
import { gm, settle, snapshot, tableBench, token } from '../../table/ui/bench.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const { attachRound } = await import('../../table/round.ts');
const { turnActions } = await import('./turn-tab.ts');
const { gmKeys, mountKeySheet } = await import('./keys.ts');

beforeEach(() => dom.reset());

const LIST = { at: 'g1', list: [{ token: 'g1' }, { token: 'g2' }] };

function bench(turn) {
  const b = tableBench({ role: 'gm', name: '' });
  attachRound(b.table, { extra: turnActions(b.table) });
  const snap = snapshot({ you: { role: 'gm', name: '' }, chars: [gm('gob', 'Гоблин', { unique: false })], tokens: [token('g1', 'gob'), token('g2', 'gob')] });
  if (turn) snap.table.turn = turn;
  b.connect(snap);
  b.socket.answer('turn:set', () => ({ ok: true }));
  b.ops = () => b.socket.requests('turn:set').map((q) => q.op);
  b.press = async (extra) => {
    const used = b.app.key('KeyT', extra);
    await settle();
    return used;
  };
  return b;
}

test('Shift + T is the next round, with an order of turns and without; T is the next turn of the order', async () => {
  const b = bench({ round: 2 });
  assert.equal(await b.press({ shift: true }), true);
  assert.deepEqual(b.ops(), [{ kind: 'next', round: 2 }]);
  await b.press();
  assert.equal(b.ops().length, 1, 'no order of turns: T changes nothing');
  assert.match(b.app.hints.at(-1), /Порядок ходов выключен. Следующий раунд — Shift \+ T/);
  b.socket.fire('delta', { turn: { round: 2, queue: LIST } });
  await b.press({ key: 'е' });
  await b.press({ shift: true });
  assert.deepEqual(b.ops().slice(1), [{ kind: 'pass', round: 2, at: 'g1' }, { kind: 'next', round: 2 }]);
  b.socket.fire('delta', { turn: { round: 2, queue: { at: null, list: [] } } });
  await b.press();
  assert.equal(b.ops().length, 3, 'nobody in the list');
});

test('a press for the turn that came since goes out while the first still has no answer; a second one for the same turn does not', async () => {
  const b = bench({ round: 2 });
  b.socket.answer('turn:set', null);
  await b.press({ shift: true });
  await b.press({ shift: true });
  assert.deepEqual(b.ops(), [{ kind: 'next', round: 2 }]);
  b.socket.fire('delta', { turn: { round: 3 } });
  await b.press({ shift: true });
  assert.deepEqual(b.ops().slice(1), [{ kind: 'next', round: 3 }], 'the bar shows the third round: this press is for it');
  for (const r of b.socket.waiting) r.done(null, { ok: true });
  await settle();
  await b.press({ shift: true });
  assert.equal(b.ops().length, 3, 'answered: it may be asked again');
});

test('the keys rest while held, under a popover or a window, in the clean scene, without the link, and when a control took the press', async () => {
  const b = bench({ round: 2, queue: LIST });
  const { shell } = b.app.ctx.ui;
  assert.equal(await b.press({ repeat: true }), false);
  assert.equal(await b.press({ handled: true }), false);
  shell.pop.open(b.hud.querySelector('.turn-pass'), () => 'x');
  assert.equal(await b.press(), false);
  shell.pop.close();
  const catalog = document.createElement('section');
  catalog.className = 'ab-catalog';
  document.body.appendChild(catalog);
  assert.equal(await b.press(), false);
  catalog.remove();
  shell.setClean(true);
  assert.equal(await b.press({ shift: true }), false);
  shell.setClean(false);
  b.socket.fire('disconnect', 'transport close');
  assert.equal(await b.press(), false);
  assert.deepEqual(b.ops(), []);
});

test('two quick presses are one while the server has not answered, as on the button', async () => {
  const b = bench({ round: 2 });
  b.app.key('KeyT', { shift: true });
  b.app.key('KeyT', { shift: true });
  await settle();
  assert.deepEqual(b.ops(), [{ kind: 'next', round: 2 }]);
});

test('the sheet of keys goes into the help card and names every key the pages bind', () => {
  const b = bench();
  mountKeySheet(b.table);
  assert.equal(b.app.helpLists.at(-1).title, 'Клавиши ведущего');
  const text = gmKeys().map(([k, v]) => `${k} ${v}`).join('\n');
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const bound = new Set();
  for (const dir of ['engine', 'engine2d']) {
    for (const f of readdirSync(root + dir, { recursive: true })) {
      // the replay is a page of its own, with its keys on its bar
      if (!f.endsWith('.ts') || /replay/.test(f)) continue;
      const src = readFileSync(`${root}${dir}/${f}`, 'utf8');
      for (const m of src.matchAll(/bindKey\('(\w+)'/g)) bound.add(m[1]);
      for (const m of src.matchAll(/\bkey: '([A-Z])'/g)) bound.add(`Key${m[1]}`);
    }
  }
  assert.ok(bound.size > 15, [...bound].join(' '));
  const shown = { Escape: 'Esc', BracketLeft: '[', BracketRight: ']' };
  for (const code of bound) {
    const label = shown[code] ?? code.replace(/^Key/, '');
    assert.ok(new RegExp(`(^|[^A-Za-z])${label.replace(/[[\]]/g, '\\$&')}([^A-Za-z]|$)`, 'm').test(text), `${code} has no line in gmKeys()`);
  }
});

test('on a tablet the sheet names touches instead of keys, on a phone it stays as it was', () => {
  const before = globalThis.matchMedia;
  try {
    const page = (phone) => { globalThis.matchMedia = (q) => ({ matches: q === '(pointer: coarse)' || phone, addEventListener() {}, removeEventListener() {} }); };
    page(false);
    const b = bench();
    mountKeySheet(b.table);
    const { title, lines } = b.app.helpLists.at(-1);
    assert.equal(title, 'Касания ведущего');
    assert.doesNotMatch(lines.flat().join(' '), /Shift|Alt|Ctrl|колес|щелч|клавиш/i);
    page(true);
    mountKeySheet(b.table);
    assert.equal(b.app.helpLists.at(-1).title, 'Клавиши ведущего');
  } finally {
    globalThis.matchMedia = before;
  }
});
