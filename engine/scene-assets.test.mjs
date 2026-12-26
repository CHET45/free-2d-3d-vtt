// GLB files of a scene: read before the build, taken whole or by node, merged into the kits as they stand in the file.

import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import * as THREE from 'three';
import { Kit, StaticBatch } from './core/kit.ts';
import { createBuilder } from './scene.ts';
import { loadAssets, pickAsset, Refusal } from './scene-assets.ts';
import { createScenePieces } from './scene-pieces.ts';
import { listenLoads } from './loading/track.ts';

/** A GLB of `json` whose accessors are the arrays given: [type, componentType, values]; `lie` may change what they say. */
function glb(json, arrays, lie = () => {}) {
  const views = [];
  const accessors = [];
  const chunks = [];
  let at = 0;
  for (const [type, componentType, data] of arrays) {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type];
    views.push({ buffer: 0, byteOffset: at, byteLength: bytes.length });
    accessors.push({ bufferView: views.length - 1, componentType, count: data.length / size, type, ...(type === 'VEC3' ? { min: [-9, -9, -9], max: [9, 9, 9] } : {}) });
    const padded = Buffer.alloc(Math.ceil(bytes.length / 4) * 4);
    bytes.copy(padded);
    chunks.push(padded);
    at += padded.length;
  }
  const bin = Buffer.concat(chunks);
  lie(accessors);
  const text = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scene: 0, ...json, accessors, bufferViews: views, buffers: [{ byteLength: at }] }));
  const said = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20);
  head.write('glTF', 0, 'latin1');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + said.length + bin.length, 8);
  head.writeUInt32LE(said.length, 12);
  head.write('JSON', 16, 'latin1');
  const mid = Buffer.alloc(8);
  mid.writeUInt32LE(bin.length, 0);
  mid.write('BIN\0', 4, 'latin1');
  const all = Buffer.concat([head, said, mid, bin]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength);
}

const F32 = 5126;
const U16 = 5123;
const box = new THREE.BoxGeometry(1, 1, 1);
const POSITION = ['VEC3', F32, new Float32Array(box.attributes.position.array)];
const NORMAL = ['VEC3', F32, new Float32Array(box.attributes.normal.array)];
const INDEX = ['SCALAR', U16, new Uint16Array(box.index.array)];
const COLOR = ['VEC4', F32, new Float32Array(24 * 4).fill(0.25)];
const cube = { attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 };

/** A hall: a wall, a mirrored pillar, and a frame, turned and stretched, that holds a door with a handle; a light. */
const HALL = glb({
  extensionsUsed: ['KHR_lights_punctual'],
  extensions: { KHR_lights_punctual: { lights: [{ type: 'point' }] } },
  scenes: [{ nodes: [0, 1, 2, 5] }],
  nodes: [
    { name: 'Wall', mesh: 0, translation: [0, 1, -3], scale: [6, 2, 0.2] },
    { name: 'Pillar', mesh: 0, translation: [2, 1, 0], scale: [-0.5, 2, 0.5] },
    { name: 'Frame.001', translation: [-2, 0, 0], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale: [2, 1, 1], children: [3] },
    { name: 'Door', mesh: 0, translation: [0, 1, 0], rotation: [0, 0.3826834, 0, 0.9238795], scale: [1, 2, 0.1], children: [4] },
    { name: 'Handle', mesh: 1, translation: [0.3, 0, 0], scale: [0.1, 0.1, 2] },
    { name: 'Lamp', extensions: { KHR_lights_punctual: { light: 0 } } },
  ],
  meshes: [{ primitives: [cube] }, { primitives: [{ ...cube, attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 3 } }] }],
  materials: [{ name: 'oak' }],
}, [POSITION, NORMAL, INDEX, COLOR]);

const read = async () => HALL;
const hall = async () => (await loadAssets({ hall: 'hall.glb' }, { read, pictures: false })).get('hall');

/** The corners of every triangle under an object, world metres, a mirrored mesh's turned back to face outward, sorted by triangle. */
function triangles(root) {
  root.updateMatrixWorld(true);
  const out = [];
  const v = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const { position } = o.geometry.attributes;
    const at = o.geometry.index ? (i) => o.geometry.index.getX(i) : (i) => i;
    const n = o.geometry.index?.count ?? position.count;
    const flip = o.matrixWorld.determinant() < 0;
    for (let i = 0; i < n; i += 3) {
      const corners = [0, 1, 2].map((k) => v.fromBufferAttribute(position, at(i + k)).applyMatrix4(o.matrixWorld).toArray().map((x) => (Math.round(x * 1e4) / 1e4 + 0).toFixed(4)).join(' '));
      if (flip) corners.reverse();
      const first = corners.indexOf([...corners].sort()[0]);
      out.push([0, 1, 2].map((k) => corners[(first + k) % 3]).join(' | '));
    }
  });
  return out.sort();
}

