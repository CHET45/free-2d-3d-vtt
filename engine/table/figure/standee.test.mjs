import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import * as THREE from 'three';
import { fakeBitmap, installCanvas, installNetwork, settle } from './fake-dom.mjs';
import { measureAlpha } from './images.ts';
import { createStandee, monogramOf, reuseStandee, standeeBitmapSide, standeeLayout } from './standee.ts';

// a released texture is kept for 30 s: without this the file would wait for those timers before it ends
mock.timers.enable({ apis: ['setTimeout'] });
const canvases = installCanvas();
const net = installNetwork();

const OPAQUE = { clearShare: 0, opaqueBox: [0, 0, 1, 1] };
const PAPER = '#efe6d0';

function near(actual, expected, label = '') {
  assert.equal(actual.length, expected.length, label);
  actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-9, `${label} [${i}]: ${v} is not ${expected[i]}`));
}

function env(over = {}) {
  return {
    assetUrl: (id) => '/media/' + id, quality: true, weak: false, lighting: 'day', anisotropy: 4,
    viewport: new THREE.Vector2(1280, 720), invalidate() {}, ...over,
  };
}

function look(over = {}) {
  return { kind: 'standee', color: '#3f7d4e', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0, ...over };
}

let serial = 0;
/** An asset id no other test has used: textures are shared by id across the whole file. */
const freshId = () => (++serial).toString(16).padStart(20, '0') + '.png';
const person = (name, portrait = null) => ({ name, portrait });
/** The canvas a standee's texture was baked on. */
const sheet = (standee) => standee.object.material.map.image;

function rgba(width, height, alphaAt) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[(y * width + x) * 4 + 3] = alphaAt(x, y);
  return data;
}

test('measureAlpha: an opaque picture has nothing clear and fills its box', () => {
  assert.deepEqual(measureAlpha(rgba(8, 6, () => 255), 8, 6), { clearShare: 0, opaqueBox: [0, 0, 1, 1] });
});

test('measureAlpha: a cut-out reports its clear share and the box of what is opaque', () => {
  const inside = (x, y) => x >= 2 && x <= 6 && y >= 5 && y <= 14;
  const info = measureAlpha(rgba(10, 20, (x, y) => (inside(x, y) ? 255 : 0)), 10, 20);
  assert.equal(info.clearShare, 0.75);
  near(info.opaqueBox, [0.2, 0.25, 0.7, 0.75]);
});

test('measureAlpha: a disc', () => {
  const size = 64;
  const inside = (x, y) => (x + 0.5 - 32) ** 2 + (y + 0.5 - 32) ** 2 <= 400;
  let count = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (inside(x, y)) count++;
  const info = measureAlpha(rgba(size, size, (x, y) => (inside(x, y) ? 255 : 0)), size, size);
  assert.equal(info.clearShare, 1 - count / (size * size));
  assert.ok(Math.abs(info.clearShare - (1 - (Math.PI * 400) / 4096)) < 0.01, String(info.clearShare));
  near(info.opaqueBox, [12 / 64, 12 / 64, 52 / 64, 52 / 64]);
});

test('measureAlpha: alpha 127 is clear, alpha 128 is not', () => {
  const info = measureAlpha(rgba(4, 1, (x) => [0, 127, 128, 255][x]), 4, 1);
  assert.equal(info.clearShare, 0.5);
  near(info.opaqueBox, [0.5, 0, 1, 1]);
});

test('measureAlpha: a picture with nothing opaque keeps the whole box', () => {
  assert.deepEqual(measureAlpha(rgba(5, 5, () => 0), 5, 5), { clearShare: 1, opaqueBox: [0, 0, 1, 1] });
});

test('standeeLayout: auto is a card under 8 % clear and a cut-out from 8 %', () => {
  const frame = (clearShare) => standeeLayout(600, 800, { clearShare, opaqueBox: [0, 0, 1, 1] }, null, 512).frame;
  assert.equal(frame(0.07), 'card');
  assert.equal(frame(0.08), 'cutout');
  assert.equal(frame(0.09), 'cutout');
  assert.equal(standeeLayout(600, 800, { clearShare: 0.09, opaqueBox: [0, 0, 1, 1] }, { frame: 'auto', focus: [0.5, 0.25] }, 512).frame, 'cutout');
});

