import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Issue } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import type { ShapeSpec, Vec2 } from '../model.ts';
import * as validate from '../validate.ts';
import { parseLibraryFile } from './library.ts';
import { selfCrosses, shapeBounds, validateShape } from './shapes.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

const BOX = { kind: 'box', size: [0.95, 1.85, 0.8], at: [0, 0.05, 0], color: '#b3262d', mat: 'metal' };
const VALID: Record<ShapeSpec['kind'], unknown> = {
  parts: { kind: 'parts', parts: [
    BOX,
    { kind: 'box', size: [1, 1, 1], at: [1, 0, -1], ry: 0.5, color: '#AABBCC' },
    { kind: 'cyl', r: 0.2, top: 0, h: 1, at: [0, 0, 0], color: '#2b2b2f' },
    { kind: 'ball', r: 0.3, at: [0, 1, 0], color: '#ffffff', mat: 'glow' },
  ] },
  model: { kind: 'model', asset: '0123456789abcdef0123.glb', yaw: 90, height: 1.8, color: '#888888' },
  tube: { kind: 'tube', pts: [[0, 0, 0], [1, 0.5, 0], [2, 0, 1]], r: 0.05, color: '#123456' },
  prism: { kind: 'prism', axis: 'z', outline: [[0, 0], [3, 0], [3, 2.5], [0, 2.5]], h: 0.2, color: '#cccccc', mat: 'glass' },
};

function read(v: unknown): { shape: ShapeSpec | null; out: Issue[] } {
  const out: Issue[] = [];
  return { shape: validateShape(v, '/shape', out), out };
}

/** The one issue a wrong shape gets, with its pointer. */
function refused(v: unknown, path: string): Issue {
  const { shape, out } = read(v);
  assert.equal(shape, null, JSON.stringify(v).slice(0, 200));
  assert.equal(out.length, 1, JSON.stringify(out));
  assert.equal(out[0].path, path, JSON.stringify(out[0]));
  assert.equal(out[0].level, 'error');
  return out[0];
}

function objectsOf(v: unknown, into: Set<object> = new Set()): Set<object> {
  if (typeof v === 'object' && v !== null) {
    into.add(v);
    for (const x of Object.values(v)) objectsOf(x, into);
  }
  return into;
}

const clone = <T>(v: T): T => structuredClone(v);
type Obj = Record<string, unknown>;
const withKey = (shape: unknown, key: string, value: unknown): Obj => ({ ...(clone(shape) as Obj), [key]: value });
const withPart = (key: string, value: unknown, part: Obj = BOX): Obj => ({ kind: 'parts', parts: [{ ...clone(part), [key]: value }] });

describe('validateShape: valid shapes', () => {
  for (const [kind, shape] of Object.entries(VALID)) {
    test(`a valid ${kind} reads back as itself, as a fresh copy`, () => {
      const input = clone(shape);
      const { shape: got, out } = read(input);
      assert.deepEqual(out, []);
      assert.deepEqual(got, shape);
      const mine = objectsOf(input);
      for (const o of objectsOf(got)) assert.ok(!mine.has(o), 'the answer shares an object with the input');
    });
  }

  test('a valid shape gets what the seed answered: named members in declared order, -0 as 0, unknown keys dropped, nothing rounded', () => {
    const input = {
      junk: 1, color: '#123456', kind: 'parts',
      parts: [{ mat: 'metal', color: '#Ab12Cd', at: [-0, 0.123456789, 0], ry: -0, size: [0.3333333333, 1, 0.5], kind: 'box', extra: true }],
    };
    const { shape } = read(input);
    assert.equal(
      JSON.stringify(shape),
      JSON.stringify({ kind: 'parts', parts: [{ kind: 'box', size: [0.3333333333, 1, 0.5], at: [0, 0.123456789, 0], ry: 0, color: '#Ab12Cd', mat: 'metal' }] }),
    );
    assert.ok(Object.is((shape as { parts: Array<{ at: number[] }> }).parts[0].at[0], 0));
    const cyl = read({ kind: 'parts', parts: [{ at: [0, 0, 0], h: 1, color: '#000000', kind: 'cyl', r: 0.5 }] }).shape;
    assert.equal(JSON.stringify(cyl), '{"kind":"parts","parts":[{"kind":"cyl","r":0.5,"h":1,"at":[0,0,0],"color":"#000000"}]}');
    const model = read({ color: '#000000', height: 2, yaw: 0, asset: '0123456789abcdef0123.glb', kind: 'model', mat: 'glow' }).shape;
    assert.equal(JSON.stringify(model), '{"kind":"model","asset":"0123456789abcdef0123.glb","yaw":0,"height":2,"color":"#000000"}');
    const tube = read({ mat: 'glass', color: '#000000', r: 0.1, pts: [[0, 0, 0], [0, 1, 0]], kind: 'tube' }).shape;
    assert.equal(JSON.stringify(tube), '{"kind":"tube","pts":[[0,0,0],[0,1,0]],"r":0.1,"color":"#000000","mat":"glass"}');
    const prism = read({ h: 1, outline: [[0, 0], [1, 0], [0, 1]], axis: 'y', color: '#000000', kind: 'prism' }).shape;
    assert.equal(JSON.stringify(prism), '{"kind":"prism","axis":"y","outline":[[0,0],[1,0],[0,1]],"h":1,"color":"#000000"}');
  });
});

