// The fog of war in the materials: every kind of material three.js has here takes the lines, over the hook it had.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createField } from './field.ts';
import { createSceneShade, patchText } from './shade.ts';

const compile = (m, id) => {
  const { vertexShader, fragmentShader } = THREE.ShaderLib[id];
  const shader = { vertexShader, fragmentShader, uniforms: {} };
  m.onBeforeCompile(shader, null);
  return shader;
};

test('every material of the scene takes the fog once, and its own hook goes on', () => {
  const group = new THREE.Group();
  const hooked = new THREE.MeshStandardMaterial();
  hooked.onBeforeCompile = (s) => void (s.fragmentShader += '\n// own');
  const kinds = [
    ['physical', hooked], ['physical', new THREE.MeshPhysicalMaterial()], ['lambert', new THREE.MeshLambertMaterial()], ['basic', new THREE.MeshBasicMaterial()],
  ];
  for (const [, m] of kinds) group.add(new THREE.Mesh(new THREE.BoxGeometry(), m));
  const dust = new THREE.PointsMaterial(), glow = new THREE.SpriteMaterial();
  group.add(new THREE.Points(new THREE.BufferGeometry(), dust), new THREE.Sprite(glow));
  const water = new THREE.ShaderMaterial();
  group.add(new THREE.Mesh(new THREE.BoxGeometry(), water));
  const keys = kinds.map(([, m]) => m.customProgramCacheKey());
  const waterKey = water.customProgramCacheKey();

  const shade = createSceneShade();
  shade.take([group]);
  shade.take([group]);
  kinds.forEach(([id, m], i) => {
    assert.equal(m.customProgramCacheKey(), `${keys[i]}|fog`);
    const s = compile(m, id);
    assert.equal(s.fragmentShader.split('int sightIs').length, 2, 'once');
    assert.ok(s.fragmentShader.indexOf('int sightIs') < s.fragmentShader.indexOf('#include <opaque_fragment>'));
    assert.match(s.vertexShader, /#include <project_vertex>\nvSightView = mvPosition\.xyz;/);
    assert.ok(s.uniforms.sightFog && s.uniforms.sightGrid);
  });
  assert.match(compile(hooked, 'physical').fragmentShader, /\/\/ own$/);
  assert.match(compile(dust, 'points').fragmentShader, /sightState\( sightP, -1 \)/);
  assert.match(compile(glow, 'sprite').vertexShader, /gl_Position = projectionMatrix \* mvPosition;\nvSightView/);
  assert.equal(water.customProgramCacheKey(), waterKey, 'a program of the scene\'s own is left alone');
});

test('the materials share one texture; without a field it is one empty texel', () => {
  const m = new THREE.MeshBasicMaterial();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), m);
  const shade = createSceneShade();
  shade.take([mesh]);
  const u = compile(m, 'basic').uniforms;
  assert.deepEqual([...u.sightFog.value.image.data], [0, 0]);
  const field = createField({ size: 0.5, shift: 0.25, min: [-3, 0, 4], dims: [4, 5, 6] }, Uint32Array.from([0]), { texels: 1e6, side: 256 });
  shade.show(field);
  const texture = u.sightFog.value;
  assert.equal(texture.image.data, field.data);
  assert.deepEqual([texture.image.width, texture.image.height, texture.image.depth], [6, 18, 8]);
  assert.deepEqual(u.sightGrid.value.toArray(), [-4, -1, 3, 0.25]);
  const sent = [];
  const renderer = { copyTextureToTexture: (from, to, box, at) => sent.push({ from, to, box: [...box.min.toArray(), ...box.max.toArray()], at: at.toArray() }) };
  const v = texture.version;
  shade.changed([2, 5], renderer);
  assert.equal(texture.version, v, 'the whole of it stays on the card');
  assert.deepEqual([sent[0].box, sent[0].at], [[0, 0, 2, 6, 18, 5], [0, 0, 2]], 'only the layers that changed go there');
  assert.ok(sent[0].to === texture && sent[0].from !== texture && sent[0].from.image.data === field.data);
  assert.equal(sent[0].from.version, 0, 'the copy it is taken from is never sent itself');
  shade.show(null);
  shade.changed([0, 1], renderer);
  assert.equal(sent.length, 1, 'no field, nothing to send');
  assert.deepEqual([...u.sightFog.value.image.data], [0, 0]);
});

test('the unexplored has no haze of the distance on it', () => {
  for (const id of ['basic', 'lambert', 'physical', 'points', 'sprite']) {
    const { vertexShader, fragmentShader } = THREE.ShaderLib[id];
    const s = { vertexShader, fragmentShader };
    patchText(s, false);
    assert.match(s.fragmentShader, /if \( sightIs != 1 \) \{\s*#include <fog_fragment>\s*\}/, id);
    assert.ok(s.fragmentShader.indexOf('int sightIs;') < s.fragmentShader.indexOf('sightIs != 1'));
  }
});

test('a wall seen from within is known by its outer side', () => {
  const { vertexShader, fragmentShader } = THREE.ShaderLib.physical;
  const lines = (loose) => {
    const s = { vertexShader, fragmentShader };
    patchText(s, loose);
    return s.fragmentShader;
  };
  assert.match(lines(false), /if \( sightIs == 0 && ! gl_FrontFacing \) sightIs = sightState\( .+, sightFace \^ 1 \);\n\tif \( sightIs == 1 \)/);
  assert.ok(!lines(true).includes('gl_FrontFacing'), 'a point has no sides');
});

test('a shader without a place for the lines is refused', () => {
  const { vertexShader, fragmentShader } = THREE.ShaderLib.basic;
  assert.throws(() => patchText({ vertexShader, fragmentShader: fragmentShader.replace('#include <opaque_fragment>', '') }, false), /no place/);
  assert.throws(() => patchText({ vertexShader: 'void main() {}', fragmentShader }, false), /no place/);
});