test('standeeLayout: a picture with nothing opaque is a card, so that its frame is seen', () => {
  assert.equal(standeeLayout(600, 800, { clearShare: 1, opaqueBox: [0, 0, 1, 1] }, null, 512).frame, 'card');
});

test('standeeLayout: a forced frame wins over the measurement', () => {
  const half = { clearShare: 0.5, opaqueBox: [0.25, 0.25, 0.75, 0.75] };
  assert.equal(standeeLayout(600, 800, half, { frame: 'card', focus: [0.5, 0.25] }, 512).frame, 'card');
  assert.equal(standeeLayout(600, 800, OPAQUE, { frame: 'cutout', focus: [0.5, 0.25] }, 512).frame, 'cutout');
});

test('standeeLayout: a card keeps a ratio between 1 : 2 and 1 : 1', () => {
  const wide = standeeLayout(2000, 1000, OPAQUE, null, 512);
  assert.equal(wide.frame, 'card');
  near(wide.crop, [500, 0, 1000, 1000], 'wide crop');
  near(wide.world, [1.7, 1.7], 'wide world');
  assert.deepEqual(wide.texture, [512, 512]);

  const tall = standeeLayout(300, 1200, OPAQUE, null, 512);
  near(tall.crop, [0, 150, 300, 600], 'tall crop');
  near(tall.world, [0.85, 1.7], 'tall world');
  assert.deepEqual(tall.texture, [256, 512]);

  const plain = standeeLayout(600, 800, OPAQUE, null, 512);
  near(plain.crop, [0, 0, 600, 800], 'plain crop');
  near(plain.world, [1.275, 1.7], 'plain world');
  assert.deepEqual(plain.texture, [384, 512]);
});

test('standeeLayout: the crop of a card follows the focus', () => {
  const at = (w, h, focus) => standeeLayout(w, h, OPAQUE, { frame: 'card', focus }, 512).crop;
  near(at(2000, 1000, [0.3, 0.9]), [100, 0, 1000, 1000]);
  near(at(300, 1200, [0.5, 0.5]), [0, 450, 300, 600]);
});

test('standeeLayout: a focus at the edges stays inside the picture', () => {
  const at = (w, h, focus) => standeeLayout(w, h, OPAQUE, { frame: 'card', focus }, 512).crop;
  near(at(2000, 1000, [0, 0]), [0, 0, 1000, 1000]);
  near(at(2000, 1000, [1, 1]), [1000, 0, 1000, 1000]);
  near(at(300, 1200, [0, 0]), [0, 0, 300, 600]);
  near(at(300, 1200, [1, 1]), [0, 600, 300, 600]);

  const steps = [0, 0.1, 0.5, 0.9, 1];
  for (const [w, h] of [[2000, 1000], [300, 1200], [600, 800], [1, 1], [4096, 4096], [640, 3], [3, 640]]) {
    const ratio = Math.min(1, Math.max(0.5, w / h));
    for (const fx of steps) {
      for (const fy of steps) {
        const [x, y, cw, ch] = at(w, h, [fx, fy]);
        const label = `${w}x${h} at ${fx}, ${fy}`;
        assert.ok(x >= 0 && y >= 0 && x + cw <= w + 1e-9 && y + ch <= h + 1e-9, label);
        assert.ok(Math.abs(cw / ch - ratio) < 1e-9, label);
        assert.ok(cw === w || ch === h, `${label}: not the largest rectangle`);
      }
    }
  }
});

test('standeeLayout: a cut-out is trimmed to what is opaque plus 2 %', () => {
  const figure = standeeLayout(1000, 1000, { clearShare: 0.5, opaqueBox: [0.25, 0.1, 0.75, 0.9] }, null, 512);
  assert.equal(figure.frame, 'cutout');
  near(figure.crop, [230, 80, 540, 840], 'crop');
  near(figure.world, [(1.7 * 540) / 840, 1.7], 'world');
  assert.deepEqual(figure.texture, [329, 512]);

  const edge = standeeLayout(1000, 1000, { clearShare: 0.2, opaqueBox: [0, 0.01, 0.99, 1] }, null, 512);
  near(edge.crop, [0, 0, 1000, 1000], 'a box at the border');
});

