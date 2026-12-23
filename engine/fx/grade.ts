// Daylight dims while the effects stay bright; the scene gets its exposure and sky back exactly as they were.
import * as THREE from 'three';
import type { FxHost } from './host.ts';

export interface GradeSlot {
  /** 0..1, written every frame by its owner. */
  dim: number;
  sky: boolean;
  release(): void;
}

export interface Grade {
  push(): GradeSlot;
  /** Writes this frame's exposure and sky colour; with no slot left it writes the captured values back once. */
  apply(): void;
  dispose(): void;
}

const clamp01 = (v: number): number => (v > 1 ? 1 : v > 0 ? v : 0);

export function createGrade(host: Pick<FxHost, 'renderer' | 'scene'>): Grade {
  const slots: GradeSlot[] = [];
  // Captured when the first slot opens and written back when the last one closes, so a scene that changes its own
  // exposure between casts is never overwritten with a stale value.
  let captured: { exposure: number; sky: THREE.Color | null } | null = null;
  /** The sky as `apply` left it: found otherwise, the time of day changed it meanwhile (world/sky.ts). */
  let wrote: THREE.Color | null = null;
  let restore = false;

  function readSky(): void {
    const bg = host.scene.background;
    if (wrote && captured?.sky && bg instanceof THREE.Color && !bg.equals(wrote)) captured.sky.copy(bg);
  }

  function writeBack(): void {
    if (!captured) return;
    readSky();
    wrote = null;
    host.renderer.toneMappingExposure = captured.exposure;
    const bg = host.scene.background;
    if (captured.sky && bg instanceof THREE.Color) bg.copy(captured.sky);
    captured = null;
    restore = false;
  }

  return {
    push() {
      if (!captured) {
        const bg = host.scene.background;
        captured = { exposure: host.renderer.toneMappingExposure, sky: bg instanceof THREE.Color ? bg.clone() : null };
      }
      restore = false;
      const slot: GradeSlot = {
        dim: 0,
        sky: false,
        release() {
          const i = slots.indexOf(slot);
          if (i < 0) return;
          slots.splice(i, 1);
          if (slots.length === 0) restore = true;
        },
      };
      slots.push(slot);
      return slot;
    },
    apply() {
      if (slots.length === 0) {
        if (restore) writeBack();
        return;
      }
      if (!captured) return;
      let all = 1;
      let sky = 1;
      for (const s of slots) {
        const keep = 1 - clamp01(s.dim);
        all *= keep;
        if (s.sky) sky *= keep;
      }
      host.renderer.toneMappingExposure = captured.exposure * all;
      const bg = host.scene.background;
      if (captured.sky && bg instanceof THREE.Color) {
        readSky();
        bg.copy(captured.sky).multiplyScalar(sky);
        wrote = (wrote ?? new THREE.Color()).copy(bg);
      }
    },
    dispose() {
      slots.length = 0;
      writeBack();
    },
  };
}
