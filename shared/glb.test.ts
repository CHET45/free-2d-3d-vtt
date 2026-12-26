import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GLB_EXTENSIONS, GLB_LEVEL, GLB_PLAYER, GLB_RENDER, GLB_TEXTURES, GLB_WARN, describeGlb, glbProblem, glbWarnings } from './glb.ts';
import type { GlbFacts } from './glb.ts';
import type { GlbCaps, GlbVerdict } from './hooks.ts';
import { LIMITS } from './limits.ts';
import { mulberry32 } from './rng.ts';
import { HOOKS } from './schema.ts';

const enc = new TextEncoder();
/** The space between groups of digits in a Russian number. */
const NB = '\u{a0}';
const NOT_GLB = 'Файл не похож на GLB';
const pad4 = (n: number) => n + ((4 - (n % 4)) % 4);

interface Shape {
  /** The bytes of the JSON chunk instead of the JSON text of the value. */
  bytes?: Uint8Array;
  /** Bytes of a BIN chunk after the JSON chunk. */
  bin?: number | Uint8Array;
  magic?: string;
  version?: number;
  /** The length the header claims instead of the real one. */
  declared?: number;
}

/** A GLB in memory: the header, the JSON chunk padded with spaces, and a BIN chunk of zeros when asked for. */
function glb(json: unknown, o: Shape = {}): Uint8Array {
  const text = o.bytes ?? enc.encode(JSON.stringify(json));
  const jsonLength = pad4(text.length);
  const bin = typeof o.bin === 'number' ? o.bin : o.bin?.length ?? 0;
  const total = 20 + jsonLength + (bin > 0 ? 8 + pad4(bin) : 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set(enc.encode(o.magic ?? 'glTF'), 0);
  view.setUint32(4, o.version ?? 2, true);
  view.setUint32(8, o.declared ?? total, true);
  view.setUint32(12, jsonLength, true);
  out.set(enc.encode('JSON'), 16);
  out.set(text, 20);
  out.fill(0x20, 20 + text.length, 20 + jsonLength);
  if (bin > 0) {
    view.setUint32(20 + jsonLength, pad4(bin), true);
    out.set(enc.encode('BIN\u{0}'), 24 + jsonLength);
    if (typeof o.bin === 'object') out.set(o.bin, 28 + jsonLength);
  }
  return out;
}

/** One triangle, drawn once by the default scene; `over` replaces members of the top level. */
function scene(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ count: 3, componentType: 5126, type: 'VEC3' }],
    ...over,
  };
}

const facts = (over: Record<string, unknown> = {}) => describeGlb(glb(scene(over)));
/** `n` triangles in one primitive. */
const triangles = (n: number) => glb(scene({ accessors: [{ count: n * 3 }] }));
/** One triangle in each of `n` primitives of one mesh. */
const parts = (n: number) => glb(scene({ meshes: [{ primitives: Array.from({ length: n }, () => ({ attributes: { POSITION: 0 } })) }] }));
/** One triangle in a file of exactly `bytes` bytes. */
function sized(bytes: number): Uint8Array {
  const json = scene();
  return glb(json, { bin: bytes - 28 - pad4(enc.encode(JSON.stringify(json)).length) });
}
const oneLine = (text: string) => text.length > 0 && !/[\n\r\u{2028}\u{2029}]/u.test(text);

test('one triangle is readable, and nothing is wrong with it', () => {
  const data = glb(scene());
  assert.deepEqual(describeGlb(data), {
    readable: true, bytes: data.length, triangles: 1, draws: 1, lines: 0, materials: 0, unpacked: 36, cut: false, images: 0, sizes: [], pixels: 0, oddImages: 0, skinned: false, animations: [],
    needsDraco: false, needsMeshopt: false, instanced: false, external: false, unsupported: [],
  });
  assert.equal(glbProblem(describeGlb(data)), null);
  assert.equal(glbProblem(describeGlb(data), GLB_PLAYER), null);
  assert.deepEqual(glbWarnings(describeGlb(data)), []);
});

test('indexed triangles count their indices', () => {
  const f = facts({ meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], accessors: [{ count: 8 }, { count: 36 }] });
  assert.equal(f.triangles, 12);
  assert.equal(f.draws, 1);
});

