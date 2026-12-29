// What one walks on, asked for by the page: found once, and a failure to find it leaves nobody waiting.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import type { AppContext } from '../app.ts';
import { LOOSE } from '../surfaces.ts';
import { walkedOf } from './walked.ts';

const page = (...groups: THREE.Object3D[]): AppContext => ({
  built: { levels: groups.map((group, i) => {
    group.userData[LOOSE] = i + 1 < groups.length ? 3 : Infinity;
    return { def: { id: `f${i}`, name: '', y: i * 3.2 }, group };
  }) },
  redraw() {},
}) as unknown as AppContext;
const slab = (y: number, x0: number, x1: number): THREE.Mesh => new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.2, 6).translate((x0 + x1) / 2, y - 0.1, 3));
const found = (ctx: AppContext, storey: number): Promise<void> => new Promise((done) => {
  const walked = walkedOf(ctx);
  walked.onFound(done);
  assert.equal(walked.on(storey), 'soon');
});

test('the height of the floor at a spot is that of the storey asked from, no more than a step up', async () => {
  const [hall, loft] = [new THREE.Group().add(slab(0, 0, 8), slab(0.4, 8, 12)), new THREE.Group().add(slab(3.2, 0, 6))];
  const ctx = page(hall, loft);
  await found(ctx, 0);
  await found(ctx, 1);
  const { heightAt } = walkedOf(ctx);
  const at = (x: number, near: number): number | null => {
    const y = heightAt(x, 3, near);
    return y === null ? null : Math.round(y * 100) / 100;
  };
  assert.deepEqual([at(3, 0), at(10, 0), at(3, 3.2), at(10, 3.2), at(20, 0)], [0, 0.4, 3.2, 0.4, null]);
});

test('a model that cannot be looked through is told of in the console, and the page goes on without its stairs', async (t) => {
  const { error } = console;
  const told: unknown[] = [];
  console.error = (...x) => void told.push(...x);
  t.after(() => { console.error = error; });
  const bad = slab(0, 0, 8);
  bad.geometry.boundingBox = new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(8, 0, 6));
  Object.defineProperty(bad.geometry.attributes.position, 'count', { get() { throw new Error('gone'); } });
  const ctx = page(new THREE.Group().add(bad));
  await found(ctx, 0);
  assert.equal(walkedOf(ctx).on(0), null);
  assert.equal(walkedOf(ctx).heightAt(3, 3, 0), null);
  assert.equal(told.length, 2);
});
