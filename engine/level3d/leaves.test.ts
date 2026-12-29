// Doors nobody called doors are told by their shape and by the doorway; what is only as large as a door is not one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { drain } from '../core/steps.ts';
import { loadAssets } from '../scene-assets.ts';
import { leavesSteps } from './leaves.ts';
import { partsOf } from './model.ts';
import { sizedBy, readLevelFile } from '../../shared/level-file.ts';
import { HOUSE, levelGlb, scaled, TWO_STOREYS } from '../../shared/level-testkit.ts';
import type { Block, Piece } from '../../shared/level-testkit.ts';

async function leaves(pieces: Piece[], scale = 1): Promise<string[]> {
  const read = readLevelFile(levelGlb(pieces));
  assert.ok(read.ok);
  const file = new Uint8Array(Buffer.concat(read.value.parts)).buffer;
  const [model] = (await loadAssets({ x: '' }, { read: async () => file, pictures: false })).values();
  return drain(leavesSteps(partsOf(model, new THREE.Matrix4()), sizedBy(read.value.tree, 0, [])!.tree, scale)).map((n) => pieces[Number(n.slice(1))].name!);
}
const part = (name: string, ...blocks: Block[]): Piece => ({ name, blocks });

test('a leaf in a doorway is found on every storey and in any units; a gate has two', async () => {
  assert.deepEqual(await leaves(HOUSE), ['Door_01']);
  assert.deepEqual(await leaves(scaled(TWO_STOREYS, 100), 0.01), ['Door_01', 'Door_02']);
  assert.deepEqual(await leaves(HOUSE, 3), [], 'not the size of a door');
  const [floor, walls, roof] = HOUSE;
  const gate = [part('L', [[5.97, 0, 2.5], [6.03, 2.1, 3]]), part('R', [[5.97, 0, 3.01], [6.03, 2.1, 3.5]])];
  assert.deepEqual(await leaves([floor, walls, roof, ...gate]), [], 'half a metre is too narrow for a leaf');
  const wide: Block[] = [[[5.9, 0, 0], [6.1, 3, 2]], [[5.9, 0, 4], [6.1, 3, 6]]];
  assert.deepEqual(await leaves([floor, part('Wall', ...wide), part('L', [[5.97, 0, 2], [6.03, 2.1, 2.99]]), part('R', [[5.97, 0, 3], [6.03, 2.1, 4]])]), ['L', 'R']);
});

test('a picture, a cupboard, a screen, a filler of the wall and the panels of a kit are not doors', async () => {
  const [floor, walls, roof] = HOUSE;
  const odd = [
    part('picture', [[2, 0.3, 0.01], [3, 2.3, 0.06]]), part('cupboard door', [[8, 0, 0.6], [8.9, 2.1, 0.64]]), part('cupboard', [[8, 0, 0], [8.9, 2.1, 0.58]]),
    part('screen', [[2, 0, 3], [3, 2, 3.05]]), part('filler', [[5.9, 0, 2.5], [6.1, 2.1, 3.5]]),
  ];
  assert.deepEqual(await leaves([floor, walls, roof, ...odd]), []);
  const panels = Array.from({ length: 6 }, (_, i) => part(`panel ${i}`, [[5.95, 0, i], [6.05, 2.5, i + 0.98]]));
  assert.deepEqual(await leaves([floor, part('Outer', ...(walls.blocks.slice(0, 4))), roof, ...panels]), []);
});
