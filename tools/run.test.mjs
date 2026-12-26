import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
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

test('a child that has ended by itself, which this process has not heard yet, is asked without a fault', async () => {
  const script = path.join(ROOT, 'child-gone.mjs');
  fs.writeFileSync(script, "process.on('message', () => {}); process.send('up'); setTimeout(() => process.exit(0), 100);");
  const kid = fork(script, { stdio: 'ignore' });
  await new Promise((done) => kid.once('message', done));
  // nothing is heard meanwhile: the channel still looks open
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_500);
  assert.equal(kid.connected, true);
  assert.equal(await stopChild(kid, 5_000), 'stopped');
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
  // a stop by the console, a clean exit: the process ends with the child
  assert.deepEqual(afterChild({ code: 1, ready: false, asked: null, stopping: true, scene: 'cave', previous: 'tavern' }), { exit: 1 });
  assert.deepEqual(afterChild({ code: 0, ready: false, asked: null, stopping: false, scene: 'cave', previous: 'tavern' }), { exit: 0 });
  assert.deepEqual(afterChild({ code: SWITCH_EXIT, ready: true, asked: 'cave', stopping: true, scene: 'tavern', previous: null }), { exit: SWITCH_EXIT });
});

test('a server that fell while the table was running starts again on the same scene, three times in ten minutes at most', async () => {
  const { afterChild } = await import('./run.mjs');
  const { LOST_EXIT } = await import('../server/server.mjs');
  const minute = 60_000;
  const fall = (over) => afterChild({ code: 134, ready: true, asked: null, stopping: false, scene: 'cave', previous: 'tavern', now: 20 * minute, ...over });
  assert.deepEqual(fall(), { start: 'cave', previous: null, failed: false, crashes: [20 * minute] });
  // killed: Linux and macOS name a signal and no code
  assert.deepEqual(fall({ code: null }).crashes, [20 * minute]);
  assert.deepEqual(fall({ crashes: [12 * minute, 15 * minute] }).crashes, [12 * minute, 15 * minute, 20 * minute]);
  assert.deepEqual(fall({ crashes: [12 * minute, 15 * minute, 18 * minute] }), { exit: 134, gaveUp: true });
  // the first of the three is long ago
  assert.deepEqual(fall({ crashes: [9 * minute, 15 * minute, 18 * minute] }).crashes, [15 * minute, 18 * minute, 20 * minute]);
  // one that falls again on its way up is a fall too; a first start that failed is not
  assert.deepEqual(fall({ ready: false, previous: null, crashes: [19 * minute] }).crashes, [19 * minute, 20 * minute]);
  assert.deepEqual(fall({ ready: false, previous: null }), { exit: 134 });
  // the campaign is another server's now: a new start would only ask for it again
  assert.deepEqual(fall({ code: LOST_EXIT }), { exit: LOST_EXIT });
  assert.deepEqual(fall({ code: LOST_EXIT, ready: false }), { exit: LOST_EXIT });
  // the clock was set back since: a fall of the future counts for none
  assert.deepEqual(fall({ crashes: [30 * minute, 40 * minute, 50 * minute] }).crashes, [20 * minute]);
  // stopped on purpose, or in dev mode, where tools stop the server by its process
  assert.deepEqual(fall({ code: 0 }), { exit: 0 });
  assert.deepEqual(fall({ stopping: true }), { exit: 134 });
  assert.deepEqual(fall({ dev: true }), { exit: 134 });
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
  const usual = { scene: null, dev: false, tunnel: false, port: 3000, portGiven: false, open: true, host: null, publicUrl: null, proxy: null, data: null };
  assert.deepEqual(parseArgs([], {}), usual);
  assert.deepEqual(parseArgs([], { PORT: '3005' }), { ...usual, port: 3005, portGiven: true });
  assert.deepEqual(parseArgs(['--no-open', 'cave'], {}), { ...usual, open: false, scene: 'cave' });
  assert.deepEqual(parseArgs(['--tunnel', 'cave', '--port', '3001'], {}),
    { ...usual, scene: 'cave', tunnel: true, port: 3001, portGiven: true });
  // the value of an option is never taken for the scene
  assert.deepEqual(parseArgs(['--host', '127.0.0.1', '--public-url', 'https://Table.Example.org/', 'cave', '--tunnel'], {}),
    { ...usual, scene: 'cave', tunnel: true, host: '127.0.0.1', publicUrl: 'https://table.example.org' });
  assert.equal(parseArgs(['--public-url', 'http://10.0.0.5:8080'], {}).publicUrl, 'http://10.0.0.5:8080');
  // a site with a path, another scheme, nothing after the option: refused with a word why
  assert.throws(() => parseArgs(['--public-url', 'https://example.org/game'], {}), /--public-url/);
  assert.throws(() => parseArgs(['--public-url', 'ftp://example.org'], {}), /--public-url/);
  assert.throws(() => parseArgs(['--public-url'], {}), /--public-url/);
  assert.throws(() => parseArgs(['--host', '--dev'], {}), /--host/);
  // the addresses of a proxy elsewhere: named on the command line or in VTT_PROXY, and checked
  assert.equal(parseArgs(['--proxy', '172.18.0.1,fd00::/8', 'cave'], {}).proxy, '172.18.0.1,fd00::/8');
  assert.equal(parseArgs(['cave'], { VTT_PROXY: ' 172.16.0.0/12 ' }).scene, 'cave');
  assert.equal(parseArgs([], { VTT_PROXY: ' 172.16.0.0/12 ' }).proxy, '172.16.0.0/12');
  assert.equal(parseArgs([], { VTT_PROXY: ' ' }).proxy, null);
  assert.throws(() => parseArgs(['--proxy', 'proxy.example.org'], {}), /--proxy/);
  assert.throws(() => parseArgs(['--proxy', '10.0.0.0/40'], {}), /--proxy/);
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

test('a server that falls right after every start is started again three times, then the program ends', async () => {
  const { afterChild } = await import('./run.mjs');
  const { FALL_EXIT } = await import('../server/server.mjs');
  let crashes = [];
  let starts = 0;
  for (let now = 1_000; ; now += 2_000) {
    const then = afterChild({ code: FALL_EXIT, ready: true, asked: null, stopping: false, scene: 'cave', previous: null, crashes, now });
    if ('exit' in then) {
      assert.deepEqual(then, { exit: FALL_EXIT, gaveUp: true });
      break;
    }
    crashes = then.crashes;
    assert.ok(++starts <= 3, 'not without end');
  }
  assert.equal(starts, 3);
});

test('a fresh parent that nobody started (a container) counts the falls before it and rests; the count outlives the parent', async () => {
  const { afterChild, fallRest, openFalls } = await import('./run.mjs');
  const file = path.join(ROOT, 'campaign', '.runtime', 'falls.json');
  const minute = 60_000;
  assert.deepEqual(openFalls(file).read(), { at: [], why: '' });
  // each parent of the container falls to the end, and the next one starts at once
  let now = 100 * minute;
  let starts = 0;
  const from = now;
  while (now - from < 60 * minute) {
    let { at } = openFalls(file).read();
    now += fallRest(at, now);
    for (let going = true; going; now += 2_000) {
      starts++;
      const then = afterChild({ code: 1, ready: false, asked: null, stopping: false, scene: 'cave', previous: null, crashes: at, now });
      at = then.crashes ?? [...at, now];
      openFalls(file).keep(at, 'boom');
      going = !('exit' in then);
    }
  }
  assert.ok(starts <= 40, `${starts} starts in an hour`);
  assert.equal(openFalls(file).read().why, 'boom');
  assert.equal(fallRest([now - 3_000, now - 2_000, now - 1_000], now), 10 * minute - 3_000);
  assert.equal(fallRest([now - 3_000, now - 2_000], now), 0);
  // the clock was set back, or the file is broken
  assert.equal(fallRest([now + minute, now + minute, now + minute], now), 0);
  fs.writeFileSync(file, '{ half');
  assert.deepEqual(openFalls(file).read(), { at: [], why: '' });
  openFalls(file).clear();
  openFalls(file).clear();
  assert.equal(fs.existsSync(file), false);
});

test('the next server reads its program while the one before still holds the campaign, and goes when nobody tells it a scene', async (t) => {
  const scene = `zz-ahead-${process.pid}`;
  const dist = fileURLToPath(new URL(`../dist/${scene}`, import.meta.url));
  for (const page of ['player', 'gm']) {
    fs.mkdirSync(path.join(dist, page), { recursive: true });
    fs.writeFileSync(path.join(dist, page, 'index.html'), '<!doctype html><title>x</title>');
  }
  const work = fs.mkdtempSync(path.join(ROOT, 'ahead-'));
  const listen = (at) => new Promise((done, no) => { const s = createServer().once('error', no).listen(at, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });
  const port = await listen(0);
  const kids = [];
  t.after(async () => {
    for (const k of kids) await stopChild(k, 0);
    fs.rmSync(dist, { recursive: true, force: true });
  });
  const ahead = () => {
    const kid = fork(fileURLToPath(new URL('./run.mjs', import.meta.url)), ['--port', String(port), '--host', '127.0.0.1', '--data', work], { env: { ...process.env, DND3D_SERVER_CHILD: '1', DND3D_AHEAD: '1' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let out = '';
    for (const s of [kid.stdout, kid.stderr]) s.on('data', (d) => { out += d; });
    kids.push(kid);
    return { kid, said: () => out, heard: () => new Promise((done) => { kid.once('message', done); kid.once('exit', (code) => done({ code })); }) };
  };
  const one = ahead();
  assert.deepEqual(await one.heard(), { ahead: true }, one.said());
  assert.deepEqual([fs.readdirSync(work), one.said()], [[], ''], 'nothing of the campaign is touched, nothing is said');
  assert.equal(await listen(port), port, 'the port is free still');
  const took = one.heard();
  one.kid.send({ go: scene, env: { DND3D_RUN: 'r' } });
  assert.deepEqual(await took, { took: true }, one.said());
  assert.equal((await one.heard()).ready, true, one.said());
  assert.ok(fs.existsSync(path.join(work, 'campaign', '.runtime', 'server.lock')));
  assert.equal(await stopChild(one.kid, 20_000), 'stopped');
  const two = ahead();
  await two.heard();
  const gone = new Promise((done) => two.kid.once('exit', done));
  two.kid.disconnect();
  assert.equal(await gone, 0);
  // the same between the word and the end of the start: nobody would be left to stop it
  const three = ahead();
  await three.heard();
  const left = new Promise((done) => three.kid.once('exit', done));
  three.kid.once('message', () => three.kid.disconnect());
  three.kid.send({ go: scene, env: { DND3D_RUN: 'r' } });
  assert.equal(await Promise.race([left, new Promise((done) => setTimeout(done, 20_000, 'it went on alone').unref())]), 0, three.said());
  assert.equal(fs.existsSync(path.join(work, 'campaign', '.runtime', 'server.lock')), false);
});

test('a start on a full disk ends with words of its own, not with the code of the system', async () => {
  const { failText } = await import('./run.mjs');
  const full = failText(Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }));
  assert.match(full, /на диске нет места/);
  assert.doesNotMatch(full, /ENOSPC/);
  assert.equal(failText(new Error('Нет такой сцены')), 'Нет такой сцены');
});
