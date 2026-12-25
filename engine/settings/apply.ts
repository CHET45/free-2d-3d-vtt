// engine/settings/apply.ts
// What the graphics settings do to the three.js scene beyond the renderer: on «only large» shadows the small meshes
// stop casting (and get their shadow back on «all»); the scene's extra lights are shown or hidden; the textures take
// the detail of the settings (textures.ts). The geometry, what blocks movement and sight, and the state of every
// object stay as they are.

import * as THREE from 'three';
import { castsAt, detailOf, pixelRatio, sunShadow, type QualitySettings, type ShadowLevel } from './quality.ts';
import { applyTextureDetail } from './textures.ts';

/** Meshes this module turned off, so «all» gives back only what «only large» took. */
const demoted = new WeakSet<THREE.Object3D>();
const sphere = new THREE.Sphere();
const scale = new THREE.Vector3();

function worldRadius(mesh: THREE.Mesh): number {
  const own = (mesh as THREE.Mesh & { boundingSphere?: THREE.Sphere | null }).boundingSphere;
  const geo = mesh.geometry;
  if (!own && geo && !geo.boundingSphere) geo.computeBoundingSphere();
  const s = own ?? geo?.boundingSphere;
  if (!s) return Infinity;
  sphere.copy(s);
  mesh.getWorldScale(scale);
  return sphere.radius * Math.max(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z));
}

/** Small casters stop casting on «only large»; `off` and `all` keep the casters as built (`off` turns the map off). */
export function applyCasters(root: THREE.Object3D, level: ShadowLevel): void {
  const large = level === 'large';
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (demoted.has(mesh)) {
      if (large && !castsAt('large', worldRadius(mesh))) {
        // another layer may have turned it back on (a restyled object, a wreck): small stays shadowless here
        mesh.castShadow = false;
        return;
      }
      demoted.delete(mesh);
      mesh.castShadow = true;
      return;
    }
    if (!large || !mesh.castShadow) return;
    if (castsAt('large', worldRadius(mesh))) return;
    mesh.castShadow = false;
    demoted.add(mesh);
  });
}

/** The scene's extra lights follow the setting «Дополнительный свет». */
export function setExtraLights(lights: readonly THREE.Light[], on: boolean): void {
  for (const l of lights) l.visible = on;
}

export interface QualityTarget {
  renderer: { setPixelRatio(r: number): void };
  lights: { setShadowQuality(level: 'high' | 'low' | 'off'): void };
  scene: THREE.Object3D;
  extraLights: readonly THREE.Light[];
  dpr(): number;
  /** The device's highest anisotropy; with it the textures follow the detail of the settings (textures.ts). */
  maxAnisotropy?: number;
}

/**
 * Applies settings to the renderer and the scene. The sun's shadow quality is set only when the shadow level changes:
 * turning shadows on for the first time marks every material of the scene for a program update, which a particle or
 * decor click must not cost.
 * `chosen` is the player's choice when the frame-time governor lowered `s` under it: the textures keep the detail of
 * the choice, so the governor's steps of resolution change the canvas only and never upload a texture again.
 */
export function createQualityApplier(t: QualityTarget): (s: QualitySettings, chosen?: QualitySettings) => void {
  let shadows: ShadowLevel | null = null;
  let textures = '';
  return (s, chosen = s) => {
    t.renderer.setPixelRatio(pixelRatio(t.dpr(), s.scale));
    if (s.shadows !== shadows) {
      shadows = s.shadows;
      t.lights.setShadowQuality(sunShadow(s.shadows));
    }
    applyCasters(t.scene, s.shadows);
    setExtraLights(t.extraLights, s.lights);
    if (t.maxAnisotropy !== undefined) {
      const d = detailOf(chosen, t.maxAnisotropy);
      const key = `${d.anisotropy}/${d.half}`;
      if (key !== textures) {
        textures = key;
        applyTextureDetail(t.scene, d);
      }
    }
  };
}