test('k.model puts every mesh of the file where it stands there, faces outward, sizes in the shape and not in the matrix', async () => {
  const model = await hall();
  const batch = new StaticBatch();
  new Kit(batch).model(pickAsset('hall', model));
  const built = batch.build('hall');
  assert.deepEqual(triangles(built), triangles(model));
  assert.equal(batch.parts.length, 4);
  for (const part of batch.parts) {
    const { elements: e } = part.matrix;
    for (const c of [0, 4, 8]) assert.ok(Math.abs(Math.hypot(e[c], e[c + 1], e[c + 2]) - 1) < 1e-6, 'a matrix without a size');
    assert.ok(part.matrix.determinant() > 0);
    assert.equal(part.sight, true, 'it blocks sight');
  }
});

test('k.model moves, turns and enlarges the whole model', async () => {
  const model = await hall();
  const batch = new StaticBatch();
  new Kit(batch).push(1, 0, 0).model(model, 2, 0.5, 3, Math.PI / 2, 2).pop();
  const want = new THREE.Group();
  want.position.set(3, 0.5, 3);
  want.rotation.y = Math.PI / 2;
  want.scale.setScalar(2);
  want.add(model.clone());
  assert.deepEqual(triangles(batch.build('hall')), triangles(want));
  assert.throws(() => new Kit(batch).model(new THREE.Group()), /no mesh/);
  assert.throws(() => new Kit(batch).model(model, 0, 0, 0, 0, 0), /scale/);
});

test('nodes are taken by name where they stand, with all they hold; the rest is the rest', async () => {
  const model = await hall();
  const door = pickAsset('hall', model, { only: 'Door' });
  const rest = pickAsset('hall', model, { without: ['Door'] });
  assert.equal(triangles(door).length, 24, 'the door and its handle');
  assert.deepEqual([...triangles(door), ...triangles(rest)].sort(), triangles(model));
  assert.equal(triangles(pickAsset('hall', model, { only: ['Door', 'Handle'] })).length, 24, 'a node inside another comes once');
  assert.equal(triangles(pickAsset('hall', model, { only: 'Frame.001' })).length, 24, 'the name of the editor, not the one the loader made of it');
  assert.throws(() => pickAsset('hall', model, { only: 'Dor' }), /"hall" has no node "Dor"\. Nodes: Wall, Pillar, Frame\.001, Door, Handle/);
  assert.throws(() => pickAsset('hall', model, { only: 'Door', without: 'Wall' }), /not both/);
  assert.equal(triangles(model).length, 48, 'the model itself keeps everything');
});

test('painted corners stay through the merge and in the copy the table lifts', async () => {
  const def = { title: 'x', views: [], assets: {}, build() {} };
  const root = new THREE.Scene();
  const { builder: b, finish } = createBuilder(def, root, {}, { assets: new Map([['hall', await hall()]]) });
  b.object({ id: 'door', name: 'Door', door: { hinge: [0, 0] } }, (k) => k.model(b.asset('hall', { only: 'Door' })));
  const built = finish();
  const painted = built.batches[0].parts.filter((p) => p.mesh.material.vertexColors);
  assert.equal(painted.length, 1);
  assert.equal(painted[0].mesh.geometry.attributes.color.getX(painted[0].start), 0.25);
  const pieces = createScenePieces(built);
  assert.equal(pieces.get('door').parts.length, 2);
  const lifted = [];
  pieces.lift('door').group.traverse((o) => { if (o.isMesh && o.material.vertexColors) lifted.push(o); });
  assert.equal(lifted.length, 1);
  assert.equal(lifted[0].geometry.attributes.color.getX(0), 0.25);
  assert.throws(() => b.asset('cellar'), /No asset "cellar".*There are: hall/);
});

test('a mesh on bones stands still in the pose it was saved in', async () => {
  const joints = ['VEC4', U16, new Uint16Array(24 * 4)];
  const weights = ['VEC4', F32, new Float32Array(24 * 4).map((_, i) => (i % 4 === 0 ? 1 : 0))];
  const file = glb({
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ name: 'Banner', mesh: 0, skin: 0 }, { name: 'Bone', translation: [0, 2, 0] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, JOINTS_0: 3, WEIGHTS_0: 4 }, indices: 2, material: 0 }] }],
    materials: [{}],
    skins: [{ joints: [1] }],
  }, [POSITION, NORMAL, INDEX, joints, weights]);
  const model = (await loadAssets({ banner: 'x' }, { read: async () => file, pictures: false })).get('banner');
  const bounds = new THREE.Box3().setFromObject(model, true);
  assert.deepEqual([bounds.min.y, bounds.max.y], [1.5, 2.5]);
  let bones = 0;
  model.traverse((o) => { if (o.isSkinnedMesh) bones++; });
  assert.equal(bones, 0);
});

