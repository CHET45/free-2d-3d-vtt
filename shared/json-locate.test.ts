import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findDuplicateKey, findSyntaxError, locate } from './json-locate.ts';
import { mulberry32 } from './rng.ts';

const FILE = [
  '{',
  '  "v": 1,',
  '  "name": "Удар {с} [скобками] и \\"кавычками\\": 1, 2",',
  '  "icon": { "glyph": "*", "color": "#4aa3ff" },',
  '  "range": 5,',
  '  "fx": {',
  '    "blocks": [',
  '      { "type": "aura", "dur": 0.7 },',
  '      { "type": "strike", "id": "punch", "at": [0.25, -1e3, true, null] }',
  '    ]',
  '  },',
  '  "a/b": { "m~n": [], "": "пустой ключ" },',
  '  "1": "ключ, похожий на номер"',
  '}',
  '',
].join('\n');

/** Line and column of the first place where `needle` stands in `text`, counted here and not by the code under test. */
function where(text: string, needle: string, shift = 0): { line: number; col: number } {
  const at = text.indexOf(needle);
  assert.ok(at >= 0, `the sample has no ${needle}`);
  const before = text.slice(0, at + shift).split('\n');
  return { line: before.length, col: before[before.length - 1].length + 1 };
}

test('locate finds the top value and the members of the top object', () => {
  assert.deepEqual(locate(FILE, ''), { line: 1, col: 1 });
  assert.deepEqual(locate(FILE, '/v'), { line: 2, col: 8 });
  assert.deepEqual(locate(FILE, '/range'), where(FILE, '"range": 5', 9));
  assert.deepEqual(locate(FILE, '/name'), { line: 3, col: 11 });
});

test('locate walks into nested objects and arrays', () => {
  assert.deepEqual(locate(FILE, '/icon/color'), where(FILE, '"#4aa3ff"'));
  assert.deepEqual(locate(FILE, '/fx'), where(FILE, '"fx": {', 6));
  assert.deepEqual(locate(FILE, '/fx/blocks'), where(FILE, '"blocks": [', 10));
  assert.deepEqual(locate(FILE, '/fx/blocks/0'), where(FILE, '{ "type": "aura"'));
  assert.deepEqual(locate(FILE, '/fx/blocks/0/dur'), where(FILE, '0.7'));
  assert.deepEqual(locate(FILE, '/fx/blocks/1/id'), where(FILE, '"punch"'));
  assert.deepEqual(locate(FILE, '/fx/blocks/1/at/0'), where(FILE, '0.25'));
  assert.deepEqual(locate(FILE, '/fx/blocks/1/at/1'), where(FILE, '-1e3'));
  assert.deepEqual(locate(FILE, '/fx/blocks/1/at/2'), where(FILE, 'true, null'));
  assert.deepEqual(locate(FILE, '/fx/blocks/1/at/3'), where(FILE, 'null]'));
});

test('locate is not misled by braces, brackets, commas and quotes inside a string', () => {
  // the name holds every structural character; what follows it is still found where it stands
  assert.deepEqual(locate(FILE, '/icon'), where(FILE, '{ "glyph"'));
  assert.deepEqual(locate(FILE, '/icon/glyph'), where(FILE, '"*"'));
});

test('locate reads escaped pointer segments, an empty key and a key that looks like an index', () => {
  assert.deepEqual(locate(FILE, '/a~1b'), where(FILE, '{ "m~n"'));
  assert.deepEqual(locate(FILE, '/a~1b/m~0n'), where(FILE, '[],'));
  assert.deepEqual(locate(FILE, '/a~1b/'), where(FILE, '"пустой ключ"'));
  assert.deepEqual(locate(FILE, '/1'), where(FILE, '"ключ, похожий на номер"'));
});

test('locate compares keys by what they say, not by how they are spelled', () => {
  const text = '{ "\\u0444x": 1, "a\\"b": 2, "c\\\\d": 3, "e\\/f": 4 }';
  assert.deepEqual(locate(text, '/фx'), where(text, '1,'));
  assert.deepEqual(locate(text, '/a"b'), where(text, '2,'));
  assert.deepEqual(locate(text, '/c\\d'), where(text, '3,'));
  assert.deepEqual(locate(text, '/e~1f'), where(text, '4 }'));
});

