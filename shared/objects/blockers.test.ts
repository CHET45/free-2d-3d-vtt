import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ObjectBody, Vec2, Vec3 } from '../model.ts';
import { mulberry32 } from '../rng.ts';
import { advance, BLOCK, gap, inside, partBlockers, relevant, shapeBlockers, sideBlockers, zoneBlockers } from './blockers.ts';
import type { Blocker, Mover, PartFoot, SideShape } from './blockers.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
const M: Mover = { r: 0.3, h: 1.8 };

const box = (id: string, c: Vec2, half: Vec2, o: { ry?: number; y0?: number; y1?: number; walk?: boolean } = {}): Blocker =>
  ({ kind: 'box', c, half, ry: o.ry ?? 0, y0: o.y0 ?? 0, y1: o.y1 ?? 2, id, walk: o.walk ?? false });
const disc = (id: string, c: Vec2, r: number, y0 = 0, y1 = 2): Blocker => ({ kind: 'disc', c, r, y0, y1, id, walk: false });
const poly = (id: string, pts: Vec2[], y0 = 0, y1 = 2): Blocker => ({ kind: 'poly', pts, y0, y1, id, walk: false });

/** Ground distance of the figurine's rim to a footprint: what the rule keeps at zero or above. */
const clearance = (b: PartFoot, p: Vec3, m: Mover = M) => gap(b, p[0], p[2]) - m.r;

const L_SHAPE: Vec2[] = [[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]];

describe('relevant', () => {
  test('a low thing is stepped over, a step of exactly STEP too', () => {
    assert.equal(relevant(box('a', [0, 0], [1, 1], { y1: 0.3 }), 0, M), false);
    assert.equal(relevant(box('a', [0, 0], [1, 1], { y1: BLOCK.STEP }), 0, M), false);
    assert.equal(relevant(box('a', [0, 0], [1, 1], { y1: BLOCK.STEP + 0.01 }), 0, M), true);
  });
  test('a thing whose underside is at PASS or higher is passed under', () => {
    assert.equal(relevant(box('a', [0, 0], [1, 1], { y0: BLOCK.PASS, y1: 3 }), 0, M), false);
    assert.equal(relevant(box('a', [0, 0], [1, 1], { y0: BLOCK.PASS - 0.01, y1: 3 }), 0, M), true);
  });
  test('a walkable top: from the floor it blocks, standing on it nothing does', () => {
    const desk = box('desk', [0, 0], [1, 1], { y1: 1, walk: true });
    assert.equal(relevant(desk, 0, M), true);
    assert.equal(relevant(desk, 1, M), false);
  });
  test('a mover lower than PASS needs only its own height', () => {
    const beam = box('beam', [0, 0], [1, 1], { y0: 0.6, y1: 2 });
    assert.equal(relevant(beam, 0, { r: 0.2, h: 0.5 }), false);
    assert.equal(relevant(beam, 0, M), true);
  });
  test('judged at the feet: a beam at 1.5 m blocks a figurine standing at 1 m', () => {
    const beam = box('beam', [0, 0], [1, 1], { y0: 1.5, y1: 3 });
    assert.equal(relevant(beam, 0, M), false);
    assert.equal(relevant(beam, 1, M), true);
  });
});

describe('gap', () => {
  test('a box: positive outside, 0 on the edge, minus the nearest edge inside', () => {
    const b = box('b', [0, 0], [1, 0.5]);
    near(gap(b, 2, 0), 1);
    near(gap(b, 1, 0.5), 0);
    near(gap(b, 0, 0), -0.5);
    near(gap(b, 0.8, 0), -0.2);
    near(gap(b, 2, 1.5), Math.SQRT2);
  });
  test('a turned box', () => {
    const b = box('b', [0, 0], [1, 0.5], { ry: Math.PI / 2 });
    near(gap(b, 0, 2), 1);
    near(gap(b, 2, 0), 1.5);
    const diamond = box('d', [0, 0], [0.5, 0.5], { ry: Math.PI / 4 });
    near(gap(diamond, 1, 0), 1 - Math.SQRT1_2);
  });
  test('a disc', () => {
    const d = disc('d', [1, 1], 0.5);
    near(gap(d, 1, 3), 1.5);
    near(gap(d, 1, 1), -0.5);
    near(gap(d, 1.5, 1), 0);
  });
  test('a concave polygon', () => {
    const p = poly('p', L_SHAPE);
    near(gap(p, 2, 2), 1);
    near(gap(p, 0.5, 2), -0.5);
    near(gap(p, 2, 0.5), -0.5);
    near(gap(p, 5, 0.5), 2);
    near(gap(p, 3, 0.5), 0);
  });
});

