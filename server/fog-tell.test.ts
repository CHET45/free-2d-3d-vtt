// What a page is told while there is nothing to shade the scene by yet, and when there never will be.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FogShape, FogSides } from './fog.ts';
import { createFogTell, TELL_MS } from './fog-tell.ts';

const GRID = { size: 0.5, shift: 0, min: [0, 0, 0] as [number, number, number], dims: [2, 2, 2] as [number, number, number] };
const SHAPE: FogShape = { cellsId: 'a', grid: GRID, cells: new Uint8Array(0) };
const SIDES: FogSides = { cellsId: 'a', explored: new Uint32Array(0), visible: new Uint32Array(0), parts: [] };

function page(char?: string) {
  const told: unknown[] = [];
  const now: { shape: FogShape | 'wait' | 'failed' | null; sides: FogSides | 'failed' | null } = { shape: 'wait', sides: null };
  let ver = 0;
  const s = { emit: (event: string, x: unknown) => void told.push(event === 'fog:grid' ? (typeof x === 'object' && x !== null ? 'shape' : x) : 'seen') };
  const tell = createFogTell({
    sockets: () => [s], hides: () => true, eyes: () => ({ viewer: { role: 'player', name: 'Мио' } as never, ...(char === undefined ? {} : { char }) }),
    fog: { shape: () => now.shape, sides: () => now.sides, sidesVer: () => String(ver++), traces: () => [] },
  });
  tell.begin(s);
  return { told, now, tell: () => tell.tell() };
}

test('a count that failed is told once and keeps the scene covered; the shape that comes after all opens it', () => {
  const p = page();
  p.now.shape = 'failed';
  p.tell();
  p.tell();
  assert.deepEqual(p.told, ['wait', 'failed']);
  p.now.shape = SHAPE;
  p.now.sides = SIDES;
  p.tell();
  assert.deepEqual(p.told, ['wait', 'failed', 'shape', 'seen']);
});

test('the sight of the characters failed: a page without a shape is told so, one with a shape keeps it', () => {
  const p = page();
  p.now.shape = SHAPE;
  p.now.sides = 'failed';
  p.tell();
  assert.deepEqual(p.told, ['wait', 'failed']);
  p.now.sides = SIDES;
  p.tell();
  p.now.sides = 'failed';
  p.tell();
  assert.deepEqual(p.told, ['wait', 'failed', 'shape', 'seen']);
});

test('the GM looking through a character is never covered', () => {
  const p = page('ilya');
  p.now.shape = 'failed';
  p.tell();
  assert.deepEqual(p.told, [null]);
});

test('a computer’s clock set back an hour between two tellings holds the next one for its turn, not for the hour', async (t) => {
  const p = page();
  p.now.shape = SHAPE;
  p.now.sides = SIDES;
  p.tell();
  assert.deepEqual(p.told, ['wait', 'shape', 'seen']);
  const real = Date.now;
  t.mock.method(Date, 'now', () => real.call(Date) - 3_600_000);
  p.now.sides = { ...SIDES, explored: new Uint32Array([1]) };
  p.tell();
  await new Promise((done) => setTimeout(done, 2 * TELL_MS));
  assert.deepEqual(p.told, ['wait', 'shape', 'seen', 'seen']);
});
