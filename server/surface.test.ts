// A figurine on a surface on the server: the GM puts it on a wall or a ceiling, players stay on floors, and every
// message that says where a figurine stands carries its surface.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { nameKey } from '../shared/ids.ts';
import { DEFAULT_SWITCHES } from '../shared/model.ts';
import type { Vec3 } from '../shared/model.ts';
import type { Actor } from '../shared/view.ts';
import { moveOf } from './fanout.ts';
import { castResolve, tokenAdd, tokenMove } from './ops.ts';
import type { OpEnv, OpResult } from './ops.ts';
import { makeAbility, makeChar, makeToken, testHooks } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';

const GM: Actor = { role: 'gm' };
const MIO: Actor = { role: 'player', name: 'Мио', key: nameKey('Мио') };

function opEnv(): OpEnv {
  let n = 0;
  return { now: () => Date.UTC(2026, 10, 17, 20, 0, 0), newId: () => `gen${String(++n).padStart(9, '0')}`, random: () => 0.5, hooks: testHooks() };
}

/** Rin is Mio's and knows the dash; the curse is the GM's template; both stand on the floor. */
function table(): World {
  return memoryWorld({
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['dash', 'strike'] }),
      makeChar('curse', { kind: 'npc', unique: false, name: 'Проклятие', vitals: { hp: 28, hpMax: 28, hpTemp: 0, counters: [] } }),
    ],
    tokens: [
      makeToken('t-rin', 'rin', { p: [1, 0, 1] }),
      makeToken('t-curse', 'curse', { p: [0, 0, 0], label: 'Проклятие 1', vitals: { hp: 28, hpMax: 28, hpTemp: 0, counters: [] } }),
    ],
    abilities: [makeAbility('strike'), makeAbility('dash', { target: { kind: 'point', relocate: 'caster' } })],
    settings: { ...DEFAULT_SWITCHES },
  });
}

function ok<T>(r: OpResult<T>): T {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.data;
}
const code = <T>(r: OpResult<T>) => (r.ok ? 'ok' : r.code);

const WALL: Vec3 = [-1, 0, 0];
const CEILING: Vec3 = [0, -1, 0];

describe('the GM puts a figurine on a wall or a ceiling', () => {
  test('a move with the normal of a wall face sets the feet and up; the revision stays', () => {
    const w = table();
    const rev = w.rev('token', 't-curse', 'public');
    const r = ok(tokenMove(w, GM, { id: 't-curse', p: [4.9, 1.4, 2], ry: 0.5, up: WALL, final: true }));
    assert.deepEqual(r.token.p, [4.9, 1.4, 2]);
    assert.deepEqual(r.token.up, WALL);
    assert.deepEqual(w.token('t-curse')!.up, WALL);
    assert.equal(w.token('t-curse')!.ry, 0.5);
    assert.equal(w.rev('token', 't-curse', 'public'), rev);
  });

  test('on a ceiling; and a move with +Y puts it back on the floor without an up member', () => {
    const w = table();
    ok(tokenMove(w, GM, { id: 't-curse', p: [2, 3, 2], up: CEILING, final: true }));
    assert.deepEqual(w.token('t-curse')!.up, CEILING);
    ok(tokenMove(w, GM, { id: 't-curse', p: [2, 0, 2], up: [0, 1, 0], final: true }));
    assert.equal('up' in w.token('t-curse')!, false);
  });

  test('a move without up keeps the surface, as a move without ry keeps the facing: a turn on the wall stays on it', () => {
    const w = table();
    ok(tokenMove(w, GM, { id: 't-curse', p: [4.9, 1.4, 2], up: WALL, final: true }));
    ok(tokenMove(w, GM, { id: 't-curse', p: [4.9, 1.4, 2], ry: 1.2, final: true }));
    assert.deepEqual(w.token('t-curse')!.up, WALL);
    assert.equal(w.token('t-curse')!.ry, 1.2);
  });

  test('the GM adds figurines straight onto a ceiling; without up they stand on the floor as before', () => {
    const w = table();
    const { ids } = ok(tokenAdd(w, GM, { char: 'curse', at: [[1, 3, 1], [2, 3, 1]], up: CEILING }, opEnv()));
    for (const id of ids) assert.deepEqual(w.token(id)!.up, CEILING);
    const plain = ok(tokenAdd(w, GM, { char: 'curse', at: [[1, 0, 4]] }, opEnv()));
    assert.equal('up' in w.token(plain.ids[0])!, false);
  });
});

