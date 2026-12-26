// The switch «Срез» on a level out of a file: the wall before the figurine the viewer has in mind is opened round it
// (hole.ts), the GM's selected one, a player's selected or his own. Only a wall: under a floor or a ceiling it stays hidden,
// since those are never seen through.

import * as THREE from 'three';
import { runSliced } from '../core/steps.ts';
import { ownFigurine } from '../floors/follow.ts';
import { levelAt } from '../levels.ts';
import { onTv } from '../net/player-key.ts';
import { LOOSE } from '../surfaces.ts';
import type { Table3D } from '../table/stage3d.ts';
import { tokenLayer } from '../table/tokens/attach.ts';
import { climbSteps } from './climb.ts';
import type { Climb } from './climb.ts';
import { trianglesOf } from './cut.ts';
import type { Part } from './cut.ts';
import { createHole, eachPart } from './hole.ts';
import type { Figure } from './hole.ts';

/** It opens and closes in so many seconds. */
const OPENS = 0.16;
/** What is looked for from the eye: the chest and the head, by the height of the figure. */
const SEEN = [0.6, 0.92];
/** A floor or a ceiling the hole would bite into is looked for in so many places of its rim. */
const RIM = 8;
/** What stands on this storey ends at the next one, and its closed top goes with it, metres. */
const TOP = 0.01;
/**
 * A look through a heavy model takes a while: the next is made after so many times that, and no sooner than so many
 * milliseconds; while the eye or the figure moves, and when something else was drawn, a door perhaps.
 */
const MOVED = { times: 8, least: 80 };
const DRAWN = { times: 40, least: 500 };

/** What one walks on on a storey, found from all that stands on it. */
function climbOn(storey: THREE.Object3D, cut: number): Promise<Climb | null> {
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
  return runSliced(climbSteps(trianglesOf(parts), { x: box.min.x, z: box.min.z, w: box.max.x - box.min.x, d: box.max.z - box.min.z }, cut));
}

/** Once per page. */
export function mountSeeThrough(table: Table3D): void {
  const { ctx, store } = table;
  if (onTv()) return;
  const hole = createHole();
  const { camera } = ctx.rig;
  const roots = ctx.built.levels.map((l) => l.group);
  /** By the storey, from when a figure is first looked for on it; 'soon': it is being found, and nothing opens. */
  const climbs = new Map<number, Climb | null | 'soon'>();
  const size = new THREE.Vector2();
  const spot = new THREE.Vector3();
  const now: Figure = { feet: new THREE.Vector3(), height: 0, lid: Infinity };
  /** Where the eye and the figure were at the last look. */
  const was = { eye: new THREE.Matrix4(), feet: new THREE.Vector3(), height: 0 };
  let drawn = true;
  let looked = -Infinity;
  let took = 0;
  let wanted = false;
  let share = 0;

  const figure = (): boolean => {
    const id = store.selection() ?? (table.role === 'gm' ? null : ownFigurine(store)?.id) ?? null;
    const h = id === null || !ctx.state.cutaway ? null : tokenLayer(ctx)?.manager.handle(id) ?? null;
    if (!h?.visible) return false;
    h.feet(now.feet, false).y += h.lift?.() ?? 0;
    now.height = h.height;
    return true;
  };
  const aim = (): void => {
    ctx.renderer.getDrawingBufferSize(size);
    hole.aim(camera, size.x, size.y, now, share);
  };
  const climbAt = (i: number): Climb | null | 'soon' => {
    const known = climbs.get(i);
    if (known !== undefined) return known;
    climbs.set(i, 'soon');
    void climbOn(roots[i], roots[i].userData[LOOSE] as number).then((climb) => {
      climbs.set(i, climb);
      drawn = true;
      ctx.redraw();
    });
    return 'soon';
  };
  /** Whether nothing but walls the hole would cut stands before the figure, and something does. */
  const hidden = (): boolean => {
    const { lid } = now;
    const { levels } = ctx.built;
    const on = levelAt(levels, now.feet.y);
    const climb = climbAt(on);
    if (climb === 'soon') return false;
    hole.walk(climb);
    now.lid = (levels[on].group.userData[LOOSE] as number) + TOP;
    aim();
    let opens = SEEN.map((k) => ctx.coversOf(spot.copy(now.feet).setY(now.feet.y + now.height * k)))
      .filter((covers) => covers !== null && covers.length > 0 && covers.every(hole.cuts));
    if (opens.length > 0) {
      const over = now.feet.y + now.height;
      const lids = Array.from({ length: RIM }, (_, i) => ctx.lidOf(hole.rim(spot, i * 2 * Math.PI / RIM), (at) => at.y >= over && hole.cuts(at)));
      now.lid = Math.min(now.lid, ...lids);
      aim();
      opens = opens.filter((covers) => covers!.every(hole.cuts));
    }
    // it closes as it was
    if (opens.length === 0) {
      now.lid = lid;
      aim();
    }
    return opens.length > 0;
  };

  ctx.addFrame({
    tick(dt, time) {
      if (!figure()) wanted = false;
      else {
        const moved = !was.eye.equals(camera.matrixWorld) || !was.feet.equals(now.feet) || was.height !== now.height;
        const { times, least } = moved ? MOVED : DRAWN;
        if ((moved || drawn) && time - looked >= Math.max(least, took * times)) {
          const from = performance.now();
          wanted = hidden();
          took = performance.now() - from;
          looked = time;
          drawn = false;
          if (wanted && share > 0) hole.open(roots);
          was.eye.copy(camera.matrixWorld);
          was.feet.copy(now.feet);
          was.height = now.height;
        }
      }
      if (share === Number(wanted)) return false;
      if (share === 0) {
        hole.open(roots);
        ctx.setHole(hole.cuts);
      }
      share = ctx.device.reducedMotion ? Number(wanted) : THREE.MathUtils.clamp(share + (wanted ? dt : -dt) / OPENS, 0, 1);
      if (share === 0) {
        hole.open(null);
        ctx.setHole(null);
      }
      return true;
    },
    place() {
      drawn = true;
      if (share > 0) aim();
    },
    shadows: false,
  });
}
