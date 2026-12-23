import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS } from './limits.ts';
import type { PathSeg, TokenPath, Vec3 } from './model.ts';
import {
  PATH, PATH_PACE, PLAYER_PATH_KINDS, copyPath, endFacing, facingRy, pathDur, pathEnd, pathLength, pathRuns, placeOnPath, samePath,
} from './path.ts';
import { surfaceFrame } from './surface.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
const nearVec = (a: readonly number[], b: readonly number[], eps = 1e-9) => a.forEach((v, i) => near(v, b[i], eps));
const length = (a: readonly number[]) => Math.hypot(a[0], a[1], a[2]);

const FLOOR: Vec3 = [0, 1, 0];
const WALL: Vec3 = [-1, 0, 0];
const CEILING: Vec3 = [0, -1, 0];

/** 4 m along +X on the floor, 3 m up a wall facing -X, 2 m back along the ceiling, then a drop of 3 m. */
const SEGS: PathSeg[] = [
  { kind: 'run', points: [[0, 0, 0], [2, 0, 0], [4, 0, 0]], up: FLOOR },
  { kind: 'climb', points: [[4, 0, 0], [4, 3, 0]], up: WALL },
  { kind: 'ceiling', points: [[4, 3, 0], [2, 3, 0]], up: CEILING },
  { kind: 'drop', points: [[2, 3, 0], [2, 0, 0]], up: FLOOR },
];
const path = (segs: PathSeg[] = SEGS, t0 = 1_000, dur = 6_000): TokenPath => ({ t0, dur, segs });

/** Seconds a metre of each segment of SEGS takes when a unit of PATH_PACE is one second. */
const PACES = SEGS.map((s) => PATH_PACE[s.kind]);
const LENS = [4, 3, 2, 3];
/** The time length of SEGS: a path of SEGS lasting COST seconds goes one PATH_PACE unit a second. */
const COST = LENS.reduce((sum, len, i) => sum + len * PACES[i], 0);
/** Milliseconds from the start of SEGS, at one PATH_PACE unit a second, to `m` metres along it. */
function msAt(m: number): number {
  let ms = 0;
  let left = m;
  for (let i = 0; i < LENS.length && left > 0; i++) {
    const here = Math.min(left, LENS[i]);
    ms += here * PACES[i] * 1000;
    left -= here;
  }
  return ms;
}

test('the length runs over every segment; the end is the last point on the last normal', () => {
  near(pathLength(SEGS), 12);
  assert.deepEqual(pathEnd(SEGS), { p: [2, 0, 0], up: [0, 1, 0] });
  const end = pathEnd(SEGS);
  end.p[0] = 9;
  assert.deepEqual(SEGS[3].points[1], [2, 0, 0], 'the end is a copy');
});

test('the length of a move follows the pace the request asks, within the bounds of the server', () => {
  assert.equal(pathDur(SEGS, 4), 3_000);
  assert.equal(pathDur(SEGS), Math.round((12 / PATH.SPEED) * 1000), 'no pace: the default one');
  assert.equal(pathDur(SEGS, 0.01), Math.min(LIMITS.pathMs, Math.round((12 / LIMITS.pathSpeed[0]) * 1000)), 'too slow: the slowest pace');
  assert.equal(pathDur(SEGS.slice(0, 1), 0.01), Math.round((4 / LIMITS.pathSpeed[0]) * 1000), 'too slow: the slowest pace');
  assert.equal(pathDur(SEGS, 1_000), Math.round((12 / LIMITS.pathSpeed[1]) * 1000), 'too fast: the fastest pace');
  const long: PathSeg[] = [{ kind: 'run', points: [[0, 0, 0], [500, 0, 0]], up: FLOOR }];
  assert.equal(pathDur(long, 1), LIMITS.pathMs, 'a long way at a slow pace goes faster, so that it ends in time');
  assert.equal(pathDur([{ kind: 'run', points: [[1, 0, 1], [1, 0, 1]], up: FLOOR }], 5), 0, 'no way, no time');
  assert.equal(pathDur(SEGS, Number.NaN), Math.round((12 / PATH.SPEED) * 1000), 'a pace that is no number is the default');
});

test('a path runs from its start until its end; a token without one does not run', () => {
  const p = path();
  assert.equal(pathRuns(undefined, 5_000), false);
  assert.equal(pathRuns(p, 999), true, 'waiting for its moment');
  assert.equal(pathRuns(p, 1_000), true);
  assert.equal(pathRuns(p, 6_999), true);
  assert.equal(pathRuns(p, 7_000), false);
});

