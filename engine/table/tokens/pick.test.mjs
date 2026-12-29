// Which figurine is under a screen point: by its body on the screen and by its plate, without a ray.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { pickToken, screenBox } from './pick.ts';

const RECT = { left: 100, top: 50, width: 1600, height: 900 };

/** A camera 20 m in front of the origin and 10 m up, looking at it. */
function camera() {
  const c = new THREE.PerspectiveCamera(40, RECT.width / RECT.height, 0.1, 500);
  c.position.set(0, 10, 20);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  return c;
}

/** Client coordinates of a world point. */
function screen(c, x, y, z) {
  const v = new THREE.Vector3(x, y, z).project(c);
  return [RECT.left + (v.x * 0.5 + 0.5) * RECT.width, RECT.top + (-v.y * 0.5 + 0.5) * RECT.height];
}

/** Pixels that one metre across the screen takes at a world point. */
function pixelsPerMetre(c, x, y, z) {
  const right = new THREE.Vector3().setFromMatrixColumn(c.matrixWorld, 0);
  const [ax, ay] = screen(c, x, y, z);
  const [bx, by] = screen(c, x + right.x, y + right.y, z + right.z);
  return Math.hypot(bx - ax, by - ay);
}

const token = (id, x, z, over = {}) => ({
  id, feet: new THREE.Vector3(x, 0, z), height: 1.75, radius: 0.3, thick: 0.3, plate: null, own: false, selected: false, ...over,
});

const pick = (items, c, [x, y], slack = 8) => pickToken(items, c, RECT, x, y, slack);

test('a pointer on the body hits, anywhere between the feet and the top', () => {
  const c = camera();
  const items = [token('a', 0, 0)];
  for (const y of [0, 0.4, 0.9, 1.4, 1.75]) {
    const hit = pick(items, c, screen(c, 0, y, 0));
    assert.equal(hit?.id, 'a', `at ${y} m`);
    assert.ok(hit.distancePx < 1e-6);
  }
  // the depth is how far in front of the camera the feet are
  const depth = pick(items, c, screen(c, 0, 1, 0)).depth;
  assert.ok(Math.abs(depth - Math.hypot(10, 20)) < 1e-6, String(depth));
});

test('beyond the edge of the figurine itself a hit says so; on its body and on its plate it does not', () => {
  const c = camera();
  const [x, y] = screen(c, 0, 0.9, 0);
  const edge = 1.2 * pixelsPerMetre(c, 0, 0, 0);
  const wide = [token('a', 0, 0, { radius: 1.2 })];
  assert.equal(pick(wide, c, [x + edge - 2, y]).past, false);
  assert.equal(pick(wide, c, [x + edge + 2, y]).past, true, 'within the wider body');
  assert.equal(pick(wide, c, [x + edge * 1.15 + 5, y]).past, true, 'a near miss');
  const plate = { x: x + edge + 1, y: y - 10, w: 60, h: 20 };
  assert.equal(pick([token('a', 0, 0, { radius: 1.2, plate })], c, [x + edge + 5, y]).past, false, 'its name is its own');
});

test('from afar the edge that yields to a door is no thinner than a figurine is to hit; a finger covers its own slack', () => {
  const c = camera();
  const [x, y] = screen(c, 0, 0.9, 0);
  const thin = [token('a', 0, 0, { radius: 0.05 })];
  assert.ok(0.05 * pixelsPerMetre(c, 0, 0, 0) < 5, 'a few pixels wide');
  assert.deepEqual([13, 15].map((dx) => pick(thin, c, [x + dx, y]).past), [false, true], 'a mouse');
  assert.deepEqual([17, 19].map((dx) => pick(thin, c, [x + dx, y], 18).past), [false, true], 'a finger');
  const wide = [token('a', 0, 0, { radius: 1.2 })];
  const reach = 1.2 * 1.15 * pixelsPerMetre(c, 0, 0, 0);
  assert.deepEqual([-2, 2].map((d) => pick(wide, c, [x + reach + d, y], 18).past), [false, true], 'near by, all the finger takes for the body');
});

