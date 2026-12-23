// Where figurines go when several of them enter the scene at one point. Pure: no DOM, no three.js.

import type { Vec3 } from '../../../shared/model.ts';

/** Default distance between the centres of two figurines, metres. */
const GAP = 0.9;
/** Two spots of a ring are exactly one spacing apart on paper and a hair less in floating point. */
const SLACK = 1e-9;

/** The `index`-th spot of the cluster: 0 is the centre, 1 to 6 the first ring, 7 to 18 the second, and so on. */
function spot(index: number, spacing: number): [number, number] {
  if (index === 0) return [0, 0];
  let ring = 1;
  let first = 1;
  while (index >= first + 6 * ring) {
    first += 6 * ring;
    ring++;
  }
  const angle = ((index - first) / (6 * ring)) * Math.PI * 2;
  return [Math.cos(angle) * ring * spacing, Math.sin(angle) * ring * spacing];
}

/**
 * [x, z] offsets for n figurines: one in the centre, then rings of 6, 12, 18 and so on, each ring one `spacing`
 * farther out. No two spots are closer than `spacing`, and a shorter list is the start of a longer one.
 */
export function clusterOffsets(n: number, spacing: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) out.push(spot(i, spacing));
  return out;
}

/**
 * A spot near `home` at least `gap` metres (default 0.9) from every occupied point: home first, then the
 * cluster rings around it. Always a fresh array at the height of `home`.
 */
export function freeSpot(home: Vec3, occupied: Vec3[], gap: number = GAP): Vec3 {
  // one point shuts out at most seven spots that are a gap apart, so this many always hold a free one
  const tries = occupied.length * 7 + 1;
  for (let i = 0; i < tries; i++) {
    const [dx, dz] = spot(i, gap);
    const x = home[0] + dx;
    const z = home[2] + dz;
    if (occupied.every((p) => Math.hypot(p[0] - x, p[1] - home[1], p[2] - z) >= gap - SLACK)) return [x, home[1], z];
  }
  return [home[0], home[1], home[2]];
}
