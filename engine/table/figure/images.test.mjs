import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { fakeBitmap, installCanvas, installNetwork, settle } from './fake-dom.mjs';
import { cachedBitmap, loadBitmap, probeAlpha } from './images.ts';

// the 20 s limit of a download is a timer: the tests move the clock themselves
mock.timers.enable({ apis: ['setTimeout'] });
const canvases = installCanvas();
const net = installNetwork();
const env = { assetUrl: (id) => '/media/' + id };

let serial = 0;
/** An asset id no other test has used: decoded pictures are remembered across the whole file. */
const freshId = () => (++serial).toString(16).padStart(20, '0') + '.png';
const url = (id) => '/media/' + id;

/** The error a load ends with. */
async function failure(promise) {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  return assert.fail('the load did not fail');
}

test('a small picture is fetched once, decoded as it is and remembered', async () => {
  const id = freshId();
  net.serve(url(id), fakeBitmap(300, 400));
  assert.equal(cachedBitmap(id, 512), null);

  const first = loadBitmap(id, 512, env);
  assert.equal(loadBitmap(id, 512, env), first, 'calls that overlap share one load');
  assert.equal(cachedBitmap(id, 512), null, 'not decoded yet');
  const bitmap = await first;
  assert.deepEqual([bitmap.width, bitmap.height], [300, 400]);
  assert.equal(bitmap.closed, false);
  assert.equal(cachedBitmap(id, 512), bitmap);
  assert.equal(await loadBitmap(id, 512, env), bitmap);
  assert.equal(net.count(url(id)), 1);
});

test('a large picture is decoded at reduced size and the full one is let go', async () => {
  const wide = freshId();
  net.serve(url(wide), fakeBitmap(4000, 2000));
  const mark = net.decodes.length;
  const bitmap = await loadBitmap(wide, 1024, env);
  assert.deepEqual([bitmap.width, bitmap.height], [1024, 512]);
  const [full, options] = net.decodes[mark + 1];
  assert.deepEqual(options, { resizeWidth: 1024, resizeHeight: 512, resizeQuality: 'high' });
  assert.deepEqual([full.width, full.height, full.closed], [4000, 2000, true]);

  const tall = freshId();
  net.serve(url(tall), fakeBitmap(1500, 3000));
  const portrait = await loadBitmap(tall, 1024, env);
  assert.deepEqual([portrait.width, portrait.height], [512, 1024]);
});

test('a picture that already fits is not resized', async () => {
  const id = freshId();
  net.serve(url(id), fakeBitmap(1024, 700));
  const mark = net.decodes.length;
  const bitmap = await loadBitmap(id, 1024, env);
  assert.deepEqual([bitmap.width, bitmap.height], [1024, 700]);
  assert.equal(net.decodes.length, mark + 1);
});

test('the same picture at another size is another load', async () => {
  const id = freshId();
  net.serve(url(id), fakeBitmap(2000, 2000));
  const small = await loadBitmap(id, 512, env);
  const large = await loadBitmap(id, 1024, env);
  assert.equal(small.width, 512);
  assert.equal(large.width, 1024);
  assert.equal(net.count(url(id)), 2);
  assert.equal(cachedBitmap(id, 512), small);
  assert.equal(cachedBitmap(id, 1024), large);
});

test('a browser that ignores the size it is asked for: a canvas makes the small picture', async () => {
  const id = freshId();
  net.serve(url(id), fakeBitmap(4000, 2000));
  net.ignoresResize = true;
  const mark = net.decodes.length;
  const before = canvases.length;
  try {
    const bitmap = await loadBitmap(id, 1024, env);
    assert.deepEqual([bitmap.width, bitmap.height], [1024, 512]);
  } finally {
    net.ignoresResize = false;
  }
  assert.equal(canvases.length, before + 1);
  const canvas = canvases[before];
  assert.deepEqual([canvas.width, canvas.height], [1024, 512]);
  const [full] = net.decodes[mark + 1];
  assert.deepEqual(canvas.callsOf('drawImage'), [[full, 0, 0, 1024, 512]]);
  assert.equal(full.closed, true);
  assert.equal(net.decodes[mark + 2][0], canvas);
});

