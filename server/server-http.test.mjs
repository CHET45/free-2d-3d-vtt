// The real server.mjs in a child process: requests anyone can send are answered and never reach the crash handler.

import { PROTOCOL } from '../shared/protocol.ts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { io } from 'socket.io-client';
import { squeeze } from '../tools/squeeze.mjs';
import { linkLeadsHere, takesEncoding, withLang } from './server.mjs';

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
    writeFileSync(join(dist, page, 'index.html'), `<!doctype html><html lang="ru"><title>${page}</title>`);
    writeFileSync(join(dist, page, 'index.html.gz'), gzipSync('<!doctype html><html lang="ru">squeezed'));
  }
  // the GM chose English for new players
  writeFileSync(join(work, 'campaign', 'settings.json'), JSON.stringify({ v: 1, title: 'Кампания', lang: 'en' }));
  const boot = `
    import { startServer } from ${JSON.stringify(pathToFileURL(join(ROOT, 'server', 'server.mjs')).href)};
    const s = await startServer({ scene: ${JSON.stringify(scene)}, port: 0, campaignDir: ${JSON.stringify(join(work, 'campaign'))}, stateDir: ${JSON.stringify(join(work, 'state'))} });
    console.log('ONCE=' + s.once());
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
    await Promise.race([gone, new Promise((r) => setTimeout(r, 3000).unref())]);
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

test('every address of the GM named in the sources is none without his key, and nobody changes a thing by his cookie from another site', async () => {
  const ask = async (path, method, headers) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers, ...(method === 'POST' ? { body: '{}' } : {}) });
    return `${r.status} ${r.headers.get('set-cookie')} ${await r.text()}`;
  };
  const found = new Set();
  for (const dir of ['server', 'engine']) for (const file of readdirSync(join(ROOT, dir), { recursive: true })) {
    if (!/\.(ts|mjs)$/.test(file) || /\.test\./.test(file)) continue;
    for (const [at] of readFileSync(join(ROOT, dir, file), 'utf8').matchAll(/\/gm\/api\/[\w./-]+/g)) found.add(at.endsWith('/') ? `${at}x` : at.replace(/\.$/, ''));
  }
  assert.ok(found.size > 30 && found.has('/gm/api/campaign') && found.has('/gm/api/scenes/map'), [...found].join(' '));
  const gm = `gmkey=${encodeURIComponent(readFileSync(join(ROOT, 'server', '.gm-key'), 'utf8').trim())}`;
  const none = await ask('/gm/api/nothing', 'GET', {});
  assert.match(none, /^404 /);
  for (const path of [...found].flatMap((at) => [at, `${at}?check=1`, `${at}?where=1`, `${at}?whole=1`])) {
    for (const headers of [{}, { cookie: 'gmkey=wrong' }, { 'x-player-key': 'wrong', origin: `http://127.0.0.1:${port}` }]) {
      for (const method of ['GET', 'POST']) assert.equal(await ask(path, method, headers), none, `${method} ${path} with ${JSON.stringify(headers)}`);
    }
    for (const more of [{}, { origin: 'https://other.example' }, { origin: 'null' }]) assert.equal(await ask(path, 'POST', { cookie: gm, ...more }), none, `POST ${path} by the GM's cookie from ${more.origin}`);
  }
  assert.match(await ask('/gm/api/scenes', 'GET', { cookie: gm }), /^200 /);
});

test('a WebSocket asked of any other address is cut off: left unanswered it would stay open for good', async () => {
  const ask = (path) => new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1');
    const timer = setTimeout(() => { s.destroy(); reject(new Error(`${path} is held open`)); }, 5000);
    s.on('error', () => {});
    s.on('close', () => { clearTimeout(timer); resolve(); });
    s.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
  });
  for (const path of ['/', '/other', '/gm/']) await ask(path);
});

