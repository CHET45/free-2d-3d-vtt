// The pictures of the floors on the flat page: where they lie, when they load and when they are let go.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEFT_MS } from '../engine/floors/left.ts';
import { listenLoads } from '../engine/loading/track.ts';
import { wholeCopy } from '../shared/map2d.ts';
import { drawGrid } from './grid.ts';
import { createPictures, createSource, drawPicture } from './pictures.ts';
import { createPortraits } from './tokens/portraits.ts';
import { toScreen } from './view.ts';

const SCREEN = { w: 1280, h: 720 };

/** A layer that notes where the picture and the lines land. */
function layer() {
  const drawn = [];
  const lines = [];
  return { drawn, lines, fillRect() {}, beginPath() {}, stroke() {}, lineTo() {}, moveTo: (x, y) => lines.push([x, y]), drawImage: (...a) => drawn.push(a) };
}
/** The copy as `prepareImage` (engine/table/ui/image.ts) sizes it. */
const copyOf = ({ w, h }, side = 4096) => ({ w: Math.max(1, Math.round((w * side) / Math.max(w, h))), h: Math.max(1, Math.round((h * side) / Math.max(w, h))) });

test('a cell, a wall and a place drawn on the picture are at the same spot of the screen on its copy', () => {
  // the drawing has its own cells of 100 pixels: the copy must keep every one of them under the grid of the map
  for (const of of [{ w: 8000, h: 8000 }, { w: 8001, h: 5003 }, { w: 5003, h: 15_999 }, { w: 12_000, h: 4097 }, { w: 4097, h: 4096 }]) {
    const less = copyOf(of);
    assert.ok(wholeCopy(of, less), JSON.stringify({ of, less }));
    const cell = 1.5;
    const map = { w: (of.w / 100) * cell, h: (of.h / 100) * cell };
    for (const view of [{ x: map.w / 2, z: map.h / 2, scale: 20 }, { x: 10.3, z: 7.7, scale: 93.7 }]) {
      const f = { map, view, screen: SCREEN, moving: false, dpr: 1, pad: 0, edge: 0, toScreen: (x, z) => toScreen(view, SCREEN, x, z) };
      const spots = [of, less].map((size) => {
        const g = layer();
        const picture = { complete: true, naturalWidth: size.w, naturalHeight: size.h };
        drawPicture(g, f, picture);
        const [[img, x, y, w, h]] = g.drawn;
        assert.equal(img, picture);
        // where a pixel of the original (and what the shrinking made of it) comes out on the screen
        return (px, py) => [x + ((px * size.w) / of.w / size.w) * w, y + ((py * size.h) / of.h / size.h) * h];
      });
      for (const [px, py] of [[0, 0], [100, 100], [1700, 2300], [of.w, of.h], [333.3, 41.7]]) {
        const [a, b] = spots.map((at) => at(px, py));
        const metres = f.toScreen((px / 100) * cell, (py / 100) * cell);
        for (const i of [0, 1]) {
          assert.ok(Math.abs(a[i] - b[i]) < 1e-6, 'the copy and the picture');
          assert.ok(Math.abs(b[i] - metres[i]) < 1e-6, 'the copy and the metres of walls, doors, places and the fog');
        }
      }
      const g = layer();
      drawGrid(g, f, { step: cell, offset: [0, 0] }, map);
      const column = Math.ceil(Math.max(0, view.x - SCREEN.w / 2 / view.scale) / cell);
      assert.ok(Math.abs(g.lines[0][0] - spots[1](column * 100, 0)[0]) <= 1, 'a line of the grid is on the line of the drawing');
    }
  }
});

test('at every scale of the screen a line of the grid is whole device pixels', () => {
  const map = { w: 40, h: 30 };
  for (const dpr of [1, 1.25, 1.5, 1.75, 2]) {
    const view = { x: 12.34, z: 9.87, scale: 47.3 };
    const g = layer();
    drawGrid(g, { map, view, screen: SCREEN, moving: false, dpr, pad: 0, edge: 0, toScreen: (x, z) => toScreen(view, SCREEN, x, z) }, { step: 1.5, offset: [0, 0] }, map);
    const wide = g.lineWidth * dpr;
    assert.ok(Math.abs(wide - Math.round(wide)) < 1e-9 && wide >= 1, `${dpr}: ${wide}`);
    const left = g.lines[0][0] * dpr - wide / 2;
    assert.ok(Math.abs(left - Math.round(left)) < 1e-6, `${dpr}: a line begins at ${left}`);
  }
});

test('a picture of other proportions is no copy, nor is one as large', () => {
  const of = { w: 8000, h: 5000 };
  assert.equal(wholeCopy(of, { w: 4096, h: 2560 }), true);
  assert.equal(wholeCopy(of, { w: 4096, h: 2561 }), true);
  for (const bad of [{ w: 4096, h: 2563 }, { w: 2560, h: 4096 }, { w: 4096, h: 4096 }, of]) assert.equal(wholeCopy(of, bad), false);
});

