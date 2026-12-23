// What a player sees past the walls of the map, as the server counts it (server/walls.ts) and sends it whole: the areas
// seen now stay clear, what was seen before is dimmed, the rest is dark. Painted under the fog drawn by hand, on the
// same layer; the walls themselves never reach the page. The GM sees the map whole, and with «Глазами игрока» what the
// characters of the players see, all together or those of one (gm/eyes.ts).

import { insidePolygon } from '../../shared/mask.ts';
import type { DoorView, WallsView } from '../../shared/protocol.ts';
import { bitOf } from '../../shared/walls.ts';
import type { Table } from '../../engine/table/table.ts';
import type { App2d } from '../app.ts';
import { FOG_COLOR } from './color.ts';

/** How much of the darkness stays over what was seen before. */
const DIM = 0.55;
/** The seen area reaches this far past its edge, metres: a wall is drawn with a thickness, and its near side shows. */
const RIM = 0.12;
/** Before the fog drawn by hand (0). */
const ORDER = -10;

export interface Sight2d {
  /** Whether a point is out of everybody's sight now; false on a map without walls. */
  dark(x: number, z: number): boolean;
  /** Whether it was never seen. */
  unknown(x: number, z: number): boolean;
  doors(): readonly DoorView[];
  /** Whether the map has walls that stop the sight. */
  walled(): boolean;
  /** Whether a player without a figurine may put his own down. */
  enter(): boolean;
  /** The GM's «Глазами игрока». */
  setEyes(on: boolean): void;
  onChange(fn: () => void): () => void;
  dispose(): void;
}

/** The questions of a page to the view it holds; null: no walls. */
export function sightOf(view: WallsView | null, w: number, h: number): Pick<Sight2d, 'dark' | 'unknown'> & { bits: Uint8Array } {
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

/** Once per page, before the fog drawn by hand. */
export function attachSight2d(table: Table<App2d>): Sight2d {
  const { ctx, store } = table;
  const gm = table.role === 'gm';
  const { w, h } = ctx.size;
  let view: WallsView | null = null;
  let asked = sightOf(null, w, h);
  let eyes = false;
  let live = true;
  const listeners = new Set<() => void>();

  // what was seen, a pixel per cell; and the whole darkness, put together before it goes over the layer
  let seen: HTMLCanvasElement | null = null;
  let scratch: HTMLCanvasElement | null = null;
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

  const offDraw = ctx.addDraw('fog', (layer, f) => {
    if (view === null || (gm && (!eyes || ctx.editing()))) return;
    scratch ??= document.createElement('canvas');
    const g = scratch.getContext('2d');
    if (!g) return;
    if (scratch.width !== layer.canvas.width || scratch.height !== layer.canvas.height) {
      scratch.width = layer.canvas.width;
      scratch.height = layer.canvas.height;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.clearRect(0, 0, scratch.width, scratch.height);
    const k = f.view.scale;
    const [x0, y0] = f.toScreen(0, 0);
    g.setTransform(f.dpr, 0, 0, f.dpr, x0 * f.dpr, y0 * f.dpr);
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
    if (gm) {
      // a player's page has no figurine or thing out of sight to dim: here the bare picture goes over them
      g.globalCompositeOperation = 'destination-over';
      g.drawImage(ctx.image, 0, 0, w * k, h * k);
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
    layer.setTransform(1, 0, 0, 1, 0, 0);
    layer.drawImage(scratch, 0, 0);
  }, ORDER);

  function take(next: WallsView | null | undefined): void {
    if (!live) return;
    if (view === null && !next) return;
    view = next ?? null;
    asked = sightOf(view, w, h);
    if (view) paintSeen(view);
    ctx.markDirty('fog');
    for (const fn of [...listeners]) fn();
  }
  store.wire.on('snapshot', (s: { walls?: WallsView }) => take(s?.walls));
  store.wire.on('walls', (v: WallsView | null) => take(v));

  return {
    dark: (x, z) => asked.dark(x, z),
    unknown: (x, z) => asked.unknown(x, z),
    doors: () => view?.doors ?? [],
    walled: () => view !== null,
    enter: () => view?.enter === true,
    setEyes(on) {
      eyes = on;
      ctx.markDirty('fog');
    },
    onChange(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    dispose() {
      live = false;
      offDraw();
      listeners.clear();
    },
  };
}
