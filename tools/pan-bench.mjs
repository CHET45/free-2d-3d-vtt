// How long a frame of the flat map takes while a hand moves it, in a real browser with no window: a dark house of 600
// walls on a picture of 4096 × 2731 pixels, 40 figures, 8 of them of 4 players, 12 lamps, lines of the pencil and a dozen
// things. The player's page on a phone (375 × 812, the processor four times slower) and on a computer (1280 × 800), and
// the game master's on a computer: the map drawn along by one finger there and back, zoomed with the wheel, a figure dragged.
//
//   node tools/pan-bench.mjs [--frames 120] [--runs 5] [--hands pan,zoom,drag] [--software] [--shots <folder>] [--dpr 1.25]
//
// Chrome shows its pictures at the ordinary pace, and writes down how long two of its threads were busy for each: the one of
// the page (its script, styles, the order of layers) and the one of the graphics. With no limit of pace a page asks for more
// pictures than are shown, and the time between them says little. «Script» is the page's own part of its thread. Every hand
// is played several times and the quietest run counts, for a computer is never idle. CHROME names the browser when it is not
// in one of the usual places. The numbers are of this computer alone: compare them with its own from before a change.

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { end, findChrome, startChrome } from './chrome.mjs';
import { answers, freePort, pageOf } from './frame-bench.mjs';
import { isMain } from './main.mjs';
import { KIT_DIR, ROOT } from './paths.mjs';

const [W, H, CELL] = [90, 60, 6];
const PICTURE = [4096, 2731];
const PLAYER = 'Bench';
const HANDS = ['pan', 'zoom', 'drag'];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** What the command line asks for; throws in words on what it cannot be. */
export function wanted(argv) {
  const o = { hands: HANDS, frames: 120, runs: 5, software: false, shots: null, dpr: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--software') o.software = true;
    else if (argv[i] === '--frames') {
      o.frames = Number(argv[++i]);
      if (!Number.isInteger(o.frames) || o.frames < 10 || o.frames > 5000) throw new Error('--frames: 10 to 5000');
    } else if (argv[i] === '--runs') {
      o.runs = Number(argv[++i]);
      if (!Number.isInteger(o.runs) || o.runs < 1 || o.runs > 50) throw new Error('--runs: 1 to 50');
    } else if (argv[i] === '--hands') {
      o.hands = (argv[++i] ?? '').split(',');
      if (!o.hands.every((h) => HANDS.includes(h))) throw new Error(`--hands: one or more of ${HANDS.join(', ')}`);
    } else if (argv[i] === '--dpr') {
      o.dpr = Number(argv[++i]);
      if (!(o.dpr >= 0.5 && o.dpr <= 4)) throw new Error('--dpr: the scale of the screen, 0.5 to 4');
    } else if (argv[i] === '--shots') {
      if (!argv[i + 1]) throw new Error('--shots: the folder for the pictures');
      o.shots = resolve(argv[++i]);
    } else throw new Error(`${argv[i]}: no such setting`);
  }
  return o;
}

/** A row of numbers in ms: the mean and what 95 of 100 stay under. */
export function summed(times) {
  const all = [...times].sort((a, b) => a - b);
  return { mean: all.reduce((a, b) => a + b, 0) / all.length, p95: all[Math.floor(all.length * 0.95)] };
}

/** The results as a table of Markdown. */
export function tableOf(rows) {
  const out = ['| Page | Hand | Thread of the page, ms | Graphics, ms | Script, ms | 95 of 100 under, ms |', '|---|---|---:|---:|---:|---:|'];
  for (const { page, hand, busy, script } of rows) {
    const s = summed(script);
    out.push(`| ${page} | ${hand} | ${busy.page.toFixed(1)} | ${busy.graphics.toFixed(1)} | ${s.mean.toFixed(1)} | ${s.p95.toFixed(1)} |`);
  }
  return out.join('\n');
}

