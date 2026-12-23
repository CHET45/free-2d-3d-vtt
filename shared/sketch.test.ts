import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Vec2 } from './model.ts';
import { INKS, shownParts, SKETCH, sketchIssue, touchesLine } from './sketch.ts';
import type { SketchLine, SketchPoint } from './sketch.ts';

const line = (points: Vec2[], by?: string): SketchLine => ({ id: `l${Math.random()}`, color: 0, points, ...(by ? { by } : {}) });

test('a line in the open is whole; one under the fog is cut where the fog begins', () => {
  const pts: Vec2[] = [[0, 0], [10, 0], [10, 4]];
  assert.deepEqual(shownParts(pts, () => false), [pts]);
  assert.deepEqual(shownParts(pts, () => true), []);
  // the fog between two far points of the line, no point of it inside
  const cut = shownParts(pts, (x) => x > 4 && x < 6);
  assert.equal(cut.length, 2);
  assert.deepEqual(cut[0], [[0, 0], [4, 0]]);
  assert.deepEqual(cut[1], [[6, 0], [10, 0], [10, 4]]);
});

test('a dot is a line of one point, but no crumb is left of a longer line', () => {
  assert.deepEqual(shownParts([[1, 1]], () => false), [[[1, 1]]]);
  assert.deepEqual(shownParts([[0, 0], [1, 0]], (x) => x > 0), []);
});

test('the limits: lines of the scene and of a player, points, length', () => {
  const short: Vec2[] = [[0, 0], [1, 1]];
  assert.equal(sketchIssue([], line(short)), null);
  const his = Array.from({ length: SKETCH.ofPlayer }, () => line(short, 'mio'));
  assert.match(sketchIssue(his, line(short, 'mio')) ?? '', /у вас уже/);
  assert.equal(sketchIssue(his, line(short, 'kei')), null);
  assert.equal(sketchIssue(his, line(short)), null);
  assert.match(sketchIssue(Array.from({ length: SKETCH.lines }, () => line(short)), line(short)) ?? '', /на карте уже/);
  const many = Array.from({ length: SKETCH.linePoints }, (_, i): Vec2 => [i % 2, 0]);
  assert.match(sketchIssue(Array.from({ length: Math.ceil(SKETCH.points / SKETCH.linePoints) }, () => line(many)), line(many)) ?? '', /подробный/);
  assert.match(sketchIssue([], line([[0, 0], [SKETCH.length + 1, 0]])) ?? '', /длинная/);
});

test('a player draws so many metres in all, and so does the whole scene', () => {
  const long = (id: string, by?: string): SketchLine => ({ id, ...(by ? { by } : {}), color: 0, points: [[0, 0], [SKETCH.length, 0]] });
  const his = Array.from({ length: SKETCH.ofPlayerLength / SKETCH.length }, (_, i) => long(`a${i}`, 'a'));
  assert.match(sketchIssue(his, long('x', 'a')) ?? '', /слишком много/);
  assert.equal(sketchIssue(his, long('x', 'b')), null);
  const all = Array.from({ length: SKETCH.wholeLength / SKETCH.length }, (_, i) => long(`g${i}`));
  assert.match(sketchIssue(all, long('x')) ?? '', /слишком большой/);
});

test('heights go along when a line is cut, and the eraser leaves the line of another floor alone', () => {
  assert.deepEqual(shownParts([[0, 0, 0], [10, 0, 5]], (x) => x > 4), [[[0, 0, 0], [4, 0, 2]]]);
  const stairs: SketchPoint[][] = [[[0, 0, 0], [10, 0, 5]]];
  assert.equal(touchesLine(stairs, 5, 0, 0.4, 2.5), true);
  assert.equal(touchesLine(stairs, 5, 0, 0.4, 0), false);
  assert.equal(touchesLine(stairs, 5, 0, 0.4), true);
});

test('the eraser finds a line and a dot by a spot beside them', () => {
  assert.equal(touchesLine([[[0, 0], [10, 0]]], 5, 0.3, 0.4), true);
  assert.equal(touchesLine([[[0, 0], [10, 0]]], 5, 0.5, 0.4), false);
  assert.equal(touchesLine([[[3, 3]]], 3.1, 3, 0.4), true);
  assert.ok(INKS.length > 3);
});
