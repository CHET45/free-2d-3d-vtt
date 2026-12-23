import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import * as THREE from 'three';
import { fakeBitmap, installCanvas, installNetwork, settle } from './fake-dom.mjs';
import { createFigureMaterial } from './material.ts';
import { createPawn } from './pawn.ts';
import { createVisualSlot } from './visual.ts';

// the waits between two tries of a download are timers: the tests move the clock themselves
mock.timers.enable({ apis: ['setTimeout'] });
installCanvas();
const net = installNetwork();

const GREY = '#8a8f98';
const NO_LINK = 'Картинка не загрузилась: нет связи';
const NO_FILE = 'Картинка не загрузилась: файла нет на сервере';
const BROKEN = 'Картинка не загрузилась: файл повреждён';

/** A visual environment that counts the frames it was asked to draw. */
function env(over = {}) {
  const e = {
    assetUrl: (id) => '/media/' + id, quality: true, weak: false, lighting: 'day', anisotropy: 4,
    viewport: new THREE.Vector2(1280, 720), frames: 0,
    invalidate() {
      e.frames++;
    },
    ...over,
  };
  return e;
}

function look(over = {}) {
  return { kind: 'standee', color: '#3f7d4e', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0, ...over };
}

const person = (name = 'Рин Осокина', portrait = null) => ({ name, portrait });
const skin = (opacity, tintAmount = 0, tint = new THREE.Color(1, 0, 0)) => ({ opacity, tint, tintAmount });

let serial = 0;
/** An asset id no other test has used: decoded pictures and baked textures are shared across the whole file. */
const freshId = (ext = 'png') => (++serial).toString(16).padStart(20, '0') + '.' + ext;
const url = (id) => '/media/' + id;

/** The one thing a slot draws. */
function child(slot) {
  assert.equal(slot.object.children.length, 1);
  return slot.object.children[0];
}
/** The canvas the texture of the standee in a slot was baked on. */
const sheet = (slot) => child(slot).material.map.image;
const letters = (slot) => sheet(slot).callsOf('fillText').map((c) => c[0]);
const showsPicture = (slot) => sheet(slot).callsOf('drawImage').length === 1 && letters(slot).length === 0;

/** Wherever they hang: a pawn may be one mesh, or a body with an outline beside it. */
function meshesOf(object) {
  const found = [];
  object.traverse((o) => {
    if (o.isMesh) found.push(o);
  });
  return found;
}

/** True when the slot draws the pawn of that colour: pawns of one colour share their geometry. */
function isPawnOf(slot, color) {
  const pawn = createPawn(color, env());
  const theirs = new Set(meshesOf(pawn.object).map((m) => m.geometry));
  const same = meshesOf(child(slot)).some((m) => theirs.has(m.geometry));
  pawn.dispose();
  return same;
}

/** The materials the scene lights, which take the skin; an outline is drawn in another one. */
const figureMaterials = (slot) => meshesOf(child(slot)).flatMap((mesh) => [mesh.material].flat()).filter((material) => material.isMeshToonMaterial);
const casts = (slot) => meshesOf(child(slot)).some((m) => m.castShadow);

/** Counts the changes a slot reports from now on. */
function watch(slot) {
  const seen = { count: 0 };
  slot.onChange(() => seen.count++);
  return seen;
}

function near(actual, expected, label = '') {
  assert.equal(actual.length, expected.length, label);
  actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-9, `${label} [${i}]: ${v} is not ${expected[i]}`));
}

const measures = (m) => [m.height, m.chest, m.head, ...m.hand, m.radius];