test('locate answers null for what is not there', () => {
  for (const pointer of [
    '/nope', '/fx/nope', '/fx/blocks/2', '/fx/blocks/-1', '/fx/blocks/01', '/fx/blocks/1.0', '/fx/blocks/x', '/fx/blocks/-',
    '/v/deeper', '/name/0', 'v', 'fx/blocks', '/icon/', '/a/b', '/a~2b', '/a~',
  ]) {
    assert.equal(locate(FILE, pointer), null, pointer);
  }
});

test('locate answers null for a text that breaks before the place, and still finds what stands before the break', () => {
  const broken = '{\n  "a": [1, 2],\n  "b": ,\n  "c": 3\n}';
  assert.deepEqual(locate(broken, '/a/1'), { line: 2, col: 12 });
  assert.equal(locate(broken, '/c'), null);
  for (const text of ['', '   ', 'nonsense', '{"a":']) assert.equal(locate(text, '/a'), null);
  assert.equal(locate('', ''), null);
});

test('locate counts a CRLF line end as one line and leaves a byte order mark out of the column', () => {
  const crlf = '{\r\n  "a": 1,\r\n  "b": {\r\n    "c": [10, 20]\r\n  }\r\n}\r\n';
  assert.deepEqual(locate(crlf, '/a'), { line: 2, col: 8 });
  assert.deepEqual(locate(crlf, '/b/c/1'), { line: 4, col: 15 });
  const marked = '\u{feff}{ "a": 1,\n  "b": 2 }';
  assert.deepEqual(locate(marked, ''), { line: 1, col: 1 });
  assert.deepEqual(locate(marked, '/a'), { line: 1, col: 8 });
  assert.deepEqual(locate(marked, '/b'), { line: 2, col: 8 });
});

test('locate takes any JSON value at the top', () => {
  assert.deepEqual(locate('  [1, [2, 3]]', '/1/0'), { line: 1, col: 8 });
  assert.deepEqual(locate('\n\n  "text"', ''), { line: 3, col: 3 });
  assert.deepEqual(locate('42', ''), { line: 1, col: 1 });
  assert.equal(locate('42', '/0'), null);
});

test('findDuplicateKey answers null for a text without a repeated key', () => {
  assert.equal(findDuplicateKey(FILE), null);
  // the same key in two objects is not a repeat
  assert.equal(findDuplicateKey('[{ "id": 1, "p": { "id": 2 } }, { "id": 3 }]'), null);
  assert.equal(findDuplicateKey('{ "a": { "a": { "a": 1 } }, "b": [{ "a": 1 }, { "a": 2 }] }'), null);
  for (const text of ['{}', '[]', '1', '"a"', 'null']) assert.equal(findDuplicateKey(text), null);
});

test('findDuplicateKey reports the second spelling of the first repeated key', () => {
  const text = '{\n  "hp": 10,\n  "hpMax": 12,\n  "hp": 7,\n  "hpMax": 1\n}';
  assert.deepEqual(findDuplicateKey(text), { key: 'hp', line: 4, col: 3 });
});

test('findDuplicateKey looks into nested objects and into arrays', () => {
  const nested = '{ "vitals": { "counters": [\n  { "id": "a", "cur": 1 },\n  { "id": "b", "cur": 1, "id": "c" }\n] } }';
  assert.deepEqual(findDuplicateKey(nested), { key: 'id', line: 3, col: 26 });
  // a repeat deeper in the text that comes first wins over a later repeat at the top
  const two = '{ "a": { "x": 1, "x": 2 }, "b": 1, "b": 2 }';
  assert.deepEqual(findDuplicateKey(two), { key: 'x', line: 1, col: 18 });
});

test('findDuplicateKey compares keys by what they say', () => {
  assert.deepEqual(findDuplicateKey('{ "a": 1, "\\u0061": 2 }'), { key: 'a', line: 1, col: 11 });
  assert.deepEqual(findDuplicateKey('{ "x\\/y": 1, "x/y": 2 }'), { key: 'x/y', line: 1, col: 14 });
  assert.equal(findDuplicateKey('{ "a": 1, "A": 2, "a ": 3 }'), null);
  assert.deepEqual(findDuplicateKey('{ "": 1, "": 2 }'), { key: '', line: 1, col: 10 });
  // names of the object prototype are ordinary keys here
  assert.equal(findDuplicateKey('{ "constructor": 1, "toString": 2, "__proto__": 3 }'), null);
  assert.deepEqual(findDuplicateKey('{ "__proto__": 1, "__proto__": 2 }'), { key: '__proto__', line: 1, col: 19 });
});

