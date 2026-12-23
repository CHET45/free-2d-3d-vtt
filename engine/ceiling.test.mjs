// engine/ceiling.test.mjs
// A ceiling seen from below (`b.ceiling`): apart from the roof, hidden from above, from outside its level and with a
// level or downward look; under it and looking up steeper than 10° it fades in over 0.3 s to full opacity, trusses
// included. It casts no shadow, is no floor, and an idle page draws no frame for it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { setCeilingAlpha, CEILING, CEILING_LAYER, attachCeilings, ceilingAim, fadeStep, isCeiling, overFootprint, standableTop } from './ceiling.ts';
import { createLoop } from './loop.ts';
import { createBuilder } from './scene.ts';

function materials() {
  const made = {};
  return new Proxy(made, { get: (_t, k) => (made[k] ??= new THREE.MeshStandardMaterial({ name: String(k) })) });
}

const ORIGIN = [-7, 0, -5];

function builder() {
  const scene = new THREE.Scene();
  const def = {
    title: 't', origin: ORIGIN, build() {},
    levels: [{ id: 'ground', name: 'Зал', y: 0 }, { id: 'gallery', name: 'Галерея', y: 3.2 }],
    views: [{ id: 'v', label: 'v', position: [0, 5, 5], target: [0, 0, 0] }],
  };
  const { builder: b, finish } = createBuilder(def, scene, materials());
  return { b, finish, scene };
}

/** A plank ceiling at 5.9–5.98 m over a 14 × 10 m hall with two beams under it, in local coordinates. */
function plankCeiling(b, level = 'gallery') {
  const k = b.ceiling(level);
  k.span(0.01, 5.9, 0.01, 13.99, 5.98, 9.99, b.m.lightWood);
  for (const x of [4, 9]) k.span(x - 0.1, 5.68, 0.01, x + 0.1, 5.93, 9.99, b.m.beam);
  return k;
}

const meshesOf = (o) => {
  const out = [];
  o.traverse((c) => c.isMesh && out.push(c));
  return out;
};
const materialsOf = (o) => meshesOf(o).flatMap((m) => (Array.isArray(m.material) ? m.material : [m.material]));

// ── the pure rules ────────────────────────────────────────────────────────────

test('a ceiling is aimed at full opacity only while it is shown, the camera is under a same-level roof and looks up under it', () => {
  assert.equal(CEILING.OPACITY, 1);
  assert.equal(CEILING.MIN_DEG, 10);
  assert.equal(ceilingAim({ shown: true, inside: true, looksUp: true }), 1);
  assert.equal(ceilingAim({ shown: true, inside: true, looksUp: false }), 0, 'above it or looking down');
  assert.equal(ceilingAim({ shown: true, inside: false, looksUp: true }), 0, 'outside the building');
  assert.equal(ceilingAim({ shown: false, inside: true, looksUp: true }), 0, 'its level is hidden');
});

test('the fade takes 0.3 s each way, never overshoots, and reduced motion jumps', () => {
  assert.equal(CEILING.FADE_S, 0.3);
  let a = 0;
  a = fadeStep(a, 1, 0.15);
  assert.ok(Math.abs(a - 0.5) < 1e-9, 'half way after half the time');
  a = fadeStep(a, 1, 0.15);
  assert.equal(a, 1, 'there after 0.3 s');
  assert.equal(fadeStep(a, 1, 0.1), 1, 'no overshoot');
  a = fadeStep(1, 0, 0.29);
  assert.ok(a > 0 && a < 0.05, 'nearly gone after 0.29 s');
  assert.equal(fadeStep(a, 0, 0.02), 0, 'gone after 0.3 s');
  assert.equal(fadeStep(0, 1, 1 / 60, true), 1, 'reduced motion: at once');
  assert.equal(fadeStep(1, 0, 1 / 60, true), 0);
});

test('the footprint is the box seen from above', () => {
  const box = new THREE.Box3(new THREE.Vector3(-7, 5.68, -5), new THREE.Vector3(7, 5.98, 5));
  assert.equal(overFootprint(0, 0, box), true);
  assert.equal(overFootprint(6.9, -4.9, box), true);
  assert.equal(overFootprint(7.1, 0, box), false);
  assert.equal(overFootprint(0, 5.2, box), false);
  assert.equal(overFootprint(0, 0, new THREE.Box3()), false, 'an empty ceiling has no footprint');
});

// ── b.ceiling ─────────────────────────────────────────────────────────────────

