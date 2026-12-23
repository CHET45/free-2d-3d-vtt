import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MaskAction, MaskState } from '../../shared/mask.ts';
import { createMaskMirror, OPS_KEPT } from './mirror.ts';

const poly = (mode: 'close' | 'open', x = 0): MaskAction => ({ kind: 'poly', mode, points: [[x, 0], [x + 1, 0], [x, 1]] });
const snap = (rev: number, actions: MaskAction[] = [], base: 'open' | 'closed' = 'open'): MaskState => ({ rev, base, actions });

test('a snapshot without a mask is an open scene', () => {
  const m = createMaskMirror();
  m.snapshot(undefined);
  assert.deepEqual(m.mask(), { base: 'open', actions: [] });
  assert.equal(m.rev(), null);
});

test('changes apply in order by the server\'s own rule; the snapshot is copied, not shared', () => {
  const m = createMaskMirror();
  const s = snap(3, [poly('close')]);
  m.snapshot(s);
  assert.equal(m.change({ rev: 4, op: { kind: 'add', action: poly('open', 5) } }), 'applied');
  assert.equal(m.mask().actions.length, 2);
  assert.equal(s.actions.length, 1);
  assert.equal(m.change({ rev: 5, op: { kind: 'undo' } }), 'applied');
  assert.equal(m.mask().actions.length, 1);
  assert.equal(m.change({ rev: 6, op: { kind: 'fill', base: 'closed' } }), 'applied');
  assert.deepEqual(m.mask(), { base: 'closed', actions: [] });
  assert.equal(m.rev(), 6);
});

test('a change at or below the snapshot\'s rev is already in it; a skipped rev is a gap and changes nothing', () => {
  const m = createMaskMirror();
  m.snapshot(snap(7, [poly('close')]));
  const v = m.version();
  assert.equal(m.change({ rev: 7, op: { kind: 'undo' } }), 'stale');
  assert.equal(m.change({ rev: 2, op: { kind: 'undo' } }), 'stale');
  assert.equal(m.change({ rev: 9, op: { kind: 'undo' } }), 'gap');
  assert.equal(m.version(), v);
  assert.equal(m.mask().actions.length, 1);
  // a snapshot sent again after the gap is the new start
  m.snapshot(snap(9));
  assert.equal(m.change({ rev: 10, op: { kind: 'add', action: poly('close') } }), 'applied');
});

test('a snapshot without a mask takes the first change as it comes', () => {
  const m = createMaskMirror();
  m.snapshot(undefined);
  assert.equal(m.change({ rev: 12, op: { kind: 'add', action: poly('close') } }), 'applied');
  assert.equal(m.rev(), 12);
  assert.equal(m.change({ rev: 14, op: { kind: 'undo' } }), 'gap');
});

test('a change this copy cannot hold (past the limits) is a gap: the page asks for the server\'s mask', () => {
  const m = createMaskMirror();
  const big: MaskAction = { kind: 'stroke', mode: 'close', r: 1, points: Array.from({ length: 2001 }, (_, i) => [i / 100, 0]) };
  m.snapshot(snap(0));
  assert.equal(m.change({ rev: 1, op: { kind: 'add', action: big } }), 'gap');
});

test('the painter learns the ops since its picture, or null past a snapshot or the kept stretch', () => {
  const m = createMaskMirror();
  m.snapshot(snap(0));
  const painted = m.version();
  assert.deepEqual(m.opsSince(painted), []);
  m.change({ rev: 1, op: { kind: 'add', action: poly('close') } });
  m.change({ rev: 2, op: { kind: 'undo' } });
  assert.deepEqual(m.opsSince(painted).map((o) => o.kind), ['add', 'undo']);
  assert.deepEqual(m.opsSince(painted + 1).map((o) => o.kind), ['undo']);
  m.snapshot(snap(2));
  assert.equal(m.opsSince(painted), null);
  const again = m.version();
  for (let i = 0; i < OPS_KEPT + 5; i++) m.change({ rev: 3 + i, op: { kind: 'add', action: poly('close', i % 10) } });
  assert.equal(m.opsSince(again), null);
  assert.equal(m.opsSince(m.version() - 3).length, 3);
});
