import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paintCodeFx2d } from './paint.ts';
import type { Paint2d } from './types.ts';

const drawings: Paint2d[] = [
  { kind: 'ellipse', at: { x: 2, z: 3 }, rx: 0.1, rz: 0.1, rotation: 0, color: '#ffffff', alpha: 0.5, glow: 0.2 },
  { kind: 'path', points: [{ x: 2, z: 3 }, { x: 3, z: 4 }], width: 0.04, color: '#ffffff', alpha: 0.5, glow: 0.2 },
  { kind: 'arc', at: { x: 2, z: 3 }, radius: 1, start: 0, end: 2, width: 0.1, color: '#ffffff', alpha: 0.5, glow: 0.2 },
];

function context() {
  const stats = { shadows: [] as number[], images: 0, surfaces: 0, fills: 0, strokes: 0 };
  const doc = { createElement() { stats.surfaces++; return { width: 0, height: 0, getContext: () => surface }; } };
  const surface = { createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
  const state: Record<string, unknown> = { globalAlpha: 0.7, fillStyle: '#123456', shadowBlur: 9 };
  const stack: Record<string, unknown>[] = [];
  const ctx = new Proxy({}, {
    get(_target, key) {
      if (key === 'canvas') return { ownerDocument: doc };
      if (key === 'getTransform') return () => ({ a: 20, b: 0, c: 0, d: 20 });
      if (key === 'save') return () => stack.push({ ...state });
      if (key === 'restore') return () => { const previous = stack.pop()!; for (const k of Object.keys(state)) delete state[k]; Object.assign(state, previous); };
      if (key === 'drawImage') return () => stats.images++;
      if (key === 'fill') return () => stats.fills++;
      if (key === 'stroke') return () => stats.strokes++;
      return state[String(key)] ?? (() => {});
    },
    set(_target, key, value) { if (key === 'shadowBlur') stats.shadows.push(value); state[String(key)] = value; return true; },
  }) as CanvasRenderingContext2D;
  return { ctx, state, stats };
}

test('high-quality halos use cached gradients without native Canvas shadow blur', () => {
  const p = context();
  paintCodeFx2d(p.ctx, drawings, 20, 'high');
  assert.ok(p.stats.shadows.every(v => v === 0));
  assert.ok(p.stats.images > 0, 'particles and streaks reuse a soft raster sprite');
  assert.equal(p.stats.surfaces, 2, 'one radial and one strip surface for a shared colour');
  const surfaces = p.stats.surfaces;
  paintCodeFx2d(p.ctx, drawings, 20, 'high');
  assert.equal(p.stats.surfaces, surfaces, 'warm frames never redraw the gradient atlas');
  assert.equal(p.state.globalAlpha, 0.7);
  assert.equal(p.state.fillStyle, '#123456');
  assert.equal(p.state.shadowBlur, 9, 'the host state is restored');
});

test('low quality centrally removes halos, even when a sampler still emits glow', () => {
  const p = context();
  paintCodeFx2d(p.ctx, drawings, 20, 'low');
  assert.ok(p.stats.shadows.every(v => v === 0));
  assert.equal(p.stats.images, 0);
  assert.equal(p.stats.surfaces, 0);
  assert.equal(p.stats.fills, 1);
  assert.equal(p.stats.strokes, 2);
});
