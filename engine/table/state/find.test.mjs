import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finds } from './find.ts';

test('every word is looked for in every text, whatever the case and «ё»', () => {
  assert.ok(finds('  ', ['Двор']));
  assert.ok(finds('МОСТ елка', ['Мост у реки', null, 'под ёлкой: ёлка']));
  assert.ok(!finds('мост дом', ['Мост', undefined]));
});
