// «Закончить бой» of the GM and «Закончил ход» of a player: what the round, the order and the lasting things are after
// them, who may press, and what a press that came late does.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { nameKey } from '../shared/ids.ts';
import { DEFAULT_SWITCHES } from '../shared/model.ts';
import type { Condition, SceneObject, TokenEffect, TurnState } from '../shared/model.ts';
import { fromLegacy } from '../shared/objects/v1-kit.ts';
import type { TurnOp } from '../shared/protocol.ts';
import { viewTurn } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import { captureWorld, changeLines } from './chronicle-diff.ts';
import { objectSet } from './object-ops.ts';
import { emptyObjects } from './objects.ts';
import { turnSet } from './ops.ts';
import type { OpEnv, Touched } from './ops.ts';
import { makeChar, makeToken, testHooks } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';

const GM: Actor = { role: 'gm' };
const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });
const ONE = player('Один');
const TWO = player('Два');

const env = (): OpEnv => ({ now: () => 1_000, newId: () => 'gen1', random: () => 0.5, hooks: testHooks() });

const cond = (id: string, left: number | null): Condition => ({ id, n: null, rounds: left === null ? null : { left, of: 3 } });
const effect = (id: string, left: number | null, round: number): TokenEffect => ({
  id, block: { type: 'code', effect: 'contour' }, color: '#7a5cff', t0: 0, seed: 1, ability: `ab-${id}`, name: id, by: 't-a', ends: left === null ? null : { left, of: 3 }, round,
});
const zone = (id: string, rounds: number | null): SceneObject => fromLegacy({
  id, body: { kind: 'zone', area: { shape: 'circle', r: 3 }, h: 3, look: { body: 'dome', pattern: 'hex', fill: 0.2, edge: 0.8, motion: 'still' }, color: '#2f3f7a' },
  tpl: null, base: null, name: id, note: '', gmNotes: '', p: [0, 0, 0], ry: 0, s: 1, hidden: false, gone: false, solid: false, walk: false,
  hp: 0, hpMax: 0, tough: 0, shatter: false, aura: null, wreck: null, rounds: rounds === null ? null : { left: rounds, of: 3 }, by: '', ability: null, cast: null, since: 0,
} as Parameters<typeof fromLegacy>[0], true);

/** a and b of the players, a hidden figurine h between them, a visible n of the GM's after. */
const order = (at: string | null, round = 1): TurnState => ({ round, queue: { at, list: ['t-a', 't-h', 't-b', 't-n'].map((token, i) => ({ token, init: 20 - i })) } });

function table(turn: TurnState | null): World {
  return memoryWorld({
    chars: [
      makeChar('a', { kind: 'pc', unique: true, owner: 'Один', conditions: [cond('poisoned', 2), cond('prone', null)] }),
      makeChar('b', { kind: 'pc', unique: true, owner: 'Два' }),
      makeChar('n', { kind: 'npc' }),
      makeChar('h', { kind: 'npc' }),
    ],
    tokens: [
      makeToken('t-a', 'a', { effects: [effect('short', 2, 5), effect('long', null, 5)] }), makeToken('t-b', 'b'),
      { ...makeToken('t-n', 'n'), vitals: { hp: 5, hpMax: 5, hpTemp: 0, counters: [] }, conditions: [cond('stunned', 1)] },
      makeToken('t-h', 'h', { hidden: true }),
    ],
    abilities: [],
    settings: { ...DEFAULT_SWITCHES },
    turn,
    env: { ...emptyObjects('example'), objects: [zone('fire', 2), zone('mist', null)] },
  });
}

function set(w: World, op: TurnOp, a: Actor = GM): Touched {
  const r = turnSet(w, a, op, env());
  if (!r.ok) assert.fail(r.code);
  return r.touched;
}
const code = (w: World, a: Actor, op: TurnOp) => {
  const r = turnSet(w, a, op, env());
  return r.ok ? 'ok' : r.code;
};
const at = (w: World) => `${w.turn?.round}${w.turn?.queue?.at}`;
const conds = (w: World) => [...w.char('a')!.conditions, ...(w.token('t-n')!.conditions ?? [])].map((c) => `${c.id}${c.rounds?.left ?? ''}`).join(' ');
const effects = (w: World) => (w.token('t-a')!.effects ?? []).map((e) => `${e.id}${e.ends?.left ?? ''}@${e.round}`).join(' ');
const zones = (w: World) => w.env.objects.map((o) => `${o.name}${o.traits.lasting?.left ?? ''}`).join(' ');

