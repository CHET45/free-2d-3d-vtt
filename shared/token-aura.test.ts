// The circle that goes with a figurine (Token.aura): what a request and a file may say, and that no player's
// view holds the GM's own one.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERMISSIVE_HOOKS } from './hooks.ts';
import type { Token } from './model.ts';
import { printTable } from './stable-json.ts';
import { createReaders, parseTableFile } from './validate.ts';
import { viewToken } from './view.ts';
import type { TokenLevel } from './view.ts';

const READ = createReaders(PERMISSIVE_HOOKS);
const figure = (aura?: Token['aura']): Token => ({ id: 't1', char: 'shade', p: [1, 0, 2], ry: 0, hidden: false, label: null, vitals: null, ...(aura ? { aura } : {}) });
const LEVELS: TokenLevel[] = ['public', 'owner', 'gm'];

test('a request sets it or takes it off; a wrong radius, colour or member is refused', () => {
  const ask = (aura: unknown) => READ['token:patch']({ id: 't1', aura });
  for (const aura of [{ r: 10, color: '#ff8800' }, { r: 2.5, color: '#ff8800', gm: true }, null]) {
    const r = ask(aura);
    assert.ok(r.ok, JSON.stringify(aura));
    assert.deepEqual(r.value.aura, aura);
  }
  for (const bad of [{ r: 0, color: '#ff8800' }, { r: 501, color: '#ff8800' }, { r: 10, color: 'red' }, { r: 10 }, { r: 10, color: '#ff8800', x: 1 }, 10]) {
    assert.equal(ask(bad).ok, false, JSON.stringify(bad));
  }
});

test('the table file keeps it, in an order of its own', () => {
  const text = printTable({ scene: 's', tokens: [figure({ gm: true, color: '#ff8800', r: 15 })] });
  assert.match(text, /"aura": ?\{\s*"r": 15,\s*"color": "#ff8800",\s*"gm": true\s*\}/);
  const back = parseTableFile(JSON.parse(text), 's');
  assert.ok(back.ok);
  assert.deepEqual(back.value.tokens[0].aura, { r: 15, color: '#ff8800', gm: true });
});

test('everybody gets the aura for all, the GM alone his own one, as a copy', () => {
  const open = figure({ r: 10, color: '#ff8800' });
  for (const level of LEVELS) {
    const v = viewToken(open, 1, level);
    assert.deepEqual(v.aura, { r: 10, color: '#ff8800' });
    assert.notEqual(v.aura, open.aura);
  }
  const own = figure({ r: 10, color: '#ff8800', gm: true });
  for (const level of ['public', 'owner'] as const) assert.equal('aura' in viewToken(own, 1, level), false);
  assert.deepEqual(viewToken(own, 1, 'gm').aura, own.aura);
  assert.equal('aura' in viewToken(figure(), 1, 'gm'), false);
});
