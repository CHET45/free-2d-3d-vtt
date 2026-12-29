import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Vec3 } from '../model.ts';
import type { SightBox } from './boxes.ts';
import { unpackKey } from './cells.ts';
import { boxPoints, eyePoint, tokenPoints } from './points.ts';
import { createSight, createSightCore } from './sight.ts';
import { indexTriangles } from './tris.ts';
import type { Sight } from './sight.ts';
import { sceneKit } from './testkit.ts';
import type { SceneKit } from './testkit.ts';

const UP: Vec3 = [0, 1, 0];

function build(make: (kit: SceneKit) => void, occluders: SightBox[] = []): Sight {
  const kit = sceneKit();
  make(kit);
  return createSight(kit.triangles(), { occluders });
}

/** Is the cell of this surface point (with this normal) among the visible ones? */
function seen(sight: Sight, visible: Uint32Array, p: Vec3, n: Vec3 = UP): boolean {
  const id = sight.cellOf(p, n);
  assert.ok(id >= 0, `no cell at ${p}`);
  return visible.includes(id);
}

/** Visible cells whose surface centre passes a test. */
function seenWhere(sight: Sight, visible: Uint32Array, where: (p: Vec3, n: Vec3) => boolean): number[] {
  const { surface, normal } = sight.cells;
  return [...visible].filter((i) => where(
    [surface[i * 3], surface[i * 3 + 1], surface[i * 3 + 2]],
    [normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]],
  ));
}

test('a gallery 3.05 m up sees the corridor floor below past its railing gap, not under itself', () => {
  const sight = build((k) => {
    k.box([0, -0.2, 0], [9, 0, 10]);
    k.box([-0.2, 0, 0], [0, 6, 10]);
    // The support wall and the deck of the gallery
    k.box([6, 0, 0], [6.2, 2.85, 10]);
    k.box([6, 2.85, 0], [9, 3.05, 10]);
    // A solid railing 1.2 m high with a gap at z 4.6..5.4
    k.box([6, 3.05, 0], [6.1, 4.25, 4.6]);
    k.box([6, 3.05, 5.4], [6.1, 4.25, 10]);
  });
  // Standing half a metre from the railing
  const eye = eyePoint([6.6, 3.05, 5]);
  const vis = sight.visibleCells(eye);
  assert.equal(seen(sight, vis, [2, 0, 5]), true, 'floor through the gap');
  assert.equal(seen(sight, vis, [2, 0, 9]), false, 'floor behind the solid railing');
  assert.equal(seen(sight, vis, [5.8, 0, 2]), false, 'floor at the foot of the gallery');
  assert.equal(seen(sight, vis, [7.5, 0, 5]), false, 'floor under the deck');
  assert.equal(seen(sight, vis, [0, 3, 5], [1, 0, 0]), true, 'the far corridor wall');
  // The corridor floor seen through the gap is a band, not a single cell
  const corridor = seenWhere(sight, vis, (p, n) => n[1] > 0.9 && p[1] === 0 && p[0] < 6);
  assert.ok(corridor.length >= 10, `corridor cells ${corridor.length}`);
});

