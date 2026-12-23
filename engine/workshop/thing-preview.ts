// One thing for «Созидание» stood on the polygon beside the character, at its height and turn, to see its size.
// The same model loader and figure as a model object of the table (engine/table/objects/layer.ts), and the measure of
// its collision box from the same fitted model.

import * as THREE from 'three';
import type { AppContext } from '../app.ts';
import { acquireModel, createModelFigure } from '../table/figure/model.ts';
import type { VisualEnv } from '../table/figure/types.ts';
import { measuredCollide, type PortableThing } from '../../shared/portable-things.ts';
import type { ShapePart } from '../../shared/model.ts';

/** Beside the caster (it stands at x = -2), towards the camera. */
const SPOT = new THREE.Vector3(-0.6, 0, 1.3);

export function thingPreview(ctx: AppContext, env: VisualEnv) {
  let shown: { id: string; group: THREE.Group; dispose(): void } | null = null;
  let ticket = 0;

  function clear() {
    ticket++;
    if (!shown) return;
    shown.group.removeFromParent();
    shown.dispose();
    shown = null;
    ctx.markShadows();
  }

  function place(id: string, inner: THREE.Object3D, dispose: () => void, at?: readonly [number, number, number]) {
    const group = new THREE.Group();
    group.name = 'workshop-thing';
    if (at) group.position.set(at[0], at[1], at[2]);
    else group.position.copy(SPOT);
    group.add(inner);
    ctx.scene.add(group);
    shown = { id, group, dispose };
    ctx.markShadows();
  }

  /** The thing on its spot of the preview, or at `at` (a dry «Созидание» on the polygon). */
  async function show(thing: PortableThing, at?: readonly [number, number, number]) {
    clear();
    const mine = ticket;
    const model = await acquireModel(thing.model ?? '', env);
    if (mine !== ticket) {
      model.release();
      return;
    }
    const figure = createModelFigure(model.template, thing.yaw ?? 0, env);
    const holder = new THREE.Group();
    holder.scale.setScalar((thing.height ?? 1) / Math.max(1e-6, model.template.metrics.height));
    holder.add(figure.object);
    place(thing.id, holder, () => { figure.dispose(); model.release(); }, at);
  }

  /** The fitted size of a model at scale 1 (ModelTemplate.size), loaded as the table loads it; rejects as acquireModel. */
  async function measure(model: string): Promise<readonly [number, number, number]> {
    const held = await acquireModel(model, env);
    const size = held.template.size;
    held.release();
    return size;
  }

  return { show, clear, measure, shownId: () => shown?.id ?? null };
}

/** The collision box of a thing at its height and yaw, from the fitted size of its model; null when it has no height. */
export function thingCollide(size: readonly [number, number, number], thing: PortableThing): ShapePart[] | null {
  return measuredCollide(size, thing.height ?? 1, thing.yaw ?? 0);
}

export type ThingPreview = ReturnType<typeof thingPreview>;
