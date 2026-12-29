// An open surface as one closed sheet: two triangles for one, no gap at a corner, and what folds back on itself left out.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSolids, solidCheck, THICKNESS, trianglesOf } from './solids.ts';
import type { SightMesh } from './solids.ts';
import { sheetSteps } from './sheets.ts';
import { indexTriangles, segmentBlocker } from './tris.ts';

type P = [number, number, number];
const quad = (a: P, b: P, c: P, d: P): number[] => [...a, ...b, ...c, ...a, ...c, ...d];
const cutBy = (m: SightMesh) => {
  const ix = indexTriangles(trianglesOf(m));
  return (a: P, b: P) => segmentBlocker(ix, ...a, ...b, -1) >= 0;
};
const closed = (m: SightMesh) => Array.from({ length: m.solids.length - 1 }, (_, i) => solidCheck(m, i));
/** Two walls that meet at a corner, looking into the room (+x, +z), 2 m high. */
const corner = [...quad([0, 0, 0], [3, 0, 0], [3, 2, 0], [0, 2, 0]), ...quad([0, 0, 3], [0, 0, 0], [0, 2, 0], [0, 2, 3])];

test('two walls at a corner are one closed solid without a gap in the corner', () => {
  const { mesh, report } = buildSolids([corner], { merge: 0.001 });
  assert.deepEqual([report.closed, report.thickened, mesh.solids.length - 1], [0, 1, 1]);
  // four faces, as many behind them, and a strip along the six free edges
  assert.equal(mesh.indices.length / 3, 4 * 2 + 6 * 2);
  const [solid] = closed(mesh);
  assert.ok(solid.closed);
  // the back of the corner is mitred: each wall is THICKNESS deep, out to the line where the two backs meet
  assert.ok(Math.abs(solid.volume - 2 * (3 * 3 - (3 - 0) * (3 - 0) + 2 * 3 * THICKNESS + THICKNESS ** 2)) < 1e-3, `${solid.volume}`);
  const cut = cutBy(mesh);
  for (let y = 0.1; y < 2; y += 0.2) assert.ok(cut([0.5, y, 0.5], [-0.5, y, -0.5]));
  assert.ok(!cut([0.5, 1, 0.5], [2.9, 1, 0.01]), 'the face stands where it was drawn');
});

test('a leaf folded in two is two sheets, a surface that turns every way in one point goes by its triangles', () => {
  const leaf = [...quad([0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]), ...quad([0, 1, 0], [1, 1, 0], [1, 0, 0.1], [0, 0, 0.1])];
  const folded = buildSolids([leaf], { merge: 0.001 });
  assert.equal(folded.mesh.solids.length - 1, 2);
  assert.ok(closed(folded.mesh).every((s) => s.closed));
  const ids = new Map<string, number>();
  const list: P[] = [];
  const vertex = (p: readonly number[]): number => {
    const key = p.map((x) => x.toFixed(3)).join();
    if (!ids.has(key)) ids.set(key, list.push([p[0], p[1], p[2]]) - 1);
    return ids.get(key)!;
  };
  // a thorn: four faces up to a point, each nearly along the axis
  const foot: P[] = [[0.1, 0, 0.1], [0.1, 0, -0.1], [-0.1, 0, -0.1], [-0.1, 0, 0.1]];
  const thorn = foot.flatMap((p, i) => [vertex(p), vertex(foot[(i + 1) % 4]), vertex([0, 3, 0])]);
  const sheets: number[][] = [], alone: number[][] = [];
  const steps = sheetSteps((v) => list[v], vertex, { tris: thorn, rise: new Map([[vertex([0, 3, 0]), 0.01]]), sink: new Map() }, THICKNESS,
    (tris) => sheets.push([...tris]), (...one) => alone.push(one));
  while (!steps.next().done);
  assert.deepEqual([alone.length, sheets.length], [4, 0]);
  assert.ok(alone.every(([, , , before, behind]) => before >= 0.01 && before < 0.012 && behind === THICKNESS));
});

test('no one sees through merged ground or rock what the triangles as drawn hid, and little more is hidden', () => {
  let seed = 5;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const n = 90;
  const ground: number[] = [];
  const over = (i: number, j: number): P => {
    const [x, z] = [i * 20 / n, j * 20 / n];
    return [x, 0.8 * Math.sin(x / 2) * Math.cos(z / 2.5) + 0.015 * Math.sin(x * 9) * Math.sin(z * 8), z];
  };
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) ground.push(...quad(over(i, j), over(i, j + 1), over(i + 1, j + 1), over(i + 1, j)));
  const rock: number[] = [];
  const at = (i: number, j: number): P => {
    const [a, b] = [i / 48 * 2 * Math.PI, j / 32 * Math.PI];
    const r = 2 + 0.3 * Math.sin(a * 2) * Math.sin(b) + (j % 32 === 0 ? 0 : 0.015 * Math.sin(a * 9) * Math.sin(b * 8));
    return [10 + r * Math.sin(b) * Math.cos(a % (2 * Math.PI)), 1 + r * Math.cos(b), 10 + r * Math.sin(b) * Math.sin(a % (2 * Math.PI))];
  };
  for (let i = 0; i < 48; i++) for (let j = 0; j < 32; j++) rock.push(...quad(at(i, j), at((i + 1) % 48, j), at((i + 1) % 48, j + 1), at(i, j + 1)));
  const turned = rock.map((_, i) => rock[i - i % 9 + [0, 1, 2, 6, 7, 8, 3, 4, 5][i % 9]]);
  for (const [name, part, whole] of [['ground', ground, 0], ['rock', rock, 1], ['rock inside out', turned, 1]] as const) {
    const [was, now] = [buildSolids([part]), buildSolids([part], { merge: 0.03 })];
    assert.deepEqual([was.report.closed, now.report.closed], [whole, whole], name);
    assert.ok(closed(now.mesh).every((s) => s.closed && s.volume > 0), name);
    assert.ok(now.mesh.indices.length < was.mesh.indices.length * 0.6, `${name}: ${now.mesh.indices.length} of ${was.mesh.indices.length}`);
    const [cut, cutNow] = [cutBy(was.mesh), cutBy(now.mesh)];
    let stopped = 0, more = 0;
    for (let i = 0; i < 6000; i++) {
      // from a hand over the ground at least: a segment within the thickness of a surface is nobody's look
      const [a, b] = [0, 1].map((): P => {
        const [x, z] = [rnd() * 20, rnd() * 20];
        return [x, 0.8 * Math.sin(x / 2) * Math.cos(z / 2.5) + 0.1 + rnd() * 1.6, z];
      });
      if (whole === 1 && [a, b].some((p) => Math.hypot(p[0] - 10, p[1] - 1, p[2] - 10) < 2.5)) continue;
      const hid = cut(a, b);
      if (hid) stopped++;
      if (hid) assert.ok(cutNow(a, b), `${name}: ${a} to ${b}`);
      else if (cutNow(a, b)) more++;
    }
    assert.ok(stopped > 500 && more < 6000 * 0.03, `${name}: ${stopped} stopped, ${more} more`);
  }
});
