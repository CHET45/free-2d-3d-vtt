import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERMISSIVE_HOOKS } from '../hooks.ts';
import { LIMITS } from '../limits.ts';
import type { Piece, Vec3 } from '../model.ts';
import { createReaders } from '../validate.ts';
import { flightMs, fractureBox, piecePoseAt, rotate, seedOf, WRECK_TRIS } from './fracture.ts';
import type { FractureInput } from './fracture.ts';
import { volumeOf } from './polytope.ts';
import { BREAK_STYLES } from './shatter.ts';
import type { BreakStyle } from './shatter.ts';

/** A door leaf 1 m wide, 2.2 m high, 5 cm thick, standing on the floor at y 0, its face to ±z; the GM looks from the south. */
const DOOR: FractureInput = {
  box: { c: [5, 1.1, 0], half: [0.5, 1.1, 0.025], ry: 0 },
  floor: 0, colors: ['#556677'], seed: seedOf('door-hub'), from: [5, 6, 8], speed: 4,
};
const CRATE: FractureInput = { box: { c: [2, 0.4, 3], half: [0.4, 0.4, 0.4], ry: 0.4 }, floor: 0, colors: ['#a07a4a', '#8a6438'], seed: seedOf('crate'), from: [4, 3, 8], speed: 4 };
const RACK: FractureInput = { box: { c: [0, 1, 0], half: [1.2, 1, 0.3], ry: 1.1 }, floor: 0, colors: ['#3c6e8f'], seed: seedOf('shelf'), from: [-3, 4, 6], speed: 7 };
const PANE: FractureInput = { box: { c: [0, 1.25, 0], half: [1.5, 1.25, 0.015], ry: 0 }, floor: 0, colors: ['#a8d8e8'], seed: seedOf('pane'), from: [0.6, 1.6, 5], speed: 4 };
const SHAPES = { door: DOOR, crate: CRATE, rack: RACK, pane: PANE };

/** The corners of a piece at a pose, world metres. */
function corners(piece: Piece, p: Vec3, q: [number, number, number, number]): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < piece.v.length; i += 3) {
    const r = rotate(q, [piece.v[i] / 1000, piece.v[i + 1] / 1000, piece.v[i + 2] / 1000]);
    out.push([p[0] + r[0], p[1] + r[1], p[2] + r[2]]);
  }
  return out;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Newell's normal of a face: robust for a loop that is planar only to the millimetre. */
