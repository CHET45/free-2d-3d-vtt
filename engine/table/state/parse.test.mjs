import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMax, parseNumber, parseText } from './parse.ts';

const HP = { min: -9999, max: 99999 };

test('a plain number sets the value', () => {
  assert.equal(parseNumber('23', 31, HP), 23);
  assert.equal(parseNumber('  7 ', 31, HP), 7);
  assert.equal(parseNumber('0', 31, HP), 0);
  assert.equal(parseNumber('007', 31, HP), 7);
});

test('without `relative` a sign is part of the number', () => {
  assert.equal(parseNumber('-7', 31, HP), -7);
  assert.equal(parseNumber('+5', 31, HP), 5);
});

test('with `relative` a sign changes the current value', () => {
  const o = { ...HP, relative: true };
  assert.equal(parseNumber('-7', 31, o), 24);
  assert.equal(parseNumber('+5', 31, o), 36);
  assert.equal(parseNumber('- 7', 31, o), 24);
  assert.equal(parseNumber('+0', 31, o), 31);
  assert.equal(parseNumber('12', 31, o), 12);
});

test('a typographic minus and an en dash count as a minus', () => {
  const o = { ...HP, relative: true };
  assert.equal(parseNumber('\u{2212}7', 31, o), 24);
  assert.equal(parseNumber('\u{2013}7', 31, o), 24);
  assert.equal(parseNumber('\u{2212}3', 0, HP), -3);
});

test('the result is clamped to the range', () => {
  assert.equal(parseNumber('500', 0, { min: 0, max: 99 }), 99);
  assert.equal(parseNumber('-5', 0, { min: 0, max: 99 }), 0);
  assert.equal(parseNumber('-50', 10, { min: 0, max: 99, relative: true }), 0);
  assert.equal(parseNumber('+500', 10, { min: 0, max: 99, relative: true }), 99);
  assert.equal(parseNumber('9'.repeat(400), 0, { min: 0, max: 99 }), 99);
});

test('a zero never comes back negative', () => {
  assert.ok(Object.is(parseNumber('-0', 5, HP), 0));
  assert.ok(Object.is(parseNumber('-5', 5, { ...HP, relative: true }), 0));
});

test('anything that is not a whole number is unreadable', () => {
  for (const raw of ['', '   ', 'abc', '1.5', '1,5', '1e3', '--3', '+-3', '3-', '12 3', '0x10', 'NaN', 'Infinity', '+', '-']) {
    assert.equal(parseNumber(raw, 31, { ...HP, relative: true }), undefined, JSON.stringify(raw));
  }
});

test('text is trimmed and cut to the limit', () => {
  assert.equal(parseText('  Юлий  ', { max: 60 }), 'Юлий');
  assert.equal(parseText('abcdef', { max: 3 }), 'abc');
  assert.equal(parseText('ab   cd', { max: 3 }), 'ab');
  assert.equal(parseText('', { max: 60 }), '');
  assert.equal(parseText('   ', { max: 60 }), '');
});

test('a cut never leaves half of a character', () => {
  assert.equal(parseText('ab\u{1f642}', { max: 3 }), 'ab');
  assert.equal(parseText('a\u{1f642}', { max: 3 }), 'a\u{1f642}');
});

test('an empty text is refused only when one is required', () => {
  assert.equal(parseText('   ', { max: 60, required: true }), undefined);
  assert.equal(parseText('', { max: 60, required: true }), undefined);
  assert.equal(parseText(' x ', { max: 60, required: true }), 'x');
});

test('an empty maximum means no limit', () => {
  const o = { min: 0, max: 999 };
  assert.equal(parseMax('', o), null);
  assert.equal(parseMax('   ', o), null);
  assert.equal(parseMax('12', o), 12);
  assert.equal(parseMax('5000', o), 999);
  assert.equal(parseMax('abc', o), undefined);
});

test('a maximum is never read as a change', () => {
  assert.equal(parseMax('+5', { min: 0, max: 999 }), 5);
  assert.equal(parseMax('-5', { min: 0, max: 999 }), 0);
});
