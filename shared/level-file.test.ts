// A GLB file on its way to be a level: what is told from its description, the copy without its author's words, and the
// files made to break the server.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeGlb } from './glb.ts';
import { readLevelFile } from './level-file.ts';
import type { LevelFile } from './level-file.ts';
import { glbFile, HOUSE, levelGlb, pngHead, scaled } from './level-testkit.ts';
import type { Block, Piece } from './level-testkit.ts';

type Json = Record<string, any>;

function levelIn(data: Uint8Array): LevelFile {
  const read = readLevelFile(data);
  assert.ok(read.ok, read.ok ? '' : read.msg);
  return read.value;
}
function refusal(data: Uint8Array): string {
  const read = readLevelFile(data);
  assert.ok(!read.ok, 'the file was taken');
  return read.msg;
}
const whole = (level: LevelFile): Uint8Array => new Uint8Array(Buffer.concat(level.parts));
const jsonOf = (data: Uint8Array): Json => JSON.parse(new TextDecoder().decode(data.subarray(20, 20 + new DataView(data.buffer, data.byteOffset).getUint32(12, true))));
const house = (change?: (json: Json) => void, root?: Json): Uint8Array => levelGlb(HOUSE, { change, root });
/** A house whose door is `name`, `size` metres and `at` in the plan. */
const withDoor = (name: string, size: [number, number, number] = [0.06, 2.1, 1], more: Partial<Piece> = {}): Uint8Array =>
  levelGlb([...HOUSE.slice(0, 3), { name, blocks: [[[0, 0, 0], size]], at: [6, 0, 2.5], ...more }]);

test('a house gives its size, its door with the hinge where its author put it, and its parts by name', () => {
  const level = levelIn(house());
  assert.equal(level.scale, 1);
  assert.deepEqual(level.box.min.map((x) => Math.round(x * 1e4) / 1e4), [-0.2, -0.2, -0.2]);
  assert.deepEqual(level.box.max.map((x) => Math.round(x * 1e4) / 1e4), [12.2, 3.2, 6.2]);
  assert.deepEqual(level.doors, [{ id: 'door-1', node: 'n3', hinge: [6, 2.5], angle: 90, free: true }]);
  assert.deepEqual(level.nodes.map((n) => n.name), ['Floor', 'Walls', 'Roof', 'Door_01']);
  assert.equal(level.entry, undefined);
  assert.equal(level.credits, undefined);
});

test('a file in other units is read by the height of its doors, and without doors by its length', () => {
  const doorless = HOUSE.slice(0, 3);
  for (const [k, scale] of [[100, 0.01], [1000, 0.001], [1 / 0.3048, 0.3048], [1 / 0.0254, 0.0254], [1, 1]]) {
    const level = levelIn(levelGlb(scaled(HOUSE, k)));
    assert.equal(level.scale, scale);
    assert.equal(level.doors.length, 1, `scale ${scale}`);
  }
  assert.equal(levelIn(levelGlb(scaled(doorless, 100))).scale, 0.01);
  assert.equal(levelIn(levelGlb(scaled(doorless, 5000))).scale, 0.001);
  assert.equal(levelIn(levelGlb(doorless)).scale, 1);
  const tiny = levelIn(levelGlb(scaled(doorless, 0.01)));
  assert.ok(Math.abs((tiny.box.max[0] - tiny.box.min[0]) * tiny.scale - 10) < 0.1, 'a model of a table top is made ten metres long');
});

test('a node over the whole model turns and sizes it: z up, a mirror, a matrix', () => {
  // from z up to y up, the way the editors write it
  const upright = levelIn(levelGlb([{ name: 'Hall', blocks: [[[0, 0, 0], [10, 6, 3]]] }], { root: { matrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1] } }));
  assert.deepEqual(upright.box, { min: [0, 0, -6], max: [10, 3, 0] });
  const moved = levelIn(house(undefined, { translation: [100, 0, 0], scale: [-1, 1, 1], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] }));
  assert.ok(Math.abs(moved.doors[0].hinge[0] - 102.5) < 1e-3 && Math.abs(moved.doors[0].hinge[1] - 6) < 1e-3, `${moved.doors[0].hinge}`);
});