describe('advance', () => {
  const HEAD_ON: Array<[string, Blocker]> = [
    ['box', box('x', [0, 0], [0.5, 0.5])],
    ['disc', disc('x', [0, 0], 0.5)],
    ['polygon', poly('x', [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]])],
  ];
  for (const [kind, b] of HEAD_ON) {
    test(`a head-on leg stops within SKIN of a ${kind}`, () => {
      const r = advance([-3, 0, 0], [3, 0, 0], M, [b]);
      assert.equal(r.hit, 'x');
      const c = clearance(b, r.p);
      assert.ok(c >= 0 && c <= BLOCK.SKIN, `clearance ${c}`);
      near(r.p[2], 0);
    });
  }

  test('a grazing leg passes', () => {
    const b = box('x', [0, 0], [0.5, 0.5]);
    const r = advance([-3, 0, 0.81], [3, 0, 0.81], M, [b]);
    assert.equal(r.hit, null);
    assert.deepEqual(r.p, [3, 0, 0.81]);
  });

  test('a free leg ends at its end, a fresh copy', () => {
    const to: Vec3 = [1, 0.5, 2];
    const r = advance([0, 0, 0], to, M, []);
    assert.deepEqual(r, { p: [1, 0.5, 2], hit: null });
    assert.notEqual(r.p, to);
  });

  test('slide continues along the face that was touched', () => {
    const wall = box('wall', [0, 0], [0.5, 5]);
    const stop = advance([-2, 0, -1], [0, 0, 1], M, [wall]);
    near(stop.p[2], 0.2, 0.02);
    const slid = advance([-2, 0, -1], [0, 0, 1], M, [wall], { slide: true });
    assert.equal(slid.hit, 'wall');
    near(slid.p[2], 1, 1e-6);
    const c = clearance(wall, slid.p);
    assert.ok(c >= 0 && c <= BLOCK.SKIN, `clearance ${c}`);
  });

  test('slide continues once and not twice', () => {
    const wall = box('wall', [0, 0], [0.5, 5]);
    const slanted = box('slanted', [-1, 2.8], [1, 0.1], { ry: 0.3 });
    const r = advance([-3, 0, 0], [0, 0, 3], M, [wall, slanted], { slide: true });
    assert.equal(r.hit, 'slanted');
    assert.ok(r.p[0] <= -0.8 + 1e-9 && r.p[0] >= -0.8 - BLOCK.SKIN, `x ${r.p[0]}`);
    const c = clearance(slanted, r.p);
    assert.ok(c >= 0 && c <= BLOCK.SKIN, `clearance ${c}`);
  });

  test('two blockers with a gap narrower than the base stop it, a wider gap lets it through', () => {
    const narrow = [box('l', [-1.125, 0], [0.875, 0.5]), box('r', [1.125, 0], [0.875, 0.5])];
    const stopped = advance([0, 0, -3], [0, 0, 3], M, narrow);
    assert.notEqual(stopped.hit, null);
    assert.ok(stopped.p[2] < -0.5);
    const wide = [box('l', [-1.175, 0], [0.825, 0.5]), box('r', [1.175, 0], [0.825, 0.5])];
    assert.deepEqual(advance([0, 0, -3], [0, 0, 3], M, wide), { p: [0, 0, 3], hit: null });
  });

  test('a turned box', () => {
    const diamond = box('d', [0, 0], [0.5, 0.5], { ry: Math.PI / 4 });
    const r = advance([-3, 0, 0], [3, 0, 0], M, [diamond]);
    assert.equal(r.hit, 'd');
    assert.ok(r.p[0] <= -Math.SQRT1_2 - M.r && r.p[0] >= -Math.SQRT1_2 - M.r - BLOCK.SKIN, `x ${r.p[0]}`);
  });

  test('the height of from decides', () => {
    const desk = box('desk', [0, 0], [0.5, 0.5], { y1: 1 });
    assert.equal(advance([-3, 0, 0], [3, 1, 0], M, [desk]).hit, 'desk');
    assert.equal(advance([-3, 1, 0], [3, 0, 0], M, [desk]).hit, null);
    const beam = box('beam', [0, 0], [0.5, 0.5], { y0: 1.5, y1: 3 });
    assert.equal(advance([-3, 0, 0], [3, 0, 0], M, [beam]).hit, null);
    assert.equal(advance([-3, 1, 0], [3, 1, 0], M, [beam]).hit, 'beam');
  });

  test('skip leaves a blocker out', () => {
    const desk = box('desk', [0, 0], [0.5, 0.5], { y1: 1, walk: true });
    assert.deepEqual(advance([-3, 0, 0], [0, 1, 0], M, [desk], { skip: ['desk'] }), { p: [0, 1, 0], hit: null });
    assert.equal(advance([-3, 0, 0], [0, 1, 0], M, [desk], { skip: ['other'] }).hit, 'desk');
  });

  test('a moving leg is judged in the order of its way: the first thing on it stops it', () => {
    const near1 = box('near', [-1, 0], [0.2, 0.5]);
    const far = box('far', [1, 0], [0.2, 0.5]);
    assert.equal(advance([-3, 0, 0], [3, 0, 0], M, [far, near1]).hit, 'near');
  });
});