test('b.ceiling builds a ceiling of its own on a level, apart from the roof, hidden at the start', () => {
  const { b, finish } = builder();
  const k = plankCeiling(b);
  assert.equal(typeof k.span, 'function', 'a kit');
  const built = finish();
  assert.equal(built.ceilings.length, 1);
  const c = built.ceilings[0];
  assert.equal(c.level, 'gallery');
  const gallery = built.levels.find((l) => l.def.id === 'gallery').group;
  assert.equal(c.group.parent, gallery, 'it hides with its level');
  assert.equal(c.group.visible, false);
  assert.equal(c.alpha, 0);
  assert.equal(meshesOf(built.roof).length, 0, 'nothing went into the roof');
  assert.ok(Math.abs(c.top - 5.98) < 1e-6, 'its top, world metres');
  assert.ok(Math.abs(c.box.min.x - (ORIGIN[0] + 0.01)) < 1e-6 && Math.abs(c.box.max.z - (ORIGIN[2] + 9.99)) < 1e-6, 'its world box');
  assert.equal(meshesOf(c.group).length, 2, 'planks and beams');
});

test('a ceiling casts no shadow, draws before other see-through things, and fades on its own copies of the materials', () => {
  const { b, finish } = builder();
  plankCeiling(b);
  // the same material on the floor of the gallery stays solid
  b.kit('gallery').span(0, 3, 0, 14, 3.2, 3.5, b.m.lightWood);
  const built = finish();
  const c = built.ceilings[0];
  for (const mesh of meshesOf(c.group)) {
    assert.equal(mesh.castShadow, false);
    assert.equal(mesh.renderOrder, -1);
    assert.equal(isCeiling(mesh), true);
  }
  for (const mat of materialsOf(c.group)) {
    assert.notEqual(mat, b.m.lightWood);
    assert.notEqual(mat, b.m.beam);
    assert.equal(mat.transparent, true);
    assert.equal(mat.depthWrite, false);
    assert.equal(mat.opacity, 0);
  }
  assert.equal(b.m.lightWood.transparent, false, 'the shared material is untouched');
  assert.equal(b.m.lightWood.opacity, 1);
  const floor = meshesOf(built.levels[1].group).filter((m) => !isCeiling(m));
  assert.ok(floor.length > 0 && floor.every((m) => m.material === b.m.lightWood && !isCeiling(m)));
});

test('every call is a ceiling of its own, with its own height and footprint, and a ready group joins as it stands', () => {
  const { b, finish, scene } = builder();
  plankCeiling(b, 'ground');
  // a scene's own group, already in the scene at the origin: a glass skylight at 8 m
  const ready = new THREE.Group();
  ready.position.set(...ORIGIN);
  const glass = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.5 });
  const pane = new THREE.Mesh(new THREE.BoxGeometry(2, 0.05, 2), glass);
  pane.position.set(20, 8, 20);
  pane.castShadow = true;
  ready.add(pane);
  scene.add(ready);
  b.ceiling('gallery', ready);
  const built = finish();
  assert.equal(built.ceilings.length, 2);
  const [low, high] = built.ceilings;
  assert.ok(Math.abs(low.top - 5.98) < 1e-6);
  assert.ok(Math.abs(high.top - 8.025) < 1e-6, 'its own top');
  assert.equal(ready.parent, high.group);
  const world = pane.getWorldPosition(new THREE.Vector3());
  assert.deepEqual(world.toArray().map((v) => +v.toFixed(6)), [13, 8, 15], 'kept where the scene put it');
  assert.equal(pane.castShadow, false);
  assert.notEqual(pane.material, glass);
  // the fade scales what the material had: a half-transparent pane reaches its original opacity
  const hook = attachCeilings([high], host({ x: 13, z: 15, y: 2, looksUp: true }));
  for (let i = 0; i < 30; i++) hook.tick(1 / 60);
  assert.ok(Math.abs(pane.material.opacity - 0.5) < 1e-9);
});

test('an unknown level throws, and a ceiling with nothing in it never shows', () => {
  const { b, finish } = builder();
  assert.throws(() => b.ceiling('attic'), /Unknown level "attic"/);
  b.ceiling('gallery');
  const built = finish();
  const hook = attachCeilings(built.ceilings, host({ x: 0, z: 0, y: 1, looksUp: true }));
  for (let i = 0; i < 30; i++) assert.equal(hook.tick(1 / 60), false);
  assert.equal(built.ceilings[0].group.visible, false);
});

// ── the frame hook ────────────────────────────────────────────────────────────

