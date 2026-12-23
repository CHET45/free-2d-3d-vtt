import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Issue } from '../issue.ts';
import { layoutKey, layoutPlace } from '../layout.ts';
import { parseLayoutFile } from './tokens.ts';

const CHARS = [
  { id: 'lot-01', name: 'Лот №01', image: 'tokens/lot01.webp', scale: 1.3, subtitle: '2-й ранг', gmNotes: 'Для мастера.' },
  { id: 'waiter', name: 'Официант', template: true },
];

function refused(raw: unknown): Issue[] {
  const r = parseLayoutFile(raw);
  assert.equal(r.ok, false);
  return r.ok ? [] : r.issues;
}

const has = (issues: Issue[], path: string, code: Issue['code']) =>
  assert.ok(issues.some((i) => i.path === path && i.code === code && i.level === 'error'), `${path} [${code}] in ${JSON.stringify(issues)}`);

test('a layout reads its characters with their defaults and each figurine with one place', () => {
  const r = parseLayoutFile({
    v: 1,
    characters: CHARS,
    tokens: [{ char: 'lot-01', uv: [0.31034, 0.2475] }, { char: 'waiter', at: [10, 26.4], label: 'Официант', hidden: true }],
  });
  assert.ok(r.ok);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.value.characters, [
    { id: 'lot-01', name: 'Лот №01', kind: 'npc', template: false, image: 'tokens/lot01.webp', scale: 1.3, subtitle: '2-й ранг', gmNotes: 'Для мастера.', hp: null, existing: false },
    { id: 'waiter', name: 'Официант', kind: 'npc', template: true, image: null, scale: 1, subtitle: '', gmNotes: '', hp: null, existing: false },
  ]);
  assert.deepEqual(r.value.tokens, [
    { char: 'lot-01', uv: [0.3103, 0.2475], label: null, hidden: false },
    { char: 'waiter', at: [10, 26.4], label: 'Официант', hidden: true },
  ]);
});

test('a figurine has exactly one place, inside the picture for uv', () => {
  const chars = [CHARS[1]];
  has(refused({ characters: chars, tokens: [{ char: 'waiter' }] }), '/tokens/0', 'invariant');
  has(refused({ characters: chars, tokens: [{ char: 'waiter', uv: [0.5, 0.5], at: [1, 1] }] }), '/tokens/0', 'invariant');
  has(refused({ characters: chars, tokens: [{ char: 'waiter', uv: [1.2, 0.5] }] }), '/tokens/0/uv/0', 'range');
  has(refused({ characters: chars, tokens: [{ char: 'waiter', uv: [0.5] }] }), '/tokens/0/uv', 'type');
  has(refused({ characters: chars, tokens: [{ char: 'waiter', at: [-1, 3] }] }), '/tokens/0/at/0', 'range');
});

test('every figurine names a character of the file, and its character and label tell it from the others', () => {
  has(refused({ characters: [CHARS[1]], tokens: [{ char: 'ghost', at: [1, 1] }] }), '/tokens/0/char', 'ref');
  const twice = refused({
    characters: [CHARS[1]],
    tokens: [{ char: 'waiter', at: [1, 1], label: 'Официант' }, { char: 'waiter', at: [2, 2], label: 'Официант' }],
  });
  has(twice, '/tokens/1/label', 'invariant');
  assert.ok(parseLayoutFile({
    characters: [CHARS[1]],
    tokens: [{ char: 'waiter', at: [1, 1], label: 'Официант 1' }, { char: 'waiter', at: [2, 2], label: 'Официант 2' }],
  }).ok);
});

test('characters: ids once each, no player character as a template, pictures beside the layout only', () => {
  has(refused({ characters: [CHARS[1], CHARS[1]], tokens: [] }), '/characters/1/id', 'invariant');
  has(refused({ characters: [{ id: 'rin', name: 'Рин', kind: 'pc', template: true }], tokens: [] }), '/characters/0/template', 'invariant');
  for (const image of ['../secret.png', '/abs/x.png', 'tokens/x.gif', 'C:\\x.png', 'a/../b.png']) {
    has(refused({ characters: [{ id: 'x', name: 'X', image }], tokens: [] }), '/characters/0/image', 'format');
  }
  has(refused({ characters: [{ id: 'x', name: 'X', scale: 9 }], tokens: [] }), '/characters/0/scale', 'range');
  has(refused({ characters: [{ id: 'Bad Id', name: 'X' }], tokens: [] }), '/characters/0/id', 'format');
});

test('a newer version is refused; an unknown key and a character without figurines are warnings', () => {
  has(refused({ v: 2, characters: [], tokens: [] }), '/v', 'version');
  const r = parseLayoutFile({ characters: [CHARS[1], { id: 'spare', name: 'Запасной' }], tokens: [{ char: 'waiter', at: [1, 1], note: 'x' }] });
  assert.ok(r.ok);
  assert.deepEqual(r.warnings.map((w) => [w.path, w.code]), [['/tokens/0/note', 'unknown-key'], ['/characters/1', 'ref']]);
});

test('uv turns into metres by the width of the map and the proportions of its picture; at stays as it is', () => {
  const map = { width: 30, height: 44.978 };
  assert.deepEqual(layoutPlace({ char: 'x', uv: [0.5, 0.25], label: null, hidden: false }, map), [15, 11.245]);
  assert.deepEqual(layoutPlace({ char: 'x', at: [3, 4], label: null, hidden: false }, null), [3, 4]);
  assert.equal(layoutPlace({ char: 'x', uv: [0.5, 0.5], label: null, hidden: false }, null), null);
  assert.notEqual(layoutKey('a', null), layoutKey('a', 'Официант'));
});
