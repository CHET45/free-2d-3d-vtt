// The mirror holds what the server sent. Every case feeds plain objects shaped like the server's events
// and reads back the maps and the changes that were reported.

import { PROTOCOL } from '../../../shared/protocol.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SWITCHES } from '../../../shared/model.ts';
import { emptyMirror, reduce } from './mirror.ts';

const LOOK = { kind: 'standee', color: '#c8644a', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };
const SWITCHES = { camLock: false, lockSheets: false, grid: true };
const CAMPAIGN = {
  title: 'Кампания',
  statLabels: ['СИЛ', 'ЛОВ', 'ТЕЛ', 'ИНТ', 'МДР', 'ХАР'],
  policy: { claims: true, playerCreate: true, playerUploads: true, playerModels: false, playerDraw: true, anyDevice: false, maxOwned: 4 },
};

const card = (id, over = {}) => ({
  view: 'card', rev: 1, id, kind: 'pc', owner: null, name: id, subtitle: '', portrait: null, look: LOOK,
  hp: { hp: 10, hpMax: 10, hpTemp: 0 }, ...over,
});
const token = (id, char, over = {}) => ({ rev: 1, id, char, p: [0, 0, 0], ry: 0, label: null, hidden: false, vitals: null, ...over });
const ability = (id, over = {}) => ({
  view: 'public', rev: 1, id, name: id, icon: { glyph: '✦', color: '#3355ff' }, description: '', cost: '', range: null,
  target: { kind: 'self' }, ...over,
});

function snapshot(table = {}, over = {}) {
  return {
    protocol: PROTOCOL, now: 1_000, scene: 'example', you: { role: 'player', name: 'Аня' },
    reveals: [], props: [], settings: SWITCHES, roster: [], link: null,
    table: { campaign: CAMPAIGN, chars: [], tokens: [], abilities: [], ...table },
    casts: [], problems: [], fxCatalog: 0, ...over,
  };
}

/** A mirror that already holds two characters, three figurines and an ability. */
function filled() {
  const m = emptyMirror();
  reduce(m, {
    type: 'snapshot',
    snapshot: snapshot({
      chars: [card('yuli'), card('mirra')],
      tokens: [token('t1', 'yuli', { p: [1, 0, 1] }), token('t2', 'yuli', { p: [2, 0, 2] }), token('t3', 'mirra')],
      abilities: [ability('punch')],
    }),
  });
  return m;
}

/** Changes in a fixed order, so that a test does not depend on the order they were collected in. */
const norm = (changes) =>
  changes
    .map((c) => (c.ids ? { ...c, ids: [...c.ids].sort() } : c))
    .sort((a, b) => a.topic.localeCompare(b.topic));

const keys = (map) => [...map.keys()].sort();

test('an empty mirror knows nobody and nothing, and its switches are its own copy', () => {
  const m = emptyMirror();
  assert.deepEqual(m.me, { role: 'spectator', name: '' });
  assert.deepEqual(m.settings, SWITCHES);
  assert.notEqual(m.settings, DEFAULT_SWITCHES);
  m.settings.lockSheets = true;
  assert.equal(emptyMirror().settings.lockSheets, false);
  assert.equal(m.chars.size + m.tokens.size + m.abilities.size, 0);
  assert.deepEqual(m.roster, []);
  assert.deepEqual(m.problems, []);
  assert.equal(m.campaign.policy.maxOwned, 4);
});

test('a snapshot replaces everything and reports every collection as changed, positions inside tokens', () => {
  const m = filled();
  const problem = { file: 'characters/x.json', kind: 'syntax', level: 'error', issues: [], at: 5, entity: null, serving: 'nothing', pending: false, actions: [] };
  const changes = reduce(m, {
    type: 'snapshot',
    snapshot: snapshot(
      { campaign: { ...CAMPAIGN, title: 'Токио' }, chars: [card('nadya')], tokens: [token('t9', 'nadya')], abilities: [] },
      { you: { role: 'gm', name: '' }, settings: { ...SWITCHES, lockSheets: true }, roster: [{ name: 'Аня', screens: 2 }], problems: [problem] },
    ),
  });
  assert.deepEqual(m.me, { role: 'gm', name: '' });
  assert.equal(m.campaign.title, 'Токио');
  assert.equal(m.settings.lockSheets, true);
  assert.deepEqual(keys(m.chars), ['nadya']);
  assert.deepEqual(keys(m.tokens), ['t9']);
  assert.deepEqual(keys(m.abilities), []);
  assert.deepEqual(m.roster, [{ name: 'Аня', screens: 2 }]);
  assert.deepEqual(m.problems, [problem]);
  assert.deepEqual(
    norm(changes),
    ['abilities', 'campaign', 'chars', 'problems', 'roster', 'settings', 'tokens'].map((topic) => ({ topic })),
  );
});

