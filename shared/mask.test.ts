// The GM's fog drawn by hand (shared/mask.ts): whether a point is closed, the ops, the limits, the file and the request.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LIMITS } from './limits.ts';
import { applyMaskOp, closesAt, emptyMask, maskActive, maskClosed, maskIssue, maskPoints, maskTester } from './mask.ts';
import type { MaskAction, SceneMask } from './mask.ts';
import type { Vec2 } from './model.ts';
import { printMask } from './stable-json.ts';
import { createReaders, parseMaskFile } from './validate.ts';
import { PERMISSIVE_HOOKS } from './hooks.ts';

const square = (x0: number, z0: number, x1: number, z1: number, mode: 'close' | 'open' = 'close'): MaskAction =>
  ({ kind: 'poly', mode, points: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] });
const stroke = (points: Vec2[], r: number, mode: 'close' | 'open' = 'close'): MaskAction => ({ kind: 'stroke', mode, r, points });

describe('whether a point is closed', () => {
  test('an open base without actions closes nothing; a closed one closes everything', () => {
    assert.equal(maskActive(emptyMask()), false);
    assert.equal(maskClosed(emptyMask(), 3, 4), false);
    const closed: SceneMask = { base: 'closed', actions: [] };
    assert.equal(maskActive(closed), true);
    assert.equal(maskClosed(closed, -1500, 1500), true);
  });

  test('a polygon covers its inside, by the even-odd rule; a stroke covers what lies within its radius of its line', () => {
    const m: SceneMask = { base: 'open', actions: [square(0, 0, 10, 10), stroke([[20, 0], [30, 0]], 2)] };
    assert.equal(maskClosed(m, 5, 5), true);
    assert.equal(maskClosed(m, 11, 5), false);
    assert.equal(maskClosed(m, 25, 1.9), true, 'beside the line, within the radius');
    assert.equal(maskClosed(m, 25, 2.1), false);
    assert.equal(maskClosed(m, 31.5, 0), true, 'round past its end');
    assert.equal(maskClosed(m, 32.5, 0), false);
    const dot: SceneMask = { base: 'open', actions: [stroke([[0, 0]], 1)] };
    assert.equal(maskClosed(dot, 0.7, 0.7), true, 'one point is a disc');
    assert.equal(maskClosed(dot, 0.8, 0.8), false);
    // a bow tie: its two halves are inside, the crossing point aside
    const bow: SceneMask = { base: 'open', actions: [{ kind: 'poly', mode: 'close', points: [[0, 0], [10, 10], [10, 0], [0, 10]] }] };
    assert.equal(maskClosed(bow, 9, 5), true);
    assert.equal(maskClosed(bow, 5, 1), false);
  });

  test('the newest action that covers the point decides; covered by none, the base does', () => {
    const m: SceneMask = { base: 'closed', actions: [square(0, 0, 10, 10, 'open'), stroke([[5, 5]], 1)] };
    assert.equal(maskClosed(m, 5, 5), true, 'closed again by the brush over the opened square');
    assert.equal(maskClosed(m, 2, 2), false, 'opened by the square');
    assert.equal(maskClosed(m, 20, 20), true, 'the base');
    const t = maskTester(m);
    assert.deepEqual([t(5, 5), t(2, 2), t(20, 20)], [true, false, true], 'the tester says the same');
    assert.equal(closesAt(m, [2, 7, 2]), false, 'a figurine by its centre on the floor plane: its height plays no part');
  });
});

