// What one walks on on each storey of a level (climb.ts), found once a page from all that stands there, when it is first
// asked for: for the wall opened before a figurine (see-through.ts) and for the area of its speed (floors.ts).

import * as THREE from 'three';
import type { AppContext } from '../app.ts';
import { runSliced } from '../core/steps.ts';
import { levelAt } from '../levels.ts';
import { LOOSE } from '../surfaces.ts';
import { climbSteps, STEP, topAt } from './climb.ts';
import type { Climb } from './climb.ts';
import { trianglesOf } from './cut.ts';
import type { Part } from './cut.ts';
import { eachPart } from './hole.ts';

export interface Walked {
  /** null: nobody knows; 'soon': it is being found. */
  on(storey: number): Climb | null | 'soon';
  /** The highest one walks on at a spot that is no more than a step over `near`, metres; null: nothing is known there. */
  heightAt(x: number, z: number, near: number): number | null;
  /** One more storey is found. */
  onFound(fn: () => void): void;
}

function climbOn(storey: THREE.Object3D): Promise<Climb | null> {
  const parts: Part[] = [];
  const box = new THREE.Box3();
  storey.updateMatrixWorld(true);
  eachPart(storey, (o) => {
    if (!(o instanceof THREE.Mesh) || !o.geometry.attributes.position) return;
    parts.push({ mesh: o, matrix: o.matrixWorld });
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    box.union(o.geometry.boundingBox!.clone().applyMatrix4(o.matrixWorld));
  });
  if (box.isEmpty()) return Promise.resolve(null);
  return runSliced(climbSteps(trianglesOf(parts), { x: box.min.x, z: box.min.z, w: box.max.x - box.min.x, d: box.max.z - box.min.z }, storey.userData[LOOSE] as number));
}

const pages = new WeakMap<AppContext, Walked>();

/** The one of this page. */
export function walkedOf(ctx: AppContext): Walked {
  const known = pages.get(ctx);
  if (known) return known;
  const { levels } = ctx.built;
  const climbs = new Map<number, Climb | null | 'soon'>();
  const listeners: (() => void)[] = [];
  const walked: Walked = {
    on(i) {
      const is = climbs.get(i);
      if (is !== undefined) return is;
      climbs.set(i, 'soon');
      void climbOn(levels[i].group).catch((e: unknown) => {
        // the wall opens all the same, the stairs with it
        console.error('the stairs of the level', e);
        return null;
      }).then((climb) => {
        climbs.set(i, climb);
        for (const fn of listeners) fn();
        ctx.redraw();
      });
      return 'soon';
    },
    heightAt(x, z, near) {
      const i = levelAt(levels, near);
      let best: number | null = null;
      // the stairs of a storey end on the next one
      for (const k of [i - 1, i, i + 1]) {
        if (levels[k] === undefined) continue;
        const climb = walked.on(k);
        const y = climb === null || climb === 'soon' ? null : topAt(climb, x, z, near + STEP);
        if (y !== null && (best === null || y > best)) best = y;
      }
      return best;
    },
    onFound: (fn) => void listeners.push(fn),
  };
  pages.set(ctx, walked);
  return walked;
}
