import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RollPart } from '../../shared/dice.ts';
import { LIMITS } from '../../shared/limits.ts';
import { LAND_MARGIN_MS, diceOfRoll, finalTurn, planThrow, restCircles, schedule, simTimeAt, valueOf, type Tray } from './plan.ts';
import { readFace, shapeOf } from './shapes.ts';
import { SIM_CAP } from './sim.ts';

const TRAY: Tray = { halfX: 9, halfZ: 4 };
const dice = (sides: 4 | 6 | 8 | 10 | 12 | 20 | 100, faces: number[], kept = faces.map(() => true)): RollPart =>
  ({ kind: 'dice', sign: 1, sides, faces, kept, keep: null, value: 0 });

test('the dice of a roll: one die per face, a d100 as a tens and a units d10, dropped dice marked', () => {
  const parts: RollPart[] = [
    dice(20, [17, 4], [true, false]),
    { kind: 'const', sign: 1, value: 5 },
    dice(100, [100, 7, 10, 90]),
  ];
  assert.deepEqual(diceOfRoll(parts), [
    { kind: 20, style: 'plain', value: 17, kept: true },
    { kind: 20, style: 'plain', value: 4, kept: false },
    { kind: 10, style: 'tens', value: 10, kept: true },
    { kind: 10, style: 'units', value: 10, kept: true },
    { kind: 10, style: 'tens', value: 10, kept: true },
    { kind: 10, style: 'units', value: 7, kept: true },
    { kind: 10, style: 'tens', value: 1, kept: true },
    { kind: 10, style: 'units', value: 10, kept: true },
    { kind: 10, style: 'tens', value: 9, kept: true },
    { kind: 10, style: 'units', value: 10, kept: true },
  ]);
});

test('a d100 pair reads back as the server value: 00 + 0 is 100', () => {
  for (let v = 1; v <= 100; v++) {
    const [tens, units] = diceOfRoll([dice(100, [v])]);
    assert.equal(valueOf(tens, units), v);
  }
});

test('200 scripted throws of each die stop with the server value up, read from the final quaternion', () => {
  const kinds = [4, 6, 8, 10, 12, 20, 100] as const;
  for (const sides of kinds) {
    for (let n = 0; n < 200; n++) {
      const value = (n % sides) + 1;
      const quality = n % 5 === 0 ? 'low' : 'high';
      const plan = planThrow({ id: `r${sides}-${n}`, parts: [dice(sides, [value])] }, { tray: TRAY, quality });
      assert.ok(plan.sim.duration <= SIM_CAP[quality] + 1e-9, `d${sides} #${n}: ${plan.sim.duration} s`);
      const read = plan.dice.map((d, i) => readFace(shapeOf(d.kind), finalTurn(plan, i)));
      if (sides === 100) assert.equal(valueOf({ ...plan.dice[0], value: read[0] }, { ...plan.dice[1], value: read[1] }), value, `d100 #${n}`);
      else assert.equal(read[0], value, `d${sides} #${n}`);
    }
  }
});

test('a mixed roll of many dice: every die shows its face', () => {
  const parts = [dice(20, [20, 1, 13]), dice(6, [6, 6, 2, 5]), dice(4, [3]), dice(100, [42]), dice(8, [8, 1])];
  for (const seed of ['a', 'b', 'c', 'd']) {
    const plan = planThrow({ id: seed, parts }, { tray: TRAY, quality: 'high' });
    plan.dice.forEach((d, i) => assert.equal(readFace(shapeOf(d.kind), finalTurn(plan, i)), d.value, `${seed} die ${i}`));
  }
});

test('many dice are drawn smaller so the tray holds them', () => {
  const one = planThrow({ id: 'x', parts: [dice(20, [5])] }, { tray: TRAY, quality: 'high' });
  const lots = planThrow({ id: 'x', parts: [dice(6, Array.from({ length: 30 }, () => 3))] }, { tray: TRAY, quality: 'high' });
  assert.equal(one.scale, 1);
  assert.ok(lots.scale < 0.8 && lots.scale >= 0.35, `scale ${lots.scale}`);
});

test('the throw is planned the same way for the same roll', () => {
  const a = planThrow({ id: 'same', parts: [dice(12, [7])] }, { tray: TRAY, quality: 'high' });
  const b = planThrow({ id: 'same', parts: [dice(12, [7])] }, { tray: TRAY, quality: 'high' });
  assert.deepEqual([...a.sim.poses[0]], [...b.sim.poses[0]]);
  assert.deepEqual(a.turns, b.turns);
});

test('the schedule lands by ROLL_MAX − 0.5 s whatever the delay, faster or at once when late', () => {
  const t0 = 1_000_000;
  const maxMs = LIMITS.rollMaxMs;
  const endBy = t0 + maxMs - LAND_MARGIN_MS;
  // on time: real speed
  const s1 = schedule({ now: t0 + 80, t0, maxMs, duration: 2.6 });
  assert.equal(s1.rate, 1);
  assert.equal(s1.landAt, t0 + 80 + 2600);
  // late: played faster to land on the cap
  const s2 = schedule({ now: t0 + 1500, t0, maxMs, duration: 2.6 });
  assert.equal(s2.landAt, endBy);
  assert.ok(s2.rate > 1);
  assert.equal(simTimeAt(s2, endBy, 2.6), 2.6);
  // too late to show motion: at rest at once
  const s3 = schedule({ now: endBy - 100, t0, maxMs, duration: 2.6 });
  assert.equal(s3.landAt, endBy - 100);
  assert.equal(simTimeAt(s3, endBy - 100, 2.6), 2.6);
  const s4 = schedule({ now: t0 + maxMs + 300, t0, maxMs, duration: 1 });
  assert.equal(s4.landAt, t0 + maxMs + 300);
  for (let k = 0; k < 500; k++) {
    const now = t0 - 200 + k * 9;
    const duration = 0.3 + (k % 23) / 10;
    const s = schedule({ now, t0, maxMs, duration });
    assert.ok(s.landAt <= Math.max(endBy, now), `lands at ${s.landAt - t0} ms`);
    assert.equal(simTimeAt(s, s.landAt, duration), duration);
    assert.ok(simTimeAt(s, s.landAt - 1, duration) < duration || s.landAt === now);
  }
});

test('a throw planned among the resting dice of another keeps clear of them, at either scale', () => {
  const first = planThrow({ id: 'first', parts: [dice(6, Array.from({ length: 12 }, () => 2))] }, { tray: TRAY, quality: 'high' });
  const circles = restCircles(first);
  const second = planThrow({ id: 'second', parts: [dice(20, [11, 3]), dice(8, [5])] }, { tray: TRAY, quality: 'high', obstacles: circles });
  const mine = restCircles(second);
  for (const a of mine) {
    for (const b of circles) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > a.r + b.r - 0.05, 'a die rests inside one of the other throw');
  }
  second.dice.forEach((d, i) => assert.equal(readFace(shapeOf(d.kind), finalTurn(second, i)), d.value));
});
