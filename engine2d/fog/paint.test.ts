import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MaskAction } from '../../shared/mask.ts';
import { cacheScale, paintAction, paintMask, repaintPlan } from './paint.ts';

/** A context that writes down what it is asked: each fill or stroke with the composite operation in force. */
function recorder() {
  const log: string[] = [];
  const g = {
    globalCompositeOperation: 'source-over', fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    arc(_x: number, _y: number, r: number) { log.push(`arc ${r}`); },
    fill(rule?: string) { log.push(`fill ${this.globalCompositeOperation}${rule ? ` ${rule}` : ''}`); },
    stroke() { log.push(`stroke ${this.globalCompositeOperation} w${this.lineWidth} ${this.lineCap}`); },
    fillRect(_x: number, _y: number, w: number, h: number) { log.push(`rect ${this.globalCompositeOperation} ${w}x${h}`); },
    clearRect() { log.push('clear'); },
  };
  return { g: g as any, log };
}

const closeTri: MaskAction = { kind: 'poly', mode: 'close', points: [[0, 0], [4, 0], [0, 4]] };
const openStroke: MaskAction = { kind: 'stroke', mode: 'open', r: 1.5, points: [[1, 1], [3, 3]] };
const openDot: MaskAction = { kind: 'stroke', mode: 'open', r: 0.5, points: [[2, 2]] };

test('closing paints over, opening wipes out, in the order of the list', () => {
  const { g, log } = recorder();
  paintMask(g, { base: 'closed', actions: [openStroke, closeTri, openDot] }, 30, 45, '#000');
  assert.deepEqual(log, ['clear', 'rect source-over 30x45', 'stroke destination-out w3 round', 'fill source-over evenodd', 'arc 0.5', 'fill destination-out']);
  assert.equal(g.globalCompositeOperation, 'source-over');
});

test('an open base leaves the map clear before the actions', () => {
  const { g, log } = recorder();
  paintMask(g, { base: 'open', actions: [closeTri] }, 30, 45, '#000');
  assert.deepEqual(log, ['clear', 'fill source-over evenodd']);
});

test('a closed base bleeds past the edges when asked, so a scaled picture keeps its edge dark', () => {
  const { g, log } = recorder();
  paintMask(g, { base: 'closed', actions: [] }, 30, 45, '#000', 0.5);
  assert.deepEqual(log, ['clear', 'rect source-over 31x46']);
});

test('an action without points paints nothing', () => {
  const { g, log } = recorder();
  paintAction(g, { kind: 'poly', mode: 'close', points: [] }, '#000');
  assert.deepEqual(log, []);
});

test('the cached picture adds only new strokes; an undo, a fill or a lost stretch paint it whole', () => {
  const add = { kind: 'add' as const, action: closeTri };
  assert.equal(repaintPlan([]), 'none');
  assert.deepEqual(repaintPlan([add, add]), { append: 2 });
  assert.equal(repaintPlan([add, { kind: 'undo' }]), 'full');
  assert.equal(repaintPlan([{ kind: 'fill', base: 'open' }]), 'full');
  assert.equal(repaintPlan(null), 'full');
});

test('the cache keeps its long side within the limit', () => {
  const s = cacheScale(30, 45);
  assert.ok(45 * s <= 2048 + 1e-9);
  assert.equal(cacheScale(2, 3), 64);
  assert.equal(cacheScale(10_000, 5), 1);
});
