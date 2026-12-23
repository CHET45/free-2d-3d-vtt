// B3 on the server: rests, conditions with their tick by the round of the table, death saves; what the sockets of the GM and two players
// get of them.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { nameKey } from '../shared/ids.ts';
import { defaultSettings, DEFAULT_SWITCHES } from '../shared/model.ts';
import type { Character, Counter } from '../shared/model.ts';
import type { SheetOp } from '../shared/protocol.ts';
import type { Actor, CharGm, CharSheet } from '../shared/view.ts';
import { viewOf } from '../shared/view.ts';
import { createFanout } from './fanout.ts';
import { charPatch, tokenPatch, turnSet } from './ops.ts';
import type { OpEnv, OpResult } from './ops.ts';
import type { SocketData, TableSocket } from './session.ts';
import { makeChar, makeToken, testHooks } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';

const GM: Actor = { role: 'gm' };
const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });
const MOONBEAM = player('Moonbeam');
const BAZ = player('Baz');

function opEnv(): OpEnv {
  let n = 0;
  let t = Date.UTC(2026, 10, 18, 20);
  return { now: () => (t += 1000), newId: () => `gen${String(++n).padStart(9, '0')}`, random: () => 0.5, hooks: testHooks() };
}

const counter = (id: string, name: string, cur: number, max: number | null, reset: Counter['reset']): Counter => ({ id, name, cur, max, reset, pinned: true });

/** Илья is Moonbeam's, Акира is Baz's; the guard is an NPC, the shade a hidden NPC. */
function table(o: { lock?: boolean; ilya?: Partial<Character> } = {}): World {
  const ilya = makeChar('ilya-druzhinin', {
    kind: 'pc', unique: true, owner: 'Moonbeam', name: 'Илья Дружинин',
    vitals: {
      hp: 4, hpMax: 7, hpTemp: 0,
      counters: [
        counter('ce', 'Проклятая энергия', 1, 5, 'long'),
        counter('limit', 'Лимит Созидания', 3, 5, 'short'),
        counter('ammo', 'Патроны', 12, 15, 'none'),
        counter('dice', 'Кости хитов', 0, 2, 'long'),
      ],
    },
    ...o.ilya,
  });
  return memoryWorld({
    chars: [
      ilya,
      makeChar('akira', { kind: 'pc', unique: true, owner: 'Baz', name: 'Акира' }),
      makeChar('guard', { kind: 'npc', unique: true, name: 'Страж' }),
      makeChar('shade', { kind: 'npc', unique: true, name: 'Тень' }),
    ],
    tokens: [makeToken('t-ilya', 'ilya-druzhinin'), makeToken('t-akira', 'akira'), makeToken('t-guard', 'guard'), makeToken('t-shade', 'shade', { hidden: true })],
    settings: { ...DEFAULT_SWITCHES, lockSheets: o.lock ?? false },
    campaign: defaultSettings(),
  });
}

const code = (r: OpResult<unknown>) => (r.ok ? 'ok' : r.code);
function ok<T>(r: OpResult<T>): T {
  assert.ok(r.ok, JSON.stringify(r));
  return r.data;
}
const ops = (w: World, a: Actor, id: string, list: SheetOp[], env = opEnv(), vitals?: { hp: number }) =>
  charPatch(w, a, { id, set: { ops: list, ...(vitals ? { vitals } : {}) } }, env);

describe('rests', () => {
  test('a long rest on Илья returns exactly the counters marked long and short; hit points stay', () => {
    const w = table();
    ok(ops(w, MOONBEAM, 'ilya-druzhinin', [{ op: 'rest', kind: 'long' }]));
    const c = w.char('ilya-druzhinin')!;
    assert.deepEqual(c.vitals.counters.map((x) => [x.id, x.cur]), [['ce', 5], ['limit', 5], ['ammo', 12], ['dice', 2]]);
    assert.equal(c.vitals.hp, 4);
  });

  test('a short rest returns only the counters marked short; a locked sheet leaves rests to the owner', () => {
    const w = table({ lock: true });
    ok(ops(w, MOONBEAM, 'ilya-druzhinin', [{ op: 'rest', kind: 'short' }]));
    assert.deepEqual(w.char('ilya-druzhinin')!.vitals.counters.map((x) => x.cur), [1, 5, 12, 0]);
    assert.equal(code(ops(w, BAZ, 'ilya-druzhinin', [{ op: 'rest', kind: 'long' }])), 'forbidden');
  });
});

