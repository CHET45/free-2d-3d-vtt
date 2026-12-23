// Which figurine is under a screen point. A figurine is the line from its feet to its top as the screen
// shows it, as thick as its footprint, plus the rectangle of its plate. No ray is cast: walls do not
// block a pick, which matches what is drawn, because plates and rings show through walls.
// Pure: three.js only as a type.

import type * as THREE from 'three';
import type { Id } from '../../../shared/model.ts';
import { segmentDistance } from './math.ts';

export interface PickItem {
  id: Id;
  /** Where the figurine is drawn. */
  feet: THREE.Vector3;
  height: number;
  /** The unit normal under the feet, along which the figurine stands; +Y when absent. */
  up?: THREE.Vector3;
  /** Half-width of the footprint, metres. */
  radius: number;
  /** Screen rectangle of its visible plate, client coordinates. */
  plate: { x: number; y: number; w: number; h: number } | null;
  own: boolean;
  selected: boolean;
}

export interface PickHit { id: Id; distancePx: number; depth: number }

/** From afar a figurine is a few pixels wide: it is never harder to hit than this. */
const THINNEST_PX = 14;
/** The body is taken a little wider than the footprint. */
const BODY_WIDER = 1.15;
/** A figurine of the viewer is preferred as if it stood this much nearer to the camera, metres. */
const OWN_NEARER = 0.5;
/** The selected figurine wins while it is at most this much farther from the pointer than the best one. */
const TIE_PX = 6;

/** A point as the canvas shows it: pixels from the canvas corner, and metres in front of the camera. */
interface Spot { x: number; y: number; depth: number; w: number }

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

/**
 * The figurine a press or a click at this point means, or null. `rect` is the canvas rectangle; `slack` is how far
 * a near miss may be: 8 px for a mouse, 18 px for a finger.
 *
 * A pointer on a body or inside a plate picks the figurine nearest to the camera; when it is on none, the
 * nearest miss within the slack. The camera's matrices must be current.
 */
export function pickToken(
  items: readonly PickItem[],
  camera: THREE.Camera,
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
  slack: number,
): PickHit | null {
  const px = clientX - rect.left;
  const py = clientY - rect.top;
  const across = Math.abs(camera.projectionMatrix.elements[0]) * rect.width / 2;

  let best: PickItem | null = null;
  let bestOn = false;
  let bestDistance = 0;
  let bestDepth = 0;
  let bestRank = 0;
  let chosen: PickItem | null = null;
  let chosenOn = false;
  let chosenDistance = 0;
  let chosenDepth = 0;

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
    if (item.selected) {
      chosen = item;
      chosenOn = on;
      chosenDistance = distance;
      chosenDepth = depth;
    }
    // on a body the camera decides, beside it the pointer does
    const rank = on ? depth - (item.own ? OWN_NEARER : 0) : distance;
    if (best !== null && (bestOn && !on || bestOn === on && bestRank <= rank)) continue;
    best = item;
    bestOn = on;
    bestDistance = distance;
    bestDepth = depth;
    bestRank = rank;
  }

  if (best === null) return null;
  if (chosen !== null && chosen !== best && chosenOn === bestOn && chosenDistance <= bestDistance + TIE_PX) {
    return { id: chosen.id, distancePx: chosenDistance, depth: chosenDepth };
  }
  return { id: best.id, distancePx: bestDistance, depth: bestDepth };
}
