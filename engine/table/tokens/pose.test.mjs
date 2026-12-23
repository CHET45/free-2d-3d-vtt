// A pose lasts one frame. First the sums themselves, then what one figurine on the scene does with them.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import {
  addCarry, addMove, addTint, addTurn, copyPose, fadeBy, hideChrome, identityPose, isPosed, openPose, scaleBy, tintOf,
} from './pose.ts';
import { createTokenView } from './view.ts';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
const nearVec = (v, x, y, z, eps = 1e-9) => {
  near(v.x, x, eps);
  near(v.y, y, eps);
  near(v.z, z, eps);
};

// ── The sums ─────────────────────────────────────────────────────────────────

test('an identity pose changes nothing and belongs to no frame', () => {
  const v = identityPose();
  assert.deepEqual(v, {
    cx: 0, cy: 0, cz: 0, ox: 0, oy: 0, oz: 0, yaw: 0, pitch: 0, roll: 0, sx: 1, sy: 1, sz: 1,
    opacity: 1, tr: 0, tg: 0, tb: 0, ta: 0, chrome: true, frame: -1,
  });
  assert.equal(isPosed(v, -1), false);
  assert.equal(isPosed(v, 0), false);
});

test('a stale pose resets on open and is stamped with the new frame', () => {
  const v = identityPose();
  openPose(v, 1);
  addCarry(v, 4, 5, 6);
  addMove(v, 1, 2, 3);
  addTurn(v, 0.5, 0.25, -0.1);
  scaleBy(v, 2, 3, 4);
  fadeBy(v, 0.5);
  addTint(v, 1, 0, 0, 0.3);
  hideChrome(v);
  assert.equal(v.frame, 1);
  assert.equal(isPosed(v, 1), true);

  openPose(v, 2);
  assert.deepEqual(v, { ...identityPose(), frame: 2 });
  assert.equal(isPosed(v, 2), false);
});

test('opening the same frame again keeps what was written in it', () => {
  const v = identityPose();
  openPose(v, 7);
  addMove(v, 1, 0, 0);
  openPose(v, 7);
  addMove(v, 2, 0, 0);
  assert.equal(v.ox, 3);
});

test('offsets and angles add, sizes and opacities multiply', () => {
  const v = identityPose();
  openPose(v, 3);
  addMove(v, 1, 2, 3);
  addMove(v, 0.5, -2, 1);
  assert.deepEqual([v.ox, v.oy, v.oz], [1.5, 0, 4]);
  addTurn(v, 0.2, 0.1, 0.05);
  addTurn(v, 0.3);
  near(v.yaw, 0.5);
  near(v.pitch, 0.1);
  near(v.roll, 0.05);
  scaleBy(v, 2, 1, 0.5);
  scaleBy(v, 1.5, 3, 2);
  assert.deepEqual([v.sx, v.sy, v.sz], [3, 3, 1]);
  fadeBy(v, 0.5);
  fadeBy(v, 0.5);
  assert.equal(v.opacity, 0.25);
});

test('carry adds up on its own and leaves the body offset alone', () => {
  const v = identityPose();
  openPose(v, 1);
  addCarry(v, 3, 0, -2);
  assert.equal(isPosed(v, 1), true);
  addCarry(v, 1, 0.5, 1);
  assert.deepEqual([v.cx, v.cy, v.cz], [4, 0.5, -1]);
  assert.deepEqual([v.ox, v.oy, v.oz], [0, 0, 0]);
  addMove(v, 0, 1, 0);
  assert.deepEqual([v.cx, v.cy, v.cz], [4, 0.5, -1]);
});

test('isPosed is false for an older frame and for contributions that cancel out', () => {
  const v = identityPose();
  openPose(v, 5);
  addMove(v, 1, 0, 0);
  assert.equal(isPosed(v, 5), true);
  assert.equal(isPosed(v, 6), false);
  addMove(v, -1, 0, 0);
  assert.equal(isPosed(v, 5), false);
  hideChrome(v);
  assert.equal(isPosed(v, 5), true);
});