describe('death saves', () => {
  test('they are kept at 0 hit points and below; a heal above 0 clears them; marks sent while standing are not kept', () => {
    const w = table({ ilya: { vitals: { hp: 0, hpMax: 7, hpTemp: 0, counters: [] } } });
    ok(ops(w, MOONBEAM, 'ilya-druzhinin', [{ op: 'set', set: { deathSaves: { ok: 1, fail: 2 } } }]));
    assert.deepEqual(w.char('ilya-druzhinin')!.deathSaves, { ok: 1, fail: 2 });
    ok(ops(w, MOONBEAM, 'ilya-druzhinin', [], opEnv(), { hp: 3 }));
    assert.deepEqual(w.char('ilya-druzhinin')!.deathSaves, { ok: 0, fail: 0 });
    ok(ops(w, MOONBEAM, 'ilya-druzhinin', [{ op: 'set', set: { deathSaves: { ok: 2, fail: 0 } } }]));
    assert.deepEqual(w.char('ilya-druzhinin')!.deathSaves, { ok: 0, fail: 0 });
  });
});

const next = (w: World, env: OpEnv) => ok(turnSet(w, GM, { kind: 'next' }, env));
const back = (w: World, env: OpEnv) => ok(turnSet(w, GM, { kind: 'back' }, env));

describe('conditions and the round of the table', () => {
  test('a condition of 2 rounds lasts the round it was put on in and the next; one without rounds stays', () => {
    const w = table();
    const env = opEnv();
    ok(ops(w, GM, 'ilya-druzhinin', [{ op: 'condition', id: 'stunned', set: { rounds: 2 } }, { op: 'condition', id: 'prone', set: {} }], env));
    const left = () => w.char('ilya-druzhinin')!.conditions.map((c) => (c.rounds ? `${c.id} ${c.rounds.left}/${c.rounds.of}` : c.id));
    assert.deepEqual(left(), ['stunned 2/2', 'prone']);
    next(w, env);
    assert.deepEqual(left(), ['stunned 1/2', 'prone']);
    next(w, env);
    assert.equal(w.turn!.round, 3);
    assert.deepEqual(left(), ['prone']);
  });

  test('«Назад» gives a round back; a condition that ran out comes back past the round it ran out in', () => {
    const w = table();
    const env = opEnv();
    ok(ops(w, GM, 'akira', [{ op: 'condition', id: 'poisoned', set: { rounds: 1 } }], env));
    ok(ops(w, GM, 'ilya-druzhinin', [{ op: 'condition', id: 'stunned', set: { rounds: 2 } }], env));
    next(w, env);
    assert.equal(w.char('ilya-druzhinin')!.conditions[0].rounds!.left, 1);
    assert.deepEqual(w.char('akira')!.conditions, []);
    back(w, env);
    assert.equal(w.char('ilya-druzhinin')!.conditions[0].rounds!.left, 2);
    assert.deepEqual(w.char('akira')!.conditions.map((c) => [c.id, c.rounds!.left]), [['poisoned', 1]]);
    next(w, env);
    assert.deepEqual(w.char('akira')!.conditions, []);
  });

  test('«Назад» in the first round changes nothing', () => {
    const w = table();
    const env = opEnv();
    ok(ops(w, GM, 'ilya-druzhinin', [{ op: 'condition', id: 'stunned', set: { rounds: 1 } }], env));
    const r = turnSet(w, GM, { kind: 'back' }, env);
    assert.equal(code(r), 'ok');
    assert.equal(w.turn, null);
    assert.equal(w.char('ilya-druzhinin')!.conditions.length, 1);
  });
});

// ── A template's figurines: each its own conditions and death saves ─────────

