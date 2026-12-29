// A level on the real server.mjs in a child process: who may upload one, what a page gets of it, and the scene in the
// GM's list, on the storage page, in the archive and on its way from another scene.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOUSE, levelGlb } from '../shared/level-testkit.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GLB = levelGlb(HOUSE.map((p) => ({ ...p, extras: 'SECRET' })));
const BUILD = 'abcdefabcdef0123';
let work;
let gm;
let table;

/** The server of `scene` on the test's own folders. */
async function start(scene) {
  const at = (name) => JSON.stringify(join(work, name));
  const boot = `
    import { startServer } from ${JSON.stringify(pathToFileURL(join(ROOT, 'server', 'server.mjs')).href)};
    const s = await startServer({ scene: ${JSON.stringify(scene)}, port: 0, campaignDir: ${at('campaign')}, scenesDir: ${at('scenes')}, distRoot: ${at('dist')}, stateDir: ${at('state')} });
    console.log('PORT=' + s.port);
    process.on('message', async (m) => { if (m === 'stop') { await s.close(); process.exit(0); } });
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', boot], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...process.env, DND3D_PREPARE: '1' } });
  const it = { out: '', asked: [], switched: [] };
  child.stdout.on('data', (d) => (it.out += d));
  child.stderr.on('data', (d) => (it.out += d));
  // the part of tools/run.mjs: every scene builds
  child.on('message', (m) => {
    if (typeof m?.prepare === 'string') { it.asked.push(m.prepare); child.send({ prepared: m.prepare, id: m.id, error: null }); }
    if (typeof m?.switchTo === 'string') it.switched.push(m.switchTo);
  });
  const gone = new Promise((r) => child.once('exit', r));
  for (let i = 0; i < 600 && !/PORT=\d+/.test(it.out) && child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 50));
  it.base = `http://127.0.0.1:${/PORT=(\d+)/.exec(it.out)?.[1]}`;
  it.stop = async () => {
    // after a switch it goes by itself, and may be gone between the look and the word
    if (child.connected) child.send('stop', () => {});
    await Promise.race([gone, new Promise((r) => setTimeout(r, 5000).unref())]);
    child.kill();
  };
  return it;
}

before(async () => {
  work = mkdtempSync(join(tmpdir(), 'dnd3d-level-'));
  cpSync(join(ROOT, 'scenes', 'example-2d'), join(work, 'scenes', 'inn'), { recursive: true });
  mkdirSync(join(work, 'scenes', '_new-killed'));
  writeFileSync(join(work, 'scenes', '_new-killed', 'upload.part'), 'half');
  for (const [dir, page] of [['_2d', 'player'], ['_2d', 'gm'], ['_level', 'player'], ['_level', 'gm']]) {
    mkdirSync(join(work, 'dist', dir, page), { recursive: true });
    writeFileSync(join(work, 'dist', dir, page, 'index.html'), `<!doctype html><head><meta name="scene-build" content="${BUILD}" /></head><title>${dir} ${page}</title></html>`);
  }
  table = await start('inn');
  gm = `gmkey=${encodeURIComponent(readFileSync(join(ROOT, 'server', '.gm-key'), 'utf8').trim())}`;
});
after(async () => {
  await table?.stop();
  rmSync(work, { recursive: true, force: true });
});

const scenesNow = () => readdirSync(join(work, 'scenes')).sort();
const upload = (headers, body = GLB) => fetch(`${table.base}/gm/api/scenes/level`, {
  method: 'POST', body, headers: { 'X-Scene-Title': encodeURIComponent('Старый дом'), 'X-File-Name': encodeURIComponent('дом SECRET.glb'), ...headers },
});
const mine = () => ({ cookie: gm, origin: table.base });

test('a level is uploaded by the GM alone, from a page of this server', async () => {
  assert.deepEqual(scenesNow(), ['inn'], 'the half of a scene a killed server left is gone');
  for (const headers of [{}, { cookie: 'gmkey=wrong', origin: table.base }, { cookie: gm }, { cookie: gm, origin: 'https://evil.example' }]) {
    assert.equal((await upload(headers)).status, 404, JSON.stringify(Object.keys(headers)));
  }
  assert.equal((await fetch(`${table.base}/gm/api/scenes/level`, { headers: { cookie: gm } })).status, 404, 'there is nothing to read here');
  const bad = await upload(mine(), GLB.subarray(0, 900));
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /^Уровень не сделан: /);
  assert.equal((await upload({ ...mine(), 'X-Scene-Title': '%E0%A4%A' })).status, 400, 'a title that is none');
  assert.deepEqual(scenesNow(), ['inn']);
  const ok = await upload({ ...mine(), 'X-Level-Said': encodeURIComponent('{"tip":{"times":3,"sure":false}}') });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true, id: 'staryy-dom', title: 'Старый дом' });
  assert.deepEqual(scenesNow(), ['inn', 'staryy-dom']);
});

