// One sum per figurine per frame, written once through TokenActor.pose(), and nothing for a figurine nobody touched.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPoses } from './poses.ts';

function actor(id) {
  const calls = [];
  return {
    id,
    calls,
    pose() {
      calls.push(['pose']);
      return {
        carry: (x, y, z) => calls.push(['carry', x, y, z]),
        move: (x, y, z) => calls.push(['move', x, y, z]),
        turn: (yaw, pitch, roll) => calls.push(['turn', yaw, pitch ?? 0, roll ?? 0]),
        scale: (x, y, z) => calls.push(['scale', x, y, z]),
        fade: (o) => calls.push(['fade', o]),
        tint: () => calls.push(['tint']),
        hideChrome: () => calls.push(['hideChrome']),
      };
    },
  };
}

test('an untouched figurine gets no write at all', () => {
  const poses = createPoses();
  const a = actor('a');
  poses.begin();
  poses.end();
  assert.deepEqual(a.calls, []);
  assert.equal(poses.peek(a), null);
});

test('sums add offsets and yaw, multiply scales, and AND the flags', () => {
  const poses = createPoses();
  const a = actor('a');
  poses.begin();
  const p = poses.of(a);
  p.carry.set(1, 0, 0);
  p.offset.set(0, 1, 0);
  p.yaw += 0.5;
  p.scale.multiplyScalar(2);
  const q = poses.of(a);
  assert.equal(q, p, 'the same sum within one frame');
  q.offset.y += 1;
  q.yaw += 0.25;
  q.scale.y *= 1.5;
  q.visible = false;
  poses.end();
  assert.deepEqual(a.calls, [['pose'], ['carry', 1, 0, 0], ['move', 0, 2, 0], ['turn', 0.75, 0, 0], ['scale', 2, 3, 2], ['fade', 0]]);
});

test('every frame starts at identity, and an identity sum is still written while touched', () => {
  const poses = createPoses();
  const a = actor('a');
  poses.begin();
  poses.of(a).chrome = false;
  poses.end();
  a.calls.length = 0;
  poses.begin();
  const p = poses.of(a);
  assert.equal(p.chrome, true);
  assert.equal(p.visible, true);
  assert.equal(p.yaw, 0);
  assert.deepEqual(p.scale.toArray(), [1, 1, 1]);
  poses.end();
  assert.deepEqual(a.calls, [['pose'], ['carry', 0, 0, 0], ['move', 0, 0, 0], ['turn', 0, 0, 0], ['scale', 1, 1, 1]]);
  a.calls.length = 0;
  poses.begin();
  poses.end();
  assert.deepEqual(a.calls, [], 'not touched this frame: nothing');
});

test('hidden chrome is written with hideChrome', () => {
  const poses = createPoses();
  const a = actor('a');
  poses.begin();
  poses.of(a).chrome = false;
  poses.end();
  assert.ok(a.calls.some((c) => c[0] === 'hideChrome'));
});

test('peek reads this frame\'s sum without touching', () => {
  const poses = createPoses();
  const a = actor('a');
  const b = actor('b');
  poses.begin();
  poses.of(a).offset.set(1, 2, 3);
  assert.deepEqual(poses.peek(a).offset.toArray(), [1, 2, 3]);
  assert.equal(poses.peek(b), null);
  poses.end();
  assert.deepEqual(b.calls, []);
  poses.begin();
  assert.equal(poses.peek(a), null, 'last frame\'s sum is not this frame\'s');
  poses.end();
});

test('figurines are kept apart', () => {
  const poses = createPoses();
  const a = actor('a');
  const b = actor('b');
  poses.begin();
  poses.of(a).yaw = 1;
  poses.of(b).yaw = 2;
  poses.end();
  assert.deepEqual(a.calls.find((c) => c[0] === 'turn'), ['turn', 1, 0, 0]);
  assert.deepEqual(b.calls.find((c) => c[0] === 'turn'), ['turn', 2, 0, 0]);
  assert.equal(poses.touched(), 2);
});

test('a figurine whose pose() throws does not stop the others', () => {
  const poses = createPoses();
  const bad = { id: 'x', pose: () => { throw new Error('gone'); } };
  const a = actor('a');
  poses.begin();
  poses.of(bad).yaw = 1;
  poses.of(a).yaw = 1;
  poses.end();
  assert.ok(a.calls.length > 0);
});
