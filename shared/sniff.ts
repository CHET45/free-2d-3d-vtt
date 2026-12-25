// What a file is, read from its bytes. Pure, so a page can check a file before it asks to upload it.

import type { IssueCode, Result } from './issue.ts';
import { t } from './i18n.ts';

export type ImageInfo = { kind: 'image'; ext: 'png' | 'jpg' | 'webp'; w: number; h: number };

const codes = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const RIFF = codes('RIFF');
const WEBP = codes('WEBP');
const GLTF = codes('glTF');
const IHDR = codes('IHDR');
const JSON_CHUNK = codes('JSON');

const OGG = codes('OggS');
const ID3 = codes('ID3');
const FTYP = codes('ftyp');
/** The brands of an MPEG-4 file with nothing but sound in it, or that players open as such. */
const M4A_BRANDS = ['M4A ', 'M4B ', 'mp42', 'mp41', 'isom', 'iso2', 'iso5', 'iso6', 'dash'].map(codes);

const has = (b: Uint8Array, at: number, signature: readonly number[]) =>
  b.length >= at + signature.length && signature.every((x, i) => b[at + i] === x);

function refused<T>(code: IssueCode, msg: string): Result<T> {
  return { ok: false, issues: [{ path: '', code, msg, level: 'error' }] };
}

/** From the first 12 bytes: PNG signature, JPEG SOI, RIFF…WEBP, 'glTF'. */
export function sniffKind(head: Uint8Array): 'png' | 'jpg' | 'webp' | 'glb' | null {
  if (has(head, 0, PNG)) return 'png';
  if (has(head, 0, JPEG)) return 'jpg';
  if (has(head, 0, RIFF) && has(head, 8, WEBP)) return 'webp';
  if (has(head, 0, GLTF)) return 'glb';
  return null;
}

/** From the first 12 bytes: MP3 (an ID3 tag or a frame of layer III), Ogg, MPEG-4 audio. What is inside no one checks: a page that cannot play it stays silent. */
export function sniffSound(head: Uint8Array): 'mp3' | 'ogg' | 'm4a' | null {
  if (has(head, 0, OGG)) return 'ogg';
  if (has(head, 0, ID3)) return 'mp3';
  if (has(head, 4, FTYP) && M4A_BRANDS.some((b) => has(head, 8, b))) return 'm4a';
  // eleven bits of sync, then the layer: 01 is III
  return head.length >= 3 && head[0] === 0xff && (head[1] & 0xe6) === 0xe2 ? 'mp3' : null;
}

const be16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const be32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const le16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const le24 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
const le32 = (b: Uint8Array, at: number) => (le24(b, at) | (b[at + 3] << 24)) >>> 0;

/** The header chunk comes first and holds the size. */
function pngSize(b: Uint8Array): [number, number] | null {
  if (b.length < 24 || be32(b, 8) !== 13 || !has(b, 12, IHDR)) return null;
  return [be32(b, 16), be32(b, 20)];
}

/** Frame headers: every SOFn, which leaves out C4 (Huffman tables), C8 (reserved) and CC (arithmetic coding). */
const isFrame = (marker: number) => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/**
 * Whether the EXIF block of a JPEG says the picture lies on its side (orientations 5 to 8): the browser then draws it turned
 * by a quarter, with the sides of the frame header the other way round. `at`..`end`: the payload of an APP1 segment.
 */
function onItsSide(b: Uint8Array, at: number, end: number): boolean {
  // «Exif\0\0», then a TIFF: the byte order, 42, and where the first directory lies from there
  if (end - at < 14 || String.fromCharCode(...b.subarray(at, at + 4)) !== 'Exif' || b[at + 4] !== 0) return false;
  const tiff = at + 6;
  const little = b[tiff] === 0x49;
  if (b[tiff] !== b[tiff + 1] || (!little && b[tiff] !== 0x4d)) return false;
  const u16 = (i: number): number => (i + 2 > end ? 0 : little ? le16(b, i) : be16(b, i));
  const u32 = (i: number): number => (little ? u16(i) + u16(i + 2) * 0x1_0000 : u16(i) * 0x1_0000 + u16(i + 2));
  if (u16(tiff + 2) !== 42) return false;
  const dir = tiff + u32(tiff + 4);
  for (let n = u16(dir), i = dir + 2; n > 0 && i + 12 <= end; n--, i += 12) {
    if (u16(i) === 0x0112) return u16(i + 2) === 3 && u16(i + 8) >= 5 && u16(i + 8) <= 8;
  }
  return false;
}

