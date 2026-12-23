// Whether a tool module was started as a program (start.cmd, a .cmd of the tools, a fork) rather than imported.

import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * True when `argv[1]` (of process.argv by default) names the module of `metaUrl`. The path is resolved first (a link or
 * a junction), and on Windows compared without case: a folder opened as `d:\…` gives another case of the drive letter.
 */
export function isMain(metaUrl, argv = process.argv) {
  const argv1 = argv[1];
  if (argv1 === undefined) return false;
  let entry = argv1;
  try {
    entry = realpathSync(entry);
  } catch {
    // a path that does not resolve is compared as it is
  }
  let self = fileURLToPath(metaUrl);
  try {
    self = realpathSync(self);
  } catch {
    // the module's own path is compared as it is
  }
  const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  return same(self, entry) || same(metaUrl, pathToFileURL(entry).href);
}