test('a pit 9 m deep does not see the hall floor', () => {
  const sight = build((k) => {
    // The hall floor around a 10 × 10 m hole
    k.box([-10, -0.3, -10], [0, 0, 20]);
    k.box([10, -0.3, -10], [20, 0, 20]);
    k.box([0, -0.3, -10], [10, 0, 0]);
    k.box([0, -0.3, 10], [10, 0, 20]);
    // The pit's walls and floor
    k.box([-0.5, -9, -0.5], [0, -0.3, 10.5]);
    k.box([10, -9, -0.5], [10.5, -0.3, 10.5]);
    k.box([0, -9, -0.5], [10, -0.3, 0]);
    k.box([0, -9, 10], [10, -0.3, 10.5]);
    k.box([0, -9.2, 0], [10, -9, 10]);
    // The hall's walls and ceiling
    k.box([-10, 0, 19.7], [20, 6, 20]);
    k.box([-10, 0, -10], [-9.7, 6, 20]);
    k.box([-10, 6, -10], [20, 6.3, 20]);
  });
  const vis = sight.visibleCells(eyePoint([5, -9, 5]));
  const hallFloor = seenWhere(sight, vis, (p, n) => n[1] > 0.9 && Math.abs(p[1]) < 1e-6);
  assert.deepEqual(hallFloor, [], 'no hall floor cell');
  assert.equal(seen(sight, vis, [2, -9, 8]), true, 'the pit floor');
  assert.equal(seen(sight, vis, [0, -4, 5], [1, 0, 0]), true, 'a pit wall');
  assert.ok(seenWhere(sight, vis, (p, n) => n[1] < -0.9 && p[1] === 6).length > 0, 'the ceiling above the hole');

  // From the hall, far from the edge, the pit floor is out of sight
  const fromHall = sight.visibleCells(eyePoint([-5, 0, 5]));
  assert.deepEqual(seenWhere(sight, fromHall, (p) => p[1] === -9), []);
  assert.equal(seen(sight, fromHall, [15, 0, 15]), true, 'the hall floor across the hole');
});

function stairwell(k: SceneKit): void {
  k.box([0, -0.2, 0], [12, 0, 8]);
  // The upper floor at 3 m with a hole over the stairs (x 2..6, z 0..2)
  k.box([0, 2.8, 2], [12, 3, 8]);
  k.box([0, 2.8, 0], [2, 3, 2]);
  k.box([6, 2.8, 0], [12, 3, 2]);
  for (let s = 0; s < 10; s++) k.box([2 + s * 0.4, 0, 0], [2 + (s + 1) * 0.4, (s + 1) * 0.3, 2]);
  // A low ramp under the slab
  k.ramp({ x0: 8, x1: 11, z0: 5, z1: 7, y0: 0, y1: 0.8, base: 0, along: 'x' });
}

test('stairs and a ramp under a slab do not show the floor above, nor does the floor above show them', () => {
  const sight = build(stairwell);
  const upperTop = (p: Vec3, n: Vec3): boolean => n[1] > 0.9 && Math.abs(p[1] - 3) < 1e-6 && !(p[0] > 2 && p[0] < 6 && p[2] < 2);

  // From the foot of the stairs and from the top of the ramp, both under the slab
  for (const feet of [[1.5, 0, 1], [10.9, 0.8, 6]] as Vec3[]) {
    const vis = sight.visibleCells(eyePoint(feet));
    assert.deepEqual(seenWhere(sight, vis, upperTop), [], `upper floor from ${feet}`);
    // Some face of the staircase: its treads from the foot, its high end from the ramp
    assert.ok(seenWhere(sight, vis, (p) => p[1] > 0.2 && p[1] < 2.8 && p[0] > 2 && p[0] <= 6 && p[2] <= 2).length > 0, `steps from ${feet}`);
  }

  // From the upper floor: the ramp and the ground floor under the slab stay hidden; the stairs show through the hole
  const above = sight.visibleCells(eyePoint([10, 3, 6]));
  assert.deepEqual(seenWhere(sight, above, (p) => p[0] >= 8 && p[0] <= 11 && p[2] >= 5 && p[2] <= 7 && p[1] < 2), [], 'the ramp');
  assert.deepEqual(seenWhere(sight, above, (p, n) => n[1] > 0.9 && p[1] === 0), [], 'the ground floor');
  assert.ok(seenWhere(sight, above, upperTop).length > 50, 'the upper floor itself');
  assert.ok(seenWhere(sight, above, (p, n) => n[1] > 0.9 && p[1] > 1.5 && p[1] <= 3 && p[0] > 2 && p[0] < 6 && p[2] < 2).length > 0, 'the top step through the hole');

  // Standing in the stairwell above the slab level, both floors show
  const mid = sight.visibleCells(eyePoint([4.2, 1.8, 1]));
  assert.ok(seenWhere(sight, mid, upperTop).length > 0);
});