test('no look yet: a grey pawn on the base disc', () => {
  const slot = createVisualSlot(null, person('…'), env());
  assert.equal(slot.kind, 'pawn');
  assert.equal(slot.status, 'ready');
  assert.equal(slot.problem, null);
  assert.equal(slot.billboard, false);
  assert.ok(slot.object.isGroup);
  near(slot.object.position.toArray(), [0, 0.05, 0], 'lifted onto the disc');
  near(slot.object.scale.toArray(), [1, 1, 1]);
  assert.ok(isPawnOf(slot, GREY));
  // the pawn's own measures belong to whoever draws the pawn; the slot only adds the disc under it
  const own = createPawn(GREY, env());
  const m = own.metrics;
  near(measures(slot.metrics), [m.height + 0.05, m.chest + 0.05, m.head + 0.05, m.hand[0], m.hand[1] + 0.05, m.hand[2], m.radius], 'the lift is part of the heights');
  own.dispose();
  slot.dispose();
});

test('a standee without a picture: the monogram card, at once and for good', async () => {
  const before = net.requests.length;
  const e = env();
  const slot = createVisualSlot(look(), person('Рин Осокина'), e);
  assert.equal(slot.kind, 'standee');
  assert.equal(slot.status, 'ready');
  assert.equal(slot.problem, null);
  assert.equal(slot.billboard, true);
  assert.deepEqual(letters(slot), ['РО']);
  near(measures(slot.metrics), [1.75, 1.104, 1.546, -0.357, 0.985, 0.05, 0.595]);
  await settle();
  assert.equal(net.requests.length, before);
  assert.equal(e.frames, 0);
  slot.dispose();
});

test('a standee whose picture is not at hand: the monogram card first, then the picture', async () => {
  const id = freshId();
  net.serve(url(id), fakeBitmap(600, 800));
  const e = env();
  const slot = createVisualSlot(look({ image: id }), person('Рин Осокина'), e);
  const seen = watch(slot);
  assert.equal(slot.kind, 'standee');
  assert.equal(slot.status, 'loading');
  assert.equal(slot.problem, null);
  assert.equal(slot.billboard, true);
  assert.deepEqual(letters(slot), ['РО']);
  const standIn = child(slot);
  let released = 0;
  standIn.material.addEventListener('dispose', () => released++);

  await settle();
  assert.equal(slot.status, 'ready');
  assert.equal(slot.kind, 'standee');
  assert.equal(slot.problem, null);
  assert.ok(showsPicture(slot));
  assert.notEqual(child(slot), standIn);
  assert.equal(standIn.parent, null);
  assert.equal(released, 1, 'the card that stood in is let go');
  near(child(slot).scale.toArray(), [1.275, 1.7, 1], 'the quad of a 3 : 4 card');
  near([slot.metrics.height, slot.metrics.radius], [1.75, 0.6375], 'the measures follow the picture');
  assert.equal(seen.count, 1);
  assert.equal(e.frames, 1, 'one frame is asked for when the picture arrives');
  assert.equal(net.count(url(id)), 1);
  slot.dispose();
});

test('the portrait is the picture of a look without an image; the image of the look comes first', async () => {
  const portrait = freshId();
  const image = freshId();
  net.serve(url(portrait), fakeBitmap(300, 400));
  net.serve(url(image), fakeBitmap(300, 400));

  const plain = createVisualSlot(look(), person('Аня', portrait), env());
  assert.equal(plain.status, 'loading');
  await settle();
  assert.equal(plain.status, 'ready');
  assert.ok(showsPicture(plain));
  assert.equal(net.count(url(portrait)), 1);

  const own = createVisualSlot(look({ image }), person('Аня', portrait), env());
  await settle();
  assert.ok(showsPicture(own));
  assert.equal(net.count(url(image)), 1);
  assert.equal(net.count(url(portrait)), 1);
  assert.notEqual(child(own).material.map, child(plain).material.map);
  plain.dispose();
  own.dispose();
});

