// How long a frame of a 3D page takes, in a real browser with no window: for every scene a table of its own (an empty data
// folder, a port nobody uses) with a dozen figures, torches and a campfire, the GM's page, the script of engine/perf at
// every graphics preset, then the same view on a rainy night. Chrome runs without the limit of the screen's refresh, so
// the numbers are what a frame costs and not what the screen lets through: the processor's part and the video card's one
// after the other, the worst of the ways a browser lays them out.
//
//   node tools/frame-bench.mjs [scene …]        default: example example-crypt
//   node tools/frame-bench.mjs example --presets medium,low --size 1280x720 --frames 120
//   node tools/frame-bench.mjs example --fog    under the fog of war, through the eyes of one character
//
// CHROME names the browser when it is not in one of the usual places. The numbers are of this computer alone: compare them
// with those of the same computer before a change, not with another's.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sceneKind } from './config.mjs';
import { isMain } from './main.mjs';
import { ROOT } from './paths.mjs';

const PRESETS = ['high', 'medium', 'low', 'minimal'];
const PLACES = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
];
/**
 * A browser with no window hands the card frame after frame and waits for none. One pixel read back after every picture
 * makes the page wait until the card has drawn it.
 */
const WAIT_FOR_THE_CARD = `(() => {
  const { renderer } = __scene;
  const gl = renderer.getContext();
  const draw = renderer.render.bind(renderer);
  const pixel = new Uint8Array(4);
  renderer.render = (scene, camera) => {
    draw(scene, camera);
    if (renderer.getRenderTarget() === null) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  };
})()`;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** What the command line asks for; throws in words on what it cannot be. */
export function wanted(argv) {
  const o = { scenes: [], presets: PRESETS, width: 1600, height: 900, frames: 240, fog: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      o.scenes.push(a);
      continue;
    }
    if (a === '--fog') {
      o.fog = true;
      continue;
    }
    const v = argv[++i] ?? '';
    if (a === '--presets') {
      o.presets = v.split(',').filter(Boolean);
      const odd = o.presets.find((p) => !PRESETS.includes(p));
      if (odd !== undefined || o.presets.length === 0) throw new Error(`--presets: one or more of ${PRESETS.join(', ')}`);
    } else if (a === '--size') {
      const m = /^(\d{3,4})x(\d{3,4})$/.exec(v);
      if (!m) throw new Error('--size: width x height, such as 1280x720');
      [o.width, o.height] = [Number(m[1]), Number(m[2])];
    } else if (a === '--frames') {
      o.frames = Number(v);
      if (!Number.isInteger(o.frames) || o.frames < 10 || o.frames > 5000) throw new Error('--frames: 10 to 5000');
    } else throw new Error(`${a}: no such setting`);
  }
  // the fog of war is of the scenes of code: a flat map has a sight of its own
  if (o.scenes.length === 0) o.scenes = o.fog ? ['example'] : ['example', 'example-crypt'];
  const flat = o.fog ? o.scenes.find((s) => sceneKind(s) === '2d') : undefined;
  if (flat !== undefined) throw new Error(`--fog: ${flat} is a flat map, its sight goes by its walls`);
  return o;
}

/** The script of one page: every preset over the same views, the first ones only to compile and upload. */
export function scriptOf({ presets, frames }) {
  const calm = { idle: 0 };
  return presets.flatMap((id) => [
    { do: 'preset', id },
    { do: 'overview', frames: 30, name: `${id} · warm-up`, ...calm },
    { do: 'overview', frames, name: `${id} · overview`, ...calm },
    { do: 'orbit', frames, name: `${id} · orbit`, ...calm },
    { do: 'walk', frames, name: `${id} · walk`, ...calm },
  ]);
}

