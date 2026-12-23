// Carrying on a page: the frames of the page's own build agree with what the GM page sends the server, a passenger is
// drawn where its carrier is on its timed move, a thing in a figurine's hand follows the figurine as the token layer
// draws it, and nothing is drawn away from its record while nothing above it moves. Store, pieces and app are fakes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import '../ui/fake-html.mjs';

const { pageCarry, pageFrames } = await import('./carrying.ts');

const CRATE = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#8a6d4b' }] } };

const view = (id, body, over = {}) => ({
  view: 'public', rev: 1, id, body, name: id, note: '', p: [0, 0, 0], ry: 0, s: 1, solid: true, walk: false,
  aura: null, wreck: null, rounds: null, by: '', since: 0, wear: 0, ...over,
});

/** A platform piece as built: pivot at the middle of its top 1 m up, a 3 × 3 m slab below it. */
function fakeCtx() {
  const box = new THREE.Box3(new THREE.Vector3(-1.5, 0.8, -1.5), new THREE.Vector3(1.5, 1, 1.5));
  const platform = { key: 'platform', kind: 'thing', def: { name: 'Платформа', walk: true }, level: 'ground', pivot: new THREE.Vector3(0, 1, 0), box, parts: [] };
  return {
    built: { origin: new THREE.Vector3(0, 0, 0), pieces: new Map() },
    pieces: { list: () => [platform], get: (k) => (k === 'platform' ? platform : undefined) },
  };
}

function fakeTable(objects, tokens = []) {
  const ctx = fakeCtx();
  const o = new Map(objects.map((x) => [x.id, x]));
  const t = new Map(tokens.map((x) => [x.id, x]));
  return { ctx, store: { object: (id) => o.get(id), token: (id) => t.get(id), objects: () => [...o.values()], tokens: () => [...t.values()] } };
}

test('pageFrames: the page reads the frames of its build as the sight geometry does', () => {
  const src = pageFrames(fakeCtx());
  assert.deepEqual(src.frames.get('platform'), { key: 'platform', origin: [0, 1, 0], min: [-1.5, -0.2, -1.5], max: [1.5, 0, 1.5] });
});

test('ridePose: a passenger follows its carrier\'s timed move, then stands on its record; a figurine carrier without a layer is its record', () => {
  const motion = { from: { p: [0, 0, 0], ry: 0 }, to: { p: [0, 0, -4], ry: 0 }, t0: 1000, dur: 2000, curve: 'linear' };
  const platform = view('platform', { kind: 'piece' }, { p: [0, 0, -4], walk: true, motion });
  const crate = view('crate', CRATE, { p: [0.5, 1, -3.5], carrier: { kind: 'object', id: 'platform', offset: [0.5, 0, 0.5], ry: 0 } });
  const held = view('core', CRATE, { p: [-0.25, 1, 0.2], carrier: { kind: 'token', id: 't1', offset: [0, 0, 0], ry: 0 } });
  const tokens = [{ id: 't1', char: 'c', p: [0, 0, 0], ry: 0, label: null, hidden: false, vitals: null, rev: 1 }];
  const carry = pageCarry(fakeTable([platform, crate, held], tokens));
  const mid = carry.ridePose(crate, 2000);
  assert.ok(mid !== null);
  assert.deepEqual(mid.p.map((x) => Math.round(x * 1000) / 1000), [0.5, 1, -1.5]);
  assert.deepEqual(carry.ridePose(crate, 500)?.p, [0.5, 1, 0.5], 'before the start: where the move starts');
  assert.equal(carry.ridePose(crate, 3000 + 1), null, 'after the end: its record');
  assert.equal(carry.ridePose(held, 2000), null, 'the hand is where its record says');
  assert.equal(carry.ridePose(platform, 2000), null, 'nothing carries the platform');
});

test('ridePose: a thing thrown into a hand flies its own arc (the layer plays it), and what hangs under it flies with it', () => {
  const arc = { from: { p: [5, 0, 5], ry: 0 }, to: { p: [-0.25, 1, 0.2], ry: 0 }, t0: 1000, dur: 1000, curve: 'arc', apex: 2 };
  const core = view('core', CRATE, { p: [-0.25, 1, 0.2], carrier: { kind: 'token', id: 't1', offset: [0, 0, 0], ry: 0 }, motion: arc });
  const tag = view('tag', CRATE, { p: [-0.25, 0.5, 0.2], carrier: { kind: 'object', id: 'core', offset: [0, -0.5, 0], ry: 0 } });
  const tokens = [{ id: 't1', char: 'c', p: [0, 0, 0], ry: 0, label: null, hidden: false, vitals: null, rev: 1 }];
  const carry = pageCarry(fakeTable([core, tag], tokens));
  assert.equal(carry.ridePose(core, 1500), null, 'its own move: drawn by poseAt, not by the hand');
  const under = carry.ridePose(tag, 1500);
  assert.ok(under !== null);
  // the middle of the arc: halfway along the straight line and 2 m above it
  assert.deepEqual(under.p.map((x) => Math.round(x * 1000) / 1000), [2.375, 2.5 - 0.5, 2.6]);
  assert.equal(carry.ridePose(core, 2500), null, 'landed: in the hand where its record says');
  assert.equal(carry.ridePose(tag, 2500), null);
});
