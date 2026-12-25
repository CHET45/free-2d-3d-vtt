// engine/world/simple-shading.test.mjs
// The simple light: three's chunks patched once with branches under SIMPLE_LIGHT, the define and the program key
// following the setting.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { installSimpleShading, patchChunks, setSimpleShading, simpleKey, simpleShading } from './simple-shading.ts';

const chunks = () => ({
  lights_physical_pars_fragment: THREE.ShaderChunk.lights_physical_pars_fragment,
  lights_physical_fragment: THREE.ShaderChunk.lights_physical_fragment,
  lights_fragment_begin: THREE.ShaderChunk.lights_fragment_begin,
  normal_fragment_maps: THREE.ShaderChunk.normal_fragment_maps,
});

test('the patch adds the simple branches to the chunks of this three.js and leaves the full light as it was', () => {
  const before = chunks();
  const after = patchChunks(before);
  assert.ok(after.lights_physical_pars_fragment.startsWith(before.lights_physical_pars_fragment), 'the full equations stay');
  assert.match(after.lights_physical_pars_fragment, /#ifdef SIMPLE_LIGHT[\s\S]*#define RE_Direct\s+RE_Direct_Simple[\s\S]*#endif/);
  assert.match(after.lights_physical_fragment, /#ifdef SIMPLE_LIGHT\nfloat geometryRoughness = 0\.0;\n#else\n[\s\S]*dFdx[\s\S]*#endif/);
  assert.match(after.lights_fragment_begin, /#if defined\( STANDARD \) && ! defined\( SIMPLE_LIGHT \)/);
  assert.equal(after.lights_fragment_begin.split('if ( directLight.visible ) RE_Direct(').length, 2, 'a point light out of reach costs nothing, the sun is as it was');
  assert.match(after.normal_fragment_maps, /^#ifndef SIMPLE_LIGHT\n[\s\S]*USE_BUMPMAP[\s\S]*#endif\n$/);
  // without the define each chunk is three's own text once the preprocessor's lines are gone
  const strip = (s) => s.replace(/#ifdef SIMPLE_LIGHT[\s\S]*?#else\n/g, '').replace(/#ifndef SIMPLE_LIGHT\n/g, '');
  assert.ok(strip(after.lights_physical_fragment).includes(before.lights_physical_fragment.trim().split('\n')[0]));
  assert.deepEqual(patchChunks(after), after, 'patched twice changes nothing');
});

test('a three.js whose chunks changed is refused, never patched half way', () => {
  const c = chunks();
  assert.throws(() => patchChunks({ ...c, lights_physical_fragment: c.lights_physical_fragment.replace('dFdx', 'dFdxFine') }), /changed/);
  assert.throws(() => patchChunks({ ...c, lights_fragment_begin: c.lights_fragment_begin.replace('#ifdef STANDARD', '#if 1') }), /changed/);
  assert.throws(() => patchChunks({ ...c, lights_physical_pars_fragment: c.lights_physical_pars_fragment.replace('RE_Direct_Physical', 'RE_Direct_P') }), /changed/);
  assert.throws(() => patchChunks({ ...c, normal_fragment_maps: '' }), /changed/);
});

test('the setting puts the define in the physical shader and its mark in the program key of standard materials only', () => {
  installSimpleShading();
  const full = THREE.ShaderLib.physical.fragmentShader;
  const standard = new THREE.MeshStandardMaterial();
  const basic = new THREE.MeshBasicMaterial();
  const keyOff = standard.customProgramCacheKey();
  assert.equal(simpleShading(), false);
  assert.equal(setSimpleShading(true), true);
  assert.equal(setSimpleShading(true), false, 'no change');
  assert.ok(THREE.ShaderLib.physical.fragmentShader.startsWith('#define SIMPLE_LIGHT\n'));
  assert.equal(standard.customProgramCacheKey(), `${keyOff}|simple`);
  assert.equal(simpleKey(basic), '');
  assert.equal(simpleKey(new THREE.MeshPhysicalMaterial()), '|simple');
  // a hook of its own still tells programs apart, as three's default key does
  const hooked = new THREE.MeshStandardMaterial();
  hooked.onBeforeCompile = (shader) => void (shader.fragmentShader += '\n');
  assert.notEqual(hooked.customProgramCacheKey(), standard.customProgramCacheKey());
  assert.equal(setSimpleShading(false), true);
  assert.equal(THREE.ShaderLib.physical.fragmentShader, full);
  assert.equal(standard.customProgramCacheKey(), keyOff);
  installSimpleShading();
  assert.equal(THREE.ShaderLib.physical.fragmentShader, full, 'installed once');
});