test('findDuplicateKey answers null for a text that is not JSON up to the repeat', () => {
  assert.equal(findDuplicateKey('{ "a": 1, "b": , "a": 2 }'), null);
  assert.equal(findDuplicateKey(''), null);
  // a repeat before the break is still a repeat
  assert.deepEqual(findDuplicateKey('{ "a": 1, "a": 2, "b": }'), { key: 'a', line: 1, col: 11 });
});

test('findSyntaxError answers null for JSON', () => {
  for (const text of [
    FILE, '{}', '[]', ' \t\r\n 0 \n', '-0.5e+10', '"\\u00e9\\n\\t\\"\\\\\\/\\b\\f\\r"', 'true', 'false', 'null', '[[], {}, [{}]]',
    '{"a":{"b":{"c":[1,2,{"d":null}]}}}', '1E5', '1e-5', '0', '-0', '0.0', '"\u{1f642}"', '"\\ud800"', '\u{feff}{ "a": 1 }',
  ]) {
    assert.equal(findSyntaxError(text), null, JSON.stringify(text));
  }
});

test('findSyntaxError points at the first character that cannot stand there', () => {
  const cases: Array<[string, number, number]> = [
    ['{"a":1,}', 1, 8],
    ['{ a: 1 }', 1, 3],
    ['{"a":1', 1, 7],
    ['', 1, 1],
    ['   ', 1, 4],
    ['abc', 1, 1],
    ['[1,2', 1, 5],
    ['{"a":"x\ny"}', 1, 8],
    ['{"a":1} x', 1, 9],
    ['{"a":01}', 1, 7],
    ['-', 1, 2],
    ['1.', 1, 3],
    ['1e', 1, 3],
    ['1e+', 1, 4],
    ['"abc', 1, 5],
    ['{"a":"\\q"}', 1, 8],
    ['{"a":"\\u12G4"}', 1, 11],
    ['tru', 1, 4],
    ['trux', 1, 4],
    ['[1 2]', 1, 4],
    ['{"a" 1}', 1, 6],
    ['{"a":1 "b":2}', 1, 8],
    ['{,}', 1, 2],
    ['[,]', 1, 2],
    ['{"a":}', 1, 6],
    ["{'a':1}", 1, 2],
    ['[1,]', 1, 4],
    ['NaN', 1, 1],
    ['+1', 1, 1],
    ['.5', 1, 1],
    ['0x10', 1, 2],
    ['"\t"', 1, 2],
    ['{"a":1}}', 1, 8],
    ['[[[[', 1, 5],
    [']', 1, 1],
    ['{"a":truefalse}', 1, 10],
    ['2 3', 1, 3],
    ['{"a":- 1}', 1, 7],
    ['{"a":1.e5}', 1, 8],
    ['{"a":1.5e}', 1, 10],
    ['{"a":-01}', 1, 8],
    ['\u{a0}{}', 1, 1],
    ['{\n  "a": 1,\n  "b": [1, 2,\n  }\n', 4, 3],
    ['{\r\n  "a": 1,\r\n  "b": \r\n}', 4, 1],
    ['{\n  "a": 1\n  "b": 2\n}', 3, 3],
  ];
  for (const [text, line, col] of cases) assert.deepEqual(findSyntaxError(text), { line, col }, JSON.stringify(text));
});

test('findSyntaxError agrees with the engine wherever the engine names a place', () => {
  const texts = [
    '{"a":1,}', '{ a: 1 }', '{"a":1', '[1,2', '{"a":"x\ny"}', '{"a":1} x', '{"a":01}', '-', '1.', '1e', '"abc', '{"a":"\\q"}',
    '{"a":"\\u12G4"}', '[1 2]', '{"a" 1}', '{,}', "{'a':1}", '0x10', '{"a":1}}', '{"a":truefalse}', '2 3', '{"a":-}', '{"a":1.e5}',
    '{\n "a": [1, 2\n "b": 3 }', '{\n\n\n  "a": "\\x" }',
  ];
  let compared = 0;
  for (const text of texts) {
    let message = '';
    try {
      JSON.parse(text);
    } catch (err) {
      message = String((err as Error).message);
    }
    const m = /\(line (\d+) column (\d+)\)/.exec(message);
    if (!m) continue;
    compared++;
    assert.deepEqual(findSyntaxError(text), { line: Number(m[1]), col: Number(m[2]) }, JSON.stringify(text));
  }
  assert.ok(compared >= 15, `the engine named a place in only ${compared} messages`);
});