test('the pass of a page opened by itself lets the GM in once and holds no key', async () => {
  const link = /ONCE=(\S+)/.exec(out)[1];
  const path = link.slice(link.indexOf('/gm/'));
  const get = (p, o) => fetch(`http://127.0.0.1:${port}${p}`, { redirect: 'manual', ...o });
  assert.equal((await get('/gm/?once=wrong')).status, 404);
  // a program that only looks at the address does not use it up
  assert.equal((await get(path, { method: 'HEAD' })).status, 404);
  const first = await get(path);
  assert.equal(first.status, 302);
  assert.equal(first.headers.get('location'), '/gm/');
  const cookie = first.headers.get('set-cookie').split(';')[0];
  assert.ok(!link.includes(cookie.slice('gmkey='.length)));
  assert.equal((await get('/gm/api/log', { headers: { cookie } })).status, 200);
  assert.equal((await get(path)).status, 404);
});

test('the GM\'s link holds the key after #; its page takes it off the address and sends it in a body of its own origin', async () => {
  const key = readFileSync(join(ROOT, 'server', '.gm-key'), 'utf8').trim();
  const at = `http://127.0.0.1:${port}`;
  const link = /Game master[^\n]*?(http\S+)/.exec(out)?.[1] ?? /Ведущий[^\n]*?(http\S+)/.exec(out)[1];
  assert.equal(new URL(link).pathname + new URL(link).search, '/gm/enter');
  assert.ok(new URL(link).hash === `#key=${encodeURIComponent(key)}`, 'the key, after #');

  const page = await fetch(`${at}/gm/enter`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /<html lang="en">/, 'in the language of the table');
  assert.ok(!html.includes(key));
  assert.equal(page.headers.get('cache-control'), 'no-store');
  // the policy lets the page's own script and style run, and nothing from elsewhere is asked for
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/);
  for (const tag of ['script', 'style']) {
    const text = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(html)[1];
    assert.ok(csp.includes(createHash('sha256').update(text).digest('base64')), tag);
  }
  assert.doesNotMatch(html, /(?:src|href)="(?!data:)/);

  /** The page's own script on a stand-in browser that asks this server. */
  const visit = async (hash) => {
    const seen = { address: `/gm/enter${hash}`, went: null, asked: [] };
    const said = { textContent: '', dataset: Object.fromEntries([...html.matchAll(/data-(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]])) };
    const location = { hash, pathname: '/gm/enter', replace: (to) => { seen.went = to; } };
    const history = { replaceState: (_s, _t, to) => { seen.address = to; location.hash = ''; } };
    const ask = async (to, o) => {
      seen.asked.push({ to, address: seen.address });
      return (seen.answer = await fetch(at + to, { ...o, headers: { ...o.headers, origin: at } }));
    };
    new Function('document', 'location', 'history', 'fetch', 'addEventListener', /<script>([\s\S]*?)<\/script>/.exec(html)[1])({ getElementById: () => said }, location, history, ask, () => {});
    for (let i = 0; i < 100 && seen.went === null && /^$|Checking/.test(said.textContent); i++) await new Promise((r) => setTimeout(r, 10));
    return { ...seen, said: said.textContent };
  };
  const good = await visit(new URL(link).hash);
  assert.deepEqual([good.went, good.asked], ['/gm/', [{ to: '/gm/enter', address: '/gm/enter' }]], 'the key is off the address before anything is asked');
  const cookie = good.answer.headers.get('set-cookie');
  assert.match(cookie, /^gmkey=.*HttpOnly; SameSite=Strict/);
  assert.equal((await fetch(`${at}/gm/api/log`, { headers: { cookie: cookie.split(';')[0] } })).status, 200);
  const wrong = await visit('#key=wrong');
  assert.deepEqual([wrong.went, wrong.answer.headers.get('set-cookie')], [null, null]);
  assert.match(wrong.said, /does not fit/);
  const none = await visit('');
  assert.deepEqual([none.went, none.asked], [null, []]);
  assert.match(none.said, /no key in the address/);

  // a page of another site, or a program that names none, is not answered; nor is a key in the address of the page
  const post = (headers, body = JSON.stringify({ key })) => fetch(`${at}/gm/enter`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
  for (const headers of [{}, { origin: 'https://elsewhere.example' }, { origin: 'null' }]) {
    const r = await post(headers);
    assert.deepEqual([r.status, r.headers.get('set-cookie')], [404, null]);
  }
  for (const body of ['', 'null', '[]', '{"key":7}', `{"key":"${'x'.repeat(5000)}"}`]) assert.equal((await post({ origin: at }, body)).status, 403, body.slice(0, 20));
  assert.equal((await fetch(`${at}/gm/enter?key=${encodeURIComponent(key)}`)).headers.get('set-cookie'), null);
  assert.equal(crashed(), false, out);
});

test('a television opens /tv, shows a code, and is given its link once the GM typed it; the page knows nothing of the table', async () => {
  const at = `http://127.0.0.1:${port}`;
  const page = await fetch(`${at}/tv`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /<html lang="en">/);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('set-cookie'), null);
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/);
  for (const tag of ['script', 'style']) {
    const text = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(html)[1];
    assert.ok(csp.includes(createHash('sha256').update(text).digest('base64')), tag);
  }
  assert.doesNotMatch(html, /(?:src|href)="(?!data:)/);
  for (const told of [scene, 'Кампания']) assert.ok(!html.includes(told), told);
  assert.equal([...page.headers].some(([k, v]) => k === 'x-campaign' || v.includes(scene)), false);
  // a remote types capitals; the shell of the table stands at no such address
  for (const path of ['/TV', '/tv/']) assert.equal(await (await fetch(at + path)).text(), html);
  assert.equal((await fetch(`${at}/tv/x`)).status, 404);
  assert.equal((await fetch(`${at}/tv`, { method: 'PUT' })).status, 404);
  const post = (body, headers = {}) => fetch(`${at}/tv`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
  assert.equal((await post('{}', { origin: 'https://elsewhere.example' })).status, 404);
  for (const body of ['', 'null', '[]', `{"secret":"${'x'.repeat(5000)}"}`]) assert.equal((await post(body)).status, 400, body.slice(0, 20));

  /** The page's own script on a stand-in browser that asks this server; its waits are cut short. */
  const visit = (o = {}) => {
    const el = (id) => ({ textContent: '', getAttribute: (name) => new RegExp(`id="${id}"[^>]*${name}="([^"]*)"`).exec(html)[1] });
    const seen = { went: null, asked: [], answers: [], waits: [], code: el('code'), said: el('said'), off: false, down: false };
    const location = { pathname: '/tv', replace: (to) => { seen.went = to; } };
    const ask = async (to, req) => {
      seen.asked.push([to, req.body]);
      if (seen.down) throw new Error('no network');
      if (o.answer) return o.answer();
      const r = await fetch(at + to, { ...req, headers: { ...req.headers, origin: at } });
      seen.answers.push(await r.clone().text());
      return r;
    };
    const wait = (fn, ms) => (ms >= 10_000 && !o.late ? setTimeout(() => {}, 0) : setTimeout(() => { seen.waits.push(ms); if (!seen.off) fn(); }, 15));
    new Function('document', 'location', 'fetch', 'setTimeout', 'clearTimeout', /<script>([\s\S]*?)<\/script>/.exec(html)[1])({ getElementById: (id) => seen[id] }, location, ask, wait, clearTimeout);
    return seen;
  };
  const until = async (ok, what) => {
    for (let i = 0; i < 500 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(ok(), what);
  };
  const key = readFileSync(join(ROOT, 'server', '.gm-key'), 'utf8').trim();
  const gm = io(at, { transports: ['websocket'], auth: { role: 'gm', name: '', protocol: PROTOCOL }, extraHeaders: { cookie: `gmkey=${encodeURIComponent(key)}` } });
  const tv = visit();
  const other = visit();
  try {
    await until(() => /^\d{4}$/.test(tv.code.textContent) && /^\d{4}$/.test(other.code.textContent), 'both show a code');
    assert.match(tv.said.textContent, /Waiting for the game master/);
    const code = tv.code.textContent;
    // the table goes away for a while: no code stands on the screen that would lead to nobody
    tv.down = true;
    await until(() => tv.code.textContent === '', 'the code is taken off');
    assert.match(tv.said.textContent, /does not answer/);
    tv.down = false;
    await until(() => tv.code.textContent === code, 'the page is back with its code');
    const answer = await new Promise((r) => gm.emit('tv:connect', { code }, r));
    assert.deepEqual(answer, { ok: true });
    await until(() => tv.went !== null, 'the page goes to the link');
    assert.match(tv.went, /^\/\?tv#key=[\w-]{20,}$/);
    const link = tv.went.split('key=')[1];
    await until(() => other.asked.length > 3, 'the other page waits on');
    assert.equal(other.went, null);
    // neither the secret nor the key was in an address, and the server wrote down neither
    const secret = JSON.parse(tv.answers[0]).secret;
    for (const [to] of tv.asked) assert.equal(to, '/tv');
    for (const word of [secret, link, code]) assert.ok(!out.includes(word), 'not in the window of the server');
    const log = await (await fetch(`${at}/gm/api/log`, { headers: { cookie: `gmkey=${encodeURIComponent(key)}` } })).text();
    for (const word of [secret, link]) assert.ok(!log.includes(word), 'not in its log');
  } finally {
    other.off = tv.off = true;
    gm.close();
  }

  // too many pages, a page of something in between, an answer that is no answer
  for (const [answer, words, late] of [
    [() => new Response('{"error":"full"}', { status: 429 }), /Other screens are waiting/],
    [() => new Response('<html>bad gateway', { status: 502 }), /does not answer/],
    [() => new Response('{}', { status: 200 }), /does not answer/],
    [() => new Promise(() => {}), /does not answer/, true],
  ]) {
    const p = visit({ answer, late });
    await until(() => words.test(p.said.textContent), String(words));
    p.off = true;
    assert.equal(p.code.textContent, '');
  }
  assert.equal(crashed(), false, out);
});

test('the GM\'s link of an older table, with the key in the address, still opens his page', async () => {
  const key = readFileSync(join(ROOT, 'server', '.gm-key'), 'utf8').trim();
  const r = await fetch(`http://127.0.0.1:${port}/gm/?lang=en&key=${encodeURIComponent(key)}&%6bey=x`, { redirect: 'manual' });
  // and the page warns: such an address stays in the browser's history
  assert.deepEqual([r.status, r.headers.get('location')], [302, '/gm/?oldlink&lang=en']);
  assert.match(r.headers.get('set-cookie'), /^gmkey=/);
  assert.equal((await fetch(`http://127.0.0.1:${port}/gm/?key=wrong`, { redirect: 'manual' })).status, 404);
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
      setTimeout(() => reject(new Error('no answer')), 3000).unref();
    });
    assert.equal(err.message, 'forbidden');
  } finally {
    socket.close();
  }
  assert.equal(crashed(), false, out);
});

