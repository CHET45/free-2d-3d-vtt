import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asAssetId, asColor, asId, asInt, asNumber, asString, asVec3, copyJson, isPlainObject } from './checkers.ts';
import type { Issue, IssueCode } from './issue.ts';
import { LIMITS } from './limits.ts';
import { mulberry32 } from './rng.ts';

/** Runs a checker and insists on the contract: a value and no issue, or null and exactly one error at the path. */
function run<T>(check: (path: string, out: Issue[]) => T | null): { value: T | null; code: IssueCode | null; msg: string } {
  const out: Issue[] = [];
  const value = check('/field', out);
  if (value !== null) {
    assert.deepEqual(out, []);
    return { value, code: null, msg: '' };
  }
  assert.equal(out.length, 1);
  assert.equal(out[0].path, '/field');
  assert.equal(out[0].level, 'error');
  assert.ok(out[0].msg.length > 0 && !out[0].msg.includes('\n'));
  return { value: null, code: out[0].code, msg: out[0].msg };
}

const str = (v: unknown, max = 60, o?: { min?: number; multiline?: boolean }) => run((p, out) => asString(v, max, p, out, o));

test('asString returns a string and refuses everything else', () => {
  assert.equal(str('Рин').value, 'Рин');
  assert.equal(str('').value, '');
  for (const v of [5, null, undefined, true, {}, ['a']]) assert.equal(str(v).code, 'type');
});

test('asString cleans a single line: one space between words, no edges, no controls, no bidi overrides', () => {
  assert.equal(str('  Рин \t Осокина \n').value, 'Рин Осокина');
  assert.equal(str('Рин\r\nОсокина').value, 'Рин Осокина');
  assert.equal(str('Ри\u{0}н\u{7}\u{9b}').value, 'Рин');
  assert.equal(str('\u{202e}Рин\u{202c}\u{2066}\u{2069}').value, 'Рин');
  assert.equal(str('Рин\u{a0}\u{2028}Осокина').value, 'Рин Осокина');
});

test('asString composes characters and keeps joiners, so a combined emoji stays one sign', () => {
  assert.equal(str('\u{438}\u{306}').value, '\u{439}');
  const family = '\u{1f468}\u{200d}\u{1f469}\u{200d}\u{1f467}';
  assert.equal(str(family).value, family);
});

test('asString composes after the cleaning, so a text read twice is the same text', () => {
  // the control goes, and the letter and its accent, neighbours now, become one character
  assert.equal(str('a\u{0}\u{301}').value, '\u{e1}');
  assert.equal(str('a\u{202e}\u{301}').value, '\u{e1}');
  assert.equal(str('a\u{0}\u{301}', 2000, { multiline: true }).value, '\u{e1}');
  assert.equal(str('a\u{202c}\u{301}\nb', 2000, { multiline: true }).value, '\u{e1}\nb');
});

test('asString replaces half of a surrogate pair, which no file can store', () => {
  assert.equal(str('a\u{d83d}b').value, 'a\u{fffd}b');
  assert.equal(str('\u{1f642}').value, '\u{1f642}');
});

test('asString keeps the lines and tabs of a multiline text and nothing else unseen', () => {
  const text = (v: string) => str(v, 2000, { multiline: true }).value;
  assert.equal(text('первая\nвторая\tс табом\n\nчетвёртая  с двумя пробелами '), 'первая\nвторая\tс табом\n\nчетвёртая  с двумя пробелами ');
  assert.equal(text('a\r\nb\rc\u{2028}d\u{2029}e'), 'a\nb\nc\nd\ne');
  assert.equal(text('a\u{0}b\u{b}c\u{85}d\u{202e}e'), 'abcde');
  assert.equal(text('  с краями  '), '  с краями  ');
});

test('asString never cuts: a text over the limit is an error, at the limit it passes', () => {
  assert.equal(str('я'.repeat(60)).value, 'я'.repeat(60));
  const over = str('я'.repeat(61));
  assert.equal(over.code, 'length');
  assert.match(over.msg, /60/);
  assert.match(over.msg, /61/);
  // measured after cleaning: the spaces around do not count
  assert.equal(str(' ' + 'я'.repeat(60) + ' ').value, 'я'.repeat(60));
});

test('5 000 fuzzed strings: what asString returned passes the same check unchanged', () => {
  const rnd = mulberry32(20261113);
  const pieces = [
    'a', 'e', 'и', 'е', ' ', '  ', '\t', '\n', '\r', '\u{a0}', '\u{2028}',
    '\u{300}', '\u{301}', '\u{306}', '\u{308}', '\u{323}',
    '\u{0}', '\u{7}', '\u{9b}', '\u{202e}', '\u{2066}', '\u{200d}', '\u{d83d}', '\u{1f642}', '\u{1100}', '\u{1161}',
  ];
  for (let i = 0; i < 5000; i++) {
    let raw = '';
    for (let n = 1 + Math.floor(rnd() * 10); n > 0; n--) raw += pieces[Math.floor(rnd() * pieces.length)];
    for (const multiline of [false, true]) {
      const once = str(raw, 100, { multiline }).value;
      assert.ok(once !== null, JSON.stringify(raw));
      assert.equal(str(once, 100, { multiline }).value, once, JSON.stringify(raw));
      assert.equal(once.normalize('NFC'), once, JSON.stringify(raw));
    }
  }
});

