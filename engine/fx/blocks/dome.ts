// A shell over a place. A camera inside sees dimmer light and, when the shell is closed, a wall instead of the
// outside
import * as THREE from 'three';
import { ease } from '../ease.ts';
import { PARTICLE_MODE, PARTICLE_SPRITE, REVEAL_MODE } from '../prims/index.ts';
import { particleCount, seedParticles } from './particles.ts';
import type { BlockImpl } from './types.ts';

/** Shards of a shattering shell, before the quality rule. */
const SHARDS = 64;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
/** 1 well inside the shell, 0 just outside it, smooth while crossing. */
const insideness = (distance: number, r: number): number => 1 - THREE.MathUtils.smoothstep(distance, 0.9 * r, 1.05 * r);

export const dome: BlockImpl<'dome'> = {
  create(env, p) {
    const geo = p.full ? 'sphere' : 'hemisphere';
    const outer = env.prims.mesh(geo, 'front');
    if (!outer) return null;
    const inner = env.prims.mesh(geo, 'back');
    const shards = p.vanish === 'shatter' ? env.prims.particles(particleCount(SHARDS, env.quality)) : null;
    const slot = env.grade.push();
    slot.sky = true;
    const pattern = p.pattern !== 'plain' && env.quality === 'high' ? env.prims.pattern(p.pattern) : null;

    env.prims.paint(outer, p.style, p.color, p.color2);
    outer.uniforms.uOpacity.value = p.opacity;
    outer.uniforms.uRim.value = 1.2;
    if (pattern) outer.uniforms.uPattern.value = pattern;
    if (inner) {
      // closed, the inside is a solid wall in the second colour; open, it is the far side of the shell
      if (p.closed) env.prims.paint(inner, 'solid', p.color2, p.color2);
      else env.prims.paint(inner, p.style, p.color, p.color2);
      inner.uniforms.uOpacity.value = p.closed ? 1 : p.opacity * 0.5;
      inner.uniforms.uRim.value = 0.4;
      if (pattern) inner.uniforms.uPattern.value = pattern;
    }
    if (shards) {
      env.prims.paint(shards, p.style, p.color, p.color2);
      const u = shards.uniforms;
      u.uMode.value = PARTICLE_MODE.burst;
      u.uSprite.value = PARTICLE_SPRITE.shard;
      u.uEmit.value = 0;
      u.uRadius.value = p.radius;
      u.uGravity.value = 6;
      u.uSize.value = Math.max(0.1, p.radius * 0.05);
      seedParticles(shards, env.rand);
    }

    const centre = new THREE.Vector3();
    const eye = new THREE.Vector3();
    const r = p.radius;
    return {
      update(t) {
        env.place(p.on, centre);
        const a = p.in > 0 ? clamp01(t / p.in) : 1;
        const vanishFrom = env.life - p.out;
        const v = p.out > 0 ? clamp01((t - vanishFrom) / p.out) : 0;
        let scale = r;
        let alpha = 1;
        let reveal = 1;
        let mode: number = REVEAL_MODE.up;
        let drop = 0;
        if (p.appear === 'grow') scale = r * ease('outBack', a);
        else if (p.appear === 'fade') alpha = a;
        else {
          mode = p.appear === 'drop' ? REVEAL_MODE.down : REVEAL_MODE.weave;
          reveal = a;
        }
        if (p.vanish === 'fade') alpha *= 1 - v;
        else if (p.vanish === 'sink') drop = r * (p.full ? 2 : 1) * ease('in', v);
        // the dimming follows the in/out envelope whatever the shell's look, so it never snaps on or off
        const envelope = Math.min(a, 1 - v);
        const broken = p.vanish === 'shatter' ? v : 0;
        const shown = env.host.shownAt(centre.y);
        const inside = insideness(env.host.camera.getWorldPosition(eye).distanceTo(centre), r);

        for (const prim of inner ? [outer, inner] : [outer]) {
          const o = prim.object;
          const u = prim.uniforms;
          o.position.set(centre.x, centre.y - drop, centre.z);
          o.scale.setScalar(Math.max(1e-4, scale));
          u.uReveal.value = reveal;
          u.uRevealMode.value = mode;
          u.uBreak.value = broken;
          (u.uScroll.value as THREE.Vector2).set(t * 0.02, t * 0.03);
          u.uTime.value = t;
          u.uAlpha.value = alpha;
          o.visible = shown && scale > 1e-3;
        }
        if (inner) {
          inner.uniforms.uAlpha.value = p.closed ? alpha * inside : alpha;
          inner.object.visible &&= !p.closed || inside > 0;
        }
        if (shards) {
          const u = shards.uniforms;
          (u.uOrigin.value as THREE.Vector3).set(centre.x, centre.y + r * 0.4, centre.z);
          u.uDur.value = Math.max(p.out, 0.2);
          u.uLife.value = Math.max(p.out, 0.2);
          u.uSpeed.value = (r * 1.2) / Math.max(p.out, 0.2);
          u.uT.value = t - vanishFrom;
          u.uTime.value = t;
          shards.object.visible = shown && v > 0;
        }
        slot.dim = shown ? p.dim * envelope * inside : 0;
      },
      release() {
        env.prims.release(outer);
        if (inner) env.prims.release(inner);
        if (shards) env.prims.release(shards);
        slot.release();
      },
    };
  },
};
