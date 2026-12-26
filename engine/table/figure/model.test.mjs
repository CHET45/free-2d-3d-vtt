import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import * as THREE from 'three';
import { GLB_RENDER } from '../../../shared/glb.ts';
import { planTextures } from '../../core/glb.ts';
import { acquireModel, createModelFigure, fitTransform } from './model.ts';

// a released model is kept for 30 s and a download gives up after 30 s of silence: without this the file would wait for them
mock.timers.enable({ apis: ['setTimeout'] });

const near = (a, b, label = '') => assert.ok(Math.abs(a - b) < 1e-9, `${label}: ${a} is not ${b}`);

function nearAll(actual, expected, label = '') {
  assert.equal(actual.length, expected.length, label);
  actual.forEach((v, i) => near(v, expected[i], `${label} [${i}]`));
}

// ---------------------------------------------------------------------------------------------------------------
// fitTransform

/** Where a point of the box lands under a transform. */
const place = (fit, p) => p.map((v, i) => v * fit.scale + fit.offset[i]);

test('fitTransform: the bottom centre lands on the origin and the height becomes 1.7', () => {
  const fit = fitTransform([2, 5, -1], [4, 9, 1]);
  near(fit.scale, 1.7 / 4, 'scale');
  nearAll(place(fit, [3, 5, 0]), [0, 0, 0], 'bottom centre');
  nearAll(place(fit, [3, 9, 0]), [0, 1.7, 0], 'top centre');
});

test('fitTransform: a box wider than 1.6 x 1.7 at that height is fitted by its width', () => {
  const fit = fitTransform([-5, 0, -1], [5, 1, 1]);
  near(fit.scale, (1.6 * 1.7) / 10, 'scale');
  nearAll(place(fit, [0, 0, 0]), [0, 0, 0], 'bottom centre');
  const deep = fitTransform([-1, 0, -6], [1, 2, 6]);
  near(deep.scale, (1.6 * 1.7) / 12, 'the depth counts as width too');
});

test('fitTransform: a box just inside the width cap keeps the height rule', () => {
  const fit = fitTransform([-0.8, 0, -0.1], [0.8, 1, 0.1]);
  near(fit.scale, 1.7, 'scale');
});

test('fitTransform: a flat box is fitted by its width', () => {
  const fit = fitTransform([-1, 3, -1], [1, 3, 1]);
  near(fit.scale, (1.6 * 1.7) / 2, 'scale');
  nearAll(place(fit, [0, 3, 0]), [0, 0, 0], 'bottom centre');
});

test('fitTransform: empty, degenerate and non-finite boxes give null', () => {
  assert.equal(fitTransform([Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]), null, 'the empty Box3');
  assert.equal(fitTransform([1, 1, 1], [0, 2, 2]), null, 'min above max');
  assert.equal(fitTransform([1, 1, 1], [1, 1, 1]), null, 'a point');
  assert.equal(fitTransform([0, 0, 0], [1, NaN, 1]), null, 'NaN');
  assert.equal(fitTransform([0, -Infinity, 0], [1, 1, 1]), null, 'infinite');
});

// ---------------------------------------------------------------------------------------------------------------
// planTextures

const COST = 4 * 1.33;
const cost = (sizes) => sizes.reduce((sum, [w, h]) => sum + w * h * COST, 0);

test('planTextures: sides over the limit shrink to it and keep the proportions', () => {
  assert.deepEqual(planTextures([[4096, 2048], [512, 512], [300, 1200]], 1024, Infinity), [[1024, 512], [512, 512], [256, 1024]]);
});

test('planTextures: over the budget the largest is halved first, until the sum fits', () => {
  const plan = planTextures([[1024, 1024], [512, 512]], 1024, 1024 * 1024 * COST);
  assert.deepEqual(plan, [[512, 512], [512, 512]]);
  const three = planTextures([[1024, 1024], [1024, 1024], [256, 256]], 1024, 1.2 * 1024 * 1024 * COST);
  assert.ok(cost(three) <= 1.2 * 1024 * 1024 * COST, 'it fits');
  assert.deepEqual(three, [[512, 512], [512, 512], [256, 256]]);
});

test('planTextures: a budget nothing fits ends at one pixel each', () => {
  assert.deepEqual(planTextures([[8, 2], [3, 3]], 1024, 0), [[1, 1], [1, 1]]);
  assert.deepEqual(planTextures([], 1024, 0), []);
});

// ---------------------------------------------------------------------------------------------------------------
// GLB files assembled in memory