test('a door is known by its words and by its size', () => {
  const found = (name: string, size?: [number, number, number]): number => levelIn(withDoor(name, size)).doors.length;
  for (const name of ['Door', 'door.001', 'WoodenDoor', 'SM_Door_Oak', 'Дверь_2', 'Ворота', 'Hatch-3']) assert.equal(found(name), 1, name);
  for (const name of ['Doorway', 'Door_Frame', 'DoorHandle', 'Дверной косяк', 'Outdoor', 'Wall', '']) assert.equal(found(name), 0, name);
  assert.equal(found('Door', [2, 2.1, 2]), 0, 'a cube is no door');
  assert.equal(found('Door', [0.1, 0.3, 0.1]), 0, 'nor is a handle');
  // its own zero in the middle: the hinge is taken at one end of it
  const middle: Block = [[-0.03, 0, -0.5], [0.03, 2.1, 0.5]];
  assert.deepEqual(levelIn(withDoor('Door', undefined, { blocks: [middle], at: [6, 0, 3] })).doors[0].hinge, [6, 2.5]);
  // a door in a node called a door as well is one door
  const nested = levelIn(house((json) => {
    json.nodes.push({ name: 'Doors', children: [3] });
    json.scenes = [{ nodes: [0, 1, 2, 4] }];
  }));
  assert.deepEqual(nested.doors.map((d) => d.node), ['n4']);
  const many = levelGlb([...HOUSE.slice(0, 3), ...Array.from({ length: 205 }, (_, i): Piece => ({ name: `Door ${i}`, blocks: [[[0, 0, 0], [1, 2, 0.1]]], at: [i, 0, 0] }))]);
  assert.equal(levelIn(many).doors.length, 200);
});

test('an empty node called an entrance is where the figurines enter; whose model it is comes from the file', () => {
  const level = levelIn(house((json) => {
    json.nodes.push({ name: 'Spawn point', translation: [3, 0, 2] });
    json.scenes[0].nodes.push(4);
    json.asset = { version: '2.0', generator: 'Sketchfab', copyright: '2020 (c)  Anna', extras: { title: 'Old\nInn', author: 'Anna', license: 'CC-BY-4.0', source: 'https://sketchfab.com/x' } };
  }));
  assert.deepEqual(level.entry, [3, 0, 2]);
  assert.equal(level.credits, 'Old Inn · Anna · CC-BY-4.0 · https://sketchfab.com/x · 2020 (c) Anna');
  assert.equal(levelIn(levelGlb([...HOUSE, { name: 'Entrance', blocks: [[[0, 0, 0], [1, 0.1, 1]]] }])).entry, undefined, 'a mat before the entrance is a thing to draw');
});

/** The house with `more` bytes at the end of its chunk. */
const withBytes = (bytes: Uint8Array[], change: (json: Json, views: number[]) => void): Uint8Array => levelGlb(HOUSE, { bytes, change });

const MARK = /secret/i;
test('the copy for the pages has none of the author\'s words, at any depth', () => {
  const picture = Buffer.from(pngHead()).toString('base64');
  const data = house((json) => {
    const said = { name: 'SECRET', extras: { note: 'SECRET', deep: [{ x: 'SECRET' }] }, secretMember: 'SECRET' };
    json.asset = { version: '2.0', generator: 'SECRET', copyright: 'SECRET', extras: { author: 'SECRET' } };
    json.extras = said;
    json.scenes[0] = { ...json.scenes[0], ...said };
    json.scenes.push({ name: 'SECRET second scene', nodes: [] });
    for (const list of ['nodes', 'meshes', 'materials', 'accessors', 'bufferViews', 'buffers']) for (const x of json[list]) Object.assign(x, said);
    json.meshes[0].primitives[0].extras = said;
    json.meshes[0].primitives[0].attributes._SECRET = 0;
    json.meshes[0].extras = { targetNames: ['SECRET'] };
    json.meshes[0].primitives[0].extensions = { KHR_materials_variants: { mappings: [{ material: 0, variants: [0], name: 'SECRET' }] } };
    json.materials[0].extensions = { KHR_materials_clearcoat: { clearcoatFactor: 0.5, extras: said, SECRET: 1 }, SECRET_ext: { a: 1 } };
    json.materials[0].normalTexture = { ...said, index: 0 };
    json.materials[0].emissiveTexture = { index: 1 };
    json.materials[0].alphaMode = 'SECRET';
    json.images = [{ ...said, uri: `data:image/png;SECRET=1;base64,${picture}` }, { ...said, uri: `data:image/SECRET;base64,${picture}` }];
    json.samplers = [{ ...said, wrapS: 10497 }];
    json.textures = [{ ...said, source: 0, sampler: 0 }, { source: 1 }];
    json.nodes.push({ ...said, camera: 0, extensions: { KHR_lights_punctual: { light: 0 }, MSFT_secret: {} } });
    json.scenes[0].nodes.push(4);
    json.cameras = [{ ...said, type: 'perspective', perspective: { yfov: 1, znear: 1 } }];
    json.animations = [{ ...said, channels: [], samplers: [] }];
    json.extensions = { KHR_lights_punctual: { lights: [{ type: 'point', name: 'SECRET' }] }, KHR_materials_variants: { variants: [{ name: 'SECRET' }] }, KHR_xmp_json_ld: { packets: ['SECRET'] } };
    json.extensionsUsed = ['KHR_lights_punctual', 'KHR_materials_variants', 'KHR_materials_clearcoat', 'SECRET_ext'];
    json.secretRoot = [{ a: 'SECRET' }];
  });
  // a chunk of a kind nobody knows after the two of the format
  const extra = new Uint8Array(16);
  new DataView(extra.buffer).setUint32(0, 8, true);
  extra.set(new TextEncoder().encode('XXXXSECRETSE'), 4);
  const long = Uint8Array.from([...data, ...extra]);
  new DataView(long.buffer).setUint32(8, long.length, true);
  assert.match(new TextDecoder('latin1').decode(long), MARK);

  const level = levelIn(long);
  const copy = whole(level);
  assert.doesNotMatch(new TextDecoder('latin1').decode(copy), MARK);
  assert.equal(level.credits, 'SECRET', 'the GM still reads whose it is');
  const json = jsonOf(copy);
  assert.deepEqual(json.asset, { version: '2.0' });
  assert.deepEqual(json.nodes.map((n: Json) => n.name), ['n0', 'n1', 'n2', 'n3'], 'a place without a shape goes too');
  assert.equal(json.scenes.length, 1);
  assert.deepEqual(json.extensionsUsed, ['KHR_materials_clearcoat']);
  assert.deepEqual(Object.keys(json).sort(), ['accessors', 'asset', 'bufferViews', 'buffers', 'extensionsUsed', 'images', 'materials', 'meshes', 'nodes', 'samplers', 'scene', 'scenes', 'textures']);
  assert.deepEqual(json.images.map((x: Json) => x.uri), [`data:image/png;base64,${picture}`, `data:application/octet-stream;base64,${picture}`]);
});

