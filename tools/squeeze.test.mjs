// A squeezed copy cut off in the middle would be newer than its source and go to browsers for good.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { squeeze } from './squeeze.mjs';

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
