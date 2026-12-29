// The Node version is checked before anything is built, and a Cloudflare tunnel that falls is started again.

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { nodeVersionProblem } from '../tools/node-version.mjs';
import { linkLeadsHere, playersLink, startTunnel, watchLan } from './server.mjs';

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
    exe: 'cloudflared', run: cf.run, dnsReady: async () => true, leadsHere: async () => 'here', log: () => {}, retryMs: [10, 40],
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
    exe: 'cloudflared', run: cf.run, dnsReady: async () => true, leadsHere: async () => 'here', log: (l) => lines.push(l), home: 'http://192.168.1.5:3000',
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
    const tunnel = startTunnel(3000, () => {}, { exe: 'cloudflared', run: cf.run, dnsReady, leadsHere: async () => 'here', log: (l) => lines.push(l), home: null });
    cf.kids[0].stderr.emit('data', 'https://first-link.trycloudflare.com');
    await new Promise((r) => setImmediate(r));
    mock.timers.tick(60_000);
    assert.doesNotMatch(lines.join('\n'), /Ссылки через интернет нет/);
    tunnel.stop();
  }
});

const asked2 = [];
/** A tunnel whose link is asked for by `answers`, one after another; then it is right. */
function watched(answers, more = {}) {
  const cf = fakeCloudflared();
  const [links, lines, asked] = [[], [], []];
  const tunnel = startTunnel(3000, (l) => links.push(l), {
    exe: 'cloudflared', run: cf.run, dnsReady: async () => true, log: (l) => lines.push(l), retryMs: [10, 40], home: null, linkMs: [2, 1],
    linkTries: { gone: 3, down: 6 }, leadsHere: async (url) => (asked.push(url), answers.shift() ?? 'here'), ...more,
  });
  return { cf, links, lines, asked, tunnel };
}

test('a link that is no more while cloudflared runs on is given up for a new one', async () => {
  // the network away, some answers against it, right again; then against it for good
  const { cf, links, lines, asked, tunnel } = watched([null, 'gone', 'gone', null, 'gone', 'here', 'gone', 'down', 'gone', 'gone', 'gone']);
  try {
    const [kid] = cf.kids;
    kid.stderr.emit('data', 'https://first-link.trycloudflare.com');
    // whatever cloudflared says meanwhile decides nothing
    kid.stderr.emit('data', 'ERR Something nobody has read before error="Unauthorized"\n');
    await until(() => kid.killed);
    assert.equal(asked.length, 11, 'three alike in a row');
    assert.deepEqual(links, ['https://first-link.trycloudflare.com', null], 'the dead link is taken back at once');
    // its last words name the old link again
    kid.stderr.emit('data', 'https://first-link.trycloudflare.com');
    kid.emit('close', null);
    await until(() => cf.kids.length === 2);
    cf.kids[1].stderr.emit('data', 'https://second-link.trycloudflare.com');
    await until(() => links.length === 3);
    assert.equal(links[2], 'https://second-link.trycloudflare.com');
    assert.equal(lines.filter((l) => /больше не ведёт к этому столу/.test(l)).length, 1);
  } finally {
    tunnel.stop();
  }
});

test('Cloudflare that says nothing is connected is waited for longer, and the count begins anew after any other answer', async () => {
  const down = (n) => Array(n).fill('down');
  const { cf, asked, tunnel } = watched([...down(5), null, ...down(5), 'here', ...down(6)]);
  try {
    cf.kids[0].stderr.emit('data', 'https://first-link.trycloudflare.com');
    await until(() => cf.kids[0].killed);
    assert.equal(asked.length, 18);
  } finally {
    tunnel.stop();
  }
});