test('a picture that is at hand is shown at once, without a request and without a frame', async () => {
  const id = freshId();
  net.serve(url(id), fakeBitmap(600, 800));
  const first = createVisualSlot(look({ image: id }), person('Аня'), env());
  await settle();

  const e = env();
  const second = createVisualSlot(look({ image: id }), person('Борис'), e);
  assert.equal(second.status, 'ready');
  assert.equal(child(second).material.map, child(first).material.map, 'one texture for both');

  const recoloured = createVisualSlot(look({ image: id, color: '#101010' }), person('Вера'), e);
  assert.equal(recoloured.status, 'ready', 'baked again from the decoded picture');
  assert.ok(showsPicture(recoloured));
  assert.notEqual(child(recoloured).material.map, child(first).material.map);

  await settle();
  assert.equal(net.count(url(id)), 1);
  assert.equal(e.frames, 0);
  for (const slot of [first, second, recoloured]) slot.dispose();
});

test('a picture that is not on the server: the monogram stays, with the reason, and nobody asks again', async () => {
  const id = freshId();
  const e = env();
  const slot = createVisualSlot(look({ image: id }), person('Рин Осокина'), e);
  const seen = watch(slot);
  const card = child(slot);
  await settle();
  assert.equal(slot.status, 'fallback');
  assert.equal(slot.problem, NO_FILE);
  assert.equal(slot.kind, 'standee');
  assert.equal(child(slot), card);
  assert.deepEqual(letters(slot), ['РО']);
  assert.equal(seen.count, 1);
  assert.equal(e.frames, 0, 'what is drawn did not change');

  mock.timers.tick(600_000);
  await settle();
  slot.retry();
  await settle();
  assert.equal(net.count(url(id)), 1);
  assert.equal(seen.count, 1);
  slot.dispose();
});

test('a picture that does not decode: the monogram stays, with the reason, and nobody asks again', async () => {
  const id = freshId();
  net.serve(url(id), 'broken');
  const slot = createVisualSlot(look({ image: id }), person('Аня'), env());
  await settle();
  assert.equal(slot.status, 'fallback');
  assert.equal(slot.problem, BROKEN);
  assert.deepEqual(letters(slot), ['А']);
  mock.timers.tick(600_000);
  await settle();
  slot.retry();
  await settle();
  assert.equal(net.count(url(id)), 1);
  slot.dispose();
});

test('no connection: tried again after 2, 8 and 30 seconds, then not until asked', async () => {
  const id = freshId();
  net.serve(url(id), 'offline');
  const slot = createVisualSlot(look({ image: id }), person('Аня'), env());
  const seen = watch(slot);
  await settle();
  assert.equal(slot.status, 'fallback');
  assert.equal(slot.problem, NO_LINK);
  assert.equal(net.count(url(id)), 1);

  let asked = 1;
  for (const wait of [2_000, 8_000, 30_000]) {
    mock.timers.tick(wait - 1);
    await settle();
    assert.equal(net.count(url(id)), asked, `not before ${wait} ms`);
    mock.timers.tick(1);
    await settle();
    assert.equal(net.count(url(id)), ++asked, `after ${wait} ms`);
    assert.equal(slot.status, 'fallback');
    assert.equal(slot.problem, NO_LINK);
  }
  mock.timers.tick(600_000);
  await settle();
  assert.equal(net.count(url(id)), 4);
  assert.equal(seen.count, 1, 'the same failure is told once');
  slot.dispose();
});

test('a server that answers with an error is a connection that failed', async () => {
  const id = freshId();
  net.serve(url(id), { status: 502 });
  const slot = createVisualSlot(look({ image: id }), person('Аня'), env());
  await settle();
  assert.equal(slot.problem, NO_LINK);
  mock.timers.tick(2_000);
  await settle();
  assert.equal(net.count(url(id)), 2);
  slot.dispose();
});

