// Which figurine is under a screen point. A figurine is the line from its feet to its top as the screen
// shows it, as thick as its footprint, plus the rectangle of its plate. A body is picked where it is seen: `depthAt`
// says how far the first surface drawn under a point is, and a floor or a wall before the figurine takes it out of
// reach there. A plate is drawn over everything, so a click on it picks whatever stands before its figurine.
// `depthAt` costs a ray through the scene: it is asked only of a figurine the pointer is at, once or twice.
// Pure: three.js only as a type.

import type * as THREE from 'three';
import type { Id } from '../../../shared/model.ts';
import { segmentDistance } from './math.ts';
import type { ScreenBox } from './types.ts';

export interface PickItem {
  id: Id;
  /** Where the figurine is drawn. */
  feet: THREE.Vector3;
  height: number;
  /** The unit normal under the feet, along which the figurine stands; +Y when absent. */
  up?: THREE.Vector3;
  /** Half-width of the footprint, metres. */
  radius: number;
  /** How far its body reaches towards the camera, metres: a picture on a card is as wide as it likes and has no depth. */
  thick: number;
  /** Screen rectangle of its visible plate, client coordinates. */
  plate: { x: number; y: number; w: number; h: number } | null;
  own: boolean;
  selected: boolean;
  /** The spot of the floor under one that stands high over it (`Token.height`): up there it may be off the screen. */
  spot?: THREE.Vector3 | null;
}

export interface PickHit {
  id: Id; distancePx: number; depth: number;
  /** The figurine is not what is drawn first there: the pointer is beyond its edge, within what is taken wider, or on something before it. A door there is meant, not the figurine. */
  past?: boolean;
}

/** From afar a figurine is a few pixels wide: it is never harder to hit than this. */
const THINNEST_PX = 14;
/** The body is taken a little wider than the footprint. */
const BODY_WIDER = 1.15;
/** Metres nearer to the camera from which a body stands before a spot of the floor and not beside it. */
const BESIDE = 0.3;
/** A figurine of the viewer is preferred as if it stood this much nearer to the camera, metres. */
const OWN_NEARER = 0.5;
/** What stands this much farther before the camera than the skin of a body does not cover it, metres: the floor at its feet, a kerb. */
const SKIN = 0.05;
/** A body is looked at between these shares of its height: at the very feet a rug or a kerb would do for a cover. */
const LOW = 0.15;
const HIGH = 0.95;
/** The selected figurine wins while it is at most this much farther from the pointer than the best one. */
const TIE_PX = 6;

/** A point as the canvas shows it: pixels from the canvas corner, and metres in front of the camera. */
interface Spot { x: number; y: number; depth: number; w: number }

/** A figurine within reach of the pointer. */
interface Candidate {
  item: PickItem;
  /** The pointer is on the body or inside the plate; else it is a near miss. */
  on: boolean;
  inPlate: boolean;
  distance: number;
  depth: number;
  rank: number;
  past: boolean;
  /** Where its body is nearest to the pointer, a share of its height. */
  share: number;
}

const feetSpot: Spot = { x: 0, y: 0, depth: 0, w: 0 };
const topSpot: Spot = { x: 0, y: 0, depth: 0, w: 0 };

/** False when the point is not in front of the camera. */
function project(camera: THREE.Camera, x: number, y: number, z: number, width: number, height: number, out: Spot): boolean {
  const v = camera.matrixWorldInverse.elements;
  const vx = v[0] * x + v[4] * y + v[8] * z + v[12];
  const vy = v[1] * x + v[5] * y + v[9] * z + v[13];
  const vz = v[2] * x + v[6] * y + v[10] * z + v[14];
  const p = camera.projectionMatrix.elements;
  const w = p[3] * vx + p[7] * vy + p[11] * vz + p[15];
  if (vz >= 0 || w <= 0) return false;
  out.x = ((p[0] * vx + p[4] * vy + p[8] * vz + p[12]) / w * 0.5 + 0.5) * width;
  out.y = (-(p[1] * vx + p[5] * vy + p[9] * vz + p[13]) / w * 0.5 + 0.5) * height;
  out.depth = -vz;
  out.w = w;
  return true;
}