/** The results as a table of Markdown: a row a step, without the warm-up. */
export function tableOf(rows) {
  const out = ['| Scene | Step | Mean, ms | 95 of 100 under, ms | Draw calls | Triangles |', '|---|---|---:|---:|---:|---:|'];
  for (const { scene, step } of rows) {
    if (step.name.endsWith('warm-up')) continue;
    out.push(`| ${scene} | ${step.name} | ${step.mean.toFixed(1)} | ${step.p95.toFixed(1)} | ${step.calls} | ${step.triangles} |`);
  }
  return out.join('\n');
}

const freePort = () => new Promise((done, fail) => {
  const s = createServer();
  s.on('error', fail);
  s.listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => done(port));
  });
});

async function answers(url, seconds) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(300)) {
    if (await fetch(url).then((r) => r.ok, () => false)) return;
  }
  throw new Error(`${url} does not answer`);
}

/** Ends a program this one started and waits until it is gone: its folder is taken away next. */
const end = (child) => new Promise((done) => {
  if (child.exitCode !== null || child.signalCode !== null) return done();
  child.once('exit', () => done());
  // the table keeps its server, and Chrome its pages, in processes of their own: on Windows they would outlive it
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  else child.kill();
  setTimeout(done, 5000);
});

/** One page of Chrome over its own protocol: `run` evaluates in it and gives back the value. */
async function pageOf(folder) {
  const file = join(folder, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(file); i++) await wait(100);
  const port = readFileSync(file, 'utf8').split('\n')[0];
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const socket = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    socket.onopen = done;
    socket.onerror = () => fail(new Error('Chrome did not let the bench in'));
  });
  let last = 0;
  const waiting = new Map();
  socket.onmessage = (e) => {
    const m = JSON.parse(e.data);
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  };
  const send = (method, params = {}) => new Promise((done) => {
    waiting.set(++last, done);
    socket.send(JSON.stringify({ id: last, method, params }));
  });
  return {
    cookie: (url, name, value) => send('Network.setCookie', { url, name, value }),
    go: (url) => send('Page.navigate', { url }),
    async run(expression) {
      const { result, error } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (error || result.exceptionDetails) throw new Error(error?.message ?? result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    },
    close: () => socket.close(),
  };
}

/** What a table in the middle of a game has: figures in the middle of the scene, and things that burn. */
async function furnish(port, key, [x, y, z], fog) {
  const { connectClient } = await import('../server/testkit.ts');
  const { PROTOCOL } = await import('../shared/protocol.ts');
  const { itemObject, parseLibraryFile } = await import('../shared/objects/library.ts');
  const gm = await connectClient(`http://127.0.0.1:${port}`, { role: 'gm', protocol: PROTOCOL }, { cookie: `gmkey=${key}` });
  const ask = async (event, req) => {
    const r = await gm.request(event, req);
    if (!r.ok) throw new Error(`${event}: ${r.code}`);
    return r;
  };
  try {
    const { id } = await ask('char:create', { kind: 'npc', name: 'Goblin' });
    await ask('token:add', { char: id, at: Array.from({ length: 12 }, (_, i) => [x - 2.25 + (i % 4) * 1.5, y, z - 1.5 + Math.floor(i / 4) * 1.5]) });
    const items = [['torch', -3, -2], ['torch', 3, -2], ['campfire', 0, 3]].map(([name, dx, dz]) => ({
      ...itemObject(parseLibraryFile(JSON.parse(readFileSync(join(ROOT, 'campaign/library', `${name}.json`), 'utf8')), name).value), p: [x + dx, y, z + dz],
    }));
    await ask('object:set', { op: { kind: 'add', items } });
    if (!fog) return null;
    const hero = (await ask('char:create', { kind: 'pc', name: 'Scout' })).id;
    await ask('token:add', { char: hero, at: [[x, y, z + 2]] });
    await ask('campaign:patch', { fog: true });
    return hero;
  } finally {
    gm.close();
  }
}

