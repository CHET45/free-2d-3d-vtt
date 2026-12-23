import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TargetSpec } from '../ability.ts';
import type { Vec3 } from '../model.ts';
import { mulberry32 } from '../rng.ts';
import { FT } from '../units.ts';
import { aimDir, aimPoint, along, distanceFt, inArea, landing, pointInArea, resolveArea } from './geometry.ts';
import type { ResolvedArea } from './geometry.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
const nearVec = (a: Vec3, b: Vec3, eps = 1e-9) => a.forEach((x, i) => near(x, b[i], eps));
const target = (json: string) => JSON.parse(json) as TargetSpec;

describe('aimDir', () => {
  test('points from a to b on the ground, ignoring height', () => {
    const d = aimDir([0, 0, 0], [3, 5, 4], 0);
    near(d[0], 0.6);
    near(d[1], 0.8);
  });
  test('falls back to the facing when the two are closer than 5 cm', () => {
    const d = aimDir([1, 0, 1], [1.03, 2, 1], Math.PI / 2);
    near(d[0], 1);
    near(d[1], 0);
  });
});

describe('aimPoint', () => {
  test('kind self is the caster\'s feet, whatever was aimed', () => {
    nearVec(aimPoint(target('{"kind":"self"}'), [1, 0, 2], [9, 9, 9], 0), [1, 0, 2]);
  });
  test('kinds token and point take the aimed place', () => {
    nearVec(aimPoint(target('{"kind":"token"}'), [0, 0, 0], [3, 1, 4], 0), [3, 1, 4]);
    nearVec(aimPoint(target('{"kind":"point","area":{"shape":"circle","radius":10}}'), [0, 0, 0], [5, 0, 5], 0), [5, 0, 5]);
  });
  test('kind direction reaches the far end of the shape along the aimed direction', () => {
    const t = target('{"kind":"direction","area":{"shape":"line","length":60,"width":5}}');
    nearVec(aimPoint(t, [1, 0.5, 0], [1, 0, 3], 0), [1, 0.5, 60 * FT]);
    const cone = target('{"kind":"direction","area":{"shape":"cone","length":30,"angle":53}}');
    nearVec(aimPoint(cone, [0, 0, 0], [0, 0, 0], Math.PI / 2), [30 * FT, 0, 0]);
  });
});

describe('resolveArea', () => {
  test('no area gives null', () => {
    assert.equal(resolveArea(target('{"kind":"token","area":null}'), [0, 0, 0], [1, 0, 1], 0), null);
    assert.equal(resolveArea(target('{"kind":"point"}'), [0, 0, 0], [1, 0, 1], 0), null);
  });
  test('a circle sits on the point, in metres', () => {
    const a = resolveArea(target('{"kind":"point","area":{"shape":"circle","radius":10}}'), [0, 0, 0], [2, 0, 3], 0);
    assert.deepEqual(a && a.shape, 'circle');
    if (a?.shape !== 'circle') return;
    nearVec(a.c, [2, 0, 3]);
    near(a.r, 10 * FT);
  });
  test('a cone opens from the caster with half of the apex angle', () => {
    const a = resolveArea(target('{"kind":"direction","area":{"shape":"cone","length":30,"angle":60}}'), [0, 0, 0], [0, 0, 9], 0);
    if (a?.shape !== 'cone') return assert.fail('expected a cone');
    nearVec(a.apex, [0, 0, 0]);
    near(a.dir[1], 1);
    near(a.half, Math.PI / 6);
    near(a.len, 30 * FT);
  });
  test('a rect is centred on the point with its long side along caster to point', () => {
    const a = resolveArea(target('{"kind":"point","area":{"shape":"rect","length":20,"width":10}}'), [0, 0, 0], [5, 0, 0], 0);
    if (a?.shape !== 'rect') return assert.fail('expected a rect');
    nearVec(a.c, [5, 0, 0]);
    near(a.dir[0], 1);
    near(a.len, 20 * FT);
    near(a.w, 10 * FT);
  });
  test('the copies are fresh', () => {
    const caster: Vec3 = [0, 0, 0];
    const a = resolveArea(target('{"kind":"self","area":{"shape":"circle","radius":5}}'), caster, caster, 0);
    if (a?.shape !== 'circle') return assert.fail('expected a circle');
    assert.notEqual(a.c, caster);
  });
});

