// The four shapes of an aim on a 2D map as a canvas path: a circle, a cone, a line and a rectangle of the common
// geometry (shared/fx/geometry.ts), so that what the aim fills is what the server counts.

import type { ResolvedArea } from '../shared/fx/geometry.ts';
import type { DrawFrame } from './app.ts';

/** Arc steps of a cone's far edge. */
const CONE_STEPS = 24;

/** Begins a path and traces the area on it (screen pixels); the caller fills or strokes it. */
export function traceArea(g: CanvasRenderingContext2D, f: DrawFrame, a: ResolvedArea): void {
  g.beginPath();
  switch (a.shape) {
    case 'circle': {
      const [x, y] = f.toScreen(a.c[0], a.c[2]);
      g.arc(x, y, Math.max(0, a.r * f.view.scale), 0, Math.PI * 2);
      return;
    }
    case 'cone': {
      const [x, y] = f.toScreen(a.apex[0], a.apex[2]);
      g.moveTo(x, y);
      const mid = Math.atan2(a.dir[0], a.dir[1]);
      for (let i = 0; i <= CONE_STEPS; i++) {
        const t = mid - a.half + (2 * a.half * i) / CONE_STEPS;
        const [px, py] = f.toScreen(a.apex[0] + Math.sin(t) * a.len, a.apex[2] + Math.cos(t) * a.len);
        g.lineTo(px, py);
      }
      g.closePath();
      return;
    }
    case 'line':
    case 'rect': {
      const [dx, dz] = a.dir;
      const half = a.w / 2;
      // a line runs from its start; a rectangle stands on its middle
      const [sx, sz] = a.shape === 'line' ? [a.from[0], a.from[2]] : [a.c[0] - (dx * a.len) / 2, a.c[2] - (dz * a.len) / 2];
      const corners: Array<[number, number]> = [
        [sx - dz * half, sz + dx * half],
        [sx + dx * a.len - dz * half, sz + dz * a.len + dx * half],
        [sx + dx * a.len + dz * half, sz + dz * a.len - dx * half],
        [sx + dz * half, sz - dx * half],
      ];
      corners.forEach(([cx, cz], i) => {
        const [px, py] = f.toScreen(cx, cz);
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      });
      g.closePath();
      return;
    }
  }
}

/** Where an area's middle is, metres: for the read-out and the auto-view's flash. */
export function areaMiddle(a: ResolvedArea): [number, number] {
  switch (a.shape) {
    case 'circle':
    case 'rect':
      return [a.c[0], a.c[2]];
    case 'cone':
      return [a.apex[0] + (a.dir[0] * a.len) / 2, a.apex[2] + (a.dir[1] * a.len) / 2];
    case 'line':
      return [a.from[0] + (a.dir[0] * a.len) / 2, a.from[2] + (a.dir[1] * a.len) / 2];
  }
}
