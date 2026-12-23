// Sizing a zone while it is placed: press at its centre and pull. A circle takes the radius, a rectangle its length
// and width; a plain click keeps the size the item was made with.

import { LIMITS } from '../../../shared/limits.ts';
import type { Vec3, ZoneArea } from '../../../shared/model.ts';
import type { DragEnd, Gesture, Pointer } from '../../input-core.ts';

const mm = (n: number): number => Math.round(n * 1000) / 1000 + 0;
const size = (n: number): number => mm(Math.min(LIMITS.zoneSize[1], Math.max(LIMITS.zoneSize[0], n)));

/** Only a circle and a rectangle have a size that one pull can give. */
export function sizable(area: ZoneArea): boolean {
  return area.shape === 'circle' || area.shape === 'rect';
}

/**
 * The area a pull from `centre` to `point` gives, in the frame of a zone turned by `ry`: the distance for a circle,
 * twice the offset across and along the front for a rectangle, each within LIMITS.zoneSize. Other shapes stay.
 */
export function sizedArea(area: ZoneArea, centre: Vec3, point: Vec3, ry: number): ZoneArea {
  const dx = point[0] - centre[0];
  const dz = point[2] - centre[2];
  if (area.shape === 'circle') return { shape: 'circle', r: size(Math.hypot(dx, dz)) };
  if (area.shape !== 'rect') return area;
  // the object frame: +X across, +Z along the front, turned by ry about +Y
  const across = dx * Math.cos(ry) - dz * Math.sin(ry);
  const along = dx * Math.sin(ry) + dz * Math.cos(ry);
  return { shape: 'rect', len: size(2 * Math.abs(along)), w: size(2 * Math.abs(across)) };
}

export interface SizeOptions {
  centre: Vec3;
  /** The size the item was made with. */
  area: ZoneArea;
  ry(): number;
  /** The ground under a screen point, or null. */
  ground(x: number, y: number): Vec3 | null;
  /** The ghost takes this size. */
  show(area: ZoneArea): void;
  /** `area`: what to place, the item's own size after a tap; null: nothing (cancelled). `shift`: keep placing. */
  done(area: ZoneArea | null, shift: boolean): void;
}

/** The drag of the press and pull. */
export function sizeGesture(o: SizeOptions): Gesture {
  let area = o.area;
  return {
    cursor: 'crosshair',
    move(p: Pointer) {
      const at = o.ground(p.x, p.y);
      if (!at) return;
      area = sizedArea(o.area, o.centre, at, o.ry());
      o.show(area);
    },
    end(p: Pointer, how: DragEnd) {
      if (how === 'cancel') o.done(null, false);
      else o.done(how === 'tap' ? o.area : area, p.shift);
    },
  };
}