test('a pointer away from every figurine hits nothing', () => {
  const c = camera();
  const items = [token('a', 0, 0), token('b', 4, 0)];
  assert.equal(pick(items, c, screen(c, 2, 0.9, 0)), null);
  assert.equal(pick(items, c, screen(c, 0, 4, 0)), null);
  assert.equal(pick([], c, screen(c, 0, 1, 0)), null);
});

test('the body is as wide as the footprint on the screen, and never thinner than 14 px', () => {
  const c = camera();
  const [x, y] = screen(c, 0, 0.9, 0);
  const ppm = pixelsPerMetre(c, 0, 0.9, 0);

  // a wide figurine close by: 15 % more than its footprint
  const wide = [token('a', 0, 0, { radius: 1.2 })];
  const reach = 1.2 * 1.15 * pixelsPerMetre(c, 0, 0, 0);
  assert.ok(reach > 40);
  assert.equal(pick(wide, c, [x + reach - 2, y], 0)?.id, 'a');
  assert.equal(pick(wide, c, [x + reach + 3, y], 0), null);

  // a thin one: its own footprint would be a few pixels
  const thin = [token('a', 0, 0, { radius: 0.05 })];
  assert.ok(0.05 * 1.15 * ppm < 14);
  assert.equal(pick(thin, c, [x + 13, y], 0)?.id, 'a');
  assert.equal(pick(thin, c, [x + 15, y], 0), null);
});

test('slack lets a near miss count: 8 px for a mouse, 18 px for a finger', () => {
  const c = camera();
  const items = [token('a', 0, 0, { radius: 0.05 })];
  const [x, y] = screen(c, 0, 0.9, 0);
  const miss = [x + 14 + 12, y];
  assert.equal(pick(items, c, miss, 8), null);
  const hit = pick(items, c, miss, 18);
  assert.equal(hit?.id, 'a');
  assert.ok(Math.abs(hit.distancePx - 26) < 0.5, String(hit.distancePx));
});

test('of overlapping figurines the one nearest to the camera wins', () => {
  const c = camera();
  // b stands behind a on the line of sight through a's chest
  const chest = new THREE.Vector3(0, 1, 0);
  const away = chest.clone().sub(c.position).setY(0).normalize().multiplyScalar(1.5);
  const items = [token('b', away.x, away.z), token('a', 0, 0)];
  const at = screen(c, 0, 1, 0);
  assert.equal(pick(items, c, at)?.id, 'a');
  assert.equal(pick([...items].reverse(), c, at)?.id, 'a');
});

test('a figurine of the viewer counts as half a metre nearer', () => {
  const c = camera();
  const at = screen(c, 0, 1, 0);
  const behind = (metres, over) => {
    const away = new THREE.Vector3(0, 0, 0).sub(c.position).setY(0).normalize().multiplyScalar(metres);
    return token('mine', away.x, away.z, over);
  };
  // 0.3 m behind another figurine, but the viewer's own: it wins
  assert.equal(pick([token('other', 0, 0), behind(0.3, { own: true })], c, at)?.id, 'mine');
  // without the bias the nearer one wins
  assert.equal(pick([token('other', 0, 0), behind(0.3, {})], c, at)?.id, 'other');
  // a metre behind is more than the bias covers
  assert.equal(pick([token('other', 0, 0), behind(1, { own: true })], c, at)?.id, 'other');
});

test('a figurine behind the camera is ignored', () => {
  const c = camera();
  const items = [token('back', 0, 40)];
  for (const at of [[RECT.left + 800, RECT.top + 450], [RECT.left + 10, RECT.top + 10], [RECT.left + 800, RECT.top + 890]]) {
    assert.equal(pick(items, c, at, 18), null);
  }
  // and it does not shadow one in front
  const hit = pick([token('back', 0, 40, { own: true }), token('front', 0, 0)], c, screen(c, 0, 1, 0));
  assert.equal(hit?.id, 'front');
});

