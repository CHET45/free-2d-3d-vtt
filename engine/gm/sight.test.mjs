// The GM page's side of the sight geometry, against a stand-in socket: it sends the id of its build with every
// request; a page the server calls stale sends nothing; a page that cannot give its geometry (nothing blocks sight,
// an error) makes the server drop the one it holds and says the fog hides everything; things with states but no box
// are named to the GM.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createBuilder } from '../scene.ts';
import { createScenePieces } from '../scene-pieces.ts';
import { attachSight } from './sight.ts';
import { sightBuildOf } from '../../shared/sight/file.ts';

const BUILD = '00112233445566aa';
globalThis.location ??= { search: '' };
globalThis.document ??= { querySelector: (q) => (q === 'meta[name="scene-build"]' ? { content: BUILD } : null) };

function materials() {
  const made = {};
  return new Proxy(made, { get: (_t, k) => (made[k] ??= new THREE.MeshStandardMaterial({ name: String(k) })) });
}

/** A built scene as the page holds it; `build` fills it. */
function page(build) {
  const scene = new THREE.Scene();
  const def = { title: 't', views: [{ id: 'v', label: 'v', position: [0, 5, 5], target: [0, 0, 0] }], build() {} };
  const { builder: b, finish } = createBuilder(def, scene, materials());
  build(b);
  const built = finish();
  return { scene, built, pieces: createScenePieces(built), markDirty() {}, spawnPoint: () => new THREE.Vector3(1, 0, 2) };
}

/**
 * A socket that answers each request with `answer(event, req)` and keeps what was sent; the frames of the things
 * (`sight:frames`, J7) are answered and kept apart in `frames`.
 */
function socket(answer) {
  const on = new Map();
  const sent = [];
  const frames = [];
  const s = {
    sent,
    frames,
    on(ev, fn) {
      on.set(ev, [...(on.get(ev) ?? []), fn]);
    },
    once(ev, fn) {
      s.on(ev, fn);
    },
    timeout() {
      return s;
    },
    async emitWithAck(ev, req) {
      if (ev === 'sight:frames') {
        frames.push(req);
        return { ok: true, written: true, frames: 0 };
      }
      sent.push([ev, req]);
      return answer(ev, req);
    },
    /** A connect: the snapshot, then time for the requests it starts. */
    async snapshot() {
      for (const fn of on.get('snapshot') ?? []) fn();
      for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    },
  };
  return s;
}

test('a page of the served build sends its bytes with its build; a refused upload says the fog hides everything', async () => {
  const ctx = page((b) => b.kit().box(1, 1, 1, b.m.stone, 0, 0.5, 0));
  let refuse = false;
  const s = socket((ev) => {
    if (ev === 'sight:check') return { ok: true, need: true, stale: false };
    if (ev === 'sight:put') return refuse ? { ok: false, code: 'internal', msg: 'диск занят' } : { ok: true, hash: 'x', tris: 12 };
    return { ok: false, code: 'bad-input' };
  });
  const toasts = [];
  const hides = attachSight(ctx, s, (t) => toasts.push(t));
  await s.snapshot();
  assert.deepEqual(await hides, { blind: null, under: 0 });
  assert.deepEqual(s.sent.map(([ev, req]) => [ev, req.build]), [['sight:check', BUILD], ['sight:put', BUILD]]);
  assert.deepEqual(s.sent[0][1].entry, [1, 0, 2], 'where figurines enter the scene goes with it');
  assert.ok(s.sent[1][1].data instanceof Uint8Array);
  assert.deepEqual(toasts, [], 'what went well is not told');
  refuse = true;
  await s.snapshot();
  await s.snapshot();
  assert.deepEqual(toasts, ['Сервер не принял стены этой сцены: диск занят; туман войны скроет всё'], 'told once');
  refuse = false;
  await s.snapshot();
  assert.deepEqual(toasts.slice(1), ['Стены этой сцены дошли до сервера: туман войны снова их знает']);
  refuse = true;
  await s.snapshot();
  assert.match(toasts[2], /Сервер не принял стены этой сцены/, 'a new trouble is told anew');
});

