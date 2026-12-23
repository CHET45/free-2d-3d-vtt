// The five pooled primitives: caps, a clean reset on release, painting by style, and a prewarm that leaves nothing in use.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { AREA_KIND, createPrims, DISC_SHAPE, setAreaUniform, STYLE_INDEX } from './index.ts';

const KINDS = ['sprite', 'particles', 'ribbon', 'disc', 'mesh'];
const acquire = (prims, kind) => (kind === 'particles' ? prims.particles(10) : kind === 'mesh' ? prims.mesh('sphere') : prims[kind]());

test('every kind hands out a visible mesh under the fx root that ignores fog, tone mapping and depth writes', () => {
  const root = new THREE.Group();
  const prims = createPrims(root);
  for (const kind of KINDS) {
    const p = acquire(prims, kind);
    assert.ok(p, kind);
    assert.equal(p.object.parent, root);
    assert.equal(p.object.visible, true);
    assert.equal(p.object.frustumCulled, false);
    const m = p.object.material;
    assert.equal(m.transparent, true);
    assert.equal(m.depthWrite, false);
    assert.equal(m.depthTest, true);
    assert.equal(m.fog, false);
    assert.equal(m.toneMapped, false);
    assert.equal(m.uniforms, p.uniforms);
    for (const u of ['uColor', 'uColor2', 'uAlpha', 'uStyle', 'uTime']) assert.ok(u in p.uniforms, `${kind} ${u}`);
  }
});

test('render order: discs, then meshes, then the rest', () => {
  const prims = createPrims(new THREE.Group());
  assert.equal(prims.disc().object.renderOrder, 6);
  assert.equal(prims.mesh('box').object.renderOrder, 7);
  assert.equal(prims.sprite().object.renderOrder, 8);
  assert.equal(prims.ribbon().object.renderOrder, 8);
  assert.equal(prims.particles(1).object.renderOrder, 8);
});

test('caps are 48 / 32 on high quality and halved on low; objects in use stay', () => {
  const prims = createPrims(new THREE.Group());
  const sprites = [];
  for (let i = 0; i < 48; i++) sprites.push(prims.sprite());
  assert.ok(sprites.every(Boolean));
  assert.equal(prims.sprite(), null);
  for (let i = 0; i < 32; i++) assert.ok(prims.disc());
  assert.equal(prims.disc(), null);
  assert.deepEqual(prims.used().sprite, [48, 48]);
  prims.setQuality('low');
  assert.deepEqual(prims.used().sprite, [48, 24]);
  for (const s of sprites.slice(0, 30)) prims.release(s);
  assert.ok(prims.sprite());
  for (let i = 0; i < 5; i++) prims.sprite();
  assert.deepEqual(prims.used().sprite, [24, 24]);
  prims.setQuality('high');
  assert.deepEqual(prims.used().mesh, [0, 32]);
});

test('release hides the object and puts uniforms, blending and transform back', () => {
  const prims = createPrims(new THREE.Group());
  const p = prims.ribbon();
  p.uniforms.uAlpha.value = 0.2;
  p.uniforms.uColor.value.set('#ff0000');
  p.uniforms.uWin.value.set(0.3, 0.6);
  p.uniforms.uJit.value[3] = 0.9;
  p.object.position.set(1, 2, 3);
  p.object.scale.set(2, 2, 2);
  p.object.rotation.y = 1;
  prims.paint(p, 'fire', '#ff8800', null);
  prims.release(p);
  assert.equal(p.object.visible, false);
  assert.equal(prims.used().ribbon[0], 0);
  const q = prims.ribbon();
  assert.equal(q, p, 'the pool gives the same object back');
  assert.equal(q.uniforms.uAlpha.value, 1);
  assert.deepEqual(q.uniforms.uColor.value.toArray(), [1, 1, 1]);
  assert.deepEqual(q.uniforms.uWin.value.toArray(), [0, 1]);
  assert.equal(q.uniforms.uJit.value[3], 0);
  assert.equal(q.object.material.blending, THREE.NormalBlending);
  assert.deepEqual(q.object.position.toArray(), [0, 0, 0]);
  assert.deepEqual(q.object.scale.toArray(), [1, 1, 1]);
  assert.equal(q.object.rotation.y, 0);
  prims.release(q);
  prims.release(q);
  assert.equal(prims.used().ribbon[0], 0, 'a second release changes nothing');
});

test('particles set their own instance count, clamped to 1..300', () => {
  const prims = createPrims(new THREE.Group());
  const a = prims.particles(40);
  const b = prims.particles(500);
  const c = prims.particles(0);
  assert.equal(a.object.geometry.instanceCount, 40);
  assert.equal(b.object.geometry.instanceCount, 300);
  assert.equal(c.object.geometry.instanceCount, 1);
  assert.notEqual(a.object.geometry, b.object.geometry, 'each system has its own geometry');
  assert.equal(a.object.geometry.getAttribute('aSeed'), b.object.geometry.getAttribute('aSeed'), 'over shared seeds');
});