test('the copy keeps all that draws, and reads the same', () => {
  const data = withBytes([pngHead()], (json, [view]) => {
    json.images = [{ bufferView: view, mimeType: 'image/webp' }];
    json.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 10497 }];
    json.textures = [{ sampler: 0, extensions: { EXT_texture_webp: { source: 0 } } }];
    const tex = (more: Json = {}): Json => ({ index: 0, texCoord: 1, extensions: { KHR_texture_transform: { offset: [0.5, 0], rotation: 1, scale: [2, 2], texCoord: 1 } }, ...more });
    json.materials = [{
      pbrMetallicRoughness: { baseColorFactor: [1, 0.5, 0, 0.5], baseColorTexture: tex(), metallicFactor: 0.1, roughnessFactor: 0.9, metallicRoughnessTexture: tex() },
      normalTexture: tex({ scale: 0.7 }), occlusionTexture: tex({ strength: 0.4 }), emissiveTexture: tex(), emissiveFactor: [1, 1, 0],
      alphaMode: 'MASK', alphaCutoff: 0.3, doubleSided: true,
      extensions: {
        KHR_materials_emissive_strength: { emissiveStrength: 5 }, KHR_materials_unlit: {}, KHR_materials_transmission: { transmissionFactor: 1, transmissionTexture: tex() },
        KHR_materials_volume: { thicknessFactor: 1, attenuationDistance: 2, attenuationColor: [1, 0, 0] }, KHR_materials_ior: { ior: 1.4 },
        KHR_materials_specular: { specularFactor: 0.2, specularColorFactor: [1, 1, 1] }, KHR_materials_sheen: { sheenColorFactor: [1, 0, 0], sheenRoughnessFactor: 0.4 },
      },
    }];
    json.meshes[0].primitives[0].targets = [{ POSITION: 0 }];
    json.meshes[0].weights = [0.5];
    json.meshes[0].primitives[0].mode = 4;
    json.nodes[0] = { ...json.nodes[0], skin: 0, rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
    json.skins = [{ joints: [1, 2], skeleton: 1 }];
    json.extensionsUsed = json.extensionsRequired = ['KHR_texture_transform', 'EXT_texture_webp'];
  });
  const before = jsonOf(data);
  const level = levelIn(data);
  const after = jsonOf(whole(level));
  for (const list of ['meshes', 'materials', 'textures', 'images', 'samplers', 'accessors', 'bufferViews', 'buffers', 'skins', 'extensionsUsed', 'extensionsRequired']) assert.deepEqual(after[list], before[list], list);
  assert.deepEqual(after.nodes, before.nodes.map((n: Json, i: number) => ({ ...n, name: `n${i}` })));
  const { bytes: _a, ...was } = describeGlb(data);
  const { bytes: _b, ...is } = describeGlb(whole(level));
  assert.deepEqual(is, was);
  const again = levelIn(whole(level));
  assert.deepEqual(again.box, level.box);
  assert.deepEqual(whole(again), whole(level), 'a second rewriting changes nothing');
});