test('a text nested a hundred thousand levels deep is scanned without running out of stack', () => {
  const depth = 100_000;
  const arrays = '['.repeat(depth) + '7' + ']'.repeat(depth);
  assert.equal(findSyntaxError(arrays), null);
  assert.equal(findDuplicateKey(arrays), null);
  assert.deepEqual(locate(arrays, '/0'.repeat(depth)), { line: 1, col: depth + 1 });
  const objects = '{"a":'.repeat(depth) + '{"k":1,"k":2}' + '}'.repeat(depth);
  assert.equal(findSyntaxError(objects), null);
  assert.deepEqual(findDuplicateKey(objects), { key: 'k', line: 1, col: depth * 5 + 8 });
  assert.deepEqual(findSyntaxError('['.repeat(depth)), { line: 1, col: depth + 1 });
});

// ── Properties over random texts ─────────────────────────────────────────────

// No key here holds a backslash. The engine of Node 24.16 reads an escaped key wrongly once it has met a key
// whose characters spell that escape ("\\t" first, then "\tX" comes back as the former), and these tests
// compare with what the engine parsed. Keys with a backslash have their own cases above.
const KEYS = ['a', 'b', 'id', 'имя', '', 'a/b', 'm~n', '0', '1', 'с пробелом', '{', '"', 'x:y', ',', '\u{1f642}'];
const STRINGS = ['', 'x', 'Рин', '{"a": [1, 2]}', ']', '}', ',', ':', '"', '\\', '\n', '\t', '\u{0}', 'a\u{2028}b', '\u{1f642}', '/', '~'];

function randomJson(rnd: () => number, depth: number): unknown {
  const roll = rnd();
  if (depth <= 0 || roll < 0.4) {
    const kind = Math.floor(rnd() * 6);
    if (kind === 0) return null;
    if (kind === 1) return rnd() < 0.5;
    if (kind === 2) return Math.floor(rnd() * 2001) - 1000;
    if (kind === 3) return (rnd() - 0.5) * 10 ** (Math.floor(rnd() * 40) - 20);
    return STRINGS[Math.floor(rnd() * STRINGS.length)];
  }
  const size = Math.floor(rnd() * 5);
  if (roll < 0.65) return Array.from({ length: size }, () => randomJson(rnd, depth - 1));
  const out: Record<string, unknown> = {};
  for (let i = 0; i < size; i++) out[KEYS[Math.floor(rnd() * KEYS.length)]] = randomJson(rnd, depth - 1);
  return out;
}