test('the scene is in the list, in the archive and on the storage page like any other of the GM\'s', async () => {
  const get = async (path) => (await fetch(`${table.base}/gm/api/${path}`, { headers: { cookie: gm } })).json();
  const { scenes } = await get('scenes');
  assert.equal(scenes.find((s) => s.id === 'staryy-dom')?.title, 'Старый дом');
  const packed = async () => (await get('campaign?check')).bytes;
  const whole = await packed();
  const post = (at, body) => fetch(`${table.base}/gm/api/scenes/${at}`, { method: 'POST', headers: { ...mine(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await post('remove', { id: 'staryy-dom' })).status, 200);
  const storage = await get('storage');
  assert.ok(storage.removed.find((s) => s.id === 'staryy-dom').bytes > GLB.length / 2);
  assert.ok(whole - await packed() > GLB.length / 2, 'the archive had it, and leaves out what is removed');
  assert.equal((await post('restore', { id: 'staryy-dom' })).status, 200);
  assert.equal((await post('switch', { to: 'staryy-dom' })).status, 200);
  for (let i = 0; i < 100 && table.switched.length === 0; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual([table.asked, table.switched], [['staryy-dom'], ['staryy-dom']]);
});

test('the pages of a level get it as data: the players without a word of the file, the GM with its names', async () => {
  await table.stop();
  table = await start('staryy-dom');
  const get = (path, headers = {}) => fetch(table.base + path, { headers });
  assert.match(await (await get('/')).text(), /_level player/);
  assert.match(await (await get('/gm/', { cookie: gm })).text(), /_level gm/);
  const page = await (await get('/scene/level.json')).text();
  assert.doesNotMatch(page, /SECRET|Door|Roof|nodes|source|build|guessed/);
  assert.equal(await (await get('/scene/level.json', { cookie: gm })).text(), page, 'the player\'s address, whoever asks');
  const { id, rev, url, meta } = JSON.parse(page);
  assert.deepEqual([id, meta], ['staryy-dom', { title: 'Старый дом' }]);
  assert.deepEqual(await (await get('/scene.json')).json(), { id, rev });

  const model = await get(url);
  assert.equal(model.status, 200);
  assert.equal(model.headers.get('content-type'), 'model/gltf-binary');
  assert.match(model.headers.get('cache-control'), /immutable/);
  assert.equal(model.headers.get('x-content-type-options'), 'nosniff');
  assert.doesNotMatch(Buffer.from(await model.arrayBuffer()).toString('latin1'), /SECRET|Door|Roof/);
  const file = new URL(url, table.base).pathname.split('/').at(-1);
  for (const path of ['/scene/map.json', '/scene/file/level.json', '/scene/file/meta.json', `/scene/file/..%2Fstaryy-dom%2F${file}`, `/scene/file/${file}/`, '/scene/file/level-00000000.glb',
    '/scene/file/', `/scene/${file}`, '/scenes/staryy-dom/level.json', `/scenes/staryy-dom/${file}`]) assert.equal((await get(path)).status, 404, path);

  assert.equal((await get('/gm/api/scene/level.json')).status, 404);
  assert.equal((await get('/gm/api/scene/map.json', { cookie: gm })).status, 404);
  const own = await (await get('/gm/api/scene/level.json', { cookie: gm })).json();
  assert.equal(own.source, 'дом SECRET.glb');
  assert.ok(own.nodes.some((n) => n.name === 'Door_01'));
  assert.deepEqual(own.guessed, { tip: 3 }, 'what the browser found in the file came with it');
  assert.match(own.build, /^[0-9a-f]{16}$/);
  assert.notEqual(own.build, BUILD);
  assert.equal((await (await get('/gm/api/scene.json', { cookie: gm })).json()).rev, own.rev);

  // the GM's edit of the file reaches the pages of a running server
  const at = join(work, 'scenes', 'staryy-dom', 'level.json');
  writeFileSync(at, JSON.stringify({ ...JSON.parse(readFileSync(at, 'utf8')), turn: 90 }));
  assert.notEqual((await (await get('/scene.json')).json()).rev, rev);
  assert.notEqual((await (await get('/gm/api/scene/level.json', { cookie: gm })).json()).build, own.build);
  assert.doesNotMatch(table.out, /Сбой на сервере/);
});

test('a level that cannot be read does not start, and says why', async () => {
  await table.stop();
  writeFileSync(join(work, 'scenes', 'staryy-dom', 'level.json'), '{"v":1}');
  table = await start('staryy-dom');
  assert.match(table.out, /Сцена «staryy-dom» не открывается: level\.json: /);
  assert.ok(existsSync(join(work, 'scenes', 'staryy-dom')));
});