test('what is not a GLB is unreadable and refused as such', () => {
  const whole = glb(scene());
  const cases: Array<[string, Uint8Array]> = [
    ['three bytes', new Uint8Array([1, 2, 3])],
    ['nothing', new Uint8Array(0)],
    ['a picture', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1])],
    ['another magic', glb(scene(), { magic: 'glTX' })],
    ['version 1', glb(scene(), { version: 1 })],
    ['cut short', whole.subarray(0, whole.length - 4)],
    ['a length that is not the file', glb(scene(), { declared: whole.length + 4 })],
    ['broken JSON', glb(null, { bytes: enc.encode('{"asset": ') })],
    ['an empty JSON chunk', glb(null, { bytes: new Uint8Array(0) })],
    ['JSON that is a list', glb([1, 2])],
    ['JSON that is a string', glb('glTF')],
    ['JSON that is null', glb(null)],
    ['no asset', glb(scene({ asset: undefined }))],
    ['an asset of version 1', glb(scene({ asset: { version: '1.0' } }))],
    ['an asset without a version', glb(scene({ asset: {} }))],
    ['bytes that are not UTF-8', glb(null, { bytes: new Uint8Array([0x7b, 0xff, 0x7d]) })],
  ];
  for (const [what, data] of cases) {
    const f = describeGlb(data);
    assert.equal(f.readable, false, what);
    assert.equal(f.bytes, data.length, what);
    assert.deepEqual([f.triangles, f.draws, f.lines, f.materials, f.images], [0, 0, 0, 0, 0], what);
    assert.equal(glbProblem(f), NOT_GLB, what);
    assert.deepEqual(glbWarnings(f), [], what);
  }
});

test('a JSON chunk may be padded with zeros and still be read', () => {
  const text = enc.encode(JSON.stringify(scene()));
  const zeros = new Uint8Array(pad4(text.length + 1));
  zeros.set(text);
  assert.equal(describeGlb(glb(null, { bytes: zeros })).readable, true);
});

test('a buffer or an image outside the file is refused; data URIs are part of the file', () => {
  const outside = facts({ buffers: [{ byteLength: 4, uri: 'mesh.bin' }] });
  assert.equal(outside.external, true);
  assert.equal(glbProblem(outside), 'Модель ссылается на внешние файлы — сохраните её одним файлом .glb');
  assert.equal(facts({ images: [{ uri: 'https://example.org/skin.png' }] }).external, true);
  assert.equal(facts({ images: [{ uri: 7 }] }).external, true);
  const inside = facts({ buffers: [{ byteLength: 4 }], images: [{ uri: 'data:image/png;base64,AAAA' }, { bufferView: 0, mimeType: 'image/png' }] });
  assert.equal(inside.external, false);
  assert.equal(inside.images, 2);
});

/** The head of a PNG: all that tells its size. */
function pngHead(w: number, h: number): Uint8Array {
  const out = new Uint8Array(24);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(out.buffer);
  view.setUint32(8, 13);
  out.set(enc.encode('IHDR'), 12);
  view.setUint32(16, w);
  view.setUint32(20, h);
  return out;
}

test('the pictures inside a model are counted with their pixels: a player may not bring many or huge ones', () => {
  const model = (...sizes: Array<[number, number]>) => {
    const heads = sizes.map(([w, h]) => pngHead(w, h));
    const bin = new Uint8Array(heads.length * 24);
    heads.forEach((b, i) => bin.set(b, i * 24));
    return glb(scene({
      images: heads.map((_, i) => ({ bufferView: i, mimeType: 'image/png' })),
      bufferViews: heads.map((_, i) => ({ buffer: 0, byteOffset: i * 24, byteLength: 24 })),
    }), { bin });
  };
  const two = describeGlb(model([2048, 2048], [1024, 512]));
  assert.deepEqual([two.images, two.pixels, two.oddImages], [2, 2048 * 2048 + 1024 * 512, 0]);
  assert.equal(glbProblem(two, GLB_PLAYER), null);
  const huge = describeGlb(model([16_384, 16_384]));
  assert.match(glbProblem(huge, GLB_PLAYER) ?? '', /^Слишком большие текстуры: 269 млн точек/);
  assert.equal(glbProblem(huge), null, 'the game master may');
  const many = describeGlb(model(...Array.from({ length: LIMITS.glbImages + 1 }, (): [number, number] => [8, 8])));
  assert.match(glbProblem(many, GLB_PLAYER) ?? '', /^Слишком много текстур: 17/);
  const inText = Buffer.from(pngHead(64, 32)).toString('base64');
  assert.equal(facts({ images: [{ uri: `data:image/png;base64,${inText}` }] }).pixels, 64 * 32);
  // a kind a browser may know and this check does not, a view past the end, base64 that is none
  for (const images of [[{ bufferView: 5 }], [{ uri: 'data:image/avif;base64,AAAA' }], [{ uri: 'data:image/png;base64,***' }], [null]]) {
    const odd = facts({ images });
    assert.equal(odd.oddImages, 1, JSON.stringify(images));
    assert.match(glbProblem(odd, GLB_PLAYER) ?? '', /Текстура модели не читается/);
  }
});

