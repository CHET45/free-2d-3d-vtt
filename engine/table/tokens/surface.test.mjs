// The chrome of a figurine on a surface, as sums: where a ring, a disc or a plate lies, and the line dropped from
// a figurine that does not stand on a floor.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { DROP_SHORTEST, dropLength, layOn, overHead } from './math.ts';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
const nearVec = (a, b, eps = 1e-9) => a.forEach((v, i) => near(v, b[i], eps));
/** Where the flat chrome's own axes go: a ring is built in the XZ plane with its normal along +Y. */
const turned = (q, v) => new THREE.Vector3(...v).applyQuaternion(new THREE.Quaternion(...q)).toArray();

test('on a floor the chrome lies as it always did: lifted straight up, not turned', () => {
  const { p, q } = layOn([1, 2, 3], undefined, 0.06);
  nearVec(p, [1, 2.06, 3]);
  assert.deepEqual(q, [0, 0, 0, 1]);
  assert.deepEqual(layOn([1, 2, 3], [0, 1, 0], 0.06).q, [0, 0, 0, 1]);
});

test('on a wall the chrome lies flat on the wall: lifted along its normal, its own +Y turned onto it', () => {
  const up = [-1, 0, 0];
  const { p, q } = layOn([5, 1.5, 2], up, 0.06);
  nearVec(p, [4.94, 1.5, 2]);
  nearVec(turned(q, [0, 1, 0]), up, 1e-12);
  // the plane of a ring (its X and Z) lies in the wall
  near(turned(q, [1, 0, 0])[0], 0, 1e-12);
  near(turned(q, [0, 0, 1])[0], 0, 1e-12);
});

test('on a ceiling the chrome hangs below it, facing down', () => {
  const { p, q } = layOn([2, 3, 2], [0, -1, 0], 0.06);
  nearVec(p, [2, 2.94, 2]);
  nearVec(turned(q, [0, 1, 0]), [0, -1, 0], 1e-12);
});

test('the plate sits over the head along the normal: above on a floor, beside on a wall, below on a ceiling', () => {
  nearVec(overHead([1, 0, 1], undefined, 2), [1, 2, 1]);
  nearVec(overHead([5, 1.5, 2], [-1, 0, 0], 2), [3, 1.5, 2]);
  nearVec(overHead([2, 3, 2], [0, -1, 0], 2), [2, 1, 2]);
});

test('a drop line only for a figurine that is not on a floor and has a surface below it', () => {
  assert.equal(dropLength([0, 2, 0], undefined, 0), null, 'on a floor, even a high one');
  assert.equal(dropLength([0, 2, 0], [0, 1, 0], 0), null);
  assert.equal(dropLength([0, 2, 0], [0.6, 0.8, 0], 0), null, 'a slope is a floor');
  near(dropLength([5, 1.5, 2], [-1, 0, 0], 0), 1.5);
  near(dropLength([2, 3, 2], [0, -1, 0], 0.25), 2.75);
  assert.equal(dropLength([2, 3, 2], [0, -1, 0], null), null, 'nothing below');
  assert.equal(dropLength([5, 0.02, 2], [-1, 0, 0], 0), null, 'the feet at the floor already');
  assert.equal(dropLength([5, 0, 2], [-1, 0, 0], 1), null, 'the surface found is not below');
  near(dropLength([5, DROP_SHORTEST + 0.01, 2], [-1, 0, 0], 0), DROP_SHORTEST + 0.01);
});

test('the display of a figurine carries up only off a floor', async () => {
  const { toDisplay } = await import('./display.ts');
  const input = (up) => ({
    token: { id: 't', char: 'c', p: [0, 0, 0], ry: 0, label: null, hidden: false, ...(up ? { up } : {}) },
    card: undefined, hp: null, mine: false, canMove: false, blocked: null,
  });
  assert.equal('up' in toDisplay(input()), false);
  assert.equal('up' in toDisplay(input([0, 1, 0])), false);
  assert.deepEqual(toDisplay(input([0, -1, 0])).up, [0, -1, 0]);
  assert.deepEqual(toDisplay(input([0, 0, Number.NaN])).up, undefined);
});

// ── One figurine on a wall, a ceiling, a floor ──────────────────────────────

const LOOK = { kind: 'figure', color: '#3366cc', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };
const METRICS = { height: 1.75, chest: 1.05, head: 1.6, hand: [-0.25, 1.25, 0.1], radius: 0.3 };

