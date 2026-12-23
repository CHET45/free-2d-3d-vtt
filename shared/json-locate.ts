// Positions inside the text of a JSON file, so that a problem can be shown with its line.
//
// One scanner answers all three questions. It keeps its own list of open brackets instead of calling itself,
// so a text nested deeper than the call stack is long is still read to its end.

const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const COMMA = 0x2c;
const COLON = 0x3a;
const MINUS = 0x2d;
const PLUS = 0x2b;
const DOT = 0x2e;
const ZERO = 0x30;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;
/** Editors do not count the byte order mark as a column, and it is no part of the JSON. */
const BYTE_ORDER_MARK = 0xfeff;

const isDigit = (c: number) => c >= ZERO && c <= 0x39;
const isHex = (c: number) => isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
/** The characters a backslash may stand before, the "u" of a code point aside. */
const ESCAPES = new Set([QUOTE, BACKSLASH, 0x2f, 0x62, 0x66, 0x6e, 0x72, 0x74]);

/** Reading past the end gives NaN, which is none of the four. */
function skipSpace(text: string, i: number): number {
  for (;; i++) {
    const c = text.charCodeAt(i);
    if (c !== 0x20 && c !== 0x0a && c !== 0x0d && c !== 0x09) return i;
  }
}

// The three token readers answer with the offset behind the token, or with the complement (~) of the offset
// where the token breaks: a negative number, so one result carries both.

function stringEnd(text: string, i: number): number {
  const n = text.length;
  let j = i + 1;
  while (j < n) {
    const c = text.charCodeAt(j);
    if (c === QUOTE) return j + 1;
    if (c < 0x20) return ~j;
    if (c !== BACKSLASH) {
      j++;
      continue;
    }
    const escaped = text.charCodeAt(j + 1);
    if (escaped === 0x75) {
      for (let k = j + 2; k < j + 6; k++) if (!isHex(text.charCodeAt(k))) return ~k;
      j += 6;
    } else if (ESCAPES.has(escaped)) {
      j += 2;
    } else {
      return ~(j + 1);
    }
  }
  return ~n;
}

function numberEnd(text: string, i: number): number {
  let j = i;
  if (text.charCodeAt(j) === MINUS) j++;
  const first = text.charCodeAt(j);
  if (!isDigit(first)) return ~j;
  j++;
  // a number does not start with a zero unless the zero is all there is before the point
  if (first !== ZERO) while (isDigit(text.charCodeAt(j))) j++;
  if (text.charCodeAt(j) === DOT) {
    j++;
    if (!isDigit(text.charCodeAt(j))) return ~j;
    while (isDigit(text.charCodeAt(j))) j++;
  }
  const e = text.charCodeAt(j);
  if (e === 0x65 || e === 0x45) {
    j++;
    const sign = text.charCodeAt(j);
    if (sign === PLUS || sign === MINUS) j++;
    if (!isDigit(text.charCodeAt(j))) return ~j;
    while (isDigit(text.charCodeAt(j))) j++;
  }
  return j;
}

function wordEnd(text: string, i: number, word: string): number {
  for (let k = 0; k < word.length; k++) if (text.charCodeAt(i + k) !== word.charCodeAt(k)) return ~(i + k);
  return i + word.length;
}

/** What a walk tells its caller. `key` and `value` may end the walk by answering true. */
interface Visitor {
  /** The value that comes next is the member of the innermost object named by the string at from..to, quotes included. */
  key?(from: number, to: number): boolean;
  /** The value that comes next is the next item of the innermost array. */
  item?(): void;
  /** A value starts at `at`. */
  value?(at: number): boolean;
  /** An object (true) or an array that holds something was entered, or the innermost one was left. */
  enter?(object: boolean): void;
  leave?(): void;
}

const VALID = -1;
const STOPPED = -2;

