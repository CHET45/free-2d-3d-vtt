// The border of the JJK rules pack in the code of objects: until the server loads
// the code of a pack, the JJK parts of objects live in folders named `jjk` — shared/objects/traits/jjk/,
// engine/gm/objects/traits/jjk/, engine/table/objects/traits/jjk/ — and join the registries by one line of a list. Outside
// them the code of objects names none of the pack's words. Comments are not code and are not read; test files are not
// read either (they build JJK fixtures on purpose). The things of the 2D map (engine2d/things.ts) are read too. Checked by tools/jjk-guard.test.mjs, which `node tools/check.mjs` runs.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT } from './paths.mjs';

/** Where the code of objects lives. */
export const OBJECT_CODE = ['shared/objects', 'engine/gm/objects', 'engine/table/objects'];
/** The things of a 2D map: the second client's code of objects, read as the first's. */
export const CLIENT_FILES = ['engine2d/things.ts'];
/** Server files of objects: server/object*.ts. */
const SERVER_OBJECTS = /^server\/object[^/]*\.ts$/;

/** The words of the pack: parts of identifiers (camelCase and snake_case split) and words of strings. */
const LATIN = new Set(['cursed', 'made', 'memo']);
const isCyrillicWord = (w) => w.toLowerCase().startsWith('созидан') || w === 'ПЭ';

/**
 * Files that may still name the words, each with its reason. A file here is read by nobody else's rule; take it off the
 * list once its JJK part has moved.
 */
export const EXCEPTIONS = new Map([
  // migration v1 → v2 must know the old names of the fields it moves into `traits`
  ['shared/objects/to-v2.ts', 'migration v1→v2: reads the old fields `cursed`, `memo`, `made`'],
  ['shared/objects/v1-kit.ts', 'migration v1→v2: the record of version 1 with its old fields'],
  // a kit of tests, not a test file by name: it builds the JJK fixtures (`memo`, `cursed`) the server's tests ask for
  ['server/objects-testkit.ts', 'test kit: shorthand options memo/cursed build JJK fixtures for server tests'],
]);

const SOURCE = /\.(ts|mts|mjs|js|css)$/;

function walk(dir, out = []) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const n of names) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** The files the guard reads, relative to the root with forward slashes. */
export function objectFiles(root = ROOT) {
  const files = OBJECT_CODE.flatMap((d) => walk(join(root, d)));
  for (const n of readdirSync(join(root, 'server'))) files.push(join(root, 'server', n));
  for (const f of CLIENT_FILES) files.push(join(root, f));
  return files
    .map((f) => relative(root, f).split('\\').join('/'))
    .filter((f) => (OBJECT_CODE.some((d) => f.startsWith(`${d}/`)) || SERVER_OBJECTS.test(f) || CLIENT_FILES.includes(f)))
    .filter((f) => SOURCE.test(f) && !/\.test\./.test(f) && !f.split('/').includes('jjk'));
}

/** The text with its comments blanked (line breaks kept); strings and template literals stay. */
export function withoutComments(text, css = false) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const d = text[i + 1];
    if (c === '/' && d === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else if (!css && c === '/' && d === '/') {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      out += ' '.repeat(stop - i);
      i = stop;
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/** The pack's words in one source text: `{ line, word }` for each. */
export function packWords(text, css = false) {
  const found = [];
  withoutComments(text, css).split('\n').forEach((line, n) => {
    for (const m of line.matchAll(/[A-Za-z_$][\w$]*|[А-Яа-яЁё]+/g)) {
      const w = m[0];
      const hit = /^[А-Яа-яЁё]/.test(w)
        ? isCyrillicWord(w)
        : w.split(/[_$]|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/).some((p) => LATIN.has(p.toLowerCase()));
      if (hit) found.push({ line: n + 1, word: w });
    }
  });
  return found;
}

/** Every place outside the JJK folders and the exceptions that names the pack: `file:line word`. */
export function jjkLeaks(root = ROOT) {
  const out = [];
  for (const f of objectFiles(root)) {
    if (EXCEPTIONS.has(f)) continue;
    for (const { line, word } of packWords(readFileSync(join(root, f), 'utf8'), f.endsWith('.css'))) out.push(`${f}:${line} ${word}`);
  }
  return out;
}