test('a figurine whose top is behind the camera is still picked at its feet', () => {
  const c = new THREE.PerspectiveCamera(40, RECT.width / RECT.height, 0.1, 500);
  c.position.set(0, 1, 0);
  c.lookAt(0, 0, -0.5);
  c.updateMatrixWorld();
  // the feet are below and in front, the top is level with the camera and behind its plane
  const items = [token('tall', 0, -0.3, { height: 3 })];
  assert.equal(pick(items, c, screen(c, 0, 0, -0.3))?.id, 'tall');
});

test('the plate hits too, however far the body is', () => {
  const c = camera();
  const plate = { x: 300, y: 120, w: 90, h: 30 };
  const items = [token('a', 0, 0, { plate })];
  const inside = pick(items, c, [345, 135], 0);
  assert.equal(inside?.id, 'a');
  assert.equal(inside.distancePx, 0);
  assert.equal(pick(items, c, [300, 120], 0)?.id, 'a');
  assert.equal(pick(items, c, [390, 150], 0)?.id, 'a');
  assert.equal(pick(items, c, [299, 135], 0), null);
  assert.equal(pick(items, c, [345, 151], 0), null);
});

test('a hit on a body or a plate beats a near miss of a nearer figurine', () => {
  const c = camera();
  const [x, y] = screen(c, 0, 0.9, 0);
  // `far` is hit through its plate, `near` only within the slack
  const far = token('far', 0, -6, { plate: { x: x + 20, y: y - 10, w: 40, h: 20 } });
  const near = token('near', 0, 0, { radius: 0.05 });
  const hit = pick([near, far], c, [x + 22, y], 18);
  assert.equal(hit?.id, 'far');
});

/**
 * Two thin figurines side by side, 54 px apart on the screen. Each body reaches 14 px, so a pointer between them
 * is on neither, and with a slack of 18 px it is a near miss of both.
 */
function apart(c) {
  const gap = 54 / pixelsPerMetre(c, 0, 0.9, 0);
  const [ax, ay] = screen(c, 0, 0.9, 0);
  const [bx] = screen(c, gap, 0.9, 0);
  assert.ok(Math.abs(bx - ax - 54) < 0.5, String(bx - ax));
  return { a: token('a', 0, 0, { radius: 0.05 }), b: token('b', gap, 0, { radius: 0.05 }), ax, bx, y: ay };
}

test('among near misses the smallest distance wins', () => {
  const c = camera();
  const { a, b, ax, bx, y } = apart(c);
  assert.equal(pick([a, b], c, [ax + 24, y], 18)?.id, 'a');
  assert.equal(pick([b, a], c, [ax + 24, y], 18)?.id, 'a');
  assert.equal(pick([a, b], c, [bx - 24, y], 18)?.id, 'b');
});

test('the selected figurine wins while it is at most 6 px farther from the pointer', () => {
  const c = camera();
  // two figurines side by side whose bodies overlap on the screen; `front` is nearer to the camera
  const front = token('front', 0, 0.4, { radius: 0.05 });
  const back = token('back', 0.3, 0, { radius: 0.05 });
  const [fx, fy] = screen(c, 0, 0.9, 0.4);
  const [bx] = screen(c, 0.3, 0.9, 0);
  assert.ok(bx - fx > 8 && bx - fx < 20, String(bx - fx));
  const mid = [(fx + bx) / 2, fy];
  assert.equal(pick([front, back], c, mid)?.id, 'front');
  assert.equal(pick([front, { ...back, selected: true }], c, mid)?.id, 'back');
  // right on the front one the selected one is more than 6 px farther: no tie
  assert.equal(pick([front, { ...back, selected: true }], c, [fx - 4, fy])?.id, 'front');
});