test('the connection comes back: the next try brings the picture and the problem is gone', async () => {
  const id = freshId();
  net.serve(url(id), 'offline');
  const e = env();
  const slot = createVisualSlot(look({ image: id }), person('Аня'), e);
  const seen = watch(slot);
  await settle();
  assert.equal(slot.status, 'fallback');

  net.serve(url(id), fakeBitmap(600, 800));
  mock.timers.tick(2_000);
  await settle();
  assert.equal(slot.status, 'ready');
  assert.equal(slot.problem, null);
  assert.ok(showsPicture(slot));
  assert.equal(seen.count, 2);
  assert.equal(e.frames, 1);

  mock.timers.tick(600_000);
  await settle();
  assert.equal(net.count(url(id)), 2, 'nothing is tried after a success');
  slot.dispose();
});

test('retry() asks at once and starts the waits over, also after the slot has given up', async () => {
  const id = freshId();
  net.serve(url(id), 'offline');
  const slot = createVisualSlot(look({ image: id }), person('Аня'), env());
  await settle();
  assert.equal(net.count(url(id)), 1);

  slot.retry();
  await settle();
  assert.equal(net.count(url(id)), 2, 'without waiting for the clock');
  mock.timers.tick(1_999);
  await settle();
  assert.equal(net.count(url(id)), 2, 'the wait that was running is dropped');
  mock.timers.tick(1);
  await settle();
  assert.equal(net.count(url(id)), 3);

  mock.timers.tick(8_000);
  await settle();
  mock.timers.tick(30_000);
  await settle();
  assert.equal(net.count(url(id)), 5);
  mock.timers.tick(600_000);
  await settle();
  assert.equal(net.count(url(id)), 5, 'given up');

  net.serve(url(id), fakeBitmap(600, 800));
  slot.retry();
  await settle();
  assert.equal(net.count(url(id)), 6);
  assert.equal(slot.status, 'ready');
  assert.equal(slot.problem, null);
  slot.dispose();
});

test('retry() asks nothing while a download is under way or when nothing failed', async () => {
  const waiting = freshId();
  net.serve(url(waiting), 'hang');
  const slow = createVisualSlot(look({ image: waiting }), person('Аня'), env());
  await settle();
  slow.retry();
  await settle();
  assert.equal(slow.status, 'loading');
  assert.equal(net.count(url(waiting)), 1);
  slow.dispose();

  const id = freshId();
  net.serve(url(id), fakeBitmap(600, 800));
  const fine = createVisualSlot(look({ image: id }), person('Аня'), env());
  await settle();
  fine.retry();
  await settle();
  assert.equal(net.count(url(id)), 1);

  const before = net.requests.length;
  const pawn = createVisualSlot(null, person(), env());
  pawn.retry();
  await settle();
  assert.equal(net.requests.length, before);
  fine.dispose();
  pawn.dispose();
});

test('setLook with the same look, or with a change the slot does not draw, does nothing', () => {
  const slot = createVisualSlot(look(), person('Аня'), env());
  const seen = watch(slot);
  const card = child(slot);
  slot.setLook(look(), person('Аня'));
  slot.setLook(look({ model: freshId('glb'), modelYaw: 90, figure: { build: 'slim' } }), person('Аня'));
  assert.equal(child(slot), card);
  assert.equal(seen.count, 0);
  slot.dispose();
});

test('setLook with another scale: the size and the measures change, the child stays', () => {
  const slot = createVisualSlot(look(), person('Аня'), env());
  const seen = watch(slot);
  const card = child(slot);
  slot.setLook(look({ scale: 2 }), person('Аня'));
  near(slot.object.scale.toArray(), [2, 2, 2]);
  near(slot.object.position.toArray(), [0, 0.05, 0], 'the disc under it is as thick as before');
  assert.equal(child(slot), card);
  assert.equal(seen.count, 1);
  near(measures(slot.metrics), [3.45, 2.158, 3.042, -0.714, 1.92, 0.1, 1.19]);

  const made = createVisualSlot(look({ scale: 1.5 }), person('Аня'), env());
  near(made.object.scale.toArray(), [1.5, 1.5, 1.5]);
  near(made.object.position.toArray(), [0, 0.05, 0]);
  near(measures(made.metrics), [2.6, 1.631, 2.294, -0.5355, 1.4525, 0.075, 0.8925], 'a slot made at that size');
  slot.dispose();
  made.dispose();
});

