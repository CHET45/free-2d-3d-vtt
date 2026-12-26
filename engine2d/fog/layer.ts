// The fog drawn by hand on a 2D map, on the GM's page and the players' alike: the layer `fog` paints the scene's mask
// (mirror.ts: the snapshot's, then the server's changes in order) with paint.ts. The mask is cached as one picture in
// the map's metres, so a pan or a zoom only draws that picture again; an added stroke is painted over it, an undo or a
// fill paints it anew. Zoomed in past the picture's detail, a small mask is drawn as shapes instead, crisp.
// Players see it opaque, with a soft light round their own figurines (the server never hides those from them); the GM
// sees it half-transparent in a cold tint, or opaque with «Глазами игрока». The GM's drawing in hand and his strokes on their way to
// the server show over it as drafts until their change comes back. What walls hide (sight.ts) lies under it: the labels of the
// places and, with «Глазами игрока», the plates of the figurines go with both.
// Before the table's first snapshot a player's page does not know what is hidden: every floor is solid and no place is named.

import { maskActive } from '../../shared/mask.ts';
import type { MaskAction } from '../../shared/mask.ts';
import type { Id } from '../../shared/model.ts';
import { looksThrough } from '../../engine/table/state/can.ts';
import type { Table } from '../../engine/table/table.ts';
import type { App2d, DrawFrame } from '../app.ts';
import type { TokenLayer2d } from '../tokens/layer.ts';
import { aside, canvasTurn, isWhole, noCanvas } from '../../engine/shell/canvas-loss.ts';
import { FOG_COLOR } from '../../engine/fog/color.ts';
import { keepMask } from '../../engine/fog/mask.ts';
import type { MaskMirror } from '../../engine/fog/mirror.ts';
import { cacheScale, paintAction, paintMask, repaintPlan } from '../../engine/fog/paint.ts';
import type { Sight2d } from './sight.ts';

/** The GM's fog over the map: the map shows through it, in a cold tint that reads apart from the map's own shadows. */
export const GM_OPACITY = 0.6;
export const GM_TINT = 'rgb(64, 78, 104)';
/** A mask of at most this many actions is drawn as shapes when zoomed in past the cached picture. */
const CRISP_ACTIONS = 160;
/** The light round a player's own figurine: from this share of its disc's radius, soft out to the second. */
const LIGHT = [1.05, 1.9] as const;

/** Cache pixels painted past each edge of the map, so the scaled picture keeps its edge dark. */
const BLEED_PX = 2;

export interface Light2d { id: Id; x: number; z: number; r: number }

/**
 * Where the light round the player's own figurines stands: at each one's spot by the table's state, as the server said
 * it. The one in hand lights there too, not where the hand holds it: a drag must not look under the fog.
 */
export function ownLights(
  tokens: Pick<TokenLayer2d, 'ids' | 'rest' | 'radius'>,
  owned: (id: Id) => boolean,
): Light2d[] {
  const out: Light2d[] = [];
  for (const id of tokens.ids()) {
    if (!owned(id)) continue;
    const at = tokens.rest(id);
    if (at) out.push({ id, x: at[0], z: at[1], r: tokens.radius(id) });
  }
  return out;
}

export interface Fog2d {
  readonly mirror: MaskMirror;
  /** The GM's «Глазами игрока»: the fog opaque, as players see it. */
  setEyes(on: boolean): void;
  eyes(): boolean;
  /**
   * A drawing over the mask under a key, painted as its action would be, until set to null: the GM's stroke in hand,
   * and a stroke sent under its `opId`, which the change that brings it back takes off.
   */
  setDraft(key: string, action: MaskAction | null): void;
  /** After every change of the mask held (a snapshot, an event); `opId` of the event that brought one. */
  onChange(fn: (opId?: string) => void): () => void;
  /** Whether the mask closes a point of the map. */
  closed(x: number, z: number): boolean;
  dispose(): void;
}

