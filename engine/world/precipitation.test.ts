import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { COVER_LAYER, createPrecipitation, cubeFor, CUBES, FLAKES } from './precipitation.ts';

/** A renderer that only writes down what it was asked to draw, and with which roofs shown. */
function stand(only = false) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x123456);
  const roof = new THREE.Group();
  const slope = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 4));
  roof.add(slope);
  roof.visible = false;
  scene.add(roof);
  const drawn: Array<{ roof: boolean; over: boolean; layers: boolean }> = [];
  const shadows = () => {};
  const renderer = {
    shadowMap: { render: shadows },
    target: null as unknown,
    getRenderTarget: () => renderer.target,
    setRenderTarget: (t: unknown) => (renderer.target = t),
    render: (s: THREE.Scene, eye: THREE.Camera) => {
      assert.notEqual(renderer.shadowMap.render, shadows, 'the heights take no shadow pass');
      drawn.push({ roof: roof.visible, over: s.overrideMaterial !== null, layers: slope.layers.test(eye.layers) });
    },
  };
  const falling = createPrecipitation(renderer as unknown as THREE.WebGLRenderer, scene, {
    bounds: new THREE.Box3(new THREE.Vector3(-10, 0, -10), new THREE.Vector3(10, 6, 10)), only, hides: () => [roof],
  });
  const camera = new THREE.PerspectiveCamera(50, 1.5, 0.1, 500);
  camera.position.set(0, 20, 20);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const frame = (dt = 0.1) => falling.frame(dt, camera, new THREE.Vector3(), 900);
  return { scene, roof, slope, drawn, renderer, shadows, falling, frame };
}

test('nothing falls and nothing is drawn until it is shown; each kind is one mesh, as many cards as its share', () => {
  const { scene, falling } = stand();
  assert.equal(falling.falling, false);
  const meshes = scene.children.filter((c) => c.name === 'rain' || c.name === 'snow') as THREE.Mesh[];
  assert.deepEqual(meshes.map((m) => m.visible), [false, false]);
  falling.show(0.75, 0);
  assert.equal(falling.falling, true);
  assert.deepEqual([falling.stats().rain, falling.stats().snow], [FLAKES * 0.75, 0]);
  falling.show(0, 0);
  assert.equal(falling.falling, false);
  // a click goes through the rain
  falling.show(1, 1);
  const ray = new THREE.Raycaster(new THREE.Vector3(3, 3, 9), new THREE.Vector3(0, 0, -1));
  assert.equal(ray.intersectObjects(meshes, true).length, 0);
});

test('a roof hidden to look inside still keeps the rain off, and stays hidden for the page', () => {
  const s = stand();
  s.falling.markCover(s.roof, true);
  s.falling.show(1, 0);
  s.frame();
  assert.deepEqual(s.drawn, [{ roof: true, over: true, layers: true }]);
  assert.equal(s.roof.visible, false);
  assert.equal(s.scene.overrideMaterial, null);
  assert.equal((s.scene.background as THREE.Color).getHex(), 0x123456);
  assert.equal(s.renderer.shadowMap.render, s.shadows);
  assert.equal(s.renderer.target, null);
});

test('the heights are drawn again only when the scene changed, and not on every frame of a scene that moves', () => {
  const s = stand();
  s.falling.markCover(s.roof, true);
  s.falling.show(1, 0);
  for (let i = 0; i < 30; i++) s.frame();
  assert.equal(s.falling.stats().covers, 1);
  for (let i = 0; i < 30; i++) {
    s.falling.stale();
    s.frame();
  }
  assert.ok(s.falling.stats().covers <= 6, String(s.falling.stats().covers));
});

test('only what casts covers, unless a root is given whole; without any cover no picture is drawn', () => {
  const s = stand();
  s.falling.markCover(s.roof);
  assert.equal(s.slope.layers.isEnabled(COVER_LAYER), false);
  s.falling.show(1, 0);
  s.frame();
  assert.equal(s.drawn.length, 0);
  s.slope.castShadow = true;
  s.falling.markCover(s.roof);
  assert.equal(s.slope.layers.isEnabled(COVER_LAYER), true);
  assert.equal(s.slope.layers.isEnabled(0), true, 'the page draws it as before');
});

test('the cube grows with the distance to what the camera looks at, in steps', () => {
  assert.equal(cubeFor(3), CUBES[0]);
  assert.equal(cubeFor(30), 56);
  assert.equal(cubeFor(900), CUBES[CUBES.length - 1]);
});