test('a scale that is no size is drawn as 1', () => {
  for (const scale of [Number.NaN, 0, -2, Infinity]) {
    const slot = createVisualSlot(look({ scale }), person('Аня'), env());
    near(slot.object.scale.toArray(), [1, 1, 1], String(scale));
    slot.dispose();
  }
});

test('setLook with another colour: the card is baked again', async () => {
  const plain = createVisualSlot(look({ color: '#224466' }), person('Аня'), env());
  const old = child(plain).material.map;
  plain.setLook(look({ color: '#664422' }), person('Аня'));
  assert.notEqual(child(plain).material.map, old);
  assert.deepEqual(letters(plain), ['А']);
  assert.equal(plain.status, 'ready');
  plain.dispose();

  const id = freshId();
  net.serve(url(id), fakeBitmap(600, 800));
  const e = env();
  const slot = createVisualSlot(look({ image: id, color: '#224466' }), person('Аня'), e);
  await settle();
  const seen = watch(slot);
  slot.setLook(look({ image: id, color: '#664422' }), person('Аня'));
  assert.equal(slot.status, 'ready', 'from the picture that is already decoded');
  assert.ok(showsPicture(slot));
  assert.ok(sheet(slot).callsOf('=fillStyle').some((c) => c[0] === '#664422'), 'the border has the new colour');
  assert.equal(seen.count, 1);
  await settle();
  assert.equal(net.count(url(id)), 1);
  assert.equal(e.frames, 1, 'no frame is asked for by a change the caller made');
  slot.dispose();
});

test('setLook with another name: the monogram follows the initials', () => {
  const slot = createVisualSlot(look(), person('Рин Осокина'), env());
  const seen = watch(slot);
  const card = child(slot);
  slot.setLook(look(), person('Рэй Огава'));
  assert.equal(child(slot), card, 'the same initials are the same card');
  assert.equal(seen.count, 0);
  slot.setLook(look(), person('Юки'));
  assert.notEqual(child(slot), card);
  assert.deepEqual(letters(slot), ['Ю']);
  assert.equal(slot.status, 'ready');
  assert.equal(seen.count, 1);
  slot.dispose();
});

test('a new name while the picture is on its way: the card that stands in follows, the download is not started again', async () => {
  const id = freshId();
  net.serve(url(id), fakeBitmap(600, 800));
  net.hold();
  try {
    const slot = createVisualSlot(look({ image: id }), person('Рин Осокина'), env());
    const seen = watch(slot);
    await settle();
    slot.setLook(look({ image: id }), person('Юки'));
    assert.deepEqual(letters(slot), ['Ю']);
    assert.equal(slot.status, 'loading');
    assert.equal(seen.count, 1);
    net.release();
    await settle();
    assert.equal(slot.status, 'ready');
    assert.ok(showsPicture(slot));
    assert.equal(net.count(url(id)), 1);

    const picture = child(slot);
    slot.setLook(look({ image: id }), person('Аня'));
    assert.equal(child(slot), picture, 'a picture does not show the name');
    assert.equal(seen.count, 2);
    slot.dispose();
  } finally {
    net.release();
  }
});

test('a new name after the picture failed: the card follows and the reason stays', async () => {
  const id = freshId();
  const slot = createVisualSlot(look({ image: id }), person('Рин Осокина'), env());
  await settle();
  assert.equal(slot.problem, NO_FILE);
  slot.setLook(look({ image: id }), person('Юки'));
  assert.deepEqual(letters(slot), ['Ю']);
  assert.equal(slot.status, 'fallback');
  assert.equal(slot.problem, NO_FILE);
  await settle();
  assert.equal(net.count(url(id)), 1);
  slot.dispose();
});

