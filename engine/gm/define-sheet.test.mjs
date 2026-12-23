// g.sheet: hit points, durability and notes of the pieces of the scene file, kept in GmData.sheets by key.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createBuilder } from '../scene.ts';
import { room } from '../room.ts';
import { runGm } from './define.ts';

function scene() {
  const made = {};
  const m = new Proxy(made, { get: (_t, k) => (made[k] ??= new THREE.MeshStandardMaterial()) });
  const def = { title: 't', views: [{ id: 'v', label: 'v', position: [0, 5, 5], target: [0, 0, 0] }], build() {} };
  const { builder: b } = createBuilder(def, new THREE.Scene(), m);
  room(b, { outline: [[0, 0], [4, 0], [4, 4], [0, 4]], height: 3, outer: m.siding, floor: m.floor });
  b.object({ id: 'chest', name: 'Сундук' }, (k) => k.block(1, 0.5, 0.6, m.darkWood, 2, 0, 2));
  return b;
}

test('g.sheet fills GmData.sheets for things, sides and floors, with defaults', () => {
  const data = runGm((g) => {
    g.sheet('chest', { hp: 15, tough: 3, gmNotes: 'Внутри дневник.' });
    g.sheet('room-wall-1', { hp: 40, tough: 10, shatter: false });
    g.sheet('room-floor', {});
  }, scene());
  assert.deepEqual(data.sheets, {
    chest: { hp: 15, tough: 3, shatter: true, gmNotes: 'Внутри дневник.' },
    'room-wall-1': { hp: 40, tough: 10, shatter: false, gmNotes: '' },
    'room-floor': { hp: 0, tough: 0, shatter: false, gmNotes: '' },
  });
});

test('g.sheet takes the notes as «heading → text» and keeps them as one text of sections «# Заголовок»', () => {
  const data = runGm((g) => g.sheet('chest', { gmNotes: { 'Что это': 'Сундук ректора.', 'Взлом': 'Ловкость Сл 13.' } }), scene());
  assert.equal(data.sheets.chest.gmNotes, '# Что это\nСундук ректора.\n\n# Взлом\nЛовкость Сл 13.');
});

test('a GM layer without sheets has an empty record', () => {
  assert.deepEqual(runGm(() => {}, scene()).sheets, {});
  assert.deepEqual(runGm(undefined, scene()).sheets, {});
});

test('an unknown key throws while the layer is built, with the key', () => {
  assert.throws(() => runGm((g) => g.sheet('chets', { hp: 5 }), scene()), /chets/);
  assert.throws(() => runGm((g) => g.sheet('room-wall-9', { hp: 5 }), scene()), /room-wall-9/);
});

test('a second sheet for one key throws', () => {
  assert.throws(() => runGm((g) => {
    g.sheet('chest', { hp: 5 });
    g.sheet('chest', { hp: 6 });
  }, scene()), /chest/);
});

test('g.sheet keeps behaviours, the secret ones among them, only when given', () => {
  const data = runGm((g) => {
    g.sheet('chest', { hp: 8, traits: { container: { inside: 'Дневник ректора' }, trap: { armed: true, note: 'Игла с ядом' } } });
    g.sheet('room-floor', {});
  }, scene());
  assert.deepEqual(data.sheets.chest.traits, { container: { inside: 'Дневник ректора' }, trap: { armed: true, note: 'Игла с ядом' } });
  assert.equal('traits' in data.sheets['room-floor'], false);
});

test('g.sheet refuses an unknown behaviour, one that does not read and one that does not suit the piece', () => {
  assert.throws(() => runGm((g) => g.sheet('chest', { traits: { flying: {} } }), scene()), /chest.*flying/);
  assert.throws(() => runGm((g) => g.sheet('chest', { traits: { trap: { armed: 'да' } } }), scene()), /chest.*trap/);
  // a side of a room holds nothing
  assert.throws(() => runGm((g) => g.sheet('room-wall-1', { traits: { container: { inside: 'Ниша' } } }), scene()), /room-wall-1.*container/);
});

test('g.rigs keeps the GM\'s buttons and names of the scene\'s rigs in GmData, never in the public rig file', async () => {
  const data = runGm((g) => g.rigs({ puppet: { label: 'Кукла', acts: [{ id: 'wave', label: 'Помахать' }] } }), scene());
  assert.deepEqual(data.rigs, { puppet: { label: 'Кукла', acts: [{ id: 'wave', label: 'Помахать' }] } });
  assert.deepEqual(runGm(undefined, scene()).rigs, {});
  // the example scene's public rig file offers the rig alone: its labels are the GM layer's
  const pub = await import('../../scenes/example/rig/index.ts');
  assert.deepEqual(Object.keys(pub), ['rigs']);
});