test('textures that must be KTX2 are refused with their own reason', () => {
  const ktx = facts({ extensionsUsed: ['KHR_texture_basisu'], extensionsRequired: ['KHR_texture_basisu'] });
  assert.deepEqual(ktx.unsupported, ['KHR_texture_basisu']);
  assert.equal(glbProblem(ktx), 'Текстуры KTX2 не поддерживаются — экспортируйте с PNG или JPEG');
  // used with a fallback picture, the loader takes the fallback
  assert.equal(glbProblem(facts({ extensionsUsed: ['KHR_texture_basisu'] })), null);
});

test('an extension the loader does not know is refused when the file requires it', () => {
  const unknown = facts({ extensionsUsed: ['EXT_unknown', 'EXT_other'], extensionsRequired: ['EXT_unknown', 'EXT_other'] });
  assert.deepEqual(unknown.unsupported, ['EXT_unknown', 'EXT_other']);
  assert.equal(glbProblem(unknown), 'Модель требует неподдерживаемое расширение: EXT_unknown');
  assert.equal(glbProblem(facts({ extensionsUsed: ['EXT_unknown'] })), null);
  const known = facts({ extensionsUsed: ['KHR_mesh_quantization', 'KHR_texture_transform'], extensionsRequired: ['KHR_mesh_quantization', 'KHR_texture_transform'] });
  assert.deepEqual(known.unsupported, []);
  assert.equal(glbProblem(known), null);
  // a name from the file is shown on one short line
  const odd = glbProblem(facts({ extensionsRequired: ['EXT_' + 'x'.repeat(300) + '\n\u{2028}'] }));
  assert.ok(odd !== null && oneLine(odd) && odd.length < 120, odd ?? '');
});

test('instancing is refused: the JSON does not say how many copies are drawn', () => {
  const instanced = facts({ nodes: [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 1 } } } }], extensionsUsed: ['EXT_mesh_gpu_instancing'] });
  assert.equal(instanced.instanced, true);
  assert.equal(glbProblem(instanced), 'Модель использует инстансинг — экспортируйте обычные меши');
  assert.equal(facts({ extensionsUsed: ['EXT_mesh_gpu_instancing'] }).instanced, true);
  assert.equal(facts({ nodes: [{ mesh: 0 }, { extensions: { EXT_mesh_gpu_instancing: {} } }] }).instanced, true);
});

test('a mesh counts once for every node of the default scene that draws it', () => {
  const three = facts({ scenes: [{ nodes: [0, 1, 2] }], nodes: [{ mesh: 0 }, { mesh: 0 }, { mesh: 0 }] });
  assert.deepEqual([three.triangles, three.draws], [3, 3]);
  const tree = facts({ nodes: [{ children: [1, 2] }, { mesh: 0 }, { mesh: 0, children: [3] }, { mesh: 0 }] });
  assert.deepEqual([tree.triangles, tree.draws], [3, 3]);
  const unused = facts({ nodes: [{ mesh: 0 }, { mesh: 0 }] });
  assert.deepEqual([unused.triangles, unused.draws], [1, 1], 'a node outside the scene is not drawn');
});

test('only the default scene is counted', () => {
  const two = {
    scenes: [{ nodes: [0] }, { nodes: [1] }],
    nodes: [{ mesh: 0 }, { mesh: 1 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }, { primitives: [{ attributes: { POSITION: 1 } }] }],
    accessors: [{ count: 3 }, { count: 36 }],
  };
  assert.equal(facts({ ...two, scene: 1 }).triangles, 12);
  assert.equal(facts({ ...two, scene: undefined }).triangles, 1);
  const empty = facts({ scenes: undefined, scene: undefined });
  assert.deepEqual([empty.readable, empty.triangles, empty.draws], [true, 0, 0]);
  assert.equal(glbProblem(empty), 'В модели нет геометрии');
});

