// A head with a trail flying from one place to another in a fixed time
import * as THREE from 'three';
import { ease } from '../ease.ts';
import { PARTICLE_MODE, PARTICLE_SPRITE, RIBBON_TAPER, SPRITE_SHAPE, type Prim } from '../prims/index.ts';
import { shine } from './light.ts';
import { particleCount, seedParticles } from './particles.ts';
import type { BlockImpl } from './types.ts';

const UP = new THREE.Vector3(0, 1, 0);
/** Samples of the path that measure its length. */
const STEPS = 8;
const SPARK_LIFE = 0.35;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** The control point of the quadratic curve that starts at `start`, ends at `end` and passes through `mid` half way. */
function control(out: THREE.Vector3, start: THREE.Vector3, mid: THREE.Vector3, end: THREE.Vector3): THREE.Vector3 {
  return out.copy(mid).multiplyScalar(2).addScaledVector(start, -0.5).addScaledVector(end, -0.5);
}

/** A ribbon through three points of a curve. */
function through(prim: Prim, start: THREE.Vector3, mid: THREE.Vector3, end: THREE.Vector3): void {
  const u = prim.uniforms;
  (u.uA.value as THREE.Vector3).copy(start);
  (u.uC.value as THREE.Vector3).copy(end);
  control(u.uB.value as THREE.Vector3, start, mid, end);
}