test('asString enforces a minimum when asked', () => {
  assert.equal(str('', 60, { min: 1 }).code, 'length');
  assert.equal(str('   ', 60, { min: 1 }).code, 'length');
  assert.equal(str('a', 60, { min: 1 }).value, 'a');
  assert.equal(str('ab', 60, { min: 3 }).code, 'length');
});

const int = (v: unknown, range: readonly [number, number] = [0, 99]) => run((p, out) => asInt(v, range, p, out));

test('asInt takes whole numbers inside the range, ends included', () => {
  for (const v of [0, 1, 50, 99]) assert.equal(int(v).value, v);
  assert.equal(int(-9999, LIMITS.hp).value, -9999);
  assert.ok(Object.is(int(-0).value, 0));
});

test('asInt says what is wrong: not a number, not whole, out of range', () => {
  for (const v of ['5', null, undefined, true, [], {}, NaN, Infinity, -Infinity]) assert.equal(int(v).code, 'type');
  assert.equal(int(1.5).code, 'type');
  const high = int(400);
  assert.equal(high.code, 'range');
  assert.equal(high.msg, 'число от 0 до 99, а здесь 400');
  assert.equal(int(-1).code, 'range');
  assert.equal(int(100).code, 'range');
});

const num = (v: unknown, range: readonly [number, number] = [0.2, 6], decimals = 2) => run((p, out) => asNumber(v, range, decimals, p, out));

test('asNumber takes finite numbers inside the range and rounds them', () => {
  assert.equal(num(1).value, 1);
  assert.equal(num(0.2).value, 0.2);
  assert.equal(num(6).value, 6);
  assert.equal(num(1.23456).value, 1.23);
  assert.equal(num(1.005, [0, 10], 1).value, 1);
  assert.equal(num(-1.23456, [-10, 10], 3).value, -1.235);
  assert.equal(num(2.5, [0, 10], 0).value, 3);
  assert.ok(Object.is(num(-0.0001, [-1, 1], 3).value, 0));
});

test('asNumber refuses what is not a finite number and what is out of range', () => {
  for (const v of ['1', null, undefined, false, [], {}, NaN, Infinity]) assert.equal(num(v).code, 'type');
  assert.equal(num(0.19).code, 'range');
  assert.equal(num(6.01).code, 'range');
  assert.match(num(9).msg, /0\.2.*6.*9/);
});

test('asColor wants #rrggbb and stores it in lower case', () => {
  assert.equal(run((p, out) => asColor('#C8644A', p, out)).value, '#c8644a');
  assert.equal(run((p, out) => asColor('#000000', p, out)).value, '#000000');
  for (const v of ['#fff', 'c8644a', '#c8644a80', '#gggggg', ' #c8644a', 'red', '', 0xc8644a, null, undefined]) {
    assert.equal(run((p, out) => asColor(v, p, out)).code, 'format', String(v));
  }
});

const vec = (v: unknown) => run((p, out) => asVec3(v, p, out));

test('asVec3 takes three finite numbers inside the world and rounds them to millimetres', () => {
  assert.deepEqual(vec([1.5, 0, -2.25]).value, [1.5, 0, -2.25]);
  assert.deepEqual(vec([1.23456, -0.00049, 2000]).value, [1.235, 0, 2000]);
  const rounded = vec([-0.0001, 0, 0]).value;
  assert.ok(rounded !== null && Object.is(rounded[0], 0));
  const input = [1, 2, 3];
  assert.notEqual(vec(input).value, input);
});

test('asVec3 refuses another shape, and a point outside the world', () => {
  for (const v of [null, undefined, 5, 'abc', {}, [], [1, 2], [1, 2, 3, 4], [1, '2', 3], [1, NaN, 3], [1, Infinity, 3], [1, null, 3]]) {
    assert.equal(vec(v).code, 'type', JSON.stringify(v));
  }
  assert.equal(vec([0, 2000.5, 0]).code, 'range');
  assert.equal(vec([-2001, 0, 0]).code, 'range');
  const holes = new Array(3);
  assert.equal(vec(holes).code, 'type');
});

test('asId and asAssetId pass ids through and say what they wanted', () => {
  assert.equal(run((p, out) => asId('bolotnik-2', p, out)).value, 'bolotnik-2');
  for (const v of ['Rin', '', 'con', 'a b', 5, null]) assert.equal(run((p, out) => asId(v, p, out)).code, 'format');

  const image = '3fa9c1d2e4b5a6978812.webp';
  const model = '3fa9c1d2e4b5a6978812.glb';
  assert.equal(run((p, out) => asAssetId(image, 'image', p, out)).value, image);
  assert.equal(run((p, out) => asAssetId(model, 'model', p, out)).value, model);
  assert.equal(run((p, out) => asAssetId(model, 'image', p, out)).code, 'format');
  assert.equal(run((p, out) => asAssetId(image, 'model', p, out)).code, 'format');
  for (const v of ['portrait.png', '', 5, null, undefined]) assert.equal(run((p, out) => asAssetId(v, 'image', p, out)).code, 'format');
});

