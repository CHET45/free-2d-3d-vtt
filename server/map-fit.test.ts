// The table carried along when the map of a 2D scene gets another size.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ObjectsFile } from '../shared/model.ts';
import { fitWorld } from './map-fit.ts';
import { objectWorld, record } from './objects-testkit.ts';
import { emptyObjects } from './objects.ts';

const env = (): ObjectsFile => ({
  ...emptyObjects('example'),
  objects: [
    record('crate0000001', { p: [2, 0, 4] }),
    { ...record('cart00000001', { p: [1, 0.5, 1] }), traits: { route: { stops: [{ id: 'a', label: 'Склад', p: [3, 0, 3], ry: 0 }] } } },
  ],
  undo: [{ label: 'сдвиг', at: 1, objects: [{ id: 'crate0000001', was: record('crate0000001', { p: [1, 0, 1] }) }], tokens: [{ id: 't-kei', was: { p: [0, 0, 2], ry: 0 } }] }],
});

test('figurines, things, their stops, the undo and the fog land on the same spot of the picture', () => {
  const kept: string[] = [];
  const w = objectWorld({ env: env(), kept });
  w.setMask({ base: 'open', actions: [{ kind: 'poly', mode: 'close', points: [[0, 0], [4, 0], [4, 4]] }, { kind: 'stroke', mode: 'open', r: 1, points: [[2, 2]] }] });
  const masked = w.masked([3, 0, 1]);
  fitWorld(w, 2, 2);
  assert.deepEqual([w.token('t-kei')?.p, w.token('t-shade')?.p], [[0, 0, 8], [8, 0, 0]]);
  assert.deepEqual([w.object('crate0000001')?.p, w.object('cart00000001')?.p], [[4, 0, 8], [2, 0.5, 2]]);
  assert.deepEqual(w.object('cart00000001')?.traits.route?.stops[0].p, [6, 0, 6]);
  assert.deepEqual(w.env.undo[0].objects[0].was?.p, [2, 0, 2]);
  assert.deepEqual(w.env.undo[0].tokens?.[0].was?.p, [0, 0, 4]);
  assert.deepEqual(w.mask().actions[0].points, [[0, 0], [8, 0], [8, 8]]);
  assert.deepEqual(w.mask().actions[1], { kind: 'stroke', mode: 'open', r: 2, points: [[4, 4]] });
  assert.equal(w.masked([6, 0, 2]), masked);
  assert.equal(kept.length, 1, 'the things as they were are in the backups');
});

test('another shape of the picture moves along each side by its own measure; the same size changes nothing', () => {
  const w = objectWorld({ env: env() });
  fitWorld(w, 1, 0.5);
  assert.deepEqual([w.token('t-kei')?.p, w.object('crate0000001')?.p], [[0, 0, 2], [2, 0, 2]]);
  const { env: was, maskRev } = w;
  fitWorld(w, 1, 1);
  assert.equal(w.env, was);
  assert.equal(w.maskRev, maskRev);
});
