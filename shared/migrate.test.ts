import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MIGRATIONS, SCHEMA, migrate } from './migrate.ts';
import type { Collection } from './migrate.ts';

const COLLECTIONS: Collection[] = ['characters', 'abilities', 'settings', 'tables', 'assets', 'state', 'objects', 'players', 'masks', 'walls', 'sketches'];

test('every collection is at version 1, the relay state, the characters and the objects at 2, and each older version has its step', () => {
  // characters went to 2 with the sheet of interface v2 (shared/migrate-character.test.ts), objects with their behaviours
  // under traits (shared/objects/migrate-objects.test.ts)
  assert.deepEqual(SCHEMA, { characters: 2, abilities: 1, settings: 1, tables: 1, assets: 1, state: 2, objects: 2, players: 1, masks: 1, walls: 1, sketches: 1, encounters: 1 });
  for (const c of COLLECTIONS) assert.equal(MIGRATIONS[c].length, SCHEMA[c] - 1, c);
});

test('a file without "v" is version 1, and a file of the current version passes as it is', () => {
  for (const c of COLLECTIONS.filter((x) => x !== 'state' && x !== 'characters' && x !== 'objects')) {
    const bare = { name: 'Рин', kind: 'pc' };
    assert.deepEqual(migrate(c, bare), { ok: true, raw: bare, from: 1 });
    const marked = { v: 1, name: 'Рин', kind: 'pc' };
    const done = migrate(c, marked);
    assert.deepEqual(done, { ok: true, raw: marked, from: 1 });
    // nothing to upgrade: the very object comes back
    assert.ok(done.ok && done.raw === marked);
  }
  const state = { v: 2, reveals: [], settings: { camLock: false } };
  assert.deepEqual(migrate('state', state), { ok: true, raw: state, from: 2 });
  const character = { v: 2, name: 'Рин', kind: 'pc' };
  const same = migrate('characters', character);
  assert.ok(same.ok && same.raw === character && same.from === 2);
  const bare = migrate('characters', { name: 'Рин', kind: 'pc' });
  assert.ok(bare.ok && bare.from === 1 && bare.raw.v === 2);
  const objects = { v: 2, scene: 'example', objects: [] };
  const kept = migrate('objects', objects);
  assert.ok(kept.ok && kept.raw === objects && kept.from === 2);
  const old = migrate('objects', { scene: 'example', objects: [] });
  assert.ok(old.ok && old.from === 1 && old.raw.v === 2);
});

test('a file written by a newer version of the code is not loaded', () => {
  for (const c of COLLECTIONS) {
    const r = migrate(c, { v: SCHEMA[c] + 1, name: 'из будущего' });
    assert.ok(!r.ok);
    assert.equal(r.issue.code, 'version');
    assert.equal(r.issue.path, '/v');
    assert.equal(r.issue.level, 'error');
    assert.equal(r.issue.msg, 'файл создан более новой версией');
  }
});

test('"v" must be a whole number from 1 up', () => {
  for (const v of [0, -1, 1.5, '1', null, true, [], {}, Number.NaN, Number.POSITIVE_INFINITY]) {
    const r = migrate('characters', { v, name: 'Рин' });
    assert.ok(!r.ok, String(v));
    assert.equal(r.issue.code, 'version');
    assert.equal(r.issue.path, '/v');
    assert.ok(r.issue.msg.length > 0 && !r.issue.msg.includes('\n'));
  }
});

// The file of the relay before the table: maps keyed by id, the players' dolls, no "v".
const OLD_STATE = `{
  "reveals": {
    "cache": { "id": "cache", "title": "Тайник", "level": "cellar", "object": { "uuid": "a1" }, "view": { "place": "vault" }, "to": null },
    "door": { "id": "door", "title": "Дверь", "level": "hall", "object": { "uuid": "b2" }, "view": { "target": [0, 1, 0], "offset": [2, 2, 2] }, "to": ["Катя"] }
  },
  "props": { "grate": { "id": "grate", "title": "Решётка", "level": "hall", "height": 2, "object": {}, "keys": [[0, 0]] } },
  "tokens": { "Катя": { "name": "Катя", "p": [1, 0, 2], "at": 1794510000000 } },
  "settings": { "camLock": true, "marks": false }
}`;

test('the relay state of the old server loses the dolls and the props, and its map of shown things becomes a list', () => {
  const old = JSON.parse(OLD_STATE);
  const r = migrate('state', old);
  assert.ok(r.ok);
  assert.equal(r.from, 1);
  assert.deepEqual(r.raw, {
    v: 2,
    reveals: [
      { id: 'cache', title: 'Тайник', level: 'cellar', object: { uuid: 'a1' }, view: { place: 'vault' }, to: null },
      { id: 'door', title: 'Дверь', level: 'hall', object: { uuid: 'b2' }, view: { target: [0, 1, 0], offset: [2, 2, 2] }, to: ['Катя'] },
    ],
    settings: { camLock: true, marks: false },
  });
  // the object that was read is left as it was
  assert.deepEqual(old, JSON.parse(OLD_STATE));
});

test('the step of the relay state takes any object without throwing', () => {
  const step = MIGRATIONS.state[0];
  assert.deepEqual(step({}), {});
  assert.deepEqual(step({ reveals: [] , settings: 5 }), { reveals: [], settings: 5 });
  assert.deepEqual(step({ reveals: null, tokens: 'x', props: [1] }), { reveals: null });
  assert.deepEqual(step({ reveals: 'text', other: { kept: true } }), { reveals: 'text', other: { kept: true } });
  assert.deepEqual(step({ reveals: {} }), { reveals: [] });
  const r = migrate('state', { reveals: 7 });
  assert.deepEqual(r, { ok: true, raw: { reveals: 7, v: 2 }, from: 1 });
});
