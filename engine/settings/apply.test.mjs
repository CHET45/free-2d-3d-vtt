// engine/settings/apply.test.mjs
// What the graphics settings do to the three.js scene: which meshes cast a shadow, which extra lights shine.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { applyCasters, createQualityApplier, setExtraLights } from './apply.ts';
import { PRESETS } from './quality.ts';

function scene() {
  const s = new THREE.Scene();
  const mesh = (name, size, cast = true) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshStandardMaterial());
    m.name = name;
    m.castShadow = cast;
    s.add(m);
    return m;
  };
  const wall = mesh('wall', 4);
  const cup = mesh('cup', 0.2);
  const decal = mesh('decal', 0.2, false);
  // a small box scaled up in the world is big
  const scaled = mesh('scaled', 0.2);
  scaled.scale.setScalar(10);
  const group = new THREE.Group();
  group.scale.setScalar(10);
  s.add(group);
  const nested = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshStandardMaterial());
  nested.castShadow = true;
  group.add(nested);
  s.updateMatrixWorld(true);
  return { s, wall, cup, decal, scaled, nested };
}

test('«only large» stops small casters, keeps big ones and leaves non-casters alone', () => {
  const t = scene();
  applyCasters(t.s, 'large');
  assert.equal(t.wall.castShadow, true);
  assert.equal(t.cup.castShadow, false);
  assert.equal(t.decal.castShadow, false);
  assert.equal(t.scaled.castShadow, true, 'world size counts');
  assert.equal(t.nested.castShadow, true, 'a parent\'s scale counts');
});

test('«all» gives back exactly the shadows «only large» took, nothing more', () => {
  const t = scene();
  applyCasters(t.s, 'large');
  applyCasters(t.s, 'all');
  assert.equal(t.cup.castShadow, true);
  assert.equal(t.decal.castShadow, false, 'never a caster');
  // twice in a row changes nothing
  applyCasters(t.s, 'large');
  applyCasters(t.s, 'large');
  applyCasters(t.s, 'all');
  assert.equal(t.cup.castShadow, true);
});

test('«off» leaves the casters as built: the shadow map itself is off', () => {
  const t = scene();
  applyCasters(t.s, 'large');
  applyCasters(t.s, 'off');
  assert.equal(t.cup.castShadow, true);
});

test('a caster another layer turned off after us is not turned back on by us', () => {
  const t = scene();
  applyCasters(t.s, 'large');
  applyCasters(t.s, 'all');
  t.cup.castShadow = false;
  applyCasters(t.s, 'all');
  assert.equal(t.cup.castShadow, false);
});

test('extra lights are hidden and shown', () => {
  const a = new THREE.PointLight();
  const b = new THREE.SpotLight();
  setExtraLights([a, b], false);
  assert.deepEqual([a.visible, b.visible], [false, false]);
  setExtraLights([a, b], true);
  assert.deepEqual([a.visible, b.visible], [true, true]);
});

test('a small caster another layer turns back on under «only large» is turned off again on the next apply', () => {
  const t = scene();
  applyCasters(t.s, 'large');
  t.cup.castShadow = true;
  applyCasters(t.s, 'large');
  assert.equal(t.cup.castShadow, false);
  applyCasters(t.s, 'all');
  assert.equal(t.cup.castShadow, true, 'and «all» still gives it back');
});

test('the applier sets the shadow quality of the sun only when the shadow level changes', () => {
  const t = scene();
  const calls = { ratio: [], sun: [] };
  const lamp = new THREE.PointLight();
  const apply = createQualityApplier({
    renderer: { setPixelRatio: (r) => calls.ratio.push(r) },
    lights: { setShadowQuality: (l) => calls.sun.push(l) },
    scene: t.s,
    extraLights: [lamp],
    dpr: () => 2,
  });
  apply(PRESETS.high);
  apply({ ...PRESETS.high, particles: 0.25 });
  apply({ ...PRESETS.high, decor: false, lights: false });
  assert.deepEqual(calls.sun, ['high'], 'a particle or decor change leaves the materials alone');
  assert.equal(lamp.visible, false);
  apply({ ...PRESETS.high, shadows: 'large', scale: 0.5 });
  assert.deepEqual(calls.sun, ['high', 'low']);
  assert.equal(t.cup.castShadow, false);
  assert.deepEqual(calls.ratio, [1.75, 1.75, 1.75, 0.88]);
});

test('the applier sets the textures\' detail only when it changes', () => {
  const s = new THREE.Scene();
  const tex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  s.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: tex })));
  const apply = createQualityApplier({
    renderer: { setPixelRatio: () => {} },
    lights: { setShadowQuality: () => {} },
    scene: s,
    extraLights: [],
    dpr: () => 1,
    maxAnisotropy: 16,
  });
  apply(PRESETS.high);
  assert.equal(tex.anisotropy, 8);
  const v = tex.version;
  apply({ ...PRESETS.high, particles: 0.25, decor: false });
  assert.equal(tex.version, v, 'a change that keeps the detail uploads nothing');
  apply(PRESETS.medium);
  assert.equal(tex.anisotropy, 4);
  apply(PRESETS.low);
  assert.equal(tex.anisotropy, 1);
});

test('the governor\'s lower resolution changes the canvas only: the textures keep the detail of the choice, nothing is uploaded again', () => {
  const s = new THREE.Scene();
  const tex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  s.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: tex })));
  const ratios = [];
  const apply = createQualityApplier({
    renderer: { setPixelRatio: (r) => ratios.push(r) },
    lights: { setShadowQuality: () => {} },
    scene: s,
    extraLights: [],
    dpr: () => 1,
    maxAnisotropy: 16,
  });
  apply(PRESETS.high, PRESETS.high);
  const v = tex.version;
  // lowered twice and given back twice, under the same choice
  for (const scale of [0.85, 0.7, 0.85, 1]) apply({ ...PRESETS.high, scale }, PRESETS.high);
  assert.deepEqual(ratios, [1, 0.85, 0.7, 0.85, 1]);
  assert.equal(tex.anisotropy, 8);
  assert.equal(tex.version, v, 'no texture upload while the governor steps');
  // a new choice still sets the detail
  apply(PRESETS.medium, PRESETS.medium);
  assert.equal(tex.anisotropy, 4);
});