test('a delta upserts first and removes after, in the order abilities, characters, figurines', () => {
  const m = filled();
  const changes = reduce(m, {
    type: 'delta',
    delta: {
      abilities: [ability('kick'), ability('punch', { name: 'Удар' })],
      chars: [card('nadya'), card('mirra', { name: 'Вершинина' })],
      tokens: [token('t4', 'nadya'), token('t5', 'mirra')],
      gone: { tokens: ['t1'], chars: ['mirra'], abilities: ['kick'] },
    },
  });
  assert.deepEqual(keys(m.abilities), ['punch'], 'an ability added and gone in one delta is gone');
  assert.equal(m.abilities.get('punch').name, 'Удар');
  assert.deepEqual(keys(m.chars), ['nadya', 'yuli'], 'a character upserted and gone in one delta is gone');
  assert.deepEqual(keys(m.tokens), ['t2', 't4'], 'the figurines of a gone character go too, new ones included');
  assert.deepEqual(norm(changes), [
    { topic: 'abilities', ids: ['kick', 'punch'] },
    { topic: 'chars', ids: ['mirra', 'nadya'] },
    { topic: 'tokens', ids: ['t1', 't3', 't4', 't5'] },
  ]);
});

test('a delta may carry the campaign settings', () => {
  const m = filled();
  const changes = reduce(m, { type: 'delta', delta: { campaign: { ...CAMPAIGN, title: 'Сибуя' } } });
  assert.equal(m.campaign.title, 'Сибуя');
  assert.deepEqual(changes, [{ topic: 'campaign' }]);
});

test('a figurine that only moved reports moves, any other difference reports tokens', () => {
  const m = filled();
  assert.deepEqual(reduce(m, { type: 'delta', delta: { tokens: [token('t1', 'yuli', { p: [5, 0, 5] })] } }), [{ topic: 'moves', ids: ['t1'] }]);
  assert.deepEqual(reduce(m, { type: 'delta', delta: { tokens: [token('t1', 'yuli', { p: [5, 0, 5], ry: 1 })] } }), [{ topic: 'moves', ids: ['t1'] }]);
  assert.deepEqual(reduce(m, { type: 'delta', delta: { tokens: [token('t1', 'yuli', { p: [5, 0, 5], ry: 1, label: 'Двойник' })] } }), [{ topic: 'tokens', ids: ['t1'] }]);
  assert.deepEqual(
    norm(reduce(m, { type: 'delta', delta: { tokens: [token('t1', 'yuli', { p: [6, 0, 6], ry: 1, label: null })] } })),
    [{ topic: 'moves', ids: ['t1'] }, { topic: 'tokens', ids: ['t1'] }],
  );
  assert.deepEqual(reduce(m, { type: 'delta', delta: { tokens: [token('t1', 'yuli', { p: [6, 0, 6], ry: 1 })] } }), [], 'nothing differs: nothing to report');
  assert.deepEqual(m.tokens.get('t1').p, [6, 0, 6]);
});

test('a figurine that is new reports tokens only', () => {
  const m = filled();
  assert.deepEqual(reduce(m, { type: 'delta', delta: { tokens: [token('t8', 'yuli', { p: [3, 0, 3] })] } }), [{ topic: 'tokens', ids: ['t8'] }]);
});

test('vitals of a figurine count as a difference', () => {
  const m = filled();
  const vitals = { hp: 4, hpMax: 9, hpTemp: 0, counters: [{ id: 'ce', name: 'ПЭ', cur: 1, max: null }] };
  assert.deepEqual(reduce(m, { type: 'delta', delta: { tokens: [token('t1', 'yuli', { p: [1, 0, 1], vitals })] } }), [{ topic: 'tokens', ids: ['t1'] }]);
  const next = { ...vitals, counters: [{ id: 'ce', name: 'ПЭ', cur: 2, max: null }] };
  assert.deepEqual(reduce(m, { type: 'delta', delta: { tokens: [token('t1', 'yuli', { p: [1, 0, 1], vitals: next })] } }), [{ topic: 'tokens', ids: ['t1'] }]);
});