describe('advance from a start inside a footprint', () => {
  const wall = box('wall', [0, 0], [2, 0.1]);

  test('a figurine 5 cm into a wall, dragged across it, stays', () => {
    const from: Vec3 = [0, 0, -0.35];
    near(clearance(wall, from), -0.05);
    for (const slide of [false, true]) {
      const r = advance(from, [0, 0, 2], M, [wall], { slide });
      assert.equal(r.hit, 'wall');
      assert.ok(Math.hypot(r.p[0] - from[0], r.p[2] - from[2]) <= BLOCK.SKIN, `moved to ${r.p.join(', ')}`);
    }
  });

  test('dragged away, it moves, and the next blocker still stops it', () => {
    assert.deepEqual(advance([0, 0, -0.35], [0, 0, -1], M, [wall]), { p: [0, 0, -1], hit: null });
    const next = box('next', [0, -1.5], [2, 0.1]);
    const r = advance([0, 0, -0.35], [0, 0, -3], M, [wall, next]);
    assert.equal(r.hit, 'next');
    const c = clearance(next, r.p);
    assert.ok(c >= 0 && c <= BLOCK.SKIN, `clearance ${c}`);
  });

  test('along the wall it may move, as its gap stays', () => {
    const r = advance([0, 0, -0.35], [1, 0, -0.35], M, [wall]);
    assert.deepEqual(r, { p: [1, 0, -0.35], hit: null });
  });

  test('with its centre inside, it leaves by the nearer edge and not by the far one', () => {
    const thick = box('thick', [0, 0], [2, 0.3]);
    const from: Vec3 = [0, 0, -0.1];
    assert.deepEqual(advance(from, [0, 0, -2], M, [thick]), { p: [0, 0, -2], hit: null });
    const r = advance(from, [0, 0, 2], M, [thick]);
    assert.equal(r.hit, 'thick');
    assert.ok(Math.abs(r.p[2] - from[2]) <= BLOCK.SKIN, `z ${r.p[2]}`);
  });

  test('a seeded loop of 500 legs among random blockers never ends deeper inside a footprint than it started', () => {
    const rnd = mulberry32(2026);
    const between = (lo: number, hi: number) => lo + (hi - lo) * rnd();
    const list: Blocker[] = [];
    for (let i = 0; i < 14; i++) {
      const c: Vec2 = [between(-6, 6), between(-6, 6)];
      const kind = i % 4;
      if (kind === 0) list.push(box(`b${i}`, c, [between(0.05, 1.5), between(0.05, 1.5)], { ry: between(-3, 3) }));
      else if (kind === 1) list.push(disc(`d${i}`, c, between(0.1, 1.2)));
      else if (kind === 2) list.push(poly(`p${i}`, L_SHAPE.map(([x, z]) => [c[0] + x * 0.6, c[1] + z * 0.6] as Vec2)));
      else list.push(box(`w${i}`, c, [between(1, 4), 0.1], { ry: between(-3, 3), y0: between(0, 1), y1: between(0.3, 3) }));
    }
    let from: Vec3 = [0, 0, 0];
    for (let leg = 0; leg < 500; leg++) {
      if (leg % 25 === 0) from = [between(-7, 7), 0, between(-7, 7)];
      const to: Vec3 = [from[0] + between(-3, 3), 0, from[2] + between(-3, 3)];
      const before = list.filter((b) => relevant(b, from[1], M)).map((b) => [b, clearance(b, from)] as const);
      const r = advance(from, to, M, list, { slide: leg % 2 === 0 });
      for (const [b, c0] of before) {
        const c1 = clearance(b, r.p);
        assert.ok(c1 >= Math.min(c0, 0) - 1e-6, `leg ${leg}: ${b.id} from ${c0} to ${c1}`);
      }
      from = r.p;
    }
  });
});