describe('players stay on floors', () => {
  test('a player may not put a figurine on a wall or a ceiling, by a move or by adding one', () => {
    const w = table();
    assert.equal(code(tokenMove(w, MIO, { id: 't-rin', p: [4.9, 1.4, 2], up: WALL, final: true })), 'forbidden');
    assert.equal(code(tokenMove(w, MIO, { id: 't-rin', p: [2, 3, 2], up: CEILING, final: true })), 'forbidden');
    assert.deepEqual(w.token('t-rin')!.p, [1, 0, 1]);
    assert.equal('up' in w.token('t-rin')!, false);
    const fresh = memoryWorld({ chars: [makeChar('aoi', { kind: 'pc', unique: true, owner: 'Мио', name: 'Ада' })], settings: { ...DEFAULT_SWITCHES } });
    assert.equal(code(tokenAdd(fresh, MIO, { char: 'aoi', at: [[0, 3, 0]], up: CEILING }, opEnv())), 'forbidden');
  });

  test('a player\'s move with a floor normal is a move on the floor', () => {
    const w = table();
    ok(tokenMove(w, MIO, { id: 't-rin', p: [2, 0, 2], up: [0, 1, 0], final: true }));
    assert.equal('up' in w.token('t-rin')!, false);
  });

  test('a tilted floor normal is stored as the floor, for a player and for the GM: no figurine leans on a floor', () => {
    const w = table();
    ok(tokenMove(w, MIO, { id: 't-rin', p: [2, 0, 2], up: [0.6, 0.8, 0], final: true }));
    assert.equal('up' in w.token('t-rin')!, false);
    ok(tokenMove(w, GM, { id: 't-curse', p: [2, 0, 3], up: [0, 0.7071, 0.7071], final: true }));
    assert.equal('up' in w.token('t-curse')!, false);
    const { ids } = ok(tokenAdd(w, GM, { char: 'curse', at: [[1, 0, 4]], up: [0.6, 0.8, 0] }, opEnv()));
    assert.equal('up' in w.token(ids[0])!, false);
    // the GM's wall and ceiling normals stay as they are, a slanted one included
    ok(tokenMove(w, GM, { id: 't-curse', p: [2, 3, 3], up: [0.3, -0.9539, 0], final: true }));
    assert.deepEqual(w.token('t-curse')!.up, [0.3, -0.9539, 0]);
  });

  test('a player who drags an own figurine off the wall the GM hung it on puts it on a floor; a turn in place keeps the wall', () => {
    const w = table();
    ok(tokenMove(w, GM, { id: 't-rin', p: [4.9, 1.4, 2], up: WALL, final: true }));
    ok(tokenMove(w, MIO, { id: 't-rin', p: [4.9, 1.4, 2], ry: 2, final: true }));
    assert.deepEqual(w.token('t-rin')!.up, WALL);
    ok(tokenMove(w, MIO, { id: 't-rin', p: [3, 0, 2], final: true }));
    assert.equal('up' in w.token('t-rin')!, false);
  });
});

describe('what tells where a figurine stands', () => {
  test('the move message carries up only off a floor', () => {
    const w = table();
    assert.deepEqual(moveOf(w.token('t-curse')!, true), { id: 't-curse', p: [0, 0, 0], ry: 0, final: true });
    ok(tokenMove(w, GM, { id: 't-curse', p: [2, 3, 2], up: CEILING, final: true }));
    const m = moveOf(w.token('t-curse')!, false);
    assert.deepEqual(m, { id: 't-curse', p: [2, 3, 2], ry: 0, up: CEILING, final: false });
    assert.notEqual(m.up, w.token('t-curse')!.up);
  });

  test('a cast that relocates its caster lands it on a floor; one that only turns it keeps its wall', () => {
    const w = table();
    ok(tokenMove(w, GM, { id: 't-rin', p: [4.9, 1.4, 2], up: WALL, final: true }));
    const aim = (token: string | null, point: Vec3 | null, dest: Vec3 | null) => ({ token, point, targets: [], dest });
    const turned = ok(castResolve(w, GM, { ability: 'strike', caster: 't-rin', aim: aim('t-curse', null, null) }, opEnv(), 0));
    assert.deepEqual(w.token('t-rin')!.up, WALL);
    assert.deepEqual(turned.moved?.up, WALL);
    const moved = ok(castResolve(w, GM, { ability: 'dash', caster: 't-rin', aim: aim(null, [3, 0, 3], [3, 0, 3]) }, opEnv(), 0));
    assert.deepEqual(w.token('t-rin')!.p, [3, 0, 3]);
    assert.equal('up' in w.token('t-rin')!, false);
    assert.equal(moved.moved !== null && 'up' in moved.moved, false);
  });
});