test('strips and fans count n − 2 triangles; lines and points draw without triangles', () => {
  const prim = (mode: number, count: number, indexed = false) =>
    facts({ meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode, ...(indexed ? { indices: 1 } : {}) }] }], accessors: [{ count }, { count }] });
  assert.equal(prim(5, 5).triangles, 3);
  assert.equal(prim(6, 6).triangles, 4);
  assert.equal(prim(5, 4, true).triangles, 2);
  assert.equal(prim(5, 1).triangles, 0);
  assert.equal(prim(4, 9).triangles, 3);
  for (const mode of [0, 1, 2, 3]) {
    const f = prim(mode, 12);
    assert.deepEqual([f.triangles, f.draws, f.lines], [0, 1, 1], `mode ${mode}`);
    assert.equal(glbProblem(f), 'В модели нет геометрии', 'lines alone are no figurine');
  }
  const odd = prim(9, 12);
  assert.deepEqual([odd.triangles, odd.draws, odd.lines], [0, 1, 0]);
});

test('broken counts in the JSON do not break the count', () => {
  const at = (count: unknown) => facts({ accessors: [{ count }] }).triangles;
  assert.equal(at(-6), 0);
  assert.equal(at('9'), 0);
  assert.equal(at(null), 0);
  assert.equal(at(7.5), 2);
  assert.equal(at(1e300), Math.floor(Number.MAX_SAFE_INTEGER / 3));
  assert.equal(facts({ meshes: [{ primitives: [{ attributes: { POSITION: 7 } }] }] }).triangles, 0, 'an accessor that is not there');
  const huge = facts({ scenes: [{ nodes: [0, 1, 2, 3] }], nodes: [{ mesh: 0 }, { mesh: 0 }, { mesh: 0 }, { mesh: 0 }], accessors: [{ count: 1e300 }] });
  assert.equal(huge.triangles, Number.MAX_SAFE_INTEGER);
  assert.equal(glbProblem(huge), `Слишком много треугольников: ${'9007199254740991'.replace(/\B(?=(\d{3})+(?!\d))/g, NB)} (максимум 300${NB}000)`);
});

const CUT = 'В модели слишком много узлов, или они вложены слишком глубоко — упростите её в редакторе';

test('a file whose nodes were not all counted is refused, whatever was counted', () => {
  const loop = facts({ nodes: [{ mesh: 0, children: [0] }] });
  assert.equal(glbProblem(loop, GLB_PLAYER), CUT);
  const chain = (n: number) => facts({ nodes: Array.from({ length: n }, (_, i) => ({ mesh: 0, children: i < n - 1 ? [i + 1] : [] })) });
  assert.deepEqual([chain(100).draws, chain(100).cut], [100, false], 'the bones of a snake');
  assert.deepEqual([chain(LIMITS.glbDepth).draws, chain(LIMITS.glbDepth).cut], [LIMITS.glbDepth, false]);
  assert.equal(chain(LIMITS.glbDepth + 1).cut, true);
  const wide = (n: number) => facts({ scenes: [{ nodes: Array.from({ length: n }, () => 0) }] });
  assert.deepEqual([wide(LIMITS.glbNodes).draws, wide(LIMITS.glbNodes).cut], [LIMITS.glbNodes, false]);
  assert.equal(wide(LIMITS.glbNodes + 1).cut, true);
  // the mesh of a million triangles stands behind ten thousand empty nodes
  const behind = facts({
    scenes: [{ nodes: Array.from({ length: LIMITS.glbNodes + 1 }, (_, i) => i) }], nodes: [...Array.from({ length: LIMITS.glbNodes }, () => ({})), { mesh: 0 }], accessors: [{ count: 3e9 }],
  });
  assert.equal(glbProblem(behind, GLB_LEVEL), CUT);
});