test('each kind of contribution alone makes a pose', () => {
  const writes = [
    (v) => addCarry(v, 0, 0, 0.1), (v) => addMove(v, 0, 0.1, 0), (v) => addTurn(v, 0.1), (v) => addTurn(v, 0, 0.1),
    (v) => addTurn(v, 0, 0, 0.1), (v) => scaleBy(v, 1, 1.1, 1), (v) => fadeBy(v, 0.9), (v) => addTint(v, 1, 1, 1, 0.1), hideChrome,
  ];
  for (const write of writes) {
    const v = identityPose();
    openPose(v, 1);
    write(v);
    assert.equal(isPosed(v, 1), true, String(write));
  }
});

test('tints mix by amount, and the amounts add up to at most 1', () => {
  const out = { r: 9, g: 9, b: 9 };
  const v = identityPose();
  openPose(v, 1);
  assert.equal(tintOf(v, out), 0);

  addTint(v, 1, 0, 0, 0.25);
  near(tintOf(v, out), 0.25);
  assert.deepEqual(out, { r: 1, g: 0, b: 0 });

  addTint(v, 0, 0, 1, 0.75);
  near(tintOf(v, out), 1);
  near(out.r, 0.25);
  near(out.g, 0);
  near(out.b, 0.75);

  // a third one cannot push the amount over 1, but it still pulls the colour its way
  addTint(v, 0, 1, 0, 1);
  near(tintOf(v, out), 1);
  near(out.r, 0.125);
  near(out.g, 0.5);
  near(out.b, 0.375);
});

test('an amount is taken within 0..1, an opacity too', () => {
  const out = { r: 0, g: 0, b: 0 };
  const v = identityPose();
  openPose(v, 1);
  addTint(v, 1, 1, 1, -3);
  assert.equal(tintOf(v, out), 0);
  addTint(v, 1, 0.5, 0, 7);
  near(tintOf(v, out), 1);
  assert.deepEqual(out, { r: 1, g: 0.5, b: 0 });
  fadeBy(v, 4);
  assert.equal(v.opacity, 1);
  fadeBy(v, -1);
  assert.equal(v.opacity, 0);
});

test('a contribution that is not a number is dropped whole', () => {
  const v = identityPose();
  openPose(v, 1);
  addCarry(v, NaN, 0, 0);
  addMove(v, 1, Infinity, 0);
  addTurn(v, NaN, 0.5, 0.5);
  scaleBy(v, 2, NaN, 2);
  fadeBy(v, NaN);
  addTint(v, 1, 0, 0, NaN);
  addTint(v, NaN, 0, 0, 0.5);
  assert.deepEqual(v, { ...identityPose(), frame: 1 });
});

test('copyPose copies every value, the frame included', () => {
  const from = identityPose();
  openPose(from, 4);
  addCarry(from, 1, 2, 3);
  addTint(from, 0.2, 0.4, 0.6, 0.5);
  hideChrome(from);
  const to = identityPose();
  assert.equal(copyPose(to, from), to);
  assert.deepEqual(to, from);
  assert.notEqual(to, from);
});

// ── One figurine on the scene ────────────────────────────────────────────────

const LOOK = { kind: 'figure', color: '#3366cc', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };

function display(over = {}) {
  return {
    id: 'tok', char: 'chr', name: 'Ведьма', monogram: 'Ведьма', subtitle: '', look: LOOK, portrait: null,
    p: [10, 2, -4], ry: 0, hidden: false, pc: true, hp: null, own: true, canMove: true, blocked: null, ...over,
  };
}

/** A stand-in for a visual: an empty group with the measures of a figurine twice as wide as tall things go. */
function fakeSlot(over = {}) {
  const skins = [];
  const slot = {
    object: new THREE.Group(),
    kind: 'figure',
    status: 'ready',
    problem: null,
    billboard: false,
    metrics: { height: 1.75, chest: 1.05, head: 1.6, hand: [-0.25, 1.25, 0.1], radius: 0.3 },
    setLook() {},
    setSkin: (skin) => skins.push({ opacity: skin.opacity, tint: skin.tint.getHex(), tintAmount: skin.tintAmount }),
    setQuality() {},
    retry() {},
    onChange: () => () => {},
    stats: () => ({ triangles: 100, drawCalls: 2, textureBytes: 0 }),
    dispose() {},
    ...over,
  };
  return { slot, skins };
}

