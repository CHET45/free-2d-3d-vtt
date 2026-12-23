// Energy around a figurine: a flame shell, a ring under the feet, rising motes. It follows the figurine with this
// frame's pose
import * as THREE from 'three';
import type { Place } from '../../../shared/fx/types.ts';
import { DISC_SHAPE, PARTICLE_MODE, PARTICLE_SPRITE, SPRITE_SHAPE, type Prim } from '../prims/index.ts';
import { particleCount, seedParticles } from './particles.ts';
import type { BlockImpl } from './types.ts';

/** The radius of the shared capsule. */
const CAPSULE_R = 0.25;
const MOTE_LIFE = 0.9;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export const aura: BlockImpl<'aura'> = {
  create(env, p) {
    const who = env.figure(p.on);
    if (!who) return null;
    const high = env.quality === 'high';
    const shell = p.shell ? env.prims.mesh('capsule') : null;
    const ring = p.ring ? env.prims.disc() : null;
    const motes = p.motes > 0 ? env.prims.particles(particleCount(p.motes, env.quality)) : null;
    const halo = high && p.glow > 0 ? env.prims.sprite() : null;
    const drawn = [shell, ring, motes, halo].filter((x): x is Prim => x !== null);
    if (drawn.length === 0) return null;
    for (const prim of drawn) env.prims.paint(prim, p.style, p.color, p.color2);

    const { height: h, radius: r } = who;
    if (shell) {
      shell.object.scale.set((1.35 * r * p.size) / CAPSULE_R, 1.08 * h * p.size, (1.35 * r * p.size) / CAPSULE_R);
      shell.uniforms.uOpacity.value = 0.35;
      shell.uniforms.uRim.value = 1.5;
    }
    if (ring) {
      const u = ring.uniforms;
      u.uShape.value = DISC_SHAPE.ring;
      (u.uSize.value as THREE.Vector2).set(1.6 * r * p.size, 1.6 * r * p.size);
      u.uInner.value = 1.25 * r * p.size;
      u.uFill.value = 0.7;
    }
    if (motes) {
      const u = motes.uniforms;
      u.uMode.value = PARTICLE_MODE.rise;
      u.uSprite.value = PARTICLE_SPRITE.spark;
      u.uEmit.value = 1;
      u.uDur.value = env.life;
      u.uLife.value = Math.min(MOTE_LIFE, env.life);
      u.uRadius.value = 1.2 * r * p.size;
      u.uSpeed.value = (0.8 * h) / MOTE_LIFE;
      u.uSize.value = 0.06 * p.size;
      u.uStretch.value = 0.4;
      seedParticles(motes, env.rand);
    }
    if (halo) {
      halo.uniforms.uShape.value = SPRITE_SHAPE.halo;
      halo.uniforms.uSize.value = 2.2 * h * p.size * p.glow;
    }

    const feet: Place = { base: p.on.base, part: 'feet', offset: p.on.offset };
    const at = new THREE.Vector3();
    return {
      update(t) {
        env.place(feet, at);
        const rise = p.in > 0 ? clamp01(t / p.in) : 1;
        const fall = p.out > 0 ? clamp01((env.life - t) / p.out) : 1;
        const pulse = p.pulse > 0 ? 1 - 0.3 * (0.5 - 0.5 * Math.cos(2 * Math.PI * p.pulse * t)) : 1;
        const alpha = Math.min(rise, fall) * pulse;
        const shown = env.host.shownAt(at.y) && (who.actor ? who.actor.visible : true);
        for (const prim of drawn) {
          prim.uniforms.uTime.value = t;
          prim.uniforms.uAlpha.value = alpha;
          prim.object.visible = shown;
        }
        if (shell) {
          shell.object.position.copy(at);
          (shell.uniforms.uScroll.value as THREE.Vector2).set(0, -t * 0.5);
        }
        if (ring) ring.object.position.copy(at);
        if (motes) {
          (motes.uniforms.uOrigin.value as THREE.Vector3).copy(at);
          motes.uniforms.uT.value = t;
          motes.uniforms.uAlpha.value = Math.min(rise, fall);
        }
        if (halo) {
          halo.object.position.set(at.x, at.y + 0.55 * h, at.z);
          halo.uniforms.uAlpha.value = 0.35 * alpha;
        }
      },
      release() {
        for (const prim of drawn) env.prims.release(prim);
      },
    };
  },
};
