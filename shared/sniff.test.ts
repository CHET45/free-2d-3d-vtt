import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Issue, Result } from './issue.ts';
import { glbJsonRange, sniffImage, sniffKind, sniffSound } from './sniff.ts';

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n: number) => [(n >>> 8) & 255, n & 255];
const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const le24 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];
const le16 = (n: number) => [n & 255, (n >>> 8) & 255];
const bytes = (...parts: number[][]) => new Uint8Array(parts.flat());

function accepted<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(`refused: ${JSON.stringify(r.issues)}`);
  return r.value;
}

function refused<T>(r: Result<T>): Issue {
  if (r.ok) assert.fail(`accepted: ${JSON.stringify(r.value)}`);
  assert.equal(r.issues.length, 1);
  assert.equal(r.issues[0].level, 'error');
  assert.equal(r.issues[0].path, '');
  assert.ok(r.issues[0].msg.length > 0);
  return r.issues[0];
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** A PNG up to and including its header chunk: all the sniffer reads. */
function png(w: number, h: number): Uint8Array {
  return bytes(PNG_SIGNATURE, be32(13), ascii('IHDR'), be32(w), be32(h), [8, 6, 0, 0, 0], [0, 0, 0, 0], be32(0), ascii('IEND'), [0xae, 0x42, 0x60, 0x82]);
}

function segment(marker: number, payload: number[]): number[] {
  return [0xff, marker, ...be16(payload.length + 2), ...payload];
}

/** A JPEG whose frame header comes after `appBytes` of application segments (an ICC profile is split this way). */
function jpeg(w: number, h: number, o: { appBytes?: number; sof?: number; fill?: boolean; exif?: number[] } = {}): Uint8Array {
  const parts: number[][] = [[0xff, 0xd8], segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])];
  if (o.exif) parts.push(segment(0xe1, o.exif));
  let left = o.appBytes ?? 0;
  while (left > 0) {
    const n = Math.min(left, 65533);
    parts.push(segment(0xe2, new Array<number>(n).fill(0x41)));
    left -= n;
  }
  parts.push(segment(0xdb, new Array<number>(65).fill(1)));
  parts.push(segment(0xc4, new Array<number>(20).fill(0)));
  if (o.fill) parts.push([0xff, 0xff, 0xff]);
  parts.push(segment(o.sof ?? 0xc0, [8, ...be16(h), ...be16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]));
  parts.push(segment(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]), [0x12, 0x34], [0xff, 0xd9]);
  return bytes(...parts);
}

function riff(chunk: string, payload: number[]): Uint8Array {
  const body = [...ascii('WEBP'), ...ascii(chunk), ...le32(payload.length), ...payload];
  return bytes(ascii('RIFF'), le32(body.length), body);
}

