// The workshop on the real server.mjs in a child process: nobody but the GM gets a file of it, the page goes out with its
// own headers and the language of the table, and a character goes there and back over HTTP as the page sends it.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaultSettings } from '../shared/model.ts';
import { packPortable, unpackPortable } from '../shared/portable.ts';
import { makeAbility, makeChar, writeCampaign } from './testkit.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCENE = 'zz-workshop';
const KEY = 'a-key-of-this-test';
let work;
let child;
let base;

before(async () => {
  work = mkdtempSync(join(tmpdir(), 'dnd3d-workshop-'));
  writeFileSync(join(work, 'key'), `${KEY}\n`);
  writeCampaign(join(work, 'campaign'), {
    settings: { ...defaultSettings(), lang: 'en' },
    chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', gmNotes: 'предатель', abilities: ['spark', 'doom'] })],
    abilities: [makeAbility('spark'), makeAbility('doom', { castBy: 'gm' })],
  });
  for (const [page, text] of [['zz-workshop/player', 'player'], ['zz-workshop/gm', 'gm'], ['_workshop', 'workshop']]) {
    mkdirSync(join(work, 'dist', page, 'assets'), { recursive: true });
    writeFileSync(join(work, 'dist', page, 'index.html'), `<!doctype html><html lang="ru"><title>${text}</title></html>`);
  }
  writeFileSync(join(work, 'dist', '_workshop', 'assets', 'index-1.js'), 'export {};');
  const at = (name) => JSON.stringify(join(work, name));
  const boot = `
    import { startServer } from ${JSON.stringify(pathToFileURL(join(ROOT, 'server', 'server.mjs')).href)};
    const s = await startServer({ scene: ${JSON.stringify(SCENE)}, port: 0, campaignDir: ${at('campaign')}, distRoot: ${at('dist')}, stateDir: ${at('state')}, keyFile: ${at('key')} });
    console.log('PORT=' + s.port);
    process.on('message', async () => { await s.close(); process.exit(0); });
  `;
  let out = '';
  child = spawn(process.execPath, ['--input-type=module', '-e', boot], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  for (let i = 0; i < 600 && !/PORT=\d+/.test(out) && child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 50));
  const m = /PORT=(\d+)/.exec(out);
  if (!m) throw new Error(`the server did not start:\n${out}`);
  base = `http://127.0.0.1:${m[1]}`;
});

after(async () => {
  if (child?.connected) {
    const gone = new Promise((r) => child.once('exit', r));
    child.send('stop');
    await Promise.race([gone, new Promise((r) => setTimeout(r, 5000).unref())]);
  }
  child?.kill();
  rmSync(work, { recursive: true, force: true });
});

const cookie = `gmkey=${KEY}`;
const get = (path, headers = { cookie }) => fetch(base + path, { headers, redirect: 'manual' });
const sheet = () => JSON.parse(readFileSync(join(work, 'campaign', 'characters', 'rin.json'), 'utf8'));

test('without the key there is no workshop, neither its page nor its files, and nobody is told that there is one', async () => {
  for (const path of ['/gm/workshop', '/gm/workshop/', '/gm/workshop/index.html', '/gm/workshop/?char=rin', '/gm/workshop/assets/index-1.js', '/workshop/', '/_workshop/index.html']) {
    for (const headers of [{}, { cookie: 'gmkey=wrong' }]) {
      const r = await get(path, headers);
      assert.equal(r.status, 404, path);
      assert.equal(await r.text(), 'Not found', path);
    }
  }
});

test('the GM gets the page in the language of the table with headers of its own, and nothing outside its folder', async () => {
  const page = await get('/gm/workshop/?char=rin');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<html lang="en"><title>workshop/);
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, new RegExp(`connect-src ${base.slice('http://'.length)}/gm/workshop/ `));
  assert.match(csp, /default-src 'none'/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.equal(page.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  assert.doesNotMatch((await get('/gm/')).headers.get('content-security-policy'), /default-src/, 'the page of the GM has the headers it had');
  assert.equal((await get('/gm/workshop')).headers.get('location'), '/gm/workshop/');
  assert.equal((await get('/gm/workshop/assets/index-1.js')).status, 200);
  for (const path of ['/gm/workshop/..%2F..%2Fkey', '/gm/workshop/..%2F_workshop.building', '/gm/workshop/none.js']) assert.equal((await get(path)).status, 404, path);
  assert.equal((await fetch(`${base}/gm/workshop/`, { method: 'POST', headers: { cookie, origin: base } })).status, 404);
});

