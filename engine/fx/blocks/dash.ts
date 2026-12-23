// What a dash leaves behind: a streak, afterimages and two puffs. The caster's travel itself is the runtime's track,
// so this block never moves the figurine.
import * as THREE from 'three';
import type { Place } from '../../../shared/fx/types.ts';
import { PARTICLE_MODE, PARTICLE_SPRITE, RIBBON_TAPER, type Prim } from '../prims/index.ts';
import { particleCount, seedParticles } from './particles.ts';
import type { BlockImpl } from './types.ts';

const UP = new THREE.Vector3(0, 1, 0);
const CASTER: Place = { base: 'caster', part: 'feet', offset: [0, 0, 0] };
const CAPSULE_R = 0.25;
const PUFF = 16;
const PUFF_LIFE = 0.4;
/** The part of a blink during which the figurine is gone (the runtime's track hides it then). */
const GONE: readonly [number, number] = [0.15, 0.85];

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export const dash: BlockImpl<'dash'> = {
  create(env, p) {
    const who = env.figure(CASTER);
    if (!who) return null;
    const trail = p.trail > 0 ? env.prims.ribbon() : null;
    const count = env.quality === 'low' ? Math.min(2, p.ghosts) : p.ghosts;
    const ghosts: Prim[] = [];
    for (let i = 0; i < count; i++) {
      const g = env.prims.mesh('capsule');
      if (g) ghosts.push(g);
    }
    const puffs: Prim[] = [];
    if (p.puff) {
      for (let i = 0; i < 2; i++) {
        const puff = env.prims.particles(particleCount(PUFF, env.quality));
        if (puff) puffs.push(puff);
      }
    }
    const drawn = [trail, ...ghosts, ...puffs].filter((x): x is Prim => x !== null);
    if (drawn.length === 0) return null;
    for (const prim of drawn) env.prims.paint(prim, p.style, p.color, p.color2);

    const { height: h, radius: r } = who;
    const move = env.cast.ev.move;
    const from = new THREE.Vector3();
    const to = new THREE.Vector3();
    if (move) {
      from.set(move.from[0], move.from[1], move.from[2]);
      to.set(move.to[0], move.to[1], move.to[2]);
    } else {
      env.place(CASTER, from);
      to.copy(from);
    }
    const t0 = env.inst.t0;
    const blink = p.mode === 'blink';
    const length = Math.max(from.distanceTo(to), 0.01);

    if (trail) {
      trail.uniforms.uTaper.value = RIBBON_TAPER.tail;
      trail.uniforms.uWidth.value = r * 1.2;
    }
    const wide = (r / CAPSULE_R) * 0.8;
    for (const g of ghosts) {
      g.object.scale.set(wide, h, wide);
      g.uniforms.uOpacity.value = 0.35;
      g.uniforms.uRim.value = 1.4;
    }
    puffs.forEach((puff, i) => {
      const u = puff.uniforms;
      u.uMode.value = PARTICLE_MODE.burst;
      u.uSprite.value = PARTICLE_SPRITE.dot;
      u.uEmit.value = 0;
      u.uDur.value = PUFF_LIFE;
      u.uLife.value = PUFF_LIFE;
      u.uSpeed.value = 2.5;
      u.uGravity.value = -1;
      u.uSize.value = 0.15;
      (u.uOrigin.value as THREE.Vector3).copy(i === 0 ? from : to).addScaledVector(UP, 0.3);
      seedParticles(puff, env.rand);
    });

    /** Where the figurine is drawn at local time `time`: the track of the cast, or still. */
    function along(time: number, out: THREE.Vector3): THREE.Vector3 {
      return move ? (env.cast.casterAt(t0 + time, out) ?? out.copy(to)) : out.copy(from);
    }
    const s0 = new THREE.Vector3();
    const s1 = new THREE.Vector3();
    const s2 = new THREE.Vector3();

    return {
      update(t) {
        const arrived = t >= p.dur;
        const fading = p.ghostFade > 0 ? clamp01((t - p.dur) / p.ghostFade) : arrived ? 1 : 0;
        const shown = env.host.shownAt(from.y) || env.host.shownAt(to.y);
        for (const prim of drawn) prim.uniforms.uTime.value = t;

        if (trail) {
          let alpha: number;
          if (blink) {
            const k = p.dur > 0 ? t / p.dur : 1;
            const gap = (k - GONE[0]) / (GONE[1] - GONE[0]);
            s0.copy(from);
            s2.copy(to);
            s1.lerpVectors(from, to, 0.5);
            alpha = gap > 0 && gap < 1 ? 0.8 * Math.sin(Math.PI * gap) : 0;
          } else {
            const head = Math.min(t, p.dur);
            let tail = Math.max(0, head - p.dur * Math.min(1, p.trail / length));
            tail += (head - tail) * fading;
            along(tail, s0);
            along((tail + head) / 2, s1);
            along(head, s2);
            alpha = head - tail > 1e-6 ? 1 - fading : 0;
          }
          const lift = 0.55 * h;
          const u = trail.uniforms;
          (u.uA.value as THREE.Vector3).copy(s0).addScaledVector(UP, lift);
          (u.uC.value as THREE.Vector3).copy(s2).addScaledVector(UP, lift);
          (u.uB.value as THREE.Vector3).copy(s1).multiplyScalar(2).addScaledVector(s0, -0.5).addScaledVector(s2, -0.5).addScaledVector(UP, lift);
          u.uAlpha.value = alpha;
          trail.object.visible = shown && alpha > 0;
        }

        ghosts.forEach((g, i) => {
          // each afterimage is left where the figurine was at its moment, and they all fade after arrival
          const passed = (p.dur * (i + 1)) / (ghosts.length + 1);
          along(passed, g.object.position);
          g.uniforms.uAlpha.value = 0.45 * (1 - fading);
          g.object.visible = shown && t >= passed && fading < 1;
        });

        puffs.forEach((puff, i) => {
          const age = i === 0 ? t : t - p.dur;
          puff.uniforms.uT.value = age;
          puff.object.visible = shown && age >= 0 && age <= PUFF_LIFE;
        });
      },
      release() {
        for (const prim of drawn) env.prims.release(prim);
      },
    };
  },
};