const webpLossy = (w: number, h: number) => riff('VP8 ', [0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, ...le16(w), ...le16(h), 0, 0, 0, 0]);
function webpLossless(w: number, h: number): Uint8Array {
  const bits = (w - 1) | ((h - 1) << 14);
  return riff('VP8L', [0x2f, ...le32(bits >>> 0), 0, 0, 0]);
}
const webpExtended = (w: number, h: number) => riff('VP8X', [0x10, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);

function glb(json: string, o: { version?: number; length?: number; type?: string; bin?: number } = {}): Uint8Array {
  const text = ascii(json);
  while (text.length % 4 !== 0) text.push(0x20);
  const bin = o.bin ? [...le32(o.bin), ...ascii('BIN\u{0}'), ...new Array<number>(o.bin).fill(0)] : [];
  const total = 12 + 8 + text.length + bin.length;
  return bytes(ascii('glTF'), le32(o.version ?? 2), le32(o.length ?? total), le32(text.length), ascii(o.type ?? 'JSON'), text, bin);
}

test('sniffKind tells the four file kinds apart by their first bytes', () => {
  assert.equal(sniffKind(png(1, 1)), 'png');
  assert.equal(sniffKind(jpeg(1, 1)), 'jpg');
  assert.equal(sniffKind(webpLossy(1, 1)), 'webp');
  assert.equal(sniffKind(glb('{}')), 'glb');
  assert.equal(sniffKind(png(1, 1).subarray(0, 12)), 'png');
  for (const head of [
    bytes(ascii('GIF89a'), [1, 0, 1, 0, 0, 0]), bytes(ascii('<!DOCTYPE html>')), bytes(ascii('<svg xmlns="http')), bytes(ascii('{"asset": 1}')),
    bytes(PNG_SIGNATURE.slice(0, 7)), bytes([0xff, 0xd8]), bytes(ascii('RIFF'), le32(4), ascii('WAVE')), bytes(ascii('glT')), new Uint8Array(0),
  ]) {
    assert.equal(sniffKind(head), null, String(head.subarray(0, 12)));
  }
});

test('a PNG gives its size from the header chunk', () => {
  assert.deepEqual(accepted(sniffImage(png(512, 300), 2048)), { kind: 'image', ext: 'png', w: 512, h: 300 });
  assert.deepEqual(accepted(sniffImage(png(2048, 1), 2048)), { kind: 'image', ext: 'png', w: 2048, h: 1 });
});

test('a JPEG walks its markers to the first frame header, however far it is', () => {
  assert.deepEqual(accepted(sniffImage(jpeg(640, 480), 4096)), { kind: 'image', ext: 'jpg', w: 640, h: 480 });
  const far = jpeg(1200, 900, { appBytes: 2_100_000 });
  assert.ok(far.length > 2_000_000);
  assert.deepEqual(accepted(sniffImage(far, 4096)), { kind: 'image', ext: 'jpg', w: 1200, h: 900 });
  assert.deepEqual(accepted(sniffImage(jpeg(100, 50, { sof: 0xc2 }), 4096)), { kind: 'image', ext: 'jpg', w: 100, h: 50 });
  assert.deepEqual(accepted(sniffImage(jpeg(30, 20, { fill: true }), 4096)), { kind: 'image', ext: 'jpg', w: 30, h: 20 });
});

test('the three kinds of WebP give their size', () => {
  assert.deepEqual(accepted(sniffImage(webpLossy(800, 600), 4096)), { kind: 'image', ext: 'webp', w: 800, h: 600 });
  assert.deepEqual(accepted(sniffImage(webpLossless(1024, 16383), 16383)), { kind: 'image', ext: 'webp', w: 1024, h: 16383 });
  assert.deepEqual(accepted(sniffImage(webpExtended(3000, 2), 4096)), { kind: 'image', ext: 'webp', w: 3000, h: 2 });
});

test('a picture wider or taller than allowed is refused as out of range', () => {
  for (const big of [png(2049, 10), jpeg(10, 2049), webpLossy(2049, 1), webpLossless(1, 2049), webpExtended(5000, 5000)]) {
    const issue = refused(sniffImage(big, 2048));
    assert.equal(issue.code, 'range');
    assert.match(issue.msg, /2048/);
  }
});

test('what is not a PNG, JPEG or WebP, or whose size cannot be read, is refused', () => {
  const cases: Uint8Array[] = [
    bytes(ascii('GIF89a'), [1, 0, 1, 0, 0, 0, 0, 0, 0, 0]),
    bytes(ascii('<!DOCTYPE html><html><body></body></html>')),
    bytes(ascii('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>')),
    glb('{}'),
    new Uint8Array(0),
    // cut off before the size
    png(10, 10).subarray(0, 20),
    bytes(PNG_SIGNATURE, be32(13), ascii('IDAT'), be32(10), be32(10)),
    jpeg(10, 10).subarray(0, 30),
    // a frame that never starts
    bytes([0xff, 0xd8], segment(0xe0, [1, 2, 3]), segment(0xda, [1, 0]), [0xff, 0xd9]),
    // a segment that claims to run past the end
    bytes([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0, 0]),
    // a byte where a marker must stand
    bytes([0xff, 0xd8, 0x00, 0xe0, 0, 4, 0, 0]),
    riff('VP8Y', new Array<number>(20).fill(0)),
    riff('VP8 ', [0x30, 0x01, 0x00, 0x11, 0x22, 0x33, ...le16(10), ...le16(10)]),
    riff('VP8L', [0x2e, 0, 0, 0, 0]),
    webpLossy(10, 10).subarray(0, 25),
    png(0, 10),
    jpeg(10, 0),
  ];
  for (const b of cases) refused(sniffImage(b, 4096));
});

test('the header of a GLB: magic, version 2, the length of the file, a JSON chunk within the cap', () => {
  const file = glb('{"asset":{"version":"2.0"}}', { bin: 16 });
  assert.deepEqual(accepted(glbJsonRange(file.subarray(0, 20), file.length, 1000)), { start: 20, length: 28 });
  assert.equal(new TextDecoder().decode(file.subarray(20, 48)).trim(), '{"asset":{"version":"2.0"}}');
  assert.equal(refused(glbJsonRange(file.subarray(0, 19), file.length, 1000)).code, 'format');
  assert.equal(refused(glbJsonRange(png(1, 1).subarray(0, 20), file.length, 1000)).code, 'format');
  const v1 = glb('{}', { version: 1 });
  assert.equal(refused(glbJsonRange(v1, v1.length, 1000)).code, 'version');
  assert.equal(refused(glbJsonRange(file.subarray(0, 20), file.length + 1, 1000)).code, 'size');
  const lying = glb('{}', { length: 99 });
  assert.equal(refused(glbJsonRange(lying, lying.length, 1000)).code, 'size');
  const binFirst = glb('{}', { type: 'BIN\u{0}' });
  assert.equal(refused(glbJsonRange(binFirst, binFirst.length, 1000)).code, 'format');
  assert.equal(refused(glbJsonRange(file.subarray(0, 20), file.length, 27)).code, 'size');
  // a JSON chunk longer than the file
  const cut = bytes(ascii('glTF'), le32(2), le32(24), le32(400), ascii('JSON'), [0x7b, 0x7d, 0x20, 0x20]);
  assert.equal(refused(glbJsonRange(cut, cut.length, 1000)).code, 'format');
  const empty = bytes(ascii('glTF'), le32(2), le32(20), le32(0), ascii('JSON'));
  assert.equal(refused(glbJsonRange(empty, empty.length, 1000)).code, 'format');
});

test('the sniffers never throw, whatever the bytes', () => {
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) >>> 0;
    return seed / 2 ** 32;
  };
  const starts = [png(10, 10), jpeg(10, 10), webpLossy(10, 10), webpLossless(10, 10), webpExtended(10, 10), glb('{}')];
  for (let n = 0; n < 3000; n++) {
    const base = starts[n % starts.length];
    const b = base.slice(0, Math.floor(rnd() * (base.length + 1)));
    for (let k = Math.floor(rnd() * 4); k > 0 && b.length > 0; k--) b[Math.floor(rnd() * b.length)] = Math.floor(rnd() * 256);
    sniffKind(b);
    const r = sniffImage(b, 4096);
    if (r.ok) assert.ok(r.value.w >= 1 && r.value.h >= 1 && r.value.w <= 4096 && r.value.h <= 4096);
    glbJsonRange(b, b.length, 1000);
  }
});