test('a file that is not on the server: no retry, and nobody asks twice', async () => {
  const id = freshId();
  const err = await failure(loadBitmap(id, 512, env));
  assert.ok(err instanceof Error);
  assert.equal(err.retry, false);
  assert.equal(err.message, 'Картинка не загрузилась: файла нет на сервере');
  assert.equal(await failure(loadBitmap(id, 512, env)), err);
  assert.equal(net.count(url(id)), 1);
  assert.equal(cachedBitmap(id, 512), null);
});

test('a file that does not decode: no retry', async () => {
  const id = freshId();
  net.serve(url(id), 'broken');
  const err = await failure(loadBitmap(id, 512, env));
  assert.ok(err instanceof Error);
  assert.equal(err.retry, false);
  assert.equal(err.message, 'Картинка не загрузилась: файл повреждён');
  await failure(loadBitmap(id, 512, env));
  assert.equal(net.count(url(id)), 1);
});

test('a server error and a dead connection can be retried: the next call asks again', async () => {
  for (const trouble of [{ status: 503 }, 'offline']) {
    const id = freshId();
    net.serve(url(id), trouble);
    const err = await failure(loadBitmap(id, 512, env));
    assert.ok(err instanceof Error);
    assert.equal(err.retry, true, JSON.stringify(trouble));
    assert.equal(err.message, 'Картинка не загрузилась: нет связи');

    net.serve(url(id), fakeBitmap(100, 100));
    const bitmap = await loadBitmap(id, 512, env);
    assert.equal(bitmap.width, 100);
    assert.equal(net.count(url(id)), 2);
  }
});

test('a server that asks to wait is a connection that failed; any other refusal is about the file', async () => {
  for (const status of [408, 429]) {
    const id = freshId();
    net.serve(url(id), { status });
    const err = await failure(loadBitmap(id, 512, env));
    assert.equal(err.retry, true, String(status));
    assert.equal(err.message, 'Картинка не загрузилась: нет связи');
  }
  for (const status of [400, 403, 410]) {
    const id = freshId();
    net.serve(url(id), { status });
    const err = await failure(loadBitmap(id, 512, env));
    assert.equal(err.retry, false, String(status));
    assert.equal(err.message, 'Картинка не загрузилась: файла нет на сервере');
  }
});

test('no answer within 20 s is a failure of the network', async () => {
  const id = freshId();
  net.serve(url(id), 'hang');
  let ended = null;
  const load = loadBitmap(id, 512, env);
  load.then(() => (ended = 'loaded'), (err) => (ended = err));
  await settle();
  mock.timers.tick(19_999);
  await settle();
  assert.equal(ended, null);
  mock.timers.tick(1);
  await settle();
  assert.ok(ended instanceof Error);
  assert.equal(ended.retry, true);
  assert.equal(ended.message, 'Картинка не загрузилась: нет связи');
});

test('at most two pictures are decoded at a time', async () => {
  const ids = [freshId(), freshId(), freshId(), freshId(), freshId()];
  for (const id of ids) net.serve(url(id), fakeBitmap(64, 64));
  net.hold();
  try {
    const loads = ids.map((id) => loadBitmap(id, 512, env));
    await settle();
    assert.equal(net.held.length, 2);
    for (const expected of [2, 2, 2, 1, 0]) {
      net.release(1);
      await settle();
      assert.equal(net.held.length, expected);
    }
    const bitmaps = await Promise.all(loads);
    assert.equal(bitmaps.length, 5);
  } finally {
    net.release();
  }
});

test('a decode that fails frees its place for the next picture', async () => {
  const broken = [freshId(), freshId()];
  const good = freshId();
  for (const id of broken) net.serve(url(id), 'broken');
  net.serve(url(good), fakeBitmap(64, 64));
  const failures = broken.map((id) => failure(loadBitmap(id, 512, env)));
  const bitmap = await loadBitmap(good, 512, env);
  assert.equal(bitmap.width, 64);
  for (const err of await Promise.all(failures)) assert.equal(err.retry, false);
});