describe('inside', () => {
  test('the relevant blockers closer than the radius', () => {
    const list = [
      box('touch', [0, 0], [0.5, 0.5]),
      box('low', [0, 0], [0.5, 0.5], { y1: 0.2 }),
      disc('far', [3, 0], 0.5),
      disc('rim', [1.3, 0], 0.5),
    ];
    assert.deepEqual(inside([0.7, 0, 0], M, list), ['touch', 'rim']);
    assert.deepEqual(inside([0.9, 0, 0], M, list), ['rim']);
    assert.deepEqual(inside([-0.8, 0, 0], M, list), []);
    assert.deepEqual(inside([0, 3, 0], M, list), []);
  });
});

describe('shapeBlockers', () => {
  const P: Vec3 = [10, 1, 5];
  const RY = Math.PI / 2;
  const S = 2;

  test('a box part: pose, turn and scale, walk passed on', () => {
    const shape = { kind: 'parts' as const, parts: [{ kind: 'box' as const, size: [1, 2, 0.5] as Vec3, at: [1, 0.5, 0] as Vec3, ry: 0.25, color: '#000000' }] };
    const [b] = shapeBlockers('crate', shape, P, RY, S, true);
    assert.equal(b.kind, 'box');
    assert.equal(b.id, 'crate');
    assert.equal(b.walk, true);
    if (b.kind !== 'box') return;
    near(b.c[0], 10);
    near(b.c[1], 3);
    assert.deepEqual(b.half, [1, 0.5]);
    near(b.ry, RY + 0.25);
    near(b.y0, 2);
    near(b.y1, 6);
    assert.equal(shapeBlockers('crate', shape, P, RY, S, false)[0].walk, false);
  });

  test('a cylinder and a ball are discs', () => {
    const shape = { kind: 'parts' as const, parts: [
      { kind: 'cyl' as const, r: 0.2, top: 0.5, h: 1, at: [0, 1, 0] as Vec3, color: '#000000' },
      { kind: 'cyl' as const, r: 0.3, h: 1, at: [0, 0, 1] as Vec3, color: '#000000' },
      { kind: 'ball' as const, r: 0.5, at: [0, 1, 0] as Vec3, color: '#000000' },
    ] };
    const [cyl, plain, ball] = shapeBlockers('lamp', shape, P, RY, S, false);
    assert.deepEqual(cyl, { kind: 'disc', c: [10, 5], r: 1, y0: 3, y1: 5, id: 'lamp', walk: false });
    assert.equal(plain.kind, 'disc');
    if (plain.kind === 'disc') {
      near(plain.c[0], 12);
      near(plain.c[1], 5);
      near(plain.r, 0.6);
    }
    assert.deepEqual(ball, { kind: 'disc', c: [10, 5], r: 1, y0: 2, y1: 4, id: 'lamp', walk: false });
  });

  test('a tube is a box per span, grown by its radius', () => {
    const shape = { kind: 'tube' as const, pts: [[0, 0, 0], [2, 0, 0], [2, 1, 2]] as Vec3[], r: 0.1, color: '#000000' };
    const list = shapeBlockers('pipe', shape, [0, 0, 0], 0, 1, false);
    assert.equal(list.length, 2);
    near(gap(list[0], 1, 0.5), 0.4);
    near(gap(list[0], 2.5, 0), 0.4);
    near(gap(list[0], 1, 0), -0.1);
    near(list[0].y0, -0.1);
    near(list[0].y1, 0.1);
    near(list[1].y1, 1.1);
    near(gap(list[1], 2, 2.5), 0.4);
    const turned = shapeBlockers('pipe', shape, P, RY, S, false);
    near(gap(turned[0], 10, 3), -0.2);
    near(gap(turned[0], 11, 3), 0.8);
  });

  test('a prism of axis y is its outline, rising h', () => {
    const shape = { kind: 'prism' as const, axis: 'y' as const, outline: L_SHAPE, h: 0.5, color: '#000000' };
    const [b] = shapeBlockers('heap', shape, P, RY, S, true);
    assert.equal(b.kind, 'poly');
    near(b.y0, 1);
    near(b.y1, 2);
    assert.equal(b.walk, true);
    near(gap(b, 10 + 2 * 1, 5 - 2 * 0.5), -1);
    near(gap(b, 10 + 2 * 2, 5 - 2 * 2), 2);
  });

  test('a prism of axis z is a wall: one box', () => {
    const shape = { kind: 'prism' as const, axis: 'z' as const, outline: [[-2, 0], [2, 0], [2, 3], [-2, 3]] as Vec2[], h: 0.2, color: '#000000' };
    const plain = shapeBlockers('panel', shape, [0, 0, 0], 0, 1, false);
    assert.equal(plain.length, 1);
    const [b] = plain;
    assert.equal(b.kind, 'box');
    if (b.kind === 'box') {
      near(b.c[0], 0);
      near(b.c[1], 0.1);
      near(b.half[0], 2);
      near(b.half[1], 0.1);
    }
    near(b.y1, 3);
    const posed = shapeBlockers('panel', shape, P, RY, S, false);
    assert.equal(posed.length, 1);
    near(posed[0].y1, 7);
    assert.equal(inside([10.2, 1, 5], M, posed).length, 1);
  });

  test('a gable of axis z is open beside its slopes', () => {
    const shape = { kind: 'prism' as const, axis: 'z' as const, outline: [[-1, 0], [1, 0], [0, 2]] as Vec2[], h: 0.2, color: '#000000' };
    const list = shapeBlockers('gable', shape, [0, 0, 0], 0, 1, false);
    assert.deepEqual(inside([0.9, 1.2, 0.1], M, list), []);
    assert.ok(inside([0, 1.2, 0.1], M, list).includes('gable'));
    assert.ok(inside([0.9, 0, 0.1], M, list).includes('gable'));
  });

  test('a model is one box, 0.6 × height wide', () => {
    const shape = { kind: 'model' as const, asset: '0123456789abcdef0123.glb', yaw: 90 as const, height: 2, color: '#000000' };
    const [b] = shapeBlockers('statue', shape, P, RY, S, true);
    assert.equal(b.kind, 'box');
    if (b.kind === 'box') {
      assert.deepEqual(b.c, [10, 5]);
      near(b.half[0], 1.2);
      near(b.half[1], 1.2);
    }
    near(b.y0, 1);
    near(b.y1, 5);
    assert.equal(b.walk, true);
  });
});