/** Of a trace of the browser: how long its two threads were busy for each of `pictures`, ms. */
export function busyOf(events, pictures) {
  const names = new Map(events.filter((e) => e.name === 'thread_name').map((e) => [`${e.pid}/${e.tid}`, e.args.name]));
  const of = (thread) => events.reduce((sum, e) => (e.ph === 'X' && /(^|[^:])RunTask$/.test(e.name) && names.get(`${e.pid}/${e.tid}`) === thread ? sum + e.dur : sum), 0) / 1000 / pictures;
  return { page: of('CrRendererMain'), graphics: of('CrGpuMain') };
}

let seed = 7;
const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

/** A floor of planks and stains with some grain, so that it is no plain colour a browser could draw for nothing. */
function picture([w, h]) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const plank = ((x >> 5) * 37 + (y >> 8) * 91) % 40;
      const stain = 26 * Math.sin(x / 210) * Math.cos(y / 170);
      const v = 104 + plank + stain + ((x * 7 + y * 13) & 15);
      const at = y * (w * 3 + 1) + 1 + x * 3;
      raw[at] = v;
      raw[at + 1] = v * 0.82;
      raw[at + 2] = v * 0.62;
    }
  }
  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}

const spot = () => [Math.floor(rnd() * 8) * CELL + 1 + rnd() * 4, Math.floor(rnd() * 6) * CELL + 1 + rnd() * 4];

/** Rooms of 6 × 6 m, each side a wall, a doorway or a door and a wall; pillars make up the number. */
function house() {
  const walls = [];
  for (let x = 0; x <= W; x += CELL) for (let z = 0; z <= H; z += CELL) {
    for (const [dx, dz] of [[1, 0], [0, 1]]) {
      const at = (n) => [x + dx * n, z + dz * n];
      if (x + dx * CELL > W || z + dz * CELL > H || walls.length + 3 > 600) continue;
      walls.push({ a: at(0), b: at(2) }, { a: at(4), b: at(CELL) });
      if (rnd() < 0.5) walls.push({ a: at(2), b: at(4), door: `d${walls.length}` });
    }
  }
  while (walls.length < 600) {
    const [x, z] = [1 + rnd() * (W - 2), 1 + rnd() * (H - 2)];
    walls.push({ a: [x, z], b: [x + 0.4, z + 0.4] });
  }
  return {
    v: 1, image: 'map.png', width: W, grid: { step: 1.5, offset: [0, 0], show: true, snap: true }, places: [
      { id: 'hall', name: 'Зал', note: '', at: [20, 16] }, { id: 'yard', name: 'Двор', note: '', at: [34, 26] },
    ], walls, sight: 9, lamps: Array.from({ length: 12 }, () => ({ at: spot(), r: 9 })), entry: [8, 8],
  };
}

/** Everything on the table; answers with where a figure of the player stands. */
export async function furnish(port, key) {
  const { connectClient } = await import('../server/testkit.ts');
  const { PROTOCOL } = await import('../shared/protocol.ts');
  const { itemObject, parseLibraryFile } = await import('../shared/objects/library.ts');
  const gm = await connectClient(`http://127.0.0.1:${port}`, { role: 'gm', protocol: PROTOCOL }, { cookie: `gmkey=${key}` });
  const ask = async (event, req) => {
    for (;;) {
      const r = await gm.request(event, req);
      if (r.ok) return r;
      if (r.code !== 'rate') throw new Error(`${event}: ${r.code} ${r.msg ?? ''}`);
      await wait(300);
    }
  };
  try {
    const at = [21.75, 14.25];
    for (let i = 0; i < 40; i++) {
      const [x, z] = i === 0 ? at : i < 14 ? [at[0] - 9 + (i % 5) * 4.5, at[1] - 6 + Math.floor(i / 5) * 6 + (i % 2) * 1.5] : spot();
      const { id } = await ask('char:create', { kind: i < 8 ? 'pc' : 'npc', name: `Figure ${i + 1}`, ...(i < 8 ? { init: { owner: i % 4 === 0 ? PLAYER : `Other ${i % 4}` } } : {}) });
      await ask('token:add', { char: id, at: [[x, 0, z]], ...(i % 9 === 8 ? { hidden: true } : {}) });
    }
    const torch = parseLibraryFile(JSON.parse(readFileSync(join(KIT_DIR, 'library', 'torch.json'), 'utf8')), 'torch').value;
    await ask('object:set', { op: { kind: 'add', items: Array.from({ length: 12 }, (_, i) => ({ ...itemObject(torch), p: [at[0] - 8 + (i % 4) * 5, 0, at[1] - 7 + Math.floor(i / 4) * 6] })) } });
    for (let i = 0; i < 12; i++) {
      const [x, z] = spot();
      const points = Array.from({ length: 24 }, (_, k) => [x + k * 0.3, z + Math.sin(k / 3)]);
      await ask('sketch:draw', { color: i % 3, points });
    }
    return at;
  } finally {
    gm.close();
  }
}