/** Once per page, after the token layer. `resync`: a new snapshot from the server (a reconnect). */
export function attachFog2d(table: Table<App2d>, tokens: TokenLayer2d, o: { sight: Sight2d; resync(): void }): Fog2d {
  const { ctx, store } = table;
  const gm = table.role === 'gm';
  const drafts = new Map<string, MaskAction>();
  const listeners = new Set<(opId?: string) => void>();
  const { w, h } = ctx.size;
  let eyes = false;
  let live = true;
  let known = gm;
  // before the mask's own listener: what it repaints on the first snapshot is already open
  store.wire.on('snapshot', () => {
    if (known) return;
    known = true;
    ctx.markDirty('fog');
  });

  const { mirror, closed: masked, dispose: dropMask } = keepMask(table, {
    changed(opId) {
      if (opId !== undefined) drafts.delete(opId);
      changed(opId);
    },
    resync: o.resync,
  });

  /** The fog is drawn by hand on the map itself, not on the floors over it. */
  const covers = (): boolean => ctx.floors.at() === 0;
  const closed = (x: number, z: number): boolean => !known || (covers() && masked(x, z));

  // The GM's half-seen fog is composed at full strength on a canvas of its own first (a draft over the mask must not
  // double its darkness) and laid on the layer at GM_OPACITY. Not by the layer's CSS opacity: a browser drawing without
  // the video card was seen to drop such a canvas whole. The players' fog too, where there is something on the layer
  // already: what an opening stroke or the light wipes out of the fog must not wipe out what the walls hide.
  let scratch = aside(document.createElement('canvas'));
  let sg = scratch.getContext('2d');
  let scratchTurn = canvasTurn();
  const opacity = (): number => (gm && (!eyes || ctx.editing()) && sg ? GM_OPACITY : 1);

  // ── The cached picture, metres of the map at `px` pixels each ──
  const px = cacheScale(w, h);
  const emptyCache = (): HTMLCanvasElement => {
    const c = aside(document.createElement('canvas'));
    c.width = Math.ceil(w * px) + 2 * BLEED_PX;
    c.height = Math.ceil(h * px) + 2 * BLEED_PX;
    return c;
  };
  let cache = emptyCache();
  let cg = cache.getContext('2d');
  let paintedVersion = -1;
  let turn = canvasTurn();
  /** False: the picture cannot be kept, and the fog is drawn as shapes. */
  const ensureCache = (): boolean => {
    if (turn !== canvasTurn() || !isWhole(cg)) {
      turn = canvasTurn();
      cache = emptyCache();
      cg = cache.getContext('2d');
      paintedVersion = -1;
    }
    if (!isWhole(cg)) return false;
    const plan = paintedVersion < 0 ? 'full' : repaintPlan(mirror.opsSince(paintedVersion));
    if (plan !== 'none') {
      const m = mirror.mask();
      if (plan === 'full') {
        cg.setTransform(1, 0, 0, 1, 0, 0);
        cg.clearRect(0, 0, cache.width, cache.height);
      }
      cg.setTransform(px, 0, 0, px, BLEED_PX, BLEED_PX);
      if (plan === 'full') paintMask(cg, m, w, h, FOG_COLOR, (BLEED_PX + 1) / px);
      else for (const a of m.actions.slice(-plan.append)) paintAction(cg, a, FOG_COLOR);
    }
    paintedVersion = mirror.version();
    return true;
  };

  /** The player's own figurines the light shows (where they stood when the fog was last drawn: `lit`). */
  const own = (): Light2d[] => (gm ? [] : ownLights(tokens, (id) => looksThrough(store.me(), store.charOf(id))));
  let lit = '';
  const litKey = (list: ReturnType<typeof own>): string => list.map((t) => `${t.id}:${t.x.toFixed(2)},${t.z.toFixed(2)}`).join(' ');

  const drawLights = (g: CanvasRenderingContext2D, f: DrawFrame, list: ReturnType<typeof own>): void => {
    g.globalCompositeOperation = 'destination-out';
    for (const t of list) {
      const [sx, sy] = f.toScreen(t.x, t.z);
      const r0 = t.r * LIGHT[0] * f.view.scale;
      const r1 = t.r * LIGHT[1] * f.view.scale;
      const grad = g.createRadialGradient(sx, sy, r0, sx, sy, r1);
      grad.addColorStop(0, 'rgba(0,0,0,1)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(sx, sy, r1, 0, Math.PI * 2);
      g.fill();
    }
    g.globalCompositeOperation = 'source-over';
  };

  /** The whole map dark: nothing is known of it, or there is no canvas to put the fog together on. */
  const solid = (layer: CanvasRenderingContext2D, f: DrawFrame): void => {
    const [x, y] = f.toScreen(0, 0);
    layer.fillStyle = FOG_COLOR;
    layer.fillRect(x - 1, y - 1, w * f.view.scale + 2, h * f.view.scale + 2);
  };
  const offDraw = ctx.addDraw('fog', (layer, f) => {
    if (!known) return solid(layer, f);
    const m = mirror.mask();
    const lights = own();
    lit = litKey(lights);
    if (!covers() || (!maskActive(m) && drafts.size === 0)) return;
    const alpha = opacity();
    let g = layer;
    if (scratchTurn !== canvasTurn() || !isWhole(sg)) {
      scratchTurn = canvasTurn();
      scratch = aside(document.createElement('canvas'));
      sg = scratch.getContext('2d');
    }
    if (!gm && o.sight.walled() && !isWhole(sg)) {
      noCanvas();
      return solid(layer, f);
    }
    if ((alpha < 1 || o.sight.walled()) && sg) {
      if (scratch.width !== layer.canvas.width || scratch.height !== layer.canvas.height) {
        scratch.width = layer.canvas.width;
        scratch.height = layer.canvas.height;
      }
      sg.setTransform(1, 0, 0, 1, 0, 0);
      sg.clearRect(0, 0, scratch.width, scratch.height);
      sg.setTransform(f.dpr, 0, 0, f.dpr, f.edge, f.edge);
      g = sg;
    }
    const [x0, y0] = f.toScreen(0, 0);
    const s = f.view.scale;
    // the fog reaches a pixel past the map's edge: no light seam where the map ends
    const clipMap = (): void => {
      g.beginPath();
      g.rect(x0 - 1, y0 - 1, w * s + 2, h * s + 2);
      g.clip();
    };
    const inMap = (): void => {
      clipMap();
      g.translate(x0, y0);
      g.scale(s, s);
    };
    let gone = false;
    g.save();
    if ((s * f.dpr > px * 1.25 && m.actions.length <= CRISP_ACTIONS) || !ensureCache()) {
      inMap();
      paintMask(g, m, w, h, FOG_COLOR, 1 / s);
      for (const a of drafts.values()) paintAction(g, a, FOG_COLOR);
    } else {
      const k = s / px;
      g.save();
      clipMap();
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'medium';
      g.drawImage(cache, x0 - BLEED_PX * k, y0 - BLEED_PX * k, cache.width * k, cache.height * k);
      g.restore();
      // some browsers find out that a canvas is gone only as it is laid
      gone = !isWhole(cg);
      if (drafts.size) {
        inMap();
        for (const a of drafts.values()) paintAction(g, a, FOG_COLOR);
      }
    }
    g.restore();
    if (lights.length) drawLights(g, f, lights);
    if (g !== layer) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      if (alpha < 1) {
        g.globalCompositeOperation = 'source-atop';
        g.fillStyle = GM_TINT;
        g.fillRect(0, 0, scratch.width, scratch.height);
        g.globalCompositeOperation = 'source-over';
      }
      layer.setTransform(1, 0, 0, 1, 0, 0);
      layer.globalAlpha = alpha;
      layer.drawImage(scratch, 0, 0);
      gone ||= !isWhole(sg);
    }
    if (gone && !gm) {
      noCanvas();
      layer.globalAlpha = 1;
      layer.setTransform(f.dpr, 0, 0, f.dpr, f.edge, f.edge);
      solid(layer, f);
    }
  });

  // with «Глазами игрока» the plates of the figurines under the fog go too (they are HTML, over every canvas)
  const veiled = (_id: Id, x: number, z: number): boolean => !ctx.editing() && (closed(x, z) || o.sight.dark(x, z));
  const veil = (): void => tokens.hidePlates(gm && eyes ? veiled : null);
  // a place's label over solid fog would tell what lies under it: a player's page (and «Глазами игрока») hides it
  const veilPlace = (at: readonly [number, number], floor: string | null): boolean =>
    !known || (floor === null && masked(at[0], at[1])) || o.sight.unknown(at[0], at[1], floor);
  const veilPlaces = (): void => ctx.veilPlaces(!gm || eyes ? veilPlace : null);
  if (!known) veilPlaces();

  const changed = (opId?: string): void => {
    ctx.markDirty('fog');
    if (gm && eyes) ctx.markDirty('tokens');
    veilPlaces();
    for (const fn of [...listeners]) fn(opId);
  };

  const offSight = o.sight.onChange(() => {
    if (gm && eyes) ctx.markDirty('tokens');
    veilPlaces();
  });

  // a player's light follows his figurines: drawn again when one of them moved since
  const offTokens = tokens.onDraw(() => {
    if (!gm && maskActive(mirror.mask()) && litKey(own()) !== lit) ctx.markDirty('fog');
  });

  return {
    mirror,
    setEyes(on) {
      if (eyes === on) return;
      eyes = on;
      o.sight.setEyes(on);
      veil();
      veilPlaces();
      ctx.markDirty('fog');
    },
    eyes: () => eyes,
    setDraft(key, action) {
      if (action) drafts.set(key, action);
      else if (!drafts.delete(key)) return;
      ctx.markDirty('fog');
    },
    closed,
    onChange(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    dispose() {
      if (!live) return;
      live = false;
      dropMask();
      offDraw();
      offTokens();
      offSight();
      tokens.hidePlates(null);
      ctx.veilPlaces(null);
      drafts.clear();
      listeners.clear();
    },
  };
}
