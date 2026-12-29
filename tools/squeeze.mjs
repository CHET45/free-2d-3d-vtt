// The files of a build squeezed once, beside themselves: `app.js.br` and `app.js.gz`. The server gives a browser the one
// it takes (server/server.mjs sendFile), so a first visit over a tunnel carries a third of the bytes and the server
// spends nothing on it. Pictures, fonts and models are squeezed by their own formats and stay as they are.

import { randomBytes } from 'node:crypto';
import { readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const brotli = promisify(brotliCompress);
const zip = promisify(gzip);

export const SQUEEZED = new Set(['.js', '.css', '.html', '.json', '.svg']);
/** A smaller file fits into one or two packets as it is. */
const MIN_BYTES = 1024;
/** Quality 10: a second of work for a build; 11 takes four times longer for one more percent. */
const QUALITY = 10;
/** What a process that was killed left half written; a younger one may be another process's, at work now. */
const LEFT = /\.tmp\.(br|gz)$/;
const LEFT_MS = 10 * 60_000;

const KINDS = [
  ['.br', (bytes) => brotli(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: QUALITY, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } })],
  ['.gz', (bytes) => zip(bytes, { level: 9 })],
];

/** In the environment once the window was told of files without copies: every process started from there inherits it (tools/build-apart.mjs). */
export const PLAIN_TOLD = 'DND3D_PLAIN_TOLD';

const timeOf = async (file) => (await stat(file).catch(() => null))?.mtimeMs ?? 0;

/**
 * Whole or not at all, under a name no other process writes. The copy takes the time of the file it was made of (`since`,
 * read before its bytes): one made of a page that a build has replaced meanwhile is older than the new page and never passes
 * for its copy. Up to a whole millisecond: a file system may keep less of a time than it gave.
 */
async function put(file, ext, bytes, since) {
  const temp = `${file}.${randomBytes(6).toString('hex')}.tmp${ext}`;
  const at = (Math.ceil(since) + 1) / 1000;
  try {
    await writeFile(temp, bytes, { flag: 'wx' });
    await utimes(temp, at, at);
    if (await timeOf(file) !== since) return await rm(temp, { force: true }), 0;
    await rename(temp, file + ext);
    return 1;
  } catch (e) {
    await rm(temp, { force: true }).catch(() => {});
    throw e;
  }
}

/**
 * Writes the squeezed files of a folder that are missing or older than their source; how many it wrote. It never fails: a
 * file without a copy goes to the browser as it is. `failed` is told why a file has none, but not when the file itself is gone
 * or new (a build is at work there and squeezes what it wrote), nor when another process has made the copy.
 */
export async function squeeze(dir, failed = () => {}) {
  let names;
  try {
    names = await readdir(dir, { recursive: true });
  } catch (e) {
    if (e.code !== 'ENOENT') failed(e);
    return 0;
  }
  await Promise.all(names.filter((f) => LEFT.test(f)).map(async (f) => {
    const at = await timeOf(join(dir, f));
    if (at > 0 && Date.now() - at > LEFT_MS) await rm(join(dir, f), { force: true }).catch(() => {});
  }));
  const files = names.filter((f) => SQUEEZED.has(extname(f).toLowerCase())).map((f) => join(dir, f));
  const wrote = await Promise.all(files.map(async (file) => {
    const source = await stat(file).catch(() => null);
    if (source === null || source.size < MIN_BYTES) return 0;
    const since = source.mtimeMs;
    const lacks = async () => (await Promise.all(KINDS.map(async ([ext]) => (await timeOf(file + ext)) < since))).some(Boolean);
    try {
      if (!await lacks()) return 0;
      const bytes = await readFile(file);
      const done = await Promise.allSettled(KINDS.map(async ([ext, pack]) => put(file, ext, await pack(bytes), since)));
      const bad = done.find((d) => d.status === 'rejected');
      if (bad && await timeOf(file) === since && await lacks()) failed(bad.reason);
      return done.reduce((n, d) => n + (d.value ?? 0), 0);
    } catch (e) {
      if (await timeOf(file) === since) failed(e);
      return 0;
    }
  }));
  return wrote.reduce((a, b) => a + b, 0);
}