/** In the page before its own code: what every callback of a frame takes. */
const COUNT = `(() => {
  const own = window.requestAnimationFrame.bind(window);
  window.__spent = 0;
  window.__raf = own;
  window.requestAnimationFrame = (fn) => own((t) => {
    const from = performance.now();
    fn(t);
    window.__spent += performance.now() - from;
  });
  localStorage.setItem('dnd3d-player-name', ${JSON.stringify(PLAYER)});
  localStorage.setItem('dnd3d-help-seen', '1');
})()`;

/** One hand over \`frames\` pictures: \`step(k)\` is asked before each. Answers with the times of the script, ms. */
const PLAY = `async (kind, frames, at) => {
  const { ctx, setView } = __map2d;
  const top = document.querySelector('canvas.map2d-tools');
  const { w, h } = ctx.screen();
  const mouse = kind !== 'pan';
  const say = (type, x, y, buttons) => top.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerId: 7, pointerType: mouse ? 'mouse' : 'touch', isPrimary: true, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, buttons,
  }));
  setView({ x: at[0], z: at[1], scale: 40 });
  await new Promise((r) => setTimeout(r, 600));
  // an empty spot for the map, the middle of the figure for the figure
  const from = kind === 'drag' ? ctx.toScreen(at[0], at[1]) : [w * 0.5 + 34, h * 0.5 + 40];
  const wide = kind === 'drag' ? Math.min(w, h) * 0.3 : 420;
  // twelve pixels a picture: a finger that goes 700 pixels a second
  const way = (k) => [from[0] + Math.sin(k * 12 / wide) * wide, from[1] + Math.sin(k * 7 / wide) * wide * 0.6];
  const script = [];
  if (kind !== 'zoom') say('pointerdown', ...from, 1);
  await new Promise((done) => {
    let k = 0;
    const next = () => {
      if (k > 0) script.push(window.__spent);
      window.__spent = 0;
      if (++k > frames) return done();
      const began = performance.now();
      if (kind === 'zoom') top.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: w / 2, clientY: h / 2, deltaY: k % 80 < 40 ? -30 : 30 }));
      else say('pointermove', ...way(k), 1);
      window.__spent += performance.now() - began;
      window.__raf(next);
    };
    window.__raf(next);
  });
  if (kind !== 'zoom') {
    say('pointermove', ...from, 1);
    say('pointerup', ...from, 0);
  }
  await new Promise((r) => setTimeout(r, 700));
  return script;
}`;

/** «Whom do you play?» of a player's first visit: the first of his. */
const CHOOSE = "document.querySelector('[data-modal] .btn.primary, .lobby .btn.primary')?.click()";

const PAGES = [
  { name: "the player's, 375 × 812, processor ÷ 4", w: 375, h: 812, dpr: 2, slow: 4, phone: true },
  { name: "the player's, 1280 × 800", w: 1280, h: 800, dpr: 1, slow: 1 },
  { name: "the game master's, 1280 × 800", w: 1280, h: 800, dpr: 1, slow: 1, gm: true },
];

/** Everything the bench measures, in a data folder. */
export function lay(folder) {
  const scene = join(folder, 'data', 'scenes', 'bench-house');
  mkdirSync(scene, { recursive: true });
  writeFileSync(join(scene, 'map.json'), JSON.stringify(house()));
  writeFileSync(join(scene, 'meta.json'), JSON.stringify({ title: 'Bench', subtitle: '' }));
  writeFileSync(join(scene, 'map.png'), picture(PICTURE));
}

