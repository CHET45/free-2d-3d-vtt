// A 2D scene on the real server.mjs in a child process: what of its folder a page gets, and who may change it.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PROTOCOL } from '../shared/protocol.ts';
import { EN_GM } from '../engine/gm/lang/en.ts';
import { connectClient } from './testkit.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let work;
let child;
let out = '';
let base;
let gm;

before(async () => {
  work = mkdtempSync(join(tmpdir(), 'dnd3d-scene-'));
  cpSync(join(ROOT, 'scenes', 'example-2d'), join(work, 'scenes', 'inn'), { recursive: true });
  // the map of the example without its walls and its rooms upstairs: a test of either puts its own
  const mapFile = join(work, 'scenes', 'inn', 'map.json');
  const { walls: _w, entry: _e, ground: _g, floors: _f, ...bare } = JSON.parse(readFileSync(mapFile, 'utf8'));
  bare.places = bare.places.filter((p) => !p.to);
  writeFileSync(mapFile, JSON.stringify(bare));
  for (const page of ['player', 'gm']) {
    mkdirSync(join(work, 'dist', '_2d', page), { recursive: true });
    writeFileSync(join(work, 'dist', '_2d', page, 'index.html'), `<!doctype html><title>${page}</title>`);
    mkdirSync(join(work, 'dist', '_3d', page), { recursive: true });
    writeFileSync(join(work, 'dist', '_3d', page, 'index.html'), `<!doctype html><title>raised ${page}</title>`);
  }
  const at = (name) => JSON.stringify(join(work, name));
  const boot = `
    import { startServer } from ${JSON.stringify(pathToFileURL(join(ROOT, 'server', 'server.mjs')).href)};
    const s = await startServer({ scene: 'inn', port: 0, campaignDir: ${at('campaign')}, scenesDir: ${at('scenes')}, distRoot: ${at('dist')}, stateDir: ${at('state')} });
    console.log('PORT=' + s.port);
    process.on('message', async () => { await s.close(); process.exit(0); });
  `;
  child = spawn(process.execPath, ['--input-type=module', '-e', boot], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  for (let i = 0; i < 300 && !/PORT=\d+/.test(out); i++) await new Promise((r) => setTimeout(r, 50));
  const m = /PORT=(\d+)/.exec(out);
  if (!m) throw new Error(`the server did not start:\n${out}`);
  base = `http://127.0.0.1:${m[1]}`;
  gm = `gmkey=${encodeURIComponent(readFileSync(join(ROOT, 'server', '.gm-key'), 'utf8').trim())}`;
});

after(async () => {
  if (child?.connected) {
    const gone = new Promise((r) => child.once('exit', r));
    child.send('stop');
    await Promise.race([gone, new Promise((r) => setTimeout(r, 3000).unref())]);
  }
  child?.kill();
  rmSync(work, { recursive: true, force: true });
});

test('a page gets the map as data and its one picture, and nothing else of the scene\'s folder', async () => {
  const map = await (await fetch(`${base}/scene/map.json`)).json();
  assert.equal(map.id, 'inn');
  assert.equal(map.map.places.length, 5);
  assert.deepEqual(await (await fetch(`${base}/scene.json`)).json(), { id: 'inn', rev: map.rev });
  const pic = await fetch(base + map.image);
  assert.equal(pic.status, 200);
  assert.equal(pic.headers.get('content-type'), 'image/webp');
  assert.match(pic.headers.get('cache-control'), /immutable/);
  assert.deepEqual(Buffer.from(await pic.arrayBuffer()), readFileSync(join(work, 'scenes', 'inn', 'map.webp')));
  assert.doesNotMatch(JSON.stringify(map), /gmNotes|подпилили/);
  for (const p of ['/scene/picture/tokens.json', '/scene/picture/map.json', '/scene/picture/..%2Finn%2Ftokens.json', '/scene/picture/tokens%2Finnkeeper.webp',
    '/scene/picture/', '/scene/tokens.json', '/scene/', '/scenes/inn/tokens.json']) assert.equal((await fetch(base + p)).status, 404, p);
});

test('the map raised has pages of its own, the GM\'s only with the key; without a build of them their addresses lead to the flat ones', async () => {
  const get = (path, headers = {}) => fetch(base + path, { headers, redirect: 'manual' });
  assert.match(await (await get('/3d/')).text(), /<title>raised player</);
  assert.equal((await get('/3d')).headers.get('location'), '/3d/');
  assert.equal((await get('/3d/none.js')).status, 404);
  assert.equal((await get('/gm/3d/')).status, 404);
  assert.match(await (await get('/gm/3d/', { cookie: gm })).text(), /<title>raised gm</);
  assert.equal((await get('/gm/3d', { cookie: gm })).headers.get('location'), '/gm/3d/');
  assert.equal((await get('/3d?lang=en&stats')).headers.get('location'), '/3d/?lang=en&stats');
  assert.equal((await get('/gm/3d?lang=en', { cookie: gm })).headers.get('location'), '/gm/3d/?lang=en');
  assert.equal((await get('/gm?lang=en', { cookie: gm })).headers.get('location'), '/gm/?lang=en');
  rmSync(join(work, 'dist', '_3d'), { recursive: true });
  assert.equal((await get('/3d/')).headers.get('location'), '/');
  assert.equal((await get('/gm/3d/', { cookie: gm })).headers.get('location'), '/gm/');
  assert.equal((await get('/3d/?lang=en')).headers.get('location'), '/?lang=en');
});

test('an edit of map.json by hand reaches the pages of a running server', async () => {
  const file = join(work, 'scenes', 'inn', 'map.json');
  const { rev } = await (await fetch(`${base}/scene.json`)).json();
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), width: 36 }));
  assert.notEqual((await (await fetch(`${base}/scene.json`)).json()).rev, rev);
  assert.equal((await (await fetch(`${base}/scene/map.json`)).json()).size.w, 36);
});

