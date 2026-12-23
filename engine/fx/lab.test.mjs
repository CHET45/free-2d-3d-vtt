// The lab: stand-ins placed in front of the camera, a dry cast built with the real prepareCast and played on the
// manual clock, stand-ins that keep a pose for one frame, real figurines when the stage names them, and a clear
// that leaves nothing behind. The runtime is a stand-in that records what it is asked to play.

import { dom } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';

const { createLab } = await import('./lab.ts');

const FT = 0.3048;

function setup({ real = [] } = {}) {
  const frames = [];
  const played = [];
  const framed = [];
  let dirty = 0;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(0, 10, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const root = dom.document.createElement('div');
  const realActors = new Map(real.map((f) => [f.id, f]));
  const host = {
    scene,
    camera,
    renderer: { domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) } },
    root,
    markDirty: () => dirty++,
    pickGround: () => new THREE.Vector3(0, 0, 0),
    groundBelow: (p) => new THREE.Vector3(p.x, 0, p.z),
    addFrame: (h) => {
      frames.push(h);
      return () => {};
    },
    actors: { handle: (id) => realActors.get(id) ?? null, handles: () => [...realActors.values()], pick: () => null, mark: () => {} },
    clock: { now: () => 1000 },
  };
  const handles = [];
  const fx = {
    play(ev, o) {
      const h = { id: ev.id, timeline: { duration: 1.5 }, resumed: 0, stopped: 0, t: 0, time() { return this.t; }, seek() {}, pause() {}, resume() { this.resumed++; }, stop() { this.stopped++; }, done: new Promise(() => {}) };
      played.push({ ev, o });
      handles.push(h);
      return h;
    },
  };
  const lab = createLab(host, fx, { frame: (position, target) => framed.push([position.clone(), target.clone()]) });
  return { lab, scene, root, frames, played, handles, framed, dirty: () => dirty };
}

const fx = { blocks: [{ type: 'burst' }] };
const ability = (target, range = null) => ({ id: 'zap', name: 'Удар', icon: { glyph: '✦', color: '#3366ff' }, range, target, fx });
const labGroup = (scene) => scene.getObjectByName('fx-lab');

test('a stage of kind token puts the caster on the left and one target the distance to its right', () => {
  const s = setup();
  s.lab.stage(ability({ kind: 'token' }, 20));
  const group = labGroup(s.scene);
  assert.equal(group.children.length, 2);
  const [caster, target] = group.children;
  assert.equal(caster.name, 'fx-lab-labcaster0');
  assert.equal(target.name, 'fx-lab-labtarget0');
  assert.ok(caster.position.x < target.position.x, 'the caster stands on the left of the camera');
  assert.ok(Math.abs(target.position.distanceTo(caster.position) - 20 * FT) < 1e-6);
  assert.equal(s.framed.length, 1, 'the default view frames the stage');
  assert.match(s.root.children[0].textContent, /^zap/);
});

test('with an area three targets stand inside it; count and distance are honoured', () => {
  const s = setup();
  s.lab.stage(ability({ kind: 'point', area: { shape: 'circle', radius: 10 } }));
  assert.equal(labGroup(s.scene).children.length, 4);
  s.lab.stage(ability({ kind: 'point', area: { shape: 'circle', radius: 10 } }), { count: 5, distance: 10, view: 'keep', caption: false });
  assert.equal(labGroup(s.scene).children.length, 6);
  assert.equal(s.framed.length, 1, 'view keep leaves the camera alone');
  assert.equal(s.root.children.length, 0, 'caption false shows no caption');
});

test('play builds a dry cast on the stand-ins and plays it on the manual clock', () => {
  const s = setup();
  const a = ability({ kind: 'self', area: { shape: 'circle', radius: 15 } });
  s.lab.stage(a);
  const handle = s.lab.play(a, { casterName: 'Аня', seed: 7, loop: true });
  const { ev, o } = s.played[0];
  assert.equal(ev.committed, false);
  assert.equal(ev.kind, 'self');
  assert.equal(ev.caster.token, 'labcaster0');
  assert.deepEqual(ev.targets.map((t) => t.token).sort(), ['labtarget0', 'labtarget1', 'labtarget2']);
  assert.equal(ev.seed, 7);
  assert.equal(o.clock, 'manual');
  assert.equal(o.loop, true);
  assert.ok(o.actors.handle('labcaster0'));
  assert.equal(handle.resumed, 1, 'a manual handle starts held, so the lab lets it run');
  assert.equal(s.lab.current, handle);
});