test('only the last dozen pictures are kept, and using one keeps it', async () => {
  const ids = [];
  for (let i = 0; i < 12; i++) {
    const id = freshId();
    ids.push(id);
    net.serve(url(id), fakeBitmap(10, 10));
    await loadBitmap(id, 512, env);
  }
  assert.ok(cachedBitmap(ids[0], 512), 'the oldest of twelve is still there, and has just been used');
  const extra = freshId();
  net.serve(url(extra), fakeBitmap(10, 10));
  await loadBitmap(extra, 512, env);
  assert.ok(cachedBitmap(extra, 512));
  assert.equal(cachedBitmap(ids[1], 512), null, 'the least recently used one made room');
  assert.ok(cachedBitmap(ids[0], 512));
  assert.ok(cachedBitmap(ids[2], 512));

  await loadBitmap(ids[1], 512, env);
  assert.equal(net.count(url(ids[1])), 2, 'a forgotten picture is fetched again');
});

test('a picture still on its way is not forgotten, however many load at once', async () => {
  const ids = [];
  for (let i = 0; i < 16; i++) {
    const id = freshId();
    ids.push(id);
    net.serve(url(id), fakeBitmap(10, 10));
  }
  net.hold();
  let loads = [];
  try {
    loads = ids.map((id) => loadBitmap(id, 512, env));
    await settle();
    assert.equal(loadBitmap(ids[0], 512, env), loads[0], 'the first of sixteen still shares its download');
    assert.equal(net.count(url(ids[0])), 1);
  } finally {
    net.release();
  }
  assert.equal((await Promise.all(loads)).length, 16);
  // settled, they make room again: the next new picture leaves a dozen
  const extra = freshId();
  net.serve(url(extra), fakeBitmap(10, 10));
  await loadBitmap(extra, 512, env);
  assert.equal(ids.filter((id) => cachedBitmap(id, 512) !== null).length, 11);
});

test('probeAlpha reads a 64 x 64 probe of the whole picture', () => {
  const before = canvases.length;
  const halves = fakeBitmap(1000, 500, (u) => (u < 0.5 ? 255 : 0));
  const info = probeAlpha(halves);
  assert.equal(info.clearShare, 0.5);
  assert.deepEqual(info.opaqueBox, [0, 0, 0.5, 1]);
  assert.deepEqual(probeAlpha(fakeBitmap(20, 20)), { clearShare: 0, opaqueBox: [0, 0, 1, 1] });

  assert.ok(canvases.length <= before + 1, 'one probe canvas serves every picture');
  const probe = canvases.find((c) => c.drawn !== null && c.callsOf('drawImage').some((call) => call[0] === halves));
  assert.deepEqual([probe.width, probe.height], [64, 64]);
  assert.deepEqual(probe.callsOf('drawImage').find((call) => call[0] === halves), [halves, 0, 0, 64, 64]);
});

test('a picture pushed out of the kept ones is closed after whoever holds its load has drawn it', async () => {
  const ids = Array.from({ length: 13 }, () => freshId());
  for (const id of ids) net.serve(url(id), fakeBitmap(64, 64));
  const first = await loadBitmap(ids[0], 512, env);
  let drawnOpen = null;
  // a slot that still waits on the first load draws it in a later turn of the promise chain
  const late = loadBitmap(ids[0], 512, env).then(() => Promise.resolve()).then(() => (drawnOpen = !first.closed));
  for (const id of ids.slice(1)) await loadBitmap(id, 512, env);
  await late;
  assert.equal(drawnOpen, true, 'still open while a holder draws it');
  assert.equal(cachedBitmap(ids[0], 512), null, 'pushed out');
  mock.timers.tick(1);
  assert.equal(first.closed, true, 'then closed');
  assert.equal(cachedBitmap(ids[12], 512)?.closed, false, 'the kept ones stay open');
});