test('what the numbers of a file take in memory has a cap: a file of a kilobyte may ask for any amount', () => {
  const zeros = (over: Record<string, unknown>) => facts({ accessors: [{ count: 3, componentType: 5126, type: 'VEC3' }, over] });
  const bomb = zeros({ count: 20_000_000, componentType: 5126, type: 'VEC3' });
  assert.equal(bomb.unpacked, 240_000_036);
  assert.equal(glbProblem(bomb, GLB_PLAYER), 'Модель слишком большая: в памяти её точки займут 240,1 МБ (максимум 64 МБ)');
  assert.match(glbProblem(bomb, GLB_RENDER) ?? '', /максимум 200 МБ/);
  assert.equal(glbProblem(bomb, GLB_LEVEL), null);
  assert.match(glbProblem(zeros({ count: 50_000_000, componentType: 5126, type: 'VEC3' }), GLB_LEVEL) ?? '', /максимум 500 МБ/);
  // a kind that is a name every object has is no kind, and the sum stays a number
  assert.equal(zeros({ count: 1e9, componentType: 'constructor', type: 'toString' }).unpacked, 64e9 + 36);
  const packed = facts({ bufferViews: [{ extensions: { EXT_meshopt_compression: { count: 1e9, byteStride: 16 } } }] });
  assert.equal(packed.unpacked, 16e9 + 36);
});

test('the pictures of a level have caps too: all together and each', () => {
  const picture = (w: number, h: number) => {
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, w);
    new DataView(png.buffer).setUint32(20, h);
    return png;
  };
  const pictured = (n: number, w: number, h: number) => describeGlb(glb(scene({
    images: Array.from({ length: n }, () => ({ bufferView: 0 })), bufferViews: [{ buffer: 0, byteLength: 33 }],
  }), { bin: picture(w, h) }));
  assert.equal(glbProblem(pictured(48, 4096, 4096), GLB_LEVEL), null);
  assert.match(glbProblem(pictured(49, 4096, 4096), GLB_LEVEL) ?? '', /^Слишком большие текстуры: 823 млн точек \(максимум 806\)/);
  assert.equal(glbProblem(pictured(1, 8192, 8192), GLB_LEVEL), null);
  assert.equal(glbProblem(pictured(1, 16384, 8192), GLB_LEVEL), 'Слишком большая текстура: 16384×8192 — уменьшите её до 2048×2048');
  assert.match(glbProblem(pictured(513, 1, 1), GLB_LEVEL) ?? '', /^Слишком много текстур: 513/);
});

test('the size of an AVIF is read as the pages will need it', () => {
  const avif = new Uint8Array(64);
  avif.set(enc.encode('ftypavif'), 4);
  avif.set(enc.encode('ispe'), 30);
  new DataView(avif.buffer).setUint32(38, 300);
  new DataView(avif.buffer).setUint32(42, 200);
  const f = describeGlb(glb(scene({ images: [{ bufferView: 0 }], bufferViews: [{ buffer: 0, byteLength: 64 }] }), { bin: avif }));
  assert.deepEqual([f.sizes, f.oddImages], [[[300, 200]], 0]);
});

test('a crafted file is counted as quickly as a real one: repeated meshes and long lists of nodes cost bounded work', () => {
  /** Indices that name no node: out of range, negative, not whole, not a number. */
  const noNode = [7, -1, 0.5, '1', null];
  const cases: Array<[string, Record<string, unknown>, number, GlbVerdict]> = [
    [
      'one mesh of 40 000 primitives drawn by 10 000 roots',
      {
        scenes: [{ nodes: Array.from({ length: 10_000 }, () => 0) }],
        meshes: [{ primitives: Array.from({ length: 40_000 }, () => ({ attributes: { POSITION: 0 } })) }],
      },
      400_000_000,
      { ok: false, msg: `Слишком много треугольников: 400${NB}000${NB}000 (максимум 60${NB}000)` },
    ],
    [
      'a node without a mesh that lists itself 200 000 times',
      { nodes: [{ children: Array.from({ length: 200_000 }, () => 0) }] },
      0,
      { ok: false, msg: CUT },
    ],
    [
      'one triangle, then a node without a mesh that lists itself 300 000 times',
      { scenes: [{ nodes: [0, 1] }], nodes: [{ mesh: 0 }, { children: Array.from({ length: 300_000 }, () => 1) }] },
      1,
      { ok: false, msg: CUT },
    ],
    [
      'one triangle, then a node without a mesh that lists itself twice and 100 000 indices that name no node',
      {
        scenes: [{ nodes: [0, 1] }],
        nodes: [{ mesh: 0 }, { children: [1, 1, ...Array.from({ length: 100_000 }, (_, i) => noNode[i % noNode.length])] }],
      },
      1,
      { ok: false, msg: CUT },
    ],
  ];
  const quick = <T>(what: string, run: () => T): T => {
    // the best of a few: a busy machine makes any single one late
    let best = Infinity;
    for (let i = 0; ; i++) {
      const start = performance.now();
      const out = run();
      best = Math.min(best, performance.now() - start);
      if (best < 250) return out;
      assert.ok(i < 4, `${what}: ${Math.round(best)} ms`);
    }
  };
  for (const [what, over, drawn, verdict] of cases) {
    const data = glb(scene(over));
    const f = quick(what, () => describeGlb(data));
    assert.deepEqual([f.readable, f.triangles, f.draws, f.lines], [true, drawn, drawn, 0], what);
    assert.deepEqual(quick(what, () => HOOKS.glb(data, GLB_PLAYER)), verdict, what);
  }
});

