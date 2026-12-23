// Where a rig is on a path, as its frame says it: the feet `metres` along the segments, the normal of the segment it is
// on (not the blended one a plain figurine tilts by: the rig turns between surfaces itself), the facing of the piece it
// walks laid into that surface, and the travel with the rest of the segment, the start of the next and the grips. The
// token layer feeds it the metres of `placeOnPath`, so every page puts the rig at the same place at the same moment. Pure: no three, no DOM.

import type { PathSeg, Vec3 } from '../../../shared/model.ts';
import type { RigTravel } from './rig-contract.ts';

export interface RigPlace { feet: Vec3; up: Vec3; forward: Vec3; travel: RigTravel | null; done: boolean }

const dist = (a: Readonly<Vec3>, b: Readonly<Vec3>) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
const same = (a: Readonly<Vec3>, b: Readonly<Vec3>) => dist(a, b) < 1e-6;
const copy = (v: Readonly<Vec3>): Vec3 => [v[0], v[1], v[2]];

function segmentLength(s: PathSeg): number {
  let len = 0;
  for (let i = 1; i < s.points.length; i++) len += dist(s.points[i - 1], s.points[i]);
  return len;
}

/** The direction a → b laid into the plane of `up`; null when it has no part in that plane. */
function facing(a: Readonly<Vec3>, b: Readonly<Vec3>, up: Readonly<Vec3>): Vec3 | null {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const k = d[0] * up[0] + d[1] * up[1] + d[2] * up[2];
  const f: Vec3 = [d[0] - up[0] * k, d[1] - up[1] * k, d[2] - up[2] * k];
  const len = Math.hypot(f[0], f[1], f[2]);
  if (len < 1e-6 * Math.max(1, Math.hypot(d[0], d[1], d[2]))) return null;
  return [f[0] / len, f[1] / len, f[2] / len];
}

/**
 * The rig `metres` along `segs` at `speed` m/s. Past the end it stands at the last point and travel is null (`done`).
 * `forward` keeps the last facing that had a part in the surface where the travel has none (a drop, a rise to a hold).
 */
export function playRigPath(segs: readonly PathSeg[], metres: number, speed: number): RigPlace {
  let forward: Vec3 = [0, 0, 1];
  let before = 0;
  const m = Math.max(0, metres);
  for (let si = 0; si < segs.length; si++) {
    const seg = segs[si];
    const len = segmentLength(seg);
    const last = si === segs.length - 1;
    if (m >= before + len && !last) {
      for (let i = 1; i < seg.points.length; i++) forward = facing(seg.points[i - 1], seg.points[i], seg.up) ?? forward;
      before += len;
      continue;
    }
    const within = Math.min(m - before, len);
    let walked = 0;
    for (let i = 1; i < seg.points.length; i++) {
      const a = seg.points[i - 1];
      const b = seg.points[i];
      const d = dist(a, b);
      const f = facing(a, b, seg.up);
      if (within > walked + d && i < seg.points.length - 1) {
        forward = f ?? forward;
        walked += d;
        continue;
      }
      forward = f ?? facing([0, 0, 0], forward, seg.up) ?? [1, 0, 0];
      if (last && m >= before + len) return { feet: copy(seg.points[seg.points.length - 1]), up: copy(seg.up), forward, travel: null, done: true };
      const t = d > 0 ? Math.min(1, (within - walked) / d) : 1;
      const feet: Vec3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      const ahead = seg.points.slice(i).map(copy);
      const next = segs[si + 1] ?? null;
      if (next) {
        if (!same(next.points[0], seg.points[seg.points.length - 1])) ahead.push(copy(next.points[0]));
        if (next.points.length > 1) ahead.push(copy(next.points[1]));
      }
      const all = seg.holds ?? [];
      // a swing holds the grips of its current link, from and to; a climb may give the edges a hand takes
      const holds = (seg.kind === 'swing' ? [a, b].filter((p) => all.some((h) => same(h, p))) : all).map(copy);
      return {
        feet,
        up: copy(seg.up),
        forward,
        done: false,
        travel: {
          kind: seg.kind, progress: len > 0 ? within / len : 1, distance: within, speed, ahead,
          nextKind: next ? next.kind : null, nextUp: next ? copy(next.up) : null, holds,
        },
      };
    }
  }
  const end = segs[segs.length - 1];
  return { feet: end ? copy(end.points[end.points.length - 1]) : [0, 0, 0], up: end ? copy(end.up) : [0, 1, 0], forward, travel: null, done: true };
}
