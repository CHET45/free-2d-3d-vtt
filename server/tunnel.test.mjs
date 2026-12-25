// The Node version is checked before anything is built, and a Cloudflare tunnel that falls is started again.

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { nodeVersionProblem } from '../tools/node-version.mjs';
import { playersLink, startTunnel } from './server.mjs';

test('a Node older than 22.18 is named with the version needed, a newer one passes', () => {
  assert.match(nodeVersionProblem('20.11.1'), /22\.18.*20\.11\.1/);
  assert.match(nodeVersionProblem('22.17.0'), /22\.18/);
  assert.equal(nodeVersionProblem('22.18.0'), null);
  assert.equal(nodeVersionProblem('24.1.0'), null);
});

/** A stand-in for the cloudflared process: prints what it is told, closes when told. */
function fakeCloudflared() {
  const kids = [];
  const run = () => {
    const kid = new EventEmitter();
    kid.stdout = new EventEmitter();
    kid.stderr = new EventEmitter();
    kid.killed = false;
    kid.kill = () => { kid.killed = true; };
    kids.push(kid);
    return kid;
  };
  return { kids, run };
}

const until = async (check) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(check(), 'the condition came true in time');
};

test('a tunnel that falls is started again and its new link handed on', async () => {
  const cf = fakeCloudflared();
  const links = [];
  const tunnel = startTunnel(3000, (l) => links.push(l), {
    exe: 'cloudflared', run: cf.run, dnsReady: async () => true, log: () => {}, retryMs: [10, 40],
  });
  try {
    assert.equal(cf.kids.length, 1);
    cf.kids[0].stderr.emit('data', 'INF |  https://first-link.trycloudflare.com  |');
    await until(() => links.length === 1);
    assert.deepEqual(links, ['https://first-link.trycloudflare.com']);

    cf.kids[0].emit('close', 1);
    assert.deepEqual(links, ['https://first-link.trycloudflare.com', null], 'the dead link is taken back at once');
    await until(() => cf.kids.length === 2);
    cf.kids[1].stdout.emit('data', 'https://second-link.trycloudflare.com');
    await until(() => links.length === 3);
    assert.equal(links[2], 'https://second-link.trycloudflare.com');
  } finally {
    tunnel.stop();
  }
  assert.equal(cf.kids[1].killed, true, 'stop ends the running cloudflared');
});

test('a tunnel with no address for half a minute is told once, with the link of the home network', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const cf = fakeCloudflared();
  const lines = [];
  const late = () => lines.filter((l) => /Ссылки через интернет нет/.test(l)).length;
  const tunnel = startTunnel(3000, () => {}, {
    exe: 'cloudflared', run: cf.run, dnsReady: async () => true, log: (l) => lines.push(l), home: 'http://192.168.1.5:3000',
  });
  t.after(() => tunnel.stop());
  mock.timers.tick(20_000);
  // cloudflared that falls and starts again does not begin the half minute anew
  cf.kids[0].emit('close', 1);
  mock.timers.tick(5_000);
  assert.equal(cf.kids.length, 2);
  assert.equal(late(), 0);
  mock.timers.tick(5_000);
  assert.equal(late(), 1);
  assert.match(lines.join('\n'), /за 30 с.*\n.*http:\/\/192\.168\.1\.5:3000\n.*README/);
  mock.timers.tick(120_000);
  assert.equal(late(), 1, 'once');

  // a link came and was lost: the wait begins anew
  cf.kids.at(-1).stderr.emit('data', 'https://first-link.trycloudflare.com');
  await new Promise((r) => setImmediate(r));
  cf.kids.at(-1).emit('close', 1);
  mock.timers.tick(5_000);
  mock.timers.tick(30_000);
  assert.equal(late(), 2);
});

test('a link that came in time, or waits for the DNS, says nothing of the kind', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  for (const dnsReady of [async () => true, () => new Promise(() => {})]) {
    const cf = fakeCloudflared();
    const lines = [];
    const tunnel = startTunnel(3000, () => {}, { exe: 'cloudflared', run: cf.run, dnsReady, log: (l) => lines.push(l), home: null });
    cf.kids[0].stderr.emit('data', 'https://first-link.trycloudflare.com');
    await new Promise((r) => setImmediate(r));
    mock.timers.tick(60_000);
    assert.doesNotMatch(lines.join('\n'), /Ссылки через интернет нет/);
    tunnel.stop();
  }
});

test('a tunnel stopped on purpose is not started again', async () => {
  const cf = fakeCloudflared();
  const tunnel = startTunnel(3000, () => {}, { exe: 'cloudflared', run: cf.run, dnsReady: async () => true, log: () => {}, retryMs: [10, 40] });
  tunnel.stop();
  cf.kids[0].emit('close', null);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(cf.kids.length, 1);
});

test('without cloudflared there is no tunnel and a word how to get it', () => {
  const lines = [];
  assert.equal(startTunnel(3000, () => {}, { exe: null, log: (l) => lines.push(l) }), null);
  assert.match(lines.join('\n'), /cloudflared не найден/);
});

test('the word how to get cloudflared is the one of the computer: winget on Windows, brew on macOS, the package on Linux', () => {
  const said = (platform) => {
    const lines = [];
    startTunnel(3000, () => {}, { exe: null, log: (l) => lines.push(l), platform });
    return lines.join('\n');
  };
  assert.match(said('win32'), /winget install --id Cloudflare\.cloudflared/);
  assert.match(said('darwin'), /brew install cloudflared/);
  assert.doesNotMatch(said('darwin'), /winget/);
  assert.match(said('linux'), /developers\.cloudflare\.com/);
  assert.doesNotMatch(said('linux'), /winget|brew/);
});

test('the GM\'s page is told how to get cloudflared only when the link through the internet was asked for and it is missing', () => {
  const lan = ['http://192.168.1.5:3000', 'http://10.0.0.2:3000'];
  const at = { local: 'http://localhost:3000', lan, platform: 'darwin' };
  assert.deepEqual(playersLink(null, { ...at, missing: true }),
    { url: lan[0], reach: 'home', others: [lan[1]], cloudflared: 'brew install cloudflared' });
  assert.equal(playersLink(null, { ...at, platform: 'win32', missing: true }).cloudflared, 'winget install --id Cloudflare.cloudflared');
  assert.match(playersLink(null, { ...at, platform: 'linux', missing: true }).cloudflared, /^https:/);
  assert.deepEqual(playersLink(null, at), { url: lan[0], reach: 'home', others: [lan[1]] });
  assert.deepEqual(playersLink(null, { ...at, tunnelled: true }), { url: lan[0], reach: 'soon', others: [lan[1]] });
  assert.deepEqual(playersLink('https://a.trycloudflare.com', { ...at, tunnelled: true }), { url: 'https://a.trycloudflare.com', reach: 'web' });
  assert.deepEqual(playersLink(null, { ...at, site: 'https://table.example' }), { url: 'https://table.example', reach: 'web' });
  assert.deepEqual(playersLink(null, { ...at, lan: [] }), { url: null, reach: 'offline' });
  assert.deepEqual(playersLink(null, { ...at, dev: true, lan: [] }), { url: null, reach: 'here' });
  assert.deepEqual(playersLink(null, { ...at, host: '127.0.0.1', lan: [] }), { url: null, reach: 'here' });
  assert.deepEqual(playersLink(null, { ...at, host: '192.168.1.5', local: lan[0], lan: [] }), { url: lan[0], reach: 'home' });
});