/** The GM's page under the darkness of one character, as his player's page paints it. */
async function lookThrough(page, hero) {
  const chosen = `(() => {
    const s = document.querySelector('.gm-fog select');
    if (!s || ![...s.options].some((o) => o.value === ${JSON.stringify(hero)})) return false;
    s.value = ${JSON.stringify(hero)};
    s.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`;
  const painted = `(() => {
    let is = false;
    __scene.scene.traverse((o) => { is ||= [o.material].flat().some((m) => m?.customProgramCacheKey?.().endsWith('|fog')); });
    return is;
  })()`;
  // the cells of a scene never opened before are built first
  for (const ready of [chosen, painted]) {
    for (let i = 0; !await page.run(ready); i++) {
      if (i > 240) throw new Error('the fog of war did not come');
      await wait(250);
    }
  }
}

async function measure(scene, o, chrome) {
  const folder = mkdtempSync(join(tmpdir(), 'frame-bench-'));
  const port = await freePort();
  const table = spawn(process.execPath, [join(ROOT, 'tools/run.mjs'), scene, '--port', String(port), '--host', '127.0.0.1', '--data', join(folder, 'data')], { cwd: ROOT, stdio: 'ignore' });
  let browser = null;
  try {
    const flat = sceneKind(scene) === '2d';
    const site = `http://127.0.0.1:${port}${flat ? '/gm/3d/' : '/gm/'}`;
    await answers(`http://127.0.0.1:${port}/`, 120);
    const key = readFileSync(join(folder, 'data', 'gm-key'), 'utf8').trim();
    const profile = join(folder, 'chrome');
    browser = spawn(chrome, [
      '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--mute-audio',
      `--window-size=${o.width},${o.height}`, '--force-device-scale-factor=1', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--ignore-gpu-blocklist', 'about:blank',
    ], { stdio: 'ignore' });
    const page = await pageOf(profile);
    await page.cookie(`http://127.0.0.1:${port}`, 'gmkey', key);
    await page.go(`${site}?debug`);
    for (let i = 0; ; i++) {
      if (await page.run('typeof __perf === "object" && typeof __scene === "object"').catch(() => false)) break;
      if (i > 240) throw new Error(`${scene}: the page did not open`);
      await wait(250);
    }
    const hero = await furnish(port, key, await page.run('__scene.ctx.spawnPoint().toArray()'), o.fog);
    if (hero !== null) await lookThrough(page, hero);
    // the first textures and the figures
    await wait(3000);
    await page.run(WAIT_FOR_THE_CARD);
    const play = async (script) => {
      const r = await page.run(`__perf.run(${JSON.stringify(script)})`);
      if (!r.ok) throw new Error(`${scene}: ${r.error}`);
      return r;
    };
    const dry = await play(scriptOf(o));
    const rows = dry.steps.map((step) => ({ scene, step }));
    // the rain falls on the presets with animation alone; at night the torches light the scene
    await page.run('__scene.ctx.setWeather("rain", false); __scene.ctx.setTime("night", false)');
    for (const id of o.presets.filter((p) => p === 'high' || p === 'medium')) {
      const wet = await play([{ do: 'preset', id }, { do: 'overview', frames: 30, name: 'warm-up', idle: 0 }, { do: 'overview', frames: o.frames, name: `${id} · a night with rain`, idle: 0 }]);
      rows.push(...wet.steps.map((step) => ({ scene, step })));
    }
    page.close();
    return { rows, meta: dry.meta };
  } finally {
    if (browser) await end(browser);
    await end(table);
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

if (isMain(import.meta.url)) {
  try {
    const o = wanted(process.argv.slice(2));
    const chrome = PLACES.find((p) => p && existsSync(p));
    if (!chrome) throw new Error('No Chrome found: name it in CHROME');
    const rows = [];
    let meta = null;
    for (const scene of o.scenes) {
      console.error(`${scene} …`);
      const r = await measure(scene, o, chrome);
      rows.push(...r.rows);
      meta = r.meta;
    }
    console.log(`${meta.width} × ${meta.height}, ${meta.gpu}\n\n${tableOf(rows)}`);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
