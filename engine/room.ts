import * as THREE from 'three';
import { Kit, StaticBatch } from './core/kit.ts';
import { builderPieces, type SceneBuilder } from './scene.ts';
import type { RoomFloor, RoomSide } from './scene-pieces.ts';
import { t } from '../shared/i18n.ts';

export interface Opening {
  /** Index of the wall: the side from outline[i] to outline[i + 1]. */
  wall: number;
  /** Distance of the opening's centre from the start of that side, metres. */
  at: number;
  width: number;
  /** Top of the opening; a window starts at `sill`. */
  height: number;
  sill?: number;
}

export interface RoomDef {
  /** Floor outline [x, z] in local metres, either winding. */
  outline: Array<[number, number]>;
  level?: string;
  /** Floor height (local y) the walls stand on. Default: the level's y. */
  y?: number;
  height: number;
  /** Below this height walls always show; above it they hide when the camera looks through them. */
  cut?: number;
  thickness?: number;
  openings?: Opening[];
  /** Outer face, inner face, trim (base, cap, door frames). */
  outer: THREE.Material;
  inner?: THREE.Material;
  trim?: THREE.Material;
  /** Floor slab under the whole outline. */
  floor?: THREE.Material;
  /** Flat ceiling at the wall top, shown only from outside (with the roof). */
  ceiling?: THREE.Material;
  /**
   * Key of the room among the pieces: its sides are `<id>-wall-<i>`, its floor `<id>-floor`. At most 31 characters, so that
   * every key made from it passes `isId`. The only room of a scene may leave it out and is 'room'. A scene that builds a
   * second room while any of its rooms has no `id` throws: keys taken from the order of the calls would move to another
   * room when a call is added before them.
   */
  id?: string;
  /** What players call a side of it. Default «Стена»; the floor is «Пол». */
  name?: string;
  /** Its walls, frames, floor and ceiling block sight for the fog of war. Default true. */
  sight?: boolean;
}

const FLOOR_DEPTH = 0.3;
// `|| 0`: a rounded small negative would be -0, which a stored frame never holds
const round = (v: number, digits: number) => Number(v.toFixed(digits)) || 0;

function solidSpans(length: number, cuts: Array<[number, number]>): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let s = 0;
  for (const [a, b] of [...cuts].sort((p, q) => p[0] - q[0])) {
    if (a > s) spans.push([s, a]);
    s = Math.max(s, b);
  }
  if (s < length) spans.push([s, length]);
  return spans;
}

/** Flat slab from an [x, z] outline: top face at y = 0, `depth` thick. */
export function slab(outline: Array<[number, number]>, depth: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, -depth, 0);
  return g;
}

export interface Room {
  /** Centre of the outline at floor height, local coordinates. */
  center: THREE.Vector3;
  /**
   * Upper part of each wall, by side index. Add signs, lamps or pictures here (local coordinates)
   * and they hide together with the wall when the camera looks through it.
   */
  walls: THREE.Group[];
}

/**
 * Walls around an outline, with doors and windows, a cutaway upper band per wall and an
 * optional floor and ceiling.
 */