/** Where the body of a figurine is on the canvas, as thick as a pick takes it; null: not before the camera. */
export function screenBox(item: Pick<PickItem, 'feet' | 'height' | 'up' | 'radius'>, camera: THREE.Camera, width: number, height: number): ScreenBox | null {
  const { feet, up, height: h } = item;
  if (!project(camera, feet.x, feet.y, feet.z, width, height, feetSpot)) return null;
  const top = project(camera, feet.x + (up?.x ?? 0) * h, feet.y + (up?.y ?? 1) * h, feet.z + (up?.z ?? 0) * h, width, height, topSpot) ? topSpot : feetSpot;
  const reach = Math.max(THINNEST_PX, item.radius * BODY_WIDER * Math.abs(camera.projectionMatrix.elements[0]) * width / 2 / feetSpot.w);
  return { x0: Math.min(feetSpot.x, top.x) - reach, y0: Math.min(feetSpot.y, top.y) - reach, x1: Math.max(feetSpot.x, top.x) + reach, y1: Math.max(feetSpot.y, top.y) + reach };
}

/** How far along the line `a`–`b` of the screen its point nearest to (x, y) is, 0..1. */
function shareAlong(x: number, y: number, a: Spot, b: Spot): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const len = dx * dx + dy * dy;
  return len < 1e-9 ? 0 : Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len));
}

const bodySpot: Spot = { x: 0, y: 0, depth: 0, w: 0 };

/**
 * The figurine a press or a click at this point means, or null. `rect` is the canvas rectangle; `slack` is how far
 * a near miss may be: 8 px for a mouse, 18 px for a finger. `depthAt`: how far from the camera the first surface that
 * is drawn and not looked through lies under a point of the screen, client coordinates, metres; Infinity: none. Without
 * it nothing covers a figurine.
 *
 * A pointer on a body or inside a plate picks the figurine nearest to the camera of those seen there; then the one whose
 * plate it is, though all of it be covered; then the one that stands high, its body out of view, over the spot of the
 * floor the pointer is on, also where the edge of a neighbour's body reaches the middle of that spot; when it is on none, the
 * nearest miss within the slack.
 * The camera's matrices must be current.
 */
export function pickToken(
  items: readonly PickItem[],
  camera: THREE.Camera,
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
  slack: number,
  depthAt?: (clientX: number, clientY: number) => number,
): PickHit | null {
  const body = pickBody(items, camera, rect, clientX, clientY, slack, depthAt);
  const spot = pickSpot(items, camera, rect, clientX, clientY, depthAt);
  if (!spot || !body?.on) return spot ?? body?.hit ?? null;
  // a body before the spot is drawn over it. One beside it is taken wider than it is drawn: the middle of the spot is still the spot
  return body.hit.depth < spot.depth - BESIDE || body.hit.distancePx <= spot.distancePx ? body.hit : spot;
}

/** Whether the body of a figurine is on the canvas at all. */
function inFrame(item: PickItem, camera: THREE.Camera, width: number, height: number): boolean {
  const { feet, up, height: h } = item;
  if (!project(camera, feet.x, feet.y, feet.z, width, height, feetSpot)) return false;
  const top = project(camera, feet.x + (up?.x ?? 0) * h, feet.y + (up?.y ?? 1) * h, feet.z + (up?.z ?? 0) * h, width, height, topSpot) ? topSpot : feetSpot;
  return Math.max(feetSpot.x, top.x) > 0 && Math.min(feetSpot.x, top.x) < width && Math.max(feetSpot.y, top.y) > 0 && Math.min(feetSpot.y, top.y) < height;
}

/** The spot under one whose body is out of view: while the body is there, it is taken by the body and the floor stays the floor. */
function pickSpot(
  items: readonly PickItem[],
  camera: THREE.Camera,
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
  depthAt?: (clientX: number, clientY: number) => number,
): PickHit | null {
  const across = Math.abs(camera.projectionMatrix.elements[0]) * rect.width / 2;
  let best: PickHit | null = null;
  for (const item of items) {
    const { id, spot, radius } = item;
    if (!spot || inFrame(item, camera, rect.width, rect.height) || !project(camera, spot.x, spot.y, spot.z, rect.width, rect.height, feetSpot)) continue;
    if (best !== null && best.depth <= feetSpot.depth) continue;
    const eye = camera.matrixWorld.elements;
    const far = Math.hypot(spot.x - eye[12], spot.y - eye[13], spot.z - eye[14]);
    // a disc that lies on the floor: the lower the camera, the flatter it is drawn
    const wide = Math.max(THINNEST_PX, radius * BODY_WIDER * across / feetSpot.w);
    const tall = Math.max(THINNEST_PX / 2, wide * Math.abs(eye[13] - spot.y) / Math.max(far, 1e-6));
    const [dx, dy] = [clientX - rect.left - feetSpot.x, clientY - rect.top - feetSpot.y];
    const distance = Math.hypot(dx, dy);
    if (Math.hypot(dx / wide, dy / tall) > 1) continue;
    // a floor above it, a wall before it
    if (depthAt && depthAt(clientX, clientY) < far - radius - SKIN) continue;
    best = { id, distancePx: distance, depth: feetSpot.depth };
  }
  return best;
}