test('the scenes are changed only with the GM\'s key, from a page of this server, by a body of a sane size', async () => {
  const { rev, map, meta } = await (await fetch(`${base}/scene/map.json`)).json();
  const body = { id: 'inn', base: rev, title: meta.title, width: 48, grid: map.grid, places: map.places };
  const post = (headers, b = body) => fetch(`${base}/gm/api/scenes/map`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(b) });
  assert.equal((await post({})).status, 404);
  assert.equal((await post({ cookie: 'gmkey=wrong' })).status, 404);
  assert.equal((await post({ cookie: gm, origin: 'https://evil.example' })).status, 404);
  assert.equal((await post({ cookie: gm })).status, 404, 'no Origin');
  assert.equal((await post({ cookie: gm, origin: base }, { ...body, title: 'Я'.repeat(600_000) })).status, 413);
  assert.equal((await (await fetch(`${base}/scene.json`)).json()).rev, rev);
  const ok = await post({ cookie: gm, origin: base });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).rev, (await (await fetch(`${base}/scene.json`)).json()).rev);
  assert.doesNotMatch(out, /Сбой на сервере/);
});

test('a place of the GM\'s own is given to the GM\'s page alone', async () => {
  const file = join(work, 'scenes', 'inn', 'map.json');
  const was = readFileSync(file, 'utf8');
  const map = JSON.parse(was);
  writeFileSync(file, JSON.stringify({ ...map, places: [...map.places, { id: 'ambush', name: 'Засада', note: '', at: [1, 1], gm: true }] }));
  const text = async (path, headers = {}) => (await fetch(base + path, { headers })).text();
  assert.doesNotMatch(await text('/scene/map.json'), /ambush/);
  assert.doesNotMatch(await text('/scene/map.json', { cookie: gm }), /ambush/, 'the player\'s address, whoever asks');
  assert.match(await text('/gm/api/scene/map.json', { cookie: gm }), /ambush/);
  assert.notEqual(JSON.parse(await text('/gm/api/scene.json', { cookie: gm })).rev, JSON.parse(await text('/scene.json')).rev);
  assert.equal((await fetch(`${base}/gm/api/scene/picture/map.webp`, { headers: { cookie: gm } })).status, 200);
  for (const name of ['tokens.json', '..%2Finn%2Fmap.webp', 'none.webp']) assert.equal((await fetch(`${base}/gm/api/scene/picture/${name}`, { headers: { cookie: gm } })).status, 404, name);
  for (const path of ['/gm/api/scene/map.json', '/gm/api/scene/picture/map.webp', '/gm/api/scene.json']) assert.equal((await fetch(base + path)).status, 404);
  writeFileSync(file, was);
});

