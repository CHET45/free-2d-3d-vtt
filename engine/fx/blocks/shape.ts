// A summoned solid: orb, cube, pillar, spike, wall or hoop, standing on its anchor
import * as THREE from 'three';
import { ease } from '../ease.ts';
import { PARTICLE_MODE, PARTICLE_SPRITE, SPRITE_SHAPE, type MeshGeo } from '../prims/index.ts';
import { particleCount, seedParticles } from './particles.ts';
import type { BlockImpl } from './types.ts';

const UP = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
/** Shards of a shattering shape, before the quality rule. */
const SHARDS = 24;
/** Metres above its place a dropped shape starts from, besides its own height. */
const DROP = 4;
/** Seconds of one float up and down. */
const BOB_PERIOD = 2;
/** The tube of the shared torus, as a fraction of its radius. */
const TUBE = 0.12;

const GEO: Record<string, MeshGeo> = { sphere: 'sphere', cube: 'box', slab: 'box', pillar: 'cylinder', spike: 'cone', ring: 'torus' };
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export const shape: BlockImpl<'shape'> = {
  create(env, p) {
    const body = env.prims.mesh(GEO[p.form]);
    if (!body) return null;
    const halo = env.quality === 'high' && p.glow > 0 ? env.prims.sprite() : null;
    const shards = p.vanish === 'shatter' ? env.prims.particles(particleCount(SHARDS, env.quality)) : null;
    for (const prim of [body, halo, shards]) if (prim) env.prims.paint(prim, p.style, p.color, p.color2);
    body.uniforms.uOpacity.value = 0.85;
    body.uniforms.uRim.value = 1;

    const w = p.size;
    const h = p.height;
    // Scale of the shared geometry, and how far its origin sits above the shape's foot: every pivot is the foot.
    const scale = new THREE.Vector3();
    let rise = 0;
    switch (p.form) {
      case 'sphere':
      case 'cube':
        scale.set(w / 2, h / 2, w / 2);
        rise = h / 2;
        break;
      case 'slab':
        scale.set(w / 2, h / 2, p.thick / 2);
        rise = h / 2;
        break;
      case 'ring':
        // the hoop stands across the aim: its flat axis becomes the depth, as thick as asked
        scale.set(w / 2, p.thick / (2 * TUBE), h / 2);
        rise = h / 2;
        break;
      default:
        scale.set(w / 2, h, w / 2);
    }
    const stand = p.form === 'ring' ? new THREE.Quaternion().setFromAxisAngle(X, Math.PI / 2) : new THREE.Quaternion();

    const foot = env.place(p.on, new THREE.Vector3());
    if (p.spread > 0) {
      const angle = env.rand() * Math.PI * 2;
      const r = p.spread * Math.sqrt(env.rand());
      foot.x += Math.cos(angle) * r;
      foot.z += Math.sin(angle) * r;
    }
    foot.y += p.lift;
    const aimYaw = Math.atan2(env.cast.forward.x, env.cast.forward.z);
    if (halo) halo.uniforms.uShape.value = SPRITE_SHAPE.halo;
    if (shards) {
      const u = shards.uniforms;
      u.uMode.value = PARTICLE_MODE.burst;
      u.uSprite.value = PARTICLE_SPRITE.shard;
      u.uEmit.value = 0;
      u.uRadius.value = Math.max(w, h) / 2;
      u.uGravity.value = 6;
      u.uSize.value = Math.max(0.06, w * 0.08);
      seedParticles(shards, env.rand);
    }

    const turn = new THREE.Quaternion();
    const tilt = new THREE.Quaternion();
    const base = new THREE.Vector3();
    const lift = new THREE.Vector3();
    return {
      update(t) {
        const a = p.in > 0 ? clamp01(t / p.in) : 1;
        const vanishFrom = env.life - p.out;
        const v = p.out > 0 ? clamp01((t - vanishFrom) / p.out) : 0;
        let grow = 1;
        let alpha = 1;
        let dy = p.bob * (0.5 - 0.5 * Math.cos((2 * Math.PI * t) / BOB_PERIOD));
        if (p.appear === 'grow') grow = ease('outBack', a);
        else if (p.appear === 'rise') dy -= (h + p.lift) * (1 - ease('out', a));
        else if (p.appear === 'drop') dy += (h + DROP) * (1 - ease('in', a));
        else if (p.appear === 'fade') alpha = a;
        else grow = 1 + 0.15 * (1 - a);
        if (p.vanish === 'fade') alpha *= 1 - v;
        else if (p.vanish === 'shrink') grow *= 1 - ease('in', v);
        else if (p.vanish === 'sink') dy -= (h + p.lift) * ease('in', v);

        turn.setFromAxisAngle(UP, aimYaw + p.yaw + p.spin * t);
        turn.multiply(tilt.setFromAxisAngle(X, p.tilt));
        base.set(foot.x, foot.y + dy, foot.z);
        lift.set(0, rise * grow, 0).applyQuaternion(turn);
        const o = body.object;
        o.position.copy(base).add(lift);
        o.quaternion.copy(turn).multiply(stand);
        o.scale.copy(scale).multiplyScalar(Math.max(1e-4, grow));
        const u = body.uniforms;
        u.uBreak.value = p.vanish === 'shatter' ? v : 0;
        u.uTime.value = t;
        u.uAlpha.value = alpha;
        const shown = env.host.shownAt(foot.y);
        o.visible = shown && grow > 1e-3;
        if (halo) {
          halo.object.position.copy(base).addScaledVector(UP, (h / 2) * grow);
          halo.uniforms.uSize.value = Math.max(w, h) * 1.6 * p.glow * grow;
          halo.uniforms.uAlpha.value = 0.4 * alpha;
          halo.uniforms.uTime.value = t;
          halo.object.visible = o.visible;
        }
        if (shards) {
          const su = shards.uniforms;
          (su.uOrigin.value as THREE.Vector3).copy(base).addScaledVector(UP, h / 2);
          su.uDur.value = Math.max(p.out, 0.2);
          su.uLife.value = Math.max(p.out, 0.2);
          su.uSpeed.value = (Math.max(w, h) * 1.5) / Math.max(p.out, 0.2);
          su.uT.value = t - vanishFrom;
          su.uTime.value = t;
          shards.object.visible = shown && v > 0;
        }
      },
      release() {
        for (const prim of [body, halo, shards]) if (prim) env.prims.release(prim);
      },
    };
  },
};