function doorway(k: SceneKit): void {
  k.box([-6, -0.2, -6], [6, 0, 6]);
  // A wall along x at z = 0 with a doorway 1 m wide and 2.1 m high
  k.box([-6, 0, -0.1], [-0.5, 3, 0.1]);
  k.box([0.5, 0, -0.1], [6, 3, 0.1]);
  k.box([-0.5, 2.1, -0.1], [0.5, 3, 0.1]);
}

const DOOR: SightBox = { id: 'door', center: [0, 1.05, 0], half: [0.5, 1.05, 0.05] };

test('a closed door blocks sight; opening or breaking it (no occluder) unblocks it', () => {
  const sight = build(doorway);
  const eye = eyePoint([2, 0, -3]);
  const roomB = (p: Vec3, n: Vec3): boolean => n[1] > 0.9 && p[1] === 0 && p[2] > 0.1;
  const open = seenWhere(sight, sight.visibleCells(eye), roomB);
  assert.ok(open.length > 10, `room B cells through the doorway ${open.length}`);

  sight.setOccluders([DOOR]);
  assert.deepEqual(seenWhere(sight, sight.visibleCells(eye), roomB), []);

  sight.setOccluders([]);
  assert.deepEqual(seenWhere(sight, sight.visibleCells(eye), roomB), open);
});

test('a door turned 90° in a wall along z blocks the same way', () => {
  const sight = build((k) => {
    k.box([-6, -0.2, -6], [6, 0, 6]);
    k.box([-0.1, 0, -6], [0.1, 3, -0.5]);
    k.box([-0.1, 0, 0.5], [0.1, 3, 6]);
    k.box([-0.1, 2.1, -0.5], [0.1, 3, 0.5]);
  });
  const eye = eyePoint([-3, 0, 2]);
  const roomB = (p: Vec3, n: Vec3): boolean => n[1] > 0.9 && p[1] === 0 && p[0] > 0.1;
  assert.ok(seenWhere(sight, sight.visibleCells(eye), roomB).length > 10);
  sight.setOccluders([{ ...DOOR, yaw: 90 }]);
  assert.deepEqual(seenWhere(sight, sight.visibleCells(eye), roomB), []);
});

test('slope cells are seen from the bottom of the slope; the far side of a hill is not', () => {
  const sight = build((k) => {
    k.box([-6, -0.2, -6], [14, 0, 10]);
    k.ramp({ x0: 0, x1: 4, z0: 0, z1: 4, y0: 0, y1: 2, base: 0, along: 'x' });
    k.ramp({ x0: 4, x1: 8, z0: 0, z1: 4, y0: 0, y1: 2, base: 0, along: 'x', rise: -1 });
  });
  for (const feet of [[-3, 0, 2], [-0.4, 0, 2]] as Vec3[]) {
    const vis = sight.visibleCells(eyePoint(feet));
    const near = seenWhere(sight, vis, (_p, n) => n[0] < -0.3 && n[1] > 0.5);
    const nearAll = [...Array(sight.cells.count).keys()].filter((i) => sight.cells.normal[i * 3] < -0.3 && sight.cells.normal[i * 3 + 1] > 0.5);
    assert.equal(near.length, nearAll.length, `every cell of the near slope from ${feet}`);
    // of the far slope only a cell lying over the ridge, whose other half is of the near one
    const { extraNormal, extraCount } = sight.cells;
    const over = (i: number): boolean => [0, 1].some((k) => k < extraCount[i] && extraNormal[i * 6 + k * 3] < -0.3);
    assert.deepEqual(seenWhere(sight, vis, (_p, n) => n[0] > 0.3 && n[1] > 0.5).filter((i) => !over(i)), [], 'the far slope');
    assert.equal(seen(sight, vis, [10, 0, 2]), false, 'floor behind the hill');
    assert.equal(seen(sight, vis, [2, 0, -5]), true, 'floor beside the hill');
  }
  // From the ridge both slopes show
  const ridge = sight.visibleCells(eyePoint([4, 2, 2]));
  assert.ok(seenWhere(sight, ridge, (_p, n) => n[0] > 0.3 && n[1] > 0.5).length > 0);
});