describe('validateShape: limits', () => {
  const S = LIMITS.shapeSize;

  test('parts: 1..shapeParts', () => {
    assert.ok(read({ kind: 'parts', parts: Array.from({ length: LIMITS.shapeParts }, () => BOX) }).shape);
    assert.equal(refused({ kind: 'parts', parts: Array.from({ length: LIMITS.shapeParts + 1 }, () => BOX) }, '/shape/parts').code, 'count');
    assert.equal(refused({ kind: 'parts', parts: [] }, '/shape/parts').code, 'count');
  });

  test('part sizes in 0.01..shapeSize', () => {
    assert.ok(read(withPart('size', [0.01, S, 0.01])).shape);
    assert.equal(refused(withPart('size', [0.009, 1, 1]), '/shape/parts/0/size').code, 'range');
    assert.equal(refused(withPart('size', [1, S + 0.001, 1]), '/shape/parts/0/size').code, 'range');
    const cyl = { kind: 'cyl', r: 0.2, h: 1, at: [0, 0, 0], color: '#000000' };
    assert.ok(read(withPart('r', S, cyl)).shape);
    assert.ok(read(withPart('top', 0, cyl)).shape);
    assert.equal(refused(withPart('r', 0.005, cyl), '/shape/parts/0/r').code, 'range');
    assert.equal(refused(withPart('h', S + 1, cyl), '/shape/parts/0/h').code, 'range');
    assert.equal(refused(withPart('top', -0.1, cyl), '/shape/parts/0/top').code, 'range');
    const ball = { kind: 'ball', r: 0.01, at: [0, 0, 0], color: '#000000' };
    assert.ok(read(withPart('r', 0.01, ball)).shape);
    assert.equal(refused(withPart('r', 0, ball), '/shape/parts/0/r').code, 'range');
  });

  test('every coordinate within ±shapeSize', () => {
    assert.ok(read(withPart('at', [S, -S, S])).shape);
    assert.equal(refused(withPart('at', [S + 0.01, 0, 0]), '/shape/parts/0/at').code, 'range');
    assert.equal(refused(withKey(VALID.tube, 'pts', [[0, 0, 0], [0, -S - 1, 0]]), '/shape/pts/1').code, 'range');
    assert.equal(refused(withKey(VALID.prism, 'outline', [[0, 0], [S + 1, 0], [0, 1]]), '/shape/outline/1').code, 'range');
  });

  test('model: an asset id of a model, a yaw of four, a height in 0.05..shapeSize', () => {
    assert.ok(read(withKey(VALID.model, 'height', 0.05)).shape);
    assert.ok(read(withKey(VALID.model, 'height', S)).shape);
    assert.equal(refused(withKey(VALID.model, 'height', 0.049), '/shape/height').code, 'range');
    assert.equal(refused(withKey(VALID.model, 'height', S + 0.1), '/shape/height').code, 'range');
    assert.equal(refused(withKey(VALID.model, 'yaw', 45), '/shape/yaw').code, 'format');
    refused(withKey(VALID.model, 'asset', '0123456789abcdef0123.png'), '/shape/asset');
    refused(withKey(VALID.model, 'asset', 'chair.glb'), '/shape/asset');
  });

  test('tube: 2..tubePoints points and r in 0.01..2', () => {
    const pts = (n: number) => Array.from({ length: n }, (_, i) => [i * 0.1, 0, 0]);
    assert.ok(read(withKey(VALID.tube, 'pts', pts(2))).shape);
    assert.ok(read(withKey(VALID.tube, 'pts', pts(LIMITS.tubePoints))).shape);
    assert.equal(refused(withKey(VALID.tube, 'pts', pts(1)), '/shape/pts').code, 'count');
    assert.equal(refused(withKey(VALID.tube, 'pts', pts(LIMITS.tubePoints + 1)), '/shape/pts').code, 'count');
    assert.ok(read(withKey(VALID.tube, 'r', 0.01)).shape);
    assert.ok(read(withKey(VALID.tube, 'r', 2)).shape);
    assert.equal(refused(withKey(VALID.tube, 'r', 0.0099), '/shape/r').code, 'range');
    assert.equal(refused(withKey(VALID.tube, 'r', 2.01), '/shape/r').code, 'range');
  });

  test('prism: an outline of 3..outlinePoints points that does not cross itself, h in 0.02..shapeSize', () => {
    const circle = (n: number) => Array.from({ length: n }, (_, i) => [Math.cos((2 * Math.PI * i) / n), Math.sin((2 * Math.PI * i) / n)]);
    assert.ok(read(withKey(VALID.prism, 'outline', circle(LIMITS.outlinePoints))).shape);
    assert.equal(refused(withKey(VALID.prism, 'outline', circle(LIMITS.outlinePoints + 1)), '/shape/outline').code, 'count');
    assert.equal(refused(withKey(VALID.prism, 'outline', [[0, 0], [1, 0]]), '/shape/outline').code, 'count');
    const eight = refused(withKey(VALID.prism, 'outline', [[0, 0], [1, 1], [1, 0], [0, 1]]), '/shape/outline');
    assert.equal(eight.code, 'invariant');
    assert.equal(eight.msg, 'контур пересекает сам себя');
    assert.ok(read(withKey(VALID.prism, 'h', 0.02)).shape);
    assert.ok(read(withKey(VALID.prism, 'h', S)).shape);
    assert.equal(refused(withKey(VALID.prism, 'h', 0.019), '/shape/h').code, 'range');
    assert.equal(refused(withKey(VALID.prism, 'h', S + 0.5), '/shape/h').code, 'range');
    refused(withKey(VALID.prism, 'axis', 'x'), '/shape/axis');
  });

  test('a colour that is no hex colour', () => {
    refused(withPart('color', 'red'), '/shape/parts/0/color');
    refused(withKey(VALID.tube, 'color', '#12345'), '/shape/color');
    refused(withKey(VALID.model, 'color', 0x123456), '/shape/color');
  });

  test('a wrong kind, a wrong material, a number that is not finite', () => {
    refused({ kind: 'blob' }, '/shape/kind');
    refused(withPart('kind', 'cone'), '/shape/parts/0/kind');
    refused(withPart('mat', 'wood'), '/shape/parts/0/mat');
    refused(withKey(VALID.tube, 'r', Number.NaN), '/shape/r');
    refused(withPart('at', [0, Infinity, 0]), '/shape/parts/0/at');
    refused([], '/shape');
  });

  test('a shape over shapeBytes as JSON', () => {
    const big = withKey(VALID.tube, 'note', 'x'.repeat(LIMITS.shapeBytes));
    assert.equal(refused(big, '/shape').code, 'size');
    const fits = withKey(VALID.tube, 'note', 'x'.repeat(LIMITS.shapeBytes - JSON.stringify(VALID.tube).length - 20));
    assert.ok(read(fits).shape);
  });
});

