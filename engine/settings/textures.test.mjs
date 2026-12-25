// engine/settings/textures.test.mjs
// Texture detail by the graphics settings: anisotropy (the detail of far, slanted surfaces) per preset, and half
// resolution on «Низкое»; set once per change of the settings, never on a camera move, and given back on the way up.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { PRESETS, detailOf } from './quality.ts';
import { applyDetailTo, applyTextureDetail, watchNewTextures } from './textures.ts';

test('detailOf: the detail follows the scene resolution of the settings', () => {
  assert.deepEqual(detailOf(PRESETS.high, 16), { scale: 1, anisotropy: 8, half: false });
  assert.deepEqual(detailOf(PRESETS.medium, 16), { scale: 0.75, anisotropy: 4, half: false });
  assert.deepEqual(detailOf(PRESETS.low, 16), { scale: 0.5, anisotropy: 1, half: true });
  assert.deepEqual(detailOf(PRESETS.high, 2), { scale: 1, anisotropy: 2, half: false }, 'never past the device');
  assert.deepEqual(detailOf({ ...PRESETS.high, scale: 0.6 }, 16), { scale: 0.5, anisotropy: 1, half: true });
});

/** Fake images: anything with a size the host may draw; the host halves by making a smaller one. */
const host = {
  drawable: (img) => img !== null && typeof img === 'object' && img.fake === true,
  shrink: (img) => ({ fake: true, width: img.width / 2, height: img.height / 2, from: img }),
};

function scene() {
  const s = new THREE.Scene();
  const big = { fake: true, width: 512, height: 512 };
  const small = { fake: true, width: 128, height: 128 };
  const wall = new THREE.Texture(big);
  const decal = new THREE.Texture(small);
  const data = new THREE.DataTexture(new Uint8Array(4 * 256 * 256), 256, 256);
  const a = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: wall, roughnessMap: data }));
  const b = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: wall, alphaMap: decal }));
  s.add(a, b);
  return { s, wall, decal, data, big, small };
}

test('anisotropy goes on every texture of the scene once, and a texture is uploaded again only when it changed', () => {
  const t = scene();
  const v0 = [t.wall.version, t.decal.version, t.data.version];
  applyTextureDetail(t.s, { scale: 0.75, anisotropy: 4, half: false }, host);
  assert.deepEqual([t.wall.anisotropy, t.decal.anisotropy, t.data.anisotropy], [4, 4, 4]);
  assert.deepEqual([t.wall.version, t.decal.version, t.data.version], v0.map((v) => v + 1), 'once each, the shared one too');
  applyTextureDetail(t.s, { scale: 0.75, anisotropy: 4, half: false }, host);
  assert.deepEqual([t.wall.version, t.decal.version, t.data.version], v0.map((v) => v + 1), 'the same detail uploads nothing');
});

test('half resolution shrinks big drawable images only, and the way back gives the originals', () => {
  const t = scene();
  applyTextureDetail(t.s, { scale: 0.5, anisotropy: 1, half: true }, host);
  assert.equal(t.wall.image.width, 256);
  assert.equal(t.wall.image.from, t.big);
  assert.equal(t.decal.image, t.small, 'too small to halve');
  assert.equal(t.data.image.width, 256, 'data is not an image to draw');
  const shrunk = t.wall.image;
  applyTextureDetail(t.s, { scale: 0.5, anisotropy: 1, half: true }, host);
  assert.equal(t.wall.image, shrunk, 'halved once, not again');
  applyTextureDetail(t.s, { scale: 1, anisotropy: 8, half: false }, host);
  assert.equal(t.wall.image, t.big);
  assert.equal(t.wall.anisotropy, 8);
});

test('a picture painted again and again keeps its size: a halved copy would show what it was', () => {
  const t = scene();
  t.wall.userData.live = true;
  applyTextureDetail(t.s, { scale: 0.5, anisotropy: 1, half: true }, host);
  assert.equal(t.wall.image, t.big);
});

test('render targets and environment maps are left alone', () => {
  const s = new THREE.Scene();
  const rt = new THREE.WebGLRenderTarget(512, 512);
  const cube = new THREE.CubeTexture([]);
  const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: rt.texture, envMap: cube }));
  s.add(m);
  const v = [rt.texture.version, cube.version];
  applyTextureDetail(s, { scale: 0.5, anisotropy: 1, half: true }, host);
  assert.deepEqual([rt.texture.version, cube.version], v);
});

test('textures sharing one image are halved once, and the image comes back even when none of them is left in the scene', () => {
  const s = new THREE.Scene();
  const big = { fake: true, width: 1024, height: 1024 };
  const pattern = new THREE.Texture(big);
  const copy = pattern.clone(); // a pattern copy: the same image
  assert.equal(copy.source, pattern.source);
  const a = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: pattern }));
  const b = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: copy }));
  s.add(a, b);
  applyTextureDetail(s, { scale: 0.5, anisotropy: 1, half: true }, host);
  assert.equal(pattern.image.width, 512, 'halved once, not twice');
  assert.equal(copy.image, pattern.image);
  // the copy that recorded nothing stays; the pattern's mesh is gone
  s.remove(a, b);
  applyTextureDetail(s, { scale: 1, anisotropy: 8, half: false }, host);
  assert.equal(pattern.image, big, 'restored though no texture of it is in the scene');
});

