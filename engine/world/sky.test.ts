import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createSky, skyColor } from './sky.ts';
import { createTimeOfDay, type LightPreset } from './time.ts';

const at = (time: LightPreset, sky: number | undefined, open = true): string => {
  const day = createTimeOfDay('day');
  day.set(time, 0);
  return skyColor(new THREE.Color(), day.mix, 'day', sky, open).getHexString();
};

test('the sky of the presets; a colour of the scene is itself at its own time, and darkens as they do', () => {
  assert.deepEqual([at('day', undefined), at('dusk', undefined), at('night', undefined)], ['d2dbdb', 'c9a48c', '10151d']);
  assert.equal(at('day', 0xb4cde0), 'b4cde0');
  assert.equal(at('night', 0xd2dbdb), '10151d');
});

test('around a room or a map without a haze nothing changes', () => {
  assert.equal(at('night', 0x14181b, false), '14181b');
});

test('the haze has the colour of the horizon; only a sky of the presets over a haze has a dome, and no ray meets it', () => {
  const day = createTimeOfDay('day');
  const make = (sky: number | undefined, haze: boolean) => {
    const scene = new THREE.Scene();
    if (haze) scene.fog = new THREE.Fog(0xffffff, 1, 2);
    const made = createSky(scene, { own: 'day', sky, mix: day.mix });
    return { scene, made, dome: scene.getObjectByName('sky') };
  };
  const open = make(undefined, true);
  day.set('dusk', 0);
  open.made.apply(day.mix);
  assert.equal((open.scene.background as THREE.Color).getHexString(), 'c9a48c');
  assert.equal(open.scene.fog?.color.getHexString(), 'c9a48c');
  assert.ok(open.dome);
  const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
  assert.equal(ray.intersectObject(open.scene, true).length, 0);
  assert.equal(make(0x123456, true).dome, undefined);
  assert.equal(make(undefined, false).dome, undefined);
});
