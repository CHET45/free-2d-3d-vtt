// A move with a path on the server: the start stamped by its clock, the pace kept within bounds, the end stored, the
// path kept until the next move, and who may send which path.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { nameKey } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import { DEFAULT_SWITCHES } from '../shared/model.ts';
import type { PathSeg, Vec3 } from '../shared/model.ts';
import { endFacing, pathDur } from '../shared/path.ts';
import type { Actor } from '../shared/view.ts';
import { viewToken } from '../shared/view.ts';
import { moveOf } from './fanout.ts';
import { castResolve, tokenMove, tokenPatch } from './ops.ts';
import type { OpEnv, OpResult } from './ops.ts';
import { makeAbility, makeChar, makeToken, testHooks } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';

const GM: Actor = { role: 'gm' };
const MIO: Actor = { role: 'player', name: 'Мио', key: nameKey('Мио') };
const NOW = Date.UTC(2026, 10, 17, 21, 0, 0);

function opEnv(now = NOW): OpEnv {
  let n = 0;
  return { now: () => now, newId: () => `gen${String(++n).padStart(9, '0')}`, random: () => 0.5, hooks: testHooks() };
}

/** Rin is Mio's and knows the dash; the curse is the GM's template; both stand on the floor. */
function table(): World {
  return memoryWorld({
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['dash', 'strike'] }),
      makeChar('curse', { kind: 'npc', unique: false, name: 'Проклятие', vitals: { hp: 28, hpMax: 28, hpTemp: 0, counters: [] } }),
    ],
    tokens: [
      makeToken('t-rin', 'rin', { p: [0, 0, 0] }),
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

const FLOOR: Vec3 = [0, 1, 0];
const WALL: Vec3 = [-1, 0, 0];
const CEILING: Vec3 = [0, -1, 0];
const run: PathSeg = { kind: 'run', points: [[0, 0, 0], [4, 0, 0]], up: FLOOR };
const climb: PathSeg = { kind: 'climb', points: [[4, 0, 0], [4, 3, 0]], up: WALL };
const ceiling: PathSeg = { kind: 'ceiling', points: [[4, 3, 0], [2, 3, 0]], up: CEILING };
const drop: PathSeg = { kind: 'drop', points: [[2, 3, 0], [2, 0, 0]], up: FLOOR };
const OVER = [run, climb, ceiling];

describe('the GM sends a figurine along a path', () => {
  test('the token takes the end, the facing along it, and the path with the start of the server clock', () => {
    const w = table();
    const rev = w.rev('token', 't-curse', 'public');
    const { token } = ok(tokenMove(w, GM, { id: 't-curse', p: [9, 9, 9], up: FLOOR, final: true, path: { segs: OVER, speed: 3 } }, opEnv()));
    assert.deepEqual(token.p, [2, 3, 0], 'the end of the way, whatever p says');
    assert.deepEqual(token.up, CEILING, 'the normal of the end, whatever up says');
    assert.equal(token.ry, endFacing(OVER, 0));
    assert.deepEqual(token.path, { t0: NOW, dur: 3_000, segs: OVER });
    assert.deepEqual(w.token('t-curse'), token);
    assert.equal(w.rev('token', 't-curse', 'public'), rev, 'a move, not an edit');
  });

  test('a facing in the request turns the figurine at the end; without a pace the default one', () => {
    const w = table();
    const { token } = ok(tokenMove(w, GM, { id: 't-curse', p: [2, 0, 0], ry: 1.5, final: true, path: { segs: [run, climb, ceiling, drop] } }, opEnv()));
    assert.equal(token.ry, 1.5);
    assert.equal('up' in token, false, 'the end is on a floor');
    assert.equal(token.path?.dur, pathDur([run, climb, ceiling, drop]));
  });

  test('the pace is kept within the bounds of the server, and a long way lasts no more than LIMITS.pathMs', () => {
    const w = table();
    const fast = ok(tokenMove(w, GM, { id: 't-curse', p: [0, 0, 0], final: true, path: { segs: OVER, speed: 900 } }, opEnv())).token;
    assert.equal(fast.path?.dur, Math.round((9 / LIMITS.pathSpeed[1]) * 1000));
    const slow = ok(tokenMove(w, GM, { id: 't-curse', p: [0, 0, 0], final: true, path: { segs: OVER, speed: 0 } }, opEnv())).token;
    assert.equal(slow.path?.dur, Math.round((9 / LIMITS.pathSpeed[0]) * 1000));
    const far: PathSeg = { kind: 'run', points: [[2, 0, 0], [800, 0, 0]], up: FLOOR };
    const long = ok(tokenMove(w, GM, { id: 't-curse', p: [0, 0, 0], final: true, path: { segs: [far], speed: 1 } }, opEnv())).token;
    assert.equal(long.path?.dur, LIMITS.pathMs);
  });

  test('the path is a copy: the request changed later changes nothing', () => {
    const w = table();
    const segs: PathSeg[] = [{ kind: 'swing', points: [[0, 0, 0], [1, 1, 0]], up: FLOOR, holds: [[1, 2, 0]] }];
    ok(tokenMove(w, GM, { id: 't-curse', p: [1, 1, 0], final: true, path: { segs } }, opEnv()));
    segs[0].points[0][0] = 7;
    segs[0].holds![0][0] = 7;
    assert.deepEqual(w.token('t-curse')!.path?.segs[0], { kind: 'swing', points: [[0, 0, 0], [1, 1, 0]], up: FLOOR, holds: [[1, 2, 0]] });
  });
});

describe('the path lasts until the next change of the place', () => {
  test('a move without a path takes it away, as does a cast that turns or relocates the figurine', () => {
    const w = table();
    ok(tokenMove(w, GM, { id: 't-curse', p: [0, 0, 0], final: true, path: { segs: OVER } }, opEnv()));
    ok(tokenMove(w, GM, { id: 't-curse', p: [0, 0, 0], up: FLOOR, final: true }, opEnv()));
    assert.equal('path' in w.token('t-curse')!, false);
    assert.equal('up' in w.token('t-curse')!, false);

    const aim = (token: string | null, point: Vec3 | null, dest: Vec3 | null) => ({ token, point, targets: [], dest });
    ok(tokenMove(w, GM, { id: 't-rin', p: [0, 0, 0], final: true, path: { segs: [run] } }, opEnv()));
    const turned = ok(castResolve(w, GM, { ability: 'strike', caster: 't-rin', aim: aim('t-curse', null, null) }, opEnv(), 0));
    assert.equal('path' in w.token('t-rin')!, false);
    assert.equal(turned.moved !== null && 'path' in turned.moved, false);
    ok(tokenMove(w, GM, { id: 't-rin', p: [0, 0, 0], final: true, path: { segs: [run] } }, opEnv()));
    ok(castResolve(w, GM, { ability: 'dash', caster: 't-rin', aim: aim(null, [3, 0, 3], [3, 0, 3]) }, opEnv(), 0));
    assert.equal('path' in w.token('t-rin')!, false);
  });

  test('an edit of the figurine that leaves its place keeps the path', () => {
    const w = table();
    ok(tokenMove(w, GM, { id: 't-curse', p: [0, 0, 0], final: true, path: { segs: OVER } }, opEnv()));
    ok(tokenPatch(w, GM, { id: 't-curse', label: 'Проклятие у потолка' }, opEnv()));
    assert.equal(w.token('t-curse')!.path?.t0, NOW);
  });

  test('a later path starts at its own moment', () => {
    const w = table();
    ok(tokenMove(w, GM, { id: 't-curse', p: [0, 0, 0], final: true, path: { segs: [run] } }, opEnv()));
    ok(tokenMove(w, GM, { id: 't-curse', p: [0, 0, 0], final: true, path: { segs: [{ ...run, points: [[4, 0, 0], [0, 0, 0]] }] } }, opEnv(NOW + 5_000)));
    assert.equal(w.token('t-curse')!.path?.t0, NOW + 5_000);
    assert.deepEqual(w.token('t-curse')!.p, [0, 0, 0]);
  });
});

describe('who may send which path', () => {
  test('a player sends their figurine on foot: run, leap, drop, ladder and climb, ending on a floor', () => {
    const w = table();
    const segs: PathSeg[] = [
      { kind: 'run', points: [[0, 0, 0], [2, 0, 0]], up: FLOOR },
      { kind: 'climb', points: [[2, 0, 0], [2, 2, 0]], up: WALL },
      { kind: 'leap', points: [[2, 2, 0], [4, 2, 0]], up: FLOOR },
      { kind: 'ladder', points: [[4, 2, 0], [4, 1, 0]], up: [0, 0, 1] },
      { kind: 'drop', points: [[4, 1, 0], [4, 0, 0]], up: FLOOR },
    ];
    const { token } = ok(tokenMove(w, MIO, { id: 't-rin', p: [4, 0, 0], final: true, path: { segs } }, opEnv()));
    assert.deepEqual(token.p, [4, 0, 0]);
    assert.equal('up' in token, false);
    assert.equal(token.path?.segs.length, 5);
  });

  test('a player’s path begins where the figurine stands, or where it is on the way it still goes; the GM’s anywhere', () => {
    const w = table();
    const from = (x: number): PathSeg[] => [{ kind: 'run', points: [[x, 0, 0], [x, 0, 3]], up: FLOOR }];
    const move = (segs: PathSeg[], now = NOW, a: Actor = MIO) => code(tokenMove(w, a, { id: 't-rin', p: [0, 0, 0], final: true, path: { segs } }, opEnv(now)));
    assert.equal(move(from(5)), 'stale');
    assert.deepEqual(w.token('t-rin')!.p, [0, 0, 0]);
    assert.equal(move([{ kind: 'run', points: [[0.8, 0, 0], [10, 0, 0]], up: FLOOR }]), 'ok');
    const half = w.token('t-rin')!.path!.dur / 2;
    assert.equal(move(from(1), NOW + half), 'stale', 'it has gone on from there');
    assert.equal(move(from(5.4), NOW + half), 'ok', 'turned off half way');
    assert.equal(move(from(50), NOW + 60_000, GM), 'ok');
  });

  test('a ceiling or a swing on the way, or an end off a floor, stays the GM’s', () => {
    const w = table();
    const swing: PathSeg = { kind: 'swing', points: [[4, 0, 0], [5, 1, 0], [6, 0, 0]], up: FLOOR, holds: [[5, 3, 0]] };
    assert.equal(code(tokenMove(w, MIO, { id: 't-rin', p: [2, 3, 0], final: true, path: { segs: [run, climb, ceiling, drop] } }, opEnv())), 'forbidden');
    assert.equal(code(tokenMove(w, MIO, { id: 't-rin', p: [6, 0, 0], final: true, path: { segs: [run, swing] } }, opEnv())), 'forbidden');
    assert.equal(code(tokenMove(w, MIO, { id: 't-rin', p: [4, 3, 0], final: true, path: { segs: [run, climb] } }, opEnv())), 'forbidden');
    assert.deepEqual(w.token('t-rin')!.p, [0, 0, 0], 'nothing changed');
    assert.equal('path' in w.token('t-rin')!, false);
    ok(tokenMove(w, GM, { id: 't-rin', p: [4, 3, 0], final: true, path: { segs: [run, climb] } }, opEnv()));
    assert.deepEqual(w.token('t-rin')!.up, WALL, 'the GM puts it on the wall at the end of a climb');
  });

  test('a player cannot walk a ceiling by naming it a run: a run, leap or drop lies on a floor, a climb or ladder never faces down', () => {
    const w = table();
    // the probe of the review: up a wall, along the ceiling called a run, down to the floor
    const probe: PathSeg[] = [
      { kind: 'climb', points: [[0, 0, 0], [0, 3, 0]], up: [1, 0, 0] },
      { kind: 'run', points: [[0, 3, 0], [6, 3, 0]], up: CEILING },
      { kind: 'drop', points: [[6, 3, 0], [6, 0, 0]], up: FLOOR },
    ];
    assert.equal(code(tokenMove(w, MIO, { id: 't-rin', p: [6, 0, 0], final: true, path: { segs: probe } }, opEnv())), 'forbidden');
    const astray: PathSeg[][] = [
      [{ kind: 'run', points: [[0, 0, 0], [0, 2, 0]], up: WALL }, { ...drop, points: [[0, 2, 0], [0, 0, 0]] }],
      [{ kind: 'leap', points: [[0, 0, 0], [2, 0, 0]], up: [0, 0.5, 0.866] }],
      [{ kind: 'drop', points: [[0, 1, 0], [0, 0, 0]], up: CEILING }, { kind: 'run', points: [[0, 0, 0], [1, 0, 0]], up: FLOOR }],
      [{ kind: 'climb', points: [[0, 0, 0], [0, 2, 0]], up: [0.6, -0.8, 0] }, { ...drop, points: [[0, 2, 0], [0, 0, 0]] }],
      [{ kind: 'ladder', points: [[0, 0, 0], [0, 2, 0]], up: CEILING }, { ...drop, points: [[0, 2, 0], [0, 0, 0]] }],
    ];
    for (const segs of astray) {
      assert.equal(code(tokenMove(w, MIO, { id: 't-rin', p: [0, 0, 0], final: true, path: { segs } }, opEnv())), 'forbidden', JSON.stringify(segs));
    }
    assert.equal('path' in w.token('t-rin')!, false, 'nothing changed');
    // a wall that leans over a little is still a wall, a slope is still a floor
    const fine: PathSeg[] = [
      { kind: 'run', points: [[0, 0, 0], [2, 0, 0]], up: [0, 0.8, 0.6] },
      { kind: 'climb', points: [[2, 0, 0], [2, 2, 0]], up: [-0.9, -0.436, 0] },
      { kind: 'drop', points: [[2, 2, 0], [2, 0, 0]], up: FLOOR },
    ];
    ok(tokenMove(w, MIO, { id: 't-rin', p: [2, 0, 0], final: true, path: { segs: fine } }, opEnv()));
    ok(tokenMove(w, GM, { id: 't-rin', p: [6, 0, 0], final: true, path: { segs: probe } }, opEnv()));
  });

  test('a path asks the same right to move the figurine as any move', () => {
    const w = table();
    assert.equal(code(tokenMove(w, MIO, { id: 't-curse', p: [4, 0, 0], final: true, path: { segs: [run] } }, opEnv())), 'forbidden');
    assert.equal(code(tokenMove(w, MIO, { id: 't-rin', p: [4, 0, 0], final: true, path: { segs: [run] } }, opEnv())), 'ok');
  });
});

describe('a path lives only while it runs', () => {
  test('after its end the move message and the views carry the end alone; an edit of the token drops it', () => {
    const w = table();
    ok(tokenMove(w, GM, { id: 't-curse', p: [0, 0, 0], final: true, path: { segs: OVER, speed: 3 } }, opEnv()));
    const t = w.token('t-curse')!;
    assert.ok(moveOf(t, true, NOW + 2_999).path);
    assert.equal('path' in moveOf(t, true, NOW + 3_000), false);
    assert.ok(viewToken(t, 1, 'public', { now: NOW + 2_999 }).path);
    assert.equal('path' in viewToken(t, 1, 'public', { now: NOW + 3_000 }), false);
    ok(tokenPatch(w, GM, { id: 't-curse', label: 'Проклятие у потолка' }, opEnv(NOW + 3_000)));
    assert.equal('path' in w.token('t-curse')!, false);
    assert.deepEqual(w.token('t-curse')!.p, [2, 3, 0], 'the end stays');
  });

  test('a figurine shown after a path it took hidden shows the end and never the route, even mid-way', () => {
    const w = table();
    ok(tokenPatch(w, GM, { id: 't-curse', hidden: true }, opEnv()));
    ok(tokenMove(w, GM, { id: 't-curse', p: [0, 0, 0], final: true, path: { segs: OVER, speed: 3 } }, opEnv()));
    ok(tokenPatch(w, GM, { id: 't-curse', hidden: false }, opEnv(NOW + 1_000)));
    assert.equal('path' in w.token('t-curse')!, false);
    assert.deepEqual(w.token('t-curse')!.p, [2, 3, 0]);
  });
});

describe('what tells where a figurine goes', () => {
  test('the move message and every view carry a copy of the path', () => {
    const w = table();
    ok(tokenMove(w, GM, { id: 't-curse', p: [0, 0, 0], final: true, path: { segs: OVER, speed: 3 } }, opEnv()));
    const t = w.token('t-curse')!;
    const m = moveOf(t, true);
    assert.deepEqual(m, { id: 't-curse', p: [2, 3, 0], ry: t.ry, up: CEILING, path: { t0: NOW, dur: 3_000, segs: OVER }, final: true });
    assert.notEqual(m.path, t.path);
    assert.notEqual(m.path?.segs[0].points, t.path?.segs[0].points);
    assert.deepEqual(viewToken(t, 1, 'public').path, t.path);
    ok(tokenMove(w, GM, { id: 't-curse', p: [0, 0, 0], up: FLOOR, final: true }, opEnv()));
    assert.equal('path' in moveOf(w.token('t-curse')!, true), false);
  });
});
