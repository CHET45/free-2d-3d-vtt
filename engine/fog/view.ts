// What a player sees past the walls of the map, as the server counts it (server/walls.ts) and sends it whole: the page's
// copy of it, the questions asked of it and its darkness painted. The flat page and the raised one (engine/map3d) show the
// same: the areas seen now stay clear, what was seen before is dimmed, the rest is dark; on a dark map an area ends soft
// where its light ends (soft.ts). The walls never come with it, nor where a lamp stands.

import { insidePolygon } from '../../shared/mask.ts';
import type { DoorView, WallsView } from '../../shared/protocol.ts';
import { bitOf } from '../../shared/walls.ts';
import type { Table } from '../table/table.ts';
import { FOG_COLOR } from './color.ts';
import { hardEdges, roundSeen, softness } from './soft.ts';

/** How much of the darkness stays over what was seen before. */
const DIM = 0.55;
/** The seen area reaches this far past its edge, metres: a wall is drawn with a thickness, and its near side shows. */
const RIM = 0.12;

/** The questions of a page to the view it holds; null: no walls. */
export function sightOf(view: Pick<WallsView, 'areas' | 'seen'> | null, w: number, h: number): { dark(x: number, z: number): boolean; unknown(x: number, z: number): boolean; bits: Uint8Array } {
  if (view === null) return { dark: () => false, unknown: () => false, bits: new Uint8Array() };
  const { cols, rows } = view.seen;
  const bits = Uint8Array.from(atob(view.seen.bits), (c) => c.charCodeAt(0));
  const dark = (x: number, z: number): boolean => !view.areas.some((a) => insidePolygon(a, x, z));
  return {
    bits,
    dark,
    unknown(x, z) {
      const col = Math.min(cols - 1, Math.max(0, Math.floor((x / w) * cols)));
      const row = Math.min(rows - 1, Math.max(0, Math.floor((z / h) * rows)));
      return !bitOf(bits, row * cols + col) && dark(x, z);
    },
  };
}

/** Everywhere below `floor` is the id of a floor over the map (shared/map2d.ts `MapFloor`); null or absent: the map itself. */
export interface MapSight {
  /** The view held; null on a map without walls. */
  view(): WallsView | null;
  /** Whether a point is out of everybody's sight now; false on a map without walls. */
  dark(x: number, z: number, floor?: string | null): boolean;
  /** Whether it was never seen. */
  unknown(x: number, z: number, floor?: string | null): boolean;
  /** Those of every floor. */
  doors(): readonly DoorView[];
  /** Whether the map has walls that stop the sight. */
  walled(): boolean;
  /** Whether a player without a figurine may put his own down. */
  enter(): boolean;
  /**
   * The darkness of the view over a map of the size asked at the start, the canvas's transform at the map's corner and
   * `k` pixels to a metre. `under`: a picture laid where only the memory shows (the GM's page has the figurines there).
   */
  paint(g: CanvasRenderingContext2D, k: number, under?: CanvasImageSource, floor?: string | null): void;
  onChange(fn: () => void): () => void;
  dispose(): void;
}

/** How clear the areas of a dark map stand, `px` pixels to a metre, and their edges that end at a wall. */
interface Soft { of: HTMLCanvasElement; px: number; hard: Array<Array<[number, number]>> }

