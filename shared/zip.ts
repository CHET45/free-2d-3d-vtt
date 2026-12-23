// Zip archives without a library: the character file of the workshop, later the content packs.
// Writes «stored» entries only (media is compressed already); reads stored and deflated ones, so an archive a player
// re-packed with any archiver still opens. Deflate goes through DecompressionStream, which browsers and Node both have.
// No zip64, no encryption, no spanning: such an archive is refused.

import type { Issue, Result } from './issue.ts';

export interface ZipEntry { name: string; bytes: Uint8Array }
export interface ZipLimits {
  /** Files in the archive, folders not counted. */
  entries: number;
  /** All files unpacked, in bytes. */
  bytes: number;
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END_SIZE = 22;
const UTF8_FLAG = 0x800;
const ENC = new TextEncoder();
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const DOS = new TextDecoder('ibm866');

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A name is a relative path of plain segments with forward slashes; anything else could escape a folder. */
export function safeZipName(name: string): boolean {
  if (name.length === 0 || name.length > 255 || name.includes('\\') || name.includes(':')) return false;
  if (/[\u0000-\u001f]/.test(name)) return false;
  return name.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

/** DOS date of the files: 1 January 2020, so the same entries always give the same archive. */
const DOS_TIME = 0;
const DOS_DATE = ((2020 - 1980) << 9) | (1 << 5) | 1;

/**
 * An archive written piece by piece, for one too big to be put together in memory: what `add` and `end` answer goes out
 * in that order.
 */
export function zipWriter(): { add(name: string, bytes: Uint8Array): Uint8Array[]; end(): Uint8Array } {
  const heads: { name: Uint8Array; crc: number; size: number; offset: number }[] = [];
  let length = 0;
  const record = (size: number) => {
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    let at = 0;
    const u16 = (n: number) => { view.setUint16(at, n, true); at += 2; };
    const u32 = (n: number) => { view.setUint32(at, n, true); at += 4; };
    return {
      bytes, u16, u32,
      put(b: Uint8Array) { bytes.set(b, at); at += b.length; },
      common(h: typeof heads[number]) {
        u16(20); u16(UTF8_FLAG); u16(0); u16(DOS_TIME); u16(DOS_DATE);
        u32(h.crc); u32(h.size); u32(h.size); u16(h.name.length); u16(0);
      },
    };
  };
  const tooBig = () => { if (heads.length > 0xfffe || length > 0xfffffffe) throw new Error('Архив слишком большой'); };
  return {
    add(name, bytes) {
      if (!safeZipName(name)) throw new Error('Недопустимое имя файла в архиве: ' + name);
      const head = { name: ENC.encode(name), crc: crc32(bytes), size: bytes.length, offset: length };
      heads.push(head);
      length += 30 + head.name.length + bytes.length;
      tooBig();
      const r = record(30 + head.name.length);
      r.u32(LOCAL); r.common(head); r.put(head.name);
      return [r.bytes, bytes];
    },
    end() {
      const size = heads.reduce((n, h) => n + 46 + h.name.length, 0);
      const centralAt = length;
      length += size;
      tooBig();
      const r = record(size + END_SIZE);
      for (const h of heads) {
        r.u32(CENTRAL); r.u16(20); r.common(h); r.u16(0); r.u16(0); r.u16(0); r.u32(0); r.u32(h.offset);
        r.put(h.name);
      }
      r.u32(END); r.u16(0); r.u16(0); r.u16(heads.length); r.u16(heads.length); r.u32(size); r.u32(centralAt); r.u16(0);
      return r.bytes;
    },
  };
}

export function writeZip(entries: ZipEntry[]): Uint8Array<ArrayBuffer> {
  const zip = zipWriter();
  const parts = entries.flatMap(({ name, bytes }) => zip.add(name, bytes));
  parts.push(zip.end());
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Inflate raw deflate data, stopping as soon as it gives more than `size` bytes. Null: broken or too long. */
async function inflate(data: Uint8Array, size: number): Promise<Uint8Array | null> {
  const out = new Uint8Array(size);
  let at = 0;
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return at === size ? out : null;
      if (at + value.length > size) {
        void reader.cancel().catch(() => {});
        return null;
      }
      out.set(value, at);
      at += value.length;
    }
  } catch {
    return null;
  }
}

function findEnd(view: DataView): number {
  const min = Math.max(0, view.byteLength - END_SIZE - 0xffff);
  for (let at = view.byteLength - END_SIZE; at >= min; at--) {
    if (view.getUint32(at, true) === END && at + END_SIZE + view.getUint16(at + 20, true) === view.byteLength) return at;
  }
  return -1;
}

export async function readZip(bytes: Uint8Array, limits: ZipLimits): Promise<Result<Map<string, Uint8Array>>> {
  const no = (msg: string, path = ''): Result<Map<string, Uint8Array>> =>
    ({ ok: false, issues: [{ path, code: 'format', level: 'error', msg } satisfies Issue] });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length < END_SIZE ? -1 : findEnd(view);
  if (end < 0) return no('это не zip-архив или его конец обрезан');
  const count = view.getUint16(end + 10, true);
  const dirSize = view.getUint32(end + 12, true);
  const dirAt = view.getUint32(end + 16, true);
  if (view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0 || view.getUint16(end + 8, true) !== count) {
    return no('архив из нескольких частей не поддерживается');
  }
  if (count === 0xffff || dirAt === 0xffffffff || dirSize === 0xffffffff) return no('архив формата zip64 не поддерживается');
  if (dirAt + dirSize > end) return no('архив повреждён: оглавление за пределами файла');

  const files = new Map<string, Uint8Array>();
  let total = 0;
  let at = dirAt;
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || view.getUint32(at, true) !== CENTRAL) return no('архив повреждён: неверная запись оглавления');
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLen = view.getUint16(at + 28, true);
    const next = at + 46 + nameLen + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const offset = view.getUint32(at + 42, true);
    if (next > end) return no('архив повреждён: неверная запись оглавления');
    const raw = bytes.subarray(at + 46, at + 46 + nameLen);
    at = next;

