// The picture of a map on its way to the server: the picture as it is and a smaller copy for the players.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { LIMITS } from '../../shared/limits.ts';
import { assetOf, uploadMap } from './picture-file.ts';

const real = { bitmap: globalThis.createImageBitmap, document: globalThis.document, fetch: globalThis.fetch };
afterEach(() => {
  globalThis.createImageBitmap = real.bitmap;
  globalThis.document = real.document;
  globalThis.fetch = real.fetch;
});

/** The first bytes of a PNG: enough for its size. */
function png(w, h, more = '') {
  const b = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return Buffer.concat([b, Buffer.from(more)]);
}

/** A browser that draws pictures no larger than `most` on a side, and a server that takes them all. */
function setup({ most = Infinity, refuse = () => null } = {}) {
  const sent = [];
  globalThis.createImageBitmap = async (file) => {
    const b = Buffer.from(await file.arrayBuffer());
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), close() {} };
  };
  globalThis.document = { createElement: () => {
    const canvas = { getContext: () => (canvas.width > most ? null : { drawImage() {} }), toBlob: (done) => done(new Blob([png(canvas.width, canvas.height)], { type: 'image/png' })) };
    return canvas;
  } };
  const table = { async upload(file, kind, side) {
    const bytes = Buffer.from(await file.arrayBuffer());
    sent.push({ name: file.name, side, w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20), bytes });
    return refuse(sent.length) ?? { ok: true, id: `${String(sent.length).repeat(20)}.png` };
  } };
  return { sent, table };
}
const BIG = png(8000, 5000, 'drawn by hand');

test('a large picture goes as it is, after a copy of 4096 pixels at most', async () => {
  const { sent, table } = setup();
  const up = await uploadMap(table, new File([BIG], 'yard.png'));
  assert.deepEqual(sent.map(({ bytes: _, ...s }) => s), [{ name: 'yard-4096.png', side: Infinity, w: 4096, h: 2560 }, { name: 'yard.png', side: Infinity, w: 8000, h: 5000 }]);
  assert.deepEqual(sent[1].bytes, BIG);
  const { note, ...map } = up.map;
  assert.deepEqual(map, { id: `${'2'.repeat(20)}.png`, small: `${'1'.repeat(20)}.png`, size: { w: 8000, h: 5000 } });
  assert.match(note, /8000 × 5000.*до 4096, исходная остаётся/);
});

test('a picture any page can show goes like any other, without a word', async () => {
  const { sent, table } = setup();
  const up = await uploadMap(table, new File([png(4096, 4096)], 'yard.png'));
  assert.deepEqual([up.map.small, up.map.note, sent.length, sent[0].side], [null, '', 1, LIMITS.imageSide.gm]);
});

test('a browser that cannot make the copy sends the picture alone and says so', async () => {
  const { sent, table } = setup({ most: 100 });
  const up = await uploadMap(table, new File([BIG], 'yard.png'));
  assert.deepEqual(sent.map((s) => s.name), ['yard.png']);
  assert.equal(up.map.small, null);
  assert.match(up.map.note, /не смог сделать уменьшенную копию/);
});

test('a picture the server would not keep goes as its copy alone; without a copy either it is refused in words', async () => {
  const wide = png(LIMITS.mapSide + 8, 4000);
  const heavy = Buffer.concat([BIG, Buffer.alloc(LIMITS.upload.gm.image)]);
  for (const bytes of [wide, heavy]) {
    const { sent, table } = setup();
    const up = await uploadMap(table, new File([bytes], 'yard.png'));
    assert.deepEqual([sent.length, sent[0].w, up.map.small], [1, 4096, null]);
    assert.match(up.map.note, /слишком большая, на карту легла/);
    const bad = setup({ most: 100 });
    const no = await uploadMap(bad.table, new File([bytes], 'yard.png'));
    assert.deepEqual([no.ok, bad.sent.length], [false, 0]);
    assert.match(no.error, /Уменьшите её до 4096/);
  }
});

test('what a photo says of itself does not go along', async () => {
  const { sent, table } = setup();
  const up = await uploadMap(table, new File([png(8000, 5000, 'eXIf here is my house')], 'yard.png'));
  assert.deepEqual(up.map.size, { w: 8000, h: 5000 });
  assert.equal(sent.some((s) => s.bytes.includes('my house')), false);
});

test('a refused copy or picture is the answer, and no picture goes after a refused copy', async () => {
  const no = { ok: false, error: 'Нет связи с сервером.' };
  for (const at of [1, 2]) {
    const { sent, table } = setup({ refuse: (n) => (n === at ? no : null) });
    assert.deepEqual(await uploadMap(table, new File([BIG], 'yard.png')), no);
    assert.equal(sent.length, at);
  }
});

test('the picture of a map taken for something else is made smaller first; a small one is named as it is', async () => {
  const { sent, table } = setup();
  globalThis.fetch = async () => new Response(BIG);
  const of = { id: `${'a'.repeat(20)}.png`, scene: null, name: 'yard.png', url: '/media/a', bytes: 1, at: 0, uses: [] };
  assert.equal((await assetOf(table, { ...of, w: 8000, h: 5000 })).ok, true);
  assert.equal(sent[0].side, LIMITS.imageSide.gm);
  assert.deepEqual(await assetOf(table, { ...of, w: 800, h: 500 }), { ok: true, id: of.id });
  assert.equal(sent.length, 1);
  // for a map it is taken whole again, with a copy
  const up = await uploadMap(table, { ...of, w: 8000, h: 5000 });
  assert.deepEqual([up.map.small !== null, up.map.size], [true, { w: 8000, h: 5000 }]);
});
