// A squeezed copy cut off in the middle would be newer than its source and go to browsers for good.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { squeeze } from './squeeze.mjs';

const TEXT = Array.from({ length: 400 }, (_, i) => `const n${i} = ${i * 7919};`).join('\n');
function folder(t, text = TEXT) {
  const dir = mkdtempSync(join(tmpdir(), 'vtt-squeeze-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'app.js');
  writeFileSync(file, text);
  return { dir, file };
}
/** For the length of a test: `make` is given the real function and returns the one in its place. */
function instead(t, name, make) {
  const real = fs[name];
  const put = (value) => {
    Object.defineProperty(fs, name, { value, configurable: true, writable: true, enumerable: true });
    syncBuiltinESMExports();
  };
  put(make(real));
  t.after(() => put(real));
}
const whole = (file, text) => {
  assert.equal(brotliDecompressSync(readFileSync(`${file}.br`)).toString(), text);
  assert.equal(gunzipSync(readFileSync(`${file}.gz`)).toString(), text);
};
const left = (dir) => readdirSync(dir).filter((f) => f.includes('.tmp'));

/** Squeezes a folder in a process that ends when both copies are half written. */
const CUT = `
  import fs from 'node:fs/promises';
  import { syncBuiltinESMExports } from 'node:module';
  const write = fs.writeFile;
  let halves = 0;
  fs.writeFile = async (file, bytes) => {
    await write(file, bytes.subarray(0, bytes.length >> 1));
    if (++halves === 2) process.exit(3);
    await new Promise(() => {});
  };
  syncBuiltinESMExports();
  const { squeeze } = await import(${JSON.stringify(new URL('./squeeze.mjs', import.meta.url).href)});
  await squeeze(process.argv[1]);
`;

test('a process that ends while it squeezes leaves no half of a copy, and the next one makes them whole', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vtt-squeeze-'));
  try {
    const file = join(dir, 'app.js');
    const text = Array.from({ length: 4000 }, (_, i) => `const n${i} = ${i * 7919};`).join('\n');
    writeFileSync(file, text);
    const cut = spawnSync(process.execPath, ['--input-type=module', '-e', CUT, dir], { encoding: 'utf8' });
    assert.equal(cut.status, 3, cut.stderr);
    await squeeze(dir);
    assert.equal(brotliDecompressSync(readFileSync(`${file}.br`)).toString(), text);
    assert.equal(gunzipSync(readFileSync(`${file}.gz`)).toString(), text);
    assert.equal(await squeeze(dir), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('two that squeeze one folder at once do not take each other\'s files', async (t) => {
  const { dir, file } = folder(t);
  // no copy gets its name before both have written both of theirs
  let written = 0;
  let all;
  const both = new Promise((r) => (all = r));
  instead(t, 'writeFile', (real) => async (...a) => {
    await real(...a);
    if (++written === 4) all();
  });
  instead(t, 'rename', (real) => async (...a) => {
    await both;
    return real(...a);
  });
  const failed = [];
  await Promise.all([squeeze(dir, (e) => failed.push(e)), squeeze(dir, (e) => failed.push(e))]);
  assert.deepEqual(failed, []);
  whole(file, TEXT);
  assert.deepEqual(left(dir), []);
});

test('a build that empties the folder in the middle stops nobody', async (t) => {
  for (const at of ['readFile', 'writeFile', 'rename']) {
    await t.test(at, async (t2) => {
      const { dir } = folder(t2);
      instead(t2, at, (real) => async (...a) => {
        rmSync(dir, { recursive: true, force: true });
        return real(...a);
      });
      const failed = [];
      assert.equal(await squeeze(dir, (e) => failed.push(e)), 0);
      assert.deepEqual(failed, [], 'the build squeezes what it writes');
    });
  }
  assert.equal(await squeeze(join(tmpdir(), 'vtt-squeeze-none')), 0);
});

test('a copy of a page that was built anew meanwhile never passes for a copy of the new one', async (t) => {
  for (const at of ['writeFile', 'rename']) {
    await t.test(at, async (t2) => {
      const { dir, file } = folder(t2);
      const hour = new Date(Date.now() - 3_600_000);
      utimesSync(file, hour, hour);
      const next = TEXT.replaceAll('const', 'let');
      let once = true;
      instead(t2, at, (real) => async (...a) => {
        if (once) writeFileSync(file, next);
        once = false;
        return real(...a);
      });
      await squeeze(dir);
      const now = statSync(file).mtimeMs;
      for (const ext of ['.br', '.gz']) {
        const copy = statSync(file + ext, { throwIfNoEntry: false });
        assert.ok(copy === undefined || copy.mtimeMs < now, `${ext} is made of the page before`);
      }
      assert.equal(await squeeze(dir), 2);
      whole(file, next);
      assert.equal(await squeeze(dir), 0);
    });
  }
});

test('a disk that takes nothing leaves the pages as they are, and says why', async (t) => {
  const { dir, file } = folder(t);
  instead(t, 'writeFile', (real) => async (at, bytes, ...rest) => {
    await real(at, bytes.subarray(0, 10), ...rest);
    throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  });
  const failed = [];
  assert.equal(await squeeze(dir, (e) => failed.push(e.code)), 0);
  assert.deepEqual(failed, ['ENOSPC']);
  assert.deepEqual(readdirSync(dir), ['app.js']);
  assert.equal(readFileSync(file, 'utf8'), TEXT);
});

test('what a killed process left goes once it is old; another\'s file of this minute stays', async (t) => {
  const { dir, file } = folder(t);
  const hour = new Date(Date.now() - 3_600_000);
  for (const name of ['app.js.tmp.gz', 'gone.js.0123456789ab.tmp.br']) {
    writeFileSync(join(dir, name), 'half');
    utimesSync(join(dir, name), hour, hour);
  }
  writeFileSync(join(dir, 'app.js.ba9876543210.tmp.gz'), 'half');
  await squeeze(dir);
  assert.deepEqual(left(dir), ['app.js.ba9876543210.tmp.gz']);
  assert.ok(existsSync(file));
  whole(file, TEXT);
});
