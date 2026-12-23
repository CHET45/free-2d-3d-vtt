import type * as THREE from 'three';
import type { AppContext } from '../app';
import type { Keys } from './protocol';

const ease = (t: number) => t * t * (3 - 2 * t);

/** Value of the keyframes at server time `now`. */
export function valueAt(keys: Keys, now: number): number {
  if (!keys.length) return 0;
  if (now <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1] = keys[i];
    if (now < t1) {
      const [t0, v0] = keys[i - 1];
      return v0 + (v1 - v0) * ease((now - t0) / Math.max(1, t1 - t0));
    }
  }
  return keys[keys.length - 1][1];
}

interface Live {
  obj: THREE.Object3D;
  height: number;
  keys: Keys;
  value: number;
}

export interface PropAnimator {
  /** Attach an object built at its raised position; it then follows the keyframes. */
  add(id: string, obj: THREE.Object3D, height: number, keys: Keys): void;
  setKeys(id: string, keys: Keys): void;
  remove(id: string): THREE.Object3D | null;
  has(id: string): boolean;
  /** Current value 0…1, or 0 for an unknown prop. */
  value(id: string): number;
}

/** Moves props along their keyframes in server time; `now` returns the server clock. */
export function createPropAnimator(ctx: AppContext, now: () => number): PropAnimator {
  const live = new Map<string, Live>();
  let running = false;

  const apply = (p: Live, force = false) => {
    const v = valueAt(p.keys, now());
    if (!force && Math.abs(v - p.value) < 1e-4) return false;
    p.value = v;
    p.obj.position.y = (v - 1) * p.height;
    p.obj.visible = v > 0.002;
    return true;
  };
  const busy = (p: Live) => now() < p.keys[p.keys.length - 1][0] + 50;
  const loop = () => {
    let moved = false;
    let pending = false;
    for (const p of live.values()) {
      moved = apply(p) || moved;
      pending = pending || busy(p);
    }
    if (moved) ctx.markDirty();
    if (pending) requestAnimationFrame(loop);
    else running = false;
  };
  const wake = () => {
    if (running) return;
    running = true;
    requestAnimationFrame(loop);
  };

  return {
    add(id, obj, height, keys) {
      const p: Live = { obj, height, keys, value: -1 };
      live.set(id, p);
      apply(p, true);
      ctx.markDirty();
      wake();
    },
    setKeys(id, keys) {
      const p = live.get(id);
      if (!p) return;
      p.keys = keys;
      wake();
    },
    remove(id) {
      const p = live.get(id);
      live.delete(id);
      return p?.obj ?? null;
    },
    has: (id) => live.has(id),
    value: (id) => {
      const p = live.get(id);
      return p ? valueAt(p.keys, now()) : 0;
    },
  };
}
