import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import type { Result } from './issue.ts';
import { crc32, readZip, writeZip } from './zip.ts';
import type { ZipLimits } from './zip.ts';

const ENC = new TextEncoder();
const LIMITS: ZipLimits = { entries: 16, bytes: 1 << 20 };

function accepted<T>(r: Result<T>): T {
  if (!r.ok) assert.fail('refused: ' + JSON.stringify(r.issues));
  return r.value;
}
function refused<T>(r: Result<T>, pattern: RegExp): void {
  if (r.ok) assert.fail('accepted');
  assert.ok(r.issues.some((i) => pattern.test(i.msg)), JSON.stringify(r.issues));
}
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

/** An archive built by hand, so a test can break any field of it. */
function handZip(entries: { name: string; data: Uint8Array; deflate?: boolean; flags?: number; crc?: number; size?: number }[]) {
  const locals: number[] = [];
  const central: number[] = [];
  const le16 = (n: number) => [n & 255, (n >>> 8) & 255];
  const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  for (const e of entries) {
    const name = [...ENC.encode(e.name)];
    const body = e.deflate ? deflateRawSync(e.data) : e.data;
    const head = [
      ...le16(20), ...le16(e.flags ?? 0x800), ...le16(e.deflate ? 8 : 0), ...le16(0), ...le16(0x21),
      ...le32(e.crc ?? crc32(e.data)), ...le32(body.length), ...le32(e.size ?? e.data.length), ...le16(name.length), ...le16(0),
    ];
    const offset = locals.length;
    locals.push(...le32(0x04034b50), ...head, ...name, ...body);
    central.push(...le32(0x02014b50), ...le16(20), ...head, ...le16(0), ...le16(0), ...le16(0), ...le32(0), ...le32(offset), ...name);
  }
  const end = [...le32(0x06054b50), ...le16(0), ...le16(0), ...le16(entries.length), ...le16(entries.length),
    ...le32(central.length), ...le32(locals.length), ...le16(0)];
  return new Uint8Array([...locals, ...central, ...end]);
}

// Made by Windows PowerShell 5.1 Compress-Archive: zeros.bin (3000 zero bytes) and «привет.txt», both deflated.
const POWERSHELL = 'UEsDBBQAAAAIAE1Wg10NW4baFAAAALgLAAAJAAAAemVyb3MuYmlu7cExAQAAAMKg9U9tDQ+gAACAdwNQSwMEFAAACAgATVaDXWgCMWYMAAAAHgAAABAAAADQv9GA0LjQstC10YIudHh0y0jNyclXyMBOcgEAUEsBAhQAFAAAAAgATVaDXQ1bhtoUAAAAuAsAAAkAAAAAAAAAAAAAAAAAAAAAAHplcm9zLmJpblBLAQIUABQAAAgIAE1Wg11oAjFmDAAAAB4AAAAQAAAAAAAAAAAAAAAAADsAAADQv9GA0LjQstC10YIudHh0UEsFBgAAAAACAAIAdQAAAHUAAAAAAA==';

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(ENC.encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array(0)), 0);
});

test('an archive written here reads back byte for byte', async () => {
  const glb = new Uint8Array(70000).map((_, i) => (i * 31) & 255);
  const zip = writeZip([
    { name: 'character.json', bytes: ENC.encode('{"a":1}') },
    { name: 'media/0123456789abcdef0123.glb', bytes: glb },
    { name: 'ИНСТРУКЦИЯ-ДЛЯ-ИИ.md', bytes: ENC.encode('# Привет') },
  ]);
  const files = accepted(await readZip(zip, LIMITS));
  assert.deepEqual([...files.keys()], ['character.json', 'media/0123456789abcdef0123.glb', 'ИНСТРУКЦИЯ-ДЛЯ-ИИ.md']);
  assert.equal(text(files.get('character.json')), '{"a":1}');
  assert.deepEqual(files.get('media/0123456789abcdef0123.glb'), glb);
  assert.equal(text(files.get('ИНСТРУКЦИЯ-ДЛЯ-ИИ.md')), '# Привет');
});

test('an archive of Windows Compress-Archive opens', async () => {
  const files = accepted(await readZip(Uint8Array.from(atob(POWERSHELL), (c) => c.charCodeAt(0)), LIMITS));
  assert.deepEqual(files.get('zeros.bin'), new Uint8Array(3000));
  assert.equal(text(files.get('привет.txt')), 'hello hello hello hello hello\n');
});

test('deflated entries and folder entries of other archivers', async () => {
  const data = ENC.encode('abc'.repeat(1000));
  const files = accepted(await readZip(handZip([
    { name: 'media/', data: new Uint8Array(0) },
    { name: 'media/a.txt', data, deflate: true },
  ]), LIMITS));
  assert.deepEqual([...files.keys()], ['media/a.txt']);
  assert.deepEqual(files.get('media/a.txt'), data);
});

test('bad names are refused', async () => {
  const one = (name: string) => readZip(handZip([{ name, data: ENC.encode('x') }]), LIMITS);
  for (const name of ['../x', 'a/../b', '/abs', 'C:/x', 'a//b', './a', '..\\x', '\\abs']) refused(await one(name), /имя/);
  refused(await readZip(handZip([{ name: 'a', data: ENC.encode('x') }, { name: 'a', data: ENC.encode('y') }]), LIMITS), /дважды/);
});

test('a non-ASCII name without the UTF-8 flag reads as UTF-8 when it is, else as the 866 of the Explorer', async () => {
  const files = accepted(await readZip(handZip([{ name: 'я', data: ENC.encode('x'), flags: 0 }]), LIMITS));
  assert.deepEqual([...files.keys()], ['я']);
});

test('backslashes of Windows PowerShell 5.1 Compress-Archive read as folder separators', async () => {
  const files = accepted(await readZip(handZip([{ name: 'media\\a.png', data: ENC.encode('x') }]), LIMITS));
  assert.deepEqual([...files.keys()], ['media/a.png']);
});

test('damage and limits are refused', async () => {
  const data = ENC.encode('hello');
  refused(await readZip(handZip([{ name: 'a', data, crc: 1 }]), LIMITS), /контрольн/);
  refused(await readZip(handZip([{ name: 'a', data, deflate: true, size: 3 }]), LIMITS), /размер/);
  refused(await readZip(handZip([{ name: 'a', data, flags: 0x801 }]), LIMITS), /зашифр/);
  const good = writeZip([{ name: 'a', bytes: data }]);
  refused(await readZip(good.subarray(0, good.length - 3), LIMITS), /не zip|повреж/);
  refused(await readZip(good.subarray(10), LIMITS), /повреж|не zip/);
  refused(await readZip(ENC.encode('not a zip at all'), LIMITS), /не zip/);
  const many = writeZip(Array.from({ length: 17 }, (_, i) => ({ name: 'f' + i, bytes: data })));
  refused(await readZip(many, LIMITS), /файлов/);
  const big = writeZip([{ name: 'a', bytes: new Uint8Array(2 << 20) }]);
  refused(await readZip(big, LIMITS), /больше/);
});

test('a deflate bomb stops at its declared size', async () => {
  const data = new Uint8Array(4 << 20);
  // declares 10 bytes, inflates to 4 MiB
  refused(await readZip(handZip([{ name: 'a', data, deflate: true, size: 10, crc: crc32(data.subarray(0, 10)) }]), LIMITS), /размер/);
});
