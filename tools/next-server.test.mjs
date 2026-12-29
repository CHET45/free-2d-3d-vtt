// The server that waits for its scene (tools/next-server.mjs): by itself with a stand-in child, and in tools/run.mjs with two
// scenes whose pages are stubs. A file preloaded into every process writes down who lives and can hold back what is written.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkedMark } from './build.mjs';
import { ROOT, SCENES } from './config.mjs';
import { aheadAllowed, nextServer } from './next-server.mjs';
import { testScene } from './scenes-swept.mjs';

const WORK = mkdtempSync(join(realpathSync.native(tmpdir()), 'next-server-'));
const NAMES = ['a', 'b', 'c'].map((n) => testScene(`next-${n}`));
const [A, B, C] = NAMES;
after(() => {
  for (const n of NAMES) for (const dir of [join(SCENES, n), join(ROOT, 'dist', n)]) rmSync(dir, { recursive: true, force: true });
  rmSync(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const nap = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, why, ms = 60_000) {
  for (const end = Date.now() + ms; Date.now() < end; await nap(50)) {
    const is = await what();
    if (is) return is;
  }
  assert.fail(typeof why === 'function' ? why() : why);
}
const lives = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const gone = (pid) => until(() => !lives(pid), `the process ${pid} lives on`, 15_000);

/** A child that waits as tools/run.mjs does, and tells what it was started with. `SLOW`: it never gets to read its program. */
const STAND_IN = join(WORK, 'stand-in.mjs');
writeFileSync(STAND_IN, `import { waitForScene } from ${JSON.stringify(new URL('./next-server.mjs', import.meta.url).href)};
const ahead = process.env.DND3D_AHEAD === '1';
const scene = ahead ? await waitForScene(() => (process.env.SLOW ? new Promise(() => setInterval(() => {}, 1000)) : null)) : process.argv[2];
process.on('message', () => process.exit(0));
process.send({ ahead, scene, word: process.env.WORD, left: process.env.DND3D_AHEAD });
`);
const heard = (kid) => new Promise((r) => kid.once('message', r));

test('one process waits at most, it takes the scene with what it is told, and it goes when it is not wanted', async (t) => {
  const kids = [];
  t.after(() => kids.forEach((k) => k.kill()));
  const servers = nextServer({ script: STAND_IN });
  const take = async (scene) => {
    const kid = await servers.take(scene, [], { WORD: 'told' });
    kids.push(kid);
    return { pid: kid.pid, ...(await heard(kid)) };
  };
  assert.deepEqual({ ...(await take('one')), pid: 0 }, { pid: 0, ahead: false, scene: 'one', word: 'told' }, 'nobody waits: a new one');
  await servers.ready(1, [], {});
  await servers.ready(2, [], {});
  // a word about an ask that is over is not about this one
  servers.drop(1);
  assert.deepEqual({ ...(await take('two')), pid: 0 }, { pid: 0, ahead: true, scene: 'two', word: 'told' });
  assert.equal((await take('three')).ahead, false, 'it is taken once');
  await servers.ready(3, [], {});
  servers.drop(3);
  assert.equal((await take('four')).ahead, false);
});

test('VTT_AHEAD=0: nothing is started ahead, and the change goes as it did before', async (t) => {
  assert.deepEqual([{}, { VTT_AHEAD: '' }, { VTT_AHEAD: '1' }, { VTT_AHEAD: '0' }, { VTT_AHEAD: ' 0 ' }].map(aheadAllowed), [true, true, true, false, false]);
  const servers = nextServer({ script: STAND_IN, on: false });
  await servers.ready(1, [], {});
  const kid = await servers.take('one', [], {});
  t.after(() => kid.kill());
  assert.equal((await heard(kid)).ahead, false);
});

test('one that is too slow is ended and nobody waits for it; one that dies as it is told the scene is replaced', async (t) => {
  const slow = nextServer({ script: STAND_IN, waitMs: 300 });
  await slow.ready(1, [], { SLOW: '1' });
  const first = await slow.take('one', [], {});
  t.after(() => first.kill());
  assert.equal((await heard(first)).ahead, false);
  const dies = join(WORK, 'dies.mjs');
  writeFileSync(dies, `if (process.env.DND3D_AHEAD === '1') { process.once('message', () => process.exit(1)); process.send({ ahead: true }); } else process.send({ scene: process.argv[2] });`);
  const servers = nextServer({ script: dies });
  await servers.ready(1, [], {});
  const next = await servers.take('two', [], {});
  assert.deepEqual(await heard(next), { scene: 'two' });
});

test('what was checked is known by its mark: a page, a map or a list of forbidden words that changed since', () => {
  stage(C, '');
  const was = JSON.stringify(checkedMark(C));
  assert.equal(JSON.stringify(checkedMark(C)), was);
  // the squeezed copies come after the check
  writeFileSync(join(ROOT, 'dist', C, 'player', 'index.html.br'), 'x');
  assert.equal(JSON.stringify(checkedMark(C)), was);
  for (const file of [join(ROOT, 'dist', C, 'player', 'index.html'), join(SCENES, C, 'scene.ts'), join(SCENES, C, 'forbidden.txt')]) {
    const before = JSON.stringify(checkedMark(C));
    appendFileSync(file, ' ');
    assert.notEqual(JSON.stringify(checkedMark(C)), before, file);
  }
});

function stage(name, words) {
  mkdirSync(join(SCENES, name), { recursive: true });
  writeFileSync(join(SCENES, name, 'scene.ts'), 'export default {};\n');
  writeFileSync(join(SCENES, name, 'forbidden.txt'), words);
  // newer than every source: nothing is built
  const later = new Date(Date.now() + 600_000);
  for (const page of ['player', 'gm']) {
    const file = join(ROOT, 'dist', name, page, 'index.html');
    mkdirSync(join(ROOT, 'dist', name, page), { recursive: true });
    writeFileSync(file, '<!doctype html><title>Тайное слово</title>');
    utimesSync(file, later, later);
  }
}

test('in a table: what the GM does meanwhile is in the next one, and nobody waits on after a change that did not come', { timeout: 300_000 }, async (t) => {
  stage(A, '');
  stage(B, '');
  stage(C, 'Тайное слово\n');
  const [data, seen, hold] = [join(WORK, 'data'), join(WORK, 'seen'), join(WORK, 'hold')];
  mkdirSync(seen);
  const load = join(WORK, 'load.mjs');
  // every rename of the server waits while the file `hold` is there: the note being written holds the change of scene
  writeFileSync(load, `import fs from 'node:fs/promises';
import sync, { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { Server } from 'node:net';
const at = (what) => ${JSON.stringify(`${seen}/`)} + process.pid + '.' + what;
writeFileSync(at(process.env.DND3D_AHEAD === '1' ? 'ahead' : 'plain'), '');
if (process.env.DND3D_AHEAD === '1') {
  const send = process.send;
  let told = false;
  const { listen } = Server.prototype;
  Server.prototype.listen = function (...a) { if (told) appendFileSync(at('listens'), 'x'); return listen.apply(this, a); };
  registerHooks({ load(url, context, next) { if (told && url.startsWith('file:')) appendFileSync(at('late'), url + '\\n'); return next(url, context); } });
  process.send = function (m, ...rest) { if (m?.ahead) writeFileSync(at('ready'), ''); told ||= m?.took === true; return send.call(process, m, ...rest); };
  for (const [on, names] of [[sync, ['readFileSync', 'readdirSync', 'existsSync', 'statSync', 'openSync', 'mkdirSync', 'writeFileSync']], [fs, ['readFile', 'readdir', 'stat', 'open', 'mkdir', 'writeFile']]]) {
    for (const name of names) {
      const was = on[name];
      on[name] = (...a) => { if (!told && String(a[0]).startsWith(${JSON.stringify(data)})) appendFileSync(at('touched'), name + ' ' + a[0] + '\\n'); return was(...a); };
    }
  }
}
const { rename } = fs;
fs.rename = async (...a) => { while (existsSync(${JSON.stringify(hold)})) await new Promise((r) => setTimeout(r, 20)); return rename(...a); };
syncBuiltinESMExports();
`);
  const port = await new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => r(p)); }); });
  const run = spawn(process.execPath, ['--import', pathToFileURL(load).href, fileURLToPath(new URL('./run.mjs', import.meta.url)), A, '--data', data, '--port', String(port), '--host', '127.0.0.1', '--no-open'], {
    cwd: ROOT, env: { ...process.env, VTT_LANG: 'ru', NODE_OPTIONS: `--import ${pathToFileURL(load).href}` }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  for (const s of [run.stdout, run.stderr]) s.on('data', (d) => { out += d; });
  const pids = (what) => readdirSync(seen).filter((f) => f.endsWith(`.${what}`)).map((f) => Number(f.split('.')[0]));
  t.after(async () => {
    rmSync(hold, { force: true });
    run.kill('SIGKILL');
    for (const pid of [...pids('plain'), ...pids('ahead')]) if (lives(pid)) process.kill(pid, 'SIGKILL');
    await nap(300);
  });
  const site = `http://127.0.0.1:${port}`;
  const served = async () => fetch(`${site}/scene.json`).then(async (r) => (await r.json()).id).catch(() => null);
  const on = (scene) => until(async () => (await served()) === scene, () => `${scene} is not served:\n${out}`);
  await on(A);
  const key = readFileSync(join(data, 'gm-key'), 'utf8').trim();
  const ask = async (at, body) => {
    const r = await fetch(`${site}/gm/api/scenes${at}`, { headers: { 'Content-Type': 'application/json', Origin: site, Cookie: `gmkey=${key}` }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
    return { status: r.status, ...(await r.json()) };
  };
  const noteOf = async (id) => (await ask('')).scenes.find((s) => s.id === id).note;
  let last = '';
  /** Goes to a scene and stops the change where all is ready and only the GM's note is still being written. */
  const ready = async (to, text) => {
    const before = pids('ahead');
    const going = ask('/switch', { to });
    const waits = await until(() => pids('ahead').find((p) => !before.includes(p)), () => out);
    writeFileSync(hold, '');
    const note = ask('/note', { id: B, text, was: last });
    last = text;
    await until(() => pids('ready').includes(waits), () => out);
    await nap(500);
    return { going, note, waits, release: () => rmSync(hold, { force: true }) };
  };

  // the note written while the next server waits is what that server shows
  const one = await ready(B, 'Дверь открыта');
  assert.equal(await served(), A);
  assert.ok(lives(one.waits));
  one.release();
  assert.deepEqual([(await one.note).status, (await one.going).status], [200, 200]);
  await on(B);
  assert.equal(await noteOf(B), 'Дверь открыта');
  assert.ok(lives(one.waits), 'the one that waited plays');
  assert.deepEqual(pids('touched').map((pid) => readFileSync(join(seen, `${pid}.touched`), 'utf8')), [], 'it looked at nothing of the campaign before it was told');
  assert.deepEqual(pids('late').map((pid) => readFileSync(join(seen, `${pid}.late`), 'utf8')), [], 'and had read all of the program (readAhead of server/server.mjs)');
  assert.equal(readFileSync(join(seen, `${one.waits}.listens`), 'utf8'), 'x', 'and had tried its sockets: it only opens the port of the table');

  // «Остаться здесь» when everything is ready
  const two = await ready(A, 'Мост поднят');
  assert.equal((await ask('/stay', {})).status, 200);
  two.release();
  assert.equal((await two.going).stayed, true);
  await gone(two.waits);
  assert.equal(await served(), B);

  // the one that waits is gone: the change goes as it did before there was one
  const three = await ready(A, 'Мост опущен');
  process.kill(three.waits, 'SIGKILL');
  await gone(three.waits);
  three.release();
  assert.equal((await three.going).status, 200);
  await on(A);
  assert.equal(await noteOf(B), 'Мост опущен');

  // a scene that does not pass has nobody waiting for it
  const count = pids('ahead').length;
  assert.equal((await ask('/switch', { to: C })).status, 409);
  assert.equal(pids('ahead').length, count);

  // a word forbidden after the check: the scene is checked again, and the table comes back
  const four = await ready(B, 'Огни погашены');
  writeFileSync(join(SCENES, B, 'forbidden.txt'), 'Тайное слово\n');
  four.release();
  await four.going;
  await until(() => /Возвращаю «zz--next-a/.test(out), () => out);
  await on(A);
  writeFileSync(join(SCENES, B, 'forbidden.txt'), '');
  assert.deepEqual((await Promise.all([...pids('ahead'), ...pids('plain')].map(lives))).filter(Boolean).length, 2, 'tools/run.mjs and one server');

  // the window is closed (Ctrl+C elsewhere than on Windows, where a signal ends the process at once)
  const five = await ready(B, 'Рассвет');
  const over = new Promise((r) => run.once('exit', r));
  const answers = Promise.allSettled([five.going, five.note]);
  five.release();
  run.kill('SIGINT');
  await over;
  await answers;
  for (const pid of [...pids('ahead'), ...pids('plain')]) await gone(pid);
});