/** A view with the frame counter its manager would keep. */
function stage(over = {}, slotOver = null) {
  const clock = { frame: 1 };
  const view = createTokenView(display(over), clock);
  const made = slotOver === false ? null : fakeSlot(slotOver ?? {});
  if (made) view.attach(made.slot);
  const draw = (azimuth = 0, tilt = 0) => view.applyPose(azimuth, tilt);
  const next = () => (clock.frame += 1);
  draw();
  return { view, clock, draw, next, skins: made?.skins ?? [], slot: made?.slot ?? null };
}

const child = (view, name) => view.root.getObjectByName(name);

test('a figurine nobody posed stands at rest: feet where the table says, facing as told', () => {
  const { view } = stage({ ry: 1.2 });
  nearVec(view.root.position, 10, 2, -4);
  nearVec(child(view, 'token-offset').position, 0, 0, 0);
  near(child(view, 'token-turn').rotation.y, 1.2);
  near(child(view, 'token-base').rotation.y, 1.2);
  nearVec(child(view, 'token-body').scale, 1, 1, 1);
  assert.equal(view.posed, false);
  assert.equal(view.handle.facing(), 1.2);
  nearVec(view.handle.feet(new THREE.Vector3()), 10, 2, -4);
});

test('carry moves the whole token for the frame: root, base and all; where it stands does not change', () => {
  const { view, draw } = stage();
  view.handle.pose().carry(3, 0.5, -1);
  draw();
  nearVec(view.root.position, 13, 2.5, -5);
  // the base is a child of the root, so it went along; the body was not offset on top of that
  assert.equal(child(view, 'token-base').parent, view.root);
  nearVec(child(view, 'token-offset').position, 0, 0, 0);
  nearVec(view.handle.feet(new THREE.Vector3()), 13, 2.5, -5);
  nearVec(view.handle.feet(new THREE.Vector3(), false), 10, 2, -4);
  nearVec(view.stand, 10, 2, -4);
  assert.equal(view.posed, true);
});

test('move shifts the body only: the base stays where the token stands', () => {
  const { view, draw } = stage();
  view.handle.pose().move(0.5, 0.2, 1);
  draw();
  nearVec(view.root.position, 10, 2, -4);
  nearVec(child(view, 'token-offset').position, 0.5, 0.2, 1);
  nearVec(view.handle.feet(new THREE.Vector3()), 10.5, 2.2, -3);
  nearVec(view.handle.feet(new THREE.Vector3(), false), 10, 2, -4);
});

test('carry and move add up, and two effects on one figurine add up', () => {
  const { view, draw } = stage();
  view.handle.pose().carry(1, 0, 0);
  view.handle.pose().move(0, 0, 2);
  view.handle.pose().carry(1, 0, 0);
  view.handle.pose().move(0, 1, 0);
  draw();
  nearVec(view.root.position, 12, 2, -4);
  nearVec(child(view, 'token-offset').position, 0, 1, 2);
  nearVec(view.handle.feet(new THREE.Vector3()), 12, 3, -2);
});

test('a pose lasts one frame: the next frame is drawn at rest unless it is written again', () => {
  const { view, draw, next } = stage();
  const pose = view.handle.pose();
  pose.carry(3, 0, 0);
  pose.turn(0.4, 0.2, 0.1);
  pose.scale(2, 2, 2);
  pose.hideChrome();
  draw();
  assert.equal(view.posed, true);

  next();
  draw();
  nearVec(view.root.position, 10, 2, -4);
  near(child(view, 'token-turn').rotation.y, 0);
  near(child(view, 'token-lean').rotation.x, 0);
  near(child(view, 'token-lean').rotation.z, 0);
  nearVec(child(view, 'token-body').scale, 1, 1, 1);
  assert.equal(child(view, 'token-base').visible, true);
  assert.equal(view.posed, false);
});

test('an accumulator kept from an older frame writes into the current one', () => {
  const { view, draw, next } = stage();
  const kept = view.handle.pose();
  kept.move(1, 0, 0);
  draw();
  next();
  kept.move(2, 0, 0);
  draw();
  nearVec(child(view, 'token-offset').position, 2, 0, 0);
});

test('a pose written before the frame opened is lost', () => {
  const { view, draw, next } = stage();
  view.handle.pose().move(5, 0, 0);
  next();
  draw();
  nearVec(child(view, 'token-offset').position, 0, 0, 0);
});

