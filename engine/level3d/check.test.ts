// A GLB file judged in the GM's browser: what is in it, and why it is not taken, in words.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkLevel } from './check.ts';
import { glbFile, HOUSE, levelGlb, pngHead } from '../../shared/level-testkit.ts';

const bytes = (glb: Uint8Array): ArrayBuffer => glb.slice().buffer as ArrayBuffer;

test('a level that opens is told by its size and its doors', async () => {
  const { size, doors } = await checkLevel('house.glb', bytes(levelGlb(HOUSE)));
  assert.ok(size.every((x) => x > 3), String(size));
  assert.equal(doors, 1);
});

test('what does not become a level is told in words, the server\'s own', async () => {
  await assert.rejects(checkLevel('notes.txt', new TextEncoder().encode('not a model at all').buffer as ArrayBuffer), /^Error: Уровень не сделан: файл не похож на GLB\.$/);
  await assert.rejects(checkLevel('empty.glb', bytes(glbFile({ asset: { version: '2.0' }, scenes: [{}], scene: 0 }))), /Уровень не сделан: в модели нет геометрии/);
});

test('a file the server would take but the loader cannot open is named and refused', async () => {
  // packed bytes that unpack into nothing: the server does not unpack them
  const odd = levelGlb(HOUSE, { change(json) {
    const packed = { buffer: 0, byteOffset: 0, byteLength: 100, byteStride: 12, count: 24, mode: 'ATTRIBUTES', filter: 'NONE' };
    (json.bufferViews as unknown[])[0] = { buffer: 0, byteLength: 288, byteStride: 12, extensions: { EXT_meshopt_compression: packed } };
    json.extensionsUsed = json.extensionsRequired = ['EXT_meshopt_compression'];
  } });
  await assert.rejects(checkLevel('odd.glb', bytes(odd)), /Модель сцены «odd\.glb»: файл модели повреждён/);
});

test('what the server takes the loader of the pages opens: numbers of the description changed at random', async () => {
  let seed = 11;
  const next = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const values = [0, 1, 2, 3, 4, 5, 7, 12, 14, 24, 36, 99, 5121, 5123, 5125, 5126];
  let taken = 0;
  for (let i = 0; i < 1200; i++) {
    const said: string[] = [];
    const file = levelGlb(HOUSE, { bytes: [pngHead()], change(json, [picture]) {
      Object.assign(json, {
        images: [{ bufferView: picture, mimeType: 'image/png' }], samplers: [{}], textures: [{ source: 0, sampler: 0 }, { source: 0, extensions: { EXT_texture_webp: { source: 0 } } }],
        extensionsUsed: ['EXT_texture_webp', 'KHR_materials_clearcoat'], skins: [{ joints: [0, 1] }],
        materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, extensions: { KHR_materials_clearcoat: { clearcoatTexture: { index: 1 } } } }],
      });
      (json.bufferViews as Array<Record<string, unknown>>)[0].byteStride = 12;
      (json.nodes as Array<Record<string, unknown>>)[2].skin = 0;
      for (let k = 0; k <= next(2); k++) {
        // one number somewhere in the description
        const spots: Array<[Record<string, unknown>, string]> = [];
        const walk = (o: unknown): void => { if (typeof o === 'object' && o !== null) for (const [key, x] of Object.entries(o)) if (typeof x === 'number') spots.push([o as Record<string, unknown>, key]); else walk(x); };
        for (const part of ['nodes', 'meshes', 'accessors', 'bufferViews', 'textures', 'images', 'skins', 'materials'][next(8)].split(' ')) walk(json[part]);
        const [o, key] = spots[next(spots.length)];
        o[key] = values[next(values.length)];
        said.push(`${key}=${String(o[key])}`);
      }
    } });
    await checkLevel('x.glb', bytes(file), { pictures: false }).then(() => taken++, (e: Error) => {
      if (!e.message.startsWith('Уровень не сделан: ')) throw new Error(`${said.join(', ')}: ${e.message}`);
    });
  }
  assert.ok(taken > 200, `${taken} were taken`);
});