test('each cap holds at its threshold and refuses one past it', () => {
  const problem = (data: Uint8Array, caps?: GlbCaps) => glbProblem(describeGlb(data), caps);
  assert.equal(problem(triangles(60_000), GLB_PLAYER), null);
  assert.equal(problem(triangles(60_001), GLB_PLAYER), `Слишком много треугольников: 60${NB}001 (максимум 60${NB}000)`);
  assert.equal(problem(triangles(300_000)), null);
  assert.equal(problem(triangles(300_001)), `Слишком много треугольников: 300${NB}001 (максимум 300${NB}000)`);
  assert.equal(problem(parts(24), GLB_PLAYER), null);
  assert.equal(problem(parts(25), GLB_PLAYER), 'Слишком много частей: 25 (максимум 24) — объедините их в редакторе');
  assert.equal(problem(parts(64)), null);
  assert.equal(problem(parts(65)), 'Слишком много частей: 65 (максимум 64) — объедините их в редакторе');
  assert.equal(sized(GLB_PLAYER.bytes).length, 8_000_000);
  assert.equal(problem(sized(GLB_PLAYER.bytes), GLB_PLAYER), null);
  assert.equal(problem(sized(GLB_PLAYER.bytes + 4), GLB_PLAYER), 'Модель слишком большая: 8,1 МБ (максимум 8 МБ)');
  const f = describeGlb(glb(scene()));
  assert.equal(glbProblem({ ...f, bytes: 9_300_000 }, GLB_PLAYER), 'Модель слишком большая: 9,3 МБ (максимум 8 МБ)');
  assert.equal(glbProblem({ ...f, bytes: 32_000_000 }), null);
  assert.equal(glbProblem({ ...f, bytes: 32_000_001 }), 'Модель слишком большая: 32,1 МБ (максимум 32 МБ)');
});

test('the first reason wins, in the order of the design', () => {
  const f: GlbFacts = describeGlb(glb(scene()));
  const all: GlbFacts = {
    ...f, external: true, unsupported: ['KHR_texture_basisu', 'EXT_unknown'], instanced: true, triangles: 0, bytes: 99_000_000, draws: 999,
  };
  const reasons: string[] = [];
  let left = all;
  for (const strip of [
    { external: false }, { unsupported: ['EXT_unknown'] }, { unsupported: [] }, { instanced: false }, { triangles: 999_999 },
    { bytes: 100 }, { triangles: 10 }, { draws: 1 },
  ]) {
    reasons.push(glbProblem(left) ?? 'нет');
    left = { ...left, ...strip };
  }
  reasons.push(glbProblem(left) ?? 'нет');
  assert.deepEqual(reasons, [
    'Модель ссылается на внешние файлы — сохраните её одним файлом .glb',
    'Текстуры KTX2 не поддерживаются — экспортируйте с PNG или JPEG',
    'Модель требует неподдерживаемое расширение: EXT_unknown',
    'Модель использует инстансинг — экспортируйте обычные меши',
    'В модели нет геометрии',
    'Модель слишком большая: 99 МБ (максимум 32 МБ)',
    `Слишком много треугольников: 999${NB}999 (максимум 300${NB}000)`,
    'Слишком много частей: 999 (максимум 64) — объедините их в редакторе',
    'нет',
  ]);
});

