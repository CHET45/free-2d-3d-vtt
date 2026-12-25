// The game master reads which part of the scene an error stopped, by a name he knows.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { sceneFault } from './scene-fault.ts';

const loop = (o) => ({ run() {}, part: null, at: null, ...o });
const moved = new THREE.Group();
moved.position.set(10, 0, 1);
const built = {
  loops: [loop({ part: 'hall' }), loop({ at: [1, 0, 0] }), loop({ at: moved }), loop({ at: [50, 0, 0] }), loop({})],
  places: [{ name: 'Камин', target: new THREE.Vector3(0, 1, 0) }, { name: 'Пруд', target: new THREE.Vector3(10, 0, 0) }],
  actions: [{ id: 'gate', label: 'Открыть ворота' }],
};
const part = (what) => sceneFault(what, new Error('boom'), built).part;

test('a loop is named by its part of the map, else by the place near it, else by its number', () => {
  assert.equal(part('ambient loop 1'), 'анимация части «hall»');
  assert.equal(part('ambient loop 2'), 'анимация у места «Камин»');
  assert.equal(part('ambient loop 3'), 'анимация у места «Пруд»');
  assert.equal(part('ambient loop 4'), 'фоновая анимация № 4 по порядку в файле сцены');
  assert.equal(part('ambient loop 5'), 'фоновая анимация № 5 по порядку в файле сцены');
});

test('an action is named by its button, anything else by the engine\'s own name; the line has the error', () => {
  assert.equal(part('action "gate"'), 'действие «Открыть ворота»');
  assert.equal(part('rig of the figurine wolf'), 'движение на столе (rig of the figurine wolf)');
  assert.equal(sceneFault('action "gate"', new Error('boom'), built).line, 'Остановлено из-за ошибки: действие «Открыть ворота». boom');
});