test('a built file goes squeezed to the browser that takes it, plain to the others and when the copy is old', async () => {
  const dir = join(dist, 'player', 'assets');
  mkdirSync(dir, { recursive: true });
  const code = 'export const words = "table";\n'.repeat(400);
  writeFileSync(join(dir, 'app-1.js'), code);
  writeFileSync(join(dir, 'tiny-1.js'), 'let a;');
  writeFileSync(join(dir, 'face-1.webp'), Buffer.alloc(4000));
  assert.equal(await squeeze(join(dist, 'player')), 2, 'neither the tiny one nor the picture');
  assert.equal(await squeeze(join(dist, 'player')), 0, 'nothing to do twice');
  assert.equal(existsSync(join(dir, 'face-1.webp.br')), false);
  const get = (name, accept) => new Promise((resolve, reject) => {
    http.get({ port, host: '127.0.0.1', path: `/assets/${name}`, headers: accept ? { 'accept-encoding': accept } : {} }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d)).on('end', () => resolve({ h: res.headers, status: res.statusCode, size: Buffer.concat(parts).length }));
    }).on('error', reject);
  });
  const br = await get('app-1.js', 'gzip, deflate, br, zstd');
  assert.equal(br.h['content-encoding'], 'br');
  assert.equal(br.h['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(br.h.vary, 'Accept-Encoding');
  assert.equal(Number(br.h['content-length']), br.size);
  assert.ok(br.size < 300);
  assert.equal((await get('app-1.js', 'gzip')).h['content-encoding'], 'gzip');
  for (const accept of [null, 'br;q=0, gzip;q=0']) {
    const plain = await get('app-1.js', accept);
    assert.equal(plain.h['content-encoding'], undefined);
    assert.equal(plain.size, code.length);
    assert.equal(plain.h.vary, 'Accept-Encoding');
  }
  assert.equal((await get('face-1.webp', 'br')).h['content-encoding'], undefined);
  // the file was built again and its copies were not
  const later = new Date(Date.now() + 60_000);
  utimesSync(join(dir, 'app-1.js'), later, later);
  assert.equal((await get('app-1.js', 'br')).h['content-encoding'], undefined);
});

