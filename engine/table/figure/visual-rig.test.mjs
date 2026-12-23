// A look of kind rig in a slot: the scene's rig is made and shown, its skin, quality and stats go through, the scale of
// the look does not apply, and a rig the scene does not offer is a grey pawn with the reason told.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { installCanvas } from './fake-dom.mjs';
import { createVisualSlot } from './visual.ts';

installCanvas();

const look = (over = {}) => ({ kind: 'rig', rig: 'puppet', color: '#335577', scale: 2, figure: null, image: null, model: null, standee: null, modelYaw: 0, ...over });
const info = { name: 'Кукла', portrait: null };

/** A rig that writes down what it is told. */
function fakeRig() {
  const r = {
    object: new THREE.Group(),
    metrics: { height: 1.8, chest: 1.2, head: 1.6, hand: [-0.4, 1, 0.3], radius: 0.6 },
    frames: [],
    skin: null,
    quality: null,
    disposed: 0,
    update(f) {
      r.frames.push(f);
    },
    handPoint: () => [0, 1, 0],
    setSkin(s) {
      r.skin = s.opacity;
    },
    setQuality(h) {
      r.quality = h;
    },
    stats: () => ({ triangles: 123, drawCalls: 2, textureBytes: 0 }),
    dispose() {
      r.disposed++;
    },
  };
  return r;
}

function env(rigs) {
  return {
    assetUrl: (id) => '/media/' + id, quality: true, weak: false, lighting: 'day', anisotropy: 4, viewport: new THREE.Vector2(800, 600),
    invalidate() {},
    rig: (id) => rigs[id] ?? null,
  };
}

test('a rig look shows the scene\'s rig: made with the env, ready, the size of its rules, skin and quality passed on', () => {
  const made = [];
  const e = env({ puppet: (en) => (made.push(en), made.at(-1) && fakeRig()) });
  const slot = createVisualSlot(look(), info, e);
  assert.equal(made.length, 1);
  assert.equal(made[0], e);
  assert.equal(slot.kind, 'rig');
  assert.equal(slot.status, 'ready');
  assert.equal(slot.problem, null);
  assert.equal(slot.billboard, false);
  assert.ok(slot.rig);
  assert.equal(slot.object.children[0], slot.rig.object);
  // the look's scale 2 does not stretch a rig
  assert.equal(slot.object.scale.x, 1);
  assert.equal(slot.metrics.height, 1.8 + 0.05);
  slot.setSkin({ opacity: 0.4, tint: new THREE.Color(), tintAmount: 0 });
  assert.equal(slot.rig.skin, 0.4);
  slot.setQuality(false);
  assert.equal(slot.rig.quality, false);
  assert.deepEqual(slot.stats(), { triangles: 123, drawCalls: 2, textureBytes: 0 });
});

test('a rig the scene does not offer is a grey pawn, with the reason for the GM; one named later is shown', () => {
  const rigs = {};
  const slot = createVisualSlot(look({ rig: 'ghost' }), info, env(rigs));
  assert.equal(slot.kind, 'pawn');
  assert.equal(slot.rig, null);
  assert.equal(slot.status, 'fallback');
  assert.equal(slot.problem, 'В сцене нет рига «ghost»');
  const bare = createVisualSlot(look({ rig: undefined }), info, env(rigs));
  assert.equal(bare.problem, 'Риг не выбран');
  // without a registry at all (a page of another scene)
  const none = createVisualSlot(look(), info, { ...env(rigs), rig: undefined });
  assert.equal(none.kind, 'pawn');
  rigs.ghost = () => fakeRig();
  slot.setLook(look({ rig: 'ghost', color: '#112233' }), info);
  assert.equal(slot.kind, 'rig');
  // another rig the scene does not offer: the pawn again
  slot.setLook(look({ rig: 'puppet' }), info);
  assert.equal(slot.kind, 'pawn');
  rigs.puppet = () => fakeRig();
  slot.setLook(look({ rig: 'puppet', color: '#445566' }), info);
  assert.equal(slot.kind, 'rig');
  assert.equal(slot.problem, null);
});

test('switching away from a rig disposes it; the slot\'s rig follows what is shown', () => {
  let rig = null;
  const slot = createVisualSlot(look(), info, env({ puppet: () => (rig = fakeRig()) }));
  assert.equal(slot.rig, rig);
  slot.setLook(look({ kind: 'figure' }), info);
  assert.equal(rig.disposed, 1);
  assert.equal(slot.rig, null);
  assert.equal(slot.kind, 'figure');
  slot.setLook(look(), info);
  const second = slot.rig;
  assert.ok(second && second !== null);
  slot.dispose();
  assert.equal(second.disposed, 1);
  assert.equal(slot.rig, null);
});
