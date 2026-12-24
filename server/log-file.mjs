// The server's window on the disk (`logFile` of tools/paths.mjs), for the day after: what was written when the window is
// closed already. The process of tools/run.mjs and the server under it write into one file. No key gets there: whoever
// is sent this file must not be able to enter the table.

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

/** Lines kept in the file; it is cut back to them once it is longer by SPARE. */
export const FILE_LINES = 2000;
const SPARE = 200;

const secrets = new Set();
/** A text that never goes into the file, wherever it stands. */
export const conceal = (secret) => void secrets.add(secret);

/** The text without the key of the GM's link, the players' personal keys and the pass of a page opened by itself. */
export function hideKeys(text) {
  let out = text;
  for (const s of secrets) out = out.replaceAll(s, '***');
  return out.replace(/((?:key|once)"?\s*[:=]\s*"?)[^\s"'&#<>,}]+/gi, '$1***');
}

const linesOf = (text) => text.split('\n').filter((l) => l !== '');

/** @returns {(text: string) => void} adds a text; a file that cannot be written is no reason to stop a game */
export function openLogFile(file, { max = FILE_LINES, now = () => new Date() } = {}) {
  let count = 0;
  const cut = (over) => {
    try {
      const lines = linesOf(readFileSync(file, 'utf8'));
      count = lines.length;
      if (count <= max + over) return;
      writeFileSync(file, `${lines.slice(-max).join('\n')}\n`);
      count = max;
    } catch {
      // none yet
    }
  };
  cut(0);
  return (text) => {
    const lines = linesOf(hideKeys(String(text)).replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').replaceAll('\r', '')).filter((l) => l.trim());
    if (!lines.length) return;
    try {
      const at = now().toISOString();
      appendFileSync(file, lines.map((l) => `${at} ${l.trimEnd()}\n`).join(''));
      count += lines.length;
      if (count > max + SPARE) cut(SPARE);
    } catch {
      // a full disk, a folder that is not to be written to
    }
  };
}