test('standeeLayout: a 3 : 1 cut-out keeps 2.72 m and loses height', () => {
  const banner = standeeLayout(3000, 1000, { clearShare: 0.3, opaqueBox: [0, 0, 1, 1] }, null, 512);
  near(banner.world, [2.72, 2.72 / 3], 'world');
  assert.deepEqual(banner.texture, [512, 171]);

  const limit = standeeLayout(1600, 1000, { clearShare: 0.3, opaqueBox: [0, 0, 1, 1] }, null, 512);
  near(limit.world, [2.72, 1.7], '1.6 : 1 is still full height');
  assert.deepEqual(limit.texture, [512, 320]);
});

test('standeeLayout: a sliver of a cut-out is at least 0.2 m wide', () => {
  const pole = standeeLayout(100, 2000, { clearShare: 0.3, opaqueBox: [0, 0, 1, 1] }, null, 512);
  near(pole.world, [0.2, 1.7], 'world');
  assert.deepEqual(pole.texture, [60, 512]);
});

test('standeeLayout: texture sizes for 512, 384 and 256', () => {
  const card = (side) => standeeLayout(600, 800, OPAQUE, null, side).texture;
  assert.deepEqual(card(512), [384, 512]);
  assert.deepEqual(card(384), [288, 384]);
  assert.deepEqual(card(256), [192, 256]);
  const banner = (side) => standeeLayout(3000, 1000, { clearShare: 0.3, opaqueBox: [0, 0, 1, 1] }, null, side).texture;
  assert.deepEqual(banner(384), [384, 128]);
  assert.deepEqual(banner(256), [256, 85]);
});

test('standeeLayout: a texture is never taller than the crop of its picture', () => {
  // a tall cut-out of 2000 px: 2048 is cut to the 2000 rows the crop has, 1024 stays
  const tall = (side) => standeeLayout(1333, 2000, { clearShare: 0.4, opaqueBox: [0.2, 0, 0.8, 1] }, null, side).texture;
  assert.equal(tall(2048)[1], 2000);
  assert.equal(tall(1024)[1], 1024);
  // a small portrait as a card: 420 rows give a texture of 420, not 2048
  assert.equal(standeeLayout(420, 420, OPAQUE, null, 2048).texture[1], 420);
  // a wide banner keeps its shape under the cap
  const banner = standeeLayout(3000, 1000, { clearShare: 0.3, opaqueBox: [0, 0, 1, 1] }, null, 4096).texture;
  assert.ok(banner[1] <= 1000, `banner ${banner}`);
  near([banner[0] / banner[1]], [3], 'banner ratio');
});

test('monogramOf: the first letters of the first two words, upper case', () => {
  assert.equal(monogramOf('Рин Осокина'), 'РО');
  assert.equal(monogramOf('страж'), 'С');
  assert.equal(monogramOf('  iron-golem '), 'I');
  assert.equal(monogramOf('«Быстрый» гоблин 3'), 'БГ');
  assert.equal(monogramOf('a b c'), 'AB');
  assert.equal(monogramOf('7 самураев'), '7С');
  assert.equal(monogramOf('\u{1f642} Аня'), 'А');
  assert.equal(monogramOf(''), '');
  assert.equal(monogramOf('…'), '');
});

test('a picture is decoded at twice the height of its texture', () => {
  assert.equal(standeeBitmapSide(), 1024, 'the first size');
  assert.equal(standeeBitmapSide(2048), 4096);
});