test('while a build writes the pages a browser waits for them and keeps nothing it read meanwhile', async (t) => {
  const mark = join(dist, 'player.building');
  t.after(() => rmSync(mark, { force: true }));
  mkdirSync(join(dist, 'player', 'assets'), { recursive: true });
  writeFileSync(join(dist, 'player', 'assets', 'half-1.js'), 'let a = 1;');
  const get = async (path) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`);
    return { status: r.status, cache: r.headers.get('cache-control'), again: r.headers.get('refresh'), text: await r.text() };
  };
  writeFileSync(mark, String(process.pid));
  const page = await get('/');
  assert.deepEqual([page.status, page.cache, page.again], [503, 'no-store', '3']);
  assert.match(page.text, /<html lang="en">.*updating its pages/s);
  assert.equal((await get('/assets/half-1.js')).cache, 'no-store');
  const none = await get('/assets/not-yet-1.js');
  assert.deepEqual([none.status, none.cache, none.text], [404, 'no-store', 'Not found']);
  // marks of builds that were killed: long ago, and before the clock was set back
  for (const away of [-3_600_000, 3_600_000]) {
    const at = new Date(Date.now() + away);
    utimesSync(mark, at, at);
    assert.equal((await get('/')).status, 200, String(away));
  }
  // one of a moment ago
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  writeFileSync(mark, String(dead));
  assert.equal((await get('/')).status, 200);
  rmSync(mark);
  assert.match((await get('/')).text, /<title>player/);
  assert.match((await get('/assets/half-1.js')).cache, /immutable/);
});

test('what an Accept-Encoding takes', () => {
  assert.equal(takesEncoding('gzip, br;q=0.8', 'br'), true);
  assert.equal(takesEncoding('*;q=0.5', 'br'), true);
  assert.equal(takesEncoding('*, br;q=0', 'br'), false);
  assert.equal(takesEncoding('br;q=0.0', 'br'), false);
  assert.equal(takesEncoding('brotli', 'br'), false);
  assert.equal(takesEncoding(undefined, 'gzip'), false);
});

test('the page of a player comes in the language the GM set', async () => {
  const get = async (path, headers) => (await fetch(`http://127.0.0.1:${port}${path}`, { headers })).text();
  assert.match(await get('/', { 'accept-encoding': 'identity' }), /^<!doctype html><html lang="en"><title>player/);
  assert.match(await get('/', { 'accept-encoding': 'gzip' }), /^<!doctype html><html lang="en"><title>player/, 'never the squeezed copy, which is Russian');
  assert.equal(withLang('<html lang="ru"><body lang="ru">', 'en'), '<html lang="en"><body lang="ru">');
});