test('the place on a path follows the server moment, each segment at the pace of its kind', () => {
  // two PATH_PACE units a second: a metre of each kind takes half its pace in seconds
  const p = path(SEGS, 1_000, COST * 500);
  const at = (m: number) => 1_000 + msAt(m) / 2;
  const before = placeOnPath(p, 0);
  assert.deepEqual(before.p, [0, 0, 0]);
  assert.equal(before.done, false);
  assert.equal(before.metres, 0);

  const a = placeOnPath(p, at(2));
  nearVec(a.p, [2, 0, 0]);
  assert.equal(a.seg, 0);
  assert.equal(a.kind, 'run');
  near(a.progress, 0.5);
  near(a.distance, 2);
  near(a.speed, 2 / PATH_PACE.run);
  near(a.metres, 2);

  const b = placeOnPath(p, at(5));
  nearVec(b.p, [4, 1, 0]);
  assert.equal(b.kind, 'climb');
  assert.equal(b.seg, 1);
  near(b.progress, 1 / 3);

  const c = placeOnPath(p, at(8));
  nearVec(c.p, [3, 3, 0]);
  assert.equal(c.kind, 'ceiling');
  nearVec(c.up, CEILING);

  const fall = placeOnPath(p, at(10.5));
  assert.equal(fall.kind, 'drop');
  nearVec(fall.p, [2, 1.5, 0]);
  near(fall.progress, 0.5);
  near(fall.speed, 2 / PATH_PACE.drop, 1e-9);
  near(fall.metres, 10.5);
  assert.ok(PATH_PACE.drop < PATH_PACE.run && PATH_PACE.climb < PATH_PACE.run, 'a fall and a climb are quicker than a run');

  const end = placeOnPath(p, 1_000 + COST * 500);
  assert.equal(end.done, true);
  assert.deepEqual(end.p, [2, 0, 0]);
  nearVec(end.up, FLOOR);
  assert.equal(end.seg, 3);
  assert.equal(end.progress, 1);
  assert.equal(end.speed, 0, 'nothing moves at the end');
  assert.deepEqual(placeOnPath(p, 1e12).p, [2, 0, 0]);
});

test('the same path at the same moment is the same place on every page', () => {
  const a = placeOnPath(path(), 4_321);
  const b = placeOnPath(copyPath(path()), 4_321);
  assert.deepEqual(a, b);
});

test('a figurine tilts from one normal to the next over a short stretch around the joint, never at once', () => {
  const p = path(SEGS, 0, COST * 1000);
  // well inside a segment: its own normal
  nearVec(placeOnPath(p, msAt(2)).up, FLOOR);
  nearVec(placeOnPath(p, msAt(5.5)).up, WALL);
  // at the joint of floor and wall: half way between them
  const joint = placeOnPath(p, msAt(4)).up;
  nearVec(joint, [-Math.SQRT1_2, Math.SQRT1_2, 0], 1e-9);
  // the stretch is PATH.BLEND either side
  nearVec(placeOnPath(p, msAt(4 - PATH.BLEND) - 1).up, FLOOR, 1e-9);
  nearVec(placeOnPath(p, msAt(4 + PATH.BLEND) + 1).up, WALL, 1e-9);
  // every normal on the way is a unit vector, and a small step in time is a small turn
  let last = placeOnPath(p, 0).up;
  for (let t = 10; t <= COST * 1000; t += 10) {
    const up = placeOnPath(p, t).up;
    near(length(up), 1, 1e-9);
    const step = Math.acos(Math.min(1, up[0] * last[0] + up[1] * last[1] + up[2] * last[2]));
    assert.ok(step < 0.2, `a jump of ${step} rad at ${t} ms`);
    last = up;
  }
});

test('the facing lies along the way in the plane of the surface, and is the ry of that surface', () => {
  const p = path(SEGS, 0, COST * 1000);
  const run = placeOnPath(p, msAt(1));
  nearVec(run.forward, [1, 0, 0]);
  near(run.ry, Math.PI / 2);
  // up a wall facing -X the way goes along +Y
  const climb = placeOnPath(p, msAt(5.5));
  nearVec(climb.forward, [0, 1, 0], 1e-9);
  // along the ceiling back towards -X
  const ceiling = placeOnPath(p, msAt(8));
  nearVec(ceiling.forward, [-1, 0, 0], 1e-9);
  for (const at of [run, climb, ceiling]) nearVec(surfaceFrame(at.up, at.ry).forward, at.forward, 1e-9);
});

test('a drop straight down keeps the facing it came with', () => {
  const p = path(SEGS, 0, COST * 1000);
  const drop = placeOnPath(p, msAt(11));
  assert.equal(drop.kind, 'drop');
  nearVec(drop.up, FLOOR);
  nearVec(drop.forward, [-1, 0, 0], 1e-9, );
  // a path that is nothing but a fall keeps the facing it is given
  const fall = placeOnPath(path([{ kind: 'drop', points: [[0, 3, 0], [0, 0, 0]], up: FLOOR }], 0, 1_000), 500, 1);
  near(fall.ry, 1);
});