test('the selected figurine wins a tie among near misses too', () => {
  const c = camera();
  const { a, b, ax, bx, y } = apart(c);
  // 2 px nearer to a: b is 4 px farther from the pointer
  const middle = [(ax + bx) / 2 - 2, y];
  assert.equal(pick([a, b], c, middle, 18)?.id, 'a');
  assert.equal(pick([a, { ...b, selected: true }], c, middle, 18)?.id, 'b');
  // 4 px nearer to a: b is 8 px farther, which is no tie
  assert.equal(pick([a, { ...b, selected: true }], c, [(ax + bx) / 2 - 4, y], 18)?.id, 'a');
  // a selected figurine that is not under the pointer at all wins nothing
  assert.equal(pick([a, { ...b, selected: true }], c, [ax, y], 8)?.id, 'a');
  // and a near miss of the selected one does not beat a body that is hit
  assert.equal(pick([a, { ...b, selected: true }], c, [ax + 13, y], 18)?.id, 'a');
});

test('the canvas may sit anywhere on the page', () => {
  const c = camera();
  const items = [token('a', 3, -2)];
  const v = new THREE.Vector3(3, 1, -2).project(c);
  for (const rect of [{ left: 0, top: 0, width: 800, height: 450 }, { left: 320, top: 64, width: 1280, height: 720 }]) {
    const x = rect.left + (v.x * 0.5 + 0.5) * rect.width;
    const y = rect.top + (-v.y * 0.5 + 0.5) * rect.height;
    assert.equal(pickToken(items, c, rect, x, y, 8)?.id, 'a');
    assert.equal(pickToken(items, c, rect, x + rect.width / 4, y, 8), null);
  }
});

test('picking changes neither the figurines nor the camera', () => {
  const c = camera();
  const items = [token('a', 0, 0), token('b', 2, 1)];
  const before = JSON.stringify([items, c.matrixWorld.elements, c.projectionMatrix.elements]);
  pick(items, c, screen(c, 0, 1, 0));
  assert.equal(JSON.stringify([items, c.matrixWorld.elements, c.projectionMatrix.elements]), before);
});

test('the box of a figurine on the canvas holds its body where a pick finds it, and no more', () => {
  const c = camera();
  const a = token('a', 2, 1);
  const box = screenBox(a, c, RECT.width, RECT.height);
  const inBox = ([x, y]) => x - RECT.left > box.x0 && x - RECT.left < box.x1 && y - RECT.top > box.y0 && y - RECT.top < box.y1;
  for (const y of [0, 0.9, 1.75]) assert.ok(inBox(screen(c, 2, y, 1)), `at ${y} m`);
  assert.ok(!inBox(screen(c, 3, 0.9, 1)) && !inBox(screen(c, 2, 2.6, 1)));
  assert.equal(screenBox(token('b', 0, 40), c, RECT.width, RECT.height), null, 'behind the camera');
});

