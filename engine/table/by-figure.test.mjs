// What stands by a figurine of a 3D page beside its name, the chips of what lasts on it and the numbers of its hit points:
// seen while its name may be, and always by who leads it. The real table, store and layers on a fake socket and app.

import { dom } from './ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';

const { card, settle, sheet, snapshot, tableBench, token } = await import('./ui/bench.mjs');
const { attachTokens, tokenLayer } = await import('./tokens/attach.ts');
const { attachLastingChips } = await import('./lasting-chips.ts');
const { attachHpFloats } = await import('./hp-floats.ts');

const LOOK = { kind: 'figure', color: '#3366cc', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };
const EFFECT = { id: 'e1', block: { type: 'code', effect: 'contour' }, color: '#ffffff', t0: 0, seed: 1, name: 'Туман', by: 't-foe', ends: null };

/** A 3D page with the figurines' layer and a camera, its frames held in `frames`. */
function page() {
  dom.reset();
  const b = tableBench({ role: 'player' });
  const { ctx } = b.app;
  const frames = new Set();
  Object.assign(ctx, {
    scene: new THREE.Scene(), def: { lighting: 'night' }, device: { coarse: false, reducedMotion: false, weak: false }, state: { quality: true, labels: true },
    shownAt: () => true, footing: () => false, pickGround: () => null,
    addFrame: (f) => (frames.add(f), () => frames.delete(f)),
  });
  const canvas = Object.assign(document.createElement('canvas'), { clientWidth: 1366, clientHeight: 768, size: { width: 1366, height: 768 } });
  Object.assign(ctx.renderer, { domElement: canvas, capabilities: { getMaxAnisotropy: () => 16 }, compileAsync: async (o) => o });
  ctx.rig.camera.updateMatrixWorld();
  attachTokens(b.table);
  return { b, ctx, frames };
}

test('by another\'s figurine whose name an effect took nothing tells its place; the own one keeps its chips', async (t) => {
  const { b, ctx, frames } = page();
  const chips = attachLastingChips(b.table);
  const floats = attachHpFloats(b.table);
  t.after(() => {
    chips.dispose();
    floats.dispose();
  });
  const foe = (hp) => token('t-foe', 'foe', { p: [1, 0, 0], effects: [EFFECT], hp: { hp, hpMax: 20, hpTemp: 0 } });
  b.connect(snapshot({ chars: [sheet('rin', 'Рин', { look: LOOK }), card('foe', 'Гоблин', { kind: 'npc', hp: null, look: LOOK })], tokens: [token('t-rin', 'rin', { effects: [{ ...EFFECT, id: 'e2' }] }), foe(20)] }));
  await settle();
  /** One frame; what stands by the foe and by the own one: chips and numbers. */
  const frame = (hidden) => {
    for (const f of frames) f.tick?.(1 / 60, 0);
    if (hidden) for (const id of ['t-foe', 't-rin']) tokenLayer(ctx).manager.handle(id).pose().hideChrome();
    for (const f of frames) f.place?.(1366, 768);
    const row = (id) => !document.querySelector(`.lc-row[data-token="${id}"]`).hidden;
    return [row('t-foe'), row('t-rin'), document.querySelectorAll('.hp-float').filter((n) => !n.hidden).length];
  };
  frame(false);
  b.delta({ tokens: [foe(15)] });
  dom.flush();
  assert.deepEqual(frame(false), [true, true, 1]);
  assert.deepEqual(frame(true), [false, true, 0]);
  b.delta({ tokens: [foe(9)] });
  dom.flush();
  assert.deepEqual(frame(true), [false, true, 0]);
  assert.deepEqual(frame(false).slice(0, 2), [true, true]);
});

test('on a television in 3D the number of a row is not shown on the figurine that stands before its own', async (t) => {
  t.after(() => document.documentElement.classList.remove('tv'));
  const { b, ctx, frames } = page();
  document.documentElement.classList.add('tv');
  const chips = attachLastingChips(b.table);
  t.after(() => chips.dispose());
  ctx.rig.camera.position.set(0, 8, 12);
  ctx.rig.camera.lookAt(0, 0, 0);
  ctx.rig.camera.updateMatrixWorld();
  const rin = (z) => token('t-rin', 'rin', { p: [0, 0, z] });
  b.connect(snapshot({
    chars: [sheet('rin', 'Рин', { look: LOOK }), card('foe', 'Гоблин', { kind: 'npc', hp: null, look: LOOK })],
    tokens: [token('t-foe', 'foe', { p: [0, 0, 0], effects: [EFFECT, { ...EFFECT, id: 'e2', name: 'Метка' }] }), rin(-3)],
  }));
  await settle();
  const { manager } = tokenLayer(ctx);
  /** Whether the row of the foe is there with Рин before it, her middle where the row would stand, or behind it. */
  const shown = (z) => {
    manager.move('t-rin', [0, 0, z], 0, { snap: true });
    for (const f of frames) f.tick?.(1 / 60, 0);
    for (const f of frames) f.place?.(1366, 768);
    return !document.querySelector('.lc-row[data-token="t-foe"]').hidden;
  };
  assert.equal(shown(-3), true);
  const y = (v) => v.project(ctx.rig.camera).y;
  const feet = y(new THREE.Vector3(0, 0, 0)) - 0.03;
  let z = 0;
  while (z < 6 && (manager.move('t-rin', [0, 0, z], 0, { snap: true }), y(manager.handle('t-rin').anchor('chest', new THREE.Vector3(), false)) > feet)) z += 0.05;
  assert.ok(z > 0 && z < 6, String(z));
  assert.equal(shown(z), false);
});
