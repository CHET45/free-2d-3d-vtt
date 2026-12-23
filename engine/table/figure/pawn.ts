// The wooden doll: what stands for a character whose own figurine is not there to be shown. It is drawn with the
// figure builder's pen, so it has the figure material, the outline and the shadow of a figure.

import { HUMAN_HEIGHT } from '../../../shared/figure.ts';
import { figureVisual, geometryOf, shareGeometry } from './assemble.ts';
import { createPen } from './pen.ts';
import { rigFor } from './rig.ts';
import type { FigurineVisual, VisualEnv } from './types.ts';

const WOOD = '#e6d3b8';
const BODY_RADIUS = 0.17;
/** The top of the body, where its rounded end closes. */
const BODY_TOP = 1.36;
const SASH_Y = 0.98;
const ARM_Y = 1.24;
const ARM_RADIUS = 0.07;
/** From the axis of the doll to the end of an arm. */
const ARM_REACH = 0.24;
const HEAD_RADIUS = 0.13;
const HEAD_Y = 1.57;

/** A doll with its sash in `color` ('#rrggbb'), as one body and its outline in the figure materials. */
export function createPawn(color: string, env: VisualEnv): FigurineVisual {
  const key = color.toLowerCase();
  const held = shareGeometry(`pawn|${key}`, () => {
    const rig = rigFor('medium', 'round');
    // the wood is the doll's skin and the sash its top, so the pen paints them like any figure
    const pen = createPen(rig, { skin: WOOD, hair: WOOD, top: key, bottom: WOOD, accent: WOOD });
    pen.reset();
    pen.paint('skin');
    pen.capsule(BODY_RADIUS, BODY_TOP - BODY_RADIUS * 2).at(0, BODY_TOP / 2, 0);
    pen.capsule(ARM_RADIUS, (ARM_REACH - ARM_RADIUS) * 2).turn(0, 0, Math.PI / 2).at(0, ARM_Y, 0);
    pen.sphere(HEAD_RADIUS).at(0, HEAD_Y, 0);
    // twelve flat sides of this width still clear the corners of the body behind them
    pen.paint('top').cylinder(0.182, 0.182, 0.16, 12).at(0, SASH_Y, 0);
    const baked = pen.bake();
    return { geometry: geometryOf(baked), rig, triangles: baked.triangles };
  });
  return figureVisual('pawn', held, { height: HUMAN_HEIGHT, chest: 1.05, head: HEAD_Y, hand: [-ARM_REACH, ARM_Y, 0], radius: 0.3 }, env);
}