/** Once per page. `w`, `h`: the map, metres. */
export function createMapSight(table: Pick<Table, 'store'>, w: number, h: number): MapSight {
  const { wire } = table.store;
  let view: WallsView | null = null;
  /** What is known of each floor; one missing here is dark all over. */
  let asked = new Map<string | null, ReturnType<typeof sightOf> & Pick<WallsView, 'areas'> & { saw: HTMLCanvasElement | null; soft: Soft | null }>();
  let live = true;
  const listeners = new Set<() => void>();

  /** What was seen, a pixel per cell. */
  function paintSeen(v: Pick<WallsView, 'seen'>, bits: Uint8Array): HTMLCanvasElement | null {
    const seen = document.createElement('canvas');
    seen.width = v.seen.cols;
    seen.height = v.seen.rows;
    const g = seen.getContext('2d');
    if (!g) return null;
    const img = g.createImageData(v.seen.cols, v.seen.rows);
    roundSeen((i) => bitOf(bits, i), v.seen.cols, v.seen.rows).forEach((a, i) => { img.data[i * 4 + 3] = a; });
    g.putImageData(img, 0, 0);
    return seen;
  }

  /** Null where it is not dark. */
  function paintSoft({ areas, fade }: Pick<WallsView, 'areas' | 'fade'>): Soft | null {
    if (!fade || areas.length === 0) return null;
    const { cols, rows, px, clear } = softness(areas, fade, w, h);
    const of = document.createElement('canvas');
    of.width = cols;
    of.height = rows;
    const g = of.getContext('2d');
    if (!g) return null;
    const img = g.createImageData(cols, rows);
    for (let i = 0; i < clear.length; i++) img.data[i * 4 + 3] = clear[i];
    g.putImageData(img, 0, 0);
    return { of, px, hard: areas.flatMap((a, i) => hardEdges(a, fade[i] ?? [])) };
  }

  function take(next: WallsView | null | undefined): void {
    if (!live) return;
    if (view === null && !next) return;
    view = next ?? null;
    asked = new Map((view === null ? [] : [{ ...view, id: null }, ...view.floors ?? []]).map((f) => {
      const on = sightOf(f, w, h);
      return [f.id, { ...on, areas: f.areas, saw: paintSeen(f, on.bits), soft: paintSoft(f) }];
    }));
    for (const fn of [...listeners]) fn();
  }
  wire.on('snapshot', (s: { walls?: WallsView }) => take(s?.walls));
  wire.on('walls', (v: WallsView | null) => take(v));

  return {
    view: () => view,
    dark: (x, z, floor = null) => view !== null && (asked.get(floor)?.dark(x, z) ?? true),
    unknown: (x, z, floor = null) => view !== null && (asked.get(floor)?.unknown(x, z) ?? true),
    doors: () => view?.doors ?? [],
    walled: () => view !== null,
    enter: () => view?.enter === true,
    paint(g, k, under, floor = null) {
      if (view === null) return;
      const on = asked.get(floor);
      const seen = on?.saw;
      g.save();
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;
      g.fillStyle = FOG_COLOR;
      // a pixel past the map's edge: no light seam where the map ends
      g.fillRect(-1, -1, w * k + 2, h * k + 2);
      g.globalCompositeOperation = 'destination-out';
      if (seen) {
        g.globalAlpha = 1 - DIM;
        g.imageSmoothingEnabled = true;
        g.drawImage(seen, 0, 0, w * k, h * k);
        g.globalAlpha = 1;
      }
      if (under) {
        g.globalCompositeOperation = 'destination-over';
        g.drawImage(under, 0, 0, w * k, h * k);
        g.globalCompositeOperation = 'destination-out';
      }
      g.scale(k, k);
      g.lineWidth = RIM * 2;
      g.lineJoin = 'round';
      const outline = (area: WallsView['areas'][number]): void => {
        area.forEach(([x, z], i) => (i === 0 ? g.moveTo(x, z) : g.lineTo(x, z)));
        g.closePath();
      };
      const soft = on?.soft ? g.createPattern(on.soft.of, 'no-repeat') : null;
      if (on?.soft && soft) {
        // one path: what two areas share is not cleared twice
        soft.setTransform(new DOMMatrix().scale(1 / on.soft.px));
        g.fillStyle = soft;
        g.strokeStyle = soft;
        g.imageSmoothingEnabled = true;
        g.beginPath();
        on.areas.forEach(outline);
        g.fill();
        // past the walls alone: where the light ends there is nothing to reach over
        g.beginPath();
        for (const run of on.soft.hard) {
          run.forEach(([x, z], i) => (i === 0 ? g.moveTo(x, z) : g.lineTo(x, z)));
          // walls all round: joined where the run began, or that corner has a nick
          if (run[0] === run[run.length - 1]) g.closePath();
        }
        g.stroke();
      } else {
        for (const area of on?.areas ?? []) {
          g.beginPath();
          outline(area);
          g.fill();
          g.stroke();
        }
      }
      g.restore();
    },
    onChange(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    dispose() {
      live = false;
      listeners.clear();
    },
  };
}