test('the copy of a map of 8000 × 8000 takes no more than 64 MB unpacked', () => {
  const { w, h } = copyOf({ w: 8000, h: 8000 });
  assert.equal((w * h * 4) / 2 ** 20, 64);
});

test('a phone draws the copy, one made while the page is open too, and the picture itself once the copy is gone', () => {
  let floor = { image: 'map', small: 'less' };
  const phone = createSource(true, () => floor);
  assert.equal(phone.now(), 'less');
  assert.equal(phone.lost('less'), true);
  assert.equal(phone.now(), 'map');
  assert.equal(phone.lost('map'), false, 'there is nothing else to show');
  phone.have('map', 'anew');
  assert.equal(phone.now(), 'anew');
  floor = { image: 'up' };
  assert.equal(phone.now(), 'up');
  phone.have('up', 'up-less');
  assert.equal(phone.now(), 'up-less');
  const desk = createSource(false, () => floor);
  desk.have('up', 'up-less');
  assert.equal(desk.now(), 'up', 'a computer draws the picture as it was made');
});

test('a copy that does not load any more is asked for as the whole picture, without a word', (t) => {
  const real = globalThis.Image;
  t.after(() => (globalThis.Image = real));
  class FakeImage {
    listeners = {};
    addEventListener(e, fn) { this.listeners[e] = fn; }
    removeAttribute(name) { delete this[name]; }
  }
  globalThis.Image = FakeImage;
  let floor = { image: 'map' };
  const source = createSource(true, () => floor);
  const log = [];
  const p = createPictures(source.now, new FakeImage(), { loaded: () => log.push('draw'), failed: () => log.push('failed'), lost: source.lost });
  floor = { image: 'up', small: 'up-less' };
  p.now().listeners.error();
  assert.deepEqual(log, ['draw']);
  assert.equal(p.now().src, 'up');
  p.now().listeners.error();
  assert.deepEqual(log, ['draw', 'failed']);
});

test('the picture of a floor left is let go after a while and loaded anew; the one looked at stays', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const real = globalThis.Image;
  t.after(() => (globalThis.Image = real));
  const made = [];
  class FakeImage {
    listeners = {};
    constructor() { made.push(this); }
    addEventListener(e, fn) { this.listeners[e] = fn; }
    removeAttribute(name) { delete this[name]; }
  }
  globalThis.Image = FakeImage;
  let floor = 'ground';
  let failed = 0;
  const first = Object.assign(new FakeImage(), { src: floor });
  const p = createPictures(() => floor, first, { loaded() {}, failed: () => failed++ });
  const go = (to) => {
    floor = to;
    p.looked();
    return p.now();
  };
  assert.equal(p.now(), first);
  const up = go('up');
  assert.equal(up.src, 'up');
  t.mock.timers.tick(LEFT_MS - 1);
  assert.equal(go('ground'), first, 'a glance and back');
  t.mock.timers.tick(LEFT_MS * 2);
  assert.equal(up.src, undefined, 'the browser is told to drop it');
  assert.equal(first.src, 'ground');
  const again = go('up');
  assert.notEqual(again, up);
  t.mock.timers.tick(LEFT_MS);
  assert.equal(first.src, undefined, 'the map itself too, once its floor is left');
  // one that failed is asked for again; one let go on its way is no failure
  again.listeners.error();
  assert.equal(failed, 1);
  assert.notEqual(p.now(), again);
  up.listeners.error();
  assert.equal(failed, 1);
});

test('while the page loads, the picture of the floor it opens on and the portraits on it are waited for', async (t) => {
  const real = globalThis.Image;
  const made = [];
  globalThis.Image = class extends EventTarget {
    constructor() {
      super();
      made.push(this);
    }
  };
  const loads = [];
  const stop = listenLoads((p) => loads.push(p));
  t.after(() => {
    stop();
    globalThis.Image = real;
  });
  let floor = '/scene/ground.webp';
  const pictures = createPictures(() => floor, new Image(), { loaded() {}, failed() {} });
  pictures.now();
  assert.equal(loads.length, 0, 'the first picture is the page\'s own to wait for');
  floor = '/scene/upper.webp';
  pictures.now();
  pictures.now();
  assert.equal(loads.length, 1);
  const portrait = createPortraits(() => {});
  portrait('/media/a.webp');
  portrait('/media/a.webp');
  assert.equal(loads.length, 2);
  made[1].dispatchEvent(new Event('load'));
  made[2].dispatchEvent(new Event('error'));
  await Promise.all(loads);
});