test('createStandee without a picture: the monogram card', () => {
  const card = createStandee(look({ color: '#a1b2c3' }), person('Рин Осокина'), null, env());
  assert.equal(card.kind, 'standee');
  assert.equal(card.billboard, true);
  near([card.metrics.height, card.metrics.chest, card.metrics.head, card.metrics.radius], [1.7, 1.054, 1.496, 0.595], 'metrics');
  near(card.metrics.hand, [-0.357, 0.935, 0.05], 'hand');
  near(card.object.scale.toArray(), [1.19, 1.7, 1], 'quad');

  const canvas = sheet(card);
  assert.deepEqual([canvas.width, canvas.height], [358, 512]);
  assert.deepEqual(canvas.callsOf('fillText').map((c) => c[0]), ['РО']);
  assert.deepEqual(canvas.callsOf('drawImage'), []);
  assert.deepEqual(card.stats(), { triangles: 2, drawCalls: 1, textureBytes: Math.round((358 * 512 * 4 * 4) / 3) });

  const map = card.object.material.map;
  assert.equal(map.colorSpace, THREE.SRGBColorSpace);
  assert.equal(map.anisotropy, 4);
  assert.equal(map.generateMipmaps, true);
  card.dispose();
});

test('createStandee: the quad stands on its bottom edge, is unlit, double-sided and casts nothing', () => {
  const card = createStandee(look(), person('Аня'), null, env());
  const mesh = card.object;
  mesh.geometry.computeBoundingBox();
  near(mesh.geometry.boundingBox.min.toArray(), [-0.5, 0, 0], 'min');
  near(mesh.geometry.boundingBox.max.toArray(), [0.5, 1, 0], 'max');
  assert.equal(mesh.castShadow, false);
  assert.equal(mesh.receiveShadow, false);
  const m = mesh.material;
  assert.ok(m.isMeshBasicMaterial);
  assert.equal(m.side, THREE.DoubleSide);
  assert.equal(m.alphaTest, 0.5);
  assert.equal(m.alphaToCoverage, true);
  assert.equal(m.toneMapped, false);
  assert.equal(m.transparent, false);
  card.dispose();
});

test('createStandee: cards of one template share a texture; another colour or other initials get their own', () => {
  const before = canvases.length;
  const a = createStandee(look({ color: '#102030' }), person('Гоблин лучник'), null, env());
  const b = createStandee(look({ color: '#102030' }), person('Гоблин лучник'), null, env());
  const sameLetters = createStandee(look({ color: '#102030' }), person('Грозный Лев'), null, env());
  assert.equal(b.object.material.map, a.object.material.map);
  assert.equal(sameLetters.object.material.map, a.object.material.map);
  assert.notEqual(b.object.material, a.object.material, 'every visual owns its material');
  assert.equal(canvases.length, before + 1);

  const recoloured = createStandee(look({ color: '#102031' }), person('Гоблин лучник'), null, env());
  const renamed = createStandee(look({ color: '#102030' }), person('Орк'), null, env());
  assert.notEqual(recoloured.object.material.map, a.object.material.map);
  assert.notEqual(renamed.object.material.map, a.object.material.map);
  assert.equal(canvases.length, before + 3);
  for (const v of [a, b, sameLetters, recoloured, renamed]) v.dispose();
});

test('createStandee with an opaque picture: a card in the colour of the look', () => {
  const id = freshId();
  const picture = fakeBitmap(600, 800);
  // a picture is baked at 512 first, under the 800 rows it has
  const card = createStandee(look({ image: id }), person('Аня'), picture, env({ weak: true }));
  near(card.object.scale.toArray(), [1.275, 1.7, 1], 'quad');
  near([card.metrics.height, card.metrics.radius], [1.7, 0.6375], 'metrics');

  const canvas = sheet(card);
  assert.deepEqual([canvas.width, canvas.height], [384, 512]);
  const fills = canvas.callsOf('=fillStyle').map((c) => c[0]);
  assert.ok(fills.includes('#3f7d4e'), 'the border is the colour of the look');
  assert.ok(fills.includes(PAPER), 'paper lies under the picture');
  assert.deepEqual(canvas.callsOf('fillText'), []);

  const draws = canvas.callsOf('drawImage');
  assert.equal(draws.length, 1);
  const [source, sx, sy, sw, sh, dx, dy, dw, dh] = draws[0];
  assert.equal(source, picture);
  assert.ok(sx >= 0 && sy >= 0 && sx + sw <= 600 + 1e-9 && sy + sh <= 800 + 1e-9, 'the source stays inside the crop');
  assert.ok(Math.abs(sw / sh - dw / dh) < 1e-9, 'the picture is not squeezed');
  // the border is 3 % of the width
  near([dx, dy, dw, dh], [12, 12, 360, 488], 'inner area');
  card.dispose();
});

