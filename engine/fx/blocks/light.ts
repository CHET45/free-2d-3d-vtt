// A pooled point light that shines on the scene and the figurines for a moment.
import * as THREE from 'three';
import { hash32, mulberry32 } from '../../../shared/rng.ts';
import type { BlockImpl } from './types.ts';

/** Steps of the flicker per second. */
const FLICKER_HZ = 20;
const DECAY = 1.6;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** One frame of a block's pooled light. A light on a hidden level is switched off, not removed: the light count never changes. */
export function shine(light: THREE.PointLight, at: THREE.Vector3, color: string, intensity: number, distance: number, shown: boolean): void {
  light.position.copy(at);
  light.color.set(color);
  light.distance = distance;
  light.decay = DECAY;
  light.intensity = shown ? Math.max(0, intensity) : 0;
}

/** Smooth seeded noise 0..1 of time, so the flicker is the same on every screen and at any seek. */
function flickerAt(seed: number, t: number): number {
  const x = t * FLICKER_HZ;
  const i = Math.floor(x);
  const f = x - i;
  const a = mulberry32(hash32(seed, i))();
  const b = mulberry32(hash32(seed, i + 1))();
  return a + (b - a) * f * f * (3 - 2 * f);
}

export const light: BlockImpl<'light'> = {
  create(env, p) {
    // low quality draws no pooled lights at all
    const lamp = env.quality === 'high' ? env.lights.acquire() : null;
    if (!lamp) return null;
    const at = new THREE.Vector3();
    return {
      update(t) {
        env.place(p.on, at);
        const rise = p.in > 0 ? clamp01(t / p.in) : 1;
        const fall = p.out > 0 ? clamp01((env.life - t) / p.out) : 1;
        const flicker = p.flicker > 0 ? p.flicker * flickerAt(env.inst.seed, t) : 0;
        shine(lamp, at, p.color, p.power * Math.min(rise, fall) * (1 - flicker), p.radius, env.host.shownAt(at.y));
      },
      release() {
        env.lights.release(lamp);
      },
    };
  },
};