/** The path as it stands: `fetch` would put it in order first. */
const raw = (path, headers = {}) => new Promise((done, fail) => {
  const { hostname, port } = new URL(base);
  request({ hostname, port, path, headers: { cookie, ...headers } }, (r) => { r.resume(); r.on('end', () => done({ status: r.statusCode, csp: r.headers['content-security-policy'] ?? '' })); }).on('error', fail).end();
});

test('a file of the workshop has one address, and no answer of the folder goes out under the headers of the GM\'s page', async () => {
  const strict = /default-src 'none'.*connect-src [^;']*\/gm\/workshop\/ [^;']*;/;
  for (const path of ['', 'index.html', 'index.html?char=rin', 'assets/index-1.js', 'assets%2Findex-1.js', '%69ndex.html']) {
    const r = await raw(`/gm/workshop/${path}`);
    assert.equal(r.status, 200, path);
    assert.match(r.csp, strict, path);
  }
  for (const path of ['INDEX.HTML', 'Index.html', '/index.html', '//index.html', './/index.html', 'index.html/', 'index.html%2F', '%5Cindex.html', '%2e%2e%5c_workshop/index.html', '%2e%2e%5c_workshop%5cindex.html',
    '..%2F_workshop%2Findex.html', 'assets%2F..%2Findex.html', 'assets%5C..%5Cindex.html', 'assets%5Cindex-1.js', '.%2Findex.html', 'index.html.', 'index.html%20', 'index.html%00', 'index.html::$DATA', 'index.html%3A%3A$DATA',
    'ASSETS/index-1.js', 'assets//index-1.js', 'assets', 'assets/', 'none.js']) {
    const r = await raw(`/gm/workshop/${path}`);
    assert.equal(r.status, 404, path);
    assert.match(r.csp, strict, path);
  }
  // asked by an address a policy cannot name: nothing of the table is open to the page
  for (const host of ['[::1]:3341', 'x y']) for (const path of ['', 'assets/index-1.js']) assert.match((await raw(`/gm/workshop/${path}`, { host })).csp, /connect-src blob: data:;/, host);
});

test('a character is taken, changed, shown and accepted; what only the GM has stays in the campaign', async () => {
  const taken = await get('/gm/api/workshop/file/rin');
  assert.equal(taken.status, 200);
  const { value: doc } = await unpackPortable(new Uint8Array(await taken.arrayBuffer()));
  assert.deepEqual(doc.abilities.map((a) => a.id), ['spark']);
  assert.ok(!JSON.stringify(doc).includes('предатель'));

  const send = (rest, value, headers = { cookie, origin: base }) => fetch(`${base}/gm/api/workshop/${rest}`, { method: 'POST', body: packPortable(value), headers });
  const next = { ...doc, character: { ...doc.character, level: doc.character.level + 1 } };
  for (const headers of [{}, { cookie }, { cookie, origin: 'https://evil.example' }]) assert.equal((await send('read', next, headers)).status, 404);
  const { look } = await (await send('read?hp=0', next)).json();
  assert.deepEqual([look.name, look.fresh, look.dirty, look.changes.length], ['Рин', false, true, 1]);
  assert.equal(sheet().level, doc.character.level, 'nothing is written before «Принять»');

  // the sheet moves on at the table while the GM reads the card
  const moved = { ...sheet(), subtitle: 'в пути' };
  writeFileSync(join(work, 'campaign', 'characters', 'rin.json'), JSON.stringify(moved));
  let late;
  // the table takes a file edited by hand once it has seen it
  for (let i = 0; i < 100; i++) {
    late = await send('read?hp=0', next);
    if ((await late.clone().json()).look.seen !== look.seen) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const stale = await send(`accept?hp=0&seen=${look.seen}`, next);
  assert.equal(stale.status, 409);
  const again = await stale.json();
  assert.match(again.error, /Посмотрите ещё раз/);
  assert.equal((await send(`accept?hp=0&seen=${again.look.seen}`, next)).status, 200);
  assert.equal(sheet().level, doc.character.level + 1);
  assert.deepEqual([sheet().gmNotes, sheet().owner, sheet().abilities], ['предатель', 'Мио', ['spark', 'doom']]);
  assert.ok(existsSync(join(work, 'campaign', 'backups')));
});
