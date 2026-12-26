// The read-out of a move in 3D: the distance and the line of the speed under it are one count.

import { dom } from '../ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { NO_WAY, wayOf } from '../../../shared/diagonal.ts';
import { speedRing } from '../state/stride.ts';

const { createMoveMeasure } = await import('./measure.ts');

test('the distance of a move never argues with what is left of the speed, and is its own again without it', () => {
  dom.reset();
  const layer = document.createElement('div');
  const measure = createMoveMeasure(layer);
  const read = () => layer.children[0].children.map((n) => n.textContent);
  const go = (m, speed) => {
    const up = [0, 1, 0];
    measure.show(new THREE.Vector3(), new THREE.Vector3(m, 0, 0), new THREE.Vector3(), '#ffffff', up, up);
    const ring = speed ? speedRing(speed, NO_WAY, wayOf(m, 0)) : null;
    measure.note(ring?.text ?? null, ring?.over, ring?.way);
    return read();
  };
  assert.deepEqual(go(10.653, 35), ['10,5 м (35 фт)', 'осталось 0 м (0 фт)']);
  assert.deepEqual(go(1.53, 5), ['1,8 м (6 фт)', 'сверх скорости на 0,3 м (1 фт)']);
  assert.deepEqual(go(10.653), ['10,7 м (36 фт)']);
});
