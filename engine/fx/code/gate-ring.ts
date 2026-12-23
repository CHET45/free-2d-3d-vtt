// The worked example of a code effect: gate frames rise from the ground in a ring and sink back at the end.
import * as THREE from 'three';
import { ease } from '../ease.ts';
import type { CodeFx } from './api.ts';

/** Seconds between two gates starting to rise, and the time they take to sink at the end. */
const STAGGER = 0.08;
const SINK = 0.8;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Two posts and a lintel as one geometry, feet at y = 0. */
function gateGeometry(height: number): THREE.BufferGeometry {
  const w = height * 0.8;
  const t = height * 0.07;
  const box = (sx: number, sy: number, sz: number, x: number, y: number): THREE.BufferGeometry =>
    new THREE.BoxGeometry(sx, sy, sz).translate(x, y, 0).toNonIndexed();
  const parts = [box(t, height, t, -w / 2, height / 2), box(t, height, t, w / 2, height / 2), box(w * 1.25, t, t * 1.2, 0, height * 0.92)];
  const merged = new THREE.BufferGeometry();
  for (const name of ['position', 'normal'] as const) {
    const data = parts.flatMap((g) => Array.from(g.getAttribute(name).array));
    merged.setAttribute(name, new THREE.Float32BufferAttribute(data, 3));
  }
  for (const g of parts) g.dispose();
  return merged;
}

export const gateRing: CodeFx<'gate-ring'> = {
  create(env, p) {
    // resolved once: the ring stays where it was raised
    const centre = env.place(p.on, new THREE.Vector3());
    const geometry = env.own(gateGeometry(p.height));
    const material = env.own(new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.8 }));
    const gates = new THREE.InstancedMesh(geometry, material, p.count);
    gates.frustumCulled = false;
    env.root.add(gates);
    const m = new THREE.Matrix4();
    return {
      update(t) {
        const sink = clamp01((env.life - t) / SINK);
        for (let i = 0; i < p.count; i++) {
          const a = (i / p.count) * Math.PI * 2;
          const up = ease('outBack', clamp01((t - i * STAGGER) / p.rise)) * sink;
          m.makeRotationY(Math.PI / 2 - a);
          m.setPosition(centre.x + Math.cos(a) * p.radius, centre.y + (up - 1) * p.height, centre.z + Math.sin(a) * p.radius);
          gates.setMatrixAt(i, m);
        }
        gates.instanceMatrix.needsUpdate = true;
        gates.visible = env.host.shownAt(centre.y);
      },
    };
  },
};