describe('shapeBlockers: a model with collision parts', () => {
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) <= 1e-9, `${a} is not ${b}`);
  const P: Vec3 = [10, 1, 5];
  const bridge = {
    kind: 'model' as const, asset: '0123456789abcdef0123.glb', yaw: 90 as const, height: 1, color: '#000000',
    collide: [
      { kind: 'box' as const, size: [6, 0.2, 1.5] as Vec3, at: [0, 0.8, 0] as Vec3, ry: 0.25, color: '#000000' },
      { kind: 'cyl' as const, r: 0.1, top: 0.2, h: 0.8, at: [2, 0, 0.5] as Vec3, color: '#000000' },
      { kind: 'ball' as const, r: 0.3, at: [0, 1.5, 0] as Vec3, color: '#000000' },
    ],
  };
  test('the parts as the parts of a shape of parts would be, turned with the object, never with the model\'s yaw', () => {
    const ry = Math.PI / 2;
    const s = 2;
    const got = shapeBlockers('bridge', bridge, P, ry, s, true);
    assert.deepEqual(got, shapeBlockers('bridge', { kind: 'parts', parts: bridge.collide }, P, ry, s, true));
    const [deck, post, ball] = got;
    assert.equal(deck.kind, 'box');
    if (deck.kind === 'box') {
      assert.deepEqual(deck.c, [10, 5]);
      near(deck.half[0], 6);
      near(deck.half[1], 1.5);
      near(deck.ry, ry + 0.25);
    }
    near(deck.y0, 1 + 1.6);
    near(deck.y1, 1 + 2);
    assert.equal(post.kind, 'disc');
    if (post.kind === 'disc') {
      // x 2, z 0.5 of the object, scaled by 2 and turned a quarter: +X goes to -Z of the world, +Z to +X
      near(post.c[0], 10 + 1);
      near(post.c[1], 5 - 4);
      near(post.r, 0.4);
    }
    near(ball.y0, 1 + 2.4);
    near(ball.y1, 1 + 3.6);
    assert.ok(got.every((b) => b.walk && b.id === 'bridge'));
    // the model's yaw does not turn them
    assert.deepEqual(shapeBlockers('bridge', { ...bridge, yaw: 0 }, P, ry, s, true), got);
  });
  test('a figurine walks under the deck and is stopped by the post', () => {
    const list = shapeBlockers('bridge', bridge, [0, 0, 0], 0, 1, false);
    assert.deepEqual(inside([-2.5, 0, 0], { r: 0.2, h: 0.7 }, list), []);
    assert.ok(inside([2, 0, 0.5], M, list).includes('bridge'));
  });
  test('an empty list is the old column', () => {
    assert.deepEqual(shapeBlockers('m', { ...bridge, collide: [] }, P, 0.3, 2, false),
      shapeBlockers('m', { ...bridge, collide: undefined }, P, 0.3, 2, false));
  });
});

