import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FT, feetToMetres, formatDistance, formatFeet, formatFeetChip, metresToFeet } from './units.ts';

test('formatFeetChip writes the same numbers as formatFeet in one line', () => {
  assert.equal(formatFeetChip(30), '9,1 м · 30 фт');
  assert.equal(formatFeetChip(7.5), '2,3 м · 7,5 фт');
});

test('a foot is 0.3048 metres, both ways', () => {
  assert.equal(FT, 0.3048);
  assert.equal(feetToMetres(30), 9.144);
  assert.equal(metresToFeet(9.144), 30);
  assert.equal(feetToMetres(0), 0);
  for (const ft of [1, 5, 30, 60, 120, 1000]) assert.ok(Math.abs(metresToFeet(feetToMetres(ft)) - ft) < 1e-9);
});

// The read-out of the ruler and of a dragged figurine as it has always looked.
test('formatDistance writes metres, then feet, with a decimal comma', () => {
  assert.equal(formatDistance(4.5), '4,5 м (14,8 фт)');
  assert.equal(formatDistance(0), '0,0 м (0,0 фт)');
  assert.equal(formatDistance(1.524), '1,5 м (5,0 фт)');
  assert.equal(formatDistance(9.144), '9,1 м (30,0 фт)');
  assert.equal(formatDistance(12.34), '12,3 м (40,5 фт)');
  assert.equal(formatDistance(0.04), '0,0 м (0,1 фт)');
  assert.equal(formatDistance(1234.56), '1234,6 м (4050,4 фт)');
});

test('formatFeet writes metres first and the feet as the sheet stores them', () => {
  assert.equal(formatFeet(30), '9,1 м (30 фт)');
  assert.equal(formatFeet(5), '1,5 м (5 фт)');
  assert.equal(formatFeet(60), '18,3 м (60 фт)');
  assert.equal(formatFeet(0), '0,0 м (0 фт)');
  assert.equal(formatFeet(120), '36,6 м (120 фт)');
});

test('formatFeet keeps one decimal of the feet only when there is one', () => {
  assert.equal(formatFeet(7.5), '2,3 м (7,5 фт)');
  assert.equal(formatFeet(30.04), '9,2 м (30 фт)');
  assert.equal(formatFeet(2.25), '0,7 м (2,3 фт)');
});