test('meshes come by geometry and side; back faces draw the inside', () => {
  const prims = createPrims(new THREE.Group());
  for (const geo of ['sphere', 'hemisphere', 'cylinder', 'box', 'cone', 'torus', 'capsule']) {
    const front = prims.mesh(geo);
    const back = prims.mesh(geo, 'back');
    assert.equal(front.object.material.side, THREE.FrontSide);
    assert.equal(back.object.material.side, THREE.BackSide);
    assert.equal(front.object.geometry, back.object.geometry);
  }
  assert.equal(prims.used().mesh[0], 14);
});

test('paint sets the style, both colours and the blending; null color2 lets the style choose', () => {
  const prims = createPrims(new THREE.Group());
  const p = prims.sprite();
  prims.paint(p, 'cursed', '#7a5cff', null);
  assert.equal(p.uniforms.uStyle.value, STYLE_INDEX.cursed);
  assert.ok(p.uniforms.uColor.value.equals(new THREE.Color('#7a5cff')));
  assert.ok(p.uniforms.uColor2.value.equals(new THREE.Color('#0b0710')));
  assert.equal(p.object.material.blending, THREE.NormalBlending);
  prims.paint(p, 'energy', '#ff0000', null);
  assert.equal(p.object.material.blending, THREE.AdditiveBlending);
  assert.ok(p.uniforms.uColor2.value.equals(new THREE.Color('#ff0000').lerp(new THREE.Color(1, 1, 1), 0.8)));
  prims.paint(p, 'solid', '#ff0000', '#00ff00');
  assert.ok(p.uniforms.uColor2.value.equals(new THREE.Color('#00ff00')));
  assert.equal(p.object.material.blending, THREE.NormalBlending);
});

test('patterns are painted once, white with the pattern in alpha; plain is opaque white', () => {
  const prims = createPrims(new THREE.Group());
  const plain = prims.pattern('plain');
  assert.deepEqual([...plain.image.data], [255, 255, 255, 255]);
  const sigil = prims.pattern('sigil');
  assert.equal(sigil.image.width, 256);
  assert.equal(prims.pattern('sigil'), sigil);
  for (const name of ['cracks', 'ripples', 'grid', 'runes', 'flames', 'pool', 'hex', 'veil']) {
    const d = prims.pattern(name).image.data;
    let lit = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 128) lit++;
    assert.ok(lit > 0 && lit < d.length / 4, `${name} has both pattern and gaps`);
  }
  assert.equal(prims.pattern('nonsense'), plain);
});

test('the aimed shape travels in uArea', () => {
  const prims = createPrims(new THREE.Group());
  const p = prims.particles(5);
  setAreaUniform(p, { shape: 'cone', apex: [1, 0, 2], dir: [0, 1], len: 6, half: 0.5 });
  assert.deepEqual(p.uniforms.uArea.value[0].toArray(), [AREA_KIND.cone, 1, 0, 2]);
  assert.deepEqual(p.uniforms.uArea.value[1].toArray(), [0, 1, 6, 0.5]);
  setAreaUniform(p, { shape: 'circle', c: [0, 1, 0], r: 3 });
  assert.deepEqual(p.uniforms.uArea.value[1].toArray(), [1, 0, 3, 0]);
  setAreaUniform(p, null);
  assert.equal(p.uniforms.uArea.value[0].x, AREA_KIND.none);
  assert.equal(DISC_SHAPE.box, 3);
});

test('prewarm builds one of everything, compiles under the fx root and leaves nothing in use', async () => {
  const root = new THREE.Group();
  const prims = createPrims(root);
  const calls = [];
  const renderer = { compileAsync: async (...a) => calls.push(a) };
  const camera = new THREE.PerspectiveCamera();
  const scene = new THREE.Scene();
  await prims.prewarm(renderer, camera, scene);
  assert.deepEqual(calls, [[root, camera, scene]]);
  for (const kind of KINDS) assert.equal(prims.used()[kind][0], 0, kind);
  assert.equal(root.children.filter((o) => o.name.startsWith('fx-mesh')).length, 14);
  assert.ok(root.children.every((o) => o.visible === false));
});

test('dispose empties the fx root', () => {
  const root = new THREE.Group();
  const prims = createPrims(root);
  for (const kind of KINDS) acquire(prims, kind);
  prims.dispose();
  assert.equal(root.children.length, 0);
});

test('particle density scales the systems acquired after it, keeping at least four of a system', () => {
  const prims = createPrims(new THREE.Group());
  prims.setDensity(0.5);
  assert.equal(prims.particles(40).object.geometry.instanceCount, 20);
  assert.equal(prims.particles(6).object.geometry.instanceCount, 4);
  assert.equal(prims.particles(500).object.geometry.instanceCount, 250, 'the density first, then the cap of 300');
  prims.setDensity(NaN);
  assert.equal(prims.particles(40).object.geometry.instanceCount, 40);
});