describe('zoneBlockers', () => {
  const zone = (body: 'flat' | 'haze' | 'wall' | 'dome', h = 0): Extract<ObjectBody, { kind: 'zone' }> => ({
    kind: 'zone', area: { shape: 'circle', r: 2 }, h, look: { body, pattern: 'plain', fill: 0.5, edge: 0.5, motion: 'still' }, color: '#ff0000',
  });
  const P: Vec3 = [1, 0, 1];

  for (const body of ['flat', 'haze'] as const) {
    test(`a solid ${body} zone blocks its inside, also when it has no height`, () => {
      const list = zoneBlockers('fire', zone(body), P, 0, 1);
      assert.equal(list.length, 1);
      assert.equal(list[0].kind, 'poly');
      assert.deepEqual(inside([1, 0, 1], M, list), ['fire']);
      assert.ok(relevant(list[0], 0, M));
      assert.equal(advance([5, 0, 1], [1, 0, 1], M, list).hit, 'fire');
    });
  }

  for (const body of ['wall', 'dome'] as const) {
    test(`a solid ${body} zone blocks its rim: inside it moves, out it does not`, () => {
      const list = zoneBlockers('veil', zone(body, 3), P, 0, 1);
      assert.equal(list.length, 32);
      assert.deepEqual(inside([1, 0, 1], M, list), []);
      assert.deepEqual(advance([1, 0, 1], [1.5, 0, 1.5], M, list), { p: [1.5, 0, 1.5], hit: null });
      const out = advance([1, 0, 1], [6, 0, 1], M, list);
      assert.notEqual(out.hit, null);
      assert.ok(out.p[0] > 2.4 && out.p[0] < 1 + 2 - BLOCK.RIM - M.r + 0.01, `x ${out.p[0]}`);
      for (const b of list) assert.ok(clearance(b, out.p) >= 0);
      assert.equal(advance([6, 0, 1], [1, 0, 1], M, list).hit !== null, true);
      for (const b of list) assert.equal(b.kind, 'box');
    });
  }

  test('scale and turn move the footprint with the zone', () => {
    const body: Extract<ObjectBody, { kind: 'zone' }> = { ...zone('flat'), area: { shape: 'rect', len: 4, w: 1 } };
    const [b] = zoneBlockers('strip', body, [0, 0, 0], Math.PI / 2, 2);
    near(gap(b, 3.5, 0), -0.5);
    near(gap(b, 0, 1.5), 0.5);
  });
});

