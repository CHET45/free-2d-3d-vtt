// What a player sees past the walls of the map, as the server counts it (server/walls.ts) and sends it whole: the page's
// copy of it, the questions asked of it and its darkness painted. The flat page and the raised one (engine/map3d) show the
// same: the areas seen now stay clear, what was seen before is dimmed, the rest is dark; on a dark map an area ends soft
// where its light ends (soft.ts). The walls never come with it, nor where a lamp stands. The flat page shows it from a
// picture put together once for a view that came (`flat`), its areas soft inwards along every edge; the raised one lays
// the sharp one (`paint`) over its floor, where the walls stand on that very edge.

import { insidePolygon } from '../../shared/mask.ts';
import type { DoorView, WallsView } from '../../shared/protocol.ts';
import { bitOf } from '../../shared/walls.ts';
import { aside, canvasTurn, isWhole, noCanvas } from '../shell/canvas-loss.ts';
import type { Table } from '../table/table.ts';
import { FOG_COLOR } from './color.ts';
import { cacheScale } from './paint.ts';
import { hardEdges, roundSeen, softness } from './soft.ts';

/** How much of the darkness stays over what was seen before. */
const DIM = 0.55;
/** The seen area reaches this far past its edge, metres: a wall is drawn with a thickness, and its near side shows. */
const RIM = 0.12;
/** The flat picture: its longest side, pixels, and at most so many to a metre: a soft edge needs no more. */
const FLAT = [2048, 32] as const;
/** Pixels of it past each edge of the map, so that it keeps its edge dark when it is stretched. */
const BLEED = 2;
/** How soft the edge of an area is: twice this from its end inwards nearly nothing is left of the darkness, metres. */
const EDGE = 0.12;
/** The picture the edge is blurred in: at most so many pixels to a metre. */
const EDGE_PX = 10;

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
  /**
   * The same for the flat page, on a canvas with nothing on it: the edges of what is seen soft. The softness only adds to
   * the darkness of `paint`: no spot is clearer than there. One picture is laid a frame, but for `under`.
   */
  flat(g: CanvasRenderingContext2D, k: number, under?: CanvasImageSource, floor?: string | null): void;
  onChange(fn: () => void): () => void;
  dispose(): void;
}

/** How clear the areas of a dark map stand, `px` pixels to a metre, and their edges that end at a wall. */
interface Soft { of: HTMLCanvasElement; px: number; hard: Array<Array<[number, number]>> }
/** What is known of a floor. */
type Asked = ReturnType<typeof sightOf> & Pick<WallsView, 'areas'> & { saw: HTMLCanvasElement | null; soft: Soft | null };