/** Walks the marker chain to the first frame header, however much metadata stands before it. The sides are as a browser draws them. */
function jpegSize(b: Uint8Array): [number, number] | null {
  let i = 2;
  let turned: boolean | null = null;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    while (b[i] === 0xff) i++;
    if (i >= b.length) return null;
    const marker = b[i++];
    // the end of the picture, or its scan, before any frame header: the size is nowhere
    if (marker === 0xd9 || marker === 0xda || marker === 0x00) return null;
    // markers without a length: restarts, the start of an image, TEM
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) continue;
    if (i + 2 > b.length) return null;
    const length = be16(b, i);
    if (length < 2 || i + length > b.length) return null;
    if (isFrame(marker)) {
      if (length < 7) return null;
      const [w, h] = [be16(b, i + 5), be16(b, i + 3)];
      return turned ? [h, w] : [w, h];
    }
    if (marker === 0xe1 && String.fromCharCode(...b.subarray(i + 2, i + 6)) === 'Exif') turned ??= onItsSide(b, i + 2, i + length);
    i += length;
  }
  return null;
}

/** The first chunk after RIFF…WEBP says which of the three forms the file has. */
function webpSize(b: Uint8Array): [number, number] | null {
  const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
  if (chunk === 'VP8 ') {
    // a key frame: bit 0 of the frame tag clear, then its start code
    if (b.length < 30 || (b[20] & 1) !== 0 || b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return [le16(b, 26) & 0x3fff, le16(b, 28) & 0x3fff];
  }
  if (chunk === 'VP8L') {
    if (b.length < 25 || b[20] !== 0x2f) return null;
    const bits = le32(b, 21);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  if (chunk === 'VP8X') {
    if (b.length < 30) return null;
    return [le24(b, 24) + 1, le24(b, 27) + 1];
  }
  return null;
}

/**
 * The whole file. PNG: IHDR. JPEG: walks the marker chain to the first SOFn. WebP: VP8, VP8L or VP8X header.
 * A picture whose size cannot be read, or whose longer side is over `maxSide`, is an error.
 */
export function sniffImage(bytes: Uint8Array, maxSide: number): Result<ImageInfo> {
  const kind = sniffKind(bytes);
  if (kind === null || kind === 'glb') return refused('format', t('это не картинка PNG, JPEG или WebP'));
  const size = kind === 'png' ? pngSize(bytes) : kind === 'jpg' ? jpegSize(bytes) : webpSize(bytes);
  if (size === null || size[0] < 1 || size[1] < 1) return refused('format', t('размер картинки не читается: файл повреждён или обрезан'));
  const [w, h] = size;
  if (Math.max(w, h) > maxSide) return refused('range', t`картинка ${w}×${h}: длинная сторона больше ${maxSide} пикселей`);
  return { ok: true, value: { kind: 'image', ext: kind, w, h }, warnings: [] };
}

/** First 20 bytes: magic, version 2, declared length equal to `totalBytes`, first chunk is JSON within the cap. */
export function glbJsonRange(head: Uint8Array, totalBytes: number, maxJsonBytes: number): Result<{ start: number; length: number }> {
  if (head.length < 20) return refused('format', t('файл слишком короткий для модели GLB'));
  if (!has(head, 0, GLTF)) return refused('format', t('это не модель GLB'));
  const version = le32(head, 4);
  if (version !== 2) return refused('version', t`модель GLB версии ${version}, нужна версия 2`);
  const declared = le32(head, 8);
  if (declared !== totalBytes) return refused('size', t`в заголовке модели длина ${declared} байт, а размер файла ${totalBytes}`);
  if (!has(head, 16, JSON_CHUNK)) return refused('format', t('первый блок модели не JSON'));
  const length = le32(head, 12);
  if (length === 0 || 20 + length > totalBytes) return refused('format', t('блок JSON модели пуст или выходит за конец файла'));
  if (length > maxJsonBytes) return refused('size', t`блок JSON модели больше ${maxJsonBytes} байт: ${length}`);
  return { ok: true, value: { start: 20, length }, warnings: [] };
}