test('turn adds a yaw to the facing and leans the body; the base keeps showing the facing', () => {
  const { view, draw } = stage({ ry: 0.5 });
  view.handle.pose().turn(0.25, 0.3, -0.2);
  draw();
  near(child(view, 'token-turn').rotation.y, 0.75);
  near(child(view, 'token-lean').rotation.x, 0.3);
  near(child(view, 'token-lean').rotation.z, -0.2);
  near(child(view, 'token-base').rotation.y, 0.5);
  assert.equal(view.handle.facing(), 0.5);
});

test('a card turns to the screen, leans back with it, and a pose yaw still turns it', () => {
  const { view, draw } = stage({ ry: 2 }, { billboard: true, kind: 'standee' });
  draw(0.7, 0.4);
  near(child(view, 'token-turn').rotation.y, 0.7);
  near(child(view, 'token-lean').rotation.x, -0.4);
  // the notch on the base is the only thing that shows where a card faces
  near(child(view, 'token-base').rotation.y, 2);
  assert.equal(view.handle.kind, 'standee');

  view.handle.pose().turn(0.3, 0.1);
  draw(0.7, 0.4);
  near(child(view, 'token-turn').rotation.y, 1.0);
  near(child(view, 'token-lean').rotation.x, 0.1 - 0.4);
});

test('scale multiplies the size about the feet', () => {
  const { view, draw } = stage();
  view.handle.pose().scale(1, 0.5, 1);
  view.handle.pose().scale(2, 2, 2);
  draw();
  nearVec(child(view, 'token-body').scale, 2, 1, 2);
  nearVec(child(view, 'token-body').position, 0, 0, 0);
});

test('fade and tint reach the visual as its skin, once per change', () => {
  const { view, draw, next, skins } = stage();
  assert.deepEqual(skins, []);
  view.handle.pose().fade(0.5);
  view.handle.pose().tint('#ff0000', 0.6);
  draw();
  assert.deepEqual(skins, [{ opacity: 0.5, tint: 0xff0000, tintAmount: 0.6 }]);

  // the same pose again: nothing new for the materials
  next();
  view.handle.pose().fade(0.5);
  view.handle.pose().tint(0xff0000, 0.6);
  draw();
  assert.equal(skins.length, 1);

  next();
  draw();
  assert.equal(skins.length, 2);
  assert.equal(skins[1].opacity, 1);
  assert.equal(skins[1].tintAmount, 0);
});

test('an opacity under 0.02 hides the figure, not its base', () => {
  const { view, draw, next } = stage();
  view.handle.pose().fade(0.1);
  view.handle.pose().fade(0.1);
  draw();
  assert.equal(child(view, 'token-body').visible, false);
  assert.equal(child(view, 'token-base').visible, true);
  next();
  draw();
  assert.equal(child(view, 'token-body').visible, true);
});

test('hideChrome hides the base and reports it for the plate and the rings', () => {
  const { view, draw, next } = stage();
  assert.equal(view.chrome, true);
  view.handle.pose().hideChrome();
  draw();
  assert.equal(child(view, 'token-base').visible, false);
  assert.equal(child(view, 'token-body').visible, true);
  assert.equal(view.chrome, false);
  next();
  draw();
  assert.equal(view.chrome, true);
});

test('a hidden token is drawn as a ghost, and a fade multiplies with that', () => {
  const { view, draw, next, skins } = stage({ hidden: true });
  assert.deepEqual(skins, [{ opacity: 0.45, tint: 0xffffff, tintAmount: 0 }]);
  view.handle.pose().fade(0.5);
  draw();
  near(skins[1].opacity, 0.225);
  // shown to the players while the fade still runs: solid, times the fade
  view.setDisplay(display({ hidden: false }));
  draw();
  assert.equal(skins.at(-1).opacity, 0.5);
  next();
  draw();
  assert.equal(skins.at(-1).opacity, 1);
  assert.equal(skins.length, 4);
});