test('the facing at the end is the stored ry: rounded to thousandths within (−π, π], or what the token had', () => {
  near(endFacing(SEGS, 0), -Math.PI / 2 + 0, 1e-3);
  assert.equal(endFacing(SEGS, 0), Math.round(endFacing(SEGS, 0) * 1000) / 1000);
  const end = placeOnPath(path(), 1e9);
  near(end.ry, endFacing(SEGS, 0), 5e-4);
  assert.equal(endFacing([{ kind: 'drop', points: [[0, 3, 0], [0, 0, 0]], up: FLOOR }], 1.25), 1.25);
  const back: PathSeg[] = [{ kind: 'run', points: [[0, 0, 0], [0, 0, -2]], up: FLOOR }];
  assert.ok(endFacing(back, 0) <= Math.PI && endFacing(back, 0) > -Math.PI);
  near(Math.abs(endFacing(back, 0)), 3.141, 1e-9);
});

test('facingRy turns a facing in the plane of a surface back into the angle about its normal', () => {
  for (const up of [FLOOR, WALL, CEILING, [0, 0, 1] as Vec3, [0.6, 0.8, 0] as Vec3]) {
    for (const ry of [0, 0.5, -1.2, 2.9]) near(facingRy(up, surfaceFrame(up, ry).forward), ry, 1e-9);
  }
});

test('two paths are the same when the start, the length and every segment are', () => {
  assert.equal(samePath(undefined, undefined), true);
  assert.equal(samePath(path(), undefined), false);
  assert.equal(samePath(path(), copyPath(path())), true);
  assert.equal(samePath(path(), path(SEGS, 1_001)), false);
  assert.equal(samePath(path(), path(SEGS, 1_000, 6_001)), false);
  const moved = copyPath(path());
  moved.segs[2].points[1] = [2, 3, 0.5];
  assert.equal(samePath(path(), moved), false);
  const held = copyPath(path());
  held.segs[0].holds = [[2, 0, 0]];
  assert.equal(samePath(path(), held), false);
});

test('a copy shares nothing with the path', () => {
  const p = path([{ kind: 'swing', points: [[0, 0, 0], [1, 1, 0]], up: FLOOR, holds: [[1, 2, 0]] }]);
  const c = copyPath(p);
  assert.deepEqual(c, p);
  c.segs[0].points[0][0] = 7;
  c.segs[0].holds![0][0] = 7;
  c.segs[0].up[0] = 7;
  assert.deepEqual(p.segs[0], { kind: 'swing', points: [[0, 0, 0], [1, 1, 0]], up: FLOOR, holds: [[1, 2, 0]] });
});

test('a player goes along a path on foot: run, leap, drop, ladder and climb', () => {
  assert.deepEqual([...PLAYER_PATH_KINDS].sort(), ['climb', 'drop', 'ladder', 'leap', 'run']);
});

test('with what the token stores at the end, the figurine turns onto it over the last stretch and arrives exactly there', () => {
  // a run up a slope; the server stores a floor, and the request turned the figurine to face back
  const slope: Vec3 = [0, 0.8, 0.6];
  const p = path([{ kind: 'run', points: [[0, 0, 0], [0, 0, 4]], up: slope }], 0, 4_000);
  const rest = { ry: 2.5 };
  // before the last stretch nothing changes
  assert.deepEqual(placeOnPath(p, 3_000, 0, rest), placeOnPath(p, 3_000, 0));
  const end = placeOnPath(p, 4_000, 0, rest);
  assert.equal(end.ry, 2.5);
  assert.deepEqual(end.up, [0, 1, 0]);
  // the last frames come to it with no jump
  let last = placeOnPath(p, 3_700, 0, rest);
  for (let t = 3_710; t <= 4_000; t += 10) {
    const at = placeOnPath(p, t, 0, rest);
    const turn = Math.acos(Math.min(1, at.up[0] * last.up[0] + at.up[1] * last.up[1] + at.up[2] * last.up[2]));
    assert.ok(turn < 0.1, `normal at ${t}`);
    assert.ok(Math.abs(Math.atan2(Math.sin(at.ry - last.ry), Math.cos(at.ry - last.ry))) < 0.2, `facing at ${t}`);
    nearVec(surfaceFrame(at.up, at.ry).forward, at.forward, 1e-9);
    last = at;
  }
  near(placeOnPath(p, 3_999.9, 0, rest).ry, 2.5, 1e-3);
});