/** Reads `text` as JSON. Answers the offset of the first character that cannot stand where it stands, VALID or STOPPED. */
function walk(text: string, visitor: Visitor): number {
  const n = text.length;
  /** One entry per open bracket: true for an object. */
  const open: boolean[] = [];
  let i = text.charCodeAt(0) === BYTE_ORDER_MARK ? 1 : 0;
  let ended = false;
  let wantKey = false;
  for (;;) {
    i = skipSpace(text, i);
    if (ended) {
      if (open.length === 0) return i < n ? i : VALID;
      const inObject = open[open.length - 1];
      const c = text.charCodeAt(i);
      if (c === COMMA) {
        i++;
        ended = false;
        if (inObject) wantKey = true;
        else visitor.item?.();
      } else if (c === (inObject ? CLOSE_BRACE : CLOSE_BRACKET)) {
        i++;
        open.pop();
        visitor.leave?.();
      } else {
        return i;
      }
      continue;
    }
    if (wantKey) {
      if (text.charCodeAt(i) !== QUOTE) return i;
      const end = stringEnd(text, i);
      if (end < 0) return ~end;
      if (visitor.key?.(i, end)) return STOPPED;
      i = skipSpace(text, end);
      if (text.charCodeAt(i) !== COLON) return i;
      i = skipSpace(text, i + 1);
      wantKey = false;
    }
    const c = text.charCodeAt(i);
    if (c === OPEN_BRACE || c === OPEN_BRACKET) {
      if (visitor.value?.(i)) return STOPPED;
      const object = c === OPEN_BRACE;
      const inside = skipSpace(text, i + 1);
      if (text.charCodeAt(inside) === (object ? CLOSE_BRACE : CLOSE_BRACKET)) {
        i = inside + 1;
        ended = true;
        continue;
      }
      open.push(object);
      visitor.enter?.(object);
      if (object) wantKey = true;
      else visitor.item?.();
      i = inside;
      continue;
    }
    let end: number;
    if (c === QUOTE) end = stringEnd(text, i);
    else if (c === MINUS || isDigit(c)) end = numberEnd(text, i);
    else if (c === 0x74) end = wordEnd(text, i, 'true');
    else if (c === 0x66) end = wordEnd(text, i, 'false');
    else if (c === 0x6e) end = wordEnd(text, i, 'null');
    else return i;
    if (end < 0) return ~end;
    if (visitor.value?.(i)) return STOPPED;
    i = end;
    ended = true;
  }
}

function position(text: string, offset: number): { line: number; col: number } {
  let line = 1;
  let lineStart = text.charCodeAt(0) === BYTE_ORDER_MARK ? 1 : 0;
  for (let at = text.indexOf('\n'); at !== -1 && at < offset; at = text.indexOf('\n', at + 1)) {
    line++;
    lineStart = at + 1;
  }
  return { line, col: offset - lineStart + 1 };
}

/** What a key says: "a" and "a" are one key. */
function keyAt(text: string, from: number, to: number): string {
  const plain = text.slice(from + 1, to - 1);
  return plain.includes('\\') ? (JSON.parse(text.slice(from, to)) as string) : plain;
}

function segmentsOf(pointer: string): string[] | null {
  if (pointer === '') return [];
  if (pointer[0] !== '/') return null;
  const segments = pointer.slice(1).split('/');
  for (let i = 0; i < segments.length; i++) {
    if (/~(?![01])/.test(segments[i])) return null;
    segments[i] = segments[i].replace(/~1/g, '/').replace(/~0/g, '~');
  }
  return segments;
}

/**
 * Line and column (1-based) of the value at a JSON pointer in `text`, or null. A text that stops being JSON
 * further down is still searched up to that place.
 */
export function locate(text: string, pointer: string): { line: number; col: number } | null {
  const path = segmentsOf(pointer);
  if (!path) return null;
  /** Per open bracket: whether the pointer of that object or array is the beginning of `path`. */
  const onPath: boolean[] = [];
  /** Per open bracket: the index of its next item. */
  const count: number[] = [];
  /** Whether the value that comes next continues `path`. */
  let next = true;
  let found = -1;
  walk(text, {
    enter() {
      onPath.push(next);
      count.push(0);
    },
    leave() {
      onPath.pop();
      count.pop();
    },
    key(from, to) {
      const depth = onPath.length;
      next = onPath[depth - 1] && depth <= path.length && keyAt(text, from, to) === path[depth - 1];
      return false;
    },
    item() {
      const depth = onPath.length;
      next = onPath[depth - 1] && depth <= path.length && String(count[depth - 1]) === path[depth - 1];
      count[depth - 1]++;
    },
    value(at) {
      if (!next || onPath.length !== path.length) return false;
      found = at;
      return true;
    },
  });
  return found < 0 ? null : position(text, found);
}

/**
 * The first key written twice in one object of `text`, with the position (1-based) of its second spelling.
 * Null when there is none. JSON.parse keeps the last value silently; a hand-edited file must not.
 */
export function findDuplicateKey(text: string): { key: string; line: number; col: number } | null {
  /** Per open bracket: the keys read so far. An array has none. */
  const seen: Array<Set<string> | null> = [];
  let repeated = '';
  let at = -1;
  walk(text, {
    enter(object) {
      seen.push(object ? new Set() : null);
    },
    leave() {
      seen.pop();
    },
    key(from, to) {
      const keys = seen[seen.length - 1];
      if (!keys) return false;
      const key = keyAt(text, from, to);
      if (!keys.has(key)) {
        keys.add(key);
        return false;
      }
      repeated = key;
      at = from;
      return true;
    },
  });
  return at < 0 ? null : { key: repeated, ...position(text, at) };
}

/**
 * Where `text` stops being JSON: the position (1-based) of the first character that cannot stand where it
 * stands, or of the end of a text that breaks off. Null for a text that is JSON. The same place in every
 * engine, which the message of JSON.parse is not.
 */
export function findSyntaxError(text: string): { line: number; col: number } | null {
  const at = walk(text, {});
  return at < 0 ? null : position(text, at);
}