function pickBody(
  items: readonly PickItem[],
  camera: THREE.Camera,
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
  slack: number,
  depthAt?: (clientX: number, clientY: number) => number,
): { hit: PickHit; on: boolean } | null {
  const px = clientX - rect.left;
  const py = clientY - rect.top;
  const across = Math.abs(camera.projectionMatrix.elements[0]) * rect.width / 2;
  const near: Candidate[] = [];

  for (const item of items) {
    const { feet } = item;
    if (!project(camera, feet.x, feet.y, feet.z, rect.width, rect.height, feetSpot)) continue;
    // a top that is behind the camera has no place on the screen: the feet stand in for it
    const ux = item.up?.x ?? 0;
    const uy = item.up?.y ?? 1;
    const uz = item.up?.z ?? 0;
    const h = item.height;
    const top = project(camera, feet.x + ux * h, feet.y + uy * h, feet.z + uz * h, rect.width, rect.height, topSpot) ? topSpot : feetSpot;
    const reach = Math.max(THINNEST_PX, item.radius * BODY_WIDER * across / feetSpot.w);
    const plate = item.plate;
    const inPlate = plate !== null
      && clientX >= plate.x && clientX <= plate.x + plate.w && clientY >= plate.y && clientY <= plate.y + plate.h;
    const distance = inPlate ? 0 : segmentDistance(px, py, feetSpot.x, feetSpot.y, top.x, top.y);
    const on = inPlate || distance <= reach;
    if (!on && distance > reach + slack) continue;
    const depth = feetSpot.depth;
    near.push({
      item, on, inPlate, distance, depth,
      // the edge itself for a mouse; a finger, whose slack is the wider, covers all it touches. Never thinner than a figurine is to hit
      past: !inPlate && distance > (slack > THINNEST_PX ? Math.max(reach, slack) : Math.max(THINNEST_PX, item.radius * across / feetSpot.w)),
      // on a body the camera decides, beside it the pointer does
      rank: on ? depth - (item.own ? OWN_NEARER : 0) : distance,
      share: shareAlong(px, py, feetSpot, top),
    });
  }
  if (near.length === 0) return null;
  near.sort((a, b) => Number(b.on) - Number(a.on) || a.rank - b.rank);

  let under: number | null = null;
  /** The point of its body the pointer is nearest to, and how far from the camera its skin is there. */
  const skinOf = ({ item, share }: Candidate): { x: number; y: number; z: number; skin: number } => {
    const k = Math.min(HIGH, Math.max(LOW, share)) * item.height;
    const x = item.feet.x + (item.up?.x ?? 0) * k;
    const y = item.feet.y + (item.up?.y ?? 1) * k;
    const z = item.feet.z + (item.up?.z ?? 0) * k;
    const eye = camera.matrixWorld.elements;
    return { x, y, z, skin: Math.hypot(x - eye[12], y - eye[13], z - eye[14]) - item.thick - SKIN };
  };
  /** Whether the figurine is seen where the pointer is at it: under the pointer itself, or on its body beside it. */
  const seen = (c: Candidate): boolean => {
    if (!depthAt) return true;
    const { x, y, z, skin } = skinOf(c);
    under ??= depthAt(clientX, clientY);
    if (under >= skin) return true;
    return project(camera, x, y, z, rect.width, rect.height, bodySpot)
      && depthAt(rect.left + bodySpot.x, rect.top + bodySpot.y) >= skin;
  };

  let best: Candidate | null = null;
  /** The first whose plate the pointer is in though its body is covered. */
  let plated: Candidate | null = null;
  for (const c of near) {
    if (!c.on && plated !== null) break;
    if (seen(c)) {
      best = c;
      break;
    }
    if (c.inPlate) plated ??= c;
  }
  const covered = best === null;
  best ??= plated;
  if (best === null) return null;
  const { on, distance } = best;
  const chosen = near.find((c) => c.item.selected);
  if (chosen && chosen !== best && chosen.on === on && chosen.distance <= distance + TIE_PX && (covered ? chosen.inPlate : seen(chosen))) best = chosen;
  return { hit: { id: best.item.id, distancePx: best.distance, depth: best.depth, past: best.past || (!best.inPlate && under !== null && under < skinOf(best).skin) }, on: best.on };
}
