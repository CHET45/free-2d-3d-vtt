import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { installSimpleShading, setSimpleShading } from './simple-shading.ts';

export type LightPreset = 'day' | 'dusk' | 'night';

export interface SceneLights {
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  setShadowQuality(level: 'high' | 'low' | 'off'): void;
  /**
   * The simple light of the setting «Освещение» (simple-shading.ts): on, the scene's environment goes (its reflections
   * are what the simple light leaves out) and an even fill of SIMPLE_FILL times its intensity makes up for its share of
   * the light; every material compiles again. Off puts both back.
   */
  setShading(simple: boolean): void;
}

/**
 * The even fill that stands in for the environment's light while the simple light is on, times the preset's `env`:
 * the room environment is bright (its lamps), so the fill is several times its intensity. Judged by the brightness of
 * the ground against «Низкое» in the training field (day).
 */
export const SIMPLE_FILL = 5.5;

interface Preset {
  sky: number;
  hemi: [number, number, number];
  sun: [number, number];
  sunDir: [number, number, number];
  bounce: number;
  env: number;
}

const PRESETS: Record<LightPreset, Preset> = {
  // Soft overcast noon: warm sun, cool sky fill
  day: { sky: 0xd2dbdb, hemi: [0xdfe9f2, 0x5a4a36, 1.15], sun: [0xfff0dc, 2.9], sunDir: [22, 38, 16], bounce: 0.35, env: 0.32 },
  // Low orange sun, long shadows, violet fill
  dusk: { sky: 0xc9a48c, hemi: [0xb7a4c8, 0x3a2c22, 0.75], sun: [0xffb070, 2.4], sunDir: [40, 14, 10], bounce: 0.25, env: 0.22 },
  // Dim blue moonlight; light the scene with lamps of its own
  night: { sky: 0x10151d, hemi: [0x5a6e96, 0x14110e, 0.35], sun: [0x9fb4ff, 0.55], sunDir: [-18, 34, 12], bounce: 0.0, env: 0.08 },
};

export function presetSky(p: LightPreset = 'day'): number {
  return PRESETS[p].sky;
}

/** Sun with shadows over a square of `radius` around `center`, sky fill and faint reflections for PBR. */
export function createLights(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  preset: LightPreset = 'day',
  radius = 30,
  center = new THREE.Vector3(),
): SceneLights {
  const p = PRESETS[preset];
  installSimpleShading();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = environment;
  pmrem.dispose();
  scene.environmentIntensity = p.env;

  const hemi = new THREE.HemisphereLight(p.hemi[0], p.hemi[1], p.hemi[2]);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(p.sun[0], p.sun[1]);
  const dir = new THREE.Vector3(...p.sunDir).normalize().multiplyScalar(radius * 1.8 + 20);
  sun.position.copy(center).add(dir);
  sun.target.position.copy(center);
  sun.castShadow = true;
  const cam = sun.shadow.camera;
  cam.left = -radius;
  cam.right = radius;
  cam.top = radius;
  cam.bottom = -radius;
  cam.near = 1;
  cam.far = dir.length() + radius * 2;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);

  if (p.bounce > 0) {
    const bounce = new THREE.DirectionalLight(0xffe6c8, p.bounce);
    bounce.position.set(center.x - 18, center.y + 6, center.z + 24);
    scene.add(bounce);
  }

  // the stand-in for the environment's light under the simple light (setShading); an ambient light shades the same
  // whatever a surface faces, as the room environment's diffuse light nearly does
  const fill = new THREE.AmbientLight(0xffffff, p.env * SIMPLE_FILL);
  fill.name = 'simple-light-fill';
  fill.visible = false;
  scene.add(fill);

  const updateMaterials = () => {
    scene.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!mat) return;
      (Array.isArray(mat) ? mat : [mat]).forEach((mm) => (mm.needsUpdate = true));
    });
  };

  return {
    sun,
    hemi,
    setShading(simple) {
      if (!setSimpleShading(simple)) return;
      scene.environment = simple ? null : environment;
      fill.visible = simple;
      updateMaterials();
    },
    setShadowQuality(level) {
      renderer.shadowMap.enabled = level !== 'off';
      sun.castShadow = level !== 'off';
      const size = level === 'high' ? 2048 : 1024;
      if (sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
      updateMaterials();
    },
  };
}
