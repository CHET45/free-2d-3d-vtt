// Fewer triangles for the same surface: what is flat comes down to a few, the edges stay where they are, nothing opens.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Vec3 } from '../model.ts';
import { cross, dot, sub } from '../objects/polytope.ts';
import { thinSteps } from './thin.ts';

/** Vertices by place, as the welder of solids.ts names them. */
function points() {
  const list: Vec3[] = [];
  const known = new Map<string, number>();
  const of = (p: Vec3): number => {
    const key = p.map((x) => Math.round(x * 1000)).join();
    if (!known.has(key)) known.set(key, list.push(p) - 1);
    return known.get(key)!;
  };
  return { of, at: (v: number): Vec3 => list[v] };
}
/** The square a, a + u, a + u + v, a + v cut into n by n; `skip`: the cells left out; `bump`: where a point goes. */
function sheet(of: (p: Vec3) => number, a: Vec3, u: Vec3, v: Vec3, n: number, skip: (i: number, j: number) => boolean = () => false, bump: (p: Vec3) => Vec3 = (p) => p): number[] {
  const p = (i: number, j: number) => of(bump([0, 1, 2].map((k) => a[k] + (u[k] * i + v[k] * j) / n) as Vec3));
  const out: number[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (!skip(i, j)) out.push(p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j), p(i + 1, j + 1), p(i, j + 1));
  }
  return out;
}
function run<T>(steps: Generator<unknown, T, void>): { value: T; steps: number } {
  for (let n = 0; ; n++) {
    const r = steps.next();
    if (r.done) return { value: r.value, steps: n };
  }
}
const area = (at: (v: number) => Vec3, tris: readonly number[]): number => {
  let sum = 0;
  for (let i = 0; i < tris.length; i += 3) sum += Math.hypot(...cross(sub(at(tris[i + 1]), at(tris[i])), sub(at(tris[i + 2]), at(tris[i])))) / 2;
  return sum;
};
/** The directed edges without an opposite. */
const free = (tris: readonly number[]): Array<[number, number]> => {
  const all = new Set<string>();
  for (let i = 0; i < tris.length; i += 3) for (let k = 0; k < 3; k++) all.add(`${tris[i + k]}:${tris[i + (k + 1) % 3]}`);
  return [...all].map((e) => e.split(':').map(Number) as [number, number]).filter(([a, b]) => !all.has(`${b}:${a}`));
};

test('a flat wall of a thousand squares comes down to a few triangles with the same area and the same edge', () => {
  const { of, at } = points();
  const wall = sheet(of, [0, 0, 0], [4, 0, 0], [0, 3, 0], 24);
  const { value: { tris: thin } } = run(thinSteps(at, wall, 0.001));
  assert.ok(thin.length / 3 <= 4, `${thin.length / 3} of ${wall.length / 3}`);
  assert.ok(Math.abs(area(at, thin) - 12) < 1e-6);
  for (let i = 0; i < thin.length; i += 3) {
    assert.ok(cross(sub(at(thin[i + 1]), at(thin[i])), sub(at(thin[i + 2]), at(thin[i])))[2] > 0, 'none is turned over');
  }
});

test('a doorway in a wall stays open and as wide', () => {
  const { of, at } = points();
  const wall = sheet(of, [0, 0, 0], [4, 0, 0], [0, 4, 0], 32, (i, j) => i >= 12 && i < 20 && j < 16);
  for (const most of [0.001, 0.03]) {
    const { value: { tris: thin } } = run(thinSteps(at, wall, most));
    assert.ok(thin.length / 3 <= 14, `${thin.length / 3}`);
    assert.ok(Math.abs(area(at, thin) - 14) < 1e-6, `${most}: ${area(at, thin)}`);
  }
});

