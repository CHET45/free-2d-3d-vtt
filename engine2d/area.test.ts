import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inArea, resolveArea, type ResolvedArea } from '../shared/fx/geometry.ts';
import type { DrawFrame } from './app.ts';
import { areaMiddle, traceArea } from './area.ts';

/** A frame where a map metre is a screen pixel, and a context that keeps the traced points. */
function trace(a: ResolvedArea): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  const g = {
    beginPath() {},
    closePath() {},
    moveTo: (x: number, y: number) => pts.push([x, y]),
    lineTo: (x: number, y: number) => pts.push([x, y]),
    arc: (x: number, y: number, r: number) => {
      for (let i = 0; i < 8; i++) pts.push([x + r * Math.cos((i * Math.PI) / 4), y + r * Math.sin((i * Math.PI) / 4)]);
    },
  } as unknown as CanvasRenderingContext2D;
  const f = { view: { x: 0, z: 0, scale: 1 }, toScreen: (x: number, z: number) => [x, z] } as unknown as DrawFrame;
  traceArea(g, f, a);
  return pts;
}

const caster: [number, number, number] = [10, 0, 10];
const point: [number, number, number] = [16, 0, 13];
const shapes = {
  circle: resolveArea({ kind: 'point', area: { shape: 'circle', radius: 10 } }, caster, point, 0),
  cone: resolveArea({ kind: 'direction', area: { shape: 'cone', length: 30, angle: 60 } }, caster, point, 0),
  line: resolveArea({ kind: 'direction', area: { shape: 'line', length: 40, width: 5 } }, caster, point, 0),
  rect: resolveArea({ kind: 'point', area: { shape: 'rect', length: 20, width: 10 } }, caster, point, 0),
} as Record<string, ResolvedArea>;

test('every point the aim traces lies on the edge the server counts with', () => {
  for (const [name, a] of Object.entries(shapes)) {
    const pts = trace(a);
    assert.ok(pts.length >= 4, name);
    for (const [x, z] of pts) {
      assert.ok(inArea(a, [x, 0, z], 0.01), `${name}: ${x},${z} is outside`);
      // a little further from the middle is outside (the apex of a cone is its corner)
      const [mx, mz] = areaMiddle(a);
      const d = Math.hypot(x - mx, z - mz);
      if (d < 0.05) continue;
      const out: [number, number, number] = [x + ((x - mx) / d) * 0.05, 0, z + ((z - mz) / d) * 0.05];
      if (name === 'cone' && Math.hypot(x - caster[0], z - caster[2]) < 0.01) continue;
      assert.ok(!inArea(a, out, 0), `${name}: ${out[0]},${out[2]} is inside`);
    }
  }
});

test('the middle of each shape is inside it', () => {
  for (const [name, a] of Object.entries(shapes)) {
    const [x, z] = areaMiddle(a);
    assert.ok(inArea(a, [x, 0, z], 0), name);
  }
});
