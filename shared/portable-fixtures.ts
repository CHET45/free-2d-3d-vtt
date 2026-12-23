// Small valid media for the tests of the character file.

import { bytesToBase64 } from './portable-assets.ts';
import type { PortableAsset } from './portable.ts';

export const artId = '12345678901234567890.png';
export const modelId = 'abcdefabcd0123456789.glb';
export const picture: PortableAsset = {
  id: artId, name: 'portrait.png', mime: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR42mP4DwABAQEAHLCMmQAAAABJRU5ErkJggg==',
};

export function glb(over: Record<string, unknown> = {}, binSize = 36): PortableAsset {
  const points = [0, 0, 0, 1, 0, 0, 0, 1, 0];
  const shape = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteLength: binSize }], buffers: [{ byteLength: binSize }],
    ...over,
  };
  const json = new TextEncoder().encode(JSON.stringify(shape));
  const size = Math.ceil(json.length / 4) * 4;
  const bytes = new Uint8Array(20 + size + 8 + binSize).fill(0x20);
  const view = new DataView(bytes.buffer);
  const ascii = (text: string, at: number) => { for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i); };
  ascii('glTF', 0);
  view.setUint32(4, 2, true);
  view.setUint32(8, bytes.length, true);
  view.setUint32(12, size, true);
  ascii('JSON', 16);
  bytes.set(json, 20);
  const bin = 20 + size;
  view.setUint32(bin, binSize, true);
  ascii('BIN\0', bin + 4);
  points.forEach((value, i) => view.setFloat32(bin + 8 + i * 4, value, true));
  return { id: modelId, name: 'figure.glb', mime: 'model/gltf-binary', data: bytesToBase64(bytes) };
}