/** A camera at (x, y, z) that looks up steeper than the threshold under any ceiling higher than y, or not. */
function host(cam, { reducedMotion = false } = {}) {
  const asked = [];
  return {
    asked,
    cam,
    reducedMotion,
    camera: () => cam,
    looksUpUnder(top, minDeg) {
      asked.push([top, minDeg]);
      return cam.looksUp && cam.y < top;
    },
  };
}

function hall() {
  const { b, finish } = builder();
  plankCeiling(b);
  const built = finish();
  return { built, c: built.ceilings[0] };
}

test('under the ceiling, looking up: it fades in over 0.3 s to full opacity and stays without asking for frames', () => {
  const { c } = hall();
  const h = host({ x: 0, z: 0, y: 1.6, looksUp: true });
  const hook = attachCeilings([c], h);
  assert.equal(hook.shadows, false, 'it never casts: a fade reuses the shadow map');
  let drawn = 0;
  for (let i = 0; i < 18; i++) if (hook.tick(1 / 60)) drawn++;
  assert.equal(drawn, 18, 'each frame of the fade is drawn');
  assert.equal(c.group.visible, true);
  assert.ok(Math.abs(c.alpha - 1) < 1e-9, 'there after 18 frames (0.3 s)');
  for (const mat of materialsOf(c.group)) assert.ok(Math.abs(mat.opacity - 1) < 1e-9);
  assert.deepEqual(h.asked[0], [c.top, 10], 'the camera rule of camera-limits, at the ceiling top, 10°');
  for (let i = 0; i < 600; i++) assert.equal(hook.tick(1 / 60), false, 'idle: no frame');
});

test('above the ceiling, looking down or level, or outside it, it fades out and hides', () => {
  for (const cam of [
    { x: 0, z: 0, y: 9, looksUp: true },
    { x: 0, z: 0, y: 1.6, looksUp: false },
    { x: 20, z: 0, y: 1.6, looksUp: true },
  ]) {
    const { c } = hall();
    const h = host({ x: 0, z: 0, y: 1.6, looksUp: true });
    const hook = attachCeilings([c], h);
    for (let i = 0; i < 30; i++) hook.tick(1 / 60);
    assert.equal(c.group.visible, true);
    Object.assign(h.cam, cam);
    let drawn = 0;
    for (let i = 0; i < 60; i++) if (hook.tick(1 / 60)) drawn++;
    assert.equal(c.alpha, 0);
    assert.equal(c.group.visible, false, JSON.stringify(cam));
    assert.ok(drawn >= 18 && drawn <= 19, `the fade out is drawn, then nothing (${drawn})`);
  }
});

test('a hidden level keeps its ceiling down, and reduced motion shows it at once', () => {
  const { built, c } = hall();
  built.levels[1].group.visible = false;
  const hook = attachCeilings([c], host({ x: 0, z: 0, y: 1.6, looksUp: true }));
  for (let i = 0; i < 30; i++) assert.equal(hook.tick(1 / 60), false);
  assert.equal(c.alpha, 0);
  built.levels[1].group.visible = true;
  const quick = attachCeilings([c], host({ x: 0, z: 0, y: 1.6, looksUp: true }, { reducedMotion: true }));
  assert.equal(quick.tick(1 / 60), true);
  assert.equal(c.alpha, 1);
});

test('on the page loop: an idle camera under a shown ceiling draws nothing, a fade draws without a shadow pass', () => {
  const { c } = hall();
  const h = host({ x: 0, z: 0, y: 9, looksUp: false });
  const s = { draws: 0, shadows: 0 };
  const loop = createLoop({
    camera: () => false, actions: () => false, input: () => false, tickers: [], decor: () => false,
    prepare: () => ({ width: 800, height: 600 }),
    render: (shadows) => {
      s.draws++;
      if (shadows) s.shadows++;
    },
  });
  loop.addFrame(attachCeilings([c], h));
  const run = (n) => {
    const before = { ...s };
    for (let i = 0; i < n; i++) loop.frame(1 / 60, i * 16.7);
    return { draws: s.draws - before.draws, shadows: s.shadows - before.shadows };
  };
  run(2);
  assert.deepEqual(run(600), { draws: 0, shadows: 0 }, 'above it: idle');
  Object.assign(h.cam, { y: 1.6, looksUp: true });
  assert.deepEqual(run(60), { draws: 18, shadows: 0 }, 'the fade in: 18 frames over the cached map');
  assert.deepEqual(run(600), { draws: 0, shadows: 0 }, 'shown and idle');
});

