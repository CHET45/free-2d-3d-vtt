// What a player sees past the walls of the map, as the server counts it (server/walls.ts) and sends it whole: the page's
// copy of it, the questions asked of it and its darkness painted. The flat page and the raised one (engine/map3d) show the
// same: the areas seen now stay clear, what was seen before is dimmed, the rest is dark. The walls never come with it.

import { insidePolygon } from '../../shared/mask.ts';
import type { DoorView, WallsView } from '../../shared/protocol.ts';
import { bitOf } from '../../shared/walls.ts';
import type { Table } from '../table/table.ts';
import { FOG_COLOR } from './color.ts';

/** How much of the darkness stays over what was seen before. */
const DIM = 0.55;
/** The seen area reaches this far past its edge, metres: a wall is drawn with a thickness, and its near side shows. */
const RIM = 0.12;

/** The questions of a page to the view it holds; null: no walls. */
export function sightOf(view: WallsView | null, w: number, h: number): Pick<MapSight, 'dark' | 'unknown'> & { bits: Uint8Array } {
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

export interface MapSight {
  /** The view held; null on a map without walls. */
  view(): WallsView | null;
  /** Whether a point is out of everybody's sight now; false on a map without walls. */
  dark(x: number, z: number): boolean;
  /** Whether it was never seen. */
  unknown(x: number, z: number): boolean;
  doors(): readonly DoorView[];
  /** Whether the map has walls that stop the sight. */
  walled(): boolean;
  /** Whether a player without a figurine may put his own down. */
  enter(): boolean;
  /**
   * The darkness of the view over a map of the size asked at the start, the canvas's transform at the map's corner and
   * `k` pixels to a metre. `under`: a picture laid where only the memory shows (the GM's page has the figurines there).
   */
  paint(g: CanvasRenderingContext2D, k: number, under?: CanvasImageSource): void;
  onChange(fn: () => void): () => void;
  dispose(): void;
}

/** Once per page. `w`, `h`: the map, metres. */
export function createMapSight(table: Pick<Table, 'store'>, w: number, h: number): MapSight {
  const { wire } = table.store;
  let view: WallsView | null = null;
  let asked = sightOf(null, w, h);
  let live = true;
  const listeners = new Set<() => void>();

  /** What was seen, a pixel per cell. */
  let seen: HTMLCanvasElement | null = null;
  function paintSeen(v: WallsView): void {
    seen ??= document.createElement('canvas');
    seen.width = v.seen.cols;
    seen.height = v.seen.rows;
    const g = seen.getContext('2d');
    if (!g) return;
    const img = g.createImageData(v.seen.cols, v.seen.rows);
    for (let i = 0; i < v.seen.cols * v.seen.rows; i++) if (bitOf(asked.bits, i)) img.data[i * 4 + 3] = 255;
    g.putImageData(img, 0, 0);
  }

  function take(next: WallsView | null | undefined): void {
    if (!live) return;
    if (view === null && !next) return;
    view = next ?? null;
    asked = sightOf(view, w, h);
    if (view) paintSeen(view);
    for (const fn of [...listeners]) fn();
  }
  wire.on('snapshot', (s: { walls?: WallsView }) => take(s?.walls));
  wire.on('walls', (v: WallsView | null) => take(v));

  return {
    view: () => view,
    dark: (x, z) => asked.dark(x, z),
    unknown: (x, z) => asked.unknown(x, z),
    doors: () => view?.doors ?? [],
    walled: () => view !== null,
    enter: () => view?.enter === true,
    paint(g, k, under) {
      if (view === null) return;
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
      for (const area of view.areas) {
        g.beginPath();
        area.forEach(([x, z], i) => (i === 0 ? g.moveTo(x, z) : g.lineTo(x, z)));
        g.closePath();
        g.fill();
        g.stroke();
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
