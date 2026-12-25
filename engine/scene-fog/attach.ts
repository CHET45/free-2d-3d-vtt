// The fog of war over a 3D scene, on a page that looks through somebody's eyes: what the viewer's characters never saw
// is dark, what they saw is dimmed, what they see is as it is. The server says which sides of which voxels those are
// (server/fog-tell.ts); the page paints them (field.ts, shade.ts), does not draw a part of the map (engine/parts.ts)
// with nothing explored in it, and stands what the characters saw and see no more where they saw it (traces.ts). A picture for the game, not a lock: the geometry of the scene is in the page's bundle.
// What is hidden for real, the figurines and the things, the server never sends.

import type * as THREE from 'three';
import type { FogCover, FogGrid, FogSeen } from '../../shared/protocol.ts';
import { decodeIds, unionIds } from '../../shared/sight/codec.ts';
import type { Table3D } from '../table/stage3d.ts';
import { createField, NONE, UNEXPLORED } from './field.ts';
import type { FogField } from './field.ts';
import { createSceneShade } from './shade.ts';
import type { SceneShade } from './shade.ts';
import { createTraces } from './traces.ts';

/** Texels of the volume, two bytes each: on a weak device a quarter. */
const TEXELS = 4_000_000;
const TEXELS_WEAK = 1_000_000;
/** Milliseconds a count may take before the page says that it is waiting for one. */
const SAY_MS = 1500;
/** How far under a place's point its floor is looked for, metres. */
const PLACE_DROP = 4;

export interface SceneFog {
  /** Whether the scene is under the fog now, covered until its shape comes included. */
  on(): boolean;
  /** Why the scene is covered whole, for the words over it; null when it is not, and in the first moment of a count. */
  cover(): FogCover | null;
  /** Whether a point of the scene is in what was never explored; false where the server knows no surface. */
  unexplored(p: { x: number; y: number; z: number }): boolean;
  onChange(fn: () => void): () => void;
  /** Lights the page adds over the scene (the lamps' glows and pools) go dark with what is under them: told again when more was added. */
  dims(root: THREE.Object3D): void;
  dispose(): void;
}

const bytes = (b: ArrayBuffer | Uint8Array): Uint8Array => (b instanceof Uint8Array ? b : new Uint8Array(b));
const NOTHING = new Uint32Array(0);
const fogs = new WeakMap<object, SceneFog>();

/** The fog of this page, by its app; undefined before attachSceneFog and on a page without one. */
export const sceneFogOf = (ctx: object): SceneFog | undefined => fogs.get(ctx);

/** Once per page, before the first snapshot. */
export function attachSceneFog(table: Table3D): SceneFog {
  const { ctx, store } = table;
  const { wire } = store;
  let shade: SceneShade | null = null;
  /** This three.js cannot be taught: the parts still hide, nothing is painted. */
  let plain = false;
  let held: { cellsId: string; field: FogField } | null = null;
  let explored: Uint32Array = NOTHING;
  let live = true;
  /** Set while the scene is covered whole. */
  let covered: FogCover | null = null;
  /** A count that has just begun: nothing is said of it yet. */
  let fresh: ReturnType<typeof setTimeout> | undefined;
  const traces = createTraces(table);
  const listeners = new Set<() => void>();
  const added = new Set<THREE.Object3D>();

  function paint(field: FogField | 'dark' | null): void {
    if (plain || (field === null && shade === null)) return;
    try {
      shade ??= createSceneShade();
      if (field !== null) shade.take([...ctx.built.levels.map((l) => l.group), ctx.built.scenery, ctx.built.roof, ...ctx.built.own, ...added]);
      shade.show(field);
    } catch (e) {
      console.error(e);
      plain = true;
    }
  }
  function changed(): void {
    ctx.redraw();
    for (const fn of [...listeners]) fn();
  }

  function uncover(): void {
    clearTimeout(fresh);
    fresh = undefined;
    covered = null;
  }
  function open(): void {
    held = null;
    ctx.parts.setKnown(null);
    paint(null);
    changed();
  }

  wire.on('fog:grid', (g: FogGrid | FogCover | null) => {
    if (!live) return;
    uncover();
    explored = NOTHING;
    traces.show([]);
    if (g === null) return open();
    if (typeof g === 'string') {
      held = null;
      // however long it takes: only the server knows what there is to hide
      covered = g === 'blind' || g === 'failed' ? g : 'wait';
      if (covered === 'wait') fresh = setTimeout(() => {
        fresh = undefined;
        for (const fn of [...listeners]) fn();
      }, SAY_MS);
      ctx.parts.setKnown(new Set());
      paint('dark');
      return changed();
    }
    const gl = ctx.renderer.getContext() as WebGL2RenderingContext;
    const side = gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) as number;
    const field = createField(g.grid, decodeIds(bytes(g.cells)), { texels: ctx.device.weak ? TEXELS_WEAK : TEXELS, side });
    held = { cellsId: g.cellsId, field };
    paint(field);
    // what is explored follows in the same breath (`fog:seen`): it draws
  });
  wire.on('fog:seen', (s: FogSeen) => {
    if (!live || held === null || s.cellsId !== held.cellsId) return;
    const ids = decodeIds(bytes(s.explored.ids));
    explored = s.explored.whole ? ids : unionIds(explored, ids);
    const layers = held.field.set(explored, decodeIds(bytes(s.visible)));
    if (layers !== null && !plain) shade?.changed(layers, ctx.renderer);
    ctx.parts.setKnown(new Set(s.parts));
    if (s.ghosts !== undefined) traces.show(s.ghosts);
    changed();
  });

  const fog: SceneFog = {
    on: () => held !== null || covered !== null,
    cover: () => (fresh === undefined ? covered : null),
    unexplored(p) {
      if (held === null) return covered !== null;
      const { field } = held;
      for (let y = p.y; y > p.y - PLACE_DROP; y -= field.size) {
        const is = field.at(p.x, y, p.z);
        if (is !== NONE) return is === UNEXPLORED;
      }
      return false;
    },
    onChange(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    dims(root) {
      added.add(root);
      if (shade !== null && !plain) shade.take([root]);
    },
    dispose() {
      live = false;
      fogs.delete(ctx);
      uncover();
      traces.dispose();
      listeners.clear();
      ctx.parts.setKnown(null);
      paint(null);
    },
  };
  fogs.set(ctx, fog);
  return fog;
}
