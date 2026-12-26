// The real dev server (Vite in middleware mode) in a child process: the sources of the GM layer go only to a request
// with the GM key, whether it asks for them directly or through Vite's absolute-file routes, and the GM page still
// loads every module it imports.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { get as httpGet } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const root = ROOT.replace(/\\/g, '/').replace(/\/$/, '');
let work;
let child;
let out = '';
let base;
let cookie;

before(async () => {
  work = mkdtempSync(join(tmpdir(), 'dnd3d-dev-'));
  const boot = `
    import { startServer } from ${JSON.stringify(pathToFileURL(join(ROOT, 'server', 'server.mjs')).href)};
    const s = await startServer({ scene: 'example', port: 0, dev: true, campaignDir: ${JSON.stringify(join(work, 'campaign'))}, stateDir: ${JSON.stringify(join(work, 'state'))} });
    console.log('PORT=' + s.port);
    process.on('message', async () => { await s.close(); process.exit(0); });
  `;
  child = spawn(process.execPath, ['--input-type=module', '-e', boot], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  for (let i = 0; i < 1200 && !/PORT=\d+/.test(out); i++) await new Promise((r) => setTimeout(r, 50));
  const m = /PORT=(\d+)/.exec(out);
  if (!m) throw new Error(`the dev server did not start:\n${out.slice(-4000)}`);
  base = `http://127.0.0.1:${m[1]}`;
  cookie = `gmkey=${encodeURIComponent(readFileSync(join(ROOT, 'server', '.gm-key'), 'utf8').trim())}`;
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

/**
 * A connection of its own for every request: a kept one may be closed as idle by a server that was busy with a slow
 * transform, just as the next request goes out on it. The path goes as it is written, `..` included.
 */
const load = (path, withKey = false) => new Promise((resolve, reject) => {
  // letters and spaces of the folder's name escaped, as fetch would, and nothing else touched
  const raw = path.replace(/[^\x21-\x7e]+/g, encodeURIComponent);
  httpGet(base, { path: raw, agent: false, headers: withKey ? { cookie } : {} }, (res) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (d) => (text += d));
    res.on('end', () => resolve({ status: res.statusCode, text }));
    res.on('error', reject);
  }).on('error', reject);
});
const status = async (path, withKey = false) => (await load(path, withKey)).status;

test('a request without the key gets no GM source, by any route Vite serves', async () => {
  for (const path of [
    '/scenes/example/gm.ts', '/engine/gm/net.ts', '/pages/gm/main.ts',
    `/@fs/${root}/scenes/example/gm.ts`, `/@fs/${root}/engine/gm/net.ts`, `/@fs/${root.toUpperCase()}/ENGINE/GM/net.ts`,
    `/@fs/${root}/engine/table/../gm/net.ts`, `/@id/${root}/engine/gm/net.ts`,
  ]) assert.equal(await status(path), 404, path);
  // the same routes serve the public sources, so the refusals above are the key's
  assert.equal(await status(`/@fs/${root}/engine/app.ts`), 200);
  assert.equal(await status('/engine/app.ts'), 200);
});

test('the GM page with the key loads its entry and every module the entry imports', async () => {
  const main = await load('/pages/gm/main.ts', true);
  assert.equal(main.status, 200);
  const imports = [...main.text.matchAll(/(?:from|import) "(\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(imports.some((p) => /\/gm[./]/.test(p)), `no GM module among ${imports.join(', ')}`);
  for (const path of imports) assert.equal(await status(path, true), 200, path);
  assert.equal(await status(`/@fs/${root}/engine/gm/net.ts`, true), 200);
});