test('a hidden token gets neither outline nor shadow, whatever the quality switch says', () => {
  const told = [];
  const { view } = stage({ hidden: true }, { setQuality: (high) => told.push(high) });
  assert.deepEqual(told, [false]);
  view.setDisplay(display({ hidden: false }));
  assert.deepEqual(told, [false, true]);
  view.setQuality(false);
  view.setQuality(false);
  assert.deepEqual(told, [false, true, false]);
  view.setDisplay(display({ hidden: true }));
  view.setQuality(true);
  assert.deepEqual(told.slice(3), [false, false]);
});

test('a look, a portrait or a name that changed reaches the visual; anything else does not', () => {
  const looks = [];
  const { view } = stage({}, { setLook: (look, info) => looks.push([look?.color ?? null, info.name, info.portrait]) });
  view.setDisplay(display({ name: 'Ведьма 2', hp: { cur: 1, max: 2, temp: 0 }, hidden: true, canMove: false }));
  assert.deepEqual(looks, []);
  view.setDisplay(display({ look: { ...LOOK, color: '#ff8800' } }));
  view.setDisplay(display({ look: { ...LOOK, color: '#ff8800' }, monogram: 'Лучник' }));
  view.setDisplay(display({ look: { ...LOOK, color: '#ff8800' }, monogram: 'Лучник', portrait: '0123456789abcdef0123.png' }));
  view.setDisplay(display({ look: null, monogram: 'Лучник', portrait: '0123456789abcdef0123.png' }));
  assert.deepEqual(looks, [
    ['#ff8800', 'Ведьма', null], ['#ff8800', 'Лучник', null], ['#ff8800', 'Лучник', '0123456789abcdef0123.png'], [null, 'Лучник', '0123456789abcdef0123.png'],
  ]);
});

test('the base takes the colour and the size of the look, and turns into a ghost with a hidden token', () => {
  const { view } = stage({ look: { ...LOOK, color: '#ff8800', scale: 2 } });
  const base = child(view, 'token-base');
  assert.equal(base.material.color.getHexString(), 'ff8800');
  near(base.scale.x, 2);
  near(base.scale.z, 2);
  near(base.scale.y, 1);
  assert.equal(view.radius, 0.6);
  assert.equal(base.material.transparent, false);
  view.setDisplay(display({ look: { ...LOOK, color: '#ff8800', scale: 2 }, hidden: true }));
  assert.equal(base.material.transparent, true);
  // no look yet: the grey of a pawn, the footprint of a human
  view.setDisplay(display({ look: null }));
  assert.equal(base.material.color.getHexString(), '8a8f98');
  assert.equal(view.radius, 0.3);
  view.dispose();
});

test('a new visual replaces the old one, which is disposed; the skin is told again', () => {
  const { view, draw, slot } = stage({ hidden: true });
  let gone = 0;
  slot.dispose = () => (gone += 1);
  const second = fakeSlot();
  view.attach(second.slot);
  assert.equal(gone, 1);
  assert.equal(slot.object.parent, null);
  assert.equal(second.slot.object.parent, child(view, 'token-body'));
  draw();
  assert.deepEqual(second.skins, [{ opacity: 0.45, tint: 0xffffff, tintAmount: 0 }]);
  assert.equal(view.slot, second.slot);
});

test('a token that is not shown is not drawn, and still answers', () => {
  const { view, draw } = stage();
  assert.equal(view.handle.visible, true);
  view.setShown(false);
  assert.equal(view.root.visible, false);
  assert.equal(view.handle.visible, false);
  assert.equal(view.shown, false);
  view.handle.pose().move(1, 0, 0);
  draw();
  nearVec(view.handle.feet(new THREE.Vector3()), 11, 2, -4);
  view.setShown(true);
  assert.equal(view.root.visible, true);
});

test('anchors: heights from the visual, the hand turned by the facing', () => {
  const { view } = stage({ ry: Math.PI / 2 });
  const v = new THREE.Vector3();
  nearVec(view.handle.anchor('feet', v), 10, 2, -4);
  nearVec(view.handle.anchor('chest', v), 10, 3.05, -4);
  nearVec(view.handle.anchor('head', v), 10, 3.6, -4);
  nearVec(view.handle.anchor('top', v), 10, 3.75, -4);
  // facing +X: the right hand (-X of the figure) is at +Z of the world, a little forward is +X
  nearVec(view.handle.anchor('hand', v), 10.1, 3.25, -3.75);
  assert.equal(view.handle.height, 1.75);
  assert.equal(view.handle.radius, 0.3);
});