test('isPlainObject is true for what JSON calls an object and for nothing else', () => {
  assert.ok(isPlainObject({}));
  assert.ok(isPlainObject({ a: 1 }));
  assert.ok(isPlainObject(Object.create(null)));
  assert.ok(isPlainObject(JSON.parse('{"__proto__": 1}')));
  for (const v of [null, undefined, 5, 'a', true, [], [1], new Date(), new Map(), new Uint8Array(2), () => 0, new (class Box {})()]) {
    assert.equal(isPlainObject(v), false);
  }
});

test('copyJson gives a deep copy that shares nothing with the original and keeps the key order', () => {
  const source = { z: 1, a: [1, 'two', null, true, { deep: [[]] }], m: { y: 0.5, x: 'текст' }, n: null };
  const copy = copyJson(source);
  assert.deepEqual(copy, source);
  assert.equal(JSON.stringify(copy), JSON.stringify(source));
  assert.notEqual(copy, source);
  source.a.push('later');
  source.m.x = 'changed';
  assert.equal(JSON.stringify(copy), '{"z":1,"a":[1,"two",null,true,{"deep":[[]]}],"m":{"y":0.5,"x":"текст"},"n":null}');
  for (const leaf of [null, true, false, 0, -1.5, '', 'text']) assert.equal(copyJson(leaf), leaf);
  assert.ok(Object.is(copyJson(-0), 0));
});

test('copyJson answers undefined for anything JSON cannot hold', () => {
  const bad = [
    undefined, NaN, Infinity, 5n, Symbol('s'), () => 0, new Date(), new Map(), new Uint8Array(1), new (class Box {})(),
    { a: undefined }, { a: NaN }, [1, undefined], new Array(2), { a: { b: [() => 0] } },
  ];
  for (const v of bad) assert.equal(copyJson(v), undefined);
});

test('copyJson refuses the keys that could reach a prototype', () => {
  assert.equal(copyJson(JSON.parse('{"__proto__": {"polluted": true}}')), undefined);
  assert.equal(copyJson(JSON.parse('{"a": {"constructor": 1}}')), undefined);
  assert.equal(copyJson(JSON.parse('{"a": [{"prototype": null}]}')), undefined);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test('copyJson survives a loop and a value nested without end', () => {
  const loop: Record<string, unknown> = {};
  loop.self = loop;
  assert.equal(copyJson(loop), undefined);
  let deep: unknown = 1;
  for (let i = 0; i < 100_000; i++) deep = [deep];
  assert.equal(copyJson(deep), undefined);
  let shallow: unknown = 1;
  for (let i = 0; i < 20; i++) shallow = { next: shallow };
  assert.deepEqual(copyJson(shallow), shallow);
});

test('no checker throws, whatever JSON it is given', () => {
  const rnd = mulberry32(20261113);
  const pick = <T>(list: T[]): T => list[Math.floor(rnd() * list.length)];
  const leaves = [null, true, false, 0, -0, 1, -1, 0.5, 1e21, -1e21, 2001, '', 'a', 'Рин', '#c8644a', 'x'.repeat(100), '\u{0}\u{202e}\u{d800}', 'curse-2', '3fa9c1d2e4b5a6978812.png'];
  const value = (depth: number): unknown => {
    const roll = rnd();
    if (depth > 3 || roll < 0.5) return pick(leaves);
    if (roll < 0.75) return Array.from({ length: Math.floor(rnd() * 5) }, () => value(depth + 1));
    return Object.fromEntries(Array.from({ length: Math.floor(rnd() * 4) }, (_, i) => [pick(['a', 'b', 'kind', '__proto__']) + i, value(depth + 1)]));
  };
  for (let i = 0; i < 3000; i++) {
    const v = value(0);
    const out: Issue[] = [];
    const results = [
      asString(v, 20, '/s', out), asString(v, 20, '/m', out, { min: 1, multiline: true }), asInt(v, [0, 99], '/i', out),
      asNumber(v, [-5, 5], 3, '/n', out), asColor(v, '/c', out), asVec3(v, '/v', out), asId(v, '/id', out),
      asAssetId(v, 'image', '/a', out), asAssetId(v, 'model', '/g', out),
    ];
    assert.equal(out.length, results.filter((r) => r === null).length);
    for (const issue of out) assert.equal(issue.level, 'error');
    isPlainObject(v);
    const copy = copyJson(v);
    if (copy !== undefined) assert.equal(JSON.stringify(copy), JSON.stringify(v));
  }
});
