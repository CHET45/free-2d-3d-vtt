// Where the area of a figurine's speed ends: the walls, the closed doors, the dark.

import assert from 'node:assert/strict';
import { test } from 'node:test';
// the token layer the ring reaches imports its stylesheet and lit-html
import './ui/fake-html.mjs';

const { areaEnd, layOf } = await import('./speed-ring.ts');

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

test('on stairs the area lies on each step, goes up no wall and falls to the floor beside; on a floor it is flat', () => {
  // steps of 0.2 m up along x from 1, a metre wide, a wall of 3 m at x -2
  const heightAt = (x, z, near) => {
    const y = Math.abs(z) < 0.5 && x > 1 ? Math.floor((x - 1) / 0.25 + 1) * 0.2 : x < -2 ? 3 : 0;
    return y <= near + 0.4 ? y : null;
  };
  const radii = new Float32Array(4).fill(4);
  // the middles of the four directions are aslant: stand so that the first looks up the steps
  const turned = (x, z, near) => heightAt((x + z) * Math.SQRT1_2, (z - x) * Math.SQRT1_2, near);
  assert.equal(layOf([0, 0, 0], radii, () => 0.01), null);
  assert.equal(layOf([0, 0, 0], radii, () => null), null, 'nobody knows');
  const { long, heights } = layOf([0, 0, 0], radii, turned);
  const along = (i) => (r) => Math.round(heights[i * (heights.length / 4) + Math.floor(r / long)] * 100) / 100;
  assert.deepEqual([0.5, 1.1, 1.9, 3.1].map(along(0)), [0, 0.2, 0.8, 1.8]);
  assert.deepEqual([0.5, 1.9, 3.1].map(along(2)), [0, 0, 0], 'through the wall it goes on level');
  assert.deepEqual([0.5, 3.1].map(along(1)), [0, 0]);
  const down = layOf([3.05 * Math.SQRT1_2, 1.8, 3.05 * Math.SQRT1_2], radii, turned);
  assert.equal(Math.round(down.heights[(heights.length / 4) + 10] * 100) / 100, 0, 'off the side of the stairs');
});