test('uneven ground in plain view is not dark where the middle of a cell faces away', () => {
  const height = (x: number, z: number): number => 0.8 * Math.sin(x / 2.2) * Math.cos(z / 2.6) + 0.12 * Math.sin(x * 2.1) * Math.sin(z * 1.7);
  const at = (i: number, j: number): Vec3 => [i * 0.4, height(i * 0.4, j * 0.4), j * 0.4];
  const quads: Vec3[][] = [];
  for (let i = 0; i < 50; i++) for (let j = 0; j < 50; j++) quads.push([at(i, j), at(i + 1, j), at(i + 1, j + 1)], [at(i, j), at(i + 1, j + 1), at(i, j + 1)]);
  const sight = build((k) => quads.forEach((q) => k.plane(q, UP)));
  const { surface, normal } = sight.cells;
  let plain = 0, dark = 0, away = 0;
  for (const [x, z] of [[10, 10], [4, 7], [15, 3]]) {
    const eye = sight.stand([x, height(x, z), z]).eye!;
    const vis = new Set(sight.visibleCells(eye));
    for (const i of vis) if ([0, 1, 2].reduce((d, k) => d + (eye[k] - surface[i * 3 + k]) * normal[i * 3 + k], 0) < 0) away++;
    for (const q of quads) {
      const p = [0, 1, 2].map((k) => (q[0][k] + q[1][k] + q[2][k]) / 3) as Vec3;
      const [u, v] = [1, 2].map((n) => q[n].map((c, k) => c - q[0][k]));
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as Vec3;
      const up = Math.sign(n[1]) / Math.hypot(...n);
      if (!sight.clear(eye, p.map((c, k) => c + n[k] * up * 0.003) as Vec3)) continue;
      plain++;
      if (!vis.has(sight.cellOf(p, n.map((c) => c * up) as Vec3))) dark++;
    }
  }
  assert.ok(plain > 3000 && away > 50, `${plain} spots in plain view, ${away} cells seen past a middle that faces away`);
  assert.ok(dark < plain * 0.05, `${dark} of ${plain} spots in plain view are dark`);
});

test('a thin wall, flat or uneven, never shows the side turned away from the eye', () => {
  for (const bump of [0, 0.12]) {
    const at = (i: number, j: number, side: number): Vec3 => [bump * Math.sin(i * 0.9) * Math.sin(j * 1.3) + side * 0.03, j * 0.25, i * 0.25];
    const sight = build((k) => {
      k.box([-6, -0.2, -2], [6, 0, 22], 0.5);
      for (const side of [-1, 1]) {
        for (let i = 0; i < 80; i++) {
          for (let j = 0; j < 12; j++) {
            k.plane([at(i, j, side), at(i + 1, j, side), at(i + 1, j + 1, side)], [side, 0, 0]);
            k.plane([at(i, j, side), at(i + 1, j + 1, side), at(i, j + 1, side)], [side, 0, 0]);
          }
        }
      }
      for (let i = 0; i < 80; i++) k.plane([at(i, 12, -1), at(i + 1, 12, -1), at(i + 1, 12, 1), at(i, 12, 1)], UP);
      for (const [i, d] of [[0, -1], [80, 1]]) for (let j = 0; j < 12; j++) k.plane([at(i, j, -1), at(i, j, 1), at(i, j + 1, 1), at(i, j + 1, -1)], [0, 0, d]);
    });
    for (const feet of [[-3, 0, 10], [-0.6, 0, 4], [-1, 0, 19], [0.7, 0, 12], [4, 0, 1]] as Vec3[]) {
      const eye = sight.stand(feet).eye!;
      const side = Math.sign(feet[0]);
      const vis = sight.visibleCells(eye);
      const onWall = (s: number): number => seenWhere(sight, vis, (p, n) => Math.abs(p[0]) < 0.3 && p[1] > 0.05 && n[0] * s > 0.5).length;
      assert.ok(onWall(side) > 100, `the near side from ${feet}`);
      assert.equal(onWall(-side), 0, `the far side from ${feet}, bumps of ${bump} m`);
    }
  }
});