// ── fix round 1 ───────────────────────────────────────────────────────────────

test('an alpha-tested grille under a ceiling is drawn through the fade: its alpha test scales with it and comes back at rest', () => {
  const { b, finish } = builder();
  const grille = new THREE.MeshStandardMaterial({ alphaTest: 0.5, side: THREE.DoubleSide });
  b.ceiling('gallery').span(1, 5.5, 1, 3, 5.52, 3, grille);
  const built = finish();
  const c = built.ceilings[0];
  const [mat] = materialsOf(c.group);
  assert.equal(mat.alphaTest, 0.5, 'as the scene made it while hidden');
  const h = host({ x: -5, z: -3, y: 1.6, looksUp: true });
  const hook = attachCeilings([c], h);
  for (let i = 0; i < 30; i++) {
    hook.tick(1 / 60);
    // a solid texel gives opacity × 1; it must pass the test, and the test never drops to 0 (a program switch)
    assert.ok(mat.alphaTest > 0 && mat.opacity >= mat.alphaTest, `frame ${i}: opacity ${mat.opacity}, alphaTest ${mat.alphaTest}`);
  }
  assert.ok(Math.abs(mat.alphaTest - 0.5) < 1e-9, 'original test at full opacity');
  Object.assign(h.cam, { y: 9 });
  for (let i = 0; i < 30; i++) hook.tick(1 / 60);
  assert.equal(c.group.visible, false);
  assert.equal(mat.alphaTest, 0.5, 'back at rest');
  const plain = new THREE.MeshStandardMaterial();
  const { b: b2, finish: f2 } = builder();
  b2.ceiling().span(0, 2, 0, 1, 2.1, 1, plain);
  const [p] = materialsOf(f2().ceilings[0].group);
  assert.equal(p.alphaTest, 0, 'a material without a test gets none');
});

test('a ready group the scene left hidden is shown by the ceiling, which alone decides when it is drawn', () => {
  const { b, finish } = builder();
  const ready = new THREE.Group();
  ready.visible = false;
  ready.add(new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 1), new THREE.MeshStandardMaterial()));
  ready.children[0].position.set(0, 4, 0);
  b.ceiling('ground', ready);
  const c = finish().ceilings[0];
  assert.equal(ready.visible, true);
  assert.equal(c.group.visible, false, 'hidden until looked up at');
});

test('a ceiling is on a layer of its own: floor and ground rays skip it before any triangle test, a pick may ask for it', () => {
  const { finish, scene, b } = builder();
  plankCeiling(b, 'ground');
  const built = finish();
  scene.updateMatrixWorld(true);
  for (const mesh of meshesOf(built.ceilings[0].group)) {
    assert.equal(mesh.layers.isEnabled(0), false);
    assert.equal(mesh.layers.isEnabled(CEILING_LAYER), true);
  }
  assert.notEqual(CEILING_LAYER, 0);
  assert.notEqual(CEILING_LAYER, 1, 'layer 1 holds the places hidden from players');
  // straight down from above the ceiling, then straight up from under it
  const down = new THREE.Raycaster(new THREE.Vector3(0, 9, 0), new THREE.Vector3(0, -1, 0));
  assert.equal(down.intersectObjects(built.levels.map((l) => l.group), true).length, 0, 'a floor probe never meets it');
  const up = new THREE.Raycaster(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 1, 0));
  up.layers.enable(CEILING_LAYER);
  const hits = up.intersectObjects(built.levels.map((l) => l.group), true);
  assert.ok(hits.length > 0 && hits.every((h) => isCeiling(h.object)), 'a pick that asks for ceilings finds it');
});

test('a ceiling whose level is hidden drops to nothing at once instead of fading out unseen', () => {
  const { built, c } = hall();
  const hook = attachCeilings([c], host({ x: 0, z: 0, y: 1.6, looksUp: true }));
  for (let i = 0; i < 30; i++) hook.tick(1 / 60);
  assert.equal(c.alpha, 1);
  built.levels[1].group.visible = false;
  assert.equal(hook.tick(1 / 60), true);
  assert.equal(c.alpha, 0);
  assert.equal(c.group.visible, false);
  assert.equal(hook.tick(1 / 60), false);
});

test('the top of what can be stood on leaves the ceilings out: the camera does not look for a floor up to a ceiling', () => {
  const { b, finish } = builder();
  plankCeiling(b, 'ground');
  b.kit('gallery').span(0, 3, 0, 14, 3.2, 3.5, b.m.deck);
  const built = finish();
  const groups = built.levels.map((l) => l.group);
  assert.ok(Math.abs(standableTop(groups) - 3.2) < 1e-6, 'the gallery deck, not the ceiling at 5.98');
  assert.equal(standableTop([new THREE.Group()]), -Infinity);
});