test('setLook with another image, framing or portrait: the texture is acquired again', async () => {
  const first = freshId();
  const second = freshId();
  net.serve(url(first), fakeBitmap(600, 800));
  net.serve(url(second), fakeBitmap(800, 800));
  const slot = createVisualSlot(look({ image: first }), person('Аня'), env());
  await settle();
  const seen = watch(slot);

  slot.setLook(look({ image: second }), person('Аня'));
  assert.equal(slot.status, 'loading');
  assert.deepEqual(letters(slot), ['А'], 'the monogram stands in again');
  assert.equal(seen.count, 1);
  await settle();
  assert.equal(slot.status, 'ready');
  near(child(slot).scale.toArray(), [1.7, 1.7, 1], 'the square picture');
  assert.equal(seen.count, 2);

  const square = child(slot).material.map;
  slot.setLook(look({ image: second, standee: { frame: 'cutout', focus: [0.5, 0.25] } }), person('Аня'));
  assert.equal(slot.status, 'ready');
  assert.notEqual(child(slot).material.map, square, 'another frame is another texture');
  assert.equal(seen.count, 3);

  slot.setLook(look({ image: null }), person('Аня', first));
  assert.equal(slot.status, 'ready', 'the portrait is still decoded');
  near(child(slot).scale.toArray(), [1.275, 1.7, 1]);
  assert.equal(seen.count, 4);

  slot.setLook(look({ image: null }), person('Аня'));
  assert.deepEqual(letters(slot), ['А']);
  assert.equal(slot.status, 'ready');
  assert.equal(seen.count, 5);
  await settle();
  assert.equal(net.count(url(first)), 1);
  assert.equal(net.count(url(second)), 1);
  slot.dispose();
});

test('setLook with another kind: the child is swapped', async () => {
  const id = freshId();
  net.serve(url(id), fakeBitmap(600, 800));
  const slot = createVisualSlot(null, person('…'), env());
  const seen = watch(slot);
  assert.equal(slot.kind, 'pawn');

  slot.setLook(look({ image: id, scale: 2 }), person('Аня'));
  assert.equal(slot.kind, 'standee');
  assert.equal(slot.billboard, true);
  assert.equal(slot.status, 'loading');
  assert.equal(seen.count, 1);

  slot.setLook(null, person('…'));
  assert.equal(slot.kind, 'pawn');
  assert.equal(slot.billboard, false);
  assert.equal(slot.status, 'ready');
  assert.ok(isPawnOf(slot, GREY));
  near(slot.object.scale.toArray(), [1, 1, 1]);
  assert.equal(seen.count, 2);
  const doll = child(slot);

  await settle();
  assert.equal(child(slot), doll, 'the picture that was on its way attaches nothing');
  assert.equal(slot.kind, 'pawn');
  assert.equal(seen.count, 2);
  slot.dispose();
});

test('a look that changes before its picture arrives: only the last one is shown', async () => {
  const early = freshId();
  const late = freshId();
  net.serve(url(early), fakeBitmap(600, 800));
  net.serve(url(late), fakeBitmap(800, 800));
  net.hold();
  try {
    const e = env();
    const slot = createVisualSlot(look({ image: early }), person('Аня'), e);
    await settle();
    slot.setLook(look({ image: late }), person('Аня'));
    await settle();
    const seen = watch(slot);
    net.release(1);
    await settle();
    assert.equal(slot.status, 'loading', 'the first picture is no longer wanted');
    assert.deepEqual(letters(slot), ['А']);
    assert.equal(seen.count, 0);
    assert.equal(e.frames, 0);
    net.release();
    await settle();
    assert.equal(slot.status, 'ready');
    near(child(slot).scale.toArray(), [1.7, 1.7, 1], 'the square picture');
    assert.equal(seen.count, 1);
    slot.dispose();
  } finally {
    net.release();
  }
});