test('targets: a token behind a wall is hidden, one in view or with its head over a low wall is seen', () => {
  const sight = build((k) => {
    doorway(k);
    // A low wall 1.4 m high
    k.box([-5, 0, -3.1], [0, 1.4, -2.9]);
  });
  const eye = eyePoint([0.5, 0, -4]);
  const t = (id: string, feet: Vec3) => ({ id, points: tokenPoints(feet) });
  const targets = [
    t('behind-wall', [4, 0, 3]),
    t('in-room', [-2, 0, -5]),
    t('behind-low-wall', [-3, 0, -1.5]),
    t('through-doorway', [0, 0, 3]),
  ];
  assert.deepEqual(sight.visibleTargets(eye, targets), ['in-room', 'behind-low-wall', 'through-doorway']);
  sight.setOccluders([DOOR]);
  assert.deepEqual(sight.visibleTargets(eye, targets), ['in-room', 'behind-low-wall']);
});

test('an object is seen by its corners; a door object is not hidden by its own occluder', () => {
  const sight = build(doorway, [DOOR]);
  const eye = eyePoint([2, 0, -3]);
  const crate: SightBox = { id: 'crate', center: [0, 0.3, 1.5], half: [0.3, 0.3, 0.3] };
  const doorTarget = { id: 'door', points: boxPoints(DOOR), ignore: 'door' };
  assert.deepEqual(sight.visibleTargets(eye, [{ id: 'crate', points: boxPoints(crate) }, doorTarget]), ['door']);
  sight.setOccluders([]);
  assert.deepEqual(sight.visibleTargets(eye, [{ id: 'crate', points: boxPoints(crate) }]), ['crate']);
  // Closed again: the door's centre sits inside its own box, so only the ignore lets it be seen
  sight.setOccluders([DOOR]);
  assert.equal(sight.sees(eye, [DOOR.center]), false);
  assert.equal(sight.sees(eye, [DOOR.center], 'door'), true);
});

test('visible ids are sorted and unique, and every visible cell of flat surfaces faces the eye', () => {
  const sight = build(stairwell);
  const eye = eyePoint([4.2, 1.8, 1]);
  const vis = sight.visibleCells(eye);
  for (let i = 1; i < vis.length; i++) assert.ok(vis[i] > vis[i - 1]);
  const { surface, normal } = sight.cells;
  for (const i of vis) {
    const d = (eye[0] - surface[i * 3]) * normal[i * 3] + (eye[1] - surface[i * 3 + 1]) * normal[i * 3 + 1] + (eye[2] - surface[i * 3 + 2]) * normal[i * 3 + 2];
    assert.ok(d > 0);
    assert.ok(unpackKey(sight.cells.keys[i]).face >= 0);
  }
});

