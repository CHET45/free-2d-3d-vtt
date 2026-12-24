// The air of the scene: its haze, the sky, the weather and what falls from it, and the time of day.

import * as THREE from 'three';
import type { Weather } from '../../shared/model.ts';
import type { FrameHooks } from '../loop.ts';
import type { BuiltScene, SceneDef } from '../scene.ts';
import type { SceneLights } from '../world/lights.ts';
import { createPrecipitation } from '../world/precipitation.ts';
import { createSky } from '../world/sky.ts';
import { mixed, type LightPreset } from '../world/time.ts';
import { createWeather, hazeFor, type Haze } from '../world/weather.ts';
import type { CameraRig } from '../world/camera.ts';
import { builtBounds } from './camera.ts';

/** The day turns into the night in this many seconds. */
const TIME_S = 2.5;
/** The weather comes and goes in this many seconds. */
const WEATHER_S = 4;

/**
 * At the lowest detail the fog's far end is this share of the scenery's reach: the fog is a depth along the view, so the
 * edges of the screen reach a little farther than its middle, and a cell must be lost in the fog before it goes.
 */
const FOG_REACH = 0.9;
/** The fog's near end there: this share of its far end, so what stands well inside the reach stays clear. */
const FOG_NEAR = 0.6;

/** The rain and the snow by the time of day, as the screen shows them. */
const DROPS: Record<LightPreset, [number, number, number]> = { day: [0.88, 0.92, 0.95], dusk: [0.8, 0.72, 0.72], night: [0.56, 0.62, 0.73] };

/** The scene's fog where the scenery is drawn no farther than `reach`, metres; null: all of it is drawn. */
export function hazeWithin(fog: Haze, reach: number | null): Haze {
  const far = reach === null ? fog.far : Math.min(fog.far, reach * FOG_REACH);
  return { near: reach === null ? fog.near : Math.min(fog.near, far * FOG_NEAR), far };
}

export interface AirHost {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  def: SceneDef;
  built: BuiltScene;
  lights: SceneLights;
  rig: Pick<CameraRig, 'camera' | 'controls'>;
  reducedMotion: boolean;
  /** The share of the rain and snow that falls now, 0 to 1. */
  share(): number;
  /** The sun turned: its shadow maps are fitted again. */
  sunTurned(): void;
  addFrame(hooks: FrameHooks): () => void;
  redraw(): void;
}

export type Air = ReturnType<typeof createAir>;

export function createAir({ scene, renderer, def, built, lights, rig, reducedMotion, share, sunTurned, addFrame, redraw }: AirHost) {
  const sceneFog: Haze | null = scene.fog instanceof THREE.Fog ? { near: scene.fog.near, far: scene.fog.far } : null;
  /** The scene's haze at this detail; the weather draws it closer (`applyHaze`). */
  let ownHaze: Haze | null = sceneFog;
  const weather = createWeather();
  // The time of day (world/time.ts): the sky follows the lights, and the shadow maps are drawn once, when the sun turns
  const sky = createSky(scene, { own: def.lighting ?? 'day', sky: def.sky, mix: lights.day.mix });
  let aimed = lights.day.mix.aimed;
  // what falls: rain and snow (world/precipitation.ts); under the scene's roofs, hidden or not, it stays dry
  const falling = createPrecipitation(renderer, scene, {
    bounds: builtBounds(built, def),
    only: def.fog === null,
    hides: () => [built.roof, ...built.ceilings.map((c) => c.group), ...built.walls.map((w) => w.upper), ...built.levels.map((l) => l.group)],
  });
  for (const l of built.levels) falling.markCover(l.group);
  falling.markCover(built.roof, true);
  falling.markCover(built.scenery);
  for (const c of built.ceilings) falling.markCover(c.group, true);
  /** Seconds of falling since the last drawn frame. */
  let fallen = 0;
  const drops = new THREE.Color();

  /** The haze of the scene and the weather for where the camera is. A scene without one has it only while the weather brings it: every material compiles again then. */
  const applyHaze = (): void => {
    const haze = hazeFor(ownHaze, weather.mix.mist, rig.camera.position.distanceTo(rig.controls.target));
    if (haze === null) {
      scene.fog = null;
      return;
    }
    if (!(scene.fog instanceof THREE.Fog)) {
      scene.fog = new THREE.Fog(0xffffff);
      sky.apply(lights.day.mix, weather.mix);
    }
    Object.assign(scene.fog as THREE.Fog, haze);
  };
  /** Nothing falls while «Анимация» is off or the page's governor stopped the decoration: a frozen rain tells nothing, the haze stays. */
  const showFalling = (): void => {
    const now = share();
    falling.show(weather.mix.rain * now, weather.mix.snow * now);
  };
  const applyWeather = (): void => {
    const day = lights.day.mix;
    lights.setClouds(weather.mix.dull);
    sky.apply(day, weather.mix);
    drops.setRGB(mixed(day, (t) => DROPS[t][0]), mixed(day, (t) => DROPS[t][1]), mixed(day, (t) => DROPS[t][2]));
    falling.tone(drops);
    showFalling();
    redraw();
  };

  addFrame({
    tick: (dt) => {
      if (weather.step(dt)) applyWeather();
      if (falling.falling) fallen += dt;
      return falling.falling;
    },
    shadows: false,
  });
  lights.day.onMix((mix) => {
    applyWeather();
    if (mix.aimed === aimed) return redraw();
    aimed = mix.aimed;
    sunTurned();
    redraw();
  });
  addFrame({ tick: (dt) => lights.day.step(dt), shadows: false });

  return {
    /** The scenery is drawn this far; the haze closes in over its edge. */
    setReach(reach: number | null): void {
      if (!sceneFog) return;
      ownHaze = hazeWithin(sceneFog, reach);
      applyHaze();
    },
    /** `share` may have changed. */
    showFalling,
    /** On a drawn frame, before the picture. `sceneChanged`: the roofs over the ground may have. */
    draw(sceneChanged: boolean): void {
      applyHaze();
      if (sceneChanged) falling.stale();
      if (falling.falling) falling.frame(fallen, rig.camera, rig.controls.target, renderer.domElement.height);
      fallen = 0;
    },
    setTime(time: LightPreset | null, smooth: boolean): void {
      lights.day.set(time, smooth && !reducedMotion ? TIME_S : 0);
      redraw();
    },
    setWeather(next: Weather, smooth: boolean): void {
      if (weather.set(next, smooth && !reducedMotion ? WEATHER_S : 0)) applyWeather();
    },
  };
}