test('the walls of the map are the GM\'s: saved from his page, kept by the scene, and no word of them to the players', async () => {
  const file = join(work, 'scenes', 'inn', 'map.json');
  const was = readFileSync(file, 'utf8');
  const { rev, map, meta } = await (await fetch(`${base}/gm/api/scene/map.json`, { headers: { cookie: gm } })).json();
  const players = await (await fetch(`${base}/scene/map.json`)).text();
  const walls = [{ a: [0, 4], b: [6, 4] }, { a: [6, 4], b: [7.5, 4], door: 'cellar', gm: true }];
  const save = (more) => fetch(`${base}/gm/api/scenes/map`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie: gm, origin: base },
    body: JSON.stringify({ id: 'inn', base: rev, title: meta.title, subtitle: meta.subtitle, width: map.width, grid: map.grid, places: map.places, ...more }),
  });
  assert.equal((await save({ walls: [{ a: [0, 4], b: [0, 4] }] })).status, 400);
  assert.equal((await save({ walls })).status, 200);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).walls, walls);
  assert.deepEqual((await (await fetch(`${base}/gm/api/scene/map.json`, { headers: { cookie: gm } })).json()).map.walls, walls);
  assert.equal(await (await fetch(`${base}/scene/map.json`)).text(), players, 'the players\' map is the same to a byte');
  writeFileSync(file, was);
});

test('with personal links given, the map and its picture are for those who hold one', async () => {
  const roster = join(work, 'campaign', 'players.json');
  const key = 'A'.repeat(22);
  const { image } = await (await fetch(`${base}/scene/map.json`)).json();
  const get = (path, headers = {}) => fetch(base + path, { headers });
  const until = async (status) => {
    for (let i = 0; i < 100 && (await get('/scene/map.json')).status !== status; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal((await get('/scene/map.json')).status, status);
  };
  const entry = async () => (await get('/scene.json')).headers.get('x-entry');
  assert.equal(await entry(), 'names');
  writeFileSync(roster, JSON.stringify({ v: 1, players: [{ name: 'Мио', key }] }));
  await until(403);
  assert.equal(await entry(), null);
  assert.equal((await get(image)).status, 403);
  assert.equal((await get('/scene/map.json', { 'x-player-key': 'B'.repeat(22) })).status, 403);
  assert.equal((await get(image, { cookie: 'playerpass=zz' })).status, 403);
  const map = await get('/scene/map.json', { 'x-player-key': key });
  assert.equal(map.status, 200);
  const cookie = map.headers.get('set-cookie').split(';')[0];
  assert.ok(!cookie.includes(key));
  assert.equal((await get(image, { cookie })).status, 200);
  assert.equal((await get(image, { cookie: gm })).status, 200, 'the GM\'s page shows the same picture');
  assert.equal((await get('/scene.json')).status, 200, 'which scene is served is no secret');
  rmSync(roster);
  await until(200);
});

test('the GM reads in the browser what the server wrote in its window; nobody else does', async () => {
  const file = join(work, 'scenes', 'inn', 'map.json');
  const was = readFileSync(file, 'utf8');
  writeFileSync(file, '{ broken');
  await fetch(`${base}/scene.json`);
  const res = await fetch(`${base}/gm/api/log`, { headers: { cookie: gm } });
  const { lines } = await res.json();
  assert.ok(lines.length > 0 && lines.every((l) => typeof l.at === 'number' && typeof l.text === 'string'), JSON.stringify(lines));
  assert.equal((await fetch(`${base}/gm/api/log`)).status, 404);
  assert.equal((await fetch(`${base}/gm/api/log`, { method: 'POST', headers: { cookie: gm, origin: base } })).status, 404);
  writeFileSync(file, was);
  await fetch(`${base}/scene.json`);
});

test('what the campaign takes on the disk is counted and cleaned by the GM alone, from a page of this server', async () => {
  const at = `${base}/gm/api/storage`;
  assert.equal((await fetch(at)).status, 404);
  assert.equal((await fetch(`${at}/pictures`, { method: 'POST', headers: { cookie: gm, origin: 'https://evil.example' } })).status, 404);
  assert.equal((await fetch(`${at}/other`, { method: 'POST', headers: { cookie: gm, origin: base } })).status, 404);
  const look = await (await fetch(at, { headers: { cookie: gm } })).json();
  assert.deepEqual([look.unused.files, look.removed], [0, []]);
  const done = await fetch(`${at}/pictures`, { method: 'POST', headers: { cookie: gm, origin: base } });
  assert.equal(done.status, 200);
  assert.equal((await done.json()).files, 0);
});

test('the archives of the workshop come and go only for the GM, from a page of this server', async () => {
  const at = `${base}/gm/api/workshop`;
  assert.equal((await fetch(`${at}/things`)).status, 404);
  assert.equal((await fetch(`${at}/file/rin`)).status, 404);
  assert.equal((await fetch(`${at}/read`, { method: 'POST', headers: { cookie: gm, origin: 'https://evil.example' }, body: 'x' })).status, 404);
  assert.deepEqual(await (await fetch(`${at}/things`, { headers: { cookie: gm } })).json(), { things: [] });
  const bad = await fetch(`${at}/read`, { method: 'POST', headers: { cookie: gm, origin: base }, body: 'not an archive' });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /Файл не принят/);
});

