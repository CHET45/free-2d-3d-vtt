// The real server.mjs in a child process: requests anyone can send are answered and never reach the crash handler.

import { PROTOCOL } from '../shared/protocol.ts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { io } from 'socket.io-client';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const scene = `zz-http-${process.pid}`;
const dist = join(ROOT, 'dist', scene);
let work;
let child;
let out = '';
let port;

before(async () => {
  work = mkdtempSync(join(tmpdir(), 'dnd3d-http-'));
  mkdirSync(join(work, 'campaign', 'chronicle'), { recursive: true });
  const head = { n: 1, at: 1, t: '21:00:00', who: 'server', kind: 'session', session: '2026-11-20-1', scene, part: 1, started: '2026-11-20T19:00:00.000Z' };
  writeFileSync(join(work, 'campaign', 'chronicle', '2026-11-20-1.jsonl'), `${JSON.stringify(head)}${String.fromCharCode(10)}`);
  for (const page of ['player', 'gm']) {
    mkdirSync(join(dist, page), { recursive: true });
    writeFileSync(join(dist, page, 'index.html'), `<!doctype html><title>${page}</title>`);
  }
  const boot = `
    import { startServer } from ${JSON.stringify(pathToFileURL(join(ROOT, 'server', 'server.mjs')).href)};
    const s = await startServer({ scene: ${JSON.stringify(scene)}, port: 0, campaignDir: ${JSON.stringify(join(work, 'campaign'))}, stateDir: ${JSON.stringify(join(work, 'state'))} });
    console.log('PORT=' + s.port);
    process.on('message', async () => { await s.close(); process.exit(0); });
  `;
  child = spawn(process.execPath, ['--input-type=module', '-e', boot], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  for (let i = 0; i < 200 && !/PORT=\d+/.test(out); i++) await new Promise((r) => setTimeout(r, 50));
  const m = /PORT=(\d+)/.exec(out);
  if (!m) throw new Error(`the server did not start:\n${out}`);
  port = Number(m[1]);
});

after(async () => {
  if (child?.connected) {
    const gone = new Promise((r) => child.once('exit', r));
    child.send('stop');
    await Promise.race([gone, new Promise((r) => setTimeout(r, 3000))]);
  }
  child?.kill();
  rmSync(dist, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

/** Sends a raw request and resolves with its status code, or null when nothing came back within `ms`. */
function raw(lines, ms = 1500) {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    let got = '';
    const timer = setTimeout(() => {
      s.destroy();
      resolve(null);
    }, ms);
    s.on('data', (d) => {
      got += d;
      if (got.includes('\r\n\r\n')) {
        clearTimeout(timer);
        s.destroy();
        resolve(Number(got.split(' ')[1]));
      }
    });
    s.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    s.write(lines.join('\r\n') + '\r\n\r\n');
  });
}

const crashed = () => /Сбой на сервере/.test(out);

test('the recorded sessions are read through /gm/api/chronicle with the GM key only', async () => {
  const key = readFileSync(join(ROOT, 'server', '.gm-key'), 'utf8').trim();
  const gm = `gmkey=${encodeURIComponent(key)}`;
  const get = (p, cookie) => fetch(`http://127.0.0.1:${port}${p}`, cookie ? { headers: { cookie } } : {});
  assert.equal((await get('/gm/api/chronicle')).status, 404);
  assert.equal((await get('/gm/api/chronicle/2026-11-20-1')).status, 404);
  const list = await (await get('/gm/api/chronicle', gm)).json();
  assert.deepEqual(list.sessions.map((s) => s.session), ['2026-11-20-1']);
  const one = await (await get('/gm/api/chronicle/2026-11-20-1', gm)).json();
  assert.equal(one.lines[0].kind, 'session');
  assert.equal((await get('/gm/api/chronicle/2026-11-21-1', gm)).status, 404);
  assert.equal((await get('/gm/api/chronicle/..%2F..%2Fsettings', gm)).status, 404);
});

test('a malformed address is answered with an error status and is not a crash', async () => {
  for (const target of ['//', '///', '//:0', '//?x', 'http://[']) {
    const status = await raw([`GET ${target} HTTP/1.1`, 'Host: 127.0.0.1', 'Connection: close']);
    assert.ok(status >= 400 && status < 500, `GET ${target} -> ${status}`);
  }
  assert.equal(crashed(), false, out);
  assert.equal(await raw(['GET / HTTP/1.1', 'Host: 127.0.0.1', 'Connection: close']), 200);
});

test('a gmkey cookie that does not decode counts as no key', async () => {
  for (const cookie of ['gmkey=%', 'gmkey=%E0%A4%A', 'theme=dark; gmkey=%zz']) {
    const status = await raw(['GET /gm/ HTTP/1.1', 'Host: 127.0.0.1', `Cookie: ${cookie}`, 'Connection: close']);
    assert.equal(status, 404, cookie);
  }
  assert.equal(crashed(), false, out);
});

test('a GM handshake with an undecodable cookie is refused, not a crash', async () => {
  const socket = io(`http://127.0.0.1:${port}`, {
    transports: ['websocket'], forceNew: true, reconnection: false,
    auth: { role: 'gm', name: '', protocol: PROTOCOL }, extraHeaders: { cookie: 'gmkey=%' },
  });
  try {
    const err = await new Promise((resolve, reject) => {
      socket.once('connect_error', resolve);
      socket.once('connect', () => reject(new Error('connected')));
      setTimeout(() => reject(new Error('no answer')), 3000);
    });
    assert.equal(err.message, 'forbidden');
  } finally {
    socket.close();
  }
  assert.equal(crashed(), false, out);
});
