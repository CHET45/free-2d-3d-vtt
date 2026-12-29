// The fight by rounds on the server: the GM's «Следующий раунд» and «Назад» move one counter, the
// lasting things of the table count with it (conditions: sheet-play.test.ts; lasting effects: lasting.test.ts; zones:
// objects.test.ts), players act freely, a player takes off a zone his own cast left, and the
// table file keeps the round, reading one of the old fight by turns as its round.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { nameKey } from '../shared/ids.ts';
import { turnOp } from '../shared/validate/table.ts';
import { LIMITS } from '../shared/limits.ts';
import { DEFAULT_SWITCHES } from '../shared/model.ts';
import type { Character, SceneObject, Token, TurnState } from '../shared/model.ts';
import type { Actor } from '../shared/view.ts';
import { objectSet } from './object-ops.ts';
import { emptyObjects } from './objects.ts';
import { tokenAdd, tokenMove, tokenRemove, turnSet } from './ops.ts';
import type { OpEnv, OpResult } from './ops.ts';
import { fakeClock, makeChar, makeToken, removeScratch, scratch, testHooks, writeCampaign } from './testkit.ts';
import { memoryWorld, openWorld } from './world.ts';
import type { World } from './world.ts';
import { fromLegacy } from '../shared/objects/v1-kit.ts';
import type { LegacyObject } from '../shared/objects/v1-kit.ts';

after(removeScratch);

const NOW = Date.UTC(2026, 10, 18, 22, 0, 0);
const GM: Actor = { role: 'gm' };
const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });
const MIO = player('Мио');
const KATYA = player('Катя');

function opEnv(): OpEnv {
  let n = 0;
  return { now: () => NOW, newId: () => `gen${String(++n).padStart(9, '0')}`, random: () => 0.5, hooks: testHooks() };
}

function chars(): Character[] {
  return [
    makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }),
    makeChar('aoi', { kind: 'pc', unique: true, owner: 'Катя', name: 'Ада' }),
    makeChar('kaz', { kind: 'pc', unique: true, owner: 'Мио', name: 'Каз' }),
  ];
}

function tokens(): Token[] {
  return [makeToken('t-rin', 'rin', { p: [0, 0, 0] }), makeToken('t-aoi', 'aoi', { p: [0, 0, 4] })];
}

/** A dome Rin's cast left; and one of the GM's own. */
function domes(): SceneObject[] {
  const base = (id: string, cast: LegacyObject['cast'], by: string): SceneObject => fromLegacy({
    id, body: { kind: 'zone', area: { shape: 'circle', r: 3 }, h: 3, look: { body: 'dome', pattern: 'hex', fill: 0.2, edge: 0.8, motion: 'still' }, color: '#2f3f7a' },
    tpl: null, base: null, name: 'Барьер', note: '', gmNotes: '', p: [0, 0, 0], ry: 0, s: 1, hidden: false, gone: false, solid: false, walk: false,
    hp: 0, hpMax: 0, tough: 0, shatter: false, aura: null, wreck: null, rounds: null, by, ability: 'barrier', cast, since: 0,
  }, true);
  return [base('z-rin', { id: 'c1', token: 't-rin', char: 'rin' }, 'Мио'), base('z-gm', null, '')];
}

function table(o: { turn?: TurnState | null } = {}): World {
  return memoryWorld({
    chars: chars(),
    tokens: tokens(),
    abilities: [],
    settings: { ...DEFAULT_SWITCHES },
    turn: o.turn ?? null,
    env: { ...emptyObjects('example'), objects: domes() },
  });
}

const code = <T>(r: OpResult<T>) => (r.ok ? 'ok' : r.code);

