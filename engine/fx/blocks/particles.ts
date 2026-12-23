// A cloud of sparks. Its motion is the closed form of the particle shader, so the block only writes uniforms.
import type * as THREE from 'three';
import type { FxQuality } from '../index.ts';
import { PARTICLE_MODE, PARTICLE_SPRITE, setAreaUniform, type Prim } from '../prims/index.ts';
import type { BlockImpl } from './types.ts';

/** Particles one system draws on this screen: low quality keeps 0.4 of them, at least 4. */
export function particleCount(n: number, quality: FxQuality): number {
  const count = Math.max(1, Math.round(n));
  return quality === 'low' ? Math.min(count, Math.max(4, Math.round(count * 0.4))) : count;
}

/** The instance's own scatter: two systems of one cast differ, and every screen draws the same one. */
export function seedParticles(prim: Prim, rand: () => number): void {
  (prim.uniforms.uSeed.value as THREE.Vector4).set(rand(), rand(), rand(), rand());
}

export const particles: BlockImpl<'particles'> = {
  create(env, p) {
    const prim = env.prims.particles(particleCount(p.count, env.quality));
    if (!prim) return null;
    // smoke blends normally; every other picture is light and adds up
    env.prims.paint(prim, p.sprite === 'smoke' ? 'smoke' : 'energy', p.color, p.color2);
    const u = prim.uniforms;
    u.uMode.value = PARTICLE_MODE[p.mode];
    u.uSprite.value = PARTICLE_SPRITE[p.sprite];
    // a burst throws everything at once; the other motions keep emitting for the whole block
    u.uEmit.value = p.mode === 'burst' ? 0 : 1;
    u.uDur.value = p.dur;
    u.uLife.value = Math.min(p.life, p.dur);
    u.uRadius.value = p.radius;
    u.uSpeed.value = p.speed;
    u.uGravity.value = p.gravity;
    u.uSize.value = p.size;
    u.uStretch.value = p.stretch;
    setAreaUniform(prim, p.inArea ? env.cast.area : null);
    seedParticles(prim, env.rand);
    const origin = u.uOrigin.value as THREE.Vector3;
    const to = u.uTo.value as THREE.Vector3;
    const alpha = 0.35 + 0.65 * Math.min(1, p.glow);
    return {
      update(t) {
        env.place(p.on, origin);
        env.place(p.to, to);
        u.uT.value = t;
        u.uTime.value = t;
        u.uAlpha.value = alpha;
        prim.object.visible = env.host.shownAt(origin.y);
      },
      release() {
        env.prims.release(prim);
      },
    };
  },
};
