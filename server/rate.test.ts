import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addressOf, atHome, createBucket, createConnectRate, proxiesOf, unnamedProxy } from './rate.ts';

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
  const [bare, tunnel, proxy] = [{ cloudflare: false }, { cloudflare: true }, { cloudflare: false, proxies: proxiesOf('172.16.0.0/12') }];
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

test('the header is believed from the named proxies alone, never from the rest of the home network', () => {
  const proxies = proxiesOf('192.168.1.2, 10.1.0.0/16 fd00::/8');
  const said = { 'x-forwarded-for': '203.0.113.5' };
  assert.equal(addressOf('192.168.1.2', said, { cloudflare: false, proxies }), '203.0.113.5');
  assert.equal(addressOf('::ffff:10.1.7.7', said, { cloudflare: false, proxies }), '203.0.113.5');
  assert.equal(addressOf('fd00::5', said, { cloudflare: false, proxies }), '203.0.113.5');
  // a player beside the proxy writes the header himself: it names nobody
  for (const remote of ['192.168.1.20', '::ffff:192.168.1.20', '10.2.0.1', 'fe80::1']) assert.equal(addressOf(remote, said, { cloudflare: false, proxies }), remote);
  // a site without --proxy: a proxy on this computer, as before
  assert.equal(addressOf('172.17.0.1', said, { cloudflare: false }), '172.17.0.1');
  assert.equal(addressOf('127.0.0.1', said, { cloudflare: false }), '203.0.113.5');
  assert.equal(proxiesOf(' '), null);
  for (const bad of ['example.org', '10.0.0.0/33', '10.0.0.1/8/2', '::1/129', '10.0.0.0/x']) assert.throws(() => proxiesOf(bad), /--proxy/, bad);
});

test('a web server in front that nobody named is known by its header, a named one and this computer say nothing', () => {
  const said = { 'x-forwarded-for': '203.0.113.5' };
  assert.equal(unnamedProxy('::ffff:172.18.0.1', said), '172.18.0.1');
  assert.equal(unnamedProxy('fd00::5', said, proxiesOf('172.18.0.1')), 'fd00::5');
  assert.equal(unnamedProxy('::ffff:172.18.0.1', said, proxiesOf('172.16.0.0/12')), null);
  assert.equal(unnamedProxy('127.0.0.1', said), null);
  assert.equal(unnamedProxy('192.168.1.20', {}), null);
});

test('a visitor is at home by an address of this computer or of a home network, and never when a proxy hides whose it is', () => {
  const o = { cloudflare: false };
  for (const a of ['127.0.0.1', '::1', '10.0.0.3', '172.16.0.1', '172.31.255.1', '192.168.1.20', '169.254.7.7', '::ffff:192.168.1.20', 'fd12:3456::7', 'fe80::1', 'fe80::1%eth0']) assert.equal(atHome(a, {}, o), true, a);
  for (const a of ['203.0.113.7', '172.32.0.1', '11.0.0.1', '100.64.0.1', '::ffff:203.0.113.7', '2001:db8::1', '::', '::ffff:0:1', '']) assert.equal(atHome(a, {}, o), false, a);
  assert.equal(atHome('127.0.0.1', { 'x-forwarded-for': '203.0.113.7' }, o), false);
  assert.equal(atHome('127.0.0.1', { 'x-forwarded-for': '192.168.1.5' }, o), true);
  assert.equal(atHome('127.0.0.1', { 'x-forwarded-for': 'unknown' }, o), false);
  assert.equal(atHome('::1', { 'cf-connecting-ip': '192.168.1.5' }, { cloudflare: true }), true);
  // a proxy nobody named, and one that tells the visitor in a header the table does not read
  assert.equal(atHome('192.168.1.2', { 'x-forwarded-for': '192.168.1.5' }, o), false);
  assert.equal(atHome('192.168.1.2', { 'x-forwarded-for': '203.0.113.7' }, { cloudflare: false, proxies: proxiesOf('192.168.1.2') }), false);
  for (const h of ['x-real-ip', 'forwarded', 'cf-connecting-ip', 'x-forwarded-host']) assert.equal(atHome('127.0.0.1', { [h]: 'x' }, o), false, h);
});
