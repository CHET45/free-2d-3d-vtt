// A pool grows on demand up to its cap and is never trimmed; objects are reused per key.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPool } from './pool.ts';

function counting() {
  const made = [];
  const make = (key) => {
    const item = { key, n: made.length };
    made.push(item);
    return item;
  };
  return { made, make };
}

test('acquire makes new objects up to the cap, then says null', () => {
  const { made, make } = counting();
  const pool = createPool(make, 2);
  const a = pool.acquire('x');
  const b = pool.acquire('x');
  assert.ok(a && b && a !== b);
  assert.equal(pool.acquire('x'), null);
  assert.equal(pool.used, 2);
  assert.equal(made.length, 2);
});

test('a released object is reused for its own key only', () => {
  const { made, make } = counting();
  const pool = createPool(make, 4);
  const a = pool.acquire('sphere');
  assert.equal(pool.release(a), true);
  assert.equal(pool.used, 0);
  const b = pool.acquire('box');
  assert.notEqual(b, a);
  assert.equal(pool.acquire('sphere'), a);
  assert.equal(made.length, 2);
  assert.deepEqual(pool.items(), [a, b]);
});

test('a second release, or a stranger, is refused', () => {
  const { make } = counting();
  const pool = createPool(make, 2);
  const a = pool.acquire('x');
  assert.equal(pool.release(a), true);
  assert.equal(pool.release(a), false);
  assert.equal(pool.release({}), false);
  assert.equal(pool.used, 0);
});

test('lowering the cap keeps what is in use and stops new ones', () => {
  const { make } = counting();
  const pool = createPool(make, 4);
  const items = [pool.acquire('x'), pool.acquire('x'), pool.acquire('x')];
  pool.cap = 2;
  assert.equal(pool.used, 3);
  assert.equal(pool.acquire('x'), null);
  pool.release(items[0]);
  pool.release(items[1]);
  assert.ok(pool.acquire('x'));
  assert.equal(pool.acquire('x'), null);
});