test('packed geometry is kept with what unpacks it', () => {
  const meshopt = house((json) => {
    json.bufferViews[0] = { buffer: 1, byteOffset: 0, byteLength: 288, byteStride: 12, extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: 0, byteLength: 100, byteStride: 12, count: 24, mode: 'ATTRIBUTES', filter: 'NONE' } } };
    json.buffers.push({ byteLength: 288, extensions: { EXT_meshopt_compression: { fallback: true } } });
    json.extensionsUsed = json.extensionsRequired = ['EXT_meshopt_compression'];
  });
  const unpacked = jsonOf(whole(levelIn(meshopt)));
  assert.deepEqual(unpacked.bufferViews[unpacked.accessors[0].bufferView], jsonOf(meshopt).bufferViews[0]);
  const [chunk, stand] = jsonOf(meshopt).buffers;
  assert.deepEqual(unpacked.buffers, [{ byteLength: chunk.byteLength - 288 + 100 }, stand], 'what the packed view did not ask for is gone');
  const draco = house((json) => {
    json.meshes[0].primitives[0].extensions = { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0, NORMAL: 1 } } };
    json.extensionsUsed = json.extensionsRequired = ['KHR_draco_mesh_compression'];
  });
  assert.deepEqual(jsonOf(whole(levelIn(draco))).meshes, jsonOf(draco).meshes);
});

test('a file that is no tree, or too big a one, is refused in words', () => {
  const broken = /^Файл модели повреждён$/;
  assert.match(refusal(house((json) => { json.nodes[0].children = [0]; })), broken, 'a node in itself');
  assert.match(refusal(house((json) => { json.nodes[0].children = [1]; json.nodes[1].children = [0]; })), broken, 'two in each other');
  assert.match(refusal(house((json) => { json.scenes[0].nodes = [0, 0]; })), broken, 'one node twice');
  assert.match(refusal(house((json) => { json.nodes[0].children = [3]; })), broken, 'two parents');
  assert.match(refusal(house((json) => { json.nodes[0].children = [99]; })), broken);
  assert.match(refusal(house((json) => { json.nodes[0].children = 'x'; })), broken);
  assert.match(refusal(house((json) => { json.nodes = Array.from({ length: 10_001 }, () => ({ mesh: 0 })); })), /Слишком много частей: 10001 \(максимум 10000\)/);
  assert.match(refusal(house((json) => { json.nodes[0].name = 'x'.repeat(4_000_000); })), /^Слишком много частей: их описание больше 4 МБ/);
  const chain = (n: number) => house((json) => {
    json.nodes = Array.from({ length: n }, (_, i) => (i + 1 < n ? { children: [i + 1] } : { mesh: 0 }));
    json.scenes = [{ nodes: [0] }];
  });
  assert.equal(levelIn(chain(64)).nodes.length, 64);
  assert.match(refusal(chain(65)), /глубже 64/);
  assert.equal(refusal(house((json) => { json.scenes[0].nodes = []; })), 'В модели нет геометрии');
  assert.equal(refusal(house((json) => { for (const m of json.meshes) m.primitives[0].mode = 1; })), 'В модели нет геометрии', 'lines alone');
  assert.match(refusal(house((json) => { delete json.accessors[0].min; })), /не указаны размеры/);
});

