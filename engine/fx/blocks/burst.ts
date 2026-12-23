// An explosion at a place: fireball, ground ring, column, shock wave or hit star, with sparks and a scorch
import * as THREE from 'three';
import { ease } from '../ease.ts';
import { DISC_SHAPE, PARTICLE_MODE, PARTICLE_SPRITE, SPRITE_SHAPE, type Prim } from '../prims/index.ts';
import { shine } from './light.ts';
import { particleCount, seedParticles } from './particles.ts';
import type { BlockImpl } from './types.ts';

/** The colour of a scorch mark. */
const SOOT = '#14100e';

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export const burst: BlockImpl<'burst'> = {
  create(env, p) {
    const high = env.quality === 'high';
    const main = p.shape === 'ring' ? env.prims.disc()
      : p.shape === 'column' ? env.prims.mesh('cylinder')
      : p.shape === 'star' ? env.prims.sprite()
      : env.prims.mesh('sphere');
    const sparks = p.sparks > 0 ? env.prims.particles(particleCount(p.sparks, env.quality)) : null;
    const scorch = p.scorch > 0 ? env.prims.disc() : null;
    const halo = high && p.glow > 0 ? env.prims.sprite() : null;
    const lamp = high && p.light ? env.lights.acquire() : null;
    const glowing = [main, sparks, halo].filter((x): x is Prim => x !== null);
    if (glowing.length === 0 && !scorch) return null;
    for (const prim of glowing) env.prims.paint(prim, p.style, p.color, p.color2);

    const centre = env.place(p.on, new THREE.Vector3());
    if (p.spread > 0) {
      const angle = env.rand() * Math.PI * 2;
      const r = p.spread * Math.sqrt(env.rand());
      centre.x += Math.cos(angle) * r;
      centre.z += Math.sin(angle) * r;
    }
    const ground = env.host.groundBelow(centre) ?? centre.clone();
    if (main) {
      const u = main.uniforms;
      if (p.shape === 'ring') {
        u.uShape.value = DISC_SHAPE.ring;
        u.uFill.value = 0.6;
        main.object.position.copy(ground);
      } else if (p.shape === 'column') {
        main.object.position.copy(ground);
        u.uOpacity.value = 0.7;
      } else if (p.shape === 'star') {
        u.uShape.value = SPRITE_SHAPE.star;
        u.uSharp.value = 0.5;
        u.uRot.value = env.rand() * Math.PI;
        main.object.position.copy(centre);
      } else {
        main.object.position.copy(centre);
        u.uOpacity.value = p.shape === 'shock' ? 0.05 : 0.85;
        u.uRim.value = p.shape === 'shock' ? 2.5 : 1;
      }
    }
    if (sparks) {
      const u = sparks.uniforms;
      u.uMode.value = p.implode ? PARTICLE_MODE.gather : PARTICLE_MODE.burst;
      u.uSprite.value = PARTICLE_SPRITE.spark;
      u.uEmit.value = 0;
      u.uDur.value = p.dur;
      u.uLife.value = p.dur;
      u.uRadius.value = p.radius;
      u.uSpeed.value = (1.6 * p.radius) / Math.max(p.dur, 0.05);
      u.uGravity.value = p.implode ? 0 : 2;
      u.uSize.value = Math.max(0.06, p.radius * 0.04);
      u.uStretch.value = 0.6;
      (u.uOrigin.value as THREE.Vector3).copy(centre);
      seedParticles(sparks, env.rand);
    }
    if (scorch) {
      env.prims.paint(scorch, 'ink', SOOT, null);
      const u = scorch.uniforms;
      u.uShape.value = DISC_SHAPE.circle;
      (u.uSize.value as THREE.Vector2).set(p.radius * 0.8, p.radius * 0.8);
      u.uFill.value = 0.85;
      u.uEdge.value = 0;
      if (high) u.uPattern.value = env.prims.pattern('cracks');
      scorch.object.position.copy(ground);
    }
    if (halo) {
      halo.uniforms.uShape.value = SPRITE_SHAPE.halo;
      halo.object.position.copy(centre);
    }

    return {
      update(t) {
        const k = p.dur > 0 ? clamp01(t / p.dur) : 1;
        const shown = env.host.shownAt(centre.y);
        const live = t <= p.dur;
        const grown = ease(p.ease, k);
        const size = p.radius * (p.implode ? 1 - grown : grown);
        // collapsing, it gathers brightness and is gone at the very end
        const opacity = p.implode ? Math.sqrt(k) * (1 - k ** 8) : (1 - k) ** 1.5;
        if (main) {
          const o = main.object;
          const u = main.uniforms;
          if (p.shape === 'ring') {
            (u.uSize.value as THREE.Vector2).set(size, size);
            u.uInner.value = size * 0.8;
          } else if (p.shape === 'column') o.scale.set(size, Math.max(1e-4, p.height * (p.implode ? 1 - grown : grown)), size);
          else if (p.shape === 'star') u.uSize.value = size * 2;
          else o.scale.setScalar(Math.max(1e-4, size));
          u.uTime.value = t;
          u.uAlpha.value = opacity;
          o.visible = shown && live;
        }
        if (sparks) {
          sparks.uniforms.uT.value = t;
          sparks.uniforms.uTime.value = t;
          sparks.object.visible = shown && live;
        }
        if (scorch) {
          scorch.uniforms.uAlpha.value = clamp01(1 - t / p.scorch);
          scorch.uniforms.uTime.value = t;
          scorch.object.visible = shown && t <= p.scorch;
        }
        if (halo) {
          halo.uniforms.uSize.value = Math.max(size, p.radius * 0.3) * 2.6 * p.glow;
          halo.uniforms.uAlpha.value = opacity * 0.6;
          halo.uniforms.uTime.value = t;
          halo.object.visible = shown && live;
        }
        if (lamp) shine(lamp, centre, p.color, live ? 4 * (1 - k) ** 2 : 0, p.radius * 3, shown);
      },
      release() {
        for (const prim of [main, sparks, scorch, halo]) if (prim) env.prims.release(prim);
        if (lamp) env.lights.release(lamp);
      },
    };
  },
};
