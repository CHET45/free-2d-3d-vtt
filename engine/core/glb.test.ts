// The loader of GLB files as the pages use it: pictures unpacked one at a time, already as small as they are drawn.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { parseGlb } from './glb.ts';
import type { Loaders } from './glb.ts';

/** three's parser with `pictures` to unpack at once, each `side` pixels; what it was asked for goes to `log`. */
function kitOf(side: number[], log: Array<{ size: unknown; atOnce: number }>): Loaders {
  let busy = 0;
  class Loader {
    plugins: Array<(parser: unknown) => unknown> = [];
    setMeshoptDecoder(): this { return this; }
    register(plugin: (parser: unknown) => unknown): this {
      this.plugins.push(plugin);
      return this;
    }
    async parseAsync(): Promise<unknown> {
      const loader = {
        isImageBitmapLoader: true, options: { premultiplyAlpha: 'none' } as Record<string, unknown>,
        setOptions(options: Record<string, unknown>) { this.options = options; },
      };
      const parser = {
        async loadImageSource(index: number, by: typeof loader): Promise<THREE.Texture> {
          busy++;
          const { resizeWidth, resizeHeight, premultiplyAlpha } = by.options;
          log.push({ size: [resizeWidth, resizeHeight, premultiplyAlpha], atOnce: busy });
          await new Promise((next) => setImmediate(next));
          busy--;
          if (side[index] === 0) throw new Error('broken');
          return new THREE.Texture({ width: resizeWidth ?? side[index], height: resizeHeight ?? side[index] } as never);
        },
      };
      for (const plugin of this.plugins) plugin(parser);
      const got = await Promise.allSettled(side.map((_, i) => parser.loadImageSource(i, loader)));
      assert.deepEqual(loader.options, { premultiplyAlpha: 'none' }, 'the loader is left as it was');
      return { scene: got.map((r) => r.status), animations: [] };
    }
  }
  return { GLTFLoader: Loader, meshopt: null } as unknown as Loaders;
}

test('the pictures of a level are unpacked one at a time and in their planned size; a broken one holds nobody up', async () => {
  const log: Array<{ size: unknown; atOnce: number }> = [];
  let done = 0;
  const { scene } = await parseGlb(new ArrayBuffer(0), kitOf([4096, 0, 300, 4096], log), null, {
    pictures: { sizes: [[1024, 1024], [512, 512], null, [1024, 512]], done: () => done++ },
  });
  assert.deepEqual(scene as unknown, ['fulfilled', 'rejected', 'fulfilled', 'fulfilled']);
  assert.deepEqual(log.map((x) => x.atOnce), [1, 1, 1, 1]);
  assert.deepEqual(log.map((x) => x.size), [[1024, 1024, 'none'], [512, 512, 'none'], [undefined, undefined, 'none'], [1024, 512, 'none']]);
  assert.equal(done, 4);
});

test('a figurine\'s pictures come all at once, as they are', async () => {
  const log: Array<{ size: unknown; atOnce: number }> = [];
  await parseGlb(new ArrayBuffer(0), kitOf([64, 64], log), null);
  assert.deepEqual(log.map((x) => x.atOnce), [1, 2]);
});