test('a page the server calls stale sends no bytes and asks the GM to reload, once', async () => {
  const ctx = page((b) => b.kit().box(1, 1, 1, b.m.stone, 0, 0.5, 0));
  const s = socket((ev) => (ev === 'sight:check' ? { ok: true, need: false, stale: true } : { ok: false, code: 'stale' }));
  const toasts = [];
  attachSight(ctx, s, (t) => toasts.push(t));
  await s.snapshot();
  await s.snapshot();
  assert.deepEqual(s.sent.map(([ev]) => ev), ['sight:check', 'sight:check']);
  assert.equal(toasts.length, 1);
  assert.match(toasts[0], /устарела: обновите её/);
});

test('nothing blocks sight: the page makes the server drop its geometry on every connect and says the fog hides everything', async () => {
  const ctx = page((b) => {
    const k = b.kit();
    k.sighted(() => k.box(1, 1, 1, b.m.stone, 0, 0.5, 0), false);
  });
  const s = socket((ev) => (ev === 'sight:drop' ? { ok: true, dropped: true } : { ok: false, code: 'bad-input' }));
  const toasts = [];
  const hides = attachSight(ctx, s, (t) => toasts.push(t));
  await s.snapshot();
  assert.match((await hides).blind, /ничего не закрывает обзор/, 'and tells the page, which keeps it on the screen');
  assert.equal(toasts.length, 1, 'once the geometry is made');
  assert.match(toasts[0], /ничего не закрывает обзор.*туман войны скроет всё/);
  await s.snapshot();
  assert.deepEqual(s.sent, [['sight:drop', { build: BUILD, why: 'empty' }], ['sight:drop', { build: BUILD, why: 'empty' }]]);
});

test('a build that throws drops too; things with states but no box are named to the GM', async () => {
  const broken = { scene: null, built: {}, pieces: null, markDirty() {} };
  const s = socket(() => ({ ok: true, dropped: false }));
  const toasts = [];
  const error = console.error;
  console.error = () => {};
  try {
    attachSight(broken, s, (t) => toasts.push(t));
  } finally {
    console.error = error;
  }
  await s.snapshot();
  assert.deepEqual(s.sent, [['sight:drop', { build: BUILD, why: 'failed' }]]);
  assert.deepEqual(toasts, ['Стол не разобрал стены этой сцены: туман войны скроет всё']);

  const ctx = page((b) => {
    b.kit().box(1, 1, 1, b.m.stone, 0, 0.5, 0);
    // a door made of a plain mesh: the scene file declares it, but it has no kit geometry, so no box
    b.object({ id: 'door-x', name: 'Дверь', door: { hinge: [0, 0] } }, () => {
      b.level().add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.1), b.m.darkWood));
    });
  });
  const warned = [];
  const warn = console.warn;
  console.warn = (m) => warned.push(m);
  const told = [];
  try {
    attachSight(ctx, socket(() => ({ ok: true, need: false, stale: false })), (t) => told.push(t));
    await new Promise((r) => setImmediate(r));
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(told, ['Туман войны не учтёт предметы без формы из набора: door-x']);
  assert.match(warned[0], /door-x/);
});

test('the page stamps its own build on the bytes it sends', async () => {
  const ctx = page((b) => b.kit().box(1, 1, 1, b.m.stone, 0, 0.5, 0));
  const s = socket((ev) => (ev === 'sight:check' ? { ok: true, need: true, stale: false } : { ok: true, hash: 'x', tris: 12 }));
  attachSight(ctx, s, () => {});
  await s.snapshot();
  assert.equal(sightBuildOf(s.sent[1][1].data), BUILD);
});