test('numbers that lie are not believed', () => {
  const lies: Array<[string, (json: Json) => void]> = [
    ['a view past the bytes', (j) => { j.bufferViews[0].byteLength = 1e9; }],
    ['a view from below zero', (j) => { j.bufferViews[0].byteOffset = -4; }],
    ['a view of half a byte', (j) => { j.bufferViews[0].byteLength = 1.5; }],
    ['a view of no buffer', (j) => { j.bufferViews[0].buffer = 7; }],
    ['a buffer longer than the chunk', (j) => { j.buffers[0].byteLength += 100; }],
    ['a second buffer without bytes', (j) => { j.buffers.push({ byteLength: 10 }); }],
    ['more points than the view holds', (j) => { j.accessors[0].count = 1000; }],
    ['points past the view', (j) => { j.accessors[0].byteOffset = 100; }],
    ['a count of two to the hundredth', (j) => { j.accessors[0].count = 2 ** 100; }],
    ['a count that is a text', (j) => { j.accessors[0].count = '24'; }],
    ['a kind nobody knows', (j) => { j.accessors[0].type = 'constructor'; }],
    ['numbers of no kind', (j) => { j.accessors[0].componentType = 1; }],
    ['numbers of a kind that every object has a word for', (j) => { j.accessors.push({ componentType: 'constructor', count: 1, type: 'SCALAR' }); }],
    ['numbers of a kind written as a text', (j) => { j.accessors[0].componentType = '5126'; }],
    ['a sparse part of numbers of such a kind', (j) => { j.accessors[0].sparse = { count: 1, indices: { bufferView: 2, componentType: 'toString' }, values: { bufferView: 1 } }; }],
    ['a whole number of such a kind', (j) => { Object.assign(j.accessors[0], { normalized: true, componentType: 'valueOf' }); }],
    ['a sparse part bigger than the whole', (j) => { j.accessors[0].sparse = { count: 99, indices: { bufferView: 0, componentType: 5123 }, values: { bufferView: 1 } }; }],
    ['a sparse part past its view', (j) => { j.accessors[0].sparse = { count: 24, indices: { bufferView: 2, componentType: 5125, byteOffset: 100 }, values: { bufferView: 1 } }; }],
    ['a mesh that is not there', (j) => { j.nodes[0].mesh = 44; }],
    ['points that are not there', (j) => { j.meshes[0].primitives[0].attributes.POSITION = 44; }],
    ['a box that is a text', (j) => { j.accessors[0].min = ['a', 0, 0]; }],
    ['a box of nulls', (j) => { j.accessors[0].min = [null, null, null]; }],
    ['a turn of three numbers', (j) => { j.nodes[0].rotation = [0, 0, 0]; }],
    ['a matrix of one number', (j) => { j.nodes[0].matrix = [1]; }],
    ['a size beyond the sky', (j) => { j.nodes[0].scale = [1e11, 1e11, 1e11]; }],
    ['a meshopt view of another size', (j) => { j.bufferViews[0].extensions = { EXT_meshopt_compression: { buffer: 0, byteLength: 10, byteStride: 12, count: 1e9 } }; }],
    ['a meshopt view past the bytes', (j) => { j.bufferViews[0].extensions = { EXT_meshopt_compression: { buffer: 0, byteOffset: 1e8, byteLength: 288, byteStride: 12, count: 24 } }; }],
    ['a Draco mesh of no view', (j) => { j.meshes[0].primitives[0].extensions = { KHR_draco_mesh_compression: { bufferView: 99 } }; }],
    ['a picture of no view', (j) => { j.images = [{ bufferView: 99 }]; }],
    ['a picture of broken base64', (j) => { j.images = [{ uri: 'data:image/png;base64,AA=A' }]; }],
    ['a buffer longer than its address', (j) => { j.buffers.push({ byteLength: 3, uri: 'data:application/octet-stream;base64,AAA=' }); }],
    ['points that begin at half a number', (j) => { j.accessors[1].byteOffset = 2; j.accessors[1].count--; }],
    ['points between which half a number stands', (j) => { j.bufferViews[0].byteStride = 14; j.accessors[0].count = 10; }],
    ['points that go into the next ones', (j) => { j.bufferViews[0].byteStride = 16; j.accessors[0].byteOffset = 8; j.accessors[0].count = 10; }],
    ['corners that are no whole numbers', (j) => { j.accessors[2].componentType = 5126; }],
    ['corners that are not there', (j) => { j.meshes[0].primitives[0].indices = 999; }],
    ['a material that is not there', (j) => { j.meshes[0].primitives[0].material = 7; }],
    ['a way of drawing nobody knows', (j) => { j.meshes[0].primitives[0].mode = 9; }],
    ['a shape that is not there', (j) => { j.meshes[0].primitives[0].targets = [{ POSITION: 99 }]; }],
    ['a texture that is not there', (j) => { j.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 5 }; }],
    ['a texture of a picture that is not there', (j) => { j.textures = [{ source: 5 }]; }],
    ['a texture of a webp that is not there', (j) => { j.textures = [{ extensions: { EXT_texture_webp: { source: 5 } } }]; }],
    ['a sampler that is not there', (j) => { j.images = [{ bufferView: 0, mimeType: 'image/png' }]; j.textures = [{ source: 0, sampler: 3 }]; }],
    ['a skeleton that is not there', (j) => { j.nodes[0].skin = 3; }],
    ['a skeleton of bones that are not there', (j) => { j.skins = [{ joints: [99] }]; }],
    ['a skeleton of too few matrices', (j) => { j.accessors.push({ componentType: 5126, count: 1, type: 'MAT4' }); j.skins = [{ joints: [0, 1], inverseBindMatrices: j.accessors.length - 1 }]; }],
    ['lists that are none', (j) => { j.accessors = { length: 1e9 }; }],
    ['a null among the nodes', (j) => { j.nodes[0] = null; }],
    ['a scene that is not there', (j) => { j.scene = 5; }],
  ];
  for (const [what, change] of lies) assert.match(refusal(house(change)), /^Файл модели повреждён$/, what);
  for (const uri of ['https://evil.example/a.png', '../../secret.png']) assert.match(refusal(house((j) => { j.images = [{ uri }]; })), /внешние файлы/);
  assert.match(refusal(house((j) => { j.buffers.push({ byteLength: 4, uri: 'a.bin' }); })), /внешние файлы/);
  assert.match(refusal(house((j) => {
    j.images = [{ bufferView: 0, mimeType: 'image/ktx2' }];
    j.textures = [{ extensions: { KHR_texture_basisu: { source: 0 } } }];
    j.extensionsUsed = ['KHR_texture_basisu'];
  })), /экспортируйте их в PNG, JPEG или WebP/, 'the only picture is of a kind the pages cannot show');
  // JSON has no NaN, but it has numbers too big to be any
  const text = JSON.stringify(jsonOf(house()));
  for (const from of ['"metallicFactor":0', '"scene":0']) assert.equal(refusal(glbFile(text.replace(from, from.replace(/0$/, '1e999')), new Uint8Array(10_000))), 'Файл модели повреждён');
  assert.match(refusal(house((j) => { for (let i = 0; i < 60; i++) j.accessors.push({ componentType: 5126, count: 2_000_000, type: 'VEC3' }); })), /точки займут 1440,1 МБ \(максимум 500 МБ\)$/, 'accessors of zeros take memory too');
});