test('token:move sets position and facing and reports moves', () => {
  const m = filled();
  const before = m.tokens.get('t1');
  assert.deepEqual(reduce(m, { type: 'token:move', move: { id: 't1', p: [7, 0, 7], ry: 2, final: false } }), [{ topic: 'moves', ids: ['t1'] }]);
  assert.deepEqual(m.tokens.get('t1'), { ...before, p: [7, 0, 7], ry: 2 });
  assert.deepEqual(before.p, [1, 0, 1], 'a figurine handed out earlier is not changed under its holder');
  assert.deepEqual(reduce(m, { type: 'token:move', move: { id: 't1', p: [7, 0, 7], ry: 2, final: true } }), [], 'the same spot again moves nothing');
});

test('held figurines keep their position and facing, and take everything else', () => {
  const m = filled();
  const held = new Set(['t1']);
  assert.deepEqual(reduce(m, { type: 'token:move', move: { id: 't1', p: [9, 0, 9], ry: 3, final: true } }, held), []);
  assert.deepEqual(m.tokens.get('t1').p, [1, 0, 1]);

  const changes = reduce(m, { type: 'delta', delta: { tokens: [token('t1', 'yuli', { p: [9, 0, 9], ry: 3, label: 'Двойник' })] } }, held);
  assert.deepEqual(changes, [{ topic: 'tokens', ids: ['t1'] }]);
  assert.deepEqual(m.tokens.get('t1'), token('t1', 'yuli', { p: [1, 0, 1], label: 'Двойник' }));

  assert.deepEqual(reduce(m, { type: 'delta', delta: { tokens: [token('t1', 'yuli', { p: [8, 0, 8], label: 'Двойник' })] } }, held), []);

  reduce(m, { type: 'snapshot', snapshot: snapshot({ chars: [card('yuli')], tokens: [token('t1', 'yuli', { p: [4, 0, 4], ry: 1 }), token('t2', 'yuli', { p: [4, 0, 4] })] }) }, held);
  assert.deepEqual(m.tokens.get('t1').p, [1, 0, 1], 'a snapshot leaves the figurine in hand where the hand is');
  assert.equal(m.tokens.get('t1').ry, 0);
  assert.deepEqual(m.tokens.get('t2').p, [4, 0, 4]);
});

test('a gone character takes its figurines', () => {
  const m = filled();
  const changes = reduce(m, { type: 'delta', delta: { gone: { chars: ['yuli'] } } });
  assert.deepEqual(keys(m.chars), ['mirra']);
  assert.deepEqual(keys(m.tokens), ['t3']);
  assert.deepEqual(norm(changes), [{ topic: 'chars', ids: ['yuli'] }, { topic: 'tokens', ids: ['t1', 't2'] }]);
});

test('events for unknown ids are ignored', () => {
  const m = filled();
  assert.deepEqual(reduce(m, { type: 'delta', delta: { gone: { tokens: ['ghost'], chars: ['nobody'], abilities: ['nothing'] } } }), []);
  assert.deepEqual(reduce(m, { type: 'token:move', move: { id: 'ghost', p: [1, 1, 1], ry: 0, final: true } }), []);
  assert.deepEqual(reduce(m, { type: 'delta', delta: {} }), []);
  assert.equal(m.tokens.has('ghost'), false);
});

test('switches, roster and problems replace what was there', () => {
  const m = filled();
  const live = { ...SWITCHES, lockSheets: true };
  assert.deepEqual(reduce(m, { type: 'settings', settings: live }), [{ topic: 'settings' }]);
  assert.deepEqual(m.settings, live);
  assert.notEqual(m.settings, live, 'a copy: the event object stays with its sender');

  assert.deepEqual(reduce(m, { type: 'roster', roster: [{ name: 'Боря', screens: 1 }] }), [{ topic: 'roster' }]);
  assert.deepEqual(m.roster, [{ name: 'Боря', screens: 1 }]);

  const one = { file: 'abilities/x.json', kind: 'schema', level: 'error', issues: [], at: 1, entity: { collection: 'abilities', id: 'x' }, serving: 'last-good', pending: false, actions: ['overwrite'] };
  assert.deepEqual(reduce(m, { type: 'problems', problems: [one] }), [{ topic: 'problems' }]);
  assert.deepEqual(reduce(m, { type: 'problems', problems: [] }), [{ topic: 'problems' }]);
  assert.deepEqual(m.problems, []);
});