test('an exchange that does not get through (a timeout, a refused check) is told once and tried again three times with a growing pause', async () => {
  const ctx = page((b) => b.kit().box(1, 1, 1, b.m.stone, 0, 0.5, 0));
  let fails = 2;
  const s = socket(async (ev) => {
    if (ev === 'sight:check') {
      if (fails-- > 0) throw new Error('operation has timed out');
      return { ok: true, need: true, stale: false };
    }
    return { ok: true, hash: 'x', tris: 12 };
  });
  const toasts = [];
  attachSight(ctx, s, (t) => toasts.push(t), { retryMs: [1, 2, 4] });
  await s.snapshot();
  await until(() => s.sent.length >= 4);
  assert.deepEqual(s.sent.map(([ev]) => ev), ['sight:check', 'sight:check', 'sight:check', 'sight:put']);
  assert.deepEqual(toasts, ['Стены этой сцены не дошли до сервера: туман войны скроет всё, пока не получится', 'Стены этой сцены дошли до сервера: туман войны снова их знает']);

  // refused, then a broken link, then refused again: told again, for the last words were of the link
  const answers = ['no', 'cut', 'no'];
  const moody = socket(async (ev) => {
    if (ev === 'sight:check') return { ok: true, need: true, stale: false };
    if (answers.shift() === 'cut') throw new Error('operation has timed out');
    return { ok: false, code: 'internal', msg: 'диск занят' };
  });
  const heard = [];
  attachSight(ctx, moody, (t) => heard.push(t.split(':')[0]), { retryMs: [1, 2, 4] });
  await moody.snapshot();
  await moody.snapshot();
  await until(() => heard.length >= 3);
  assert.deepEqual(heard, ['Сервер не принял стены этой сцены', 'Стены этой сцены не дошли до сервера', 'Сервер не принял стены этой сцены']);

  // never through: one toast, the first try and three more, then it waits for the next connect
  const dead = socket((ev) => (ev === 'sight:check' ? { ok: false, code: 'rate' } : { ok: false, code: 'bad-input' }));
  const told = [];
  attachSight(ctx, dead, (t) => told.push(t), { retryMs: [1, 2, 4] });
  await dead.snapshot();
  await until(() => dead.sent.length >= 4);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(dead.sent.map(([ev]) => ev), ['sight:check', 'sight:check', 'sight:check', 'sight:check']);
  assert.deepEqual(told, ['Стены этой сцены не дошли до сервера: туман войны скроет всё, пока не получится']);
});

test('a retry stops when a newer connect has begun or the link is down', async () => {
  const ctx = page((b) => b.kit().box(1, 1, 1, b.m.stone, 0, 0.5, 0));
  const s = socket(() => {
    throw new Error('operation has timed out');
  });
  // the first pause is long: on a loaded machine the link must go down before it is over
  attachSight(ctx, s, () => {}, { retryMs: [300, 30, 30] });
  await s.snapshot();
  s.connected = false;
  await new Promise((r) => setTimeout(r, 450));
  assert.equal(s.sent.length, 1, 'no try while the link is down');
  s.connected = true;
  await s.snapshot();
  await s.snapshot();
  // two connects: the first one's retries stop at the second; the second tries once and three more times
  await until(() => s.sent.length >= 6);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(s.sent.length, 1 + 1 + 1 + 3);
});

/** Waits until `cond` holds (at most 3 s, for a loaded machine). */
async function until(cond) {
  for (let i = 0; i < 300 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
}

test('every connect sends the frames of the things apart, stamped with the build, whatever becomes of the geometry', async () => {
  const ctx = page((b) => b.kit().box(1, 1, 1, b.m.stone, 0, 0.5, 0));
  const s = socket((ev) => (ev === 'sight:check' ? { ok: true, need: false, stale: false } : { ok: true }));
  attachSight(ctx, s, () => {});
  await s.snapshot();
  await s.snapshot();
  assert.equal(s.frames.length, 2);
  assert.equal(s.frames[0].build, BUILD);
  assert.equal(sightBuildOf(s.frames[0].data), BUILD);
});
