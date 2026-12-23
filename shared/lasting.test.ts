// What a lasting effect adds to Защита while it lasts: shown with its source, never written into the sheet.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lastingDefense } from './lasting.ts';
import { HIDDEN_FEATURE } from './sheet-calc.ts';

const BASE = { value: 12, parts: [{ label: 'База', n: 10, base: true as const }, { label: 'Ловкость', n: 2 }], override: null };
const MODS = [0, 2, 1, 1, 3, -1];

test('"ce" adds the modifier of the stat of cursed energy, a number itself; each with its source and how long it lasts', () => {
  const d = lastingDefense(BASE, [
    { name: 'Реакция: защита', defense: 'ce', ends: { left: 1, of: 1 } },
    { name: null, defense: -1, ends: null },
    { name: 'Без прибавки', ends: null },
  ], MODS, 4);
  assert.equal(d.value, 14);
  assert.deepEqual(d.parts.slice(2), [
    { label: 'Реакция: защита', n: 3, note: 'последний раунд' },
    { label: HIDDEN_FEATURE, n: -1, note: 'пока не снимут' },
  ]);
  assert.equal(BASE.parts.length, 2, 'the number the server sent is not changed');
});

test('without a stat of cursed energy "ce" adds 0; with no addend the number is the one the server sent; an override still takes it', () => {
  assert.equal(lastingDefense(BASE, [{ name: 'Р', defense: 'ce', ends: null }], MODS, null).value, 12);
  assert.equal(lastingDefense(BASE, [], MODS, 4), BASE);
  const pinned = { ...BASE, value: 15, override: 15 };
  assert.equal(lastingDefense(pinned, [{ name: 'Р', defense: 'ce', ends: null }], MODS, 4).value, 18);
});
