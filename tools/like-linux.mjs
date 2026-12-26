// For tests on Windows: the disk answers as on Linux and macOS where the two differ and a program may tell. Read before
// everything else, by the children of a test too:
//
//   NODE_OPTIONS="--import file:///C:/path/to/tools/like-linux.mjs" node --test server/campaign-open.test.ts
//
// - Under a file there is ENOTDIR, not ENOENT, and `rm` with `force` rejects with it.
// - `rename`: a folder takes the place of an empty one; a full one answers ENOTEMPTY, a file ENOTDIR; a file over a folder is EISDIR.
// - A name in other letters than the disk has it (Map.png for map.png) is another name: ENOENT.
//
// Not played: a folder with a file open in it, which Linux does rename, and two names that differ by the case alone.

import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { lstatSync, readdirSync, realpathSync, rmdirSync } = fs;
const pathOf = (p) => (typeof p === 'string' ? path.resolve(p) : p instanceof URL && p.protocol === 'file:' ? fileURLToPath(p) : null);
const look = (p) => {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
};
const refusal = (code, call, p) => Object.assign(new Error(`${code}: as on Linux, ${call} '${p}'`), { code, syscall: call, path: p, errno: -1 });

function underFile(p) {
  for (let at = path.dirname(p); at !== path.dirname(at); at = path.dirname(at)) {
    const st = look(at);
    if (st) return st.isFile();
  }
  return false;
}
function otherLetters(p) {
  try {
    const real = realpathSync.native(p);
    return real !== p && real.toLowerCase() === p.toLowerCase() && real.slice(1) !== p.slice(1);
  } catch {
    return false;
  }
}

/** Why Linux would not do it, or null. */
function before(call, args) {
  const p = pathOf(args[0]);
  if (p === null) return null;
  if (underFile(p)) return refusal('ENOTDIR', call, p);
  if (call !== 'mkdir' && call !== 'writeFile' && otherLetters(p) && !/^[wa]/.test(String(args[1]?.flag ?? args[1]?.flags ?? args[1] ?? ''))) return call === 'rm' && args[1]?.force ? null : refusal('ENOENT', call, p);
  const to = call === 'rename' ? pathOf(args[1]) : null;
  if (to === null) return null;
  if (underFile(to)) return refusal('ENOTDIR', call, to);
  const [from, there] = [look(p), look(to)];
  if (!from || !there || p.toLowerCase() === to.toLowerCase()) return null;
  if (!from.isDirectory()) return there.isDirectory() ? refusal('EISDIR', call, to) : null;
  if (!there.isDirectory()) return refusal('ENOTDIR', call, to);
  if (readdirSync(to).length > 0) return refusal('ENOTEMPTY', call, to);
  rmdirSync(to);
  return null;
}

if (process.platform === 'win32') {
  for (const call of ['stat', 'lstat', 'readFile', 'writeFile', 'open', 'readdir', 'mkdir', 'rm', 'rename', 'access', 'utimes', 'copyFile']) {
    const [later, now] = [fs.promises[call], fs[`${call}Sync`]];
    fs.promises[call] = async (...args) => {
      const no = before(call, args);
      if (no) throw no;
      return later.apply(fs.promises, args);
    };
    fs[`${call}Sync`] = Object.assign((...args) => {
      const no = before(call, args);
      if (!no) return now.apply(fs, args);
      if (args[1]?.throwIfNoEntry === false && (no.code === 'ENOENT' || no.code === 'ENOTDIR')) return undefined;
      throw no;
    }, now);
  }
  const { existsSync } = fs;
  fs.existsSync = (p) => existsSync(p) && !otherLetters(pathOf(p) ?? '');
  syncBuiltinESMExports();
}
