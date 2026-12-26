// The files of a build squeezed once, beside themselves: `app.js.br` and `app.js.gz`. The server gives a browser the one
// it takes (server/server.mjs sendFile), so a first visit over a tunnel carries a third of the bytes and the server
// spends nothing on it. Pictures, fonts and models are squeezed by their own formats and stay as they are.

import { readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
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

const KINDS = [
  ['.br', (bytes) => brotli(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: QUALITY, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } })],
  ['.gz', (bytes) => zip(bytes, { level: 9 })],
];

/** Whole or not at all: a file cut off in the middle would be newer than its source and pass for a good one. */
async function put(file, ext, bytes) {
  const temp = `${file}.tmp${ext}`;
  await writeFile(temp, bytes);
  try {
    await rename(temp, file + ext);
    return 1;
  } catch (e) {
    await rm(temp, { force: true });
    // the server is sending the old one, which Windows then does not let go: the browser gets the file as it is
    if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
    return 0;
  }
}

/** Writes the squeezed files of a folder that are missing or older than their source; how many it wrote. */
export async function squeeze(dir) {
  const files = (await readdir(dir, { recursive: true })).filter((f) => SQUEEZED.has(extname(f).toLowerCase())).map((f) => join(dir, f));
  const wrote = await Promise.all(files.map(async (file) => {
    const { mtimeMs, size } = await stat(file);
    if (size < MIN_BYTES) return 0;
    const old = await Promise.all(KINDS.map(async ([ext]) => (await stat(file + ext).catch(() => null))?.mtimeMs ?? 0));
    if (old.every((t) => t >= mtimeMs)) return 0;
    const bytes = await readFile(file);
    const done = await Promise.all(KINDS.map(async ([ext, pack]) => put(file, ext, await pack(bytes))));
    return done.reduce((a, b) => a + b, 0);
  }));
  return wrote.reduce((a, b) => a + b, 0);
}
