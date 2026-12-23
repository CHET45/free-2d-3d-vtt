import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { rippleLoop, waves } from './ripple.ts';

const pool = (material: THREE.Material) => new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
const water = () => new THREE.MeshStandardMaterial({ normalMap: new THREE.Texture() });
/** What three calls on a mesh it draws. */
const draw = (m: THREE.Mesh) => (m.onBeforeRender as () => void)();

test('the normal map is read twice, and three.js of the table still has the line the waves stand in for', () => {
  const text = waves(THREE.ShaderChunk.normal_fragment_maps);
  assert.equal(text.split('texture2D( normalMap').length - 1, THREE.ShaderChunk.normal_fragment_maps.split('texture2D( normalMap').length);
  assert.throws(() => waves('void main() {}'), /three\.js/);
});

test('water in the view stirs on every step; out of it the loop asks for no frame until it is seen again', () => {
  const m = pool(water());
  const run = rippleLoop([m]);
  assert.equal(run(0.1), true);
  assert.equal(run(0.2), false, 'the frame did not draw it');
  draw(m);
  assert.equal(run(0.3), true);
  // the rest pose is taken whether it is seen or not
  assert.equal(run(0), true);
});

test('meshes of one material share its clock, and the shader gets it', () => {
  const material = water();
  const run = rippleLoop([pool(material), pool(material)]);
  const shader = { uniforms: {} as Record<string, { value: number }>, fragmentShader: '#include <normal_fragment_maps>' };
  material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
  run(1.5);
  assert.equal(shader.uniforms.rippleAt.value, 1.5);
  assert.match(shader.fragmentShader, /uniform float rippleAt/);
});

test('a surface without a normal map is refused with a word on what to use', () => {
  assert.throws(() => rippleLoop([pool(new THREE.MeshStandardMaterial())]), /m\.water/);
  assert.throws(() => rippleLoop([pool(new THREE.MeshBasicMaterial())]), /m\.water/);
});