test('a failure of a picture that is no longer wanted is not told', async () => {
  const lost = freshId();
  net.serve(url(lost), 'hang');
  const slot = createVisualSlot(look({ image: lost }), person('Аня'), env());
  await settle();
  slot.setLook(look(), person('Аня'));
  const seen = watch(slot);
  mock.timers.tick(20_000);
  await settle();
  assert.equal(slot.status, 'ready');
  assert.equal(slot.problem, null);
  assert.equal(seen.count, 0);
  mock.timers.tick(600_000);
  await settle();
  assert.equal(net.count(url(lost)), 1, 'and nothing is tried again for it');
  slot.dispose();
});

test('a slot that is disposed while its picture loads attaches nothing', async () => {
  const id = freshId();
  net.serve(url(id), fakeBitmap(600, 800));
  net.hold();
  try {
    const e = env();
    const slot = createVisualSlot(look({ image: id }), person('Аня'), e);
    const seen = watch(slot);
    let released = 0;
    child(slot).material.addEventListener('dispose', () => released++);
    await settle();
    slot.dispose();
    slot.dispose();
    assert.equal(released, 1);
    assert.equal(slot.object.children.length, 0);

    net.release();
    await settle();
    assert.equal(slot.object.children.length, 0);
    assert.equal(seen.count, 0);
    assert.equal(e.frames, 0);

    slot.setLook(look({ color: '#000000' }), person('Юки'));
    slot.setSkin(skin(0.5));
    slot.setQuality(false);
    slot.retry();
    assert.equal(slot.object.children.length, 0, 'a disposed slot stays empty');
    assert.equal(seen.count, 0);
  } finally {
    net.release();
  }
});

test('a slot that is disposed while it waits to try again never asks', async () => {
  const id = freshId();
  net.serve(url(id), 'offline');
  const slot = createVisualSlot(look({ image: id }), person('Аня'), env());
  await settle();
  assert.equal(slot.status, 'fallback');
  slot.dispose();
  mock.timers.tick(600_000);
  await settle();
  assert.equal(net.count(url(id)), 1);
});

test('the skin stays with the slot when its child is swapped', async () => {
  const id = freshId();
  net.serve(url(id), fakeBitmap(600, 800));
  net.hold();
  try {
    const slot = createVisualSlot(look({ image: id }), person('Аня'), env());
    assert.equal(child(slot).material.transparent, false, 'nobody asked for a skin yet');
    slot.setSkin(skin(0.45));
    assert.equal(child(slot).material.transparent, true);
    net.release();
    await settle();
    assert.ok(showsPicture(slot));
    assert.deepEqual([child(slot).material.transparent, child(slot).material.opacity], [true, 0.45]);

    const scratch = skin(0.3, 0.5, new THREE.Color(0, 1, 0));
    slot.setSkin(scratch);
    scratch.opacity = 1;
    scratch.tintAmount = 0;
    scratch.tint.set(1, 1, 1);
    slot.setLook(null, person('Аня'));
    assert.equal(slot.kind, 'pawn');
    const lit = figureMaterials(slot);
    assert.ok(lit.length > 0, 'a pawn is drawn in the figure material');
    for (const m of lit) {
      assert.deepEqual([m.transparent, m.opacity], [true, 0.3], 'the slot keeps its own copy of the skin');
      const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.toon.vertexShader, fragmentShader: THREE.ShaderLib.toon.fragmentShader };
      m.onBeforeCompile(shader, null);
      assert.deepEqual(shader.uniforms.uTint.value.toArray(), [0, 1, 0, 0.5]);
    }

    slot.setSkin(skin(1));
    for (const m of lit) assert.deepEqual([m.transparent, m.opacity], [false, 1]);
    slot.dispose();
  } finally {
    net.release();
  }
});

