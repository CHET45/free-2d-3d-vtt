// Easing curves: every curve starts at 0 and ends at 1, so that a block that eases a motion lands where it aims.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EASES } from '../../shared/fx/vocab.ts';
import { ease } from './ease.ts';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

test('every curve runs from 0 to 1', () => {
  for (const name of EASES) {
    near(ease(name, 0), 0);
    near(ease(name, 1), 1);
  }
});

test('the input is clamped to 0..1', () => {
  for (const name of EASES) {
    near(ease(name, -0.5), 0);
    near(ease(name, 1.7), 1);
  }
});

test('the polynomial curves follow their formulas', () => {
  near(ease('linear', 0.3), 0.3);
  near(ease('in', 0.5), 0.25);
  near(ease('out', 0.5), 0.75);
  near(ease('inOut', 0.5), 0.5);
  near(ease('inOut', 0.25), 0.25 * 0.25 * (3 - 0.5));
});

test('back curves overshoot, the elastic one rings past the end', () => {
  assert.ok(ease('inBack', 0.2) < 0, 'inBack winds up below 0');
  assert.ok(ease('outBack', 0.8) > 1, 'outBack overshoots 1');
  let above = false;
  for (let u = 0.05; u < 1; u += 0.05) above ||= ease('outElastic', u) > 1;
  assert.ok(above, 'outElastic passes 1 on the way');
});

test('the expo curves are steep at one end', () => {
  assert.ok(ease('inExpo', 0.5) < 0.05);
  assert.ok(ease('outExpo', 0.5) > 0.95);
});

test('snap holds still, then covers the whole distance in the last fifth', () => {
  near(ease('snap', 0.5), 0);
  near(ease('snap', 0.8), 0);
  assert.ok(ease('snap', 0.9) > 0.5);
  near(ease('snap', 1), 1);
});

test('curves are monotonic where they should be', () => {
  for (const name of ['linear', 'in', 'out', 'inOut', 'inExpo', 'outExpo', 'snap']) {
    let last = -Infinity;
    for (let u = 0; u <= 1.0001; u += 0.01) {
      const v = ease(name, u);
      assert.ok(v >= last - 1e-12, `${name} falls at ${u}`);
      last = v;
    }
  }
});