test('createStandee with a transparent picture: a plain cut-out', () => {
  const id = freshId();
  const picture = fakeBitmap(1000, 1000, (u, v) => (u > 0.25 && u < 0.75 && v > 0.125 && v < 0.875 ? 255 : 0));
  const figure = createStandee(look({ image: id }), person('Аня'), picture, env({ weak: true }));
  // the probe sees 0.25..0.75 by 0.125..0.875 opaque; 2 % is added on every side
  near(figure.object.scale.toArray(), [(1.7 * 540) / 790, 1.7, 1], 'quad');

  const canvas = sheet(figure);
  assert.deepEqual([canvas.width, canvas.height], [350, 512]);
  assert.deepEqual(canvas.callsOf('fill'), []);
  assert.deepEqual(canvas.callsOf('fillRect'), []);
  assert.deepEqual(canvas.callsOf('stroke'), []);
  const draws = canvas.callsOf('drawImage');
  assert.equal(draws.length, 1);
  near(draws[0].slice(1), [230, 105, 540, 790, 0, 0, 350, 512], 'the crop fills the texture');
  figure.dispose();
});

test('createStandee: a forced card frames a transparent picture, focus and all', () => {
  const id = freshId();
  const picture = fakeBitmap(2000, 1000, (u) => (u < 0.5 ? 255 : 0));
  const card = createStandee(look({ image: id, standee: { frame: 'card', focus: [1, 0.5] } }), person('Аня'), picture, env());
  near(card.object.scale.toArray(), [1.7, 1.7, 1], 'quad');
  const [, sx, sy, sw, sh] = sheet(card).callsOf('drawImage')[0];
  assert.ok(sx >= 1000 - 1e-9 && sx + sw <= 2000 + 1e-9 && sy >= 0 && sy + sh <= 1000 + 1e-9, 'the right half');
  card.dispose();
});

test('createStandee: the picture of a portrait is used when the look has no image', () => {
  const portrait = freshId();
  const first = createStandee(look(), person('Аня', portrait), fakeBitmap(600, 800), env());
  const again = reuseStandee(look(), person('Аня', portrait), env());
  assert.ok(again);
  assert.equal(again.object.material.map, first.object.material.map);
  assert.equal(reuseStandee(look({ image: freshId() }), person('Аня', portrait), env()), null, 'the image of the look comes first');
  first.dispose();
  again.dispose();
});

test('reuseStandee: only a texture baked for the same picture, framing, colour and size', () => {
  const id = freshId();
  const mine = look({ image: id });
  assert.equal(reuseStandee(mine, person('Аня'), env()), null);
  assert.equal(reuseStandee(look(), person('Аня'), env()), null, 'no picture: nothing to reuse');

  const first = createStandee(mine, person('Аня'), fakeBitmap(600, 800), env());
  const second = reuseStandee(mine, person('Другое имя'), env());
  assert.ok(second);
  assert.equal(second.object.material.map, first.object.material.map);
  near(second.object.scale.toArray(), first.object.scale.toArray());
  assert.deepEqual(second.metrics, first.metrics);

  assert.equal(reuseStandee(look({ image: id, color: '#000000' }), person('Аня'), env()), null);
  assert.equal(reuseStandee(look({ image: id, standee: { frame: 'cutout', focus: [0.5, 0.25] } }), person('Аня'), env()), null);
  assert.equal(reuseStandee(look({ image: id, standee: { frame: 'auto', focus: [0.5, 0.3] } }), person('Аня'), env()), null);
  assert.equal(reuseStandee(mine, person('Аня'), env({ quality: false })), null);
  const spelled = reuseStandee(look({ image: id, standee: { frame: 'auto', focus: [0.5, 0.25] } }), person('Аня'), env());
  assert.ok(spelled, 'the default framing spelled out is the default framing');
  for (const v of [first, second, spelled]) v.dispose();
});