describe('the ops', () => {
  test('add appends, undo takes the newest back, fill starts the list empty over its base; nothing to do is no change', () => {
    let m = emptyMask();
    const added = applyMaskOp(m, { kind: 'add', action: square(0, 0, 1, 1) });
    assert.ok(added.ok && added.changed);
    m = added.mask;
    assert.equal(m.actions.length, 1);
    const undone = applyMaskOp(m, { kind: 'undo' });
    assert.ok(undone.ok && undone.changed && undone.mask.actions.length === 0);
    const again = applyMaskOp(undone.mask, { kind: 'undo' });
    assert.ok(again.ok && !again.changed, 'an undo of an empty list');
    const closed = applyMaskOp(m, { kind: 'fill', base: 'closed' });
    assert.ok(closed.ok && closed.changed);
    assert.deepEqual(closed.mask, { base: 'closed', actions: [] });
    const same = applyMaskOp(closed.mask, { kind: 'fill', base: 'closed' });
    assert.ok(same.ok && !same.changed);
    assert.equal(m.actions.length, 1, 'the mask it was given stays as it was');
  });

  test('past the actions or the points of the scene an add is refused, and the mask stays', () => {
    const full: SceneMask = { base: 'open', actions: Array.from({ length: LIMITS.maskActions }, () => stroke([[0, 0]], 1)) };
    const r = applyMaskOp(full, { kind: 'add', action: stroke([[1, 1]], 1) });
    assert.ok(!r.ok && r.code === 'limit');
    const long = (n: number): Vec2[] => Array.from({ length: n }, (_, i): Vec2 => [i, 0]);
    const heavy: SceneMask = { base: 'open', actions: Array.from({ length: LIMITS.maskPoints / LIMITS.maskActionPoints }, () => stroke(long(LIMITS.maskActionPoints), 1)) };
    assert.equal(maskPoints(heavy), LIMITS.maskPoints);
    assert.equal(maskIssue(heavy), null);
    assert.ok(!applyMaskOp(heavy, { kind: 'add', action: stroke([[0, 0]], 1) }).ok);
  });
});

describe('the file and the request', () => {
  test('the file reads back what the server printed, one action per line; an absent file member takes its default', () => {
    const file = { scene: 'hall', base: 'closed' as const, actions: [square(0, 0, 10, 10, 'open'), stroke([[1.234, -5.678], [3, 4]], 1.5)] };
    const text = printMask(file);
    assert.match(text, /^\{\n {2}"v": 1,\n {2}"scene": "hall",\n {2}"base": "closed",\n {2}"actions": \[\n {4}\{"kind":"poly","mode":"open","points":/);
    const r = parseMaskFile(JSON.parse(text), 'hall');
    assert.ok(r.ok);
    assert.deepEqual(r.value.actions[1], { kind: 'stroke', mode: 'close', r: 1.5, points: [[1.23, -5.68], [3, 4]] }, 'kept to centimetres');
    const bare = parseMaskFile({}, 'hall');
    assert.ok(bare.ok);
    assert.deepEqual(bare.value, { scene: 'hall', base: 'open', actions: [] });
    assert.equal(parseMaskFile({ scene: 'other' }, 'hall').ok, false, 'a file of another scene');
    assert.equal(parseMaskFile({ actions: [{ kind: 'poly', mode: 'close', points: [[0, 0], [1, 1]] }] }, 'hall').ok, false, 'two points are no polygon');
  });

  test('mask:set reads add, undo and fill and refuses anything else: a radius out of range, an unknown key, a point outside the world', () => {
    const read = createReaders(PERMISSIVE_HOOKS)['mask:set'];
    assert.ok(read({ op: { kind: 'undo' } }).ok);
    assert.ok(read({ op: { kind: 'fill', base: 'open' } }).ok);
    const add = read({ op: { kind: 'add', action: { kind: 'stroke', mode: 'open', r: 0.5, points: [[1, 2]] } } });
    assert.ok(add.ok);
    assert.equal(read({ op: { kind: 'fill', base: 'grey' } }).ok, false);
    assert.equal(read({ op: { kind: 'add', action: { kind: 'stroke', mode: 'open', r: 0, points: [[1, 2]] } } }).ok, false);
    assert.equal(read({ op: { kind: 'add', action: { kind: 'stroke', mode: 'open', r: 1, points: [[1, 2]], extra: 1 } } }).ok, false);
    assert.equal(read({ op: { kind: 'add', action: { kind: 'stroke', mode: 'open', r: 1, points: [[1, LIMITS.world + 1]] } } }).ok, false);
    const many = Array.from({ length: LIMITS.maskActionPoints + 1 }, (_, i) => [i / 10, 0]);
    assert.equal(read({ op: { kind: 'add', action: { kind: 'stroke', mode: 'open', r: 1, points: many } } }).ok, false);
    assert.equal(read({ op: { kind: 'redo' } }).ok, false);
  });
});
