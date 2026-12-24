import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addressOf, createBucket, createConnectRate } from './rate.ts';

test('a bucket lets a burst through, then as many as come back with time; a clock set back takes nothing away', () => {
  let now = 1_000_000;
  const b = createBucket({ burst: 3, perSec: 0.5 }, () => now);
  assert.deepEqual([b.take(), b.take(), b.take(), b.take()], [true, true, true, false]);
  now += 2000;
  assert.equal(b.has(), true);
  assert.deepEqual([b.take(), b.take()], [true, false]);
  now -= 3_600_000;
  assert.equal(b.take(), false);
  now += 2000;
  assert.equal(b.take(), true);
  now += 60_000;
  assert.equal(b.full(), true);
});

test('one address runs out alone; made-up addresses run into the common limit', () => {
  let now = 0;
  const rate = createConnectRate(() => now, { each: { burst: 5, perSec: 1 }, all: { burst: 12, perSec: 1 }, crowd: { burst: 1, perSec: 0 } });
  const passed = (address: string, n: number) => Array.from({ length: n }, () => rate.admit(address)).filter(Boolean).length;
  assert.equal(passed('a', 9), 5);
  assert.equal(passed('b', 9), 5, 'another address still gets in');
  let got = 0;
  for (let i = 0; i < 2000; i++) if (rate.admit(`made-${i}`)) got++;
  assert.equal(got, 2);
  now += 3000;
  assert.equal(passed('c', 9), 3);
});

test('past a thousand addresses the made-up ones share a little of their own, and a player still comes in', () => {
  const rate = createConnectRate(() => 0, { each: { burst: 5, perSec: 1 }, all: { burst: 2000, perSec: 1 }, crowd: { burst: 3, perSec: 0 } });
  assert.equal(rate.admit('player'), true);
  let got = 0;
  for (let i = 0; i < 5000; i++) if (rate.admit(`made-${i}`)) got++;
  assert.equal(got, 999 + 3);
  assert.equal(rate.admit('player'), true);
});

test('behind the tunnel or a proxy the header names the visitor; from afar no header is believed', () => {
  const [bare, tunnel, proxy] = [{ cloudflare: false, proxied: false }, { cloudflare: true, proxied: false }, { cloudflare: false, proxied: true }];
  const both = { 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '1.2.3.4' };
  assert.equal(addressOf('127.0.0.1', both, tunnel), '203.0.113.7');
  assert.equal(addressOf('::ffff:127.0.0.1', both, bare), '1.2.3.4', 'a visitor of another proxy wrote it himself');
  assert.equal(addressOf('::ffff:172.17.0.1', { 'x-forwarded-for': '6.6.6.6, 203.0.113.8' }, proxy), '203.0.113.8', 'the first one is what the visitor claims');
  assert.equal(addressOf('::1', {}, tunnel), '::1');
  assert.equal(addressOf('203.0.113.9', { 'cf-connecting-ip': '1.1.1.1', 'x-forwarded-for': '2.2.2.2' }, proxy), '203.0.113.9');
  // a player of the same house has no proxy to speak for him
  for (const o of [bare, tunnel]) assert.equal(addressOf('192.168.1.20', both, o), '192.168.1.20');
  assert.equal(addressOf('::10', both, bare), '::10');
});
