// The cover of a target from the one who aims at it (D&D 5e: half, three-quarters, total), read off the walls as a hint
// of the aim: the table never adds it to anything («стол ничего не считает»). Pure.
// The target is sampled over the side it shows: three columns across its width (perpendicular to the line of the aim)
// at four heights. Each origin is tried and the best one counts, as an attacker picks the corner of his square in the
// rules: the middle of the eyes and the two shoulders of a figurine, or one point. A grade by the share of the samples
// behind a wall: under a half nothing, a half or more half cover, three quarters or more three-quarters cover, all of
// them total cover.

import type { Vec3 } from '../model.ts';
import { t } from '../i18n.ts';

export type Cover = 'none' | 'half' | 'three' | 'full';

/** A figurine: its feet, the radius of its base and its height, metres; a point when `r` and `h` are 0. */
export interface CoverBody { feet: Vec3; r: number; h: number }

const HEIGHTS = [0.2, 0.45, 0.7, 0.92];
const ACROSS = [-0.8, 0, 0.8];
/** The eyes of a figurine, as a share of its height. */
const EYES = 0.88;

/** The unit vector across the line from a to b on the floor; +X when they stand on one spot. */
function across(a: Vec3, b: Vec3): [number, number] {
  const dx = b[0] - a[0], dz = b[2] - a[2];
  const l = Math.hypot(dx, dz);
  return l > 1e-9 ? [-dz / l, dx / l] : [1, 0];
}

/** `clear(a, b)`: is the segment a→b clear of every wall. `from`: a figurine, or a point (an area's middle). */
export function coverOf(clear: (a: Vec3, b: Vec3) => boolean, from: CoverBody, target: CoverBody): Cover {
  const [sx, sz] = across(from.feet, target.feet);
  const origins: Vec3[] = [];
  const eye = from.feet[1] + from.h * EYES;
  for (const k of from.r > 0 ? [0, -0.8, 0.8] : [0]) origins.push([from.feet[0] + sx * from.r * k, eye, from.feet[2] + sz * from.r * k]);
  const samples: Vec3[] = [];
  for (const hk of HEIGHTS) {
    for (const ak of target.r > 0 ? ACROSS : [0]) {
      samples.push([target.feet[0] + sx * target.r * ak, target.feet[1] + Math.max(0.05, target.h * hk), target.feet[2] + sz * target.r * ak]);
    }
  }
  let best = 1;
  for (const o of origins) {
    let blocked = 0;
    for (const s of samples) if (!clear(o, s)) blocked++;
    best = Math.min(best, blocked / samples.length);
    if (best === 0) break;
  }
  if (best >= 1) return 'full';
  if (best >= 0.75) return 'three';
  if (best >= 0.5) return 'half';
  return 'none';
}

/** The words over a target; null for no cover. */
export function coverLabel(c: Cover): string | null {
  if (c === 'half') return t('укрытие ½ · +2 к Защите');
  if (c === 'three') return t('укрытие ¾ · +5 к Защите');
  if (c === 'full') return t('полное укрытие');
  return null;
}
