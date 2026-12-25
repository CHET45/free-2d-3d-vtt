// engine/world/sun-shadows.test.mjs
// The sun's pair of maps in the shaders: the lights chunk of the three.js in use takes the patch once, and the first
// two directional shadows shade with the darker of the two.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createSunShadows, patchShadowPair } from './sun-shadows.ts';

test('the lights chunk takes the pair once: both maps sampled before the loop, the first two lights use the darker', () => {
  patchShadowPair();
  const once = THREE.ShaderChunk.lights_fragment_begin;
  patchShadowPair();
  assert.equal(THREE.ShaderChunk.lights_fragment_begin, once, 'a second call changes nothing');
  const pair = once.indexOf('float sunPairShadow');
  const loop = once.indexOf('for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ )');
  assert.ok(pair > 0 && pair < loop, 'computed once, before the directional loop');
  assert.match(once, /min\( getShadow\( directionalShadowMap\[ 0 \].*getShadow\( directionalShadowMap\[ 1 \]/);
  assert.match(once, /NUM_DIR_LIGHT_SHADOWS >= 2 && \( UNROLLED_LOOP_INDEX < 2 \)\s*\n\s*directLight\.color \*= directLight\.visible \? sunPairShadow : 1\.0;\s*\n\s*#elif defined\( USE_SHADOWMAP \) && \( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS \)/);
});

test('a sun shadow of no strength samples neither map, and its passes wait until it is back', () => {
  patchShadowPair();
  assert.match(THREE.ShaderChunk.lights_fragment_begin, /float sunPairShadow = receiveShadow && directionalLightShadows\[ 0 \]\.shadowIntensity > 0\.0 \? min\(/);
  const rendered = [];
  const renderer = { shadowMap: { needsUpdate: false, render: (lights) => rendered.push(lights[0].name || 'sun') } };
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  sun.position.set(10, 20, 10);
  scene.add(sun, sun.target);
  const shadows = createSunShadows(renderer, scene, sun, new THREE.Box3(new THREE.Vector3(-5, 0, -5), new THREE.Vector3(5, 2, 5)));
  const frame = () => renderer.shadowMap.render([sun, shadows.moving], scene, new THREE.Camera());
  sun.shadow.intensity = 0;
  shadows.due(true, true);
  assert.equal(shadows.moving.shadow.intensity, 0, 'the moving map follows the sun');
  frame();
  assert.deepEqual(rendered, []);
  sun.shadow.intensity = 1;
  shadows.due(false, false);
  frame();
  assert.deepEqual(rendered, ['sun', 'sun-moving-shadows'], 'what came due while off is rendered once they are on');
  frame();
  assert.equal(rendered.length, 2);
});
