// The caster pulls back, lunges at a target, recoils to its place; at contact a swing trace and a jolt of the struck
// figurine
import * as THREE from 'three';
import type { Place } from '../../../shared/fx/types.ts';
import { ease } from '../ease.ts';
import { RIBBON_TAPER } from '../prims/index.ts';
import type { BlockImpl } from './types.ts';

const UP = new THREE.Vector3(0, 1, 0);
const CASTER: Place = { base: 'caster', part: 'feet', offset: [0, 0, 0] };
/** Longest the swing trace stays, seconds. */
const TRACE = 0.18;
/** Seconds the struck figurine takes to settle after the jolt. */
const KNOCK = 0.25;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export const strike: BlockImpl<'strike'> = {
  create(env, p) {
    const caster = env.figure(CASTER);
    if (!caster) return null;
    const trace = p.swing !== 'none' ? env.prims.ribbon() : null;
    if (trace) {
      env.prims.paint(trace, p.style, p.color, p.color2);
      trace.uniforms.uTaper.value = RIBBON_TAPER.ends;
      trace.uniforms.uWidth.value = 0.15 * caster.height;
    }
    const struck = env.figure(p.to);
    const toFeet: Place = { base: p.to.base, part: 'feet', offset: p.to.offset };
    const hit = p.windup + p.lunge;
    const traceFor = Math.min(TRACE, p.recoil);
    const from = new THREE.Vector3();
    const to = new THREE.Vector3();
    const d = new THREE.Vector3();
    const side = new THREE.Vector3();
    const chest = new THREE.Vector3();

    return {
      update(t) {
        env.place(CASTER, from);
        env.place(toFeet, to);
        d.set(to.x - from.x, 0, to.z - from.z);
        const distance = d.length();
        if (distance > 1e-6) d.divideScalar(distance);
        else d.copy(env.cast.forward);
        const adv = Math.min(p.reach, Math.max(0, distance - caster.radius - (struck ? struck.radius : 0)));

        let along: number;
        let hop = 0;
        if (t < p.windup) along = -p.back * ease('out', t / p.windup);
        else if (t < hit) {
          const u = (t - p.windup) / p.lunge;
          along = -p.back + (p.back + adv) * ease(p.ease, u);
          hop = p.hop * 4 * u * (1 - u);
        } else along = adv * (1 - ease('out', p.recoil > 0 ? (t - hit) / p.recoil : 1));
        const pose = env.pose(caster.token);
        if (pose) pose.offset.addScaledVector(d, along).addScaledVector(UP, hop);

        if (struck && t >= hit) {
          const v = (t - hit) / KNOCK;
          const target = v <= 1 ? env.pose(struck.token) : null;
          if (target) target.offset.addScaledVector(d, p.knock * (1 - v) * Math.exp(-6 * v));
        }

        if (!trace) return;
        const u = traceFor > 0 ? (t - hit) / traceFor : -1;
        const h = caster.height;
        chest.copy(from).addScaledVector(d, along).addScaledVector(UP, 0.55 * h + hop);
        trace.object.visible = u >= 0 && u <= 1 && env.host.shownAt(chest.y);
        if (!trace.object.visible) return;
        const r = Math.max(1, caster.radius * 3);
        side.set(-d.z, 0, d.x);
        const a = trace.uniforms.uA.value as THREE.Vector3;
        const b = trace.uniforms.uB.value as THREE.Vector3;
        const c = trace.uniforms.uC.value as THREE.Vector3;
        if (p.swing === 'arc') {
          a.copy(chest).addScaledVector(side, r * 0.8).addScaledVector(d, r * 0.2);
          b.copy(chest).addScaledVector(d, r * 1.2);
          c.copy(chest).addScaledVector(side, -r * 0.8).addScaledVector(d, r * 0.2);
        } else if (p.swing === 'thrust') {
          a.copy(chest).addScaledVector(d, caster.radius);
          c.copy(chest).addScaledVector(d, caster.radius + r * 1.4);
          b.lerpVectors(a, c, 0.5);
        } else {
          a.copy(chest).addScaledVector(UP, 0.6 * h).addScaledVector(d, r * 0.2);
          b.copy(chest).addScaledVector(UP, 0.5 * h).addScaledVector(d, r * 1.3);
          c.copy(chest).addScaledVector(UP, 0.05 - 0.55 * h - hop).addScaledVector(d, r);
        }
        (trace.uniforms.uWin.value as THREE.Vector2).set(0, clamp01(u / 0.4));
        trace.uniforms.uTime.value = t;
        trace.uniforms.uAlpha.value = 1 - ease('in', u);
      },
      release() {
        if (trace) env.prims.release(trace);
      },
    };
  },
};
