// The lines of «Карандаш» on a flat map (the tool: engine/table/sketch.ts): over the picture, under the figurines.

import { attachSketch } from '../engine/table/sketch.ts';
import type { Table } from '../engine/table/table.ts';
import { INKS } from '../shared/sketch.ts';
import type { SketchPoint, SketchView } from '../shared/sketch.ts';
import type { App2d } from './app.ts';

/** Over the zones and the things, under the figurines. */
const DRAW_ORDER = 30;
/** A line is this wide, metres, within these CSS pixels. */
const WIDE = 0.09;
const WIDE_PX = [2.5, 9] as const;
/** A dot is this many times wider than a line. */
const DOT = 1.8;

/** The lines as one path, metres of the map. */
function pathOf(parts: readonly (readonly SketchPoint[])[]): Path2D {
  const path = new Path2D();
  for (const pts of parts) {
    pts.forEach((p, i) => (i === 0 ? path.moveTo(p[0], p[1]) : path.lineTo(p[0], p[1])));
    // a dot: two round ends; a canvas leaves out a line of no length at all
    if (pts.length === 1) path.lineTo(pts[0][0] + 0.0005, pts[0][1]);
  }
  return path;
}

/** The paths of the server's lines, each kept as long as its line: a changed line comes as another object. */
const kept = new WeakMap<SketchView, Path2D>();
function pathFor(line: SketchView): Path2D {
  let path = kept.get(line);
  if (!path) kept.set(line, (path = pathOf(line.parts)));
  return path;
}

export function attachSketch2d(table: Table<App2d>): () => void {
  const { ctx } = table;
  const sketch = attachSketch(table, {
    spot(px, py, begins) {
      const [x, z] = ctx.toMap(px, py);
      const { w, h } = ctx.size;
      // a line begins on the map; one that goes past the edge runs along it
      if (begins && (x < 0 || z < 0 || x > w || z > h)) return null;
      const { y } = ctx.floors.now();
      const at: [number, number] = [Math.min(w, Math.max(0, x)), Math.min(h, Math.max(0, z))];
      return y === 0 ? at : [...at, y];
    },
    pixel: () => 1 / ctx.view().scale,
    changed: () => ctx.markDirty('under'),
    finger: ctx.device.coarse,
  });

  const offDraw = ctx.addDraw('under', (g, f) => {
    if (ctx.editing()) return;
    const here = (l: { parts: readonly (readonly SketchPoint[])[] }): boolean => ctx.floors.here(l.parts[0]?.[0]?.[2] ?? 0);
    const lines = sketch.lines().filter(here);
    const drafts = sketch.drafts().filter(here);
    if (lines.length + drafts.length === 0) return;
    const wide = Math.min(WIDE_PX[1], Math.max(WIDE_PX[0], WIDE * f.view.scale));
    g.lineCap = g.lineJoin = 'round';
    // the paths are in metres and kept: the view moves the canvas, not the points
    const { scale } = f.view;
    g.translate(...f.toScreen(0, 0));
    g.scale(scale, scale);
    const line = (path: Path2D, dot: boolean, ink: number): void => {
      const w = dot ? wide * DOT : wide;
      // a thin edge keeps a line of any colour apart from the picture under it
      g.lineWidth = (w + 2) / scale;
      g.strokeStyle = ink === INKS.length - 1 ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.45)';
      g.stroke(path);
      g.lineWidth = w / scale;
      g.strokeStyle = INKS[ink] ?? INKS[0];
      g.stroke(path);
    };
    const isDot = (parts: readonly (readonly SketchPoint[])[]): boolean => parts.length === 1 && parts[0].length === 1;
    for (const l of lines) line(pathFor(l), isDot(l.parts), l.color);
    // a line in hand grows: its path is made anew
    for (const d of drafts) line(pathOf(d.parts), isDot(d.parts), d.color);
  }, DRAW_ORDER);

  return () => {
    offDraw();
    sketch.dispose();
  };
}