test('a link is not changed again soon after it was, whatever answers there', async () => {
  const { cf, asked, tunnel } = watched([], { leadsHere: async (url) => (asked2.push(url), 'gone'), linkRestMs: 400 });
  try {
    cf.kids[0].stderr.emit('data', 'https://first-link.trycloudflare.com');
    await until(() => cf.kids[0].killed);
    const at = performance.now();
    cf.kids[0].emit('close', null);
    await until(() => cf.kids.length === 2);
    cf.kids[1].stderr.emit('data', 'https://second-link.trycloudflare.com');
    await until(() => cf.kids[1].killed);
    assert.ok(performance.now() - at >= 350, `${performance.now() - at} ms`);
    assert.ok(asked2.length > 6, 'it was looked at all the while');
  } finally {
    tunnel.stop();
  }
  assert.deepEqual(asked, []);
});
test('the link is given up on a sure sign only: its name is no more, another table answers, or nothing is connected to it', async () => {
  const url = 'https://first-link.trycloudflare.com';
  const no = (code) => async () => { throw Object.assign(new Error(code), { code }); };
  const names = (known) => async (name) => {
    if (!known.includes(name)) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
    return ['104.16.0.1'];
  };
  const net = names(['cloudflare.com', 'first-link.trycloudflare.com']);
  const leads = (own, there, resolve = net) => linkLeadsHere(url, 3000, { ask: (at) => (at.startsWith(url) ? there() : own()), resolve });
  const says = (status, mark = null) => async () => ({ status, mark });
  const table = says(200, 'this start');
  assert.equal(await leads(table, table), 'here');
  assert.equal(await leads(table, says(200, 'another start')), 'gone', 'another table, of the same language too');
  assert.equal(await leads(table, says(530)), 'down');
  assert.equal(await leads(table, says(530), no('ETIMEOUT')), null, 'no other name is known: the network is ill');
  for (const status of [200, 302, 403, 429, 500, 502, 503, 504, 521, 522, 524]) assert.equal(await leads(table, says(status)), null, String(status));
  assert.equal(await leads(table, no('ENOTFOUND'), names(['cloudflare.com'])), 'gone', 'the name is no more');
  assert.equal(await leads(table, no('ENOTFOUND'), names([])), null, 'a network that knows no name at all');
  assert.equal(await leads(table, no('ENOTFOUND'), no('ETIMEOUT')), null, 'the computer is off the network');
  assert.equal(await leads(table, no('ECONNRESET')), null);
  assert.equal(await leads(no('ECONNREFUSED'), says(530)), null, 'the table is between two scenes');
  assert.equal(await leads(says(503), says(530)), null);
});

test('an address of the home network that changes while the table runs is noticed, and one that comes back the same is no news', () => {
  let now = ['http://192.168.1.5:3000'];
  const [shown, moved] = [[], []];
  const lan = watchLan(() => now, { changed: (list) => shown.push(list), moved: (site) => moved.push(site), everyMs: 0 });
  assert.deepEqual(lan.sites(), now);
  lan.look();
  assert.deepEqual([shown, moved], [[], []]);
  // the Wi-Fi drops and comes back
  now = [];
  lan.look();
  lan.look();
  now = ['http://192.168.1.5:3000'];
  lan.look();
  assert.deepEqual([shown, moved], [[[], now], []]);
  now = ['http://192.168.1.9:3000', 'http://10.0.0.2:3000'];
  lan.look();
  assert.deepEqual(moved, ['http://192.168.1.9:3000']);
  assert.deepEqual(lan.sites(), now);
  lan.stop();
});

test('a tunnel stopped on purpose is not started again', async () => {
  const cf = fakeCloudflared();
  const tunnel = startTunnel(3000, () => {}, { exe: 'cloudflared', run: cf.run, dnsReady: async () => true, leadsHere: async () => 'here', log: () => {}, retryMs: [10, 40] });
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
  assert.deepEqual(playersLink('https://a.trycloudflare.com', { ...at, tunnelled: true }), { url: 'https://a.trycloudflare.com', reach: 'web', home: lan[0] }, 'a television at home opens the short address');
  assert.deepEqual(playersLink('https://a.trycloudflare.com', { ...at, lan: [], tunnelled: true }), { url: 'https://a.trycloudflare.com', reach: 'web' });
  assert.deepEqual(playersLink(null, { ...at, site: 'https://table.example' }), { url: 'https://table.example', reach: 'web' });
  assert.deepEqual(playersLink(null, { ...at, lan: [] }), { url: null, reach: 'offline' });
  assert.deepEqual(playersLink(null, { ...at, dev: true, lan: [] }), { url: null, reach: 'here' });
  assert.deepEqual(playersLink(null, { ...at, host: '127.0.0.1', lan: [] }), { url: null, reach: 'here' });
  assert.deepEqual(playersLink(null, { ...at, host: '192.168.1.5', local: lan[0], lan: [] }), { url: lan[0], reach: 'home' });
});
