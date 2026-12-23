// The private checkpoint by itself (server/session-checkpoint.ts): what of a snapshot is refused, that a refusal changes
// nothing, and what a return leaves out because it is gone from the campaign. The writes that fail are in play-session.test.ts.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOOKS } from '../shared/schema.ts';
import { emptyObjects } from './objects.ts';
import { record } from './objects-testkit.ts';
import { captureCheckpoint, checkedCheckpoint, CheckpointError, prepareRestore, putLayout } from './session-checkpoint.ts';
import type { SessionCheckpoint } from './session-checkpoint.ts';
import { makeChar, makeToken } from './testkit.ts';
import { memoryWorld } from './world.ts';

const NOW = 1_000_000;

function setup() {
  const pc = (id: string) => makeChar(id, { kind: 'pc', unique: true, vitals: { hp: 8, hpMax: 10, hpTemp: 0, counters: [{ id: 'ce', name: 'ПЭ', cur: 5, max: 5, reset: 'long', pinned: true }] } });
  const w = memoryWorld({ chars: [pc('rin'), pc('ito')], tokens: [makeToken('t-rin', 'rin', { p: [1, 0, 2] }), makeToken('t-ito', 'ito', { p: [4, 0, 4] })] });
  w.setEnv({ ...emptyObjects('example'), objects: [record('crate', { p: [2, 0, 2] })] }, ['crate']);
  const relay = { reveals: [], props: [], settings: w.settings };
  return { w, taken: () => captureCheckpoint(w, relay, NOW, null) };
}
const state = (w: ReturnType<typeof setup>['w']) => JSON.stringify([[...w.chars()], [...w.tokens()], w.env, w.turn]);

test('a snapshot comes back as it was taken, through the disk', () => {
  const { w, taken } = setup();
  const kept = checkedCheckpoint(JSON.parse(JSON.stringify(taken())), 'example', HOOKS);
  w.putToken({ ...w.token('t-rin')!, p: [9, 0, 9] });
  w.dropToken('t-ito');
  w.putChar({ ...w.char('rin')!, name: 'Рин Ито', vitals: { ...w.char('rin')!.vitals, hp: 1 } });
  const fresh = prepareRestore(w, kept, NOW + 5000, HOOKS);
  putLayout(w, fresh);
  assert.deepEqual([...w.tokens()].map((t) => [t.id, t.p]), [['t-rin', [1, 0, 2]], ['t-ito', [4, 0, 4]]]);
  const rin = fresh.chars.find((c) => c.id === 'rin')!;
  assert.deepEqual([rin.vitals.hp, rin.name], [8, 'Рин Ито'], 'the hit points of then, the sheet of now');
});

test('a damaged snapshot is refused in words, whatever part of it is broken', () => {
  const { taken } = setup();
  const broken: Array<[string, unknown]> = [
    ['nothing', null],
    ['a string', 'снимок'],
    ['another version', { ...taken(), v: 2 }],
    ['another scene', { ...taken(), scene: 'forest' }],
    ['a moment that is none', { ...taken(), at: -1 }],
    ['no sheets', { ...taken(), chars: undefined }],
    ['a sheet twice', { ...taken(), chars: [...taken().chars, taken().chars[0]] }],
    ['hit points in words', { ...taken(), chars: [{ ...taken().chars[0], vitals: { hp: 'много' } }] }],
    ['a figurine nowhere', { ...taken(), tokens: [{ ...taken().tokens[0], p: [Number.NaN, 0, 0] }] }],
    ['things that are not a list', { ...taken(), objects: { ...taken().objects, objects: 'ящик' } }],
    ['no props', { ...taken(), relay: { ...taken().relay, props: undefined } }],
    ['a broken prop', { ...taken(), relay: { ...taken().relay, props: [{ id: 1 }] } }],
    ['broken doors', { ...taken(), walls: 'открыто' }],
  ];
  for (const [what, raw] of broken) assert.throws(() => checkedCheckpoint(raw, 'example', HOOKS), CheckpointError, what);
});

test('a return that cannot be made changes nothing: the world is touched only when all of it is ready', () => {
  const { w, taken } = setup();
  const kept = taken();
  w.putToken({ ...w.token('t-rin')!, p: [9, 0, 9] });
  // the sheet of today takes no such hit points
  const bad: SessionCheckpoint = structuredClone(kept);
  bad.chars[1].vitals.hp = 'нет' as never;
  const before = state(w);
  assert.throws(() => prepareRestore(w, bad, NOW, HOOKS), CheckpointError);
  assert.equal(state(w), before);
  prepareRestore(w, kept, NOW, HOOKS);
  assert.equal(state(w), before, 'nor does one that can: it only hands over what to put');
});

test('who left the campaign does not come back, and nothing holds on to them', () => {
  const { w, taken } = setup();
  w.putToken({ ...w.token('t-rin')!, carrier: { kind: 'token', id: 't-ito', offset: [0, 1, 0], ry: 0 } });
  const kept = taken();
  w.dropChar('ito');
  const fresh = prepareRestore(w, kept, NOW, HOOKS);
  assert.deepEqual(fresh.chars.map((c) => c.id), ['rin']);
  assert.deepEqual(fresh.tokens.map((t) => t.id), ['t-rin']);
  assert.equal(fresh.tokens[0].carrier, undefined);
});