test('visibleCells gives exactly the cells a plain segment test per cell gives', () => {
  // Random crates, walls and mounds in a room, with a door box: the direction map of blockers must not change any answer
  let seed = 11;
  const rnd = (): number => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const sight = build((k) => {
    k.box([-10, -0.3, -10], [10, 0, 10], 1);
    k.box([-10, 4, -10], [10, 4.3, 10], 1);
    for (let i = 0; i < 60; i++) {
      const x = rnd() * 18 - 9, z = rnd() * 18 - 9, s = 0.3 + rnd() * 1.5;
      k.box([x, 0, z], [x + s, s * (0.5 + rnd() * 2), z + s], 0.5);
    }
    for (let i = 0; i < 12; i++) {
      const x = rnd() * 16 - 8, z = rnd() * 16 - 8, top: Vec3 = [x + 0.7, 0.2 + rnd() * 0.3, z + 0.6];
      const rim: Vec3[] = [[x, 0, z], [x + 1.3, 0, z], [x + 1.3, 0, z + 1.3], [x, 0, z + 1.3]];
      rim.forEach((p, n) => k.plane([p, rim[(n + 1) % 4], top], UP));
    }
    k.box([-0.1, 0, -10], [0.1, 4, -1], 1);
    k.box([-0.1, 0, 1], [0.1, 4, 10], 1);
  }, [{ id: 'door', center: [0, 1, 0.5], half: [0.05, 1, 0.5] }]);
  const { count, surface, point, normal, extra, extraNormal, extraCount } = sight.cells;
  for (const feet of [[-5, 0, -5], [5, 0, 3], [0.5, 0, 0], [-8, 2, 8]] as Vec3[]) {
    const eye = eyePoint(feet);
    const want: number[] = [];
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      const before = (p: ArrayLike<number>, n: ArrayLike<number>, at: number): boolean =>
        (eye[0] - p[at]) * n[at] + (eye[1] - p[at + 1]) * n[at + 1] + (eye[2] - p[at + 2]) * n[at + 2] > 1e-9;
      const facing = before(surface, normal, o) || Array.from({ length: extraCount[i] }, (_, k) => i * 6 + k * 3).some((e) => before(extra, extraNormal, e));
      if (!(facing && sight.clear(eye, [point[o], point[o + 1], point[o + 2]]))) continue;
      // the centre and at least one more sample, when the cell has any
      const more = Array.from({ length: extraCount[i] }, (_, k): Vec3 => [extra[i * 6 + k * 3], extra[i * 6 + k * 3 + 1], extra[i * 6 + k * 3 + 2]]);
      if (more.length === 0 || more.some((p) => sight.clear(eye, p))) want.push(i);
    }
    assert.ok(want.length > 50, `cells seen from ${feet}: ${want.length}`);
    assert.deepEqual([...sight.visibleCells(eye)], want, `from ${feet}`);
  }
});

function crawlspace(k: SceneKit): void {
  k.box([0, -0.2, 0], [10, 0, 10]);
  // A thin slab 1.5 m up: the floor of the room above
  k.box([0, 1.5, 0], [10, 1.55, 10]);
  k.box([0, 1.55, 9.8], [10, 4, 10]);
}

test('stance: in a 1.5 m crawlspace the eye stays under the slab, both ways', () => {
  const sight = build(crawlspace);
  const crawler = sight.stand([5, 0, 5]);
  assert.equal(crawler.blind, false);
  assert.ok(crawler.eye && crawler.eye[1] < 1.5 && crawler.eye[1] > 1.3, `eye ${crawler.eye}`);
  for (const p of crawler.points) assert.ok(p[1] < 1.5, `sample ${p}`);
  const vis = sight.visibleCells(crawler.eye!);
  assert.deepEqual(seenWhere(sight, vis, (p) => p[1] > 1.5), [], 'nothing above the slab');
  assert.ok(seenWhere(sight, vis, (p, n) => n[1] > 0.9 && p[1] === 0).length > 50, 'the crawlspace floor');

  const above = sight.stand([7, 1.55, 7]);
  assert.equal(above.blind, false);
  assert.deepEqual(sight.visibleTargets(above.eye!, [{ id: 'crawler', points: crawler.points }]), []);
  assert.deepEqual(sight.visibleTargets(crawler.eye!, [{ id: 'above', points: above.points }]), []);
});

test('stance: under a low ceiling the eye and the head drop under it; in the open they are the plain offsets', () => {
  const sight = build((k) => {
    k.box([-5, -0.2, -5], [15, 0, 5]);
    k.box([-5, 1.4, -5], [5, 1.7, 5]);
  });
  const low = sight.stand([0, 0, 0]);
  assert.ok(low.eye![1] < 1.4 && low.eye![1] >= 1.3, `eye ${low.eye}`);
  assert.ok(low.points.every((p) => p[1] < 1.4));
  assert.equal(low.points.length, 3);
  assert.ok(seenWhere(sight, sight.visibleCells(low.eye!), (p, n) => n[1] > 0.9 && p[1] === 0).length > 50);

  const open = sight.stand([10, 0, 0]);
  assert.deepEqual(open.eye, eyePoint([10, 0, 0]));
  assert.deepEqual(open.points, tokenPoints([10, 0, 0]));
  // Feet a little inside the floor slab: lifted to just above it, not blind
  const sunk = sight.stand([10, -0.05, 0]);
  assert.equal(sunk.blind, false);
  assert.ok(sunk.points.every((p) => p[1] > 0));
});