async function stand(over = {}, groundY = 0) {
  const { createTokenView } = await import('./view.ts');
  const display = {
    id: 'tok', char: 'chr', name: 'Проклятие', monogram: 'Проклятие', subtitle: '', look: LOOK, portrait: null,
    p: [5, 1.5, 2], ry: 0, hidden: false, pc: false, hp: null, own: false, canMove: true, blocked: null, ...over,
  };
  const asked = [];
  const ground = (p, reach) => {
    asked.push([p.x, p.y, p.z, reach]);
    return groundY === null ? null : new THREE.Vector3(p.x, groundY, p.z);
  };
  const clock = { frame: 1 };
  const view = createTokenView(display, clock, ground);
  view.attach({
    object: new THREE.Group(), kind: over.look?.kind === 'rig' ? 'rig' : 'figure', status: 'ready', problem: null, billboard: false, metrics: METRICS,
    setLook() {}, setSkin() {}, setQuality() {}, retry() {}, onChange: () => () => {},
    stats: () => ({ triangles: 1, drawCalls: 1, textureBytes: 0 }), dispose() {},
  });
  view.applyPose(0, 0, new THREE.Vector3(0, 0, 1));
  return { view, asked, clock };
}
const child = (view, name) => view.root.getObjectByName(name);
const yOf = (object) => new THREE.Vector3(0, 1, 0).applyQuaternion(object.getWorldQuaternion(new THREE.Quaternion())).toArray();

test('a hanging rig keeps its support point without a floating floor disc or long drop line', async () => {
  const { view } = await stand({ look: { ...LOOK, kind: 'rig', rig: 'curse' }, up: [0, -1, 0] });
  assert.equal(child(view, 'token-base').visible, false);
  assert.ok(!child(view, 'token-drop')?.visible);
  nearVec(view.stand.toArray(), [5, 1.5, 2]);
  view.moveTo([5, 0, 2], 0, true);
  view.applyPose(0, 0);
  assert.equal(child(view, 'token-base').visible, true, 'the floor disc returns when the rig stands on a floor');
  view.dispose();
});

test('a figurine on a wall: the body and the base stand along the normal, the head points off the wall', async () => {
  const { view } = await stand({ up: [-1, 0, 0] });
  view.root.updateMatrixWorld(true);
  nearVec(view.up.toArray(), [-1, 0, 0], 1e-9);
  nearVec(yOf(child(view, 'token-body')), [-1, 0, 0], 1e-9);
  nearVec(yOf(child(view, 'token-base')), [-1, 0, 0], 1e-9);
  nearVec(view.handle.anchor('top', new THREE.Vector3()).toArray(), [5 - 1.75, 1.5, 2], 1e-9);
  nearVec(view.handle.up(new THREE.Vector3()).toArray(), [-1, 0, 0], 1e-9);
});

test('a figurine on a wall drops a line to the floor below and lays a spot there; asked once, off the wall', async () => {
  const { view, asked } = await stand({ up: [-1, 0, 0] });
  const drop = child(view, 'token-drop');
  assert.equal(drop.visible, true);
  const line = drop.children.find((c) => c.isLine);
  near(line.scale.y, 1.5);
  const spot = drop.children.find((c) => c.isMesh);
  near(spot.position.y, -1.5 + 0.02);
  assert.equal(asked.length, 1);
  nearVec(asked[0], [4.95, 1.5, 2, 0], 1e-9);
});

test('a figurine on a floor, even a high one, drops no line and asks for no ground', async () => {
  const { view, asked } = await stand({ p: [5, 3, 2] });
  assert.equal(child(view, 'token-drop'), undefined);
  assert.equal(asked.length, 0);
  nearVec(view.up.toArray(), [0, 1, 0]);
});

test('a figurine on a ceiling hangs head down; with nothing below it drops no line', async () => {
  const { view } = await stand({ p: [2, 3, 2], up: [0, -1, 0] }, null);
  view.root.updateMatrixWorld(true);
  nearVec(yOf(child(view, 'token-body')), [0, -1, 0], 1e-9);
  assert.equal(child(view, 'token-drop'), undefined);
});

test('a move from the floor onto the ceiling turns the figurine over during the glide and ends laid on it', async () => {
  const { view, clock } = await stand({ p: [2, 0, 2] });
  view.moveTo([2, 3, 2], 0, false, [0, -1, 0]);
  view.step(1 / 60);
  assert.ok(view.up.y < 1 && view.up.y > -1, `half-way: ${view.up.toArray()}`);
  for (let i = 0; i < 300; i++) view.step(1 / 60);
  clock.frame += 1;
  view.applyPose(0, 0, new THREE.Vector3(0, 0, 1));
  nearVec(view.up.toArray(), [0, -1, 0], 1e-9);
  near(child(view, 'token-drop').children.find((c) => c.isLine).scale.y, 3);
  view.dispose();
  assert.equal(child(view, 'token-drop'), undefined);
});