describe('a wrong shape through the readers', () => {
  test('objectBody puts the issue under its JSON pointer', () => {
    const out: Issue[] = [];
    const body = { kind: 'shape', shape: { kind: 'tube', pts: [[0, 0, 0], [0, 99, 0]], r: 0.05, color: '#000000' } };
    assert.equal(validate.objectBody(body, '/body', out, {}), undefined);
    assert.equal(out.length, 1);
    assert.equal(out[0].path, '/body/shape/pts/1');
    const crossed: Issue[] = [];
    const prism = { kind: 'shape', shape: { ...(VALID.prism as Obj), outline: [[0, 0], [1, 1], [1, 0], [0, 1]] } };
    assert.equal(validate.objectBody(prism, '/items/0/body', crossed, {}), undefined);
    assert.equal(crossed[0].path, '/items/0/body/shape/outline');
  });

  test('a polygon zone area that crosses itself is refused by the ring reader', () => {
    const out: Issue[] = [];
    const zone = {
      kind: 'zone', area: { shape: 'poly', pts: [[0, 0], [1, 1], [1, 0], [0, 1]] }, h: 1,
      look: { body: 'flat', pattern: 'plain', fill: 0.5, edge: 0.5, motion: 'still' }, color: '#ff0000',
    };
    assert.equal(validate.objectBody(zone, '/body', out, {}), undefined);
    assert.equal(out[0].path, '/body/area/pts');
    assert.equal(out[0].code, 'invariant');
  });

  test('parseLibraryFile puts the issue under its JSON pointer', () => {
    const raw = {
      v: 1, id: 'pipe', group: 'Улица', name: 'Труба',
      body: { kind: 'shape', shape: { kind: 'tube', pts: [[0, 0, 0]], r: 0.05, color: '#000000' } },
    };
    const r = parseLibraryFile(raw, 'pipe');
    const issues = r.ok ? r.warnings : r.issues;
    assert.ok(issues.some((i) => i.path === '/body/shape/pts'), JSON.stringify(r));
  });
});