test('what the drawn scene does not lead to is not in the copy: not its numbers, nor its pictures, nor its places', () => {
  const words = ['GAP_BEFORE_THE_LAST_VIEW', 'A_PICTURE_OF_NO_MATERIAL', 'A_VIEW_OF_NOTHING', 'PICTURE_ON_A_WALL'];
  const text = (s: string) => new TextEncoder().encode(s.padEnd(28));
  const hidden = 7777;
  const points = new Uint8Array(Float32Array.from([0, 0, 0, hidden, 0, 0, 0, hidden, 0]).buffer);
  const data = withBytes([text(words[0]), pngHead(4, 4, words[1]), text(words[2]), points, pngHead(8, 8, words[3])], (json, [gap, unused, , secret, wall]) => {
    json.bufferViews.splice(gap, 1, { buffer: 0, byteOffset: 0, byteLength: 4 });
    json.images = [{ bufferView: unused }, { bufferView: wall }];
    json.textures = [{ source: 0 }, { source: 1 }];
    json.materials.push({ normalTexture: { index: 0 } });
    json.materials[0].normalTexture = { index: 1 };
    json.accessors.push({ bufferView: secret, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [hidden, hidden, 0] });
    const shape = { attributes: { POSITION: json.accessors.length - 1 }, material: 1 };
    // a room of another scene, a mesh of no node, lines beside the walls, an empty place
    json.meshes.push({ primitives: [shape] });
    json.nodes.push({ name: 'Vault', mesh: json.meshes.length - 1, translation: [hidden, 0, 0] }, { name: 'Ambush', translation: [hidden, 1, 0] });
    json.scenes.push({ nodes: [4] });
    json.scenes[0].nodes.push(5);
    json.meshes[1].primitives.push({ ...shape, mode: 1 });
  });
  const level = levelIn(data);
  const copy = whole(level);
  const latin = Buffer.from(copy).toString('latin1');
  assert.deepEqual(words.filter((w) => latin.includes(w)), [words[3]]);
  assert.equal(latin.includes(String(hidden)), false);
  assert.equal(latin.includes(Buffer.from(points).toString('latin1')), false);
  const json = jsonOf(copy);
  assert.deepEqual([json.nodes.length, json.meshes.length, json.images.length, json.materials.length, json.accessors.length, json.scenes.length], [4, 4, 1, 1, 12, 1]);
  assert.deepEqual(level.nodes.map((n) => n.node), json.nodes.map((n: Json) => n.name), 'the parts are called as the GM\'s list calls them');
  // the picture that stays is whole
  const v = json.bufferViews[json.images[0].bufferView];
  assert.deepEqual(Buffer.from(copy.subarray(copy.length - json.buffers[0].byteLength)).subarray(v.byteOffset, v.byteOffset + v.byteLength), Buffer.from(pngHead(8, 8, words[3])));
});

test('points of many meshes in one view: only those drawn stay, and they stay the same', () => {
  // one view for the points of two triangles, their normals between them, and a third number of the author's own
  const stride = 28;
  const bytes = new Float32Array((stride / 4) * 6);
  for (let i = 0; i < 6; i++) bytes.set([i < 3 ? i : 900 + i, i % 3 === 1 ? 5 : 0, i % 3 === 2 ? 5 : 0, 0, 1, 0, 12345], i * 7);
  const data = withBytes([new Uint8Array(bytes.buffer)], (json, [view]) => {
    json.bufferViews[view].byteStride = stride;
    const box = { min: [0, 0, 0], max: [5, 5, 5] };
    const put = (first: number, at: number) => json.accessors.push({ bufferView: view, byteOffset: first * stride + at, componentType: 5126, count: 3, type: 'VEC3', ...box }) - 1;
    json.meshes[0].primitives = [{ attributes: { POSITION: put(0, 0), NORMAL: put(0, 12) } }];
    json.meshes.push({ primitives: [{ attributes: { POSITION: put(3, 0), NORMAL: put(3, 12) } }] });
  });
  const copy = whole(levelIn(data));
  const json = jsonOf(copy);
  const bin = copy.slice(copy.length - json.buffers[0].byteLength);
  const { POSITION, NORMAL } = json.meshes[0].primitives[0].attributes;
  const read = (accessor: number): number[][] => {
    const a = json.accessors[accessor];
    const v = json.bufferViews[a.bufferView];
    return [0, 1, 2].map((i) => Array.from(new Float32Array(bin.buffer, bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0) + i * v.byteStride, 3)));
  };
  assert.deepEqual(read(POSITION), [[0, 0, 0], [1, 5, 0], [2, 0, 5]]);
  assert.deepEqual(read(NORMAL), [[0, 1, 0], [0, 1, 0], [0, 1, 0]]);
  assert.equal(json.accessors[POSITION].bufferView, json.accessors[NORMAL].bufferView, 'they still share a view');
  const all = Array.from(new Float32Array(bin.buffer, bin.byteOffset, bin.length / 4));
  assert.equal(all.some((x) => x > 900), false, 'neither the other triangle nor the third number');
});

