// A move with a path in the data: the request that carries it, and the views per viewer.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERMISSIVE_HOOKS } from './hooks.ts';
import type { Result } from './issue.ts';
import { LIMITS } from './limits.ts';
import type { PathSeg, Token, TokenPath, Vec3 } from './model.ts';
import { printTable } from './stable-json.ts';
import { createReaders, parseTableFile } from './validate.ts';
import { viewToken } from './view.ts';

const READ = createReaders(PERMISSIVE_HOOKS);

function accepted<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(`refused: ${JSON.stringify(r.issues)}`);
  return r.value;
}

function refusedAt<T>(r: Result<T>, path: string, code: string): void {
  assert.equal(r.ok, false, 'expected a refusal');
  if (r.ok) return;
  assert.ok(r.issues.some((i) => i.path === path && i.code === code && i.level === 'error'), JSON.stringify(r.issues));
}

const SEGS: PathSeg[] = [
  { kind: 'run', points: [[0, 0, 0], [2, 0, 0]], up: [0, 1, 0] },
  { kind: 'climb', points: [[2, 0, 0], [2, 3, 0]], up: [-1, 0, 0] },
  { kind: 'swing', points: [[2, 3, 0], [3, 2, 0], [4, 3, 0]], up: [0, -1, 0], holds: [[3, 4, 0]] },
];
const move = (path: unknown, more: Record<string, unknown> = {}) => READ['token:move']({ id: 't1', p: [4, 3, 0], final: true, path, ...more });

test('token:move carries an optional path: segments of a known kind, points, a normal, grips; and a pace', () => {
  const r = accepted(move({ segs: SEGS, speed: 4 }));
  assert.deepEqual(r.path, { segs: SEGS, speed: 4 });
  assert.deepEqual(accepted(move({ segs: SEGS })).path, { segs: SEGS });
  assert.equal('path' in accepted(READ['token:move']({ id: 't1', p: [1, 0, 1], final: false })), false, 'without one it reads as before');
});

test('the points of a path are world points on the millimetre grid, the normals unit vectors', () => {
  const r = accepted(move({ segs: [{ kind: 'run', points: [[0.00012, 0, 0], [1.23456, 0, 0]], up: [0, 2, 0] }] }));
  assert.deepEqual(r.path?.segs[0], { kind: 'run', points: [[0, 0, 0], [1.235, 0, 0]], up: [0, 1, 0] });
  refusedAt(move({ segs: [{ kind: 'run', points: [[0, 0, 0], [LIMITS.world + 1, 0, 0]], up: [0, 1, 0] }] }), '/path/segs/0/points/1', 'range');
  refusedAt(move({ segs: [{ kind: 'run', points: [[0, 0, 0], [1, 0, 0]], up: [0, 0, 0] }] }), '/path/segs/0/up', 'range');
});

test('a path of an unknown kind, an empty one, or a segment of one point is refused', () => {
  refusedAt(move({ segs: [{ ...SEGS[0], kind: 'fly' }] }), '/path/segs/0/kind', 'format');
  refusedAt(move({ segs: [] }), '/path/segs', 'count');
  refusedAt(move({ segs: [{ ...SEGS[0], points: [[0, 0, 0]] }] }), '/path/segs/0/points', 'count');
  refusedAt(move({ segs: SEGS, extra: 1 }), '/path/extra', 'unknown-key');
  refusedAt(move({ segs: [{ ...SEGS[0], hand: [] }] }), '/path/segs/0/hand', 'unknown-key');
  refusedAt(move({ segs: SEGS, speed: 'fast' }), '/path/speed', 'type');
});

test('a path holds at most 64 segments and 512 points, grips counted', () => {
  const step = (i: number): PathSeg => ({ kind: 'run', points: [[i, 0, 0], [i + 1, 0, 0]], up: [0, 1, 0] });
  accepted(move({ segs: Array.from({ length: LIMITS.pathSegments }, (_, i) => step(i)) }, { p: [64, 0, 0] }));
  refusedAt(move({ segs: Array.from({ length: LIMITS.pathSegments + 1 }, (_, i) => step(i)) }), '/path/segs', 'count');
  const points = (n: number): Vec3[] => Array.from({ length: n }, (_, i) => [i / 100, 0, 0] as Vec3);
  accepted(move({ segs: [{ kind: 'run', points: points(LIMITS.pathPoints), up: [0, 1, 0] }] }));
  refusedAt(move({ segs: [{ kind: 'run', points: points(LIMITS.pathPoints + 1), up: [0, 1, 0] }] }), '/path/segs/0/points', 'count');
  const two: PathSeg[] = [
    { kind: 'run', points: points(LIMITS.pathPoints / 2), up: [0, 1, 0] },
    { kind: 'swing', points: [points(LIMITS.pathPoints / 2).at(-1)!, [9, 0, 0]], up: [0, 1, 0], holds: points(LIMITS.pathPoints / 2 - 1) },
  ];
  refusedAt(move({ segs: two }), '/path/segs', 'count');
});