const pad = (bytes, to, fill) => {
  const out = new Uint8Array(Math.ceil(bytes.length / to) * to).fill(fill);
  out.set(bytes);
  return out;
};

/** A GLB container: the JSON chunk and an optional BIN chunk. */
function glb(json, bin = null) {
  const text = pad(new TextEncoder().encode(JSON.stringify(json)), 4, 0x20);
  const data = bin === null ? null : pad(bin, 4, 0);
  const length = 12 + 8 + text.length + (data === null ? 0 : 8 + data.length);
  const out = new Uint8Array(length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, length, true);
  view.setUint32(12, text.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  if (data !== null) {
    const at = 20 + text.length;
    view.setUint32(at, data.length, true);
    view.setUint32(at + 4, 0x004e4942, true);
    out.set(data, at + 8);
  }
  return out;
}

/** One triangle 1 m wide and 1 m tall standing on y = 0, in the plane z = 0. */
const TRIANGLE = new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0]);

/** A file with one triangle; `over` adds to or replaces top-level keys, `extra` floats go after the triangle. */
function triangleFile(over = {}, extra = []) {
  const floats = new Float32Array([...TRIANGLE, ...extra]);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'body' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.5, 0, 0], max: [0.5, 1, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
    buffers: [{ byteLength: floats.byteLength }],
    ...over,
  };
  return glb(json, new Uint8Array(floats.buffer));
}

// ---------------------------------------------------------------------------------------------------------------
// the network

/** Files by URL, the requests made and how each URL answers. */
const net = { files: new Map(), asked: [], answer: new Map() };

globalThis.fetch = async (url, init) => {
  net.asked.push(url);
  const answer = net.answer.get(url);
  if (answer === 'offline') throw new TypeError('Failed to fetch');
  if (typeof answer === 'object') return answer;
  const status = typeof answer === 'number' ? answer : net.files.has(url) ? 200 : 404;
  const bytes = net.files.get(url) ?? new Uint8Array(0);
  assert.ok(init?.signal instanceof AbortSignal, 'every download can be cut off');
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-length': String(bytes.length) }),
    blob: async () => new Blob([bytes.slice()]),
  };
};

let serial = 0;
/** An asset id no other test has used: models are shared by id across the whole file. */
const freshId = () => (++serial).toString(16).padStart(20, '0') + '.glb';

/** Serves `bytes` under a new id and returns the id. */
function serve(bytes) {
  const id = freshId();
  net.files.set(url(id), bytes);
  return id;
}

const url = (id) => '/media/' + id;

function env(over = {}) {
  return {
    assetUrl: url, quality: true, weak: false, lighting: 'day', anisotropy: 4,
    viewport: new THREE.Vector2(1280, 720), invalidate() {}, ...over,
  };
}

const asked = (id) => net.asked.filter((u) => u === url(id)).length;

async function refusal(promise) {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  assert.fail('the load should have failed');
}

/** Every object under `root` that passes `is`. */
function all(root, is) {
  const out = [];
  root.traverse((o) => {
    if (is(o)) out.push(o);
  });
  return out;
}

const meshesOf = (visual) => all(visual.object, (o) => o.isMesh);

/** Lets the timers of the keep-alive run. */
const later = (ms) => mock.timers.tick(ms);

// ---------------------------------------------------------------------------------------------------------------
// acquireModel

test('a plain file loads into a template with its facts, counts and measures at scale 1', async () => {
  const id = serve(triangleFile());
  const got = await acquireModel(id, env());
  const t = got.template;
  assert.equal(t.id, id);
  assert.equal(t.facts.readable, true);
  assert.equal(t.facts.triangles, 1);
  assert.equal(t.skinned, false);
  assert.deepEqual(t.stats, { triangles: 1, drawCalls: 1, textureBytes: 0 });
  near(t.metrics.height, 1.7, 'height');
  near(t.metrics.chest, 0.62 * 1.7, 'chest');
  near(t.metrics.head, 0.9 * 1.7, 'head');
  near(t.metrics.radius, 0.85, 'radius');
  nearAll(t.metrics.hand, [-0.6 * 0.85, 0.6 * 1.7, 0.4 * 0.85], 'hand');
  got.release();
});