describe('«Следующий раунд» and «Назад»', () => {
  test('the GM moves the counter on and back; the first round has nothing to take back; a player may not', () => {
    const w = table();
    const env = opEnv();
    assert.equal(code(turnSet(w, MIO, { kind: 'next' }, env)), 'forbidden');
    const r = turnSet(w, GM, { kind: 'next' }, env);
    assert.ok(r.ok && r.touched.turn === true);
    assert.deepEqual(w.turn, { round: 2 });
    turnSet(w, GM, { kind: 'next' }, env);
    assert.deepEqual(w.turn, { round: 3 });
    turnSet(w, GM, { kind: 'back' }, env);
    turnSet(w, GM, { kind: 'back' }, env);
    assert.deepEqual(w.turn, { round: 1 });
    const again = turnSet(w, GM, { kind: 'back' }, env);
    assert.equal(code(again), 'ok');
    assert.equal(again.ok && again.touched.turn, undefined, 'nothing to take back in the first round');
    assert.deepEqual(w.turn, { round: 1 });
  });

  test('«Назад» of two pages at once takes one round back, and one turn back in an order of turns; an older page names neither', () => {
    const w = table({ turn: { round: 3 } });
    const env = opEnv();
    for (let page = 0; page < 2; page++) assert.equal(code(turnSet(w, GM, { kind: 'back', round: 3, at: null }, env)), 'ok');
    assert.deepEqual(w.turn, { round: 2 });
    turnSet(w, GM, { kind: 'back' }, env);
    assert.deepEqual(w.turn, { round: 1 });
    turnSet(w, GM, { kind: 'queue', on: true }, env);
    turnSet(w, GM, { kind: 'join', tokens: ['t-rin', 't-aoi'] }, env);
    turnSet(w, GM, { kind: 'next' }, env);
    const list = w.turn!.queue!.list.map((s) => s.token);
    turnSet(w, GM, { kind: 'at', token: list[1]! }, env);
    for (let page = 0; page < 2; page++) turnSet(w, GM, { kind: 'back', round: 2, at: list[1]! }, env);
    assert.deepEqual([w.turn!.round, w.turn!.queue!.at], [2, list[0]], 'one turn for two presses');
    for (const op of [{ kind: 'back' }, { kind: 'back', round: 2, at: 't-rin' }]) assert.deepEqual(turnOp(op, '', [], {}), op);
  });

  test('the counter stops at the top of LIMITS.rounds', () => {
    const w = table({ turn: { round: LIMITS.rounds[1] } });
    const r = turnSet(w, GM, { kind: 'next' }, opEnv());
    assert.equal(r.ok && r.touched.turn, undefined);
    assert.deepEqual(w.turn, { round: LIMITS.rounds[1] });
  });
});

describe('players act freely', () => {
  test('in a fight an owner moves, removes and puts down his figurine; never another\'s', () => {
    const w = table({ turn: { round: 4 } });
    const env = opEnv();
    assert.equal(code(tokenMove(w, MIO, { id: 't-rin', p: [1, 0, 0], final: true })), 'ok');
    assert.equal(code(tokenMove(w, MIO, { id: 't-aoi', p: [1, 0, 0], final: true })), 'forbidden');
    assert.equal(code(tokenRemove(w, KATYA, ['t-rin'], env)), 'forbidden');
    assert.equal(code(tokenRemove(w, MIO, ['t-rin'], env)), 'ok');
    assert.equal(code(tokenAdd(w, MIO, { char: 'kaz', at: [[2, 0, 2]] }, env)), 'ok');
  });
});

describe('a zone a cast left', () => {
  test('the player whose cast left it takes it off; another player may not, nor take off the GM\'s own', () => {
    const w = table();
    const env = opEnv();
    assert.equal(code(objectSet(w, KATYA, { kind: 'remove', ids: ['z-rin'] }, env)), 'forbidden');
    assert.equal(code(objectSet(w, MIO, { kind: 'remove', ids: ['z-gm'] }, env)), 'forbidden');
    assert.equal(code(objectSet(w, MIO, { kind: 'remove', ids: ['z-rin'] }, env)), 'ok');
    assert.equal(w.object('z-rin'), undefined, 'the whole zone goes at once: its dome and its floor mark are one record');
    assert.equal(code(objectSet(w, GM, { kind: 'remove', ids: ['z-gm'] }, env)), 'ok');
  });
});

describe('the round and the files', () => {
  test('the table file keeps the round; a file of the old fight by turns reads as its round; the report names it', async () => {
    const root = scratch('turn-world');
    const campaignDir = path.join(root, 'campaign');
    const old = {
      round: 3, seq: 7, active: 'e-aoi', undo: [{ active: 'e-rin', round: 3, stood: null }],
      order: [{ id: 'e-rin', tokens: ['t-rin'], env: null, init: 12 }, { id: 'e-aoi', tokens: ['t-aoi'], env: null, init: 4 }],
    };
    writeCampaign(campaignDir, { chars: chars(), files: { 'tables/example.json': JSON.stringify({ scene: 'example', tokens: tokens(), turn: old }) } });
    const clock = fakeClock();
    const opened = await openWorld({
      campaignDir, scene: 'example', hooks: testHooks(), settings: { ...DEFAULT_SWITCHES }, assets: () => undefined,
      clock: clock.now, pollMs: 0, log: () => {},
    });
    const file = path.join(campaignDir, 'tables', 'example.json');
    const read = () => JSON.parse(fs.readFileSync(file, 'utf8')) as { tokens: unknown[]; turn?: unknown };
    try {
      const w = opened.world;
      assert.deepEqual(w.turn, { round: 3 });
      assert.ok(opened.report().includes('Раунд 3'));
      turnSet(w, GM, { kind: 'next' }, opEnv());
      await w.durable();
      assert.deepEqual(read().turn, { round: 4 });
      assert.equal(read().tokens.length, 2);
    } finally {
      await opened.close();
    }
  });
});