export const projectile: BlockImpl<'projectile'> = {
  create(env, p) {
    const high = env.quality === 'high';
    const head = p.shape === 'orb' ? env.prims.mesh('sphere') : p.shape === 'shard' ? env.prims.mesh('cone') : p.shape === 'none' ? null : env.prims.ribbon();
    const halo = high && p.glow > 0 && p.shape !== 'none' ? env.prims.sprite() : null;
    const trail = p.trail > 0 ? env.prims.ribbon() : null;
    const sparks = p.sparks > 0 ? env.prims.particles(particleCount(p.sparks, env.quality)) : null;
    const lamp = high && p.light ? env.lights.acquire() : null;
    const drawn = [head, halo, trail, sparks].filter((x): x is Prim => x !== null);
    if (drawn.length === 0 && !lamp) return null;
    for (const prim of drawn) env.prims.paint(prim, p.style, p.color, p.color2);

    if (head && p.shape !== 'orb' && p.shape !== 'shard') {
      head.uniforms.uTaper.value = p.shape === 'bolt' ? RIBBON_TAPER.tail : RIBBON_TAPER.ends;
      head.uniforms.uWidth.value = p.size * (p.shape === 'bolt' ? 0.45 : 0.25);
    } else if (head) {
      head.uniforms.uOpacity.value = 0.9;
      head.uniforms.uRim.value = 1.2;
    }
    if (halo) {
      halo.uniforms.uShape.value = SPRITE_SHAPE.halo;
      halo.uniforms.uSize.value = p.size * 2.4 * p.glow;
    }
    if (trail) {
      trail.uniforms.uTaper.value = RIBBON_TAPER.tail;
      trail.uniforms.uWidth.value = p.size * 0.5;
    }
    if (sparks) {
      const u = sparks.uniforms;
      u.uMode.value = PARTICLE_MODE.burst;
      u.uSprite.value = PARTICLE_SPRITE.spark;
      u.uPath.value = 1;
      u.uEmit.value = 1;
      u.uLife.value = SPARK_LIFE;
      u.uDur.value = p.dur + SPARK_LIFE;
      u.uSpeed.value = 1.5;
      u.uGravity.value = 3;
      u.uSize.value = Math.max(0.05, p.size * 0.08);
      u.uStretch.value = 0.5;
      seedParticles(sparks, env.rand);
    }

    const a = env.place(p.from, new THREE.Vector3());
    const b = new THREE.Vector3();
    const scatter = new THREE.Vector3();
    if (p.scatter > 0) {
      const angle = env.rand() * Math.PI * 2;
      const r = p.scatter * Math.sqrt(env.rand());
      scatter.set(Math.cos(angle) * r, 0, Math.sin(angle) * r);
    }
    const side = (env.inst.r + Math.max(0, env.inst.f)) % 2 === 1 ? -1 : 1;
    const across = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const s0 = new THREE.Vector3();
    const s1 = new THREE.Vector3();
    const s2 = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const q = new THREE.Quaternion();

    function at(u: number, out: THREE.Vector3): THREE.Vector3 {
      out.lerpVectors(a, b, ease(p.ease, u));
      out.addScaledVector(UP, p.arc * 4 * u * (1 - u));
      return out.addScaledVector(across, side * p.curve * Math.sin(Math.PI * u));
    }

    function pathLength(): number {
      let len = 0;
      at(0, s0);
      for (let i = 1; i <= STEPS; i++) {
        at(i / STEPS, s1);
        len += s0.distanceTo(s1);
        s0.copy(s1);
      }
      return Math.max(len, 0.001);
    }

    /** Draws the stretch u0..u1 of the path into a ribbon. */
    function span(prim: Prim, u0: number, u1: number): void {
      through(prim, at(u0, s0), at((u0 + u1) / 2, s1), at(u1, s2));
    }

    return {
      update(t) {
        env.place(p.to, b).add(scatter);
        across.set(a.z - b.z, 0, b.x - a.x);
        if (across.lengthSq() < 1e-8) across.copy(env.cast.right);
        else across.normalize();
        const u = p.dur > 0 ? clamp01(t / p.dur) : 1;
        const flying = t <= p.dur;
        const fading = p.fade > 0 ? clamp01((t - p.dur) / p.fade) : flying ? 0 : 1;
        const len = pathLength();
        at(u, pos);
        const shown = env.host.shownAt(pos.y);

        if (head) {
          head.object.visible = flying && shown;
          at(Math.min(1, u + 0.01), s1).sub(at(Math.max(0, u - 0.01), s0));
          tangent.copy(s1.lengthSq() > 1e-10 ? s1.normalize() : env.cast.forward);
          if (p.shape === 'orb') {
            head.object.position.copy(pos);
            head.object.scale.setScalar(p.size / 2);
          } else if (p.shape === 'shard') {
            const length = p.size * 1.5;
            head.object.quaternion.setFromUnitVectors(UP, tangent).premultiply(q.setFromAxisAngle(tangent, p.spin * t));
            head.object.position.copy(pos).addScaledVector(tangent, -length / 2);
            head.object.scale.set(p.size * 0.25, length, p.size * 0.25);
          } else if (p.shape === 'bolt') {
            span(head, Math.max(0, u - Math.min(u, (p.size * 2.5) / len)), u);
          } else {
            const wing = s1.copy(across).applyAxisAngle(tangent, p.spin * t).multiplyScalar(p.size / 2);
            const hu = head.uniforms;
            (hu.uA.value as THREE.Vector3).copy(pos).add(wing);
            (hu.uC.value as THREE.Vector3).copy(pos).sub(wing);
            (hu.uB.value as THREE.Vector3).copy(pos).addScaledVector(tangent, p.size * 0.5);
          }
          head.uniforms.uTime.value = t;
          head.uniforms.uAlpha.value = 1;
        }
        if (halo) {
          halo.object.visible = flying && shown;
          halo.object.position.copy(pos);
          halo.uniforms.uTime.value = t;
          halo.uniforms.uAlpha.value = 0.6;
        }
        if (trail) {
          const behind = Math.min(u, p.trail / len);
          let u0 = u - behind;
          u0 += (u - u0) * fading;
          span(trail, u0, u);
          trail.object.visible = shown && u - u0 > 1e-6;
          trail.uniforms.uTime.value = t;
          trail.uniforms.uAlpha.value = 1 - fading;
        }
        if (sparks) {
          const su = sparks.uniforms;
          (su.uOrigin.value as THREE.Vector3).copy(a);
          (su.uTo.value as THREE.Vector3).copy(b);
          control(su.uCtrl.value as THREE.Vector3, a, at(0.5, s1), b);
          su.uT.value = t;
          su.uTime.value = t;
          sparks.object.visible = shown;
        }
        if (lamp) shine(lamp, pos, p.color, 2.5 * (1 - fading), Math.max(3, p.size * 4), shown);
      },
      release() {
        for (const prim of drawn) env.prims.release(prim);
        if (lamp) env.lights.release(lamp);
      },
    };
  },
};