/** Five curses of one template, each figurine with its own vitals; the first at 0 hit points; the fifth hidden. */
function curses(): World {
  const w = table();
  w.putChar(makeChar('curse', { kind: 'npc', unique: false, name: 'Проклятие', vitals: { hp: 9, hpMax: 9, hpTemp: 0, counters: [] } }));
  for (let i = 1; i <= 5; i++) {
    w.putToken(makeToken(`c${i}`, 'curse', { label: `Проклятие ${i}`, hidden: i === 5, vitals: { hp: i === 1 ? 0 : 9, hpMax: 9, hpTemp: 0, counters: [] } }));
  }
  return w;
}

describe("a template's figurines", () => {
  test("death saves are the figurine's: marked at its 0 hit points, kept, the other figurines and the template untouched; a heal clears them", () => {
    const w = curses();
    const env = opEnv();
    ok(tokenPatch(w, GM, { id: 'c1', deathSaves: { ok: 1, fail: 2 } }, env));
    assert.deepEqual(w.token('c1')!.deathSaves, { ok: 1, fail: 2 });
    assert.equal(w.token('c2')!.deathSaves, undefined);
    assert.deepEqual(w.char('curse')!.deathSaves, { ok: 0, fail: 0 });
    ok(tokenPatch(w, GM, { id: 'c1', vitals: { hp: 3 } }, env));
    assert.equal(w.token('c1')!.deathSaves, undefined);
    // marks sent while it stands are not kept
    ok(tokenPatch(w, GM, { id: 'c2', deathSaves: { ok: 1, fail: 0 } }, env));
    assert.equal(w.token('c2')!.deathSaves, undefined);
  });

  test("a condition is the figurine's alone and ticks with the round of the table", () => {
    const w = curses();
    const env = opEnv();
    ok(tokenPatch(w, GM, { id: 'c3', conditions: [{ id: 'prone', set: { rounds: 1 } }, { id: 'Горит', set: {} }] }, env));
    assert.deepEqual(w.token('c3')!.conditions!.map((c) => c.id), ['prone', 'Горит']);
    assert.equal(w.token('c2')!.conditions, undefined);
    assert.deepEqual(w.char('curse')!.conditions, []);
    next(w, env);
    assert.deepEqual(w.token('c3')!.conditions!.map((c) => c.id), ['Горит']);
    ok(tokenPatch(w, GM, { id: 'c3', conditions: [{ id: 'Горит', set: null }] }, env));
    assert.equal(w.token('c3')!.conditions, undefined);
  });

  test("a unique character's figurine has no sheet of its own: its conditions go to the character", () => {
    const w = curses();
    const r = tokenPatch(w, GM, { id: 't-guard', conditions: [{ id: 'prone', set: {} }] }, opEnv());
    assert.equal(code(r), 'bad-input');
    assert.equal(code(tokenPatch(w, GM, { id: 't-guard', deathSaves: { ok: 1, fail: 0 } }, opEnv())), 'bad-input');
  });

  test("another player may not change a figurine of the GM's template", () => {
    const w = curses();
    assert.equal(code(tokenPatch(w, BAZ, { id: 'c2', conditions: [{ id: 'prone', set: {} }] }, opEnv())), 'forbidden');
    assert.equal(code(tokenPatch(w, BAZ, { id: 'c5', deathSaves: { ok: 1, fail: 0 } }, opEnv())), 'not-found');
  });
});

// ── Sockets that record what they are sent ───────────────────────────────────

function probe(actor: Actor): { socket: TableSocket; frames: string[] } {
  const frames: string[] = [];
  const record = (event: string, ...args: unknown[]) => {
    frames.push(`${event} ${JSON.stringify(args)}`);
    return true;
  };
  const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
  return { frames, socket: { data, emit: record, volatile: { emit: record } } as unknown as TableSocket };
}