test('compression, skins, materials and clips are read from the JSON', () => {
  assert.equal(facts({ extensionsUsed: ['KHR_draco_mesh_compression'] }).needsDraco, true);
  const draco = facts({ extensionsUsed: ['KHR_draco_mesh_compression'], extensionsRequired: ['KHR_draco_mesh_compression'] });
  assert.deepEqual([draco.needsDraco, draco.needsMeshopt, draco.unsupported], [true, false, []]);
  assert.equal(glbProblem(draco), null);
  assert.equal(facts({ extensionsUsed: ['EXT_meshopt_compression'] }).needsMeshopt, true);
  assert.equal(facts({ extensionsRequired: ['KHR_meshopt_compression'] }).needsMeshopt, true);
  assert.equal(facts().needsDraco, false);
  const rich = facts({
    skins: [{ joints: [0] }], materials: [{}, { name: 'cloth' }], animations: [{ name: 'Idle', channels: [] }, { channels: [] }, { name: 'Run' }],
  });
  assert.deepEqual([rich.skinned, rich.materials, rich.animations], [true, 2, ['Idle', '', 'Run']]);
});

test('warnings for the uploader: a heavy file, many triangles or parts, a skeleton without a rest pose, lines', () => {
  const f = describeGlb(glb(scene()));
  const warned = (over: Partial<GlbFacts>) => glbWarnings({ ...f, ...over });
  assert.deepEqual(warned({ bytes: GLB_WARN.bytes, triangles: GLB_WARN.triangles, draws: GLB_WARN.draws }), []);
  assert.deepEqual(warned({ bytes: 4_200_000 }), ['Большой файл: 4,2 МБ — у игроков он будет загружаться дольше']);
  assert.deepEqual(warned({ triangles: 31_000 }), [`Тяжёлая модель: 31${NB}000 треугольников — на слабых устройствах стол может тормозить`]);
  assert.ok(warned({ triangles: 25_001 })[0].includes(`: 25${NB}001 треугольник — `), warned({ triangles: 25_001 })[0]);
  assert.ok(warned({ triangles: 25_002 })[0].includes(`: 25${NB}002 треугольника — `), warned({ triangles: 25_002 })[0]);
  assert.deepEqual(warned({ draws: 9 }), ['Много частей: 9 — модель будет рисоваться медленнее']);
  const skeleton = 'Модель со скелетом без анимации покоя (idle, stand, pose или breath): на столе она может стоять в T-позе';
  assert.deepEqual(warned({ skinned: true }), [skeleton]);
  assert.deepEqual(warned({ skinned: true, animations: ['Run', 'Walk'] }), [skeleton]);
  assert.deepEqual(warned({ skinned: true, animations: ['Run', 'IdleLoop'] }), []);
  assert.deepEqual(warned({ skinned: true, animations: ['breathing'] }), []);
  assert.deepEqual(warned({ lines: 2 }), ['Линии и точки модели на столе почти не видны — экспортируйте их полигонами']);
  for (const text of warned({ bytes: 9e6, triangles: 9e4, draws: 30, skinned: true, lines: 1 })) assert.ok(oneLine(text) && /[а-яё]/u.test(text), text);
});

test('the assembled hook judges a model with the caps of the uploader', () => {
  const player: GlbCaps = { bytes: LIMITS.upload.player.model, triangles: LIMITS.glbTris.player, draws: LIMITS.glbDraws.player, unpacked: LIMITS.glbUnpacked.player };
  const gm: GlbCaps = { bytes: LIMITS.upload.gm.model, triangles: LIMITS.glbTris.gm, draws: LIMITS.glbDraws.gm, unpacked: LIMITS.glbUnpacked.gm };
  assert.deepEqual(HOOKS.glb(glb(scene()), player), { ok: true, triangles: 1, draws: 1 });
  assert.deepEqual(HOOKS.glb(triangles(60_001), player), { ok: false, msg: `Слишком много треугольников: 60${NB}001 (максимум 60${NB}000)` });
  assert.deepEqual(HOOKS.glb(triangles(60_001), gm), { ok: true, triangles: 60_001, draws: 1 });
  assert.deepEqual(HOOKS.glb(parts(25), player), { ok: false, msg: 'Слишком много частей: 25 (максимум 24) — объедините их в редакторе' });
  assert.deepEqual(HOOKS.glb(new Uint8Array([1, 2, 3]), player), { ok: false, msg: NOT_GLB });
  assert.deepEqual(HOOKS.glb(glb({ asset: { version: '2.0' } }), gm), { ok: false, msg: 'В модели нет геометрии' });
});