export function room(b: SceneBuilder, r: RoomDef): Room {
  const level = b.levels.find((l) => l.id === r.level) ?? b.levels[0];
  const y0 = r.y ?? level.y;
  const thick = r.thickness ?? 0.25;
  const cut = Math.min(r.cut ?? 1.2, r.height);
  const inner = r.inner ?? r.outer;
  const trim = r.trim ?? r.outer;
  const low = b.kit(level.id);
  const pts = r.outline;
  const reg = builderPieces(b);
  const id = reg ? reg.room(r.id) : r.id ?? 'room';
  const sideKey = (i: number) => `${id}-wall-${i}`;
  const floorKey = `${id}-floor`;
  // Positive signed area (x right, z towards the viewer) means the inside lies to the right of each side
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    area += x0 * z1 - x1 * z0;
  }
  const flip = area < 0;
  const sides: RoomSide[] = [];
  let floor: RoomFloor | null = null;
  // room() may be called inside b.object: the object keeps its tag for the calls after it
  const outerTag = low.tag;
  const outerSight = low.sight;
  const sight = r.sight ?? true;
  low.sight = sight;

  if (r.floor) {
    reg?.add(floorKey, { def: null, kind: 'floor', level: level.id });
    low.tag = floorKey;
    const g = slab(pts, FLOOR_DEPTH);
    low.add(g, r.floor, 0, y0, 0);
    g.dispose();
    floor = {
      key: floorKey, name: t('Пол'), level: level.id, y: b.toWorld(0, y0, 0).y,
      outline: pts.map(([x, z]) => [x, z]), depth: FLOOR_DEPTH, material: r.floor,
    };
  }
  if (r.ceiling) {
    const g = slab(pts, 0.2);
    b.roof.sighted((k) => k.add(g, r.ceiling!, 0, y0 + r.height + 0.2, 0), sight);
    g.dispose();
  }

  const walls: THREE.Group[] = [];
  pts.forEach((a, i) => {
    const c = pts[(i + 1) % pts.length];
    const [ax, az] = flip ? c : a;
    const [cx, cz] = flip ? a : c;
    const dx = cx - ax;
    const dz = cz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) {
      walls.push(new THREE.Group());
      return;
    }
    const ry = Math.atan2(-dz / len, dx / len);
    const holes = (r.openings ?? [])
      .filter((o) => o.wall === i)
      .map((o) => {
        const at = flip ? len - o.at : o.at;
        return { s0: at - o.width / 2, s1: at + o.width / 2, sill: o.sill ?? 0, top: o.height };
      });
    const key = sideKey(i);
    reg?.add(key, { def: null, kind: 'wall', level: level.id });
    const batch = new StaticBatch();
    const up = new Kit(batch);
    up.sight = sight;
    low.tag = up.tag = key;
    low.push(ax, y0, az, ry);
    up.push(ax, y0, az, ry);

    // Lower band: always shown, it is the cut line of the diorama
    const lowCuts = holes.filter((h) => h.sill < cut).map((h) => [h.s0, h.s1] as [number, number]);
    for (const [s0, s1] of solidSpans(len, lowCuts)) {
      low.span(s0, 0, -thick, s1, cut, 0, r.outer);
      low.span(s0, 0, 0, s1, cut, 0.02, inner);
      low.span(s0, 0, 0, s1, 0.1, 0.04, trim);
      low.span(s0 - 0.01, cut - 0.02, -thick - 0.02, s1 + 0.01, cut + 0.04, 0.05, trim);
    }
    for (const h of holes) {
      if (h.sill > 0 && h.sill <= cut) low.span(h.s0, 0, -thick, h.s1, h.sill, 0.02, r.outer);
      if (h.sill > cut) low.span(h.s0, 0, -thick, h.s1, cut, 0.02, r.outer);
    }
    // Upper band: hides when the camera is outside this wall
    const upCuts = holes.filter((h) => h.top > cut).map((h) => [h.s0, h.s1] as [number, number]);
    for (const [s0, s1] of solidSpans(len, upCuts)) {
      up.span(s0, cut + 0.04, -thick, s1, r.height, 0, r.outer);
      up.span(s0, cut + 0.04, 0, s1, r.height, 0.02, inner);
    }
    holes.forEach((h, n) => {
      if (h.top < r.height) {
        up.span(h.s0, Math.max(h.top, cut + 0.04), -thick, h.s1, r.height, 0, r.outer);
        up.span(h.s0, Math.max(h.top, cut + 0.04), 0, h.s1, r.height, 0.02, inner);
      }
      if (h.sill > cut + 0.04) up.span(h.s0, cut + 0.04, -thick, h.s1, h.sill, 0.02, r.outer);
      // Frame: under a tag of its own, so that it can be hidden alone
      low.tag = up.tag = `${key}#f${n}`;
      const k = h.top > cut ? up : low;
      k.span(h.s0 - 0.1, h.top, -thick - 0.04, h.s1 + 0.1, h.top + 0.12, 0.06, trim);
      for (const [x0, x1] of [[h.s0 - 0.1, h.s0], [h.s1, h.s1 + 0.1]]) {
        if (h.sill < cut) low.span(x0, h.sill, -thick - 0.04, x1, Math.min(cut, h.top), 0.06, trim);
        if (h.top > cut) up.span(x0, Math.max(cut, h.sill), -thick - 0.04, x1, h.top, 0.06, trim);
      }
      if (h.sill > 0) k.span(h.s0 - 0.06, h.sill - 0.06, -thick - 0.08, h.s1 + 0.06, h.sill, 0.06, trim);
      low.tag = up.tag = key;
    });
    up.span(0, r.height - 0.12, 0, len, r.height, 0.08, trim);

    low.pop();
    up.pop();
    const upper = batch.build(`wall-${i}`);
    reg?.built.batches.push({ level: level.id, parts: batch.parts });
    b.level(level.id).add(upper);
    walls.push(upper);
    const inward = new THREE.Vector3(-dz / len, 0, dx / len);
    b.wall({ upper, point: [ax, y0, az], outward: [-inward.x, 0, -inward.z] });
    sides.push({
      key, name: r.name ?? t('Стена'), level: level.id,
      frame: [round(ax, 2), round(az, 2), round(ry, 3)],
      origin: b.toWorld(ax, y0, az), ry, len, height: r.height, cut, t: thick,
      openings: holes.map((h) => ({ ...h })),
      outer: r.outer, inner, trim, upper,
    });
  });
  low.tag = outerTag;
  low.sight = outerSight;
  reg?.built.rooms.push({ id, sides, floor });

  const center = new THREE.Vector3();
  for (const [x, z] of pts) center.add(new THREE.Vector3(x, y0, z));
  return { center: center.divideScalar(pts.length), walls };
}
