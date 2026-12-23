// Painting the fog drawn by hand, the same code on the GM's page and the players': the base, then every action in its
// order, a closing one painted over, an opening one wiped out of the picture (`destination-out`). Coordinates are metres
// of the map; the caller sets the transform (pixels per metre, the map's corner). Pure but for the context it is handed.

import type { MaskAction, MaskBase, MaskOp, SceneMask } from '../../shared/mask.ts';

/** What of CanvasRenderingContext2D the painter uses (a test hands a recorder). */
export interface PaintTarget {
  globalCompositeOperation: string;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  arc(x: number, y: number, r: number, a0: number, a1: number): void;
  fill(rule?: CanvasFillRule): void;
  stroke(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
}

/**
 * The base over the whole map (w × h metres): closed is painted, open is left clear. `bleed` metres past each edge are
 * painted too, so a picture scaled with smoothing keeps its edge as dark as its middle.
 */
export function paintBase(g: PaintTarget, base: MaskBase, w: number, h: number, color: string, bleed = 0): void {
  g.globalCompositeOperation = 'source-over';
  g.clearRect(-bleed, -bleed, w + 2 * bleed, h + 2 * bleed);
  if (base === 'closed') {
    g.fillStyle = color;
    g.fillRect(-bleed, -bleed, w + 2 * bleed, h + 2 * bleed);
  }
}

/** One action over what is painted: 'close' paints its shape, 'open' wipes it out. */
export function paintAction(g: PaintTarget, a: MaskAction, color: string): void {
  if (a.points.length === 0) return;
  g.globalCompositeOperation = a.mode === 'close' ? 'source-over' : 'destination-out';
  g.fillStyle = color;
  g.strokeStyle = color;
  g.beginPath();
  if (a.kind === 'poly') {
    g.moveTo(a.points[0][0], a.points[0][1]);
    for (let i = 1; i < a.points.length; i++) g.lineTo(a.points[i][0], a.points[i][1]);
    g.closePath();
    g.fill('evenodd');
  } else if (a.points.length === 1) {
    g.arc(a.points[0][0], a.points[0][1], a.r, 0, Math.PI * 2);
    g.fill();
  } else {
    g.lineWidth = a.r * 2;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.moveTo(a.points[0][0], a.points[0][1]);
    for (let i = 1; i < a.points.length; i++) g.lineTo(a.points[i][0], a.points[i][1]);
    g.stroke();
  }
  g.globalCompositeOperation = 'source-over';
}

/** The whole mask from its base. */
export function paintMask(g: PaintTarget, m: SceneMask, w: number, h: number, color: string, bleed = 0): void {
  paintBase(g, m.base, w, h, color, bleed);
  for (const a of m.actions) paintAction(g, a, color);
}

/**
 * What the cached picture needs after the ops since it was painted: nothing, the newest `append` actions painted over
 * it (only additions came: the newest action is painted last, as the order asks), or the whole mask again (an undo, a
 * fill, a snapshot, or a stretch the mirror no longer knows).
 */
export function repaintPlan(ops: readonly MaskOp[] | null): 'none' | 'full' | { append: number } {
  if (ops === null) return 'full';
  if (ops.length === 0) return 'none';
  return ops.every((op) => op.kind === 'add') ? { append: ops.length } : 'full';
}

/** Pixels per metre of the cached picture: its long side at most `maxPx`, and no finer than `cap`. */
export function cacheScale(w: number, h: number, maxPx = 2048, cap = 64): number {
  return Math.max(1, Math.min(cap, maxPx / Math.max(w, h, 1)));
}