test('what any table draws and what a player may upload come from the limits', () => {
  assert.deepEqual(GLB_PLAYER, { bytes: LIMITS.upload.player.model, triangles: LIMITS.glbTris.player, draws: LIMITS.glbDraws.player, unpacked: LIMITS.glbUnpacked.player, images: LIMITS.glbImages, pixels: LIMITS.glbPixels });
  assert.deepEqual(GLB_RENDER, { bytes: 32_000_000, triangles: 300_000, draws: 64, unpacked: 200_000_000 });
  for (const role of ['player', 'gm', 'inbox'] as const) {
    assert.ok(GLB_RENDER.bytes >= LIMITS.upload[role].model, role);
    assert.ok(GLB_RENDER.triangles >= LIMITS.glbTris[role], role);
    assert.ok(GLB_RENDER.draws >= LIMITS.glbDraws[role], role);
  }
  for (const caps of [GLB_PLAYER, GLB_RENDER, GLB_WARN, GLB_TEXTURES]) assert.ok(Object.isFrozen(caps));
  assert.ok(GLB_WARN.bytes < GLB_PLAYER.bytes && GLB_WARN.triangles < GLB_PLAYER.triangles && GLB_WARN.draws < GLB_PLAYER.draws);
  assert.deepEqual(GLB_TEXTURES, { side: 1024, bytes: 48 * 1024 * 1024 });
  assert.ok(Object.isFrozen(GLB_EXTENSIONS));
  for (const name of ['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_meshopt_compression', 'KHR_mesh_quantization']) {
    assert.ok(GLB_EXTENSIONS.includes(name), name);
  }
  for (const name of ['KHR_texture_basisu', 'EXT_mesh_gpu_instancing']) assert.ok(!GLB_EXTENSIONS.includes(name), name);
  assert.equal(GLB_EXTENSIONS.length, 20);
});

const pick = <T>(rnd: () => number, list: readonly T[]): T => list[Math.floor(rnd() * list.length)];

/** JSON of any shape, with the words of a glTF file among its keys and leaves. */
function fuzzJson(rnd: () => number, depth: number): unknown {
  const leaves = [null, true, false, 0, 1, 2, -1, 3.5, 1e300, '', 'data:,', 'x.bin', 'EXT_mesh_gpu_instancing', 'KHR_draco_mesh_compression', '2.0'];
  const roll = rnd();
  if (depth > 4 || roll < 0.35) return pick(rnd, leaves);
  if (roll < 0.6) return Array.from({ length: Math.floor(rnd() * 5) }, () => fuzzJson(rnd, depth + 1));
  const keys = [
    'asset', 'version', 'scene', 'scenes', 'nodes', 'children', 'mesh', 'meshes', 'primitives', 'attributes', 'POSITION', 'indices',
    'mode', 'accessors', 'count', 'buffers', 'images', 'uri', 'extensions', 'extensionsUsed', 'extensionsRequired', 'skins', 'animations',
    'name', 'materials', 'EXT_mesh_gpu_instancing',
  ];
  return Object.fromEntries(Array.from({ length: Math.floor(rnd() * 6) }, () => [pick(rnd, keys), fuzzJson(rnd, depth + 1)]));
}

test('never throws: 500 random buffers and 500 files of JSON in any shape', () => {
  const rnd = mulberry32(4242);
  const sane = (f: GlbFacts) => {
    for (const n of [f.triangles, f.draws, f.lines, f.materials, f.images]) assert.ok(Number.isSafeInteger(n) && n >= 0, String(n));
    assert.ok(f.animations.every((a) => typeof a === 'string') && f.unsupported.every((a) => typeof a === 'string'));
    const problem = glbProblem(f);
    assert.ok(problem === null || oneLine(problem));
    for (const w of glbWarnings(f)) assert.ok(oneLine(w));
  };
  for (let i = 0; i < 500; i++) {
    const bytes = new Uint8Array(Math.floor(rnd() * 200));
    for (let j = 0; j < bytes.length; j++) bytes[j] = Math.floor(rnd() * 256);
    if (i % 5 === 0 && bytes.length >= 4) bytes.set(enc.encode('glTF'));
    sane(describeGlb(bytes));
  }
  let readable = 0;
  for (let i = 0; i < 500; i++) {
    const json = fuzzJson(rnd, 0);
    const base = typeof json === 'object' && json !== null && !Array.isArray(json) ? json : {};
    const shaped = i % 2 ? { ...base, asset: { version: '2.0' } } : json;
    const f = describeGlb(glb(shaped));
    if (f.readable) readable++;
    sane(f);
  }
  assert.ok(readable >= 150, `${readable} of 500 were read`);
});
