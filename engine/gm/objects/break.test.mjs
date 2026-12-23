// The break of the GM page: what it cuts of an object as it stands, from where it throws the pieces, in which style,
// and that the same object breaks the same way. The pieces themselves are tested in shared/objects/fracture.test.ts.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
// break.ts imports lit-html for its menu: the fake page hosts it
import '../../table/ui/fake-html.mjs';
import { viewV2 } from '../../table/objects/view-kit.mjs';

const { computeBreak, breakBoxOf, ownStyle, debrisOn, setDebris } = await import('./break.ts');

/** The GM's switch «Обломки при разрушении» on for `fn`, in a storage of its own. */
async function withDebris(fn) {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  try {
    setDebris(true);
    return await fn(store);
  } finally {
    delete globalThis.localStorage;
  }
}

test('without the switch «Обломки при разрушении» a break leaves no pieces; the switch is off at first and remembered', async () => {
  const { table } = doorTable();
  assert.equal(debrisOn(), false, 'a page without storage has it off');
  assert.deepEqual(await computeBreak(table, {}, 'door-hub'), { wreck: { colors: [], pieces: [] }, rest: [] });
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  try {
    assert.equal(debrisOn(), false, 'off until the GM turns it on');
    setDebris(true);
    assert.equal(debrisOn(), true);
    assert.ok((await computeBreak(table, {}, 'door-hub')).wreck.pieces.length >= 3);
    setDebris(false);
    assert.equal(debrisOn(), false);
    assert.deepEqual((await computeBreak(table, {}, 'door-hub')).wreck.pieces, []);
  } finally {
    delete globalThis.localStorage;
  }
});

function doorTable() {
  const pivot = new THREE.Vector3(5, 0, 0);
  const box = new THREE.Box3(new THREE.Vector3(4.5, 0, -0.025), new THREE.Vector3(5.5, 2.2, 0.025));
  const piece = { key: 'door-hub', kind: 'thing', def: { name: 'Дверь', note: 'Стальная дверь с табличкой', solid: true, walk: false }, level: 'ground', pivot, box, parts: [{ box, color: '#556677', mat: 'matte', foot: null }] };
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(5, 6, 8);
  return { piece, table: { store: { object: () => undefined }, ctx: { pieces: { get: (k) => (k === 'door-hub' ? piece : undefined) }, rig: { camera } } } };
}

test('with the switch on the GM page cuts a door piece where it stands, away from its camera; the same door breaks the same way', () => withDebris(async () => {
  const { piece, table } = doorTable();
  const found = breakBoxOf(table, 'door-hub');
  assert.deepEqual({ box: found.box, floor: found.floor, colors: found.colors }, { box: { c: [5, 1.1, 0], half: [0.5, 1.1, 0.025], ry: 0 }, floor: 0, colors: ['#556677'] });
  const a = await computeBreak(table, {}, 'door-hub');
  const b = await computeBreak(table, {}, 'door-hub');
  assert.deepEqual(a, b);
  assert.ok(a.wreck.pieces.length >= 3);
  // a steel door: few parts, what stands stays, the loose ones fall away from the camera on the south
  for (const p of a.wreck.pieces) if (Math.hypot(p.p[0] - p.o[0], p.p[2] - p.o[2]) > 0.25) assert.ok(p.p[2] < 0, 'away from the camera on the south');
  // an open door breaks where it stands open: turned a quarter about its hinge on the west edge
  const open = viewV2({ view: 'gm', id: 'door-hub', name: 'Дверь', note: '', body: { kind: 'piece' }, p: [0, 0, 0], ry: 0, s: 1, mech: { kind: 'door', hinge: [-0.5, 0], angle: Math.PI / 2 }, state: { v: 'open', from: 'closed', since: 0 } });
  table.store.object = () => open;
  const turned = breakBoxOf(table, 'door-hub');
  assert.ok(Math.abs(turned.box.c[0] - 4.5) < 1e-9 && Math.abs(turned.box.c[2] + 0.5) < 1e-9 && Math.abs(turned.box.ry - Math.PI / 2) < 1e-9, JSON.stringify(turned));
  const wall = { ...piece, key: 'w', kind: 'wall' };
  table.ctx.pieces.get = () => wall;
  table.store.object = () => undefined;
  assert.equal(breakBoxOf(table, 'w'), null);
  assert.deepEqual((await computeBreak(table, {}, 'w')).wreck, { colors: [], pieces: [] });
}));

test('the style: what the scene file declares, else what the object is made of; a style asked for wins', () => withDebris(async () => {
  const { piece, table } = doorTable();
  assert.equal(ownStyle(breakBoxOf(table, 'door-hub')), 'metal', 'a steel door by its line');
  piece.def = { ...piece.def, note: '' };
  piece.parts = [{ ...piece.parts[0], color: '#a07a4a' }];
  assert.equal(ownStyle(breakBoxOf(table, 'door-hub')), 'wood', 'a brown door by its colour');
  piece.def.breaks = 'glass';
  assert.equal(ownStyle(breakBoxOf(table, 'door-hub')), 'glass', 'the scene file says so');
  const glass = await computeBreak(table, {}, 'door-hub');
  const stone = await computeBreak(table, {}, 'door-hub', { style: 'stone' });
  assert.notDeepEqual(stone.wreck, glass.wreck);
  assert.deepEqual((await computeBreak(table, {}, 'door-hub')).wreck, glass.wreck);
  // a drawn crate of the library: wood, its two browns heaviest first
  const crate = { view: 'gm', id: 'c1', name: 'Ящик', note: '', body: { kind: 'shape', shape: { kind: 'parts', parts: [
    { kind: 'box', size: [0.8, 0.8, 0.8], at: [0, 0, 0], color: '#a07a4a' }, { kind: 'box', size: [0.82, 0.08, 0.82], at: [0, 0.04, 0], color: '#8a6438' },
  ] } }, p: [1, 0, 1], ry: 0, s: 1 };
  table.store.object = () => crate;
  const found = breakBoxOf(table, 'c1');
  assert.deepEqual(found.colors, ['#a07a4a', '#8a6438']);
  assert.equal(ownStyle(found), 'wood');
}));