test('a rough surface gives way by as much as it may, and its free edge not at all', () => {
  const { of, at } = points();
  const ground = sheet(of, [0, 0, 0], [0, 0, 10], [10, 0, 0], 60, undefined, ([x, y, z]) => [x, y + (x === 0 || z === 0 || x === 10 || z === 10 ? 0 : 0.012 * Math.sin(x * 9) * Math.sin(z * 8)), z]);
  const { value: { tris: fine } } = run(thinSteps(at, ground, 0.001));
  const { value: { tris: rough, rise, sink }, steps } = run(thinSteps(at, ground, 0.03));
  assert.ok(rough.length < fine.length * 0.6, `${rough.length / 3} and ${fine.length / 3} of ${ground.length / 3}`);
  assert.ok(steps > 1);
  // every point of the ground as it was lies between what is said of the triangle over it: so far before, so far behind
  const flat = (v: number): Vec3 => at(v);
  let most = 0;
  for (let t = 0; t < ground.length; t += 33) for (const part of [[1, 0, 0], [0.5, 0.5, 0], [1 / 3, 1 / 3, 1 / 3]]) {
    const p = [0, 1, 2].map((k) => part.reduce((sum, w, i) => sum + w * at(ground[t + i])[k], 0));
    let found = false;
    for (let r = 0; r < rough.length && !found; r += 3) {
      const [a, b, c] = [flat(rough[r]), flat(rough[r + 1]), flat(rough[r + 2])];
      const side = (u: Vec3, v: Vec3): number => (v[2] - u[2]) * (p[0] - u[0]) - (v[0] - u[0]) * (p[2] - u[2]);
      const w = [side(b, c), side(c, a), side(a, b)], all = w[0] + w[1] + w[2];
      if (!w.every((x) => x / all >= -1e-9)) continue;
      found = true;
      const off = p[1] - (w[0] * a[1] + w[1] * b[1] + w[2] * c[1]) / all;
      most = Math.max(most, Math.abs(off));
      const say = (of: Map<number, number>): number => Math.min(...[0, 1, 2].map((k) => of.get(rough[r + k]) ?? 0));
      assert.ok(off <= say(rise) * 1.05 + 1e-6 && -off <= say(sink) * 1.05 + 1e-6, `${p}: ${off} of ${say(rise)} and ${say(sink)}`);
    }
    assert.ok(found, `${p}`);
  }
  assert.ok(most > 0.005 && most < 0.032, `${most}`);
  for (const [a, b] of free(rough)) {
    const [p, q] = [at(a), at(b)];
    assert.ok([0, 2].some((k) => (p[k] === 0 && q[k] === 0) || (p[k] === 10 && q[k] === 10)), `${p} to ${q}`);
  }
});

test('a fold beside the point taken out is told, though the point itself lies on what is left', () => {
  const { of, at } = points();
  const ring: Vec3[] = [[1, 0, 0], [0.6, 0.02, 0.9], [-0.5, 0, 0.9], [-0.5, 0, -0.9]];
  const fan = ring.flatMap((p, i) => [of([0, 0, 0]), of(ring[(i + 1) % 4]), of(p)]);
  const { value: { tris, rise, sink } } = run(thinSteps(at, fan, 0.03));
  assert.equal(tris.length / 3, 2);
  // the old edge to the lifted corner passes 9.5 mm over the new one
  assert.ok(Math.min(...rise.values()) > 0.009 && Math.max(...rise.values()) < 0.011, `${[...rise.values()]}`);
  assert.equal(sink.size, 0);
});

test('a box cut fine stays a box of twelve triangles, also one thinner than the surface may give way', () => {
  for (const thick of [0.02, 1]) {
    const { of, at } = points();
    const n = 8, [x, y, z]: Vec3[] = [[2, 0, 0], [0, 2, 0], [0, 0, thick]];
    const box = [
      ...sheet(of, [0, 0, 0], y, x, n), ...sheet(of, [0, 0, thick], x, y, n), ...sheet(of, [0, 0, 0], x, z, n),
      ...sheet(of, [0, 2, 0], z, x, n), ...sheet(of, [0, 0, 0], z, y, n), ...sheet(of, [2, 0, 0], y, z, n),
    ];
    assert.deepEqual(free(box), []);
    const { value: { tris: thin } } = run(thinSteps(at, box, 0.03));
    assert.equal(thin.length / 3, 12);
    assert.deepEqual(free(thin), []);
    let volume = 0;
    for (let i = 0; i < thin.length; i += 3) volume += dot(at(thin[i]), cross(at(thin[i + 1]), at(thin[i + 2]))) / 6;
    assert.ok(Math.abs(volume - 4 * thick) < 1e-9, `${volume}`);
  }
});

test('where three sheets meet in one line none of them leaves it', () => {
  const { of, at } = points();
  const tee = [...sheet(of, [0, 0, 0], [2, 0, 0], [0, 2, 0], 8), ...sheet(of, [2, 0, 0], [2, 0, 0], [0, 2, 0], 8), ...sheet(of, [2, 0, 0], [0, 0, 2], [0, 2, 0], 8)];
  const { value: { tris: thin } } = run(thinSteps(at, tee, 0.03));
  assert.ok(thin.length < tee.length / 3);
  assert.ok(Math.abs(area(at, thin) - 12) < 1e-6);
});