test('a second play stops the first and gets a fresh id', () => {
  const s = setup();
  const a = ability({ kind: 'token' });
  s.lab.play(a);
  s.lab.play(a);
  assert.notEqual(s.played[0].ev.id, s.played[1].ev.id);
  assert.equal(s.handles[0].stopped, 1);
});

test('a relocating preview lands on the floor one base short of the target', () => {
  const s = setup();
  const a = ability({ kind: 'token', relocate: 'caster' }, 20);
  s.lab.stage(a, { view: 'keep' });
  s.lab.play(a);
  const { ev } = s.played[0];
  assert.ok(ev.move);
  const gap = Math.hypot(ev.move.to[0] - ev.targets[0].p[0], ev.move.to[2] - ev.targets[0].p[2]);
  assert.ok(Math.abs(gap - 0.8) < 1e-6);
  assert.equal(ev.committed, false);
});

test('a stand-in keeps a pose for one frame', () => {
  const s = setup();
  const a = ability({ kind: 'token' });
  s.lab.stage(a, { view: 'keep' });
  s.lab.play(a);
  const actors = s.played[0].o.actors;
  const caster = actors.handle('labcaster0');
  const root = labGroup(s.scene).children[0];
  const rest = root.position.clone();
  caster.pose().carry(1, 0, 0);
  assert.equal(s.frames[0].tick(), true);
  assert.ok(Math.abs(root.position.x - rest.x - 1) < 1e-9);
  assert.ok(Math.abs(caster.feet(new THREE.Vector3()).x - rest.x - 1) < 1e-9);
  assert.ok(Math.abs(caster.feet(new THREE.Vector3(), false).x - rest.x) < 1e-9);
  assert.equal(s.frames[0].tick(), true, 'the frame after a pose puts it back');
  assert.ok(root.position.distanceTo(rest) < 1e-9);
  assert.equal(s.frames[0].tick(), false, 'at rest the lab draws nothing');
});

test('a stage that names real figurines plays on them, through the scene actors', () => {
  const fig = (id, x) => ({ id, visible: true, height: 1.7, radius: 0.4, kind: 'pawn', facing: () => 0, feet: (out) => out.set(x, 0, 0), pose: () => ({}) });
  const s = setup({ real: [fig('anya', 0), fig('foe', 4)] });
  const a = ability({ kind: 'token' });
  s.lab.stage(a, { caster: 'anya', targets: ['foe'], view: 'keep' });
  assert.equal(labGroup(s.scene).children.length, 0);
  s.lab.play(a);
  const { ev, o } = s.played[0];
  assert.equal(ev.caster.token, 'anya');
  assert.equal(ev.targets[0].token, 'foe');
  assert.equal(o.actors, undefined);
});

test('an explicit caster and aim need no stage', () => {
  const fig = (id, x) => ({ id, visible: true, height: 1.7, radius: 0.4, kind: 'pawn', facing: () => 0, feet: (out) => out.set(x, 0, 0), pose: () => ({}) });
  const s = setup({ real: [fig('anya', 0)] });
  s.lab.play(ability({ kind: 'point' }), { caster: 'anya', aim: { token: null, point: [3, 0, 0], targets: [], dest: null } });
  assert.deepEqual(s.played[0].ev.point, [3, 0, 0]);
  assert.equal(labGroup(s.scene).children.length, 0);
});

test('an aim that does not fit the ability is refused with the reason', () => {
  const s = setup();
  assert.throws(() => s.lab.play(ability({ kind: 'point' }), { caster: 'labcaster0', aim: { token: null, point: null, targets: [], dest: null } }));
});

test('clear removes stand-ins, caption, the clean-shot class and the preview', () => {
  const s = setup();
  const a = ability({ kind: 'token' });
  s.lab.stage(a, { hud: false });
  assert.ok(dom.document.body.classList.contains('fx-clean'));
  s.lab.play(a);
  s.lab.clear();
  assert.equal(labGroup(s.scene).children.length, 0);
  assert.equal(s.root.children.length, 0);
  assert.equal(dom.document.body.classList.contains('fx-clean'), false);
  assert.equal(s.lab.current, null);
  assert.equal(s.handles[0].stopped, 1);
});