/** Once per page. `w`, `h`: the map, metres. */
export function createMapSight(table: Pick<Table, 'store'>, w: number, h: number): MapSight {
  const { wire } = table.store;
  let view: WallsView | null = null;
  /** What is known of each floor; one missing here is dark all over. */
  let asked = new Map<string | null, Asked>();
  let live = true;
  let turn = canvasTurn();
  const listeners = new Set<() => void>();

  /** What was seen, a pixel per cell. */
  function paintSeen(v: Pick<WallsView, 'seen'>, bits: Uint8Array): HTMLCanvasElement | null {
    const seen = aside(document.createElement('canvas'));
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
    const of = aside(document.createElement('canvas'));
    of.width = cols;
    of.height = rows;
    const g = of.getContext('2d');
    if (!g) return null;
    const img = g.createImageData(cols, rows);
    for (let i = 0; i < clear.length; i++) img.data[i * 4 + 3] = clear[i];
    g.putImageData(img, 0, 0);
    return { of, px, hard: areas.flatMap((a, i) => hardEdges(a, fade[i] ?? [])) };
  }

  function know(): void {
    turn = canvasTurn();
    asked = new Map((view === null ? [] : [{ ...view, id: null }, ...view.floors ?? []]).map((f) => {
      const on = sightOf(f, w, h);
      return [f.id, { ...on, areas: f.areas, saw: paintSeen(f, on.bits), soft: paintSoft(f) }];
    }));
  }
  /** The pictures kept, made anew when the browser took them. */
  function whole(): void {
    if (turn === canvasTurn()) return;
    know();
    sheets.clear();
    picture = null;
  }

  function take(next: WallsView | null | undefined): void {
    if (!live) return;
    if (view === null && !next) return;
    view = next ?? null;
    know();
    for (const fn of [...listeners]) fn();
  }
  wire.on('snapshot', (s: { walls?: WallsView }) => take(s?.walls));
  wire.on('walls', (v: WallsView | null) => take(v));

  /** Darkness all over the map, thinner where it was seen before. */
  function paintUnseen(g: CanvasRenderingContext2D, k: number, seen: HTMLCanvasElement | null): void {
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.fillStyle = FOG_COLOR;
    // a pixel past the map's edge: no light seam where the map ends
    g.fillRect(-1, -1, w * k + 2, h * k + 2);
    if (!seen) return;
    g.globalCompositeOperation = 'destination-out';
    g.globalAlpha = 1 - DIM;
    g.imageSmoothingEnabled = true;
    g.drawImage(seen, 0, 0, w * k, h * k);
    g.globalAlpha = 1;
  }

  /** The areas seen now with their rim, in the context's own way of drawing; `light`: as clear as the light leaves them. */
  function paintAreas(g: CanvasRenderingContext2D, k: number, { areas }: Pick<Asked, 'areas'>, light: Soft | null): void {
    g.save();
    g.scale(k, k);
    g.lineWidth = RIM * 2;
    g.lineJoin = 'round';
    const outline = (area: WallsView['areas'][number]): void => {
      area.forEach(([x, z], i) => (i === 0 ? g.moveTo(x, z) : g.lineTo(x, z)));
      g.closePath();
    };
    const soft = light ? g.createPattern(light.of, 'no-repeat') : null;
    if (light && soft) {
      // one path: what two areas share is not cleared twice
      soft.setTransform(new DOMMatrix().scale(1 / light.px));
      g.fillStyle = soft;
      g.strokeStyle = soft;
      g.imageSmoothingEnabled = true;
      g.beginPath();
      areas.forEach(outline);
      g.fill();
      // past the walls alone: where the light ends there is nothing to reach over
      g.beginPath();
      for (const run of light.hard) {
        run.forEach(([x, z], i) => (i === 0 ? g.moveTo(x, z) : g.lineTo(x, z)));
        // walls all round: joined where the run began, or that corner has a nick
        if (run[0] === run[run.length - 1]) g.closePath();
      }
      g.stroke();
    } else {
      for (const area of areas) {
        g.beginPath();
        outline(area);
        g.fill();
        g.stroke();
      }
    }
    g.restore();
  }

  // ── The flat picture: put together when a view of the floor looked at is first painted ──
  const px = cacheScale(w, h, ...FLAT);
  const edgePx = Math.min(EDGE_PX, px);
  const sheets = new Map<string, CanvasRenderingContext2D>();
  /** An empty canvas for the whole map at `k` pixels to a metre, one of a name kept for the next view. */
  function sheet(name: string, k: number): CanvasRenderingContext2D | null {
    let g = sheets.get(name) ?? null;
    if (!isWhole(g)) {
      const c = aside(document.createElement('canvas'));
      c.width = Math.ceil(w * k) + 2 * BLEED;
      c.height = Math.ceil(h * k) + 2 * BLEED;
      g = c.getContext('2d');
      if (g === null) return null;
      sheets.set(name, g);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.clearRect(0, 0, g.canvas.width, g.canvas.height);
    return g;
  }
  let picture: { of: Asked; px: number; dark: HTMLCanvasElement; clear: HTMLCanvasElement } | null = null;

  const sheetsWhole = (): boolean => [...sheets.values()].every(isWhole);

  function pictureOf(on: Asked): typeof picture {
    if (picture?.of === on && sheetsWhole()) return picture;
    picture = null;
    const [clear, dark, out, edge] = [sheet('clear', px), sheet('dark', px), sheet('out', edgePx), sheet('edge', edgePx)];
    if (!clear || !dark || !out || !edge) return null;
    // all that is out of sight, blurred and doubled: whole up to the end of the areas, and falling away inside them
    out.fillStyle = FOG_COLOR;
    out.fillRect(0, 0, out.canvas.width, out.canvas.height);
    out.setTransform(1, 0, 0, 1, BLEED, BLEED);
    out.globalCompositeOperation = 'destination-out';
    paintAreas(out, edgePx, on, null);
    const aside = out.canvas.width + 64;
    edge.save();
    edge.globalCompositeOperation = 'lighter';
    // the picture itself stays off the sheet and its shadow falls on it: a blur every browser has
    edge.shadowColor = '#000';
    edge.shadowBlur = 2 * EDGE * edgePx;
    edge.shadowOffsetX = aside;
    edge.drawImage(out.canvas, -aside, 0);
    edge.drawImage(out.canvas, -aside, 0);
    edge.restore();
    clear.setTransform(1, 0, 0, 1, BLEED, BLEED);
    clear.fillStyle = clear.strokeStyle = '#000';
    paintAreas(clear, px, on, on.soft);
    clear.globalCompositeOperation = 'destination-out';
    clear.imageSmoothingEnabled = true;
    const s = px / edgePx;
    clear.drawImage(edge.canvas, -BLEED * s, -BLEED * s, edge.canvas.width * s, edge.canvas.height * s);
    dark.fillStyle = FOG_COLOR;
    dark.fillRect(0, 0, dark.canvas.width, dark.canvas.height);
    dark.setTransform(1, 0, 0, 1, BLEED, BLEED);
    if (on.saw) {
      dark.globalCompositeOperation = 'destination-out';
      dark.globalAlpha = 1 - DIM;
      dark.imageSmoothingEnabled = true;
      dark.drawImage(on.saw, 0, 0, w * px, h * px);
      dark.globalAlpha = 1;
    }
    dark.setTransform(1, 0, 0, 1, 0, 0);
    dark.globalCompositeOperation = 'destination-out';
    dark.drawImage(clear.canvas, 0, 0);
    // not surely there: nothing of the map is clear
    if (!sheetsWhole()) return null;
    return (picture = { of: on, px, dark: dark.canvas, clear: clear.canvas });
  }

  return {
    view: () => view,
    dark: (x, z, floor = null) => view !== null && (asked.get(floor)?.dark(x, z) ?? true),
    unknown: (x, z, floor = null) => view !== null && (asked.get(floor)?.unknown(x, z) ?? true),
    doors: () => view?.doors ?? [],
    walled: () => view !== null,
    enter: () => view?.enter === true,
    paint(g, k, under, floor = null) {
      if (view === null) return;
      whole();
      const on = asked.get(floor);
      g.save();
      paintUnseen(g, k, on?.saw ?? null);
      if (under) {
        g.globalCompositeOperation = 'destination-over';
        g.drawImage(under, 0, 0, w * k, h * k);
      }
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = FOG_COLOR;
      if (on) paintAreas(g, k, on, on.soft);
      g.restore();
    },
    flat(g, k, under, floor = null) {
      if (view === null) return;
      whole();
      const on = asked.get(floor);
      const p = on && pictureOf(on);
      const lay = (c: HTMLCanvasElement): void => {
        const s = k / p!.px;
        g.drawImage(c, -BLEED * s, -BLEED * s, c.width * s, c.height * s);
      };
      g.save();
      g.imageSmoothingEnabled = true;
      // a pixel past the map's edge, as the sharp one
      g.beginPath();
      g.rect(-1, -1, w * k + 2, h * k + 2);
      g.clip();
      if (on && !p) noCanvas();
      if (p && !under) {
        lay(p.dark);
        // some browsers find out that a canvas is gone only as it is laid
        if (!sheetsWhole()) {
          paintUnseen(g, k, null);
          noCanvas();
        }
      } else {
        paintUnseen(g, k, on?.saw ?? null);
        if (under) {
          g.globalCompositeOperation = 'destination-over';
          g.drawImage(under, 0, 0, w * k, h * k);
        }
        g.globalCompositeOperation = 'destination-out';
        if (p) lay(p.clear);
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
