// Where the area of a figurine's speed ends: the walls, the closed doors, the dark.

import assert from 'node:assert/strict';
import { test } from 'node:test';
// the token layer the ring reaches imports its stylesheet and lit-html
import './ui/fake-html.mjs';

const { areaEnd } = await import('./speed-ring.ts');

/** A floor with nothing on it. */
const open = (over = {}) => ({ walls: null, things: [], dark: () => false, floorEnd: () => Infinity, ...over });
const box = (x, y0, y1) => ({ id: 'a', walk: false, kind: 'box', c: [x, 0], half: [0.1, 0.5], ry: 0, y0, y1 });
const east = (at, far = 9) => areaEnd(at, [0, 0, 0], 1, 0, far);
const near = (a, b, off = 0.02) => assert.ok(Math.abs(a - b) <= off, `${a} is not ${b}`);

test('a closed door ends the area as a wall does; past its side the area goes on', () => {
  assert.equal(east(open()), Infinity);
  near(east(open({ things: [box(3, 0, 2.1)] })), 2.9);
  assert.equal(east(open({ things: [box(3, 0, 2.1)] }), 2), Infinity, 'farther than the figurine goes');
  assert.equal(areaEnd(open({ things: [box(3, 0, 2.1)] }), [0, 0, 1], 1, 0, 9), Infinity);
  near(east(open({ things: [box(5, 0, 3), box(3, 0, 2.1)], walls: { hit: () => 4 } })), 2.9);
  near(east(open({ things: [box(5, 0, 3)], walls: { hit: () => 4 } })), 4);
});

test('a table is gone round and a lintel is gone under: neither ends the area, nor a thing one stands in', () => {
  assert.equal(east(open({ things: [box(3, 0, 0.75), box(4, 2, 2.4), box(0, 0, 2)] })), Infinity);
});

test('the area ends where the party never looked, and tells nothing of a door in the dark', () => {
  const dark = (p) => p.x > 2.5;
  near(east(open({ dark })), 2.6, 0.1);
  near(east(open({ dark, things: [box(5, 0, 2)] })), 2.6, 0.1);
  near(east(open({ dark, things: [box(2, 0, 2)] })), 1.9);
  assert.equal(east(open({ dark: () => true })), 0);
});