describe('partBlockers', () => {
  const pivot: Vec3 = [1, 0, 0];
  const p: Vec3 = [2, 0.5, 0];
  const RY = Math.PI / 2;

  test('a turned box, displaced about the pivot', () => {
    const [b] = partBlockers('crate', [{ kind: 'box', c: [1, 0], half: [0.5, 0.25], ry: 0.3, y0: 0, y1: 1 }], pivot, p, RY, 2, false);
    assert.equal(b.kind, 'box');
    if (b.kind !== 'box') return;
    near(b.c[0], 3);
    near(b.c[1], 0);
    near(b.half[0], 1);
    near(b.half[1], 0.5);
    near(b.ry, 0.3 + RY);
    near(b.y0, 0.5);
    near(b.y1, 2.5);
    assert.equal(b.id, 'crate');
  });

  test('a disc and the box of a tilted part, as polygons and discs move', () => {
    const feet: PartFoot[] = [
      { kind: 'disc', c: [2, 0], r: 0.3, y0: 0, y1: 0.8 },
      { kind: 'poly', pts: [[2, 0], [3, 0], [2, 1]], y0: 0.2, y1: 1.4 },
    ];
    const [d, t] = partBlockers('table', feet, pivot, p, RY, 2, true);
    assert.equal(d.kind, 'disc');
    if (d.kind === 'disc') {
      near(d.c[0], 3);
      near(d.c[1], -2);
      near(d.r, 0.6);
    }
    assert.equal(d.walk, true);
    assert.equal(t.kind, 'poly');
    if (t.kind === 'poly') {
      near(t.pts[1][0], 3);
      near(t.pts[1][1], -4);
      near(t.pts[2][0], 5);
      near(t.pts[2][1], -2);
    }
    near(t.y0, 0.9);
    near(t.y1, 3.3);
  });

  test('without a displacement the footprints are as built', () => {
    const foot: PartFoot = { kind: 'box', c: [4, 5], half: [1, 2], ry: 0.7, y0: 0, y1: 3 };
    assert.deepEqual(partBlockers('x', [foot], [3, 0, 3], [0, 0, 0], 0, 1, false), [{ ...foot, id: 'x', walk: false }]);
  });
});

describe('sideBlockers', () => {
  const side = (o: Partial<SideShape> = {}): SideShape => ({ origin: [0, 0, 0], ry: 0, len: 6, height: 3, t: 0.2, openings: [], ...o });
  const across = (s: number, y: number, list: Blocker[]) => advance([s, y, 2], [s, y, -2], M, list);

  test('a wall without openings is one box', () => {
    const list = sideBlockers('w', side({ origin: [1, 0.5, 2], ry: Math.PI / 2 }));
    assert.equal(list.length, 1);
    const [b] = list;
    assert.equal(b.kind, 'box');
    if (b.kind !== 'box') return;
    near(b.c[0], 1 - 0.1);
    near(b.c[1], 2 - 3);
    assert.deepEqual(b.half, [3, 0.1]);
    near(b.ry, Math.PI / 2);
    near(b.y0, 0.5);
    near(b.y1, 3.5);
    assert.equal(b.walk, false);
  });

  test('a door lets through, a window with a sill does not', () => {
    const door = sideBlockers('w', side({ openings: [{ s0: 1, s1: 2, sill: 0, top: 2.1 }] }));
    assert.equal(door.length, 3);
    assert.deepEqual(across(1.5, 0, door), { p: [1.5, 0, -2], hit: null });
    assert.equal(across(3, 0, door).hit, 'w');
    const window = sideBlockers('w', side({ openings: [{ s0: 1, s1: 2, sill: 0.9, top: 2 }] }));
    assert.equal(across(1.5, 0, window).hit, 'w');
  });

  test('a wall of 6 m with a floor at 3.2 m inside it', () => {
    const tall = side({ height: 6 });
    const upper = sideBlockers('w', side({ height: 6, openings: [{ s0: 2.4, s1: 3.6, sill: 3.2, top: 5 }] }));
    assert.deepEqual(across(3, 3.2, upper), { p: [3, 3.2, -2], hit: null });
    assert.equal(across(3, 0, upper).hit, 'w');
    const lower = sideBlockers('w', side({ height: 6, openings: [{ s0: 2.4, s1: 3.6, sill: 0, top: 2.1 }] }));
    assert.deepEqual(across(3, 0, lower), { p: [3, 0, -2], hit: null });
    assert.equal(across(3, 3.2, lower).hit, 'w');
    assert.equal(sideBlockers('w', tall).length, 1);
  });
});
