import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FT, feetToMetres, formatDistance, formatFeet, formatFeetChip, formatPast, metresToFeet, shownFeet } from './units.ts';

test('formatFeetChip writes the same numbers as formatFeet in one line', () => {
  assert.equal(formatFeetChip(30), '9 м · 30 фт');
  assert.equal(formatFeetChip(7.5), '2,3 м · 7,5 фт');
});

test('a foot is 0.3048 metres, both ways', () => {
  assert.equal(FT, 0.3048);
  assert.equal(feetToMetres(30), 9.144);
  assert.equal(metresToFeet(9.144), 30);
  assert.equal(feetToMetres(0), 0);
  for (const ft of [1, 5, 30, 60, 120, 1000]) assert.ok(Math.abs(metresToFeet(feetToMetres(ft)) - ft) < 1e-9);
});

test('a cell of a metre and a half reads as five feet, however many of them', () => {
  assert.equal(formatDistance(1.5), '1,5 м (5 фт)');
  for (const cells of [1, 2, 3, 6, 24, 100]) assert.ok(formatDistance(cells * 1.5).endsWith(` м (${cells * 5} фт)`));
  assert.equal(formatDistance(0), '0 м (0 фт)');
  assert.equal(formatDistance(1.5 * Math.SQRT2), '2,1 м (7 фт)');
  assert.equal(formatDistance(0.04), '0 м (0 фт)');
  assert.equal(formatDistance(1234.56), '1234,6 м (4115 фт)');
});

test('a length of the rules reads the same as so many cells', () => {
  assert.equal(formatFeet(30), '9 м (30 фт)');
  assert.equal(formatFeet(5), formatDistance(1.5));
  assert.equal(formatFeet(60), '18 м (60 фт)');
  assert.equal(formatFeet(0), '0 м (0 фт)');
  assert.equal(formatFeet(120), '36 м (120 фт)');
  assert.equal(formatFeet(7.5), '2,3 м (7,5 фт)', 'a tenth that is given stays');
  assert.equal(formatFeet(30.04), '9 м (30 фт)');
});

test('beside a range the text says what the rule says: no more than it when it is reached, more when it is not', () => {
  // the rule counts by the exact foot: 36.5 m are 119.8 ft, though 122 to read
  const by = (m: number, range: number) => formatDistance(m, [range, m / FT - range <= 0.5]);
  assert.equal(formatDistance(36.5), '36,5 м (122 фт)');
  assert.equal(by(36.5, 120), '36 м (120 фт)');
  assert.equal(by(36, 120), '36 м (120 фт)');
  assert.equal(by(36.8, 120), '36,8 м (123 фт)');
  assert.equal(by(9.1, 30), '9 м (30 фт)', 'the feet of the range: its metres too');
  assert.equal(by(2.3, 7.5), formatFeet(7.5));
  assert.equal(by(1.65, 5), '1,5 м (5 фт)', 'the half of a foot the rule forgives');
  assert.equal(by(1.7, 5), '1,7 м (6 фт)');
  for (let m = 0; m < 80; m += 0.01) {
    for (const range of [5, 7.5, 30, 60, 120, 200]) {
      const reached = m / FT - range <= 0.5;
      assert.ok((shownFeet(m, [range, reached]) <= range) === reached, `${m} m at ${range} ft`);
      const metres = Number.parseFloat(formatDistance(m, [range, reached]).replace(',', '.'));
      assert.ok((metres <= Number.parseFloat(formatFeet(range).replace(',', '.'))) === reached, `the metres: ${m} m at ${range} ft`);
    }
  }
  // the last one weighs most: near without disadvantage, then the range
  assert.equal(shownFeet(36.5, [60, false], [120, true]), 120);
  assert.equal(shownFeet(18.4, [60, true], [120, true]), 60);
});

test('how far past a range is what the two lengths beside it differ by', () => {
  // 25 cells at a range of 120 ft: 37.5 m, 123 exact feet, 125 to read
  assert.equal(formatPast(37.5 / FT - 120, 120), '1,5 м (5 фт)');
  assert.equal(formatPast(0.51, 5), '0,3 м (1 фт)');
  assert.equal(formatPast(10, null), '3 м (10 фт)');
});
