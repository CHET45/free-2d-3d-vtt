// The sight file of a scene: the bytes the GM page sends and campaign/sight/<scene>.bin holds, their hash, and the
// refusals of bytes that do not hold a valid geometry.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS } from '../limits.ts';
import { decodeSight, encodeSight, sightBuildOf, sightBytes, sightHash, stampBuild } from './file.ts';
import type { SightGeometry } from './file.ts';

function sample(): SightGeometry {
  return {
    mesh: {
      vertices: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
      indices: Uint32Array.from([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]),
      solids: Uint32Array.from([0, 4]),
    },
    origin: [-7, 0, -5],
    frames: [
      { key: 'door-hub', origin: [1, 0, 2.5], min: [-0.5, 0, -0.05], max: [0.5, 2.2, 0.05], mech: { kind: 'door', hinge: [-0.5, 0], angle: 1.571 } },
      { key: 'shelf', origin: [3, 0, 2.5], min: [-1, 0, -0.3], max: [1, 2.5, 0.3], prop: true },
    ],
  };
}

test('a geometry goes through its bytes unchanged', () => {
  const g = sample();
  const back = decodeSight(encodeSight(g));
  assert.deepEqual([...back.mesh.vertices], [...g.mesh.vertices]);
  assert.deepEqual([...back.mesh.indices], [...g.mesh.indices]);
  assert.deepEqual([...back.mesh.solids], [...g.mesh.solids]);
  assert.deepEqual(back.origin, g.origin);
  assert.deepEqual(back.frames, g.frames);
});

test('an ArrayBuffer, as the browser socket delivers binary, decodes through the same helper', () => {
  const bytes = encodeSight(sample());
  const plain = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
  assert.ok(plain instanceof ArrayBuffer);
  assert.deepEqual(decodeSight(plain).frames, sample().frames);
  assert.deepEqual([...sightBytes(plain)], [...bytes]);
  assert.equal(sightBytes(bytes), bytes, 'a Uint8Array is taken as it is');
  assert.throws(() => decodeSight(new ArrayBuffer(8)), /too short/);
});

test('bytes at an odd offset of a larger buffer (a Node Buffer) decode too', () => {
  const bytes = encodeSight(sample());
  const big = new Uint8Array(bytes.length + 3);
  big.set(bytes, 1);
  assert.deepEqual([...decodeSight(big.subarray(1, 1 + bytes.length)).mesh.indices], [...sample().mesh.indices]);
});

test('the hash is sixteen hex digits, the same for the same bytes and different for a change', () => {
  const a = encodeSight(sample());
  const h = sightHash(a);
  assert.match(h, /^[0-9a-f]{16}$/);
  assert.equal(sightHash(encodeSight(sample())), h);
  const g = sample();
  g.mesh.vertices[3] = 1.001;
  assert.notEqual(sightHash(encodeSight(g)), h);
  const f = sample();
  f.frames[0].max[1] = 2.3;
  assert.notEqual(sightHash(encodeSight(f)), h);
});

test('bytes that do not hold a valid geometry are refused with a reason', () => {
  const good = encodeSight(sample());
  const refuse = (bytes: Uint8Array, re: RegExp) => assert.throws(() => decodeSight(bytes), (e: unknown) => e instanceof RangeError && re.test(e.message));
  refuse(new Uint8Array(3), /short/);
  const magic = good.slice();
  magic[0] = 0;
  refuse(magic, /not a sight file/);
  refuse(good.slice(0, good.length - 1), /length/);
  const index = sample();
  index.mesh.indices[5] = 9;
  refuse(encodeSight(index), /index/);
  const nan = sample();
  nan.mesh.vertices[4] = Number.NaN;
  refuse(encodeSight(nan), /vertex/);
  const far = sample();
  far.mesh.vertices[4] = LIMITS.world + 1;
  refuse(encodeSight(far), /vertex/);
  const order = sample();
  order.mesh.solids = Uint32Array.from([0, 5]);
  refuse(encodeSight(order), /solid/);
  const key = sample();
  key.frames[0].key = 'Дверь';
  refuse(encodeSight(key), /frame/);
  const inverted = sample();
  inverted.frames[0].min[0] = 1;
  refuse(encodeSight(inverted), /frame/);
  const states = sample();
  (states.frames[0] as { mech: unknown }).mech = { kind: 'door', hinge: [0], angle: 1 };
  refuse(encodeSight(states), /states/);
});

const BUILD = '0123456789abcdef';
const PARTS: NonNullable<SightGeometry['parts']> = [
  { id: 'hub', min: [-10, -1, -10], max: [10, 6, 10] },
  { id: 'pit', min: [10, -9, -10], max: [30, 1, 10] },
];

