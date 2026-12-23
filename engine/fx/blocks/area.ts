// A mark on the ground: the aimed shape where it was aimed, or a circle or ring that follows an anchor
import * as THREE from 'three';
import type { ResolvedArea } from '../../../shared/fx/geometry.ts';
import { ease } from '../ease.ts';
import { DISC_APPEAR, DISC_SHAPE, DISC_VANISH, type Prim } from '../prims/index.ts';
import type { BlockImpl } from './types.ts';

/** Patterns laid around the centre rather than across the shape. */
const POLAR = new Set(['runes', 'flames']);

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Puts a disc on the aimed shape: local +Z is the aim, a sector's apex and a line's start are at the caster. */
function layAim(disc: Prim, area: ResolvedArea): void {
  const u = disc.uniforms;
  const o = disc.object;
  const size = u.uSize.value as THREE.Vector2;
  switch (area.shape) {
    case 'circle':
      u.uShape.value = DISC_SHAPE.circle;
      size.set(area.r, area.r);
      o.position.set(area.c[0], area.c[1], area.c[2]);
      return;
    case 'cone':
      u.uShape.value = DISC_SHAPE.sector;
      size.set(area.len, area.len);
      u.uHalf.value = area.half;
      o.position.set(area.apex[0], area.apex[1], area.apex[2]);
      o.rotation.set(0, Math.atan2(area.dir[0], area.dir[1]), 0);
      return;
    case 'line':
      u.uShape.value = DISC_SHAPE.box;
      size.set(area.w, area.len);
      o.position.set(area.from[0] + (area.dir[0] * area.len) / 2, area.from[1], area.from[2] + (area.dir[1] * area.len) / 2);
      o.rotation.set(0, Math.atan2(area.dir[0], area.dir[1]), 0);
      return;
    case 'rect':
      u.uShape.value = DISC_SHAPE.box;
      size.set(area.w, area.len);
      o.position.set(area.c[0], area.c[1], area.c[2]);
      o.rotation.set(0, Math.atan2(area.dir[0], area.dir[1]), 0);
      return;
  }
}

export const area: BlockImpl<'area'> = {
  create(env, p) {
    const disc = env.prims.disc();
    if (!disc) return null;
    env.prims.paint(disc, p.style, p.color, p.color2);
    const u = disc.uniforms;
    const aimed = p.shape === 'aim' ? env.cast.area : null;
    if (aimed) layAim(disc, aimed);
    else if (p.shape === 'ring') {
      u.uShape.value = DISC_SHAPE.ring;
      u.uInner.value = Math.max(0, p.radius - p.width);
    } else u.uShape.value = DISC_SHAPE.circle;
    if (!aimed) (u.uSize.value as THREE.Vector2).set(p.radius, p.radius);
    u.uEdge.value = p.edge;
    u.uFill.value = p.fill;
    if (p.pattern !== 'plain' && env.quality === 'high') {
      u.uPattern.value = env.prims.pattern(p.pattern);
      u.uPolar.value = POLAR.has(p.pattern) ? 1 : 0;
    }
    const appear = u.uAppear.value as THREE.Vector2;
    const vanish = u.uVanish.value as THREE.Vector2;

    return {
      update(t) {
        if (!aimed) env.place(p.on, disc.object.position);
        const a = p.in > 0 ? clamp01(t / p.in) : 1;
        const v = p.out > 0 ? clamp01((t - (env.life - p.out)) / p.out) : 0;
        appear.set(DISC_APPEAR[p.appear], p.appear === 'fade' ? a : ease('out', a));
        vanish.set(DISC_VANISH[p.vanish], p.vanish === 'shrink' ? 0 : v);
        u.uGrow.value = p.vanish === 'shrink' ? 1 - ease('in', v) : 1;
        u.uSpin.value = p.spin * t;
        u.uPulse.value = p.pulse > 0 ? 1 - 0.35 * (0.5 - 0.5 * Math.cos(2 * Math.PI * p.pulse * t)) : 1;
        u.uTime.value = t;
        u.uAlpha.value = 1;
        disc.object.visible = env.host.shownAt(disc.object.position.y);
      },
      release() {
        env.prims.release(disc);
      },
    };
  },
};
