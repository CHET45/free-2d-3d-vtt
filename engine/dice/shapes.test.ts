import assert from 'node:assert/strict';
import { test } from 'node:test';
import { qmul, qrot, type Q } from './math.ts';
import { SHAPE_KINDS, faceLabel, labelText, orientFor, readFace, shapeOf } from './shapes.ts';

const COUNTS = { 4: 4, 6: 6, 8: 8, 10: 10, 12: 12, 20: 20 } as const;
const SYMS = { 4: 12, 6: 24, 8: 24, 10: 10, 12: 60, 20: 60 } as const;

test('every die has the right faces, outward normals and one label per face', () => {
  for (const kind of SHAPE_KINDS) {
    const s = shapeOf(kind);
    assert.equal(s.faces.length, COUNTS[kind], `d${kind} faces`);
    assert.deepEqual([...s.labels].sort((a, b) => a - b), Array.from({ length: kind }, (_, i) => i + 1), `d${kind} labels`);
    for (const f of s.faces) {
      // outward: the centre of the face lies along its normal, and every vertex is on the inner side of its plane
      const d = f.center[0] * f.normal[0] + f.center[1] * f.normal[1] + f.center[2] * f.normal[2];
      assert.ok(d > 0.2, `d${kind} face outward`);
      for (const v of s.verts) assert.ok(v[0] * f.normal[0] + v[1] * f.normal[1] + v[2] * f.normal[2] <= d + 1e-6);
      assert.ok(f.verts.length >= 3);
    }
  }
});

test('opposite faces add up to n + 1 where a die has opposite faces', () => {
  for (const kind of [6, 8, 10, 12, 20] as const) {
    const s = shapeOf(kind);
    s.faces.forEach((f, i) => {
      const j = s.faces.findIndex((g) => g.normal[0] * f.normal[0] + g.normal[1] * f.normal[1] + g.normal[2] * f.normal[2] < -0.999);
      assert.ok(j >= 0, `d${kind} face ${i} has an opposite`);
      assert.equal(s.labels[i] + s.labels[j], kind + 1);
    });
  }
});

test('the rotation symmetries map the die onto itself', () => {
  for (const kind of SHAPE_KINDS) {
    const s = shapeOf(kind);
    assert.equal(s.syms.length, SYMS[kind], `d${kind} symmetries`);
    for (const g of s.syms) {
      for (const v of s.verts) {
        const r = qrot(g, v);
        assert.ok(s.verts.some((w) => Math.hypot(w[0] - r[0], w[1] - r[1], w[2] - r[2]) < 1e-6));
      }
    }
  }
});

test('orientFor turns the numbering so the chosen face carries any value', () => {
  for (const kind of SHAPE_KINDS) {
    const s = shapeOf(kind);
    for (let up = 0; up < s.faces.length; up++) {
      for (let value = 1; value <= kind; value++) {
        const g = orientFor(s, up, value, value + up);
        // a body that rests with face `up` up (or down, for the d4), drawn rotated by g, reads `value`
        const n = s.faces[up].normal;
        const rest = restingWith(n, s.readDown);
        assert.equal(readFace(s, qmul(rest, g)), value, `d${kind} up ${up} value ${value}`);
      }
    }
  }
});

test('the d4 is read at its top corner: the value of the face it lies on', () => {
  const s = shapeOf(4);
  assert.equal(s.readDown, true);
  // the corner opposite a face shows that face's label on the three faces around it
  s.faces.forEach((f, i) => {
    const corner = s.verts.findIndex((_, k) => !f.verts.includes(k));
    for (const g of s.faces) {
      if (g === f) continue;
      const at = g.verts.indexOf(corner);
      assert.equal(faceLabel(s, s.faces.indexOf(g), at), s.labels[i]);
    }
  });
});

test('labels as written on the faces: d100 pair and the 6 and 9 marks', () => {
  assert.equal(labelText(6, 'plain', 6), '6.');
  assert.equal(labelText(20, 'plain', 9), '9.');
  assert.equal(labelText(4, 'plain', 4), '4');
  assert.equal(labelText(10, 'plain', 10), '10');
  assert.equal(labelText(10, 'tens', 10), '00');
  assert.equal(labelText(10, 'tens', 3), '30');
  assert.equal(labelText(10, 'units', 10), '0');
  assert.equal(labelText(10, 'units', 6), '6.');
});

/** An orientation that brings the body normal `n` straight up (or down). */
function restingWith(n: readonly number[], down: boolean): Q {
  const target = down ? [0, -1, 0] : [0, 1, 0];
  const c = n[0] * target[0] + n[1] * target[1] + n[2] * target[2];
  if (c > 0.999999) return [0, 0, 0, 1];
  if (c < -0.999999) return [1, 0, 0, 0];
  const ax = [n[1] * target[2] - n[2] * target[1], n[2] * target[0] - n[0] * target[2], n[0] * target[1] - n[1] * target[0]];
  const q: Q = [ax[0], ax[1], ax[2], 1 + c];
  const l = Math.hypot(...q);
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}