test('once every texture of it is disposed the full-size image goes back into the shared source, so a new copy halves it once', () => {
  const h = host;
  const s = new THREE.Scene();
  const big = { fake: true, width: 1024, height: 1024 };
  const tex = new THREE.Texture(big);
  const copy = tex.clone();
  s.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: tex })));
  s.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: copy })));
  applyTextureDetail(s, { scale: 0.5, anisotropy: 1, half: true }, h);
  tex.dispose();
  assert.equal(copy.image.width, 512, 'the copy still shows the half');
  copy.dispose();
  assert.equal(tex.image, big, 'the source holds the full size again');
  // a zone made again on «Низкое»: its new copy of the pool's pattern is halved from the full size, once
  s.clear();
  const again = tex.clone();
  s.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: again })));
  applyTextureDetail(s, { scale: 0.5, anisotropy: 1, half: true }, h);
  assert.equal(again.image.width, 512);
  applyTextureDetail(s, { scale: 1, anisotropy: 8, half: false }, h);
  assert.equal(again.image, big, 'and the full size comes back on the way up');
});

test('a texture that left the scene undisposed still gets its image back, and is no longer watched after', () => {
  const h = host;
  const s = new THREE.Scene();
  const big = { fake: true, width: 1024, height: 1024 };
  const tex = new THREE.Texture(big);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: tex }));
  s.add(mesh);
  applyTextureDetail(s, { scale: 0.5, anisotropy: 1, half: true }, h);
  s.remove(mesh);
  applyTextureDetail(s, { scale: 1, anisotropy: 8, half: false }, h);
  assert.equal(tex.image, big);
  tex.dispose();
  assert.equal(tex.image, big, 'a later dispose changes nothing');
});

test('the textures a renderer meets for the first time are handed out once each; a restored context starts over', () => {
  const make = (records = new WeakMap()) => ({
    has: (o) => records.has(o),
    get: (o) => {
      if (!records.has(o)) records.set(o, {});
      return records.get(o);
    },
  });
  const renderer = { properties: make() };
  const take = watchNewTextures(renderer);
  const a = new THREE.Texture({ fake: true, width: 512, height: 512 });
  const b = new THREE.Texture({ fake: true, width: 64, height: 64 });
  const material = new THREE.MeshBasicMaterial();
  renderer.properties.get(a);
  renderer.properties.get(a);
  renderer.properties.get(material);
  assert.deepEqual(take(), [a], 'met once, a material is no texture');
  renderer.properties.get(a);
  assert.deepEqual(take(), [], 'a texture met before is not new');
  renderer.properties.get(b);
  applyDetailTo(take(), { scale: 0.5, anisotropy: 1, half: true }, host);
  assert.equal(b.anisotropy, 1);
  renderer.properties = make();
  assert.equal(take(), null, 'new records: every texture is new');
  renderer.properties.get(b);
  assert.deepEqual(take(), [b]);
});

test('a texture met before its picture came is handed out once it has it, and not marked for an upload before', () => {
  const records = new WeakMap();
  const renderer = { properties: { has: (o) => records.has(o), get: (o) => (records.has(o) || records.set(o, {}), records.get(o)) } };
  const take = watchNewTextures(renderer);
  const low = { scale: 0.5, anisotropy: 4, half: true };
  const t = new THREE.Texture();
  renderer.properties.get(t);
  for (let frame = 0; frame < 3; frame++) applyDetailTo(take(), low, host);
  assert.equal(t.version, 0, 'the renderer would say at every frame that there is no image');
  t.image = { fake: true, complete: false, width: 0, height: 0 };
  assert.deepEqual(take(), [], 'an image element still loading');
  t.image = { fake: true, complete: true, width: 1024, height: 1024 };
  applyDetailTo(take(), low, host);
  assert.deepEqual([t.image.width, t.anisotropy], [512, 4]);
  assert.deepEqual(take(), []);
});

test('a new texture takes the detail alone: halved, and given back with the rest on the way up', () => {
  const t = scene();
  applyTextureDetail(t.s, { scale: 0.5, anisotropy: 1, half: true }, host);
  const big = { fake: true, width: 512, height: 512 };
  const live = new THREE.Texture({ fake: true, width: 512, height: 512 });
  live.userData.live = true;
  const figure = new THREE.Texture(big);
  t.s.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: figure })));
  applyDetailTo([figure, live], { scale: 0.5, anisotropy: 1, half: true }, host);
  assert.equal(figure.image.width, 256);
  assert.equal(live.image.width, 512, 'a live picture keeps its size');
  const bones = new THREE.DataTexture(new Uint8Array(4 * 64 * 64), 64, 64);
  const v = bones.version;
  applyDetailTo([bones], { scale: 0.5, anisotropy: 4, half: true }, host);
  assert.equal(bones.version, v, 'numbers, not a picture: not uploaded again');
  applyTextureDetail(t.s, { scale: 1, anisotropy: 8, half: false }, host);
  assert.equal(figure.image, big);
});