test('a phone gets the manifest in the language of the table and the icons it names, and nothing else of the folder', async () => {
  const at = (path) => fetch(`http://127.0.0.1:${port}${path}`);
  const res = await at('/app.webmanifest');
  assert.equal(res.headers.get('content-type'), 'application/manifest+json');
  // by this the table knows its own link through the internet (server.mjs `linkLeadsHere`)
  assert.match(res.headers.get('x-table-start'), /^[0-9a-f]{16}$/);
  assert.equal(await linkLeadsHere(`http://127.0.0.1:${port}`, port), 'here');
  const app = await res.json();
  assert.equal(app.name, 'Game table');
  assert.equal(app.start_url, '/');
  for (const src of [...app.icons.map((i) => i.src), '/app/icon-180.png']) {
    const icon = await at(src);
    assert.equal(icon.status, 200, src);
    assert.equal(icon.headers.get('content-type'), 'image/png');
    // width of a PNG: what the manifest says of it
    const width = Buffer.from(await icon.arrayBuffer()).readUInt32BE(16);
    assert.ok(src.includes(String(width)), `${src}: ${width}`);
  }
  assert.equal((await at('/app/main.ts')).status, 404);
  assert.equal((await at('/app/..%2Fplayer%2Findex.html')).status, 404);
});