test('a level over the caps of a level is refused before it is parsed, with its name and the numbers', async () => {
  const many = glb({ scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [cube] }], materials: [{}] }, [POSITION, NORMAL, INDEX], (a) => {
    a[2].count = 3 * 2_000_001;
  });
  await assert.rejects(loadAssets({ crypt: 'crypt.glb' }, { read: async () => many, pictures: false }), /Модель сцены «crypt»: слишком много треугольников: 2\s000\s001 \(максимум 2\s000\s000\)$/);
  const parts = glb({ scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: Array.from({ length: 4097 }, () => cube) }], materials: [{}] }, [POSITION, NORMAL, INDEX]);
  await assert.rejects(loadAssets({ crypt: 'crypt.glb' }, { read: async () => parts, pictures: false }), /Модель сцены «crypt»: слишком много частей: 4\s097 \(максимум 4\s096\) — объедините их в редакторе$/);
});

test('a file too long is cut off before its body, and a refusal of the file is told from a connection that broke', async () => {
  const before = globalThis.fetch;
  let read = 0;
  try {
    globalThis.fetch = async () => ({ ok: true, status: 200, headers: new Headers({ 'content-length': '250000001' }), body: { getReader: () => { read++; return { read: async () => ({ done: true }) }; } } });
    await assert.rejects(loadAssets({ crypt: 'crypt.glb' }), (e) => e instanceof Refusal && /«crypt»: модель слишком большая: 250,1 МБ \(максимум 250 МБ\)$/.test(e.message));
    assert.equal(read, 0);
    await assert.rejects(loadAssets({ crypt: 'x' }, { read: async () => new ArrayBuffer(8) }), Refusal);
    globalThis.fetch = async () => new Response('', { status: 404 });
    await assert.rejects(loadAssets({ crypt: 'crypt.glb' }), (e) => !(e instanceof Refusal));
  } finally {
    globalThis.fetch = before;
  }
});

test('each twentieth of the declared bytes of a file ends a step of the loading screen as it comes', async () => {
  const bytes = new Uint8Array(HALL);
  const before = globalThis.fetch;
  const steps = [];
  const stop = listenLoads((p) => {
    const s = { done: false };
    steps.push(s);
    void p.then(() => (s.done = true));
  });
  try {
    let sent = 0;
    const pieces = 10;
    const size = Math.ceil(bytes.length / pieces);
    const seen = [];
    globalThis.fetch = async () => ({
      ok: true, status: 200, headers: new Headers({ 'content-length': String(bytes.length) }),
      body: { getReader: () => ({ read: async () => {
        await new Promise((next) => setImmediate(next));
        seen.push(steps.filter((s) => s.done).length);
        if (sent >= bytes.length) return { done: true };
        const value = bytes.slice(sent, sent + size);
        sent += value.length;
        return { done: false, value };
      } }) },
    });
    const assets = await loadAssets({ hall: 'hall.glb' }, { pictures: false });
    assert.ok(assets.get('hall'));
    assert.equal(steps.length, 20);
    assert.ok(steps.every((s) => s.done));
    // before each piece is read, the ones before it count: two steps a tenth
    assert.deepEqual(seen.slice(0, 6), [0, 2, 4, 6, 8, 10]);
  } finally {
    stop();
    globalThis.fetch = before;
  }
});

test('a file that cannot be read is named in the error; a lost connection is asked again', async () => {
  await assert.rejects(loadAssets({ hall: 'x' }, { read: async () => new TextEncoder().encode('<html>no such page, sorry</html>').buffer }), /«hall».*GLB/);
  mock.timers.enable({ apis: ['setTimeout'] });
  const before = globalThis.fetch;
  let asked = 0;
  try {
    const flush = async (p) => {
      let done = false;
      p.catch(() => {}).finally(() => { done = true; });
      for (let i = 0; i < 2000 && !done; i++) {
        await new Promise((next) => setImmediate(next));
        mock.timers.tick(100);
      }
      return p;
    };
    globalThis.fetch = async () => {
      if (++asked < 3) throw new TypeError('Failed to fetch');
      return new Response(HALL);
    };
    const assets = await flush(loadAssets({ hall: '/hall.glb' }, { pictures: false }));
    assert.equal(triangles(assets.get('hall')).length, 48);
    assert.equal(asked, 3);
    globalThis.fetch = async () => { asked++; throw new TypeError('Failed to fetch'); };
    await assert.rejects(flush(loadAssets({ hall: '/hall.glb' })), /«hall».*нет связи/);
    assert.equal(asked, 6);
    globalThis.fetch = async () => { asked++; return new Response('', { status: 404 }); };
    await assert.rejects(flush(loadAssets({ hall: '/hall.glb' })), /не найден/);
    assert.equal(asked, 7, 'a missing file is not asked for again');
  } finally {
    globalThis.fetch = before;
    mock.timers.reset();
  }
});
