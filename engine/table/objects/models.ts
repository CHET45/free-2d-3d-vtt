// The model files of things: loaded once each, drawn within the page's budget, given back when the thing goes.

import * as THREE from 'three';
import { assetUrl } from '../../../shared/ids.ts';
import type { ModelYaw } from '../../../shared/figure.ts';
import type { Id, ShapeSpec } from '../../../shared/model.ts';
import type { AppContext } from '../../app.ts';
import { acquireModel, createModelFigure } from '../figure/model.ts';
import type { ModelTemplate } from '../figure/model.ts';
import type { FigurineVisual, VisualEnv } from '../figure/types.ts';
import { tokenLayer } from '../tokens/attach.ts';
import { modelsWithin } from './budget.ts';
import { unstyle, type Restyle } from './restyle.ts';

export interface ModelSlot {
  asset: string;
  yaw: ModelYaw;
  state: 'loading' | 'ready' | 'failed';
  template: ModelTemplate | null;
  release: (() => void) | null;
  figure: FigurineVisual | null;
  /** The figure's materials share the template's, so a look works on copies. */
  style: Restyle;
}

/** A thing with a model, for the budget. */
export interface Modelled { id: Id; model: ModelSlot | null; shown: boolean; view: { since: number } }

export type Models = ReturnType<typeof createModels>;

export function createModels(ctx: AppContext) {
  let ownEnv: VisualEnv | null = null;
  const env = (): VisualEnv => {
    const shared = tokenLayer(ctx)?.env;
    if (shared) return shared;
    ownEnv ??= {
      assetUrl,
      quality: ctx.state.quality !== false,
      weak: ctx.device.weak,
      lighting: ctx.def?.lighting ?? 'day',
      anisotropy: 4,
      viewport: new THREE.Vector2(1, 1),
      invalidate: () => ctx.markDirty(),
    };
    return ownEnv;
  };
  let allowed = new Set<Id>();
  /** Takes the figure of a slot away; the template stays. */
  const undress = (slot: ModelSlot): void => {
    unstyle(slot.style);
    slot.figure?.object.removeFromParent();
    slot.figure?.dispose();
    slot.figure = null;
  };
  return {
    /** Which models the page's budget holds. */
    recount(things: Iterable<Modelled>): void {
      const items = [...things].filter((d) => d.model !== null && d.shown).map((d) => ({
        id: d.id,
        since: d.view.since,
        stats: d.model?.state === 'ready' && d.model.template ? d.model.template.stats : null,
      }));
      allowed = modelsWithin(items, ctx.device.weak);
    },
    /** Starts the load. `wanted`: the slot still belongs to its thing; `done`: it is ready or failed. */
    load(shape: Extract<ShapeSpec, { kind: 'model' }>, wanted: (slot: ModelSlot) => boolean, done: () => void): ModelSlot {
      const slot: ModelSlot = {
        asset: shape.asset, yaw: shape.yaw, state: 'loading', template: null, release: null, figure: null,
        style: { originals: new Map(), clones: [] },
      };
      acquireModel(shape.asset, env()).then(
        ({ template, release }) => {
          if (!wanted(slot)) {
            release();
            return;
          }
          slot.state = 'ready';
          slot.template = template;
          slot.release = release;
          done();
        },
        () => {
          if (!wanted(slot)) return;
          slot.state = 'failed';
          done();
        },
      );
      return slot;
    },
    undress,
    drop(slot: ModelSlot | null): void {
      if (!slot) return;
      undress(slot);
      // the template goes back after the figure made from it
      slot.release?.();
      slot.release = null;
      slot.template = null;
      slot.state = 'failed';
    },
    /** The slot to draw a thing with now; null: its stand-in is drawn. */
    ready(d: Modelled): (ModelSlot & { template: ModelTemplate }) | null {
      return d.model && d.model.state === 'ready' && d.model.template && allowed.has(d.id) ? d.model as ModelSlot & { template: ModelTemplate } : null;
    },
    /** The figure of a ready slot, made at its first use. */
    figure: (slot: ModelSlot & { template: ModelTemplate }, yaw: ModelYaw): FigurineVisual => (slot.figure ??= createModelFigure(slot.template, yaw, env())),
    /** Why a thing is drawn as its stand-in, for its tip. */
    trouble(d: Modelled): 'failed' | 'over' | null {
      if (!d.model) return null;
      if (d.model.state === 'failed') return 'failed';
      return d.model.state === 'ready' && !allowed.has(d.id) ? 'over' : null;
    },
  };
}