describe('«Закончить бой»', () => {
  test('round 1 and no order; what lasts keeps what is left of it, and effects count from the first round', () => {
    const w = table(order('t-b', 5));
    assert.equal(set(w, { kind: 'end' }).turn, true);
    assert.deepEqual(w.turn, { round: 1, over: true });
    assert.deepEqual([conds(w), effects(w), zones(w)], ['poisoned2 prone stunned1', 'short2@1 long@1', 'fire2 mist'], 'nothing is taken off unasked');
    assert.deepEqual(viewTurn(w, ONE), { round: 1, over: true });
    set(w, { kind: 'next' });
    assert.deepEqual(w.turn, { round: 2 });
    assert.deepEqual([conds(w), effects(w), zones(w)], ['poisoned1 prone', 'short1@1 long@1', 'fire1 mist']);
  });

  test('ticked, conditions and effects with a term go, and zones with one, which the undo of the objects gives back', () => {
    const w = table({ round: 3 });
    const touched = set(w, { kind: 'end', conditions: true });
    assert.deepEqual([conds(w), effects(w), zones(w)], ['prone', 'long@1', 'fire2 mist']);
    assert.ok(touched.chars.has('a') && touched.tokens.has('t-n') && touched.tokens.has('t-a'));
    // forgotten the first time: the same button once more, in a fight that is over
    assert.deepEqual([...set(w, { kind: 'end', zones: true }).objects!], ['fire']);
    assert.equal(zones(w), 'mist');
    assert.deepEqual(w.turn, { round: 1, over: true });
    assert.ok(objectSet(w, GM, { kind: 'undo', seq: w.env.seq }, env()).ok);
    assert.equal(zones(w), 'mist fire2');
  });

  test('nothing to end changes nothing; a player may not', () => {
    const w = table(null);
    assert.equal(set(w, { kind: 'end' }).turn, undefined);
    assert.equal(w.turn, null);
    assert.equal(code(w, ONE, { kind: 'end' }), 'forbidden');
  });

  test('«Назад» after it finds nothing, and the next fight never brings back what ran out in this one', () => {
    const w = table({ round: 4 });
    set(w, { kind: 'next' }); // the stun runs out
    assert.equal(conds(w), 'poisoned1 prone');
    set(w, { kind: 'end' });
    set(w, { kind: 'back' });
    assert.deepEqual(w.turn, { round: 1, over: true });
    set(w, { kind: 'next' });
    set(w, { kind: 'back' });
    assert.equal(conds(w), 'prone poisoned1');
  });

  test('the journal gets one line, «Бой окончен», also from the first round of an order', () => {
    for (const turn of [{ round: 6 }, order('t-a')]) {
      const w = table(turn);
      const before = captureWorld(w);
      set(w, { kind: 'end' });
      const lines = changeLines(before, w, { place: () => undefined }).filter((l) => l.kind.startsWith('turn:'));
      assert.deepEqual(lines, [{ kind: 'turn:stop', round: turn.round }]);
    }
  });
});

describe('«Закончил ход»', () => {
  test('the owner of the figurine whose turn it is passes it on; nobody else', () => {
    const w = table(order('t-b'));
    assert.equal(code(w, ONE, { kind: 'done', round: 1, at: 't-b' }), 'forbidden');
    assert.equal(code(w, { role: 'spectator' }, { kind: 'done', round: 1, at: 't-b' }), 'forbidden');
    set(w, { kind: 'done', round: 1, at: 't-a' }, ONE);
    assert.equal(at(w), '1t-b', 'not his turn: nothing moves');
    set(w, { kind: 'done', round: 1, at: 't-b' }, TWO);
    assert.equal(at(w), '1t-n');
    set(w, { kind: 'back' });
    assert.equal(at(w), '1t-b', '«Назад» returns it');
    assert.equal(code(w, ONE, { kind: 'pass' }), 'forbidden');
    assert.equal(code(w, ONE, { kind: 'done', round: 1, at: 't-h' }), 'not-found', 'a hidden figurine is not there');
  });

  test('pressed twice, or across the GM\'s own step, it skips nobody, whoever comes first', () => {
    const w = table(order('t-b'));
    const done = { kind: 'done', round: 1, at: 't-b' } as const;
    const pass = { kind: 'pass', round: 1, at: 't-b' } as const;
    for (const [a, b] of [[done, done], [done, pass], [pass, done], [pass, pass]] as const) {
      w.setTurn(order('t-b'));
      set(w, a, a.kind === 'done' ? TWO : GM);
      set(w, b, b.kind === 'done' ? TWO : GM);
      assert.equal(at(w), '1t-n', `${a.kind} ${b.kind}`);
    }
    set(w, { kind: 'pass' });
    set(w, done, TWO);
    assert.equal(at(w), '2t-a', 'a press of the round before');
    set(w, { kind: 'end' });
    set(w, { kind: 'done', round: 2, at: 't-a' }, ONE);
    assert.deepEqual(w.turn, { round: 1, over: true });
  });

  test('the last of the list begins the next round, and what lasts counts it once, with the GM\'s press at the same time too', () => {
    const last = (): World => table({ round: 1, queue: { at: 't-b', list: [{ token: 't-a', init: 2 }, { token: 't-b', init: 1 }] } });
    const byGm = last();
    set(byGm, { kind: 'pass' });
    const w = last();
    set(w, { kind: 'done', round: 1, at: 't-b' }, TWO);
    set(w, { kind: 'next', round: 1 });
    set(w, { kind: 'pass', round: 1, at: 't-b' });
    assert.equal(at(w), '2t-a');
    for (const see of [at, conds, effects, zones]) assert.equal(see(w), see(byGm));
    assert.equal(zones(w), 'fire1 mist');
    set(w, { kind: 'back' });
    assert.deepEqual([at(w), zones(w)], ['1t-b', 'fire2 mist']);
  });

  test('a hidden figurine that goes next stays untold: the player\'s order looks as before, and the answer is the same', () => {
    const w = table(order('t-a'));
    const before = viewTurn(w, ONE);
    const first = turnSet(w, ONE, { kind: 'done', round: 1, at: 't-a' }, env());
    assert.equal(at(w), '1t-h');
    assert.deepEqual(viewTurn(w, ONE), before);
    const again = turnSet(w, ONE, { kind: 'done', round: 1, at: 't-a' }, env());
    assert.equal(at(w), '1t-h', 'the hidden one is not skipped');
    assert.deepEqual(again.ok && again.data, first.ok && first.data);
    assert.doesNotMatch(JSON.stringify(viewTurn(w, TWO)), /t-h/);
  });
});