test('each segment starts where the one before it ended', () => {
  accepted(move({ segs: [SEGS[0], { ...SEGS[1], points: [[2.004, 0, 0], [2, 3, 0]] }] }));
  refusedAt(move({ segs: [SEGS[0], { ...SEGS[1], points: [[2.5, 0, 0], [2, 3, 0]] }] }), '/path/segs/1/points/0', 'invariant');
});

test('grips belong to a swing, a climb or a ceiling: a swing has at least one, a climb and a ceiling may, other kinds none', () => {
  refusedAt(move({ segs: [{ ...SEGS[0], holds: [[1, 1, 0]] }] }), '/path/segs/0/holds', 'invariant');
  refusedAt(move({ segs: [{ kind: 'drop', points: [[0, 3, 0], [0, 0, 0]], up: [0, 1, 0], holds: [[0, 3, 0]] }] }, { p: [0, 0, 0] }), '/path/segs/0/holds', 'invariant');
  accepted(move({ segs: [SEGS[0], { ...SEGS[1], holds: [[2.2, 3.4, 0], [2.2, 3.1, 0.3]] }] }, { p: [2, 3, 0] }));
  accepted(move({ segs: [{ kind: 'ceiling', points: [[0, 3, 0], [1, 3, 0]], up: [0, -1, 0], holds: [[1, 3, 0.4]] }] }, { p: [1, 3, 0] }));
  accepted(move({ segs: [SEGS[0], SEGS[1]] }, { p: [2, 3, 0] }));
  const { holds: _holds, ...bare } = SEGS[2];
  refusedAt(move({ segs: [bare] }, { p: [4, 3, 0] }), '/path/segs/0/holds', 'missing');
  refusedAt(move({ segs: [{ ...SEGS[2], holds: [] }] }), '/path/segs/0/holds', 'count');
  accepted(move({ segs: [SEGS[2]] }));
});

test('a move with a path is final', () => {
  refusedAt(move({ segs: SEGS }, { final: false }), '/path', 'invariant');
});

const PATH: TokenPath = { t0: 5_000, dur: 2_000, segs: SEGS };
const pathed = (): Token => ({ id: 't1', char: 'rin', p: [4, 3, 0], ry: 0.5, up: [0, -1, 0], path: PATH, hidden: false, label: null, vitals: null });

test('the path is public: every viewer of the figurine gets a copy of it with its start and length', () => {
  for (const level of ['gm', 'owner', 'public'] as const) {
    const v = viewToken(pathed(), 3, level);
    assert.deepEqual(v.path, PATH, level);
    assert.notEqual(v.path, PATH);
    assert.notEqual(v.path?.segs[0].points[0], PATH.segs[0].points[0], 'shares nothing with the token');
  }
  const floor: Token = { id: 't2', char: 'rin', p: [1, 0, 1], ry: 0, hidden: false, label: null, vitals: null };
  assert.equal('path' in viewToken(floor, 1, 'public'), false, 'a token without a path has no member');
});

test('a view at a server moment carries the path only while it runs', () => {
  assert.deepEqual(viewToken(pathed(), 3, 'public', { now: 4_000 }).path, PATH, 'waiting for its start');
  assert.deepEqual(viewToken(pathed(), 3, 'public', { now: 6_999 }).path, PATH);
  for (const level of ['gm', 'owner', 'public'] as const) {
    const v = viewToken(pathed(), 3, level, { now: 7_000 });
    assert.equal('path' in v, false, level);
    assert.deepEqual([v.p, v.ry, v.up], [[4, 3, 0], 0.5, [0, -1, 0]], 'the end alone');
  }
});

test('the table file never holds a path: one written into it by hand is left out, and none is written back', () => {
  const r = parseTableFile({ tokens: [{ id: 'a', char: 'rin', p: [1, 0, 2], ry: 0.5, path: { t0: 1, dur: 2, segs: 'x' } }] }, 'example');
  const t = accepted(r).tokens[0];
  assert.equal('path' in t, false);
  assert.equal(printTable({ scene: 'example', tokens: [t] }).includes('"path"'), false);
});