describe('what the sockets get', () => {
  test("GM, P1 and P2: a template figurine's conditions and death saves reach the GM only, a hidden one's never a player", () => {
    const w = curses();
    const sockets = { gm: probe(GM), p1: probe(MOONBEAM), p2: probe(BAZ) };
    const fan = createFanout(w, () => Object.values(sockets).map((p) => p.socket));
    fan.attach(sockets.gm.socket, GM);
    fan.attach(sockets.p1.socket, MOONBEAM);
    fan.attach(sockets.p2.socket, BAZ);
    const env = opEnv();
    const run = (r: OpResult<unknown>) => {
      assert.ok(r.ok, JSON.stringify(r));
      fan.sync(r.touched);
    };
    run(tokenPatch(w, GM, { id: 'c5', vitals: { hp: 0 }, conditions: [{ id: 'ZQXV-СКРЫТАЯ', set: { rounds: 1 } }], deathSaves: { ok: 2, fail: 1 } }, env));
    assert.deepEqual(w.token('c5')!.deathSaves, { ok: 2, fail: 1 });
    run(tokenPatch(w, GM, { id: 'c1', conditions: [{ id: 'ZQXV-ВИДНАЯ', set: { rounds: 1 } }], deathSaves: { ok: 1, fail: 2 } }, env));
    for (let i = 0; i < 2; i++) run(turnSet(w, GM, { kind: 'next' }, env));
    const all = (p: { frames: string[] }) => p.frames.join('\n');
    assert.ok(all(sockets.gm).includes('ZQXV-СКРЫТАЯ') && all(sockets.gm).includes('ZQXV-ВИДНАЯ'));
    for (const p of [sockets.p1, sockets.p2]) {
      assert.ok(!all(p).includes('ZQXV'), "a player got a template figurine's condition");
      assert.ok(!all(p).includes('"ok":2,"fail":1') && !all(p).includes('"ok":1,"fail":2'), "a player got a template figurine's death saves");
      assert.ok(!all(p).includes('"c5"'), 'a player heard of the hidden figurine');
    }
    assert.equal(w.token('c5')!.conditions, undefined, "the tick took the hidden figurine's condition off");
  });

  test('GM, P1 and P2: a hidden NPC\'s conditions and death saves never reach a player, before, during and after the tick', () => {
    const w = table();
    const sockets = { gm: probe(GM), p1: probe(MOONBEAM), p2: probe(BAZ) };
    const fan = createFanout(w, () => Object.values(sockets).map((p) => p.socket));
    fan.attach(sockets.gm.socket, GM);
    fan.attach(sockets.p1.socket, MOONBEAM);
    fan.attach(sockets.p2.socket, BAZ);
    const env = opEnv();
    const run = (r: OpResult<unknown>) => {
      assert.ok(r.ok, JSON.stringify(r));
      fan.sync(r.touched);
    };
    run(ops(w, GM, 'shade', [{ op: 'condition', id: 'ZQXV-ТЕНЬ', set: { rounds: 1 } }, { op: 'set', set: { deathSaves: { ok: 2, fail: 1 } } }], env, { hp: 0 }));
    run(ops(w, GM, 'ilya-druzhinin', [{ op: 'condition', id: 'ZQXV-ИЛЬЯ', set: { rounds: 1 } }], env));
    run(turnSet(w, GM, { kind: 'next' }, env));
    run(turnSet(w, GM, { kind: 'next' }, env));
    const all = (p: { frames: string[] }) => p.frames.join('\n');
    assert.ok(all(sockets.gm).includes('ZQXV-ТЕНЬ'), 'the GM gets the hidden NPC\'s condition');
    for (const p of [sockets.p1, sockets.p2]) {
      assert.ok(!all(p).includes('ZQXV-ТЕНЬ'), 'a player got the hidden NPC\'s condition');
      assert.ok(!all(p).includes('"fail":1'), 'a player got the hidden NPC\'s death saves');
    }
    // the owner gets his own conditions and their tick; the other player does not read Илья's sheet
    assert.ok(all(sockets.p1).includes('ZQXV-ИЛЬЯ'));
    assert.ok(!all(sockets.p2).includes('ZQXV-ИЛЬЯ'));
    assert.deepEqual(w.char('shade')!.conditions, [], 'the tick took the hidden NPC\'s condition off');
    assert.deepEqual(w.char('ilya-druzhinin')!.conditions, []);
    // the views as they stand: the GM reads both, the owner his own
    assert.deepEqual((viewOf(w, GM).chars.find((c) => c.id === 'shade') as CharGm).deathSaves, { ok: 2, fail: 1 });
    assert.equal(viewOf(w, BAZ).chars.some((c) => c.id === 'shade'), false);
    assert.equal((viewOf(w, MOONBEAM).chars.find((c) => c.id === 'ilya-druzhinin') as CharSheet).view, 'sheet');
  });
});