test('one that stands high is picked by the spot of the floor under it, when the pointer is on no body', () => {
  const c = camera();
  const spot = new THREE.Vector3(0, 0, 0);
  const flyer = token('flyer', 0, 0, { feet: new THREE.Vector3(0, 300, 0), spot });
  const at = screen(c, 0, 0, 0);
  assert.equal(pick([flyer], c, at)?.id, 'flyer', 'its body is far over the screen');
  assert.equal(pick([flyer], c, screen(c, 1.5, 0, 0)), null);
  assert.equal(pick([flyer, token('there', 0, 0)], c, screen(c, 0, 0.9, 0))?.id, 'there', 'who stands on the spot goes first');
  assert.equal(pick([flyer, token('beside', 0.55, 0)], c, at)?.id, 'flyer', 'a near miss of another does not');
  // one so near that its body, wider for the pointer than as drawn, reaches the middle of the spot
  const neighbour = token('neighbour', -0.4, 0);
  assert.equal(pick([neighbour], c, at)?.id, 'neighbour');
  assert.equal(pick([flyer, neighbour], c, at)?.id, 'flyer');
  assert.equal(pick([flyer, neighbour], c, screen(c, -0.4, 0.2, 0))?.id, 'neighbour');
  // a figure before the spot is drawn over it, though the pointer is off its middle
  assert.equal(pick([flyer, token('front', 0.2, 1.5)], c, at)?.id, 'front');
  assert.equal(pick([flyer, token('big', 1, 3, { radius: 1.5, height: 4 })], c, at)?.id, 'big');
  // its body in view is taken itself, and the floor under it stays the floor
  const low = token('low', 0, 0, { feet: new THREE.Vector3(0, 3, 0), spot });
  assert.equal(pick([low], c, at), null);
  assert.equal(pick([low], c, screen(c, 0, 3.9, 0))?.id, 'low');
  // the spot lies on the floor: from a low camera it is flat
  const flat = camera();
  flat.position.set(0, 1.5, 12);
  flat.lookAt(0, 1.5, 0);
  flat.updateMatrixWorld();
  const wide = { ...flyer, radius: 1 };
  assert.equal(pick([wide], flat, screen(flat, 0.9, 0, 0))?.id, 'flyer');
  assert.equal(pick([wide], flat, screen(flat, 0, 0.6, 0), 0), null);
  // under the floor of the storey above it is not seen
  const far = Math.hypot(10, 20);
  assert.equal(pickToken([flyer], c, RECT, ...at, 8, () => far - 3), null);
  assert.equal(pickToken([flyer], c, RECT, ...at, 8, () => far)?.id, 'flyer');
});

test('what is drawn first under the pointer is meant: a door before a figurine that shows beside it, not the figurine behind; its plate lies over all', () => {
  const c = camera();
  const [x, y] = screen(c, 0, 0.9, 0);
  const item = token('a', 0, 0, { radius: 0.5 });
  // a narrow door before one half of the figurine: the pointer is on it, the middle of the body is seen
  const depthAt = (px) => (px > x + 5 ? 15 : 40);
  const at = (dx, items = [item], depth = depthAt) => pickToken(items, c, RECT, x + dx, y, 8, depth);
  assert.deepEqual([at(8).id, at(8).past], ['a', true]);
  assert.equal(at(0).past, false, 'on the half that is seen');
  assert.equal(at(8, [item], () => 40).past, false, 'no door there');
  const plate = { x: x + 6, y: y - 5, w: 40, h: 10 };
  assert.equal(at(8, [{ ...item, plate }]).past, false);
});

test('a picture on a card is wide, not thick: a door half a metre before it covers it, its edge beside the door is picked', () => {
  const c = camera();
  const [x, y] = screen(c, 0, 0.9, 0);
  const far = Math.hypot(c.position.x, c.position.y - 0.9, c.position.z);
  const door = (metres, edge = Infinity) => (px) => (px < x + edge ? far - metres : 100);
  const at = (over, dx, depth) => pickToken([token('a', 0, 0, { radius: 0.6, ...over })], c, RECT, x + dx, y, 8, depth);
  assert.equal(at({ thick: 0 }, 0, door(0.5)), null);
  assert.equal(at({ thick: 0 }, 0, door(0.02))?.id, 'a', 'the card itself is not before the card');
  assert.equal(at({ thick: 0.3 }, 0, door(0.5)), null);
  assert.equal(at({ thick: 0.3 }, 0, door(0.25))?.id, 'a', 'a body that reaches through the surface');
  const edge = 0.4 * pixelsPerMetre(c, 0, 0.9, 0);
  assert.deepEqual([at({ thick: 0 }, edge + 3, door(0.5, edge))?.id, at({ thick: 0 }, edge - 3, door(0.5, edge))], ['a', null]);
});