test('a sound is known by its first bytes; a picture is none', () => {
  assert.equal(sniffSound(bytes(ascii('ID3'), [4, 0, 0, 0, 0, 0, 0])), 'mp3');
  for (const second of [0xfb, 0xfa, 0xf3, 0xe3]) assert.equal(sniffSound(bytes([0xff, second, 0x90, 0x64])), 'mp3', String(second));
  assert.equal(sniffSound(bytes(ascii('OggS'), [0, 2])), 'ogg');
  assert.equal(sniffSound(bytes([0, 0, 0, 32], ascii('ftypM4A '))), 'm4a');
  assert.equal(sniffSound(bytes([0, 0, 0, 32], ascii('ftypavif'))), null);
  // AAC frames, a JPEG, a BOM
  for (const head of [[0xff, 0xf1, 0x50, 0x80], [0xff, 0xd8, 0xff, 0xe0], [0xff, 0xfe, 0x41, 0x00], [], [0xff]]) assert.equal(sniffSound(bytes(head)), null, head.join(' '));
  assert.equal(sniffKind(bytes(ascii('ID3'), [4, 0, 0, 0, 0, 0, 0, 0, 0])), null, 'and a sound is no picture');
});

/** An EXIF block with the camera's make and, after it, how the picture lies. */
function exif(orientation: number, little: boolean): number[] {
  const u16 = little ? le16 : be16;
  const u32 = little ? le32 : be32;
  return [...ascii('Exif'), 0, 0, ...ascii(little ? 'II' : 'MM'), ...u16(42), ...u32(8), ...u16(2),
    ...u16(0x010f), ...u16(2), ...u32(2), 0x41, 0, 0, 0, ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0, ...u32(0)];
}

test('a photo the camera held on its side is as wide as a browser draws it', () => {
  for (const little of [true, false]) {
    for (let o = 1; o <= 8; o++) {
      const { w, h } = accepted(sniffImage(jpeg(640, 480, { exif: exif(o, little) }), 4096)) as { w: number; h: number };
      assert.deepEqual([w, h], o >= 5 ? [480, 640] : [640, 480], `orientation ${o}`);
    }
  }
  // cut off, of no known order or pointing past its end: the sides as they lie
  const whole = exif(6, true);
  for (const bad of [whole.slice(0, 30), whole.map((v, i) => (i === 6 ? 0x58 : v)), whole.map((v, i) => (i === 10 ? 0xff : v))]) {
    assert.deepEqual(accepted(sniffImage(jpeg(640, 480, { exif: bad }), 4096)), { kind: 'image', ext: 'jpg', w: 640, h: 480 });
  }
});
