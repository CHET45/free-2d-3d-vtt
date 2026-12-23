// The bytes of a campaign file to a JSON object, before any reader looks at it.

import { isPlainObject } from '../checkers.ts';
import type { Issue, IssueCode, Result } from '../issue.ts';
import { findDuplicateKey, findSyntaxError } from '../json-locate.ts';
import { LIMITS } from '../limits.ts';
import { at, FORBIDDEN_KEYS } from './common.ts';

// ── Decoding a file ──────────────────────────────────────────────────────────

const UTF8 = new TextDecoder('utf-8', { fatal: true });

/**
 * The words of the JSON parser without any piece of the file: the parser of Node 24 quotes the text around the error
 * (`Unexpected token 'A', ..."key":AbCd"...`), and an older one the token itself, which in campaign/players.json may be a
 * player's key. What is left names the kind of error; the place is told by line and column.
 */
export function parserWords(said: string): string {
  return said
    .replace(/["\u201c\u201d].*$/su, '')
    .replace(/\bUnexpected token\s*('[^']*'|\S+)?/u, 'Unexpected token')
    .replace(/[\s,.:]+$/u, '')
    .trim();
}

function refused(code: IssueCode, msg: string, place?: { line: number; col: number }, hint?: string): Result<Record<string, unknown>> {
  const issue: Issue = { path: '', code, msg, level: 'error' };
  if (hint !== undefined) issue.hint = hint;
  if (place) {
    issue.line = place.line;
    issue.col = place.col;
  }
  return { ok: false, issues: [issue] };
}

/** The keys a file may never use, with their pointers. Walks with its own stack: a file may nest deeper than the call stack. */
function forbiddenKeys(value: unknown): Issue[] {
  const found: Issue[] = [];
  const pending: Array<[unknown, string]> = [[value, '']];
  for (let item = pending.pop(); item !== undefined && found.length < LIMITS.issuesPerFile; item = pending.pop()) {
    const [v, path] = item;
    if (typeof v !== 'object' || v === null) continue;
    if (Array.isArray(v)) {
      for (let i = v.length - 1; i >= 0; i--) pending.push([v[i], `${path}/${i}`]);
      continue;
    }
    const keys = Object.keys(v);
    for (const key of keys) {
      if (!FORBIDDEN_KEYS.has(key)) continue;
      found.push({ path: at(path, key), code: 'unknown-key', msg: `ключ ${JSON.stringify(key)} запрещён`, level: 'error' });
    }
    // pushed from the last, so that the members are looked into in the order the file has them
    for (let i = keys.length - 1; i >= 0; i--) {
      if (!FORBIDDEN_KEYS.has(keys[i])) pending.push([(v as Record<string, unknown>)[keys[i]], at(path, keys[i])]);
    }
  }
  return found;
}

/** Size, encoding, byte order mark, JSON syntax with line and column, a key written twice, an object at the top, proto keys. */
export function decodeJsonText(bytes: Uint8Array, maxBytes: number): Result<Record<string, unknown>> {
  if (bytes.length > maxBytes) return refused('size', `файл слишком большой: ${bytes.length} байт, можно не больше ${maxBytes}`);
  // PowerShell 5.1 redirects into UTF-16 with a byte order mark
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
    return refused('encoding', 'файл в UTF-16, сохраните как UTF-8');
  }
  let text: string;
  try {
    text = UTF8.decode(bytes);
  } catch {
    return refused('encoding', 'файл не в UTF-8');
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    // the scanner forgives the one character JSON.parse does not, a leading byte order mark; the decoder has taken
    // off the first one already, so a mark the scanner forgives here is a second one, the error at the very start
    const place = findSyntaxError(text) ?? { line: 1, col: 1 };
    const said = parserWords(e instanceof Error ? e.message : String(e));
    return refused('syntax', `ошибка JSON в строке ${place.line}, столбце ${place.col}`, place, said || undefined);
  }
  const twice = findDuplicateKey(text);
  if (twice) {
    return refused('syntax', `ключ ${JSON.stringify(twice.key)} записан дважды, второй раз в строке ${twice.line}, столбце ${twice.col}`, twice);
  }
  if (!isPlainObject(value)) return refused('type', 'в файле должен быть объект JSON: { … }');
  const forbidden = forbiddenKeys(value);
  if (forbidden.length > 0) return { ok: false, issues: forbidden };
  return { ok: true, value, warnings: [] };
}