test('numbers of two sizes laid over one another in one view each begin at their place', () => {
  // six indices from the second byte on, and the points from the fourth
  const bytes = new Uint8Array(40);
  bytes.set(new Uint8Array(Uint16Array.from([0, 1, 2]).buffer), 2);
  const copy = whole(levelIn(withBytes([bytes], (json, [view]) => {
    json.accessors.push({ bufferView: view, byteOffset: 4, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [5, 5, 5] }, { bufferView: view, byteOffset: 2, componentType: 5123, count: 3, type: 'SCALAR' });
    json.meshes[0].primitives = [{ attributes: { POSITION: json.accessors.length - 2 }, indices: json.accessors.length - 1 }];
  })));
  const json = jsonOf(copy);
  const { attributes, indices } = json.meshes[0].primitives[0];
  for (const [i, unit] of [[attributes.POSITION, 4], [indices, 2]]) {
    const a = json.accessors[i];
    assert.equal(((json.bufferViews[a.bufferView].byteOffset ?? 0) + (a.byteOffset ?? 0)) % unit, 0);
  }
});

test('views laid over one another do not make a file larger than the one that came', () => {
  const big = withBytes([new Uint8Array(20_000_000)], (json, [view]) => {
    const { byteOffset } = json.bufferViews[view];
    for (let i = 0; i < 30; i++) {
      json.bufferViews.push({ buffer: 0, byteOffset: byteOffset + i * 4, byteLength: 12_000_000 });
      json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: 5126, count: 1_000_000, type: 'VEC3' });
      json.meshes[0].primitives.push({ attributes: { POSITION: 0, NORMAL: json.accessors.length - 1 } });
    }
  });
  assert.equal(refusal(big), 'Файл модели повреждён');
});

test('a level is judged as every page will judge its copy', () => {
  assert.match(refusal(house((j) => { delete j.accessors[2].bufferView; j.accessors[2].count = 6_000_003; })), /^Слишком много треугольников: 2\s000\s\d{3} \(максимум 2\s000\s000\)$/);
  assert.match(refusal(house((j) => { j.meshes[0].primitives = Array.from({ length: 4097 }, () => j.meshes[0].primitives[0]); })), /^Слишком много частей: 4\s100 .*объедините их/);
  const wall = (w: number, h: number) => withBytes([pngHead(w, h)], (j, [view]) => {
    j.images = [{ bufferView: view }];
    j.textures = [{ source: 0 }];
    j.materials[0].normalTexture = { index: 0 };
  });
  assert.match(refusal(wall(16384, 16384)), /^Слишком большая текстура: 16384×16384/);
  levelIn(wall(8192, 8192));
  // what is not in the copy does not count against it
  levelIn(withBytes([pngHead(16384, 16384)], (j, [view]) => { j.images = [{ bufferView: view }]; }));
});

test('thousands of meshes on one skeleton are looked at as one', () => {
  const data = house((json) => {
    json.nodes = [...Array.from({ length: 20 }, (_, i) => ({ translation: [i, 0, 0] })), ...Array.from({ length: 9000 }, () => ({ mesh: 0, skin: 0 }))];
    json.scenes = [{ nodes: json.nodes.map((_: Json, i: number) => i) }];
    json.skins = [{ joints: Array.from({ length: 20 }, (_, i) => i) }];
    json.meshes[0].primitives = [json.meshes[0].primitives[0]];
  });
  // the best of a few: a busy machine makes any single one late
  let best = Infinity;
  for (let i = 0; i < 5 && best >= 600; i++) {
    const start = performance.now();
    assert.equal(refusal(data), 'Слишком много частей: 9 000 (максимум 4 096) — объедините их в редакторе'.replace(/(\d) (\d)/g, '$1\u{a0}$2'));
    best = Math.min(best, performance.now() - start);
  }
  assert.ok(best < 600, `${Math.round(best)} ms`);
});