test('the quality stays with the slot when its child is swapped', () => {
  const slot = createVisualSlot(null, person('Аня'), env({ quality: true }));
  assert.equal(casts(slot), true);
  slot.setQuality(false);
  assert.equal(casts(slot), false);
  slot.setLook(look(), person('Аня'));
  slot.setLook(null, person('Аня'));
  assert.equal(casts(slot), false, 'the new pawn is as the slot was told, whatever the environment says');
  slot.setQuality(true);
  assert.equal(casts(slot), true);
  slot.setLook(look(), person('Аня'));
  slot.setQuality(false);
  slot.setLook(null, person('Аня'));
  assert.equal(casts(slot), false, 'also when it was told while a card stood there');
  slot.dispose();
});

test('stats are those of what is shown', () => {
  const pawn = createPawn(GREY, env());
  const slot = createVisualSlot(null, person('Аня'), env());
  assert.deepEqual(slot.stats(), pawn.stats());
  slot.setLook(look(), person('Аня'));
  assert.deepEqual(slot.stats(), { triangles: 2, drawCalls: 1, textureBytes: Math.round((358 * 512 * 4 * 4) / 3) });
  pawn.dispose();
  slot.dispose();
});

test('onChange: the function it returns takes the listener off again', () => {
  const slot = createVisualSlot(look(), person('Аня'), env());
  let first = 0;
  let second = 0;
  const off = slot.onChange(() => first++);
  slot.onChange(() => second++);
  slot.setLook(look({ scale: 2 }), person('Аня'));
  off();
  off();
  slot.setLook(look({ scale: 3 }), person('Аня'));
  assert.deepEqual([first, second], [1, 2]);
  slot.dispose();
});

test('a listener sees the slot as it is after the change', async () => {
  const id = freshId();
  net.serve(url(id), fakeBitmap(600, 800));
  const slot = createVisualSlot(look({ image: id, scale: 2 }), person('Аня'), env());
  const seen = [];
  slot.onChange(() => seen.push([slot.kind, slot.status, slot.problem, slot.billboard, slot.metrics.radius, slot.object.children.length]));
  await settle();
  slot.setLook(null, person('Аня'));
  const pawn = createPawn(GREY, env());
  assert.deepEqual(seen, [
    ['standee', 'ready', null, true, 1.275, 1],
    ['pawn', 'ready', null, false, pawn.metrics.radius, 1],
  ]);
  pawn.dispose();
  slot.dispose();
});

test('the look a slot was given may be changed by its owner afterwards', async () => {
  const id = freshId();
  net.serve(url(id), fakeBitmap(600, 800));
  net.hold();
  try {
    const mine = look({ image: id, color: '#3f7d4e', standee: { frame: 'card', focus: [0.5, 0.25] } });
    const who = person('Аня');
    const slot = createVisualSlot(mine, who, env());
    mine.color = '#ff0000';
    mine.standee.frame = 'cutout';
    who.name = 'Юки';
    net.release();
    await settle();
    const fills = sheet(slot).callsOf('=fillStyle').map((c) => c[0]);
    assert.ok(fills.includes('#3f7d4e') && !fills.includes('#ff0000'), 'the card is the one that was asked for');
    slot.dispose();
  } finally {
    net.release();
  }
});

test('a slot sets the light floor of figures to the lighting of its scene', () => {
  const m = createFigureMaterial();
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.toon.vertexShader, fragmentShader: THREE.ShaderLib.toon.fragmentShader };
  m.onBeforeCompile(shader, null);
  try {
    createVisualSlot(null, person(), env({ lighting: 'night' })).dispose();
    assert.equal(shader.uniforms.uFloor.value, 0.34);
    createVisualSlot(look(), person(), env({ lighting: 'dusk' })).dispose();
    assert.equal(shader.uniforms.uFloor.value, 0.14);
  } finally {
    createVisualSlot(null, person(), env({ lighting: 'day' })).dispose();
    m.dispose();
  }
  assert.equal(shader.uniforms.uFloor.value, 0.06);
});
