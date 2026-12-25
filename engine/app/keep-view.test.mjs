// Dev mode: the look at the scene over a reload of the page.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { keepView, readKept } from './keep-view.ts';

/** A page of a scene with an upper level; `levels`: their ids. */
function page(storage, { reloaded = true, levels = ['ground', 'upper'] } = {}) {
  const heard = new Map();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(1, 2, 3);
  const controls = { target: new THREE.Vector3(0, 0, 0) };
  const state = { cutaway: true, labels: true };
  for (const id of levels.slice(1)) state[`level:${id}`] = true;
  const s = { view: 'main', frames: [], shown: [] };
  const ctx = {
    def: { views: [{ id: 'main' }, { id: 'side' }] },
    state,
    built: { levels: levels.map((id) => ({ def: { id } })) },
    rig: { camera, controls, flyTo: (v) => (camera.position.copy(v.position), controls.target.copy(v.target), 0) },
    ui: { setView: (id) => (s.view = id) },
    setToggle: (id, v) => (state[id] = v),
    showLevel: (id) => {
      s.shown.push(id);
      camera.position.y += 5; // a raised map lifts the look with the floor
      ctx.built.levels.slice(1).forEach((l) => (state[`level:${l.def.id}`] = true));
    },
    addFrame: (h) => (s.frames.push(h), () => s.frames.splice(s.frames.indexOf(h), 1)),
  };
  const window = { addEventListener: (type, fn) => heard.set(type, fn), removeEventListener: (type) => heard.delete(type) };
  keepView(ctx, { key: 'k', storage, reloaded, window });
  return { ctx, s, state, camera, controls, fire: (type) => heard.get(type)?.(), tick: (dt) => s.frames.slice().forEach((f) => f.tick(dt)) };
}
const box = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
};

test('the camera, the levels, the cutaway and the view are as the page before left them', () => {
  const storage = box();
  const a = page(storage);
  a.camera.position.set(7, 8, 9);
  a.controls.target.set(4, 0, 4);
  a.ctx.ui.setView('side');
  a.ctx.setToggle('cutaway', false);
  a.ctx.setToggle('level:upper', false);
  a.fire('pagehide');
  const b = page(storage);
  assert.deepEqual(b.camera.position.toArray(), [7, 8, 9]);
  assert.deepEqual(b.controls.target.toArray(), [4, 0, 4]);
  assert.equal(b.s.view, 'side');
  assert.deepEqual(b.state, { cutaway: false, labels: true, 'level:upper': false });
  b.tick(2);
  assert.deepEqual(b.s.shown, [], 'the floor is right already');
  assert.equal(b.s.frames.length, 0, 'nothing is left running');
});

test('a page opened afresh starts with the first view, and what cannot be read is left alone', () => {
  const storage = box();
  const a = page(storage);
  a.camera.position.set(7, 8, 9);
  a.fire('pagehide');
  assert.deepEqual(page(storage, { reloaded: false }).camera.position.toArray(), [1, 2, 3]);
  for (const raw of [null, '', '{', '{}', '{"position":[1,null,2],"target":[0,0,0],"floor":"a","switches":{}}']) assert.equal(readKept(raw), null);
});

test('a view and a level the edited scene has no more are dropped', () => {
  const storage = box();
  const a = page(storage);
  a.ctx.ui.setView('side');
  a.fire('pagehide');
  const kept = JSON.parse(storage.getItem('k'));
  storage.setItem('k', JSON.stringify({ ...kept, view: 'gone', switches: { ...kept.switches, 'level:gone': true } }));
  const b = page(storage);
  assert.equal(b.s.view, null);
  assert.equal('level:gone' in b.state, false);
});

test('a floor of a raised map is chosen when it has come, with the camera where it was', () => {
  const storage = box();
  const a = page(storage, { levels: ['ground', 'floor-2'] });
  a.camera.position.set(0, 12, 0);
  a.fire('pagehide');
  const b = page(storage, { levels: ['ground'] });
  b.tick(3);
  assert.deepEqual(b.s.shown, []);
  b.ctx.built.levels.push({ def: { id: 'floor-2' } });
  b.tick(0.5);
  b.tick(0.6);
  assert.deepEqual(b.s.shown, ['floor-2']);
  assert.deepEqual(b.camera.position.toArray(), [0, 12, 0]);

  const c = page(storage, { levels: ['ground'] });
  c.fire('wheel');
  c.ctx.built.levels.push({ def: { id: 'floor-2' } });
  c.tick(2);
  assert.deepEqual(c.s.shown, [], 'the page was taken in hand');
});
