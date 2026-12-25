// How long a frame of a 3D page takes, in a real browser with no window: for every scene a table of its own (an empty data
// folder, a port nobody uses) with a dozen figures, torches and a campfire, the GM's page, the script of engine/perf at
// every graphics preset, then the same view on a rainy night. Chrome runs without the limit of the screen's refresh, so
// the numbers are what a frame costs and not what the screen lets through: the processor's part and the video card's one
// after the other, the worst of the ways a browser lays them out.
//
//   node tools/frame-bench.mjs [scene …]        default: example example-crypt
//   node tools/frame-bench.mjs example --presets medium,low --size 1280x720 --frames 120
//   node tools/frame-bench.mjs example --fog    under the fog of war, through the eyes of one character
//   node tools/frame-bench.mjs example --lamps  what the scene's own lamps (`b.lamp`) cost, by night on «Среднее»: without them,
//                                               with their glows and pools, with their real lights; in turns, the middle one of the turns
//   node tools/frame-bench.mjs example --busy   a table where something goes on (bench-busy.mjs); with --fog: ten figures walk
//
// CHROME names the browser when it is not in one of the usual places. The numbers are of this computer alone: compare them
// with those of the same computer before a change, not with another's.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { busyRows, fogRows, LISTEN } from './bench-busy.mjs';
import { devtoolsOf, end, findChrome, startChrome } from './chrome.mjs';
import { sceneKind } from './config.mjs';
import { isMain } from './main.mjs';
import { KIT_DIR, ROOT } from './paths.mjs';

const PRESETS = ['high', 'medium', 'low', 'minimal'];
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
  const o = { scenes: [], presets: PRESETS, width: 1600, height: 900, frames: 240, fog: false, lamps: false, busy: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      o.scenes.push(a);
      continue;
    }
    if (a === '--fog' || a === '--lamps') {
      o[a.slice(2)] = true;
      continue;
    }
    if (a === '--busy') {
      o.busy = true;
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
  if (o.lamps && (o.fog || o.busy)) throw new Error('--lamps is a measurement of its own: one at a time');
  if (o.scenes.length === 0) o.scenes = o.fog || o.lamps || o.busy ? ['example'] : ['example', 'example-crypt'];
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

/** The ways of `--lamps`: what of the scene's lamps is drawn. */
export const LAMP_WAYS = [
  { name: 'no lamps', drawn: false, lights: false },
  { name: 'glows and pools', drawn: true, lights: false },
  { name: 'real lights', drawn: true, lights: true },
];
const TURNS = 7;

/** Rows of several turns as one: the middle of the times, which another program's work in one turn does not move, and the most of the counts. */
export function middleOf(turns) {
  return turns[0].map((row, i) => {
    const all = turns.map((t) => t[i].step);
    const middle = (k) => all.map((s) => s[k]).sort((a, b) => a - b)[all.length >> 1];
    return { ...row, step: { ...row.step, mean: middle('mean'), p95: middle('p95'), calls: Math.max(...all.map((s) => s.calls)), triangles: Math.max(...all.map((s) => s.triangles)) } };
  });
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

export const freePort = () => new Promise((done, fail) => {
  const s = createServer();
  s.on('error', fail);
  s.listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => done(port));
  });
});

export async function answers(url, seconds) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(300)) {
    if (await fetch(url).then((r) => r.ok, () => false)) return;
  }
  throw new Error(`${url} does not answer`);
}

/** One page of Chrome over its own protocol: `run` evaluates in it and gives back the value. */
export async function pageOf(folder, heard = () => {}) {
  const { port } = await devtoolsOf(folder);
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
    if (m.method) heard(m);
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  };
  const send = (method, params = {}) => new Promise((done) => {
    waiting.set(++last, done);
    socket.send(JSON.stringify({ id: last, method, params }));
  });
  return {
    send,
    cookie: (url, name, value) => send('Network.setCookie', { url, name, value }),
    go: (url) => send('Page.navigate', { url }),
    /** Run in every page before its own code. */
    before: (source) => send('Page.enable').then(() => send('Page.addScriptToEvaluateOnNewDocument', { source })),
    async run(expression) {
      const { result, error } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (error || result.exceptionDetails) throw new Error(error?.message ?? result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    },
    close: () => socket.close(),
  };
}

/** What a table in the middle of a game has: figures in the middle of the scene, and things that burn. */
async function furnish(port, key, [x, y, z], fog, burning = true) {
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
    const { ids: tokens } = await ask('token:add', { char: id, at: Array.from({ length: 12 }, (_, i) => [x - 2.25 + (i % 4) * 1.5, y, z - 1.5 + Math.floor(i / 4) * 1.5]) });
    const items = [['torch', -3, -2], ['torch', 3, -2], ['campfire', 0, 3]].map(([name, dx, dz]) => ({
      ...itemObject(parseLibraryFile(JSON.parse(readFileSync(join(KIT_DIR, 'library', `${name}.json`), 'utf8')), name).value), p: [x + dx, y, z + dz],
    }));
    if (burning) await ask('object:set', { op: { kind: 'add', items } });
    if (!fog) return { hero: null, tokens };
    const hero = (await ask('char:create', { kind: 'pc', name: 'Scout' })).id;
    const { ids } = await ask('token:add', { char: hero, at: [[x, y, z + 2]] });
    await ask('campaign:patch', { fog: true });
    return { hero, scout: ids[0], tokens };
  } finally {
    gm.close();
  }
}