describe('validateShape: the collision parts of a model', () => {
  const MODEL = VALID.model as Obj;
  const part = { kind: 'box', size: [2, 1, 0.5], at: [0, 0, 0], ry: 0.3, color: '#888888' };
  test('read as parts are, in the order given; absent stays absent', () => {
    const { shape, out } = read({ ...MODEL, collide: [part, { kind: 'ball', r: 0.2, at: [0, 1, 0], color: '#888888', mat: 'glow' }] });
    assert.deepEqual(out, []);
    assert.deepEqual(shape, { ...MODEL, collide: [part, { kind: 'ball', r: 0.2, at: [0, 1, 0], color: '#888888', mat: 'glow' }] });
    assert.equal(Object.hasOwn(read(MODEL).shape ?? {}, 'collide'), false);
  });
  test('refused: not a list, empty, too many, a part of another kind, a wrong number', () => {
    refused({ ...MODEL, collide: part }, '/shape/collide');
    refused({ ...MODEL, collide: [] }, '/shape/collide');
    refused({ ...MODEL, collide: Array.from({ length: LIMITS.shapeParts + 1 }, () => part) }, '/shape/collide');
    refused({ ...MODEL, collide: [{ kind: 'tube', pts: [[0, 0, 0], [1, 0, 0]], r: 0.1, color: '#888888' }] }, '/shape/collide/0/kind');
    refused({ ...MODEL, collide: [part, { ...part, size: [0, 1, 1] }] }, '/shape/collide/1/size');
    refused({ ...MODEL, collide: [{ ...part, color: 'red' }] }, '/shape/collide/0/color');
  });
});

describe('selfCrosses', () => {
  test('a simple outline does not cross itself, convex or not', () => {
    assert.equal(selfCrosses([[0, 0], [1, 0], [1, 1], [0, 1]]), false);
    assert.equal(selfCrosses([[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]]), false);
    assert.equal(selfCrosses([[0, 0], [4, 0], [4, 4], [3, 4], [3, 1], [1, 1], [1, 4], [0, 4]]), false);
    assert.equal(selfCrosses([[0, 0], [1, 0], [0, 1]]), false);
    assert.equal(selfCrosses([[0, 0], [2, 0], [1, 0.001]]), false);
  });
  test('a closing point that repeats the first, or a point given twice in a row, is no crossing', () => {
    assert.equal(selfCrosses([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]), false);
    assert.equal(selfCrosses([[0, 0], [1, 0], [1, 0], [1, 1], [0, 1]]), false);
  });
  test('a figure of eight, a touching vertex and a fold back cross', () => {
    assert.equal(selfCrosses([[0, 0], [1, 1], [1, 0], [0, 1]]), true);
    assert.equal(selfCrosses([[0, 0], [2, 0], [2, 2], [1, 0], [0, 2]]), true);
    assert.equal(selfCrosses([[0, 0], [2, 0], [1, 0], [1, 1]]), true);
    assert.equal(selfCrosses([[0, 0], [2, 0], [1, 0]]), true);
    assert.equal(selfCrosses([[0, 0], [4, 0], [4, 2], [2, 0.0], [0, 2]]), true);
  });
  test('fewer than three distinct points is degenerate', () => {
    assert.equal(selfCrosses([[0, 0], [1, 0], [0, 0]]), true);
    assert.equal(selfCrosses([]), true);
  });
});

