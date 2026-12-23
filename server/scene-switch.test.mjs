// The GM's «Перейти» to another scene: tools/run.mjs builds that scene while this one still runs, and a scene that does
// not build leaves the table where it is. This test plays the part of tools/run.mjs for a real server.mjs in a child.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const scene = `zz-switch-${process.pid}`;
const dist = join(ROOT, 'dist', scene);
let work;
let child;
let out = '';
let port;
let key;
/** What the fake tools/run.mjs answers to a build request: an error text, or null for a scene that built. */
let buildAnswer = null;
/** The fake tools/run.mjs does not answer at all: a build that hangs, or an answer lost. */
let silent = false;
const asked = [];
const switched = [];

before(async () => {
  work = mkdtempSync(join(tmpdir(), 'dnd3d-switch-'));
  for (const page of ['player', 'gm']) {
    mkdirSync(join(dist, page), { recursive: true });
    writeFileSync(join(dist, page, 'index.html'), `<!doctype html><title>${page}</title>`);
  }
  const boot = `
    import { startServer } from ${JSON.stringify(pathToFileURL(join(ROOT, 'server', 'server.mjs')).href)};
    const s = await startServer({ scene: ${JSON.stringify(scene)}, port: 0, campaignDir: ${JSON.stringify(join(work, 'campaign'))}, stateDir: ${JSON.stringify(join(work, 'state'))} });
    console.log('PORT=' + s.port);
    process.on('message', async (m) => { if (m === 'stop') { await s.close(); process.exit(0); } });
  `;
  child = spawn(process.execPath, ['--input-type=module', '-e', boot], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...process.env, DND3D_PREPARE: '1', DND3D_PREPARE_MS: '400' },
  });
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  child.on('message', (m) => {
    if (m && typeof m.prepare === 'string') {
      asked.push(m.prepare);
      if (!silent) child.send({ prepared: m.prepare, id: m.id, error: buildAnswer });
    }
    if (m && typeof m.switchTo === 'string') switched.push(m.switchTo);
  });
  for (let i = 0; i < 200 && !/PORT=\d+/.test(out); i++) await new Promise((r) => setTimeout(r, 50));
  const m = /PORT=(\d+)/.exec(out);
  if (!m) throw new Error(`the server did not start:\n${out}`);
  port = Number(m[1]);
  key = readFileSync(join(ROOT, 'server', '.gm-key'), 'utf8').trim();
});

after(async () => {
  if (child?.connected && child.exitCode === null) {
    const gone = new Promise((r) => child.once('exit', r));
    child.send('stop');
    await Promise.race([gone, new Promise((r) => setTimeout(r, 3000))]);
  }
  child?.kill();
  rmSync(dist, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

const switchTo = async (to) => {
  const res = await fetch(`http://127.0.0.1:${port}/gm/api/scenes/switch`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}`, Cookie: `gmkey=${encodeURIComponent(key)}` }, body: JSON.stringify({ to }),
  });
  return { status: res.status, body: await res.json() };
};

test('a scene that does not build is refused with its error, and the table stays on this scene', async () => {
  // Vite colours its errors for a terminal: the GM's console gets the text without the colour codes
  buildAnswer = '\u001b[31mBuild failed with 1 error:\u001b[0m\nФайл ведущего попал в сборку игроков: scenes/example/gm.ts';
  const { status, body } = await switchTo('example');
  assert.equal(status, 409);
  assert.match(body.error, /не собирается/);
  assert.match(body.error, /Build failed with 1 error: Файл ведущего попал в сборку игроков/);
  assert.doesNotMatch(body.error, /\u001b/);
  assert.deepEqual(asked, ['example']);
  assert.deepEqual(switched, []);
  assert.equal(child.exitCode, null, 'the server still runs');
  assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200);
});

test('a build that is never answered is refused after its wait, and the next switch is not told one is under way', async () => {
  silent = true;
  const { status, body } = await switchTo('example');
  silent = false;
  assert.equal(status, 409);
  assert.match(body.error, /не дождался/);
  assert.deepEqual(switched, []);
  assert.equal(child.exitCode, null, 'the server still runs');
  asked.length = 1;
});

test('once the scene builds, the same request moves the table', async () => {
  buildAnswer = null;
  const exited = new Promise((r) => child.once('exit', r));
  const { status } = await switchTo('example');
  assert.equal(status, 200);
  assert.equal(await exited, 75);
  assert.deepEqual(switched, ['example']);
  assert.deepEqual(asked, ['example', 'example']);
});
