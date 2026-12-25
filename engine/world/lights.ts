import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { installSimpleShading, setSimpleShading } from './simple-shading.ts';
import { createTimeOfDay, mixed, type LightPreset, type TimeMix, type TimeOfDay } from './time.ts';

export type { LightPreset } from './time.ts';

export interface SceneLights {
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  /** The time of day: the lights here follow it first, then whoever listens to it. */
  readonly day: TimeOfDay;
  /** 0..1: how much of the sun the clouds take (weather.ts). */
  setClouds(dull: number): void;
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
  hemi: [number, number, number];
  sun: [number, number];
  sunDir: [number, number, number];
  bounce: number;
  env: number;
}

const PRESETS: Record<LightPreset, Preset> = {
  // Soft overcast noon: warm sun, cool sky fill
  day: { hemi: [0xdfe9f2, 0x5a4a36, 1.15], sun: [0xfff0dc, 2.9], sunDir: [22, 38, 16], bounce: 0.35, env: 0.32 },
  // Low orange sun, long shadows, violet fill
  dusk: { hemi: [0xb7a4c8, 0x3a2c22, 0.75], sun: [0xffb070, 2.4], sunDir: [40, 14, 10], bounce: 0.25, env: 0.22 },
  // Blue moonlight, bright enough to play by: figurines and the grid of a map read without a lamp
  night: { hemi: [0x7f97c8, 0x2a2a34, 1.0], sun: [0xa9bcff, 1.25], sunDir: [-18, 34, 12], bounce: 0.0, env: 0.13 },
};

/** The mixed colour of the presets, on the linear scale. */
function mixColor(out: THREE.Color, mix: TimeMix, of: (p: Preset) => number): void {
  const c = new THREE.Color();
  out.setRGB(
    mixed(mix, (t) => c.setHex(of(PRESETS[t])).r),
    mixed(mix, (t) => c.setHex(of(PRESETS[t])).g),
    mixed(mix, (t) => c.setHex(of(PRESETS[t])).b),
  );
}

/** Sun with shadows over a square of `radius` around `center`, sky fill and faint reflections for PBR. */
export function createLights(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  preset: LightPreset = 'day',
  radius = 30,
  center = new THREE.Vector3(),
): SceneLights {
  installSimpleShading();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = environment;
  pmrem.dispose();

  const hemi = new THREE.HemisphereLight();
  scene.add(hemi);

  const sun = new THREE.DirectionalLight();
  const away = radius * 1.8 + 20;
  sun.target.position.copy(center);
  sun.castShadow = true;
  const cam = sun.shadow.camera;
  cam.left = -radius;
  cam.right = radius;
  cam.top = radius;
  cam.bottom = -radius;
  cam.near = 1;
  cam.far = away + radius * 2;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);

  // there at night too, without light: another number of lights would compile every material again
  const bounce = new THREE.DirectionalLight(0xffe6c8);
  bounce.position.set(center.x - 18, center.y + 6, center.z + 24);
  scene.add(bounce);

  // the stand-in for the environment's light under the simple light (setShading); an ambient light shades the same
  // whatever a surface faces, as the room environment's diffuse light nearly does
  const fill = new THREE.AmbientLight(0xffffff);
  fill.name = 'simple-light-fill';
  fill.visible = false;
  scene.add(fill);

  let aimed: LightPreset | null = null;
  let clouds = 0;
  /** Shadows have been on: the lit shaders sample the maps from then on (setShadowQuality). */
  let shadowsSeen = false;
  const apply = (mix: TimeMix): void => {
    const env = mixed(mix, (t) => PRESETS[t].env);
    scene.environmentIntensity = env;
    fill.intensity = env * SIMPLE_FILL;
    mixColor(hemi.color, mix, (p) => p.hemi[0]);
    mixColor(hemi.groundColor, mix, (p) => p.hemi[1]);
    hemi.intensity = mixed(mix, (t) => PRESETS[t].hemi[2]);
    mixColor(sun.color, mix, (p) => p.sun[0]);
    sun.intensity = mixed(mix, (t) => PRESETS[t].sun[1]) * mix.sun * (1 - clouds);
    bounce.intensity = mixed(mix, (t) => PRESETS[t].bounce);
    if (mix.aimed === aimed) return;
    aimed = mix.aimed;
    sun.position.set(...PRESETS[aimed].sunDir).normalize().multiplyScalar(away).add(center);
    sun.updateMatrixWorld();
  };
  const day = createTimeOfDay(preset);
  apply(day.mix);
  day.onMix(apply);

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
    day,
    setClouds(dull) {
      clouds = dull;
      apply(day.mix);
    },
    setShading(simple) {
      if (!setSimpleShading(simple)) return;
      scene.environment = simple ? null : environment;
      fill.visible = simple;
      updateMaterials();
    },
    setShadowQuality(level) {
      const on = level !== 'off';
      // Whether the materials sample a shadow map is part of every lit shader. A page that starts without shadows
      // compiles without them; once compiled in they stay, and «off» is a shadow of no strength, whose maps are
      // neither rendered (sun-shadows.ts) nor sampled: a step down never compiles anything, exactly when the machine
      // is short of time.
      if (on && !renderer.shadowMap.enabled) {
        renderer.shadowMap.enabled = true;
        sun.castShadow = true;
        updateMaterials();
      } else if (!on && !shadowsSeen) {
        renderer.shadowMap.enabled = false;
        sun.castShadow = false;
        updateMaterials();
      }
      shadowsSeen ||= on;
      sun.shadow.intensity = on ? 1 : 0;
      const size = level === 'high' ? 2048 : 1024;
      if (on && sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
    },
  };
}