test('stance: feet inside a solid or a closed door box leave the character blind and unseen', () => {
  const sight = build((k) => {
    doorway(k);
    k.box([-5, 0, 2], [-4, 3, 3]);
  }, [DOOR]);
  const walled = sight.stand([-4.5, 0, 2.5]);
  assert.deepEqual(walled, { eye: null, points: [], blind: true });
  const inDoor = sight.stand([0, 0, 0]);
  assert.equal(inDoor.blind, true);
  assert.deepEqual(sight.visibleTargets(eyePoint([2, 0, -3]), [{ id: 'in-door', points: inDoor.points }]), []);
  sight.setOccluders([]);
  assert.equal(sight.stand([0, 0, 0]).blind, false);
});

for (const [name, make, side] of [
  ['a wall inside one voxel (x 2.1..2.3)', (k: SceneKit) => k.box([2.1, 0, -0.5], [2.3, 3, 6.5]), (p: Vec3) => p[0] - 2.2],
  ['a wall turned 37°', (k: SceneKit) => k.obb([3, 1.5, 3], [0.1, 1.5, 5], 37),
    (p: Vec3) => Math.cos((37 * Math.PI) / 180) * (p[0] - 3) - Math.sin((37 * Math.PI) / 180) * (p[2] - 3)],
] as const) {
  test(`no floor is seen across ${name}, from either side`, () => {
    const sight = build((k) => {
      k.box([0, -0.2, 0], [6, 0, 6]);
      make(k);
    });
    const { surface } = sight.cells;
    for (const feet of [[0.8, 0, 3], [5.2, 0, 3], [1, 0, 5.5], [5, 0, 0.5]] as Vec3[]) {
      const mine = Math.sign(side(feet));
      const vis = sight.visibleCells(eyePoint(feet));
      assert.ok(vis.length > 30);
      for (const i of vis) {
        const d = side([surface[i * 3], surface[i * 3 + 1], surface[i * 3 + 2]]);
        if (Math.abs(d) <= 0.1 + 1e-6) continue; // the wall's own top
        assert.equal(Math.sign(d), mine, `cell ${i} across the wall seen from ${feet}`);
      }
      // Every floor point across the wall maps to no cell, or to a cell this eye does not see
      for (let x = 0.03; x < 6; x += 0.05) {
        for (let z = 0.03; z < 6; z += 0.25) {
          const d = side([x, 0, z]);
          if (Math.sign(d) === mine || Math.abs(d) <= 0.1) continue;
          const id = sight.cellOf([x, 0, z], UP);
          if (id >= 0) assert.ok(!vis.includes(id), `floor ${x},${z} across the wall shows as seen from ${feet}`);
        }
      }
    }
  });
}

test('with the door given as a splitter, the threshold behind a closed door is not seen', () => {
  const kit = sceneKit();
  doorway(kit);
  // A door hung on room B's face of the opening, so that the threshold voxel reaches past it
  const door: SightBox = { id: 'door', center: [0, 1.05, 0.25], half: [0.55, 1.05, 0.04] };
  const sight = createSight(kit.triangles(), { splitters: [door] });
  const eye = eyePoint([0.2, 0, -3]);
  sight.setOccluders([door]);
  const vis = sight.visibleCells(eye);
  for (let x = -0.45; x <= 0.45; x += 0.05) {
    for (let z = 0.3; z < 0.6; z += 0.05) {
      const id = sight.cellOf([x, 0, z], UP);
      if (id >= 0) assert.ok(!vis.includes(id), `threshold ${x},${z} behind the closed door shows as seen`);
    }
  }
  sight.setOccluders([]);
  assert.ok(seenWhere(sight, sight.visibleCells(eye), (p, n) => n[1] > 0.9 && p[1] === 0 && p[2] > 0.3).length > 10);
});

