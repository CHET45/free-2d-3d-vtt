// The options of a server behind the GM's own domain: the public site and the GM's cookie (docs/reverse-proxy.md).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gmCookie, lanSites, passCookie, publicOrigin } from './server.mjs';

test('the public site is read as its origin, and anything with a path or of another scheme is refused', () => {
  assert.equal(publicOrigin('https://table.example.org'), 'https://table.example.org');
  assert.equal(publicOrigin('https://Table.Example.org/'), 'https://table.example.org');
  assert.equal(publicOrigin('https://table.example.org:443/'), 'https://table.example.org');
  assert.equal(publicOrigin('http://192.168.1.5:8080'), 'http://192.168.1.5:8080');
  for (const bad of ['https://example.org/game', 'https://example.org/?a=1', 'ftp://example.org', 'example.org', '', undefined, 'https://u:p@example.org']) {
    assert.throws(() => publicOrigin(bad), /--public-url/, String(bad));
  }
});

test('the home network link is the one of a real adapter, 192.168 first', () => {
  const v4 = (address, internal = false) => ({ family: 'IPv4', address, internal });
  assert.deepEqual(lanSites(3000, {
    'vEthernet (WSL)': [v4('172.25.0.1')],
    'VPN': [v4('10.8.0.2')],
    'Tailscale': [v4('100.90.1.2')],
    'Radmin VPN': [v4('26.1.2.3')],
    'Wi-Fi': [{ family: 'IPv6', address: 'fe80::1', internal: false }, v4('192.168.1.5')],
    'Ethernet 2': [v4('169.254.3.3')],
    'Loopback': [v4('127.0.0.1', true)],
  }), ['http://192.168.1.5:3000', 'http://10.8.0.2:3000', 'http://172.25.0.1:3000', 'http://100.90.1.2:3000', 'http://26.1.2.3:3000']);
  assert.deepEqual(lanSites(3000, { 'Loopback': [v4('127.0.0.1', true)] }), []);
});

test('the GM cookie is HttpOnly and SameSite=Strict, and Secure only for an https site', () => {
  const plain = gmCookie('k/ey');
  assert.equal(plain, 'gmkey=k%2Fey; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000');
  assert.doesNotMatch(plain, /Secure/);
  assert.equal(gmCookie('k/ey', true), `${plain}; Secure`);
  assert.match(passCookie('secret'), /^playerpass=[0-9a-f]{64}; Path=\/scene\/; HttpOnly; SameSite=Strict$/, 'a player\'s cookie holds no key');
  assert.match(passCookie('secret', true), /; Secure$/);
});

test('dev mode serves the sources, the GM layer among them: it starts on a loopback address only and never behind a public site', async () => {
  const { devAddressProblem, startServer } = await import('./server.mjs');
  for (const host of [null, '127.0.0.1', '127.1.2.3', 'localhost', '::1', '[::1]']) assert.equal(devAddressProblem({ dev: true, host }), null, String(host));
  for (const host of ['0.0.0.0', '::', '10.0.0.5', 'example.org', '::ffff:10.0.0.5']) assert.match(devAddressProblem({ dev: true, host }), /Режим разработки/, host);
  assert.match(devAddressProblem({ dev: true, publicUrl: 'https://table.example.org' }), /--public-url/);
  assert.equal(devAddressProblem({ dev: false, host: '0.0.0.0', publicUrl: 'https://table.example.org' }), null);
  // refused before the server touches anything
  await assert.rejects(startServer({ scene: 'example', dev: true, host: '0.0.0.0', port: 0 }), /Режим разработки/);
});

test('the server sets the Secure flag on the GM cookie exactly when its public site is https', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  const ROOT = fileURLToPath(new URL('..', import.meta.url));
  const scene = `zz-cookie-${process.pid}`;
  const dist = join(ROOT, 'dist', scene);
  const work = mkdtempSync(join(tmpdir(), 'dnd3d-cookie-'));
  try {
    for (const page of ['player', 'gm']) {
      mkdirSync(join(dist, page), { recursive: true });
      writeFileSync(join(dist, page, 'index.html'), `<!doctype html><title>${page}</title>`);
    }
    // in a child: a started server keeps handlers on the process
    const boot = `
      import { readFileSync } from 'node:fs';
      import { startServer } from ${JSON.stringify(pathToFileURL(join(ROOT, 'server', 'server.mjs')).href)};
      const out = {};
      for (const [name, publicUrl] of [['none', null], ['http', 'http://table.example.org'], ['https', 'https://table.example.org']]) {
        const dir = ${JSON.stringify(work)} + '/' + name;
        const s = await startServer({ scene: ${JSON.stringify(scene)}, port: 0, host: '127.0.0.1', publicUrl, campaignDir: dir + '/campaign', stateDir: dir + '/state' });
        const key = readFileSync(${JSON.stringify(join(ROOT, 'server', '.gm-key'))}, 'utf8').trim();
        const r = await fetch('http://127.0.0.1:' + s.port + '/gm/?key=' + encodeURIComponent(key), { redirect: 'manual' });
        out[name] = r.headers.get('set-cookie');
        if (name === 'none') {
          const t = await fetch('http://127.0.0.1:' + s.port + '/gm/?key=' + encodeURIComponent(key), { redirect: 'manual', headers: { 'x-forwarded-proto': 'https' } });
          out.tunnel = t.headers.get('set-cookie');
        }
        await s.close();
      }
      console.log('COOKIES=' + JSON.stringify(out));
      process.exit(0);
    `;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', boot], { cwd: ROOT, encoding: 'utf8', timeout: 60_000 });
    const m = /COOKIES=(.*)/.exec(run.stdout);
    assert.ok(m, `no answer from the server:\n${run.stdout}\n${run.stderr}`);
    const cookies = JSON.parse(m[1]);
    assert.match(cookies.none, /^gmkey=.*HttpOnly; SameSite=Strict/);
    assert.doesNotMatch(cookies.none, /Secure/);
    assert.doesNotMatch(cookies.http, /Secure/);
    assert.match(cookies.https, /; Secure$/);
    assert.match(cookies.tunnel, /; Secure$/, 'a tunnel says the browser is on https');
  } finally {
    rmSync(dist, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
});