test('a texture is kept for 30 s after its last user and then disposed', () => {
  const id = freshId();
  const mine = look({ image: id });
  const first = createStandee(mine, person('Аня'), fakeBitmap(600, 800), env());
  const map = first.object.material.map;
  let disposed = 0;
  map.addEventListener('dispose', () => disposed++);

  const second = reuseStandee(mine, person('Аня'), env());
  first.dispose();
  first.dispose();
  mock.timers.tick(60_000);
  assert.equal(disposed, 0, 'a second user keeps it, however often the first lets go');

  second.dispose();
  mock.timers.tick(29_000);
  assert.equal(disposed, 0);
  const third = reuseStandee(mine, person('Аня'), env());
  assert.ok(third, 'still there within 30 s');
  mock.timers.tick(60_000);
  assert.equal(disposed, 0, 'taking it again cancels the disposal');

  third.dispose();
  mock.timers.tick(29_999);
  assert.equal(disposed, 0);
  mock.timers.tick(1);
  assert.equal(disposed, 1);
  assert.equal(reuseStandee(mine, person('Аня'), env()), null);
});

test('the shared quad is disposed with its last standee and made again for the next', () => {
  const a = createStandee(look(), person('Аня'), null, env());
  const b = createStandee(look(), person('Аня'), null, env());
  const quad = a.object.geometry;
  assert.equal(b.object.geometry, quad);
  let disposed = 0;
  quad.addEventListener('dispose', () => disposed++);
  a.dispose();
  assert.equal(disposed, 0);
  b.dispose();
  b.dispose();
  assert.equal(disposed, 1);
  const c = createStandee(look(), person('Аня'), null, env());
  assert.notEqual(c.object.geometry, quad);
  c.dispose();
});

/** Draws the card as the renderer does, `px` pixels high on a screen of 1000, and lets what it asked for come. */
async function draw(card, px) {
  const camera = new THREE.PerspectiveCamera(60, 1.5, 0.1, 500);
  const height = card.object.scale.y;
  camera.position.set(0, height / 2, (height * camera.projectionMatrix.elements[5] * 1000) / 2 / px);
  camera.updateMatrixWorld();
  card.object.updateMatrixWorld(true);
  card.object.onBeforeRender({ getCurrentViewport: (v) => v.set(0, 0, 1500, 1000) }, null, camera);
  await settle();
}

test('a picture is baked at 512 and sharper once it is drawn taller than that: up to 2048, 1024 with quality off, never on a weak device', async () => {
  const steps = async (over, picture = fakeBitmap(3000, 4000)) => {
    const id = freshId();
    net.serve(`/media/${id}`, picture);
    const longest = Math.max(picture.width, picture.height);
    const k = Math.min(1, 1024 / longest);
    const card = createStandee(look({ image: id }), person('Аня'), fakeBitmap(picture.width * k, picture.height * k), env(over));
    const heights = [sheet(card).height];
    for (const px of [300, 600, 1500]) {
      await draw(card, px);
      heights.push(sheet(card).height);
    }
    card.dispose();
    return [...heights, net.count(`/media/${id}`)];
  };
  assert.deepEqual(await steps({}), [512, 512, 1024, 2048, 2]);
  assert.deepEqual(await steps({ quality: false }), [512, 512, 1024, 1024, 1]);
  assert.deepEqual(await steps({ weak: true }), [512, 512, 512, 512, 0]);
  assert.deepEqual(await steps({}, fakeBitmap(300, 400)), [400, 400, 400, 400, 0], 'a small picture has no more to give');
  assert.deepEqual(await steps({}, fakeBitmap(1500, 2000)), [512, 512, 1024, 2000, 2], 'never more than it has');
  const letters = createStandee(look(), person('Аня'), null, env());
  await draw(letters, 1500);
  assert.equal(sheet(letters).height, 512, 'letters stay as they are');
  letters.dispose();
});

