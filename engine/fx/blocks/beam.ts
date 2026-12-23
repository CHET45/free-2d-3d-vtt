// A line of energy between two places that shoots out, holds and fades
import * as THREE from 'three';
import { hash32, mulberry32 } from '../../../shared/rng.ts';
import { DISC_SHAPE, RIBBON_TAPER, SPRITE_SHAPE, type Prim } from '../prims/index.ts';
import { shine } from './light.ts';
import type { BlockImpl } from './types.ts';

/** New lightning bends per second. */
const JITTER_HZ = 18;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export const beam: BlockImpl<'beam'> = {
  create(env, p) {
    const ray = env.prims.ribbon();
    if (!ray) return null;
    const near = p.ends === 'flare' ? env.prims.sprite() : null;
    const far = p.ends === 'flare' ? env.prims.sprite() : null;
    const ring = p.ends === 'ring' ? env.prims.disc() : null;
    const lamp = env.quality === 'high' && p.light ? env.lights.acquire() : null;
    const drawn = [ray, near, far, ring].filter((x): x is Prim => x !== null);
    for (const prim of drawn) env.prims.paint(prim, p.style, p.color, p.color2);
    const u = ray.uniforms;
    u.uTaper.value = RIBBON_TAPER.none;
    u.uWidth.value = p.width;
    u.uJitAmp.value = p.jitter * p.width * 2.5;
    for (const flare of [near, far]) {
      if (!flare) continue;
      flare.uniforms.uShape.value = SPRITE_SHAPE.halo;
      flare.uniforms.uSize.value = p.width * 2.5 * Math.max(0.3, p.glow);
    }
    if (ring) {
      ring.uniforms.uShape.value = DISC_SHAPE.ring;
      (ring.uniforms.uSize.value as THREE.Vector2).set(p.width * 1.6, p.width * 1.6);
      ring.uniforms.uInner.value = p.width * 1.1;
      ring.uniforms.uFill.value = 0.6;
    }

    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const front = new THREE.Vector3();
    const jit = u.uJit.value as number[];
    let rolled = -1;

    return {
      update(t) {
        env.place(p.from, a);
        env.place(p.to, b);
        (u.uA.value as THREE.Vector3).copy(a);
        (u.uB.value as THREE.Vector3).lerpVectors(a, b, 0.5);
        (u.uC.value as THREE.Vector3).copy(b);
        const reach = p.extend > 0 ? clamp01(t / p.extend) : 1;
        (u.uWin.value as THREE.Vector2).set(0, reach);
        // the bends depend on the step of time only, so a seek lands on the same zigzag
        const step = Math.floor(t * JITTER_HZ);
        if (p.jitter > 0 && step !== rolled) {
          rolled = step;
          const rnd = mulberry32(hash32(env.inst.seed, step));
          for (let i = 0; i < jit.length; i++) jit[i] = rnd() * 2 - 1;
        }
        u.uPulse.value = p.pulse > 0 ? 1 + 0.25 * Math.sin(2 * Math.PI * p.pulse * t) : 1;
        const alpha = p.out > 0 ? clamp01((env.life - t) / p.out) : 1;
        const shown = env.host.shownAt(a.y) || env.host.shownAt(b.y);
        front.lerpVectors(a, b, reach);
        for (const prim of drawn) {
          prim.uniforms.uTime.value = t;
          prim.uniforms.uAlpha.value = alpha;
          prim.object.visible = shown;
        }
        if (near) near.object.position.copy(a);
        if (far) far.object.position.copy(front);
        if (ring) {
          ring.object.position.copy(b);
          ring.object.visible = shown && reach >= 1;
        }
        if (lamp) shine(lamp, front, p.color, 3 * alpha, Math.max(4, p.width * 6), shown);
      },
      release() {
        for (const prim of drawn) env.prims.release(prim);
        if (lamp) env.lights.release(lamp);
      },
    };
  },
};