test('a cell is seen when its centre and at least one more sample are; a cell without an extra by its centre', () => {
  const sight = build((k) => k.box([0, -0.2, 0], [4, 0, 4]));
  const t = sight.cells;
  const eye: Vec3 = [2, 3, 2];
  const all = sight.visibleCells(eye);
  // an inner floor cell with two extras, and a corner cell with none
  const inner = [...all].find((i) => t.extraCount[i] === 2 && Math.abs(t.surface[i * 3] - 2) < 1 && Math.abs(t.surface[i * 3 + 2] - 2) < 1)!;
  const corner = [...all].find((i) => t.extraCount[i] === 0)!;
  assert.ok(inner !== undefined && corner !== undefined);
  const cap = (id: string, p: Vec3): SightBox => ({ id, center: p, half: [0.02, 0.02, 0.02] });
  const ex = (k: number): Vec3 => [t.extra[inner * 6 + k * 3], t.extra[inner * 6 + k * 3 + 1], t.extra[inner * 6 + k * 3 + 2]];
  // both extras hidden (a small box over each test point), the centre in view: not seen
  sight.setOccluders([cap('a', ex(0)), cap('b', ex(1))]);
  assert.ok(sight.clear(eye, [t.point[inner * 3], t.point[inner * 3 + 1], t.point[inner * 3 + 2]]), 'the centre is clear');
  assert.equal(sight.visibleCells(eye).includes(inner), false);
  // one extra in view again: seen
  sight.setOccluders([cap('a', ex(0))]);
  assert.equal(sight.visibleCells(eye).includes(inner), true);
  // the corner cell has no extra: its centre alone decides
  const c: Vec3 = [t.point[corner * 3], t.point[corner * 3 + 1], t.point[corner * 3 + 2]];
  sight.setOccluders([]);
  assert.equal(sight.visibleCells(eye).includes(corner), true);
  sight.setOccluders([cap('c', c)]);
  assert.equal(sight.visibleCells(eye).includes(corner), false);
});

test('the core without cells answers segments, targets and stances exactly as the full sight', () => {
  const make = (k: SceneKit) => {
    k.box([0, -0.2, 0], [10, 0, 10]);
    k.box([4.9, 0, 0], [5.1, 3, 10]);
    k.box([0, 1.5, 0], [3, 1.55, 3]);
  };
  const kit = sceneKit();
  make(kit);
  const door: SightBox = { id: 'door', center: [5, 1, 5], half: [0.2, 1, 0.5] };
  const tris = kit.triangles();
  const core = createSightCore(indexTriangles(tris), [door]);
  const full = createSight(tris, { occluders: [door] });
  assert.equal('cells' in core, false);
  assert.equal('visibleCells' in core, false);
  const feet: Vec3[] = [[1, 0, 1], [8, 0, 2], [2, 0, 8], [5, 0, 5]];
  for (const a of feet) {
    assert.deepEqual(core.stand(a), full.stand(a));
    for (const b of feet) assert.equal(core.clear(eyePoint(a), eyePoint(b)), full.clear(eyePoint(a), eyePoint(b)));
    const targets = feet.map((f, i) => ({ id: `t${i}`, points: tokenPoints(f) }));
    assert.deepEqual(core.visibleTargets(eyePoint(a), targets), full.visibleTargets(eyePoint(a), targets));
  }
  assert.equal(core.clear([1, 1, 5], [8, 1, 5]), false, 'the wall');
  core.setOccluders([]);
  assert.equal(core.occluders.count, 0);
});

test('the index of the core gives the stance only: no raw eye or token points', async () => {
  const idx = await import('./index.ts');
  assert.equal('eyePoint' in idx, false);
  assert.equal('tokenPoints' in idx, false);
  assert.equal(typeof idx.createSightCore, 'function');
});