function faceNormalOf(pts: Vec3[], face: number[]): Vec3 {
  const n: Vec3 = [0, 0, 0];
  for (let k = 0; k < face.length; k++) {
    const a = pts[face[k]];
    const b = pts[face[(k + 1) % face.length]];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return n;
}

/** Every face faces outward and every vertex lies behind every face's plane: a convex piece, as the format asks. */
function convex(piece: Piece): boolean {
  const pts = corners(piece, [0, 0, 0], [0, 0, 0, 1]);
  const mid = pts.reduce((m, p) => [m[0] + p[0] / pts.length, m[1] + p[1] / pts.length, m[2] + p[2] / pts.length] as Vec3, [0, 0, 0] as Vec3);
  return piece.f.every((face) => {
    const n = faceNormalOf(pts, face);
    const a = pts[face[0]];
    if (dot(n, sub(a, mid)) <= 0) return false;
    const len = Math.hypot(...n);
    return pts.every((p) => dot(n, sub(p, a)) / len <= 0.0015);
  });
}

/** The volume of a piece as stored. */
function pieceVolume(piece: Piece): number {
  const p: Vec3[] = [];
  for (let i = 0; i < piece.v.length; i += 3) p.push([piece.v[i] / 1000, piece.v[i + 1] / 1000, piece.v[i + 2] / 1000]);
  return volumeOf({ p, f: piece.f });
}

const tris = (w: { pieces: Piece[] }) => w.pieces.reduce((s, p) => s + p.f.reduce((a, f) => a + f.length - 2, 0), 0);
const boxVolume = (i: FractureInput) => 8 * i.box.half[0] * i.box.half[1] * i.box.half[2];
const read = createReaders(PERMISSIVE_HOOKS)['object:set'];

for (const style of BREAK_STYLES) {
  test(`${style}: every piece convex and within every limit of the format, which the request reader takes as it is`, () => {
    for (const [name, input] of Object.entries(SHAPES)) {
      for (const seed of [1, 2, 3, 4, 5]) {
        const wreck = fractureBox({ ...input, style, seed: seedOf(`${name}-${seed}`) });
        assert.ok(wreck.pieces.length >= 2 && wreck.pieces.length <= LIMITS.wreckPieces, `${name}: ${wreck.pieces.length}`);
        assert.ok(tris(wreck) <= WRECK_TRIS, `${name}: ${tris(wreck)} triangles`);
        assert.ok(wreck.colors.length >= 1 && wreck.colors.length <= 8);
        for (const p of wreck.pieces) {
          assert.ok(p.v.length / 3 >= 4 && p.v.length / 3 <= LIMITS.pieceVerts);
          assert.ok(p.f.length >= 4 && p.f.length <= LIMITS.pieceFaces);
          assert.ok(p.f.every((f) => f.length >= 3 && f.length <= 12));
          assert.ok(p.c < wreck.colors.length);
          assert.ok(convex(p), `${name} ${seed}: ${JSON.stringify(p)}`);
          assert.ok(pieceVolume(p) > 0, 'faces counter-clockwise from outside');
        }
        const r = read({ op: { kind: 'break', id: 'door-hub', wreck } });
        assert.ok(r.ok, JSON.stringify(r));
        assert.deepEqual((r.value.op as { wreck: unknown }).wreck, wreck);
      }
    }
    const many = fractureBox({ ...DOOR, style, pieces: 500 });
    assert.ok(many.pieces.length <= LIMITS.wreckPieces);
  });

  test(`${style}: the same seed breaks the same way, another seed another way`, () => {
    assert.deepEqual(fractureBox({ ...CRATE, style }), fractureBox({ ...CRATE, style }));
    assert.notDeepEqual(fractureBox({ ...CRATE, style }), fractureBox({ ...CRATE, style, seed: seedOf('crate-2') }));
  });
}

test('solid styles keep the volume of the box; cardboard and bulky wood and steel (a crate, a rack) keep only their sides', () => {
  const solid: BreakStyle[] = ['stone', 'glass'];
  for (const [name, input] of Object.entries(SHAPES)) {
    for (const style of solid) {
      const v = fractureBox({ ...input, style }).pieces.reduce((s, p) => s + pieceVolume(p), 0) / boxVolume(input);
      // the smallest pieces past the limits may go
      assert.ok(v > 0.9 && v < 1.01, `${style} ${name}: ${v}`);
    }
    const metal = fractureBox({ ...input, style: 'metal' }).pieces.reduce((s, p) => s + pieceVolume(p), 0) / boxVolume(input);
    if (name === 'door' || name === 'pane') assert.ok(metal > 0.9 && metal < 1.01, `metal ${name}: ${metal}`);
    else assert.ok(metal > 0.02 && metal < 0.5, `metal ${name}: ${metal}`);
    const wood = fractureBox({ ...input, style: 'wood' }).pieces.reduce((s, p) => s + pieceVolume(p), 0) / boxVolume(input);
    if (name === 'door' || name === 'pane') assert.ok(wood > 0.9 && wood < 1.01, `wood ${name}: ${wood}`);
    else assert.ok(wood > 0.1 && wood < 0.7, `wood ${name}: ${wood}`);
    const card = fractureBox({ ...input, style: 'card' }).pieces.reduce((s, p) => s + pieceVolume(p), 0) / boxVolume(input);
    assert.ok(card > 0.02 && card < 0.6, `card ${name}: ${card}`);
  }
});

test('the pieces start inside the box where they were cut', () => {
  for (const style of BREAK_STYLES) {
    for (const p of fractureBox({ ...DOOR, style }).pieces) {
      for (const c of corners(p, p.o, [0, 0, 0, 1])) {
        assert.ok(c[0] >= 4.5 - 0.002 && c[0] <= 5.5 + 0.002 && c[1] >= -0.002 && c[1] <= 2.2 + 0.002 && Math.abs(c[2]) <= 0.027, `${style} ${JSON.stringify(c)}`);
      }
    }
  }
});

test('loose pieces rest on the floor on the far side from the blow; nothing rests under the floor', () => {
  for (const style of BREAK_STYLES) {
    for (const input of [DOOR, { ...DOOR, from: [5, 6, -8] as Vec3 }]) {
      const south = input.from[2] > 0;
      for (const p of fractureBox({ ...input, style }).pieces) {
        const rest = corners(p, p.p, p.q);
        const low = Math.min(...rest.map((c) => c[1]));
        assert.ok(low >= DOOR.floor - 0.003, `${style}: under the floor ${low}`);
        const moved = Math.hypot(p.p[0] - p.o[0], p.p[2] - p.o[2]);
        if (style === 'metal' && moved < 0.25) continue;
        assert.ok(Math.abs(low - DOOR.floor) <= 0.003, `${style}: rests on the floor ${low}`);
        assert.ok(south ? p.p[2] < -0.05 : p.p[2] > 0.05, `${style}: away from the blow ${p.p[2]}`);
      }
    }
  }
});

test('the styles differ: stone chunks and chips, long wooden splinters, thin glass shards, few metal parts that stay', () => {
  const stats = (style: BreakStyle, input: FractureInput) => {
    const w = fractureBox({ ...input, style });
    const sizes = w.pieces.map((p) => {
      const c = corners(p, [0, 0, 0], [0, 0, 0, 1]);
      const ext = [0, 1, 2].map((k) => Math.max(...c.map((q) => q[k])) - Math.min(...c.map((q) => q[k]))).sort((a, b) => b - a);
      return { long: ext[0], thin: ext[2], vol: pieceVolume(p) };
    });
    return { w, sizes };
  };
  const stone = stats('stone', CRATE);
  const vols = stone.sizes.map((s) => s.vol).sort((a, b) => a - b);
  assert.ok(vols[vols.length - 1] > 8 * vols[0], 'stone: chunks of varied size and small chips');
  const wood = stats('wood', { ...CRATE, box: { ...CRATE.box, ry: 0 } });
  assert.ok(wood.sizes.filter((s) => s.long > 3 * s.thin).length >= wood.sizes.length / 2, 'wood: long pieces');
  const glass = stats('glass', PANE);
  assert.ok(glass.sizes.every((s) => s.thin <= 0.031), 'glass: shards of the pane');
  assert.ok(glass.w.pieces.length >= 14, 'glass: many shards');
  const metal = stats('metal', RACK);
  assert.ok(metal.w.pieces.length <= 10, 'metal: few parts');
  assert.ok(stats('metal', DOOR).w.pieces.length <= 7, 'metal: a steel door, fewer');
  const stay = metal.w.pieces.filter((p) => Math.hypot(p.p[0] - p.o[0], p.p[2] - p.o[2]) < 0.25);
  assert.ok(stay.length >= 2, 'metal: the base and a bent part stay where they were');
  assert.ok(stay.some((p) => p.p[1] > 0.5 && Math.abs(p.q[3]) < 0.999), 'metal: a bent part stays up, turned');
});

test('glass breaks radially about the point of the blow: the small shards are near it', () => {
  for (const hitX of [-0.9, 0.9]) {
    const w = fractureBox({ ...PANE, style: 'glass', from: [hitX, 1.0, 5] });
    const near = w.pieces.map((p) => {
      const c = corners(p, p.o, [0, 0, 0, 1]);
      const mid = c.reduce((m, q) => [m[0] + q[0] / c.length, m[1] + q[1] / c.length, m[2] + q[2] / c.length] as Vec3, [0, 0, 0] as Vec3);
      return { d: Math.hypot(mid[0] - hitX, mid[1] - 1.0), v: pieceVolume(p) };
    }).sort((a, b) => a.v - b.v);
    const small = near.slice(0, 4).reduce((s, x) => s + x.d, 0) / 4;
    const large = near.slice(-4).reduce((s, x) => s + x.d, 0) / 4;
    assert.ok(small < large, `${hitX}: ${small} < ${large}`);
  }
});

test('a turned box turns its pieces', () => {
  const turned = fractureBox({ ...DOOR, style: 'wood', box: { ...DOOR.box, ry: Math.PI / 2 } });
  for (const p of turned.pieces) {
    const start = corners(p, p.o, [0, 0, 0, 1]);
    assert.ok(start.every((c) => Math.abs(c[0] - 5) <= 0.027), 'a door turned a quarter is thin along x');
  }
});

test('the flight: as cut before the moment, on its way during, at rest after; the same on every page', () => {
  const [p] = fractureBox(DOOR).pieces;
  const at = 10_000;
  assert.deepEqual(piecePoseAt(p, at, at - 1), { p: p.o, q: [0, 0, 0, 1] });
  const end = piecePoseAt(p, at, at + flightMs(p) + 1);
  assert.ok(p.q[3] >= 0, 'stored with w at least 0');
  const almost = piecePoseAt(p, at, at + flightMs(p) - 1);
  assert.ok(Math.abs(almost.q[0] - p.q[0]) < 0.05 && Math.abs(almost.q[3] - p.q[3]) < 0.05, 'no flip at the end');
  assert.deepEqual(end, { p: p.p, q: p.q });
  const mid = piecePoseAt(p, at, at + flightMs(p) / 2);
  assert.ok(mid.p[2] < p.o[2] && mid.p[2] > p.p[2]);
  assert.ok(Math.abs(Math.hypot(...mid.q) - 1) < 1e-3, 'a unit turn, as far as 4 decimals of the rest allow');
  assert.deepEqual(piecePoseAt(p, at, at + 400), piecePoseAt(p, at, at + 400));
  assert.ok(flightMs(p) >= 500 && flightMs(p) <= 1600);
  // a part that bends where it stands turns about its origin without a hop
  const bent = { o: [0, 1, 0] as Vec3, p: [0, 1, 0] as Vec3, q: [0.3827, 0, 0, 0.9239] as [number, number, number, number] };
  assert.deepEqual(piecePoseAt(bent, at, at + 250).p, [0, 1, 0]);
});