/** A file with one triangle `2 x half` m wide and 1 m tall. */
function spanning(half) {
  const floats = new Float32Array([-half, 0, 0, half, 0, 0, 0, 1, 0]);
  return glb({
    asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-half, 0, 0], max: [half, 1, 0] }],
    bufferViews: [{ buffer: 0, byteLength: 36 }], buffers: [{ byteLength: 36 }],
  }, new Uint8Array(floats.buffer));
}

test('the radius of a model is held between 0.3 and 1.36', async () => {
  const got = await acquireModel(serve(spanning(0.05)), env());
  near(got.template.metrics.radius, 0.3, 'a thin model');
  got.release();

  const lying = await acquireModel(serve(spanning(10)), env());
  near(lying.template.metrics.radius, 1.36, 'a wide model');
  near(lying.template.metrics.height, (1.6 * 1.7) / 20, 'its height follows the width cap');
  lying.release();
});

test('a meshopt-compressed file is decoded', async (t) => {
  // the encoder comes with the three.js typings, not as a dependency of this project
  const encoder = await import('meshoptimizer/encoder').then((m) => m.MeshoptEncoder, () => null);
  if (encoder === null) return t.skip('no meshopt encoder installed');
  await encoder.ready;
  const packed = encoder.encodeGltfBuffer(new Uint8Array(TRIANGLE.buffer.slice(0)), 3, 12, 'ATTRIBUTES');
  const id = serve(glb({
    asset: { version: '2.0' },
    extensionsUsed: ['EXT_meshopt_compression'],
    extensionsRequired: ['EXT_meshopt_compression'],
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.5, 0, 0], max: [0.5, 1, 0] }],
    bufferViews: [{
      buffer: 1, byteOffset: 0, byteLength: 36, byteStride: 12,
      extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: 0, byteLength: packed.length, byteStride: 12, count: 3, mode: 'ATTRIBUTES' } },
    }],
    buffers: [{ byteLength: packed.length }, { byteLength: 36, extensions: { EXT_meshopt_compression: { fallback: true } } }],
  }, packed));
  const got = await acquireModel(id, env());
  assert.deepEqual(got.template.stats, { triangles: 1, drawCalls: 1, textureBytes: 0 });
  near(got.template.metrics.height, 1.7, 'height');
  got.release();
});

test('calls that overlap share one download, and a held model is not fetched again', async () => {
  const id = serve(triangleFile());
  const [a, b] = await Promise.all([acquireModel(id, env()), acquireModel(id, env())]);
  assert.equal(a.template, b.template);
  assert.equal(asked(id), 1);
  const c = await acquireModel(id, env());
  assert.equal(c.template, a.template, 'a cached template still comes through the promise');
  assert.equal(asked(id), 1);
  for (const got of [a, b, c]) got.release();
});

test('a template per side of the textures: quality off or a weak device has its own, smaller one', async () => {
  const id = serve(triangleFile());
  const sharp = await acquireModel(id, env());
  const small = await acquireModel(id, env({ quality: false }));
  const weak = await acquireModel(id, env({ weak: true }));
  assert.equal(sharp.template.side, 1024);
  assert.equal(small.template.side, 512);
  assert.notEqual(small.template, sharp.template);
  assert.equal(weak.template, small.template, 'one side, one template');
  for (const got of [sharp, small, weak]) got.release();
});

test('the template is kept 30 s after the last release, then disposed and fetched anew', async () => {
  const id = serve(triangleFile());
  const a = await acquireModel(id, env());
  const b = await acquireModel(id, env());
  const figure = createModelFigure(a.template, 0, env());
  const geometry = meshesOf(figure)[0].geometry;
  const material = meshesOf(figure)[0].material;
  let gone = 0;
  geometry.addEventListener('dispose', () => gone++);
  material.addEventListener('dispose', () => gone++);
  figure.dispose();
  a.release();
  a.release();
  later(60_000);
  assert.equal(gone, 0, 'a release given twice counts once; the other holder keeps it');
  b.release();
  later(29_000);
  const again = await acquireModel(id, env());
  assert.equal(again.template, a.template, 'taken again inside the 30 s: the same template');
  again.release();
  later(29_999);
  assert.equal(gone, 0);
  later(1);
  assert.equal(gone, 2, 'geometry and material are disposed');
  const fresh = await acquireModel(id, env());
  assert.notEqual(fresh.template, a.template);
  assert.equal(asked(id), 2);
  fresh.release();
});