test('posed anchors follow carry, offset, scale and yaw; unposed ones do not; pitch and roll are ignored', () => {
  const { view } = stage();
  const v = new THREE.Vector3();
  const pose = view.handle.pose();
  pose.carry(1, 0, 0);
  pose.move(0, 1, 0);
  pose.scale(2, 2, 2);
  pose.turn(Math.PI / 2, 0.7, 0.7);
  nearVec(view.handle.anchor('head', v), 11, 2 + 1 + 3.2, -4);
  nearVec(view.handle.anchor('hand', v), 11 + 0.2, 2 + 1 + 2.5, -4 + 0.5);
  nearVec(view.handle.anchor('head', v, false), 10, 3.6, -4);
  nearVec(view.handle.anchor('hand', v, false), 9.75, 3.25, -3.9);
});

test('between frames a posed anchor answers with the pose that was drawn last', () => {
  const { view, draw, next } = stage();
  const v = new THREE.Vector3();
  view.handle.pose().move(1, 0, 0);
  draw();
  next();
  // another effect asks before this frame's pose is written
  nearVec(view.handle.feet(v), 11, 2, -4);
  view.handle.pose().move(3, 0, 0);
  nearVec(view.handle.feet(v), 13, 2, -4);
  draw();
  next();
  draw();
  next();
  nearVec(view.handle.feet(v), 10, 2, -4);
});

test('before its visual is built a token answers with the measures of its look', () => {
  const { view } = stage({ look: { ...LOOK, scale: 2 } }, false);
  const v = new THREE.Vector3();
  assert.equal(view.handle.kind, 'pawn');
  near(view.handle.height, 3.45);
  near(view.handle.radius, 0.6);
  nearVec(view.handle.anchor('top', v), 10, 5.45, -4);
  const { view: bare } = stage({ look: null }, false);
  near(bare.handle.height, 1.75);
  near(bare.handle.radius, 0.3);
});

test('a token glides to where it is told, snaps when asked, and jumps across the scene', () => {
  const { view, draw } = stage();
  view.moveTo([12, 2, -4], 1, false);
  nearVec(view.stand, 10, 2, -4);
  assert.equal(view.step(1 / 60), true);
  assert.ok(view.stand.x > 10 && view.stand.x < 12);
  assert.ok(view.handle.facing() > 0 && view.handle.facing() < 1);
  for (let i = 0; i < 240; i++) view.step(1 / 60);
  nearVec(view.stand, 12, 2, -4);
  assert.equal(view.handle.facing(), 1);
  assert.equal(view.step(1 / 60), false);
  draw();
  nearVec(view.root.position, 12, 2, -4);

  view.moveTo([13, 2, -4], -1, true);
  nearVec(view.stand, 13, 2, -4);
  assert.equal(view.handle.facing(), -1);
  assert.equal(view.step(1 / 60), false);

  view.moveTo([13, 2, 30], 0, false);
  nearVec(view.stand, 13, 2, 30);
});

test('the facing glides the short way round', () => {
  const { view } = stage({ ry: 3 });
  view.moveTo([10, 2, -4], -3, false);
  view.step(1 / 60);
  // from 3 to -3 the short way is on through π, not back through 0
  assert.ok(view.handle.facing() > 3);
  for (let i = 0; i < 240; i++) view.step(1 / 60);
  assert.equal(view.handle.facing(), -3);
});

test('a token in hand is put where the hand is, at once', () => {
  const { view } = stage();
  view.put(new THREE.Vector3(7, 2, 7), 0.5);
  nearVec(view.stand, 7, 2, 7);
  assert.equal(view.handle.facing(), 0.5);
  assert.equal(view.step(1 / 60), false);
});

test('a token that is gone keeps answering and can no longer be posed', () => {
  const { view, draw } = stage();
  const handle = view.handle;
  assert.equal(handle.alive, true);
  view.dispose();
  assert.equal(handle.alive, false);
  assert.equal(handle.visible, false);
  handle.pose().carry(5, 5, 5);
  draw();
  nearVec(handle.feet(new THREE.Vector3()), 10, 2, -4);
  assert.equal(view.root.parent, null);
});