test('an earlier arrangement and the archive of the campaign are for the GM alone', async () => {
  const at = `${base}/gm/api/layouts`;
  const body = JSON.stringify({ at: 1 });
  assert.equal((await fetch(at)).status, 404);
  assert.equal((await fetch(`${base}/gm/api/campaign`)).status, 404);
  assert.equal((await fetch(`${base}/gm/api/campaign?where`)).status, 404);
  assert.deepEqual(await (await fetch(`${base}/gm/api/campaign?where`, { headers: { cookie: gm } })).json(), { folder: join(work, 'campaign'), apart: false });
  assert.equal((await fetch(`${at}/restore`, { method: 'POST', headers: { cookie: gm, origin: 'https://evil.example' }, body })).status, 404);
  assert.ok(Array.isArray((await (await fetch(at, { headers: { cookie: gm } })).json()).versions));
  const none = await fetch(`${at}/restore`, { method: 'POST', headers: { cookie: gm, origin: base }, body });
  assert.ok(none.status >= 400 && none.status < 500, String(none.status));
  assert.equal((await fetch(`${base}/gm/api/campaign/typo`, { headers: { cookie: gm } })).status, 404);
  const check = await (await fetch(`${base}/gm/api/campaign?check`, { headers: { cookie: gm } })).json();
  assert.ok(check.files > 0 && check.bytes > 0, JSON.stringify(check));
  const zip = await fetch(`${base}/gm/api/campaign`, { headers: { cookie: gm } });
  assert.equal(zip.status, 200);
  assert.match(zip.headers.get('content-disposition') ?? '', /attachment/);
  assert.equal(Buffer.from(await zip.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  // what the campaign was given of the starter set goes along, so the next table does not give it again
  writeFileSync(join(work, 'starter.json'), '{"probe":1}');
  const next = Buffer.from(await (await fetch(`${base}/gm/api/campaign`, { headers: { cookie: gm } })).arrayBuffer());
  rmSync(join(work, 'starter.json'));
  assert.ok(next.includes('starter.json{"probe":1}'));
});

test('no archive while the folder of the campaign is gone: it would have no campaign in it', async () => {
  const headers = { cookie: gm };
  const dir = join(work, 'campaign');
  // on Windows a file open at this very moment holds the folder
  const move = async (from, to) => {
    for (const end = performance.now() + 30_000; ; await new Promise((done) => setTimeout(done, 3))) {
      try {
        return renameSync(from, to);
      } catch (e) {
        if (performance.now() > end) throw e;
      }
    }
  };
  await move(dir, `${dir}-away`);
  try {
    for (const at of ['?check', '']) {
      const no = await fetch(`${base}/gm/api/campaign${at}`, { headers });
      assert.equal(no.status, 409, at);
      const { error } = await no.json();
      assert.match(error, /^Папки кампании нет на прежнем месте/);
      assert.ok(EN_GM[error], 'said in English too');
    }
    assert.ok(!existsSync(dir));
  } finally {
    await move(`${dir}-away`, dir);
  }
  assert.equal((await fetch(`${base}/gm/api/campaign?check`, { headers })).status, 200);
});

test('a note to a scene is in the archive of the campaign and in nothing a player gets', async () => {
  const headers = { cookie: gm, origin: base };
  const { current } = await (await fetch(`${base}/gm/api/scenes`, { headers })).json();
  const SECRET = 'Kluch pod bochkoy';
  const ask = (cookie) => fetch(`${base}/gm/api/scenes/note`, { method: 'POST', headers: cookie ? headers : { origin: base }, body: JSON.stringify({ id: current, text: SECRET, was: '' }) });
  assert.equal((await ask(false)).status, 404);
  assert.equal((await ask(true)).status, 200);
  assert.ok((await (await fetch(`${base}/gm/api/scenes`, { headers })).text()).includes(SECRET));
  assert.equal((await fetch(`${base}/gm/api/scenes`)).status, 404);
  for (const at of ['/', '/scene.json', '/scene/map.json', '/scene/level.json', `/campaign/scene-notes/${current}.json`, `/scene-notes/${current}.json`]) assert.ok(!(await (await fetch(base + at)).text()).includes(SECRET), at);
  const player = await connectClient(base, { role: 'player', name: 'Mio', protocol: PROTOCOL });
  await player.sync();
  assert.ok(player.events.length > 0 && !JSON.stringify([player.snapshot, player.events]).includes(SECRET));
  player.close();
  const zip = Buffer.from(await (await fetch(`${base}/gm/api/campaign`, { headers })).arrayBuffer());
  assert.ok(zip.includes(`campaign/scene-notes/${current}.json`) && zip.includes(SECRET));
  assert.equal((await fetch(`${base}/gm/api/scenes/note`, { method: 'POST', headers, body: JSON.stringify({ id: current, text: '', was: SECRET }) })).status, 200);
});

test('the pictures of the campaign are for the GM alone', async () => {
  const at = `${base}/gm/api/pictures`;
  assert.equal((await fetch(at)).status, 404);
  assert.equal((await fetch(`${at}/remove`, { method: 'POST', headers: { cookie: gm, origin: 'https://evil.example' }, body: '{}' })).status, 404);
  const look = await (await fetch(at, { headers: { cookie: gm } })).json();
  const map = look.items.find((p) => p.scene !== null);
  assert.ok(map, JSON.stringify(look));
  assert.equal((await fetch(base + map.url)).status, 404);
  const picture = await fetch(base + map.url, { headers: { cookie: gm } });
  assert.equal(picture.status, 200);
  assert.match(picture.headers.get('content-type') ?? '', /^image\//);
  await picture.arrayBuffer();
  assert.equal((await fetch(`${at}/remove`, { method: 'POST', headers: { cookie: gm, origin: base }, body: JSON.stringify({ id: 'x' }) })).status, 400);

  // one laid into the folder by hand goes to the bin and comes back, through everything a request passes
  const bytes = readFileSync(join(work, 'scenes', 'inn', 'map.webp'));
  const id = `${createHash('sha256').update(bytes).digest('hex').slice(0, 20)}.webp`;
  writeFileSync(join(work, 'campaign', 'assets', id), bytes);
  const media = async () => (await fetch(`${base}/media/${id}`, { method: 'HEAD' })).status;
  const act = async (what) => {
    const res = await fetch(`${at}/${what}`, { method: 'POST', headers: { cookie: gm, origin: base }, body: JSON.stringify({ id }) });
    return { status: res.status, ...await res.json() };
  };
  assert.equal(await media(), 200);
  const gone = await act('remove');
  assert.deepEqual([gone.status, gone.bin?.map((p) => p.id), await media()], [200, [id], 404], gone.error);
  const back = await act('restore');
  assert.deepEqual([back.status, back.bin, await media()], [200, [], 200], back.error);
});

test('a floor above the map: a player neither hears of it nor gets its picture, whatever he asks for', async () => {
  const dir = join(work, 'scenes', 'inn');
  const file = join(dir, 'map.json');
  const was = readFileSync(file, 'utf8');
  cpSync(join(dir, 'map.webp'), join(dir, 'attic.webp'));
  writeFileSync(file, JSON.stringify({ ...JSON.parse(was), floors: [{ id: 'up', name: 'Чердак', y: 3, image: 'attic.webp' }] }));
  const [open, full] = await Promise.all(['/scene/map.json', '/gm/api/scene/map.json'].map(async (at) => (await fetch(base + at, { headers: { cookie: gm } })).text()));
  assert.doesNotMatch(open, /attic|Чердак|floors/);
  const at = JSON.parse(full).floors[0].image;
  const [bare] = at.split('?');
  for (const guess of [bare, `${bare}?v=000000000000`]) assert.equal((await fetch(base + guess)).status, 404);
  // whoever knows of the floor has the address
  const pic = await fetch(base + at);
  assert.equal(pic.status, 200);
  await pic.arrayBuffer();
  writeFileSync(file, was);
});

test('no other site may show a page of the table in a frame', async () => {
  for (const [path, headers] of [['/', {}], ['/gm/', { cookie: gm }]]) {
    const res = await fetch(base + path, { headers });
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.match(res.headers.get('content-security-policy'), /^script-src 'self' [^;]*;.*frame-ancestors 'self'$/);
  }
});

test('the kits: only the GM sees and takes them, and only from a page of this table', async () => {
  const headers = { 'Content-Type': 'application/json' };
  const take = (more, body = { id: 'no-such-kit' }) => fetch(`${base}/gm/api/kits/take`, { method: 'POST', headers: { ...headers, ...more }, body: JSON.stringify(body) });
  assert.equal((await fetch(`${base}/gm/api/kits`)).status, 404);
  assert.equal((await fetch(`${base}/gm/api/kits`, { headers: { cookie: 'gmkey=wrong' } })).status, 404);
  const list = await fetch(`${base}/gm/api/kits`, { headers: { cookie: gm } });
  assert.equal(list.status, 200);
  assert.ok(Array.isArray((await list.json()).kits));
  assert.equal((await take({ origin: base })).status, 404, 'no cookie');
  assert.equal((await take({ cookie: gm })).status, 404, 'no Origin');
  assert.equal((await take({ cookie: gm, origin: 'https://example.org' })).status, 404, 'another site');
  const none = await take({ cookie: gm, origin: base });
  assert.equal(none.status, 409);
  assert.equal((await none.json()).error, 'Такого набора нет.');
});

test('a campaign from an archive: only the GM opens one, and only from a page of this table; a broken one touches nothing', async () => {
  const { writeZip } = await import('../shared/zip.ts');
  const at = `${base}/gm/api/campaign/open`;
  const zip = (files) => writeZip(Object.entries(files).map(([name, text]) => ({ name, bytes: new TextEncoder().encode(text) })));
  const good = zip({ 'campaign/settings.json': '{ "v": 1 }', 'scenes/port/map.json': '{}' });
  const send = (more, body = good, what = '') => fetch(at + what, { method: 'POST', headers: { 'Content-Type': 'application/zip', 'X-File-Name': encodeURIComponent('Моя игра.zip'), ...more }, body });
  // our own packer writes no such name
  const leading = Buffer.from(Buffer.from(zip({ 'campaign/settings.json': '{}', 'xx/campaign/x.json': '{}' })).toString('latin1').replaceAll('xx/campaign', '../campaign'), 'latin1');
  const aside = () => existsSync(join(work, '.restoring', 'new'));
  assert.equal((await fetch(at)).status, 404);
  assert.equal((await fetch(at, { headers: { cookie: 'gmkey=wrong' } })).status, 404);
  for (const [who, headers] of [['no cookie', { origin: base }], ['another key', { cookie: 'gmkey=wrong', origin: base }], ['no Origin', { cookie: gm }], ['another site', { cookie: gm, origin: 'https://example.org' }]]) {
    for (const what of ['', '/yes', '/mine', '/restart']) assert.equal((await send(headers, good, what)).status, 404, `${who} ${what}`);
  }
  assert.equal(aside(), false);

  const own = { cookie: gm, origin: base };
  for (const body of [good.slice(0, good.length - 30), new TextEncoder().encode('no archive'), zip({ 'notes.txt': 'x' }), leading]) {
    const res = await send(own, body);
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /[а-я]/);
    assert.equal(aside(), false);
  }
  const res = await send(own);
  const said = await res.json();
  assert.equal(res.status, 200, said.error);
  assert.deepEqual([said.look.name, said.look.scenes, said.go], ['Моя игра.zip', ['port'], false]);
  // the table plays on with its own campaign until the GM's word
  assert.equal(existsSync(join(work, 'scenes', 'port')), false);
  assert.equal((await send(own, null, '/restart')).status, 409);
  assert.equal((await send(own, null, '/yes')).status, 200);
  assert.equal((await send(own, null, '/other')).status, 404);
  assert.deepEqual((await (await send(own, null, '/no')).json()).look, null);
  assert.equal(aside(), false);
  assert.equal((await (await fetch(`${base}/scene.json`)).json()).id, 'inn');
});
