// A crescent cut drawn in the air or on the ground, with a short afterglow
import * as THREE from 'three';
import { RIBBON_TAPER, SPRITE_SHAPE } from '../prims/index.ts';
import type { BlockImpl } from './types.ts';

const UP = new THREE.Vector3(0, 1, 0);
/** Part of the duration the cut takes to be drawn from end to end. */
const SWEEP = 0.4;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export const slash: BlockImpl<'slash'> = {
  create(env, p) {
    const cut = env.prims.ribbon();
    if (!cut) return null;
    const halo = env.quality === 'high' && p.glow > 0 ? env.prims.sprite() : null;
    env.prims.paint(cut, p.style, p.color, p.color2);
    const u = cut.uniforms;
    u.uTaper.value = RIBBON_TAPER.ends;
    u.uWidth.value = p.width;
    if (halo) {
      env.prims.paint(halo, p.style, p.color, p.color2);
      halo.uniforms.uShape.value = SPRITE_SHAPE.halo;
      halo.uniforms.uSize.value = p.length * 0.5 * p.glow;
    }

    const centre = env.place(p.on, new THREE.Vector3());
    if (p.spread > 0) {
      const angle = env.rand() * Math.PI * 2;
      const r = p.spread * Math.sqrt(env.rand());
      centre.x += Math.cos(angle) * r;
      centre.z += Math.sin(angle) * r;
    }
    const roll = p.angle + (env.rand() * 2 - 1) * p.randomAngle;
    const [cos, sin] = [Math.cos(roll), Math.sin(roll)];
    const across = new THREE.Vector3();
    const upward = new THREE.Vector3();
    const along = new THREE.Vector3();
    const bulge = new THREE.Vector3();
    const { forward, right } = env.cast;

    return {
      update(t) {
        // the plane of the cut: two axes, rolled by the angle inside it
        if (p.facing === 'camera') {
          const e = env.host.camera.matrixWorld.elements;
          across.set(e[0], e[1], e[2]).normalize();
          upward.set(e[4], e[5], e[6]).normalize();
          u.uFacing.value = 0;
        } else {
          across.copy(right);
          upward.copy(p.facing === 'aim' ? UP : forward);
          u.uFacing.value = 1;
          (u.uNormal.value as THREE.Vector3).copy(p.facing === 'aim' ? forward : UP);
        }
        along.copy(across).multiplyScalar(cos).addScaledVector(upward, sin);
        bulge.copy(across).multiplyScalar(-sin).addScaledVector(upward, cos);
        (u.uA.value as THREE.Vector3).copy(centre).addScaledVector(along, -p.length / 2);
        (u.uC.value as THREE.Vector3).copy(centre).addScaledVector(along, p.length / 2);
        (u.uB.value as THREE.Vector3).copy(centre).addScaledVector(bulge, (p.curve * p.length) / 2);
        const drawn = env.life > 0 ? clamp01(t / (SWEEP * env.life)) : 1;
        (u.uWin.value as THREE.Vector2).set(0, drawn);
        const alpha = p.out > 0 ? clamp01((env.life - t) / p.out) : 1;
        const shown = env.host.shownAt(centre.y);
        u.uTime.value = t;
        u.uAlpha.value = alpha;
        cut.object.visible = shown && drawn > 0;
        if (halo) {
          halo.object.position.copy(centre);
          halo.uniforms.uTime.value = t;
          halo.uniforms.uAlpha.value = 0.5 * alpha * drawn;
          halo.object.visible = shown;
        }
      },
      release() {
        env.prims.release(cut);
        if (halo) env.prims.release(halo);
      },
    };
  },
};