test('SGT2 carries the build that made it and the map parts; a file without a build decodes with an empty one', () => {
  const back = decodeSight(encodeSight({ ...sample(), build: BUILD, parts: PARTS }));
  assert.equal(back.build, BUILD);
  assert.deepEqual(back.parts, PARTS);
  const bare = decodeSight(encodeSight(sample()));
  assert.equal(bare.build, '');
  assert.deepEqual(bare.parts, []);
  assert.equal(String.fromCharCode(...encodeSight(sample()).subarray(0, 4)), 'SGT2');
});

test('the hash covers the parts but not the build; a restamp changes the build alone', () => {
  const a = encodeSight({ ...sample(), build: BUILD, parts: PARTS });
  const b = encodeSight({ ...sample(), build: 'fedcba9876543210', parts: PARTS });
  assert.equal(sightHash(a), sightHash(b), 'the same geometry from a new build keeps its hash');
  assert.equal(sightHash(encodeSight({ ...sample(), parts: PARTS })), sightHash(a));
  const moved = structuredClone(PARTS);
  moved[1].max[0] = 31;
  assert.notEqual(sightHash(encodeSight({ ...sample(), build: BUILD, parts: moved })), sightHash(a));
  const re = stampBuild(a, 'fedcba9876543210');
  assert.deepEqual([...re], [...b]);
  assert.notEqual(re, a, 'a copy');
  assert.equal(sightBuildOf(a), BUILD);
  assert.equal(sightBuildOf(stampBuild(a, '')), '');
  assert.equal(sightBuildOf(new Uint8Array(3)), null, 'not a sight file');
  assert.throws(() => stampBuild(a, 'xyz'), RangeError);
});

test('an SGT1 file of the engine before is refused as an older format; a bad build or bad parts are refused', () => {
  const good = encodeSight({ ...sample(), build: BUILD, parts: PARTS });
  const refuse = (bytes: Uint8Array, re: RegExp) => assert.throws(() => decodeSight(bytes), (e: unknown) => e instanceof RangeError && re.test(e.message));
  const old = good.slice();
  old.set([0x53, 0x47, 0x54, 0x31], 0);
  new DataView(old.buffer).setUint32(4, 1, true);
  refuse(old, /SGT1/);
  assert.equal(sightBuildOf(old), null, 'an SGT1 file has no build');
  const build = good.slice();
  build[24] = 0x5a; // 'Z' in the build field
  refuse(build, /build/);
  const id = structuredClone(PARTS);
  id[0].id = 'Зал';
  refuse(encodeSight({ ...sample(), parts: id }), /part/);
  const inverted = structuredClone(PARTS);
  inverted[0].min[1] = 7;
  refuse(encodeSight({ ...sample(), parts: inverted }), /part/);
  const many = Array.from({ length: LIMITS.sight.parts + 1 }, (_, i) => ({ id: `p${i}`, min: [0, 0, 0], max: [1, 1, 1] })) as typeof PARTS;
  refuse(encodeSight({ ...sample(), parts: many }), /part/);
});

test('the byte limit is never the first one hit, and a GM frame holds the largest sight file', () => {
  const L = LIMITS.sight;
  // the largest file the other limits allow: header, vertices, indices, solid offsets, JSON
  const largest = 40 + L.vertices * 12 + L.tris * 12 + (L.solids + 1) * 4 + L.metaBytes;
  assert.ok(L.bytes >= largest, `${L.bytes} < ${largest}`);
  // a large level as measured (465 824 triangles, 8 686 270 bytes) fits under the bytes with room
  assert.ok(L.bytes >= 8_686_270 * 1.3);
  // Socket.IO sends the bytes as one binary attachment next to a small JSON envelope
  assert.ok(LIMITS.frameBytes.gm >= L.bytes + 1_000_000);
});

test('SGT2 carries the lamps of the scene and its own night, and leaves both out where there is none', () => {
  const lamps: NonNullable<SightGeometry['lamps']> = [{ at: [1, 0.7, 2], r: 8 }, { at: [4, 1, 2], r: 3, key: 'table-1' }];
  const back = decodeSight(encodeSight({ ...sample(), lamps, night: true }));
  assert.deepEqual(back.lamps, lamps);
  assert.equal(back.night, true);
  const bare = decodeSight(encodeSight(sample()));
  assert.equal('lamps' in bare || 'night' in bare, false);
  assert.deepEqual([...encodeSight({ ...sample(), lamps: [] })], [...encodeSight(sample())], 'a scene without lamps keeps its bytes and its hash');
  for (const bad of [{ at: [1, 2], r: 3 }, { at: [1, 2, 3], r: 0 }, { at: [1, 2, 3], r: 3, key: 'Стол' }]) {
    assert.throws(() => decodeSight(encodeSight({ ...sample(), lamps: [bad] as never })), /lamp 0/);
  }
});