    let name: string;
    try {
      // Compress-Archive of Windows PowerShell 5.1 writes folders with backslashes; the checks below still apply
      name = UTF8.decode(raw).replaceAll('\\', '/');
    } catch {
      // the Explorer of Windows writes Cyrillic names in the DOS code page 866 without the UTF-8 flag
      if (flags & UTF8_FLAG) return no('имя файла в архиве в неизвестной кодировке: пересоберите архив');
      name = DOS.decode(raw).replaceAll('\\', '/');
    }
    const path = '/' + name;
    if (flags & 1) return no('файл в архиве зашифрован', path);
    if (packed === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) return no('архив формата zip64 не поддерживается', path);
    if (name.endsWith('/') && size === 0 && safeZipName(name.slice(0, -1))) continue;
    if (!safeZipName(name)) return no('недопустимое имя файла в архиве: ' + name, path);
    if (files.has(name)) return no('файл встречается в архиве дважды', path);
    if (method !== 0 && method !== 8) return no('неизвестный способ сжатия в архиве', path);
    if (files.size >= limits.entries) return no('в архиве больше ' + limits.entries + ' файлов');
    total += size;
    if (total > limits.bytes) return no('архив в распакованном виде больше ' + limits.bytes + ' байт');

    if (offset + 30 > dirAt || view.getUint32(offset, true) !== LOCAL) return no('архив повреждён: нет заголовка файла', path);
    const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
    if (start + packed > dirAt) return no('архив повреждён: файл обрезан', path);
    const data = bytes.subarray(start, start + packed);
    let body: Uint8Array | null;
    if (method === 0) body = packed === size ? data.slice() : null;
    else body = await inflate(data, size);
    if (body === null) return no('архив повреждён: размер файла не совпадает с заявленным', path);
    if (crc32(body) !== crc) return no('архив повреждён: не сходится контрольная сумма', path);
    files.set(name, body);
  }
  return { ok: true, value: files, warnings: [] };
}