// J5b: neighbours share the under-roof look, but never reveal a lower roof from above.
test('looking up under one roof shows neighbouring roofs of the same level only while they are above the camera', () => {
  const { b, finish } = builder();
  b.ceiling('ground').span(0, 7.9, 0, 10, 8, 10, b.m.roof);
  b.ceiling('ground').span(10, 3.9, 0, 20, 4, 10, b.m.roof);
  b.ceiling('ground').span(20, 11.9, 0, 30, 12, 10, b.m.roof);
  b.ceiling('gallery').span(30, 8.9, 0, 40, 9, 10, b.m.roof);
  const { ceilings } = finish();
  const h = host({ x: -2, z: 0, y: 2, looksUp: true }, { reducedMotion: true });
  const hook = attachCeilings(ceilings, h);
  hook.tick(1 / 60);
  assert.deepEqual(ceilings.map((c) => c.group.visible), [true, true, true, false], 'same level neighbours, not an unentered level');
  h.cam.y = 5;
  hook.tick(1 / 60);
  assert.deepEqual(ceilings.map((c) => c.group.visible), [true, false, true, false], 'the low neighbour is seen from above and stays hidden');
  Object.assign(h.cam, { x: 8, y: 5 });
  hook.tick(1 / 60);
  assert.deepEqual(ceilings.map((c) => c.group.visible), [false, false, false, false], 'above the low hall is not under a roof, despite a tall neighbouring hall');
  Object.assign(h.cam, { x: -2, y: 2, looksUp: false });
  hook.tick(1 / 60);
  assert.ok(ceilings.every((c) => !c.group.visible), 'a level/downward look hides neighbours too');
  Object.assign(h.cam, { looksUp: true });
  hook.tick(1 / 60);
  ceilings[0].group.parent.visible = false;
  hook.tick(1 / 60);
  assert.ok(ceilings.every((c) => !c.group.visible), 'a hidden level cannot activate neighbouring roofs');
});

test('a fully shown solid ceiling writes opaque depth; fade and original transparent materials keep their own behaviour', () => {
  const { b, finish } = builder();
  const solid = new THREE.MeshStandardMaterial({ alphaTest: 0.5 });
  const glass = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.4, depthWrite: false });
  const noDepth = new THREE.MeshBasicMaterial({ depthWrite: false });
  const translucent = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.7, depthWrite: true });
  const k = b.ceiling('ground');
  k.span(0, 4, 0, 1, 4.1, 1, solid);
  k.span(1, 4, 0, 2, 4.1, 1, glass);
  k.span(2, 4, 0, 3, 4.1, 1, noDepth);
  k.span(3, 4, 0, 4, 4.1, 1, translucent);
  const c = finish().ceilings[0];
  const [s, g, n, t] = [solid, glass, noDepth, translucent].map((base) => c.materials.find((entry) => entry.material.type === base.type && entry.base === base.opacity && entry.test === base.alphaTest)?.material);
  setCeilingAlpha(c, 0.5);
  assert.equal(s.opacity, 0.5);
  assert.equal(s.transparent, true);
  assert.equal(s.depthWrite, false);
  assert.equal(s.alphaTest, 0.25, 'cutout survives the fade');
  setCeilingAlpha(c, 1);
  assert.equal(s.opacity, 1);
  assert.equal(s.transparent, false, 'solid roof returns to opaque render list');
  assert.equal(s.depthWrite, true, 'solid roof occludes the beams behind it');
  assert.equal(s.alphaTest, 0.5);
  assert.deepEqual([g.opacity, g.transparent, g.depthWrite], [0.4, true, false], 'glass keeps its original blending');
  assert.deepEqual([n.transparent, n.depthWrite], [false, false], 'explicit no-depth-write survives');
  assert.deepEqual([t.opacity, t.transparent, t.depthWrite], [0.7, true, true], 'transparent depth-writing material survives');
  setCeilingAlpha(c, 0.8);
  assert.equal(s.transparent, true, 'a fade out leaves the opaque render list');
  assert.equal(s.depthWrite, false);
  assert.equal(s.alphaTest, 0.4);
  assert.deepEqual([solid.transparent, solid.depthWrite, solid.alphaTest], [false, true, 0.5], 'source material is unchanged');
});