/** The GM's page under the darkness of one character, as his player's page paints it. */
async function lookThrough(page, hero) {
  const chosen = `(() => {
    // the list with the character: the one of the darkness stands before it
    const s = [...document.querySelectorAll('.gm-fog select')].find((x) => [...x.options].some((o) => o.value === ${JSON.stringify(hero)}));
    if (!s) return false;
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

async function walkInFog(port, key, page, play, o, who) {
  const { connectClient } = await import('../server/testkit.ts');
  const { PROTOCOL } = await import('../shared/protocol.ts');
  const gms = await Promise.all(Array.from({ length: 4 }, () => connectClient(`http://127.0.0.1:${port}`, { role: 'gm', protocol: PROTOCOL }, { cookie: `gmkey=${key}` })));
  try {
    return await fogRows(page, play, o, { gms, ...who });
  } finally {
    for (const gm of gms) gm.close();
  }
}

/** A furnished table of its own with the game master's page open in a Chrome of its own, as long as `use` runs. */
export async function withTable(scene, o, chrome, use) {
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
    browser = startChrome(chrome, profile, [`--window-size=${o.width},${o.height}`, '--disable-gpu-vsync', '--disable-frame-rate-limit', '--ignore-gpu-blocklist']);
    const page = await pageOf(profile);
    await page.before(LISTEN);
    await page.cookie(`http://127.0.0.1:${port}`, 'gmkey', key);
    await page.go(`${site}?debug`);
    for (let i = 0; ; i++) {
      if (await page.run('typeof __perf === "object" && typeof __scene === "object"').catch(() => false)) break;
      if (i > 240) throw new Error(`${scene}: the page did not open`);
      await wait(250);
    }
    const at = await page.run('__scene.ctx.spawnPoint().toArray()');
    const { hero, scout, tokens } = await furnish(port, key, at, o.fog, !o.lamps);
    if (hero !== null) await lookThrough(page, hero);
    // the first textures and the figures
    await wait(3000);
    await page.run(WAIT_FOR_THE_CARD);
    const play = async (script) => {
      const r = await page.run(`__perf.run(${JSON.stringify(script)})`);
      if (!r.ok) throw new Error(`${scene}: ${r.error}`);
      return r;
    };
    const result = await use({ page, play, port, key, at, scout, tokens });
    page.close();
    return result;
  } finally {
    if (browser) await end(browser);
    await end(table);
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (err) {
      // on Windows a browser process that is slow to quit may still hold a file: the numbers are worth more than the folder
      console.warn(`${folder} stays: ${err.message}`);
    }
  }
}

/** What the scene's own lamps cost: every way in turns, the middle one of the turns. */
async function lampRows(scene, page, play, o) {
  const turns = [];
  let meta = null;
  await page.run('__scene.ctx.setTime("night", false)');
  // the first turn compiles and uploads
  for (let n = 0; n <= TURNS; n++) {
    const rows = [];
    // there and back: a card that warms up slows every way alike
    for (const way of n % 2 ? LAMP_WAYS : LAMP_WAYS.toReversed()) {
      const there = await page.run(`(() => {
        const lamps = __scene.scene.getObjectByName('lamps');
        if (!lamps) return false;
        __quality.choose('medium');
        __quality.set({ lights: ${way.lights} });
        lamps.visible = ${way.drawn};
        return true;
      })()`);
      if (!there) throw new Error(`${scene}: no lamps of its own (b.lamp with a look)`);
      const r = await play([
        { do: 'overview', frames: 30, name: 'warm-up', idle: 0 },
        ...['overview', 'orbit', 'walk'].map((what) => ({ do: what, frames: o.frames, name: `${what} · ${way.name}`, idle: 0 })),
      ]);
      meta = r.meta;
      rows.push(...r.steps.filter((s) => s.name !== 'warm-up').map((step) => ({ scene, step })));
    }
    if (n > 0) turns.push(rows.sort((a, b) => (a.step.name < b.step.name ? -1 : 1)));
  }
  return { rows: middleOf(turns), notes: [], meta };
}

const measure = (scene, o, chrome) => withTable(scene, o, chrome, async ({ page, play, port, key, at, scout, tokens }) => {
  if (o.lamps) return lampRows(scene, page, play, o);
  if (o.busy) {
    const { meta } = await play([{ do: 'hold', frames: 10, idle: 0 }]);
    const { rows, notes } = o.fog ? { rows: await walkInFog(port, key, page, play, o, { hero: scout, tokens, at }), notes: [] } : await busyRows(page, play, o);
    return { rows: rows.map((step) => ({ scene, step })), notes, meta };
  }
  const dry = await play(scriptOf(o));
  const rows = dry.steps.map((step) => ({ scene, step }));
  // the rain falls on the presets with animation alone; at night the torches light the scene
  await page.run('__scene.ctx.setWeather("rain", false); __scene.ctx.setTime("night", false)');
  for (const id of o.presets.filter((p) => p === 'high' || p === 'medium')) {
    const wet = await play([{ do: 'preset', id }, { do: 'overview', frames: 30, name: 'warm-up', idle: 0 }, { do: 'overview', frames: o.frames, name: `${id} · a night with rain`, idle: 0 }]);
    rows.push(...wet.steps.map((step) => ({ scene, step })));
  }
  return { rows, notes: [], meta: dry.meta };
});

if (isMain(import.meta.url)) {
  try {
    const o = wanted(process.argv.slice(2));
    const chrome = findChrome();
    if (!chrome) throw new Error('No Chrome found: name it in CHROME');
    const rows = [];
    const notes = [];
    let meta = null;
    for (const scene of o.scenes) {
      console.error(`${scene} …`);
      const r = await measure(scene, o, chrome);
      rows.push(...r.rows);
      notes.push(...r.notes);
      meta = r.meta;
    }
    console.log(`${meta.width} × ${meta.height}, ${meta.gpu}\n\n${tableOf(rows)}${notes.map((n) => `\n- ${n}`).join('')}`);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
