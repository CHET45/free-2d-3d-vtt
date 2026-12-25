// The lines of a map's grid, drawn for the map as it is and for the GM's draft of it.

import type { MapGrid } from '../shared/map2d.ts';
import type { DrawFrame } from './app.ts';
import { toMap, type Size } from './view.ts';

/** Lines closer than this read as a grey film, CSS pixels: none are drawn. */
const DENSE_PX = 8;

export function drawGrid(g: CanvasRenderingContext2D, f: DrawFrame, grid: Pick<MapGrid, 'step' | 'offset'>, size: Size, color?: string): void {
  const { step, offset } = grid;
  const px = step * f.view.scale;
  if (!(px >= DENSE_PX)) return;
  const [l, t] = toMap(f.view, f.screen, -f.pad, -f.pad);
  const [r, b] = toMap(f.view, f.screen, f.screen.w + f.pad, f.screen.h + f.pad);
  const x0 = Math.max(0, l);
  const x1 = Math.min(size.w, r);
  const z0 = Math.max(0, t);
  const z1 = Math.min(size.h, b);
  if (x1 <= x0 || z1 <= z0) return;
  // whole pixels of the device: at a scale of 125 % or 150 % a line of one CSS pixel would lie across two and blur
  const wide = Math.max(1, Math.round(f.dpr - 0.01));
  const sharp = (at: number): number => (Math.round(at * f.dpr) + (wide % 2) / 2) / f.dpr;
  g.beginPath();
  const first = (from: number, off: number) => off + Math.ceil((from - off) / step) * step;
  for (let x = first(x0, offset[0]); x <= x1; x += step) {
    const sx = sharp(f.toScreen(x, 0)[0]);
    g.moveTo(sx, f.toScreen(0, z0)[1]);
    g.lineTo(sx, f.toScreen(0, z1)[1]);
  }
  for (let z = first(z0, offset[1]); z <= z1; z += step) {
    const sy = sharp(f.toScreen(0, z)[1]);
    g.moveTo(f.toScreen(x0, 0)[0], sy);
    g.lineTo(f.toScreen(x1, 0)[0], sy);
  }
  g.strokeStyle = color ?? (px < 24 ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.22)');
  g.lineWidth = wide / f.dpr;
  g.stroke();
}
