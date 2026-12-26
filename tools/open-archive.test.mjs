// «Открыть кампанию из архива» through the whole program: tools/run.mjs opens the archive between two servers, and gives the
// campaign before back when no server starts on the new one.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { writeZip } from '../shared/zip.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function until(what, ask, ms = 90_000) {
  const end = Date.now() + ms;
  for (;;) {
    const got = await ask().catch(() => null);
    if (got) return got;
    if (Date.now() > end) throw new Error(`waited in vain: ${what}`);
    await sleep(50);
  }
}

const freePort = () => new Promise((done) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => done(port));
  });
});

test('an archive opened from the page: the table comes back on it, and on the campaign before when its server does not start', { timeout: 300_000 }, async () => {
  const data = mkdtempSync(join(tmpdir(), 'dnd3d-open-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const file = (...at) => join(data, ...at);
  const { VTT_DATA: _d, VTT_PORT: _p, ...env } = process.env;
  const table = spawn(process.execPath, ['tools/run.mjs', 'example-2d', '--dev', '--no-open', '--host', '127.0.0.1', '--port', String(port), '--data', data], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  for (const s of [table.stdout, table.stderr]) s.on('data', (d) => (out += d));
  const gone = new Promise((done) => table.once('exit', done));
  const server = () => JSON.parse(readFileSync(file('campaign', '.runtime', 'server.lock'), 'utf8')).pid;
  /** The scene served and the mark of the campaign; null while the table is away. */
  const served = async () => {
    const res = await fetch(`${base}/scene.json`);
    return res.ok ? { id: (await res.json()).id, campaign: res.headers.get('x-campaign') ?? '' } : null;
  };
  try {
    assert.deepEqual(await until('the first start', served), { id: 'example-2d', campaign: '' });
    const cookie = `gmkey=${encodeURIComponent(readFileSync(file('gm-key'), 'utf8').trim())}`;
    const ask = async (what, body) => {
      const res = await fetch(`${base}/gm/api/campaign/open${what}`, { method: 'POST', headers: { cookie, origin: base }, body });
      const said = await res.json();
      assert.equal(res.status, 200, said.error);
      return said;
    };
    const example = (name) => new Uint8Array(readFileSync(join(ROOT, 'scenes', 'example-2d', name)));
    const text = (s) => new TextEncoder().encode(s);
    const archive = (...pictures) => writeZip([
      { name: 'campaign/settings.json', bytes: text('{ "v": 1 }') }, { name: 'scenes/port/map.json', bytes: example('map.json') },
      ...pictures.map((name) => ({ name: `scenes/port/${name}`, bytes: example(name) })),
    ]);
    const open = async (bytes) => {
      assert.deepEqual((await ask('', bytes)).look.scenes, ['port']);
      await ask('/yes');
      await ask('/restart');
    };
    const before = readdirSync(file('campaign')).filter((n) => !n.startsWith('.')).sort();
    // a new campaign has the file only where the computer speaks English (tools/first-language.mjs)
    const settings = (dir) => (existsSync(file(dir, 'settings.json')) ? readFileSync(file(dir, 'settings.json'), 'utf8') : null);
    const had = settings('campaign');

    // no server starts on its only scene: a picture of the map is missing
    await open(archive('map.webp'));
    const back = await until('the campaign before', async () => { const s = await served(); return s?.campaign ? s : null; });
    assert.equal(back.id, 'example-2d');
    assert.match(out, /The campaign from the archive did not start|Кампания из архива не запустилась/);
    assert.equal(existsSync(file('scenes', 'port')), false);
    assert.equal(settings('campaign'), had);
    for (const n of before) assert.ok(existsSync(file('campaign', n)), n);

    // and one that is whole
    await open(archive('map.webp', 'upstairs.webp'));
    const now = await until('the new campaign', async () => { const s = await served(); return s && s.campaign !== back.campaign ? s : null; });
    assert.equal(now.id, 'port');
    const [kept] = readdirSync(data).filter((n) => n.startsWith('before-restore-'));
    assert.equal(settings(join(kept, 'campaign')), had);
    assert.equal(existsSync(file('.restoring')), false);
  } catch (e) {
    throw new Error(`${e.stack}\n— the window of the table:\n${out}`);
  } finally {
    const last = existsSync(file('campaign', '.runtime', 'server.lock')) ? server() : null;
    table.kill();
    await gone;
    // its server goes once the parent has gone: after a save, or on Windows at once and with its lock left behind
    const alive = () => { try { return process.kill(last, 0); } catch { return false; } };
    for (let i = 0; i < 100 && last !== null && alive(); i++) await sleep(100);
    if (last !== null) try { process.kill(last, 'SIGKILL'); } catch { /* gone */ }
    rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
