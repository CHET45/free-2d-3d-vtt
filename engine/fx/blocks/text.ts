// A short word that pops over a figurine or a place, drawn on the overlay at the projected anchor
import * as THREE from 'three';
import { hash32, mulberry32 } from '../../../shared/rng.ts';
import { ease } from '../ease.ts';
import type { BlockImpl } from './types.ts';

const FONT = '"Arial Black", Impact, "Segoe UI", system-ui, sans-serif';
const OUTLINE = '#0a0a0c';
/** The last part of the life during which the word fades. */
const FADE = 0.3;
const POP = 0.18;
const STAMP = 0.2;
const SHAKE_HZ = 30;
const SHAKE_PX = 2;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

function popScale(t: number): number {
  const u = t / POP;
  if (u >= 1) return 1;
  return u < 0.6 ? 0.6 + (1.15 - 0.6) * (u / 0.6) : 1.15 + (1 - 1.15) * ((u - 0.6) / 0.4);
}

export const text: BlockImpl<'text'> = {
  create(env, p) {
    const at = new THREE.Vector3();
    const spot = new THREE.Vector3();
    const size = 20 * p.size;
    return {
      update(t, k) {
        env.place(p.on, at);
        const [x, y, z] = [at.x, at.y + p.rise * k, at.z];
        const alpha = k > 1 - FADE ? clamp01((1 - k) / FADE) : 1;
        let scale = 1;
        let dx = 0;
        let dy = 0;
        if (p.look === 'pop') scale = popScale(t);
        else if (p.look === 'stamp') scale = 2 - ease('outExpo', clamp01(t / STAMP));
        else if (p.look === 'shake') {
          const rnd = mulberry32(hash32(env.inst.seed, Math.floor(t * SHAKE_HZ)));
          dx = (rnd() * 2 - 1) * SHAKE_PX;
          dy = (rnd() * 2 - 1) * SHAKE_PX;
        }
        env.screen.draw((g) => {
          const s = env.screen.project(spot.set(x, y, z));
          if (!s) return;
          g.font = `700 ${size}px ${FONT}`;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.lineJoin = 'round';
          g.translate(s.x + dx, s.y + dy);
          g.scale(scale, scale);
          g.globalAlpha = alpha;
          g.lineWidth = 3;
          g.strokeStyle = OUTLINE;
          g.strokeText(p.text, 0, 0);
          g.fillStyle = p.color;
          g.fillText(p.text, 0, 0);
        });
      },
      release() {},
    };
  },
};