test('a sharper picture goes into the same texture, on every card that wears it, and lies where the first one lay', async () => {
  const id = freshId();
  const clear = (u, v) => (u > 0.25 && u < 0.75 && v > 0.125 && v < 0.875 ? 255 : 0);
  net.serve(`/media/${id}`, fakeBitmap(4000, 4000, clear));
  let frames = 0;
  const page = env({ invalidate: () => frames++ });
  const close = createStandee(look({ image: id }), person('Аня'), fakeBitmap(1024, 1024, clear), page);
  const far = reuseStandee(look({ image: id }), person('Аня'), page);
  const map = close.object.material.map;
  let released = 0;
  map.addEventListener('dispose', () => released++);
  const quad = close.object.scale.toArray();
  const before = sheet(close).callsOf('drawImage')[0].slice(1, 5).map((v) => v / 1024);
  const bytes = far.stats().textureBytes;
  await draw(close, 900);
  assert.equal(frames, 1, 'a frame is asked for');
  assert.equal(released, 1, 'the card lets the smaller one go');
  assert.ok(close.object.material.map === map && far.object.material.map === map);
  assert.equal(sheet(far).height, 2048);
  assert.ok(far.stats().textureBytes > bytes * 10);
  near(sheet(close).callsOf('drawImage')[0].slice(1, 5).map((v) => v / 4000), before, 'the same part of the picture');
  near(close.object.scale.toArray(), quad, 'the same quad');
  close.dispose();
  far.dispose();
});

test('a sharper picture that does not come leaves the one there is, and is asked for again when the link was to blame', async () => {
  const id = freshId();
  net.serve(`/media/${id}`, 'offline');
  const card = createStandee(look({ image: id }), person('Аня'), fakeBitmap(768, 1024), env());
  await draw(card, 900);
  await draw(card, 900);
  assert.deepEqual([sheet(card).height, net.count(`/media/${id}`)], [512, 1], 'not with every frame');
  net.serve(`/media/${id}`, fakeBitmap(3000, 4000));
  mock.timers.tick(10_000);
  await draw(card, 900);
  assert.equal(sheet(card).height, 2048);
  // one that comes after the last card is gone changes nothing
  const late = freshId();
  net.serve(`/media/${late}`, fakeBitmap(3000, 4000));
  const gone = createStandee(look({ image: late }), person('Аня'), fakeBitmap(768, 1024), env());
  net.hold();
  await draw(gone, 900);
  const map = gone.object.material.map;
  gone.dispose();
  mock.timers.tick(30_000);
  net.release();
  await settle();
  assert.equal(map.image.height, 512);
  card.dispose();
});

test('a card is dimmed at dusk and at night, because nothing else darkens an unlit picture', () => {
  const dim = (lighting) => {
    const card = createStandee(look(), person('Аня'), null, env({ lighting }));
    const { r, g, b } = card.object.material.color;
    card.dispose();
    return [r, g, b];
  };
  near(dim('day'), [1, 1, 1]);
  near(dim('dusk'), [0.94, 0.94, 0.94]);
  near(dim('night'), [0.8, 0.8, 0.8]);
});

test('a faded standee keeps its outline: the alpha test follows the opacity', () => {
  const card = createStandee(look(), person('Аня'), null, env());
  const m = card.object.material;
  card.setSkin({ opacity: 0.45, tint: new THREE.Color(1, 0, 0), tintAmount: 0 });
  assert.equal(m.transparent, true);
  assert.equal(m.depthWrite, false);
  assert.ok(Math.abs(m.opacity - 0.45) < 1e-9);
  assert.ok(Math.abs(m.alphaTest - 0.225) < 1e-9);
  assert.equal(m.alphaToCoverage, false);
  card.setSkin({ opacity: 1, tint: new THREE.Color(1, 0, 0), tintAmount: 0 });
  assert.equal(m.transparent, false);
  assert.equal(m.depthWrite, true);
  assert.equal(m.alphaTest, 0.5);
  assert.equal(m.alphaToCoverage, true);
  card.setQuality(false);
  card.dispose();
});
