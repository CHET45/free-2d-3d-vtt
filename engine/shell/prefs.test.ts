// engine/shell/prefs.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultPrefs, migrateFollow, OLD_FOLLOW_KEY, readPrefs, SHELL_KEY, writePrefs, type KeyValue } from './prefs.ts';

function memory(start: Record<string, string> = {}): KeyValue & { data: Record<string, string> } {
  const data = { ...start };
  return {
    data,
    get: (k) => data[k] ?? null,
    set: (k, v) => {
      if (v === null) delete data[k];
      else data[k] = v;
    },
  };
}

test('nothing stored reads as the defaults', () => {
  assert.deepEqual(readPrefs(memory()), defaultPrefs());
  assert.deepEqual(defaultPrefs(), { size: 'm', rows: 1, cols: 6, follow: null, widths: {}, floats: {}, floating: [] });
});

test('what was written is read back', () => {
  const kv = memory();
  const p = { size: 'l' as const, rows: 3, cols: 11, follow: false, widths: { sheet: 520 }, floats: { sheet: { x: 40, y: 60, w: 480, h: 600 } }, floating: ['sheet'] };
  writePrefs(kv, p);
  assert.deepEqual(readPrefs(kv), p);
});

test('garbage and a broken record read as the defaults', () => {
  assert.deepEqual(readPrefs(memory({ [SHELL_KEY]: 'not json' })), defaultPrefs());
  assert.deepEqual(readPrefs(memory({ [SHELL_KEY]: '[1,2]' })), defaultPrefs());
  assert.deepEqual(readPrefs(memory({ [SHELL_KEY]: '{"size":"huge","widths":7,"floats":null}' })), defaultPrefs());
});

test('bad members are dropped one by one, good ones stay', () => {
  const stored = JSON.stringify({
    size: 's',
    widths: { sheet: 500, console: 'wide', evil: 1e9, tiny: 3 },
    floats: { sheet: { x: 10, y: 10, w: 400, h: 300 }, bad: { x: 'a', y: 0, w: 1, h: 1 }, small: { x: 0, y: 0, w: 10, h: 10 } },
  });
  assert.deepEqual(readPrefs(memory({ [SHELL_KEY]: stored })), {
    size: 's',
    rows: 1,
    cols: 6,
    follow: null,
    widths: { sheet: 500 },
    floats: { sheet: { x: 10, y: 10, w: 400, h: 300 } },
    floating: [],
    follow: null,
  });
});

test('no more than sixteen tabs are remembered', () => {
  const widths: Record<string, number> = {};
  for (let i = 0; i < 40; i++) widths[`t${i}`] = 400;
  const read = readPrefs(memory({ [SHELL_KEY]: JSON.stringify({ size: 'm', widths, floats: {} }) }));
  assert.equal(Object.keys(read.widths).length, 16);
});

test('the floating tabs are a list of ids: strings of at most 40 characters, at most sixteen, each once', () => {
  const long = 'x'.repeat(41);
  const many = Array.from({ length: 30 }, (_, i) => `t${i}`);
  const read = (floating: unknown) => readPrefs(memory({ [SHELL_KEY]: JSON.stringify({ size: 'm', widths: {}, floats: {}, floating }) })).floating;
  assert.deepEqual(read(['gm', 'sheet', 'gm', 7, null, long, { id: 'x' }]), ['gm', 'sheet']);
  assert.deepEqual(read(many), many.slice(0, 16));
  assert.deepEqual(read('gm'), []);
  assert.deepEqual(read({ gm: true }), []);
});

test('rows and cells in a row: whole numbers 1..4 and 3..40, anything else the default', () => {
  const read = (over: Record<string, unknown>) => {
    const p = readPrefs(memory({ [SHELL_KEY]: JSON.stringify({ size: 'm', ...over }) }));
    return [p.rows, p.cols];
  };
  assert.deepEqual(read({ rows: 4, cols: 40 }), [4, 40]);
  assert.deepEqual(read({ rows: 1, cols: 3 }), [1, 3]);
  assert.deepEqual(read({ rows: 9, cols: 2 }), [1, 6]);
  assert.deepEqual(read({ rows: 0, cols: 41 }), [1, 6]);
  assert.deepEqual(read({ rows: 2.5, cols: 'x' }), [1, 6]);
  assert.deepEqual(read({ rows: '2', cols: null }), [1, 6]);
});

test('a record of stage 1 without the new members reads with their defaults and keeps its widths', () => {
  const stage1 = JSON.stringify({ size: 'l', widths: { sheet: 520, gm: 700 }, floats: {}, floating: ['gm'] });
  assert.deepEqual(readPrefs(memory({ [SHELL_KEY]: stage1 })), {
    size: 'l', rows: 1, cols: 6, follow: null, widths: { sheet: 520, gm: 700 }, floats: {}, floating: ['gm'],
  });
});

// ── the camera follows the turn: kept here, its row is drawn in the menu «⋯» ──

test('«the camera follows the turn» is read back when it is a boolean, and null (the page\'s default) otherwise', () => {
  const read = (follow: unknown) => readPrefs(memory({ [SHELL_KEY]: JSON.stringify({ size: 'm', follow }) })).follow;
  assert.equal(read(true), true);
  assert.equal(read(false), false);
  assert.equal(read('1'), null);
  assert.equal(read(null), null);
  assert.equal(read(undefined), null);
  assert.equal(defaultPrefs().follow, null);
});

test('the old key of the strip\'s switch is read once, moved into the record and removed', () => {
  for (const [old, want] of [['1', true], ['0', false]] as const) {
    const kv = memory({ [OLD_FOLLOW_KEY]: old });
    const p = readPrefs(kv);
    assert.equal(migrateFollow(kv, p), true);
    assert.equal(p.follow, want);
    assert.equal(kv.data[OLD_FOLLOW_KEY], undefined);
    assert.equal(migrateFollow(kv, p), false, 'once');
  }
});

test('a value already in the record wins over the old key, which goes all the same; garbage is dropped', () => {
  const kv = memory({ [OLD_FOLLOW_KEY]: '1', [SHELL_KEY]: JSON.stringify({ follow: false }) });
  const p = readPrefs(kv);
  assert.equal(migrateFollow(kv, p), true);
  assert.equal(p.follow, false);
  assert.equal(kv.data[OLD_FOLLOW_KEY], undefined);
  const bad = memory({ [OLD_FOLLOW_KEY]: 'yes' });
  const q = readPrefs(bad);
  migrateFollow(bad, q);
  assert.equal(q.follow, null);
  assert.equal(bad.data[OLD_FOLLOW_KEY], undefined);
});
