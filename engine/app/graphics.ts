// The graphics settings put into force on this page: the renderer and the scene here; the figurines, objects, zones and
// effects follow the switches `quality` and `motion`, and the fx host reads the settings themselves.

import type * as THREE from 'three';
import type { BuiltScene } from '../scene.ts';
import { createQualityApplier } from '../settings/apply.ts';
import type { QualityControl } from '../settings/control.ts';
import type { QualitySettings } from '../settings/quality.ts';
import { applyDetailTo, applyTextureDetail, watchNewTextures } from '../settings/textures.ts';
import type { SceneLights } from '../world/lights.ts';
import type { Air } from './air.ts';
import type { View } from './view.ts';

export interface GraphicsHost {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  lights: SceneLights;
  built: Pick<BuiltScene, 'extraLights'>;
  maxAnisotropy: number;
  quality: QualityControl;
  view: Pick<View, 'follow' | 'reach' | 'detail'>;
  air: Pick<Air, 'setReach'>;
  markDirty(): void;
}

export interface Graphics {
  /** `s` is in force from the next frame on. */
  apply(s: QualitySettings): void;
  /** The browser's zoom or another monitor: another number of pixels to a CSS pixel. */
  followRatio(): void;
  /**
   * After a drawn frame: textures the renderer met for the first time (figurines, dice, pattern copies made after the
   * last settings change) take the current detail, each alone, without a walk through the scene.
   */
  checkTextures(): void;
}

export function createGraphics({ renderer, scene, lights, built, maxAnisotropy, quality, view, air, markDirty }: GraphicsHost): Graphics {
  const applySettings = createQualityApplier({ renderer, lights, scene, extraLights: built.extraLights, dpr: () => window.devicePixelRatio, maxAnisotropy });
  let dprNow = window.devicePixelRatio;
  const newTextures = watchNewTextures(renderer);
  const apply = (s: QualitySettings): void => {
    dprNow = window.devicePixelRatio;
    // `s` is in force, the governor's lowering included: the canvas resolution, shadows, particles and decor follow it;
    // the textures and distances keep the choice's detail, so the governor's steps never upload a texture again
    const chosen = quality.chosen();
    applySettings(s, chosen);
    lights.setShading(s.shading === 'simple');
    view.follow(chosen);
    air.setReach(view.reach());
    // the parts and loops take the new distances on the next frame (markDirty draws it, with one shadow pass)
    markDirty();
  };
  return {
    apply,
    followRatio() {
      if (window.devicePixelRatio !== dprNow) apply(quality.get());
    },
    checkTextures() {
      const fresh = newTextures();
      // a restored context meets every texture anew: the scene is walked once
      if (fresh === null) applyTextureDetail(scene, view.detail());
      else if (fresh.length > 0) applyDetailTo(fresh, view.detail());
    },
  };
}
