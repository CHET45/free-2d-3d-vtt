// One cast, resolved once into world terms: everything here is a pure function of the event, so that every screen
// puts the same thing in the same place.
import * as THREE from 'three';
import type { Timeline } from '../../shared/fx/compile.ts';
import { aimDir, pointInArea, resolveArea, type ResolvedArea } from '../../shared/fx/geometry.ts';
import type { Vec3 } from '../../shared/model.ts';
import type { CastEvent, CastFigure } from '../../shared/protocol.ts';
import { hash32, mulberry32 } from '../../shared/rng.ts';
import { ease } from './ease.ts';

export interface CastContext {
  ev: CastEvent;
  timeline: Timeline;
  /** ev.targets followed by ev.gm.hidden. */
  targets: CastFigure[];
  /** The aimed shape in the world; null when the ability has no area. */
  area: ResolvedArea | null;
  point: THREE.Vector3;
  /** Aim frame: unit vectors on the ground. forward: caster -> point (the caster's facing for kind self). right = forward x up. */
  forward: THREE.Vector3;
  right: THREE.Vector3;
  /** Where a relocating caster is drawn at fx time T. Null when the cast does not move it. */
  casterAt(T: number, out: THREE.Vector3): THREE.Vector3 | null;
  /** Seeded random point number r inside the aimed shape: the same point for every block of the cast. */
  areaPoint(r: number, out: THREE.Vector3): THREE.Vector3;
  /** Point number r of `repeats` on the ground between the caster and the point: fraction (r + 1) / repeats. */
  pathPoint(r: number, repeats: number, out: THREE.Vector3): THREE.Vector3;
}

/** Salt of the area points, so they differ from every other use of the cast's seed. */
const AREA_SALT = 0xa7ea;

const setVec = (out: THREE.Vector3, v: Vec3): THREE.Vector3 => out.set(v[0], v[1], v[2]);

export function createCastContext(ev: CastEvent, timeline: Timeline): CastContext {
  const ry = ev.face ?? ev.caster.ry;
  const [fx, fz] = ev.kind === 'self' ? [Math.sin(ry), Math.cos(ry)] : aimDir(ev.caster.p, ev.point, ry);
  const forward = new THREE.Vector3(fx, 0, fz);
  const right = new THREE.Vector3(-fz, 0, fx);
  const area = ev.area ? resolveArea({ kind: ev.kind, area: ev.area }, ev.caster.p, ev.point, ry) : null;
  const point = setVec(new THREE.Vector3(), ev.point);
  const targets = ev.gm ? [...ev.targets, ...ev.gm.hidden] : ev.targets.slice();
  // The anchors of following instances ask for the same area point every frame.
  const areaPoints = new Map<number, Vec3>();
  const track = timeline.track;
  const move = ev.move;

  return {
    ev,
    timeline,
    targets,
    area,
    point,
    forward,
    right,
    casterAt(T, out) {
      if (!move || !track) return null;
      if (T <= track.t0) return setVec(out, move.from);
      if (T >= track.t1) return setVec(out, move.to);
      const k = (T - track.t0) / (track.t1 - track.t0);
      if (track.mode === 'blink') return setVec(out, k < 0.5 ? move.from : move.to);
      const e = ease(track.ease, k);
      const [a, b] = [move.from, move.to];
      return out.set(a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e + track.arc * 4 * k * (1 - k), a[2] + (b[2] - a[2]) * e);
    },
    areaPoint(r, out) {
      if (!area) return out.copy(point);
      let p = areaPoints.get(r);
      if (!p) {
        p = pointInArea(area, mulberry32(hash32(ev.seed, AREA_SALT, r)));
        areaPoints.set(r, p);
      }
      return setVec(out, p);
    },
    pathPoint(r, repeats, out) {
      const f = Math.min(1, (r + 1) / Math.max(1, repeats));
      const a = ev.caster.p;
      const b = ev.point;
      return out.set(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f);
    },
  };
}
