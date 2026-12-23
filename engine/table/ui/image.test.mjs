// A picture made ready for upload: scaled down, never up, re-encoded (which drops its metadata). The browser's
// decoder and canvas are stand-ins that record what they were asked to do.

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { prepareImage } from './image.ts';

let browser;

beforeEach(() => {
  browser = {
    /** What toBlob hands back for a type: the type it really encoded, or null. */
    encodes: (type) => type,
    /** Throws for the orientation option, as browsers did before it was added. */
    oldDecoder: false,
    broken: false,
    decodes: [],
    canvases: [],
    bitmaps: [],
  };
  globalThis.createImageBitmap = async (file, options) => {
    browser.decodes.push(options);
    if (options && browser.oldDecoder) throw new TypeError("The provided value 'from-image' is not a valid enum value");
    if (browser.broken) throw new DOMException('The source image could not be decoded.', 'InvalidStateError');
    const bitmap = { width: file.w, height: file.h, closed: false, close() { this.closed = true; } };
    browser.bitmaps.push(bitmap);
    return bitmap;
  };
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const canvas = {
        width: 0,
        height: 0,
        drawn: [],
        context: { imageSmoothingEnabled: false, imageSmoothingQuality: 'low', drawImage: (...args) => canvas.drawn.push(args) },
        getContext: (kind) => (kind === '2d' ? canvas.context : null),
        toBlob(done, type, quality) {
          canvas.asked = [...(canvas.asked ?? []), [type, quality]];
          const made = browser.encodes(type);
          setImmediate(() => done(made ? Object.assign(new Blob(['x'], { type: made }), { from: type }) : null));
        },
      };
      browser.canvases.push(canvas);
      return canvas;
    },
  };
});

/** A file whose decoded size is w x h. */
const picture = (w, h) => Object.assign(new Blob(['raw'], { type: 'image/jpeg' }), { w, h });

test('a large picture is scaled so that its longer side is the maximum, the aspect kept', async () => {
  const wide = await prepareImage(picture(4000, 3000), 512);
  let canvas = browser.canvases[0];
  assert.deepEqual([canvas.width, canvas.height], [512, 384]);
  assert.deepEqual(canvas.drawn[0].slice(1), [0, 0, 512, 384]);
  assert.equal(wide.ext, 'webp');

  await prepareImage(picture(1000, 3000), 1024);
  canvas = browser.canvases[1];
  assert.deepEqual([canvas.width, canvas.height], [341, 1024]);
});

test('a small picture keeps its size', async () => {
  await prepareImage(picture(300, 200), 1024);
  const canvas = browser.canvases[0];
  assert.deepEqual([canvas.width, canvas.height], [300, 200]);
});

test('drawn with smooth scaling and encoded as WebP at 0.86', async () => {
  const out = await prepareImage(picture(2000, 2000), 512);
  const canvas = browser.canvases[0];
  assert.equal(canvas.context.imageSmoothingEnabled, true);
  assert.equal(canvas.context.imageSmoothingQuality, 'high');
  assert.deepEqual(canvas.asked, [['image/webp', 0.86]]);
  assert.equal(out.blob.type, 'image/webp');
  assert.equal(out.ext, 'webp');
});

test('a browser that cannot encode WebP gives PNG', async () => {
  browser.encodes = () => 'image/png';
  const out = await prepareImage(picture(800, 600), 512);
  assert.equal(out.ext, 'png');
  assert.equal(out.blob.type, 'image/png');

  browser.encodes = (type) => (type === 'image/png' ? 'image/png' : null);
  const second = await prepareImage(picture(800, 600), 512);
  assert.equal(second.ext, 'png');
  assert.deepEqual(browser.canvases[1].asked, [['image/webp', 0.86], ['image/png', undefined]]);
});

test('the picture is turned as its camera saved it; an older browser decodes it without that option', async () => {
  await prepareImage(picture(10, 10), 512);
  assert.deepEqual(browser.decodes, [{ imageOrientation: 'from-image' }]);
  browser.oldDecoder = true;
  browser.decodes = [];
  await prepareImage(picture(10, 10), 512);
  assert.deepEqual(browser.decodes, [{ imageOrientation: 'from-image' }, undefined]);
});

test('a file that is not a readable picture is refused and nothing is drawn', async () => {
  browser.broken = true;
  await assert.rejects(prepareImage(picture(10, 10), 512));
  assert.equal(browser.canvases.length, 0);
});

test('the decoded picture is released, also when it cannot be encoded', async () => {
  await prepareImage(picture(64, 64), 512);
  browser.encodes = () => null;
  await assert.rejects(prepareImage(picture(64, 64), 512));
  assert.deepEqual(browser.bitmaps.map((b) => b.closed), [true, true]);
});
