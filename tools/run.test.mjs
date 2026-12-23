import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { stopChild } from './run.mjs';

const ROOT = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'run-stop-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

/** A stand-in for the server child: `polite` saves and exits when asked, else it ignores the request. */
function child(polite) {
  const marker = path.join(ROOT, `saved-${polite}-${Math.random().toString(36).slice(2)}`);
  const script = path.join(ROOT, `child-${polite}.mjs`);
  fs.writeFileSync(script, `
process.on('message', (m) => {
  if (m && m.stop && ${polite}) setTimeout(() => { require_write(); process.exit(0); }, 50);
});
function require_write() { (await_fs()).writeFileSync(process.argv[2], 'saved'); }
function await_fs() { return globalThis.__fs; }
globalThis.__fs = (await import('node:fs')).default;
process.send({ ready: true });
setInterval(() => {}, 1000);
`);
  const kid = fork(script, [marker], { stdio: 'ignore' });
  return { kid, marker, ready: new Promise((done) => kid.once('message', done)) };
}

test('the server child is asked to save and exit, and is waited for', async () => {
  const c = child(true);
  await c.ready;
  assert.equal(await stopChild(c.kid, 5_000), 'stopped');
  assert.equal(fs.readFileSync(c.marker, 'utf8'), 'saved');
});

test('a child that does not go within the grace period is killed', async () => {
  const c = child(false);
  await c.ready;
  assert.equal(await stopChild(c.kid, 200), 'killed');
  assert.equal(fs.existsSync(c.marker), false);
});

test('a new scene that ends before it is ready, on a refusal of its start, gives the table back to the scene before', async () => {
  const { afterChild } = await import('./run.mjs');
  const { SWITCH_EXIT } = await import('../server/server.mjs');
  // the GM moved the table: the next scene starts, the one before is remembered
  assert.deepEqual(afterChild({ code: SWITCH_EXIT, ready: true, asked: 'cave', stopping: false, scene: 'tavern', previous: null }),
    { start: 'cave', previous: 'tavern', failed: false });
  // the campaign held by another server, a newer engine: the child exits 1 before `ready`, the server and tunnel stay
  assert.deepEqual(afterChild({ code: 1, ready: false, asked: null, stopping: false, scene: 'cave', previous: 'tavern' }),
    { start: 'tavern', previous: null, failed: true });
  // nothing to go back to: the first scene of the evening, or the one gone back to failing as well
  assert.deepEqual(afterChild({ code: 1, ready: false, asked: null, stopping: false, scene: 'tavern', previous: null }), { exit: 1 });
  // a scene that ran and then ended, a stop by the console, a clean exit: the process ends with the child
  assert.deepEqual(afterChild({ code: 1, ready: true, asked: null, stopping: false, scene: 'cave', previous: 'tavern' }), { exit: 1 });
  assert.deepEqual(afterChild({ code: 1, ready: false, asked: null, stopping: true, scene: 'cave', previous: 'tavern' }), { exit: 1 });
  assert.deepEqual(afterChild({ code: 0, ready: false, asked: null, stopping: false, scene: 'cave', previous: 'tavern' }), { exit: 0 });
  assert.deepEqual(afterChild({ code: SWITCH_EXIT, ready: true, asked: 'cave', stopping: true, scene: 'tavern', previous: null }), { exit: SWITCH_EXIT });
});

test('Ctrl+C that only this process got asks the server child to save and exit too', async () => {
  const { onStopSignal } = await import('./run.mjs');
  const c = child(true);
  await c.ready;
  const gone = new Promise((done) => c.kid.once('exit', done));
  let exited = false;
  onStopSignal(c.kid, () => (exited = true));
  await gone;
  assert.equal(fs.readFileSync(c.marker, 'utf8'), 'saved');
  assert.equal(exited, false, 'the parent goes once the child has gone, by the exit of the child');
  // with no child running the parent goes at once
  onStopSignal(null, () => (exited = true));
  assert.equal(exited, true);
});

test('the command line: a scene, the switches, the port, and the address to listen on and the public site', async () => {
  const { parseArgs } = await import('./run.mjs');
  // today's defaults stay: every address (dev mode this computer), port 3000 or PORT, no public site
  assert.deepEqual(parseArgs([], {}), { scene: null, dev: false, tunnel: false, port: 3000, host: null, publicUrl: null, data: null });
  assert.equal(parseArgs([], { PORT: '3005' }).port, 3005);
  assert.deepEqual(parseArgs(['--tunnel', 'cave', '--port', '3001'], {}),
    { scene: 'cave', dev: false, tunnel: true, port: 3001, host: null, publicUrl: null, data: null });
  // the value of an option is never taken for the scene
  assert.deepEqual(parseArgs(['--host', '127.0.0.1', '--public-url', 'https://Table.Example.org/', 'cave', '--tunnel'], {}),
    { scene: 'cave', dev: false, tunnel: true, port: 3000, host: '127.0.0.1', publicUrl: 'https://table.example.org', data: null });
  assert.equal(parseArgs(['--public-url', 'http://10.0.0.5:8080'], {}).publicUrl, 'http://10.0.0.5:8080');
  // a site with a path, another scheme, nothing after the option: refused with a word why
  assert.throws(() => parseArgs(['--public-url', 'https://example.org/game'], {}), /--public-url/);
  assert.throws(() => parseArgs(['--public-url', 'ftp://example.org'], {}), /--public-url/);
  assert.throws(() => parseArgs(['--public-url'], {}), /--public-url/);
  assert.throws(() => parseArgs(['--host', '--dev'], {}), /--host/);
});

test('dev mode stays on this computer: a --host other than loopback or a --public-url is refused before anything starts', async () => {
  const { parseArgs } = await import('./run.mjs');
  for (const host of ['127.0.0.1', '127.0.0.2', 'localhost', '::1', 'LOCALHOST']) assert.equal(parseArgs(['--dev', '--host', host], {}).host, host);
  for (const host of ['0.0.0.0', '::', '192.168.1.5', 'table.example.org', '127.0.0.1.example.org']) {
    assert.throws(() => parseArgs(['example', '--dev', '--host', host], {}), /режим разработки/i, host);
  }
  assert.throws(() => parseArgs(['--dev', '--public-url', 'https://table.example.org'], {}), /режим разработки/i);
  // the game server takes both, as before
  assert.equal(parseArgs(['--host', '0.0.0.0', '--public-url', 'https://table.example.org'], {}).host, '0.0.0.0');
});