test('bytes nobody asks for behind the last one do not go to the pages', () => {
  const secret = 'D:/somebody/house.blend';
  const plain = house();
  const json = jsonOf(plain);
  const bin = plain.subarray(plain.length - json.buffers[0].byteLength);
  const longer = Buffer.concat([bin, Buffer.from(secret)]);
  json.buffers[0].byteLength = longer.length;
  const copy = whole(levelIn(glbFile(json, longer)));
  assert.equal(Buffer.from(copy).includes(secret), false);
  assert.equal(jsonOf(copy).buffers[0].byteLength, bin.length);
  assert.equal(describeGlb(copy).readable, true);
  assert.deepEqual(new Uint8Array(copy.subarray(copy.length - bin.length)), new Uint8Array(bin), 'what is asked for stays as it was');
  // a file of accessors without bytes has no binary chunk to keep
  const zeros = levelIn(glbFile({ ...jsonOf(plain), bufferViews: [], accessors: json.accessors.map(({ bufferView: _, ...a }: Json) => a) }, bin));
  assert.equal(zeros.parts.length, 1);
});

test('a mesh on bones is where its bones hold it, and an entrance far from the level is nobody\'s', () => {
  const plain = house();
  const json = jsonOf(plain);
  const points = plain.subarray(plain.length - json.buffers[0].byteLength);
  json.nodes.push({ name: 'Bone', translation: [30, 0, 0] });
  json.scenes[0].nodes.push(4);
  json.skins = [{ joints: [4] }];
  json.nodes[3].skin = 0;
  const right = (): number => levelIn(glbFile(json, bin)).box.max[0];
  let bin: Uint8Array = points;
  assert.ok(Math.abs(right() - 30.03) < 1e-3, 'the door hangs on a bone thirty metres away');
  // the pose it was hung on in: the bone stood there already, and the door by the wall
  const rest = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -24, 0, 2.5, 1]);
  bin = Buffer.concat([points, new Uint8Array(rest.buffer)]);
  json.bufferViews.push({ buffer: 0, byteOffset: points.length, byteLength: 64 });
  json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: 5126, count: 1, type: 'MAT4' });
  Object.assign(json.skins[0], { inverseBindMatrices: json.accessors.length - 1 });
  json.buffers[0].byteLength = bin.length;
  assert.ok(Math.abs(right() - 12.2) < 1e-3, 'the walls are the end of the level again');
  assert.equal(levelIn(house((j) => { j.nodes.push({ name: 'Spawn', translation: [500, 0, 0] }); j.scenes[0].nodes.push(4); })).entry, undefined);
  assert.match(refusal(levelGlb(scaled(HOUSE, 1e-7))), /ни на что не похож/);
});

test('no file hangs or throws: broken in any place, deep, or made to be searched through for ever', () => {
  const data = house();
  const start = performance.now();
  let seed = 7;
  const next = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let i = 0; i < 1500; i++) {
    const bad = data.slice(0, i % 3 === 0 ? next(data.length) : data.length);
    // most of the damage goes to the description
    for (let k = 0; k <= i % 4 && bad.length > 0; k++) bad[next(i % 2 ? Math.min(4000, bad.length) : bad.length)] = next(256);
    const read = readLevelFile(bad);
    assert.equal(typeof read.ok, 'boolean');
  }
  for (let n = 0; n < 24; n++) assert.equal(readLevelFile(data.subarray(0, n)).ok, false);
  assert.equal(readLevelFile(glbFile(`{"asset":{"version":"2.0"},"materials":[${'['.repeat(500_000)}${']'.repeat(500_000)}]}`)).ok, false);
  const deep = (n: number): string => `${'{"extensions":{"KHR_materials_ior":'.repeat(n)}{}${'}}'.repeat(n)}`;
  assert.equal(typeof readLevelFile(glbFile(JSON.stringify(jsonOf(data)).replace('"materials":[', `"materials":[${deep(50_000)},`), data.subarray(data.length - 5000))).ok, 'boolean');
  const long = 3_000_000;
  for (const uri of [`data:a/${'b'.repeat(long)}`, `data:${';base64'.repeat(long / 7)}`, `data:image/png;base64,${'A'.repeat(long)}!`, `data:${'a/'.repeat(long / 2)}`]) {
    assert.equal(refusal(house((j) => { j.images = [{ uri }]; })), 'Файл модели повреждён');
  }
  assert.equal(readLevelFile(glbFile(`{"asset":{"version":"2.0"},"a":${' '.repeat(long)}x}`)).ok, false);
  assert.ok(levelIn(house((j) => { j.nodes[0].name = `${'a '.repeat(long / 2)}`; })).nodes[0].name.length <= 80);
  assert.ok(performance.now() - start < 20_000, 'it took too long');
});
