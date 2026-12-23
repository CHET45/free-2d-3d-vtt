// The light pool and the grade: both must leave the scene exactly as they found it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createGrade } from './grade.ts';
import { createLightPool } from './lights.ts';

test('the light pool adds every light at once, dark and visible', () => {
  const scene = new THREE.Scene();
  const pool = createLightPool(scene, 2);
  assert.equal(pool.size, 2);
  const lights = scene.children.filter((o) => o.isPointLight);
  assert.equal(lights.length, 2);
  for (const l of lights) {
    assert.equal(l.intensity, 0);
    assert.equal(l.visible, true);
    assert.equal(l.castShadow, false);
  }
});

test('acquire hands out each light once; release darkens it and gives it back', () => {
  const scene = new THREE.Scene();
  const pool = createLightPool(scene, 2);
  const a = pool.acquire();
  const b = pool.acquire();
  assert.ok(a && b && a !== b);
  assert.equal(pool.acquire(), null);
  assert.equal(pool.used, 2);
  a.intensity = 5;
  a.position.set(1, 2, 3);
  pool.release(a);
  assert.equal(a.intensity, 0);
  assert.equal(a.visible, true);
  assert.equal(pool.used, 1);
  assert.equal(pool.acquire(), a);
  pool.release(a);
  pool.release(a);
  assert.equal(pool.used, 1, 'a second release of the same light changes nothing');
});

test('a pool of size 0 adds nothing and always says null', () => {
  const scene = new THREE.Scene();
  const pool = createLightPool(scene, 0);
  assert.equal(scene.children.length, 0);
  assert.equal(pool.acquire(), null);
});

test('dispose takes the lights out of the scene', () => {
  const scene = new THREE.Scene();
  const pool = createLightPool(scene, 2);
  pool.dispose();
  assert.equal(scene.children.length, 0);
});

function gradeHost(exposure = 1.05, sky = new THREE.Color(0.4, 0.6, 0.8)) {
  const scene = new THREE.Scene();
  scene.background = sky;
  return { scene, renderer: { toneMappingExposure: exposure } };
}

test('with no slot the grade writes nothing', () => {
  const host = gradeHost();
  const grade = createGrade(host);
  host.renderer.toneMappingExposure = 2;
  grade.apply();
  assert.equal(host.renderer.toneMappingExposure, 2);
});

test('slots multiply the exposure; sky slots dim the background colour too', () => {
  const host = gradeHost(1, new THREE.Color(0.5, 0.5, 0.5));
  const grade = createGrade(host);
  const a = grade.push();
  const b = grade.push();
  a.dim = 0.5;
  b.dim = 0.5;
  grade.apply();
  assert.equal(host.renderer.toneMappingExposure, 0.25);
  assert.equal(host.scene.background.r, 0.5, 'no sky slot: the sky stays');
  b.sky = true;
  grade.apply();
  assert.equal(host.scene.background.r, 0.25);
});

test('the last release writes the captured exposure and sky back exactly, once', () => {
  const sky = new THREE.Color(0.123, 0.456, 0.789);
  const host = gradeHost(1.05, sky);
  const before = sky.clone();
  const grade = createGrade(host);
  const s = grade.push();
  s.dim = 0.7;
  s.sky = true;
  grade.apply();
  assert.notEqual(host.renderer.toneMappingExposure, 1.05);
  s.release();
  grade.apply();
  assert.equal(host.renderer.toneMappingExposure, 1.05);
  assert.ok(host.scene.background.equals(before));
  host.renderer.toneMappingExposure = 3;
  grade.apply();
  assert.equal(host.renderer.toneMappingExposure, 3, 'nothing more is written after the restore');
});

test('the time of day changes the sky under a running effect: the new colour is dimmed, and it stays when the effect ends', () => {
  const host = gradeHost(1);
  const grade = createGrade(host);
  const s = grade.push();
  s.dim = 0.5;
  s.sky = true;
  grade.apply();
  const night = new THREE.Color(0.1, 0.2, 0.4);
  host.scene.background.copy(night);
  grade.apply();
  assert.equal(host.scene.background.getHexString(), night.clone().multiplyScalar(0.5).getHexString());
  grade.apply();
  assert.equal(host.scene.background.getHexString(), night.clone().multiplyScalar(0.5).getHexString(), 'dimmed once');
  s.release();
  grade.apply();
  assert.ok(host.scene.background.equals(night));
});

test('dim is clamped to 0..1 and a released slot no longer counts', () => {
  const host = gradeHost(1);
  const grade = createGrade(host);
  const a = grade.push();
  const b = grade.push();
  a.dim = 2;
  b.dim = -1;
  grade.apply();
  assert.equal(host.renderer.toneMappingExposure, 0);
  a.release();
  a.release();
  grade.apply();
  assert.equal(host.renderer.toneMappingExposure, 1);
});

test('dispose restores what a live slot changed', () => {
  const host = gradeHost(1.2);
  const grade = createGrade(host);
  grade.push().dim = 0.5;
  grade.apply();
  grade.dispose();
  assert.equal(host.renderer.toneMappingExposure, 1.2);
});

test('a scene whose background is not a colour keeps it', () => {
  const host = gradeHost(1, null);
  const grade = createGrade(host);
  const s = grade.push();
  s.dim = 0.5;
  s.sky = true;
  grade.apply();
  assert.equal(host.scene.background, null);
  assert.equal(host.renderer.toneMappingExposure, 0.5);
});
