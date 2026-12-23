// The body under the clothes: neck, hands and shoes are always drawn; torso, arms and legs are drawn by the top and
// the bottom, in their colours, through the helpers below.

import type { Paint, Pen } from '../pen.ts';
import type { PartContext } from './types.ts';

/** A height above the floor as a distance along the chest's own axis, which leans with the build. */
export function chestLocal(c: PartContext, y: number): number {
  return (y - c.rig.chestY) / Math.cos(c.rig.lean);
}

/**
 * The torso as unit radii over chest-local heights, from the bottom up: the lathe stretches x by the chest's
 * half-width and z by its half-depth.
 */
export function torsoProfile(c: PartContext): Array<[r: number, y: number]> {
  const g = c.rig;
  const shoulder = chestLocal(c, g.shoulderY);
  const waist = chestLocal(c, g.waistY);
  const w = g.waist[0] / g.chest[0];
  // the torso reaches into the pelvis, so no gap opens at the waist
  const bottom = waist - 0.08;
  return [
    [0, bottom], [w, bottom + 0.005], [w, waist], [1, 0], [1, shoulder - 0.07],
    [0.88, shoulder - 0.01], [0.55, shoulder + 0.04], [0, shoulder + 0.05],
  ];
}

/** How far the front of the torso stands out of the chest's axis at a chest-local height. */
export function torsoDepth(c: PartContext, y: number, bulk = 1): number {
  const profile = torsoProfile(c);
  let r = 0;
  for (let i = 1; i < profile.length; i++) {
    const [r0, y0] = profile[i - 1];
    const [r1, y1] = profile[i];
    if (y >= y0 && y <= y1) {
      r = y1 > y0 ? r0 + ((r1 - r0) * (y - y0)) / (y1 - y0) : Math.max(r0, r1);
      break;
    }
  }
  return r * c.rig.chest[1] * bulk;
}

/** Distance of each leg from the middle. */
export function legX(c: PartContext): number {
  return c.rig.hipHalf - c.rig.legR * 0.9;
}

/** Neck, hands and shoes. */
export function drawBody(pen: Pen, c: PartContext): void {
  const g = c.rig;
  const from = chestLocal(c, g.shoulderY) - 0.04;
  const to = chestLocal(c, g.headY);
  pen.on('chest').paint('skin');
  pen.cylinder(0.055, 0.055, to - from).at(0, (from + to) / 2, 0);
  pen.on('handR').sphere(g.armR * 1.1).mirror();
  pen.on('root').paint('bottom', 0.55);
  pen.box(0.11, 0.07, 0.24).at(-legX(c), 0.035, 0.03).mirror();
}

/** The torso in the paint already chosen; `bulk` widens it for thick clothes. */
export function torso(pen: Pen, c: PartContext, bulk = 1): void {
  const g = c.rig;
  pen.on('chest');
  pen.lathe(torsoProfile(c)).stretch(g.chest[0] * bulk, 1, g.chest[1] * bulk);
}

/** Both arms: the upper half in `upper`, the forearm in `lower`; one piece when both are the same. */
export function arms(pen: Pen, c: PartContext, upper: Paint, lower: Paint): void {
  const g = c.rig;
  const length = g.armLength;
  pen.on('armR');
  if (upper === lower) {
    pen.paint(upper).rod([0, 0, 0], [0, -length, 0], g.armR, g.armR * 0.85).mirror();
    return;
  }
  pen.paint(upper).rod([0, 0, 0], [0, -length * 0.5, 0], g.armR).mirror();
  pen.paint(lower).rod([0, -length * 0.5, 0], [0, -length, 0], g.armR * 0.92, g.armR * 0.85).mirror();
}

/** The pelvis in the paint already chosen, from the crotch up into the torso. */
export function pelvis(pen: Pen, c: PartContext): void {
  const g = c.rig;
  const top = g.waistY - g.hipY + 0.02;
  pen.on('hips');
  pen.lathe([[0, -0.12], [0.75, -0.11], [1, -0.03], [1, 0.08], [0.9, top], [0, top + 0.01]]).stretch(g.hipHalf, 1, g.waist[1] * 1.1);
}

/** Both legs without the pelvis, down into the shoes: thighs in `upper`, shins in `lower`. */
export function legRods(pen: Pen, c: PartContext, upper: Paint, lower: Paint): void {
  const g = c.rig;
  const x = -legX(c);
  const knee = (g.hipY + 0.07) / 2;
  // the rounded end of the shin stops inside the shoe
  const ankle = 0.06 + g.legR * 0.75;
  pen.on('root');
  if (upper === lower) {
    pen.paint(upper).rod([x, g.hipY, 0], [x, ankle, 0], g.legR, g.legR * 0.75).mirror();
    return;
  }
  pen.paint(upper).rod([x, g.hipY, 0], [x, knee, 0], g.legR, g.legR * 0.92).mirror();
  pen.paint(lower).rod([x, knee, 0], [x, ankle, 0], g.legR * 0.92, g.legR * 0.75).mirror();
}

/** Pelvis and both legs. */
export function legs(pen: Pen, c: PartContext, upper: Paint, lower: Paint): void {
  pen.paint(upper);
  pelvis(pen, c);
  legRods(pen, c, upper, lower);
}