const segment = (key: string) => key.replace(/~/g, '~0').replace(/\//g, '~1');

/** Prints a value and notes where every value starts: the printer of this test, so the places are not the scanner's own. */
function printNoting(value: unknown, eol: string, wide: boolean): { text: string; starts: Map<string, number> } {
  const starts = new Map<string, number>();
  let text = '';
  const put = (v: unknown, pointer: string, indent: string): void => {
    starts.set(pointer, text.length);
    if (v === null || typeof v !== 'object') {
      text += JSON.stringify(v);
      return;
    }
    const inner = wide ? indent + '  ' : '';
    const gap = wide ? eol + inner : '';
    const entries: Array<[string, unknown]> = Array.isArray(v) ? v.map((item, i) => [String(i), item]) : Object.entries(v);
    text += Array.isArray(v) ? '[' : '{';
    entries.forEach(([key, item], i) => {
      text += (i ? ',' : '') + gap;
      if (!Array.isArray(v)) text += JSON.stringify(key) + (wide ? ': ' : ':');
      put(item, `${pointer}/${segment(key)}`, inner);
    });
    if (entries.length && wide) text += eol + indent;
    text += Array.isArray(v) ? ']' : '}';
  };
  put(value, '', '');
  return { text, starts };
}

function lineCol(text: string, offset: number): { line: number; col: number } {
  const before = text.slice(0, offset).split('\n');
  return { line: before.length, col: before[before.length - 1].length + 1 };
}

test('600 random documents: every value is found exactly where it was printed', () => {
  const rnd = mulberry32(20261113);
  let values = 0;
  for (let n = 0; n < 600; n++) {
    const value = randomJson(rnd, 5);
    const { text, starts } = printNoting(value, n % 3 === 1 ? '\r\n' : '\n', n % 3 !== 2);
    assert.deepEqual(JSON.parse(text), value);
    assert.equal(findSyntaxError(text), null, text);
    assert.equal(findDuplicateKey(text), null, text);
    for (const [pointer, offset] of starts) {
      assert.deepEqual(locate(text, pointer), lineCol(text, offset), `${pointer} in ${text}`);
      values++;
    }
    assert.equal(locate(text, '/no such key anywhere'), null);
  }
  assert.ok(values > 5_000, `only ${values} values were looked up`);
});

test('20 000 damaged documents: the scanner calls a text broken exactly when the engine does', () => {
  const rnd = mulberry32(977);
  const debris = ['{', '}', '[', ']', '"', ',', ':', '\\', ' ', '\n', '0', '1', '9', '-', '+', '.', 'e', 'E', 't', 'n', 'u', 'a', '\t', '\u{0}', '/'];
  let broken = 0;
  for (let n = 0; n < 20_000; n++) {
    const { text } = printNoting(randomJson(rnd, 3), '\n', n % 2 === 0);
    let damaged = text;
    for (let k = 1 + Math.floor(rnd() * 2); k > 0; k--) {
      const at = Math.floor(rnd() * (damaged.length + 1));
      const piece = debris[Math.floor(rnd() * debris.length)];
      const kind = rnd();
      if (kind < 0.4) damaged = damaged.slice(0, at) + piece + damaged.slice(at);
      else if (kind < 0.7) damaged = damaged.slice(0, at) + damaged.slice(at + 1);
      else damaged = damaged.slice(0, at) + piece + damaged.slice(at + 1);
    }
    let parses = true;
    try {
      JSON.parse(damaged);
    } catch {
      parses = false;
    }
    const found = findSyntaxError(damaged);
    assert.equal(found === null, parses, JSON.stringify(damaged));
    if (found) {
      broken++;
      assert.ok(found.line >= 1 && found.col >= 1);
      assert.ok(found.line <= damaged.split('\n').length);
    }
  }
  assert.ok(broken > 5_000, `only ${broken} of the damaged texts were broken`);
});

test('a key repeated in a random document is found at its second spelling', () => {
  const rnd = mulberry32(31337);
  let found = 0;
  for (let n = 0; n < 600; n++) {
    const value = randomJson(rnd, 4);
    const { text, starts } = printNoting(value, '\n', true);
    const parentOf = (pointer: string) => pointer.slice(0, pointer.lastIndexOf('/'));
    // the first object with a member, in text order, gets its first member once more at its end
    const member = [...starts.keys()].find((pointer) => pointer !== '' && text[starts.get(parentOf(pointer)) ?? 0] === '{');
    if (member === undefined) continue;
    const key = unsegment(member.slice(member.lastIndexOf('/') + 1));
    const close = closingBrace(text, starts.get(parentOf(member)) ?? 0);
    const repeated = `${text.slice(0, close)}, ${JSON.stringify(key)}: 0${text.slice(close)}`;
    assert.doesNotThrow(() => JSON.parse(repeated));
    const hit = findDuplicateKey(repeated);
    assert.ok(hit, repeated);
    assert.equal(hit.key, key);
    assert.deepEqual({ line: hit.line, col: hit.col }, lineCol(repeated, close + 2));
    found++;
  }
  assert.ok(found > 200, `only ${found} documents had an object to repeat a key in`);
});

const unsegment = (s: string) => s.replace(/~1/g, '/').replace(/~0/g, '~');

/** Offset of the brace that closes the object opened at `open`: found by parsing ever longer pieces of the text. */
function closingBrace(text: string, open: number): number {
  for (let end = text.indexOf('}', open); end !== -1; end = text.indexOf('}', end + 1)) {
    try {
      JSON.parse(text.slice(open, end + 1));
      return end;
    } catch {
      // not the end yet: this brace stands inside a string or closes a deeper object
    }
  }
  throw new Error('no closing brace');
}
