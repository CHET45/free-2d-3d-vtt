// A figurine flares, shudders, is pushed, lifted, squashed, spun or hidden for a moment and returns
import * as THREE from 'three';
import { hash32, mulberry32 } from '../../../shared/rng.ts';
import type { Place } from '../../../shared/fx/types.ts';
import { ease } from '../ease.ts';
import { SPRITE_SHAPE } from '../prims/index.ts';
import type { BlockImpl } from './types.ts';

const UP = new THREE.Vector3(0, 1, 0);
/** Steps of the shudder per second. */
const SHUDDER_HZ = 30;
/** The peak of the envelope, as a part of the duration. */
const PEAK = 0.15;

export const react: BlockImpl<'react'> = {
  create(env, p) {
    const who = env.figure(p.on);
    // the figurine is not on this screen: there is nothing to move
    if (!who || !who.actor) return null;
    const flare = p.flash > 0 ? env.prims.sprite() : null;
    if (flare) {
      env.prims.paint(flare, 'light', p.color, null);
      flare.uniforms.uShape.value = SPRITE_SHAPE.halo;
      flare.uniforms.uSize.value = 1.3 * who.height;
    }
    const feet: Place = { base: p.on.base, part: 'feet', offset: p.on.offset };
    const at = new THREE.Vector3();
    const from = new THREE.Vector3();
    const away = new THREE.Vector3();
    const move = new THREE.Vector3();

    return {
      update(t, k) {
        env.place(feet, at);
        env.place(p.from, from);
        away.set(at.x - from.x, 0, at.z - from.z);
        if (away.lengthSq() > 1e-10) away.normalize();
        else away.copy(env.cast.forward);
        const level = k < PEAK ? k / PEAK : 1 - ease(p.ease, (k - PEAK) / (1 - PEAK));
        move.copy(away).multiplyScalar(p.push * level).addScaledVector(UP, p.lift * level);
        if (p.shake > 0) {
          const rnd = mulberry32(hash32(env.inst.seed, Math.floor(t * SHUDDER_HZ)));
          const amp = p.shake * (1 - k);
          move.addScaledVector(env.cast.right, (rnd() * 2 - 1) * amp).addScaledVector(env.cast.forward, (rnd() * 2 - 1) * amp);
        }
        const pose = env.pose(who.token);
        if (pose) {
          pose.offset.add(move);
          pose.scale.y *= 1 + p.squash * level;
          const wide = 1 - (p.squash * level) / 2;
          pose.scale.x *= wide;
          pose.scale.z *= wide;
          pose.yaw += 2 * Math.PI * p.spin * ease(p.ease, k);
          if (p.hide) pose.visible = false;
        }
        if (flare) {
          flare.object.position.copy(at).add(move).addScaledVector(UP, 0.55 * who.height);
          flare.uniforms.uTime.value = t;
          flare.uniforms.uAlpha.value = p.flash * level;
          flare.object.visible = env.host.shownAt(at.y) && who.actor?.visible !== false;
        }
      },
      release() {
        if (flare) env.prims.release(flare);
      },
    };
  },
};