async function bench(o, chrome) {
  const folder = mkdtempSync(join(tmpdir(), 'pan-bench-'));
  lay(folder);
  const port = await freePort();
  const site = `http://127.0.0.1:${port}`;
  const table = spawn(process.execPath, [join(ROOT, 'tools/run.mjs'), 'bench-house', '--port', String(port), '--host', '127.0.0.1', '--data', join(folder, 'data'), '--no-open'], { cwd: ROOT, stdio: 'ignore' });
  const rows = [];
  try {
    await answers(`${site}/`, 180);
    const key = readFileSync(join(folder, 'data', 'gm-key'), 'utf8').trim();
    const at = await furnish(port, key);
    for (const [i, p] of PAGES.entries()) {
      // the name of a player is his device's: his second page is of the same browser
      const profile = join(folder, p.gm ? 'chrome-gm' : 'chrome-player');
      rmSync(join(profile, 'DevToolsActivePort'), { force: true });
      const browser = startChrome(chrome, profile, [`--window-size=${p.w},${p.h}`, ...(o.software ? ['--disable-gpu'] : ['--ignore-gpu-blocklist'])]);
      try {
        let events = [];
        let written = () => {};
        const page = await pageOf(profile, ({ method, params }) => {
          if (method === 'Tracing.dataCollected') events.push(...params.value);
          else if (method === 'Tracing.tracingComplete') written();
        });
        await page.send('Page.enable');
        await page.send('Emulation.setDeviceMetricsOverride', { width: p.w, height: p.h, deviceScaleFactor: o.dpr ?? p.dpr, mobile: p.phone === true });
        if (p.phone) await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        await page.send('Page.addScriptToEvaluateOnNewDocument', { source: COUNT });
        if (p.gm) await page.cookie(site, 'gmkey', key);
        await page.go(`${site}${p.gm ? '/gm/' : '/'}?debug`);
        for (let n = 0; ; n++) {
          if (await page.run('typeof __map2d === "object" && __map2d.ctx.image.naturalWidth > 0 && document.querySelectorAll(".tk-plate").length > 0').catch(() => false)) break;
          if (n > 240) throw new Error(`${p.name}: the page did not open`);
          await wait(250);
        }
        if (!p.gm) {
          await page.run(CHOOSE);
          await wait(500);
        }
        await page.run("document.querySelectorAll('.help-overlay.open').forEach((e) => e.classList.remove('open'))");
        await wait(1500);
        if (o.shots) {
          mkdirSync(o.shots, { recursive: true });
          await page.run(`__map2d.setView({ x: ${at[0]}, z: ${at[1]}, scale: 40 })`);
          await wait(700);
          const { result } = await page.send('Page.captureScreenshot');
          writeFileSync(join(o.shots, `${i}-${p.gm ? 'gm' : p.phone ? 'phone' : 'player'}.png`), Buffer.from(result.data, 'base64'));
        }
        if (p.slow > 1) await page.send('Emulation.setCPUThrottlingRate', { rate: p.slow });
        for (const hand of o.hands) {
          const runs = [];
          for (let n = 0; n < o.runs; n++) {
            events = [];
            // the second names nothing itself, but without it the tasks are left out
            await page.send('Tracing.start', { categories: 'toplevel,disabled-by-default-devtools.timeline', transferMode: 'ReportEvents' });
            const script = await page.run(`(${PLAY})(${JSON.stringify(hand)}, ${o.frames}, ${JSON.stringify(at)})`);
            await new Promise((done) => {
              written = done;
              void page.send('Tracing.end');
            });
            runs.push({ script, busy: busyOf(events, o.frames) });
          }
          const cost = ({ busy }) => busy.page + busy.graphics;
          rows.push({ page: p.name, hand, ...runs.reduce((a, b) => (cost(b) < cost(a) ? b : a)) });
        }
        page.close();
      } finally {
        await end(browser);
      }
    }
    return rows;
  } finally {
    await end(table);
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

if (isMain(import.meta.url)) {
  try {
    const o = wanted(process.argv.slice(2));
    const chrome = findChrome();
    if (!chrome) throw new Error('No Chrome found: name it in CHROME');
    console.log(tableOf(await bench(o, chrome)));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
