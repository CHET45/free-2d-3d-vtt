// An error nobody caught (server/server.mjs `survive`): the server writes the table and exits, and tools/run.mjs starts it
// again (`afterChild`). An error in a timer that repeats must not keep a broken server writing the disk without end.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** A server in a child process on a scene of its own; `more`: code that runs after its start. */
function boot(t, name, more = '') {
  const scene = `zz-${name}-${process.pid}`;
  const dist = join(ROOT, 'dist', scene);
  const work = mkdtempSync(join(tmpdir(), `dnd3d-${name}-`));
  for (const page of ['player', 'gm']) {
    mkdirSync(join(dist, page), { recursive: true });
    writeFileSync(join(dist, page, 'index.html'), `<!doctype html><title>${page}</title>`);
  }
  const code = `
    import { startServer } from ${JSON.stringify(pathToFileURL(join(ROOT, 'server', 'server.mjs')).href)};
    const s = await startServer({ scene: ${JSON.stringify(scene)}, port: 0, campaignDir: ${JSON.stringify(join(work, 'campaign'))}, stateDir: ${JSON.stringify(join(work, 'state'))} });
    console.log('PORT=' + s.port);
    ${more}
  `;
  const heard = [];
  let out = '';
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...process.env, VTT_DATA: work, DND3D_PREPARE: '1' },
  });
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  child.on('message', (m) => heard.push(m));
  const exited = new Promise((resolve) => child.once('exit', (c) => resolve(c)));
  t.after(async () => {
    child.kill();
    await exited;
    rmSync(dist, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  });
  return {
    work, heard, said: () => out,
    // a start takes long on a busy computer; what follows is counted from the moment the server listens
    async up() {
      for (let i = 0; i < 1200 && !/PORT=\d+/.test(out) && child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 50));
    },
    /** tools/run.mjs is no more: its end of the channel closes. */
    left: () => child.disconnect(),
    ends: (ms) => Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve('still running'), ms).unref())]),
  };
}

test('an error in a repeating timer ends the server once: the crash log has it, the parent hears why, the code is not 0', async (t) => {
  const { work, heard, said, up, ends } = boot(t, 'crash', "setInterval(() => { throw new Error('boom in a timer'); }, 30);");
  await up();
  const code = await ends(8_000);
  assert.notEqual(code, 'still running', `the server went on after the error:\n${said().slice(-2000)}`);
  assert.ok(code !== 0 && code !== null, `exit code ${code}`);
  const crashes = readFileSync(join(work, 'crash.log'), 'utf8').split('\n').filter((l) => /boom in a timer$/.test(l) || /Error: boom in a timer/.test(l));
  assert.equal(crashes.length, 1, 'written once, not once per tick');
  assert.ok(heard.some((m) => m && typeof m.fell === 'string' && /boom in a timer/.test(m.fell)), 'the parent is told the reason');
  assert.ok(existsSync(join(work, 'campaign')));
});

test('a server whose campaign folder another one took over ends with a code of its own and leaves the lock', async (t) => {
  const { LOST_EXIT } = await import('./server.mjs');
  const { work, said, up, ends } = boot(t, 'lost');
  await up();
  const runtime = join(work, 'campaign', '.runtime');
  const held = JSON.parse(readFileSync(join(runtime, 'server.lock'), 'utf8'));
  const theirs = JSON.stringify({ ...held, token: 'other', machine: 'desktop' });
  writeFileSync(join(runtime, 'locks-taken.json'), JSON.stringify([held.token]));
  writeFileSync(join(runtime, 'server.lock'), theirs);
  // its next beat is at most ten seconds away
  assert.equal(await ends(20_000), LOST_EXIT, said().slice(-2000));
  assert.match(said(), /занял другой сервер \(desktop/);
  assert.equal(readFileSync(join(runtime, 'server.lock'), 'utf8'), theirs);
});

test('a server whose tools/run.mjs was killed saves, lets the campaign go and ends', async (t) => {
  const { work, up, left, ends, said } = boot(t, 'left');
  await up();
  const lock = join(work, 'campaign', '.runtime', 'server.lock');
  assert.equal(existsSync(lock), true, said());
  left();
  assert.equal(await ends(20_000), 0, `the server went on alone:\n${said().slice(-2000)}`);
  assert.equal(existsSync(lock), false, 'the campaign is free for the next start');
});

test('a signal right after that does not cut the save short', async (t) => {
  // a closed terminal: its signal reaches the server together with the end of tools/run.mjs
  const mark = join(tmpdir(), `dnd3d-signal-${process.pid}`);
  t.after(() => rmSync(mark, { force: true }));
  const { up, left, ends, said } = boot(t, 'hup', `
    const { writeFileSync } = await import('node:fs');
    process.on('disconnect', () => {
      process.emit('SIGHUP');
      writeFileSync(${JSON.stringify(mark)}, 'still saving');
    });
    console.log('READY');`);
  await up();
  for (let i = 0; i < 200 && !/READY/.test(said()); i++) await new Promise((r) => setTimeout(r, 20));
  left();
  assert.equal(await ends(20_000), 0, said().slice(-2000));
  assert.ok(existsSync(mark), 'the signal ended the server in the middle of its save');
});

test('crash.log grown past its limit keeps its newest whole entries', async (t) => {
  const { keepCrash } = await import('./server.mjs');
  const work = mkdtempSync(join(tmpdir(), 'dnd3d-crashlog-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const file = join(work, 'crash.log');
  const entry = (i) => `2026-12-25T10:00:${String(i % 60).padStart(2, '0')}.000Z uncaughtException: Error: number ${i}\n    at somewhere\n`;
  for (let i = 0; i < 200; i++) keepCrash(file, entry(i), 2_000, 600);
  const kept = readFileSync(file, 'utf8');
  assert.ok(kept.length <= 2_000 + entry(0).length, `${kept.length} bytes`);
  assert.match(kept, /^2026-12-25T/, 'starts with a whole entry');
  assert.match(kept, /number 199\n {4}at somewhere\n$/);
  assert.doesNotMatch(kept, /number 0\n/);
});

test('the GM is told why the server fell; without a reason the old words stand', async () => {
  const { fell, FELL } = await import('./came-back.mjs');
  assert.equal(fell(''), FELL);
  assert.match(fell('boom'), /«boom»/);
});