describe('inArea', () => {
  const circle: ResolvedArea = { shape: 'circle', c: [0, 0, 0], r: 3 };
  test('a circle touches a base that reaches its edge, in 3D', () => {
    assert.ok(inArea(circle, [3.2, 0, 0], 0.3));
    assert.ok(!inArea(circle, [3.31, 0, 0], 0.3));
    assert.ok(!inArea(circle, [0, 3.4, 0], 0.3));
  });
  const cone: ResolvedArea = { shape: 'cone', apex: [0, 0, 0], dir: [0, 1], len: 10, half: Math.PI / 4 };
  test('a cone: inside, beyond the arc, beside an edge', () => {
    assert.ok(inArea(cone, [0, 0, 5], 0.3));
    assert.ok(inArea(cone, [0, 0, 10.25], 0.3));
    assert.ok(!inArea(cone, [0, 0, 10.35], 0.3));
    // a point just outside the left edge at 45 degrees, within one base of it
    const edge: Vec3 = [-Math.SQRT1_2 * 5, 0, Math.SQRT1_2 * 5];
    assert.ok(inArea(cone, [edge[0] - 0.2, 0, edge[2] - 0.0], 0.3));
    assert.ok(!inArea(cone, [-5, 0, 1], 0.3));
    assert.ok(!inArea(cone, [0, 0, -1], 0.3));
    assert.ok(inArea(cone, [0, 0, -0.2], 0.3), 'a base over the apex touches it');
  });
  test('the shapes on the ground allow 10 ft of height difference, not more', () => {
    assert.ok(inArea(cone, [0, 3, 5], 0.3));
    assert.ok(!inArea(cone, [0, 3.1, 5], 0.3));
  });
  const line: ResolvedArea = { shape: 'line', from: [0, 0, 0], dir: [1, 0], len: 10, w: 2 };
  test('a line: its width on both sides and its two ends', () => {
    assert.ok(inArea(line, [5, 0, 1.25], 0.3));
    assert.ok(!inArea(line, [5, 0, 1.35], 0.3));
    assert.ok(inArea(line, [10.25, 0, 0], 0.3));
    assert.ok(!inArea(line, [-0.35, 0, 0], 0.3));
  });
  const rect: ResolvedArea = { shape: 'rect', c: [0, 0, 0], dir: [0, 1], len: 6, w: 2 };
  test('a rect is centred: half its length each way along the aim', () => {
    assert.ok(inArea(rect, [0, 0, -3.25], 0.3));
    assert.ok(!inArea(rect, [0, 0, 3.35], 0.3));
    assert.ok(inArea(rect, [1.25, 0, 0], 0.3));
    assert.ok(!inArea(rect, [1.35, 0, 0], 0.3));
  });
});

describe('along', () => {
  test('orders from the origin of each shape, 0..1', () => {
    near(along({ shape: 'circle', c: [0, 0, 0], r: 4 }, [2, 0, 0]), 0.5);
    near(along({ shape: 'circle', c: [0, 0, 0], r: 4 }, [9, 0, 0]), 1);
    near(along({ shape: 'cone', apex: [0, 0, 0], dir: [0, 1], len: 10, half: 0.5 }, [0, 0, 2.5]), 0.25);
    near(along({ shape: 'line', from: [0, 0, 0], dir: [1, 0], len: 10, w: 2 }, [7, 0, 0.5]), 0.7);
    near(along({ shape: 'line', from: [0, 0, 0], dir: [1, 0], len: 10, w: 2 }, [-1, 0, 0]), 0);
    near(along({ shape: 'rect', c: [0, 0, 0], dir: [0, 1], len: 10, w: 2 }, [0, 0, -5]), 0);
    near(along({ shape: 'rect', c: [0, 0, 0], dir: [0, 1], len: 10, w: 2 }, [0, 0, 0]), 0.5);
  });
});

describe('pointInArea', () => {
  const shapes: ResolvedArea[] = [
    { shape: 'circle', c: [1, 2, 3], r: 4 },
    { shape: 'cone', apex: [1, 2, 3], dir: [0.6, 0.8], len: 9, half: 0.4 },
    { shape: 'line', from: [1, 2, 3], dir: [0, -1], len: 18, w: 1.5 },
    { shape: 'rect', c: [1, 2, 3], dir: [Math.SQRT1_2, Math.SQRT1_2], len: 6, w: 3 },
  ];
  test('every point lies inside its shape, at the height of the origin', () => {
    const rnd = mulberry32(7);
    for (const a of shapes) {
      for (let i = 0; i < 300; i++) {
        const p = pointInArea(a, rnd);
        near(p[1], 2);
        assert.ok(inArea(a, p, 1e-9), `${a.shape}: ${p.join(', ')}`);
      }
    }
  });
  test('the same random sequence gives the same points', () => {
    const a = shapes[1];
    const one = mulberry32(42);
    const two = mulberry32(42);
    for (let i = 0; i < 5; i++) assert.deepEqual(pointInArea(a, one), pointInArea(a, two));
  });
});

describe('landing', () => {
  test('without a figurine the caster lands on the point', () => {
    nearVec(landing([0, 0, 0], 0.3, [4, 0, 3], null), [4, 0, 3]);
  });
  test('with a figurine it stops one base short, along the line from the caster', () => {
    nearVec(landing([0, 0, 0], 0.3, [0, 0, 5], 0.4), [0, 0, 4.3]);
  });
  test('never behind the caster: bases already touching keep it in place', () => {
    nearVec(landing([1, 0, 1], 0.3, [1, 0, 1.5], 0.4), [1, 0, 1]);
  });
});

describe('distanceFt', () => {
  test('measures in 3D, in feet', () => {
    near(distanceFt([0, 0, 0], [0, 3 * FT, 4 * FT]), 5);
  });
});