test('a file the server does not have is refused for good, without a retry', async () => {
  const id = freshId();
  const err = await refusal(acquireModel(id, env()));
  assert.equal(err.message, 'Модель не найдена на сервере');
  assert.equal(err.retry, false);
  const second = await refusal(acquireModel(id, env()));
  assert.equal(second.message, 'Модель не найдена на сервере');
  assert.equal(asked(id), 1, 'the answer about a file cannot change: it is not asked again');
});

test('a failure of the connection is retried and not remembered', async () => {
  const id = serve(triangleFile());
  net.answer.set(url(id), 'offline');
  const offline = await refusal(acquireModel(id, env()));
  assert.equal(offline.message, 'Модель не загрузилась: нет связи');
  assert.equal(offline.retry, true);
  net.answer.set(url(id), 503);
  const busy = await refusal(acquireModel(id, env()));
  assert.equal(busy.retry, true);
  net.answer.set(url(id), 429);
  assert.equal((await refusal(acquireModel(id, env()))).retry, true);
  net.answer.delete(url(id));
  const got = await acquireModel(id, env());
  assert.equal(got.template.id, id);
  assert.equal(asked(id), 4);
  got.release();
});

/** A body that hands `bytes` over in `parts` pieces, one every `everyMs`; it falls silent after `stopAfter` pieces. */
function slowAnswer(bytes, { parts, everyMs, stopAfter = Infinity }) {
  let signal = null;
  const size = Math.ceil(bytes.length / parts);
  let at = 0;
  let sent = 0;
  const answer = {
    ok: true, status: 200, headers: new Headers({ 'content-length': String(bytes.length) }),
    body: {
      getReader: () => ({
        read: () => new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          if (at >= bytes.length) return resolve({ done: true });
          if (sent >= stopAfter) return;
          setTimeout(() => {
            const value = bytes.slice(at, at + size);
            at += size;
            sent++;
            resolve({ done: false, value });
          }, everyMs);
        }),
      }),
    },
  };
  return { answer, take: (init) => (signal = init.signal) };
}