describe('shapeBounds', () => {
  const eqVec = (a: number[], b: number[]) => a.forEach((x, i) => near(x, b[i]));
  test('parts: boxes turned, cylinders by their wider radius, balls about their centre', () => {
    const b = shapeBounds({ kind: 'parts', parts: [
      { kind: 'box', size: [2, 1, 1], at: [0, 0, 0], ry: Math.PI / 2, color: '#000000' },
      { kind: 'cyl', r: 0.2, top: 0.5, h: 2, at: [3, 1, 0], color: '#000000' },
      { kind: 'ball', r: 0.5, at: [0, 4, -2], color: '#000000' },
    ] });
    eqVec(b.min, [-0.5, 0, -2.5]);
    eqVec(b.max, [3.5, 4.5, 1]);
    const turned = shapeBounds({ kind: 'parts', parts: [{ kind: 'box', size: [2, 1, 2], at: [0, 0, 0], ry: Math.PI / 4, color: '#000000' }] });
    eqVec(turned.min, [-Math.SQRT2, 0, -Math.SQRT2]);
    eqVec(turned.max, [Math.SQRT2, 1, Math.SQRT2]);
  });
  test('model: its stand-in box, 0.6 × height wide', () => {
    const b = shapeBounds({ kind: 'model', asset: '0123456789abcdef0123.glb', yaw: 0, height: 2, color: '#000000' });
    eqVec(b.min, [-0.6, 0, -0.6]);
    eqVec(b.max, [0.6, 2, 0.6]);
  });
  test('model with collision parts: the union of the parts, whatever its height and yaw', () => {
    const b = shapeBounds({ kind: 'model', asset: '0123456789abcdef0123.glb', yaw: 90, height: 1, color: '#000000', collide: [
      { kind: 'box', size: [6, 0.2, 1.5], at: [0, 0.8, 0], color: '#000000' },
      { kind: 'cyl', r: 0.1, h: 0.8, at: [2.9, 0, 0], color: '#000000' },
    ] });
    eqVec(b.min, [-3, 0, -0.75]);
    eqVec(b.max, [3, 1, 0.75]);
    // an empty list is the stand-in box, as no list
    const empty = shapeBounds({ kind: 'model', asset: '0123456789abcdef0123.glb', yaw: 0, height: 2, color: '#000000', collide: [] });
    eqVec(empty.max, [0.6, 2, 0.6]);
  });
  test('tube: its points grown by the radius', () => {
    const b = shapeBounds({ kind: 'tube', pts: [[0, 0, 0], [2, 1, -1]], r: 0.1, color: '#000000' });
    eqVec(b.min, [-0.1, -0.1, -1.1]);
    eqVec(b.max, [2.1, 1.1, 0.1]);
  });
  test('prism: axis y lies on the floor and rises, axis z stands and comes forward', () => {
    const outline: Vec2[] = [[-1, 0], [2, 0], [2, 3], [-1, 3]];
    const y = shapeBounds({ kind: 'prism', axis: 'y', outline, h: 0.5, color: '#000000' });
    eqVec(y.min, [-1, 0, 0]);
    eqVec(y.max, [2, 0.5, 3]);
    const z = shapeBounds({ kind: 'prism', axis: 'z', outline, h: 0.5, color: '#000000' });
    eqVec(z.min, [-1, 0, 0]);
    eqVec(z.max, [2, 3, 0.5]);
  });
});
