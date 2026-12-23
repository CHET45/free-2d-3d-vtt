// A figurine on a surface in the data: the token file, the requests that carry `up`, and the views per viewer.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERMISSIVE_HOOKS } from './hooks.ts';
import type { Result } from './issue.ts';
import type { Token } from './model.ts';
import { printTable } from './stable-json.ts';
import { createReaders, parseTableFile } from './validate.ts';
import { viewToken } from './view.ts';

const READ = createReaders(PERMISSIVE_HOOKS);

function accepted<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(`refused: ${JSON.stringify(r.issues)}`);
  return r.value;
}

function refusedAt<T>(r: Result<T>, path: string, code: string): void {
  assert.equal(r.ok, false, 'expected a refusal');
  if (r.ok) return;
  assert.ok(r.issues.some((i) => i.path === path && i.code === code && i.level === 'error'), JSON.stringify(r.issues));
}

const floorToken = (): Token => ({ id: 't1', char: 'rin', p: [1, 0, 2], ry: 0.5, hidden: false, label: null, vitals: null });

test('an old table file reads as before: a token without up has no up, and is written back without one', () => {
  const t = accepted(parseTableFile({ tokens: [{ id: 'a', char: 'rin', p: [1, 0, 2], ry: 0.5 }] }, 'example')).tokens[0];
  assert.equal('up' in t, false);
  assert.deepEqual(t, { id: 'a', char: 'rin', p: [1, 0, 2], ry: 0.5, hidden: false, label: null, vitals: null });
  assert.equal(printTable({ scene: 'example', tokens: [t] }).includes('"up"'), false);
});

test('a file that writes up as +Y reads it as a floor: no up member, and none written back', () => {
  for (const up of [[0, 1, 0], [0, 3, 0], [0.00001, 1, 0]]) {
    const t = accepted(parseTableFile({ tokens: [{ id: 'a', char: 'rin', p: [1, 0, 2], ry: 0.5, up }] }, 'example')).tokens[0];
    assert.equal('up' in t, false, JSON.stringify(up));
    assert.deepEqual(t, { id: 'a', char: 'rin', p: [1, 0, 2], ry: 0.5, hidden: false, label: null, vitals: null });
    assert.equal(printTable({ scene: 'example', tokens: [t] }).includes('"up"'), false);
  }
});

test('a token on a wall keeps its up through the file: read, printed after ry, read again the same', () => {
  const raw = { tokens: [{ id: 'a', char: 'rin', p: [2, 1.5, 0], ry: 1, up: [-2, 0, 0] }] };
  const once = accepted(parseTableFile(raw, 'example'));
  assert.deepEqual(once.tokens[0].up, [-1, 0, 0]);
  const text = printTable(once);
  assert.ok(text.indexOf('"ry"') < text.indexOf('"up"') && text.indexOf('"up"') < text.indexOf('"hidden"'), text);
  const twice = accepted(parseTableFile(JSON.parse(text), 'example'));
  assert.deepEqual(twice, once);
  const slanted = accepted(parseTableFile({ tokens: [{ id: 'a', char: 'rin', p: [0, 3, 0], up: [0.3, -0.9, 0.1] }] }, 'x')).tokens[0].up!;
  assert.deepEqual(accepted(parseTableFile({ tokens: [{ id: 'a', char: 'rin', p: [0, 3, 0], up: slanted }] }, 'x')).tokens[0].up, slanted);
});

test('an up that is no direction leaves that figurine out of the file with a warning, and is refused in a request', () => {
  for (const [up, code] of [[[0, 0, 0], 'range'], [[0, 1], 'type']] as const) {
    const r = parseTableFile({ tokens: [{ id: 'a', char: 'rin', p: [0, 0, 0], up }, { id: 'b', char: 'rin', p: [0, 0, 0] }] }, 'x');
    assert.deepEqual(accepted(r).tokens.map((t) => t.id), ['b']);
    const warnings = r.ok ? r.warnings : [];
    const w = warnings.find((i) => i.path === '/tokens/0' && i.code === code && i.level === 'warn');
    assert.ok(w && w.msg.includes('/tokens/0/up'), JSON.stringify(warnings));
  }
  refusedAt(READ['token:move']({ id: 'tok1', p: [0, 0, 0], up: [0, 'y', 0], final: true }), '/up', 'type');
  refusedAt(READ['token:move']({ id: 'tok1', p: [0, 0, 0], up: [0, 0, 0], final: true }), '/up', 'range');
  refusedAt(READ['token:add']({ char: 'rin', at: [[0, 0, 0]], up: [Number.NaN, 1, 0] }), '/up', 'range');
});

test('token:move and token:add carry an optional up, read as a unit vector; without it they read as before', () => {
  assert.deepEqual(accepted(READ['token:move']({ id: 'tok1', p: [1, 2, 3], ry: 0.5, up: [0, 0, -1], final: true })),
    { id: 'tok1', p: [1, 2, 3], ry: 0.5, up: [0, 0, -1], final: true });
  assert.deepEqual(accepted(READ['token:move']({ id: 'tok1', p: [1, 2, 3], up: [0, -3, 0], final: false })).up, [0, -1, 0]);
  assert.equal('up' in accepted(READ['token:move']({ id: 'tok1', p: [1, 2, 3], final: true })), false);
  assert.deepEqual(accepted(READ['token:add']({ char: 'rin', at: [[0, 3, 0]], up: [0, -1, 0] })).up, [0, -1, 0]);
  assert.equal('up' in accepted(READ['token:add']({ char: 'rin', at: [[0, 0, 0]] })), false);
});

test('a token on a floor gives every viewer the same view as before: no up member', () => {
  const t = floorToken();
  for (const level of ['public', 'owner', 'gm'] as const) {
    const v = viewToken(t, 7, level);
    assert.equal('up' in v, false, level);
  }
  assert.deepEqual(viewToken(t, 7, 'public'), { rev: 7, id: 't1', char: 'rin', p: [1, 0, 2], ry: 0.5, label: null, hidden: false, vitals: null });
});
test('up is public: every viewer of a token on a ceiling gets a copy of it, and nothing else changes', () => {
  const t: Token = { ...floorToken(), p: [1, 3, 2], up: [0, -1, 0], hidden: true, vitals: { hp: 3, hpMax: 7, hpTemp: 0, counters: [] } };
  const pub = viewToken(t, 1, 'public');
  assert.deepEqual(pub.up, [0, -1, 0]);
  assert.notEqual(pub.up, t.up);
  assert.equal(pub.hidden, false);
  assert.equal(pub.vitals, null);
  assert.deepEqual(viewToken(t, 1, 'owner').up, [0, -1, 0]);
  const gm = viewToken(t, 1, 'gm');
  assert.deepEqual(gm.up, [0, -1, 0]);
  assert.equal(gm.hidden, true);
  const { up: _gone, ...floor } = t;
  const { up: _view, ...rest } = gm;
  assert.deepEqual(rest, viewToken(floor, 1, 'gm'));
});