/** Runs promise callbacks and moves the clock on by `ms`, a second at a time. */
async function wait(ms) {
  for (let t = 0; t < ms; t += 1000) {
    for (let i = 0; i < 10; i++) await Promise.resolve();
    later(1000);
  }
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

test('a model whose body keeps coming for 60 s without a pause loads; there is no limit on the whole time', async () => {
  const id = freshId();
  const slow = slowAnswer(triangleFile(), { parts: 60, everyMs: 1000 });
  net.answer.set(url(id), slow.answer);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (u, init) => {
    if (u === url(id)) slow.take(init);
    return realFetch(u, init);
  };
  try {
    let got = null;
    acquireModel(id, env()).then((m) => (got = m), (err) => (got = err));
    await wait(62_000);
    // reading the finished body and parsing it take turns of the event loop, not of the clock
    for (let i = 0; i < 200 && got === null; i++) await new Promise((go) => setImmediate(go));
    assert.ok(got && got.template, `loaded: ${got?.message ?? ''}`);
    assert.equal(got.template.id, id);
    got.release();
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('a body that falls silent for 30 s is cut off as a failure of the connection, and the next try loads it', async () => {
  const id = freshId();
  const bytes = triangleFile();
  const stuck = slowAnswer(bytes, { parts: 10, everyMs: 1000, stopAfter: 3 });
  net.answer.set(url(id), stuck.answer);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (u, init) => {
    if (u === url(id)) stuck.take(init);
    return realFetch(u, init);
  };
  try {
    let ended = null;
    acquireModel(id, env()).then(() => (ended = 'loaded'), (err) => (ended = err));
    await wait(3000 + 28_000);
    assert.equal(ended, null, 'a silence shorter than 30 s is waited out');
    await wait(3000);
    assert.ok(ended instanceof Error);
    assert.equal(ended.retry, true);
    assert.equal(ended.message, 'Модель не загрузилась: нет связи');
  } finally {
    globalThis.fetch = realFetch;
  }
  net.answer.delete(url(id));
  net.files.set(url(id), bytes);
  const again = await acquireModel(id, env());
  assert.equal(again.template.id, id, 'not remembered: the next try fetches it anew');
  again.release();
});

test('at most two models are downloaded at once; the others wait their turn', async () => {
  const ids = [freshId(), freshId(), freshId(), freshId()];
  const bytes = triangleFile();
  const gates = new Map();
  const realFetch = globalThis.fetch;
  let open = 0;
  let most = 0;
  globalThis.fetch = (u, init) => {
    if (!ids.map(url).includes(u)) return realFetch(u, init);
    open++;
    most = Math.max(most, open);
    return new Promise((resolve) => gates.set(u, () => {
      open--;
      resolve({ ok: true, status: 200, headers: new Headers(), blob: async () => new Blob([bytes.slice()]) });
    }));
  };
  try {
    const loads = ids.map((id) => acquireModel(id, env()));
    await wait(0);
    assert.equal(gates.size, 2, 'two asked, two waiting');
    for (const id of ids) {
      for (let i = 0; i < 50 && !gates.has(url(id)); i++) await Promise.resolve();
      gates.get(url(id))();
      await wait(0);
    }
    const got = await Promise.all(loads);
    assert.equal(most, 2);
    for (const g of got) g.release();
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('a declared length over the cap is refused before the body is read', async () => {
  const id = freshId();
  let read = false;
  let aborted = false;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    init.signal.addEventListener('abort', () => (aborted = true));
    return realFetch(u, init);
  };
  net.answer.set(url(id), {
    ok: true, status: 200, headers: new Headers({ 'content-length': String(GLB_RENDER.bytes + 1) }),
    arrayBuffer: async () => {
      read = true;
      return new ArrayBuffer(0);
    },
  });
  try {
    const err = await refusal(acquireModel(id, env()));
    assert.equal(err.retry, false);
    assert.match(err.message, /^Модель слишком большая: 32,1 МБ \(максимум 32 МБ\)$/);
    assert.equal(read, false);
    assert.equal(aborted, true, 'the transfer is cut off');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('a file the GLB check refuses fails with its reason before anything is parsed', async () => {
  const external = serve(triangleFile({ buffers: [{ byteLength: 36, uri: 'body.bin' }] }));
  const err = await refusal(acquireModel(external, env()));
  assert.equal(err.message, 'Модель ссылается на внешние файлы — сохраните её одним файлом .glb');
  assert.equal(err.retry, false);

  const instanced = serve(triangleFile({ extensionsUsed: ['EXT_mesh_gpu_instancing'] }));
  const inst = await refusal(acquireModel(instanced, env()));
  assert.equal(inst.message, 'Модель использует инстансинг — экспортируйте обычные меши');
  assert.equal(inst.retry, false);

  const ktx = serve(triangleFile({ extensionsUsed: ['KHR_texture_basisu'], extensionsRequired: ['KHR_texture_basisu'] }));
  assert.equal((await refusal(acquireModel(ktx, env()))).message, 'Текстуры KTX2 не поддерживаются — экспортируйте с PNG или JPEG');

  const junk = serve(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]));
  const notGlb = await refusal(acquireModel(junk, env()));
  assert.equal(notGlb.message, 'Файл не похож на GLB');
  assert.equal(notGlb.retry, false);
});

test('a file the parser rejects is a failure of the file', async () => {
  // the JSON reads fine, but the accessor holds more points than its view has bytes for
  const short = serve(triangleFile({
    accessors: [{ bufferView: 0, componentType: 5126, count: 30, type: 'VEC3', min: [-0.5, 0, 0], max: [0.5, 1, 0] }],
  }));
  const err = await refusal(acquireModel(short, env()));
  assert.equal(err.message, 'Файл модели повреждён');
  assert.equal(err.retry, false);
});

test('a node that lists itself as its child is a failure of the file', async () => {
  const id = serve(triangleFile({ nodes: [{ mesh: 0, children: [0] }] }));
  const err = await refusal(acquireModel(id, env()));
  assert.match(err.message, /вложены слишком глубоко/);
  assert.equal(err.retry, false);
});

test('parts the JSON count does not reach are counted on the parsed scene against the render cap', async () => {
  // node 1 is named by a numeric string: the GLB check does not see it, the parser does
  const parts = Array.from({ length: GLB_RENDER.draws }, () => ({ attributes: { POSITION: 0 } }));
  const id = serve(triangleFile({
    nodes: [{ mesh: 0, children: ['1'] }, { mesh: 1 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }, { primitives: parts }],
  }));
  const err = await refusal(acquireModel(id, env()));
  assert.equal(err.message, `Слишком много частей: ${GLB_RENDER.draws + 1} (максимум ${GLB_RENDER.draws}) — объедините их в редакторе`);
  assert.equal(err.retry, false);
});

test('lights and cameras are taken out, and what hangs under them stays', async () => {
  const id = serve(triangleFile({
    extensionsUsed: ['KHR_lights_punctual'],
    extensions: { KHR_lights_punctual: { lights: [{ type: 'point', intensity: 5 }] } },
    cameras: [{ type: 'perspective', perspective: { yfov: 1, znear: 0.1 } }],
    scenes: [{ nodes: [0, 1, 2] }],
    nodes: [
      { mesh: 0 },
      { camera: 0, children: [3] },
      { extensions: { KHR_lights_punctual: { light: 0 } } },
      { mesh: 0, translation: [0, 1, 0] },
    ],
  }));
  const got = await acquireModel(id, env());
  const figure = createModelFigure(got.template, 0, env());
  assert.equal(all(figure.object, (o) => o.isLight).length, 0, 'no light');
  assert.equal(all(figure.object, (o) => o.isCamera).length, 0, 'no camera');
  assert.equal(meshesOf(figure).length, 2, 'the mesh under the camera is kept');
  near(got.template.metrics.height, 1.7, 'the box covers both triangles');
  assert.deepEqual(got.template.stats, { triangles: 2, drawCalls: 2, textureBytes: 0 });
  figure.dispose();
  got.release();
});

test('transmission is turned off: a transmissive material becomes translucent instead', async () => {
  const id = serve(triangleFile({
    extensionsUsed: ['KHR_materials_transmission'],
    materials: [{ extensions: { KHR_materials_transmission: { transmissionFactor: 1 } } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
  }));
  const got = await acquireModel(id, env());
  const figure = createModelFigure(got.template, 0, env());
  const material = meshesOf(figure)[0].material;
  assert.equal(material.transmission, 0);
  assert.equal(material.transparent, true);
  near(material.opacity, 0.6, 'opacity');
  figure.dispose();
  got.release();
});

/** A file whose clip `name` stretches the triangle to twice its height at its first frame. */
function stretchedBy(name) {
  // after the triangle: the clip's one time and its one scale
  return triangleFile({
    animations: [{ name, channels: [{ sampler: 0, target: { node: 0, path: 'scale' } }], samplers: [{ input: 1, output: 2 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.5, 0, 0], max: [0.5, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 1, type: 'SCALAR', min: [0], max: [0] },
      { bufferView: 2, componentType: 5126, count: 1, type: 'VEC3' },
    ],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 4 }, { buffer: 0, byteOffset: 40, byteLength: 12 }],
    buffers: [{ byteLength: 52 }],
  }, [0, 1, 2, 1]);
}

test('a clip named like a rest pose poses the model at its first frame; any other clip is ignored', async () => {
  const idle = await acquireModel(serve(stretchedBy('Idle_Loop')), env());
  near(idle.template.metrics.radius, 0.425, 'measured in the pose: twice as tall, so half as wide at 1.7 m');
  idle.release();
  const walk = await acquireModel(serve(stretchedBy('walk')), env());
  near(walk.template.metrics.radius, 0.85, 'the bind pose');
  walk.release();
});

/**
 * The triangle bound to one bone, with something held on it that draws nothing. With the clip `idle` the bone is stretched
 * to twice its height at its first frame; without one the file leaves it so.
 */
function skinnedFile({ clip = true } = {}) {
  const bin = new Uint8Array(112);
  const view = new DataView(bin.buffer);
  TRIANGLE.forEach((v, i) => view.setFloat32(i * 4, v, true));
  // joints at 36 stay 0: every vertex follows the one bone, with the full weight
  for (let i = 0; i < 3; i++) view.setFloat32(48 + i * 16, 1, true);
  view.setFloat32(96, 0, true);
  [1, 2, 1].forEach((v, i) => view.setFloat32(100 + i * 4, v, true));
  return glb({
    asset: { version: '2.0' },
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ name: 'body', mesh: 0, skin: 0 }, { name: 'bone', ...(clip ? {} : { scale: [1, 2, 1] }) }],
    skins: [{ joints: [1] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }] }],
    ...(clip ? { animations: [{ name: 'idle', channels: [{ sampler: 0, target: { node: 1, path: 'scale' } }], samplers: [{ input: 3, output: 4 }] }] } : {}),
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.5, 0, 0], max: [0.5, 1, 0] },
      { bufferView: 1, componentType: 5121, count: 3, type: 'VEC4' },
      { bufferView: 2, componentType: 5126, count: 3, type: 'VEC4' },
      { bufferView: 3, componentType: 5126, count: 1, type: 'SCALAR', min: [0], max: [0] },
      { bufferView: 4, componentType: 5126, count: 1, type: 'VEC3' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 12 },
      { buffer: 0, byteOffset: 48, byteLength: 48 },
      { buffer: 0, byteOffset: 96, byteLength: 4 },
      { buffer: 0, byteOffset: 100, byteLength: 12 },
    ],
    buffers: [{ byteLength: 112 }],
  }, bin);
}

test('a skinned model with a clip: measured in its rest pose, each figure with a skeleton of its own', async () => {
  const got = await acquireModel(serve(skinnedFile()), env());
  assert.equal(got.template.skinned, true);
  near(got.template.metrics.radius, 0.425, 'the box follows the posed skeleton');
  const a = createModelFigure(got.template, 0, env());
  const b = createModelFigure(got.template, 0, env());
  const [ma] = all(a.object, (o) => o.isSkinnedMesh);
  const [mb] = all(b.object, (o) => o.isSkinnedMesh);
  assert.ok(ma && mb, 'both figures are skinned');
  assert.notEqual(ma.skeleton, mb.skeleton);
  assert.ok(all(a.object, (o) => o.isBone).includes(ma.skeleton.bones[0]), 'the bones are the figure\'s own');
  assert.equal(ma.geometry, mb.geometry, 'the geometry is shared');
  assert.equal(ma.frustumCulled, true, 'the camera culls it');
  assert.ok(ma.boundingSphere.center.y + ma.boundingSphere.radius >= 2, 'by the bounds of its pose, not of its bind pose');
  // as the renderer does before every frame: a skinned mesh follows its bones only from then on
  a.object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(a.object, true);
  near(box.min.y, 0, 'the figure stands on its feet');
  near(box.max.y, 1.7, 'the figure stands in the pose');
  let gone = 0;
  ma.skeleton.dispose = () => gone++;
  a.dispose();
  a.dispose();
  assert.equal(gone, 1, 'its skeleton is disposed once');
  b.dispose();
  got.release();
});

test('a skinned model without a clip stands as a plain mesh where its bones hold it, without a bone left', async () => {
  const got = await acquireModel(serve(skinnedFile({ clip: false })), env());
  assert.equal(got.template.skinned, false);
  near(got.template.metrics.radius, 0.425, 'measured as the bones hold it');
  const a = createModelFigure(got.template, 0, env());
  const b = createModelFigure(got.template, 0, env());
  assert.deepEqual(all(a.object, (o) => o.isSkinnedMesh || o.isBone || o.name === 'bone'), []);
  const [ma] = meshesOf(a);
  assert.equal(ma.name, 'body');
  assert.equal(ma.geometry, meshesOf(b)[0].geometry, 'the geometry is shared');
  assert.deepEqual(Object.keys(ma.geometry.attributes), ['position']);
  assert.deepEqual([ma.castShadow, ma.receiveShadow, ma.frustumCulled], [true, false, true]);
  const box = new THREE.Box3().setFromObject(a.object, true);
  near(box.min.y, 0, 'the figure stands on its feet');
  near(box.max.y, 1.7, 'the figure stands in the pose');
  a.dispose();
  b.dispose();
  got.release();
});

test('shadows: cast, never received', async () => {
  const got = await acquireModel(serve(triangleFile()), env());
  const figure = createModelFigure(got.template, 0, env());
  for (const mesh of meshesOf(figure)) {
    assert.equal(mesh.castShadow, true);
    assert.equal(mesh.receiveShadow, false);
  }
  figure.setQuality(false);
  for (const mesh of meshesOf(figure)) assert.equal(mesh.castShadow, false);
  figure.dispose();
  got.release();
});

test('the shaders are warmed before the template is handed out', async () => {
  const warmed = [];
  let handed = false;
  const got = await acquireModel(serve(triangleFile()), env({
    warm: async (object) => {
      assert.equal(handed, false);
      warmed.push(object);
    },
  }));
  handed = true;
  assert.equal(warmed.length, 1);
  assert.equal(all(warmed[0], (o) => o.isMesh).length, 1);
  got.release();
  const failing = await acquireModel(serve(triangleFile()), env({ warm: () => Promise.reject(new Error('no context')) }));
  assert.equal(failing.template.stats.triangles, 1, 'a warm-up that fails does not stop the model');
  failing.release();
});

// ---------------------------------------------------------------------------------------------------------------
// createModelFigure

test('a figure: feet on the origin, the yaw on its root, geometry and materials shared with the template', async () => {
  const got = await acquireModel(serve(triangleFile()), env());
  const a = createModelFigure(got.template, 90, env());
  const b = createModelFigure(got.template, 0, env());
  assert.equal(a.kind, 'model');
  assert.equal(a.billboard, false);
  assert.equal(a.metrics, got.template.metrics);
  near(a.object.rotation.y, Math.PI / 2, 'yaw');
  near(b.object.rotation.y, 0, 'no yaw');
  const box = new THREE.Box3().setFromObject(b.object, true);
  near(box.min.y, 0, 'feet');
  near(box.max.y, 1.7, 'top');
  near((box.min.x + box.max.x) / 2, 0, 'centred in x');
  near((box.min.z + box.max.z) / 2, 0, 'centred in z');
  const [ma] = meshesOf(a);
  const [mb] = meshesOf(b);
  assert.notEqual(ma, mb);
  assert.equal(ma.geometry, mb.geometry);
  assert.equal(ma.material, mb.material);
  const turned = new THREE.Box3().setFromObject(createModelFigure(got.template, 270, env()).object, true);
  near(turned.max.y, 1.7, 'a turned figure keeps its height');
  a.dispose();
  b.dispose();
  got.release();
});

test('a fade gives the figure its own materials; a tint alone changes nothing', async () => {
  const got = await acquireModel(serve(triangleFile()), env());
  const figure = createModelFigure(got.template, 0, env());
  const other = createModelFigure(got.template, 0, env());
  const shared = meshesOf(figure)[0].material;
  figure.setSkin({ opacity: 1, tint: new THREE.Color(1, 0, 0), tintAmount: 0.5 });
  assert.equal(meshesOf(figure)[0].material, shared, 'a model does not tint');
  figure.setSkin({ opacity: 0.5, tint: new THREE.Color(), tintAmount: 0 });
  const own = meshesOf(figure)[0].material;
  assert.notEqual(own, shared);
  near(own.opacity, 0.5, 'faded');
  assert.equal(own.transparent, true);
  assert.equal(shared.opacity, 1, 'the shared material is untouched');
  assert.equal(meshesOf(other)[0].material, shared, 'other figures keep the shared one');
  figure.setSkin({ opacity: 1, tint: new THREE.Color(), tintAmount: 0 });
  assert.equal(meshesOf(figure)[0].material, own, 'the own copy is kept');
  near(own.opacity, 1, 'back to full');

  let ownGone = 0;
  let sharedGone = 0;
  own.addEventListener('dispose', () => ownGone++);
  shared.addEventListener('dispose', () => sharedGone++);
  figure.dispose();
  figure.dispose();
  assert.equal(ownGone, 1, 'the own copy is disposed once');
  assert.equal(sharedGone, 0, 'the shared material stays with the template');
  other.dispose();
  got.release();
});

test('stats: the model counted once, twice while it casts a shadow', async () => {
  const got = await acquireModel(serve(triangleFile()), env());
  const figure = createModelFigure(got.template, 0, env());
  assert.deepEqual(figure.stats(), { triangles: 2, drawCalls: 2, textureBytes: 0 });
  figure.setQuality(false);
  assert.deepEqual(figure.stats(), { triangles: 1, drawCalls: 1, textureBytes: 0 });
  const low = createModelFigure(got.template, 0, env({ quality: false }));
  assert.equal(meshesOf(low)[0].castShadow, false, 'a figure starts with the quality of its env');
  figure.dispose();
  low.dispose();
  got.release();
});

test('a see-through part of a model casts no sun shadow at any quality; an opaque part casts with the quality', async () => {
  const meshes = [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }, { primitives: [{ attributes: { POSITION: 0 }, material: 1 }] }];
  const materials = [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1] } }, { alphaMode: 'BLEND', pbrMetallicRoughness: { baseColorFactor: [0.6, 0.8, 1, 0.4] } }];
  const id = serve(triangleFile({ scenes: [{ nodes: [0, 1] }], nodes: [{ mesh: 0, name: 'frame' }, { mesh: 1, name: 'glass' }], meshes, materials }));
  const got = await acquireModel(id, env());
  const figure = createModelFigure(got.template, 0, env());
  const shadow = () => meshesOf(figure).map((m) => [m.material.transparent, m.castShadow]);
  assert.deepEqual(shadow(), [[false, true], [true, false]]);
  figure.setQuality(false);
  assert.deepEqual(shadow(), [[false, false], [true, false]]);
  figure.setQuality(true);
  assert.deepEqual(shadow(), [[false, true], [true, false]]);
  figure.dispose();
  got.release();
});
