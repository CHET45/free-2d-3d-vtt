// A short game in a real browser with no window: on a 3D scene and on a flat map the game master's page and a player's page
// side by side. The player types a name, enters the scene, moves the figure, rolls a die and casts an ability; the game master's
// page must show each of it, and both pages must come back to the same table after a reload. Then the game master moves the
// table to a scene of the other kind: the pages go there by themselves, and the figure stands at its entrance. An exception nobody
// caught or an error in the console of either page fails the run, whatever else went right.
// The run `level` is a game on a scene made of a GLB file: the game master uploads it and sets it up in his console, the player
// opens its door with a click, sees who stands behind it and walks through.
// Every scene is played in both languages of the table, one after the other: four 3D pages at once, drawn without a video card, take
// longer than two and two. A fault in one language does not keep the other from being played.
//
//   node tools/smoke.mjs [scene …]        default: example example-2d level
//   node tools/smoke.mjs --lang ru        in one language, as with VTT_LANG=ru (or en)
//   node tools/smoke.mjs --software       without the video card, as on a server that has none
//   node tools/smoke.mjs --shots <folder> a picture of both pages when a scene fails
//
// The scenes are built once, before the first table, and one browser serves the whole run. A table is one of its own: a fresh data
// folder in the temporary files, 127.0.0.1, a port of PORTS that no other run has (`openTable`), so several runs may go at once;
// the tables, the browser and the folders are taken away at the end. CHROME names the browser when it is not in one of the usual places. Without a
// browser the run is left out with a line that says so; in CI, where it must be there, that is an error.
//
// Nothing here waits for a time: every step waits until the pages show what it is after (`until`), and the limits only
// say when to give up.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { devtoolsOf, end, findChrome, startChrome } from './chrome.mjs';
import { LEVELS, sceneKind } from './config.mjs';
import { languageOf } from './first-language.mjs';
import { isMain } from './main.mjs';
import { ROOT } from './paths.mjs';
import { portTaken } from './port.mjs';

const PORTS = [3170, 3179];
/** A run that plays on a port holds the one this much above it as well, to the end: a table leaves its port for a moment between two scenes. */
const MARK = 10;
const SCREEN = { width: 1280, height: 800 };
/** Seconds until a step is given up. A computer without a video card draws a 3D scene slowly; a build comes before the first page. */
const LIMIT = { build: 180, page: 90, step: 45 };
const PLAYER = 'Smoke';
const HERO = 'Scout';
/** In the starter kit of every copy: aimed round the caster with one press, with a blow, sparks, sound and a shaken screen. */
const ABILITY = 'ground-slam';
/** The run on a level: its file is made here, no scene of the repository is one. The table starts with the flat example. */
const LEVEL = 'level';
/** How long the curtain between two scenes stands (engine/net/scene-curtain.ts); after it a page rightly tells of the lost link. */
const CURTAIN_MS = 40_000;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** Errors of the console that say nothing about the table, each with the reason. A new one needs a reason too. */
export const HARMLESS = [];

/** What the browser says of a server that is gone; expected only while the table goes from scene to scene. */
export const GONE = [
  { text: /ERR_CONNECTION_(REFUSED|RESET|CLOSED|ABORTED)|ERR_EMPTY_RESPONSE|WebSocket connection to .* failed/, why: 'the pages ask till the next server answers' },
];

/** What the command line and VTT_LANG ask for; throws in words on what it cannot be. */
export function wanted(argv, env = process.env) {
  const o = { scenes: [], langs: env.VTT_LANG?.trim() ? [languageOf(env.VTT_LANG.trim())] : ['ru', 'en'], software: false, shots: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--software') o.software = true;
    else if (argv[i] === '--shots') {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error('--shots: the folder for the pictures');
      o.shots = resolve(argv[++i]);
    } else if (argv[i] === '--lang') {
      if (!['ru', 'en'].includes(argv[i + 1])) throw new Error('--lang: ru or en');
      o.langs = [argv[++i]];
    } else if (argv[i].startsWith('--')) throw new Error(`${argv[i]}: no such setting`);
    else o.scenes.push(argv[i]);
  }
  if (o.scenes.length === 0) o.scenes = ['example', 'example-2d', LEVEL];
  return o;
}

/** What to do without a browser: null when there is one. */
export const withoutChrome = (chrome, env = process.env) => (chrome ? null
  : env.CI ? { code: 1, line: '✗ No Chrome here: the check in a browser cannot run. Name it in CHROME.' }
    : { code: 0, line: '– The check in a browser is left out: no Chrome found. Name it in CHROME to run it.' });

/** Takes the folder of the run away. One still held (Windows, a busy computer) is told and left: it says nothing of the table and must not hide what does. */
export async function takeAway(folder, remove = rmSync, tries = 30) {
  for (let left = tries; ; left--) {
    try {
      remove(folder, { recursive: true, force: true });
      return null;
    } catch (err) {
      // Windows lets go of the files of a browser a while after its processes ended
      if (left <= 1) return `– The folder of the run stayed: ${folder} (${err.code ?? err.message})`;
      await wait(500);
    }
  }
}

/** The error an event of Chrome tells of, as one text; null for anything else and for the harmless ones. */
export function problemOf(method, p, harmless = HARMLESS) {
  let text = null;
  if (method === 'Runtime.exceptionThrown') {
    const d = p.exceptionDetails;
    text = `uncaught: ${d.exception?.description ?? d.exception?.value ?? d.text}`;
  } else if (method === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'assert')) {
    text = `console: ${p.args.map((a) => a.description ?? (a.value === undefined ? a.type : String(a.value))).join(' ')}`;
  } else if (method === 'Log.entryAdded' && p.entry.level === 'error') {
    text = `browser: ${p.entry.text}${p.entry.url ? ` (${p.entry.url})` : ''}`;
  } else if (method === 'Inspector.targetCrashed') text = 'the page crashed';
  return text === null || harmless.some((h) => h.text.test(text)) ? null : text;
}

/** The browser over its own protocol, every page in one connection; each page has cookies and a memory of its own. */
async function connectBrowser(address) {
  const socket = new WebSocket(address);
  await new Promise((done, fail) => {
    socket.onopen = done;
    socket.onerror = () => fail(new Error('Chrome did not let the check in'));
  });
  let last = 0;
  const waiting = new Map();
  const pages = new Map();
  /** Nobody will answer any more: Chrome, or the one page of `sessionId`. */
  const lost = (why, sessionId) => {
    for (const w of [...waiting.values()]) if (sessionId === undefined || w.sessionId === sessionId) w.answer({ error: { message: why } });
  };
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id !== undefined) return waiting.get(m.id)?.answer(m);
    pages.get(m.sessionId)?.(m.method, m.params);
    if (m.method === 'Inspector.targetCrashed') lost('the page crashed', m.sessionId);
  };
  socket.onclose = () => lost('Chrome is gone');
  const send = (method, params = {}, sessionId = undefined) => new Promise((done, fail) => {
    if (socket.readyState !== WebSocket.OPEN) return fail(new Error('Chrome is gone'));
    const id = ++last;
    // a page that hangs answers nothing at all
    const late = setTimeout(() => waiting.get(id).answer({ error: { message: `no answer to ${method} within ${LIMIT.page} s` } }), LIMIT.page * 1000);
    waiting.set(id, {
      sessionId,
      answer({ error, result }) {
        clearTimeout(late);
        waiting.delete(id);
        if (error) fail(new Error(error.message));
        else done(result);
      },
    });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  return {
    async page(name) {
      const { browserContextId } = await send('Target.createBrowserContext');
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId, ...SCREEN });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const problems = [];
      const state = { away: false };
      pages.set(sessionId, (method, p) => {
        const text = problemOf(method, p, state.away ? [...HARMLESS, ...GONE] : HARMLESS);
        if (text !== null) problems.push(text);
      });
      const ask = (method, params) => send(method, params, sessionId);
      for (const part of ['Page', 'Runtime', 'Log', 'Inspector']) await ask(`${part}.enable`);
      // each page thinks it is the one in front, or its frames would stand still
      await ask('Emulation.setFocusEmulationEnabled', { enabled: true });
      // the same pages on a computer whose owner asked his system for less motion
      await ask('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      return {
        ...pageOf(name, ask, problems, state, () => socket.readyState === WebSocket.OPEN),
        /** Takes the page away with its cookies. */
        async close() {
          pages.delete(sessionId);
          await send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
        },
      };
    },
    close: () => socket.close(),
  };
}

/** One page: `run` evaluates in it, `until` waits for a state of it, the rest are the hands of a person. */
function pageOf(name, ask, problems, state, alive) {
  async function run(expression) {
    const { result, exceptionDetails: e } = await ask('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (e) throw new Error(e.exception?.description ?? e.text);
    return result.value;
  }
  const sound = () => {
    if (problems.length > 0) throw new Error(`${name}: ${problems.join('\n  ')}`);
    if (!alive()) throw new Error('Chrome is gone');
  };
  /** Waits until `expression` is something other than null, undefined and false, and gives it back. An error of the page ends the wait. */
  async function until(what, expression, seconds = LIMIT.step) {
    let said = '';
    for (const late = Date.now() + seconds * 1000; ; await wait(50)) {
      sound();
      try {
        const value = await run(expression);
        if (value !== null && value !== undefined && value !== false) return value;
        said = '';
      } catch (err) {
        // the page is loading: what is asked for is not there yet
        said = ` (${err.message.split('\n')[0]})`;
      }
      if (Date.now() > late) throw new Error(`${name}: ${what}: not within ${seconds} s${said}`);
    }
  }
  const mouse = (type, [x, y], buttons) => ask('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
  async function press(at) {
    await mouse('mouseMoved', at, 0);
    await mouse('mousePressed', at, 1);
    await mouse('mouseReleased', at, 0);
  }
  return {
    name, problems, run, until, sound, press,
    /** The server is about to go away for a moment (`GONE`), or is back. */
    away(on) { state.away = on; },
    cookie: (url, key, value) => ask('Network.setCookie', { url, name: key, value }),
    go: (url) => ask('Page.navigate', { url }),
    /** Loads the page anew; what `until` finds after it is of the new page. */
    async reload() {
      await run('window.__before = true');
      await ask('Page.reload');
      await until('the page loads anew', 'window.__before !== true && document.readyState === "complete"', LIMIT.page);
    },
    /** Presses the control `find` (an expression) gives, once it can be reached there; again when it moved away under the hand. */
    async click(what, find) {
      do {
        await press(await until(what, `(() => {
          const el = ${find};
          if (!el || el.disabled) return null;
          // a long form of the console ends under the edge of the window
          el.scrollIntoView({ block: 'nearest' });
          const r = el.getBoundingClientRect();
          const at = [r.left + r.width / 2, r.top + r.height / 2];
          if (!el.contains(document.elementFromPoint(...at))) return null;
          window.__hit = false;
          el.addEventListener('click', () => { window.__hit = true; }, { capture: true, once: true });
          return at;
        })()`));
        // no mark at all: the press was heard, and the page has already begun anew because of it
      } while (await run('window.__hit') === false);
    },
    async drag(from, to) {
      await mouse('mouseMoved', from, 0);
      await mouse('mousePressed', from, 1);
      for (const k of [0.25, 0.5, 0.75, 1]) await mouse('mouseMoved', [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k], 1);
      await mouse('mouseReleased', to, 0);
    },
    type: (text) => ask('Input.insertText', { text }),
    /** A key by its code, `key` is the letter it types. */
    async key(code, key) {
      const k = { code, key: key ?? code, windowsVirtualKeyCode: key ? key.toUpperCase().charCodeAt(0) : 0 };
      await ask('Input.dispatchKeyEvent', { type: 'keyDown', ...(key ? { text: key } : {}), ...k });
      await ask('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
    },
    async shot(file) {
      writeFileSync(file, Buffer.from((await ask('Page.captureScreenshot')).data, 'base64'));
    },
  };
}

/** Where the 3D page draws the point `by` metres from `from` (an expression: x, y, z); null while something lies over it. */
const onScene = (from, by) => `(() => {
  const p = ${from};
  const v = __scene.ctx.spawnPoint().clone().set(p[0] + ${by[0]}, p[1] + ${by[1]}, p[2] + ${by[2]}).project(__scene.ctx.rig.camera);
  const r = __scene.renderer.domElement.getBoundingClientRect();
  const at = [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height];
  return document.elementFromPoint(...at) === __scene.renderer.domElement ? at : null;
})()`;

/**
 * How each client is asked for the hero, as expressions for a page opened with `?debug`. `place`: where the figure is drawn,
 * metres, null while there is none. `grip`: where a hand takes it; `aside`: where the hand lets it go, a step to the left of it.
 * `casting`: an effect plays. `broken`: what an error stopped.
 */
function eyesOf(kind, token, radius) {
  const id = JSON.stringify(token);
  if (kind === '3d') {
    const seen = (up, left) => onScene(`__tokens.where(${id}).feet`, [-left, up, 0]);
    return {
      place: `(() => { const w = __tokens.where(${id}); return w && [w.feet[0], w.feet[2]]; })()`,
      grip: seen(0.9, 0), aside: seen(0.9, 1.5),
      casting: '__fx.stats().effects > 0',
      broken: '__scene.broken',
    };
  }
  // the plate over the disc is the only thing of a figure outside the canvas: it stands 4 px over the rim (tokens/geom.ts)
  const place = `(() => {
    const plate = [...document.querySelectorAll('.tk-plate')].find((p) => p.dataset.level !== 'off' && p.querySelector('.tk-name').textContent === ${JSON.stringify(HERO)});
    const [, x, y] = /translate\\(([-\\d.]+)px, ([-\\d.]+)px\\)/.exec(plate?.style.transform ?? '') ?? [];
    if (x === undefined) return null;
    const [mx, mz] = __map2d.ctx.toMap(Number(x), Number(y) + 4);
    return [mx, mz + ${radius}];
  })()`;
  const seen = (left) => `(() => {
    const place = ${place};
    const at = __map2d.ctx.toScreen(place[0] - ${left}, place[1]);
    return document.elementFromPoint(...at)?.matches('canvas.map2d-tools') ? at : null;
  })()`;
  return { place, grip: seen(0), aside: seen(3), casting: '__fx2d.live() > 0', broken: '[]' };
}

/** What a page shows of the table, for the comparison over a reload. */
const LINES = `(() => {
  const lines = [...document.querySelectorAll('.jr .msg')].map((l) => l.textContent.replace(/\\s+/g, ' ').trim());
  return lines.length > 0 && lines;
})()`;
const CELLS = "[...document.querySelectorAll('.hot .sl[data-i]:not(.e)')].map((c) => c.getAttribute('aria-label'))";

/** Asks the server as the game master does, over a socket of its own that is closed again. */
async function asGm(site, key, what) {
  const { connectClient } = await import('../server/testkit.ts');
  const { PROTOCOL } = await import('../shared/protocol.ts');
  const gm = await connectClient(site, { role: 'gm', protocol: PROTOCOL }, { cookie: `gmkey=${key}` });
  try {
    return await what(gm);
  } finally {
    gm.close();
  }
}

/** Two places on the map, metres apart. */
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** A place read off a plate is true to a pixel or two. */
const SAME = 0.15;

/** What the game master asks of the server; a refusal ends the run. */
async function done(gm, event, request) {
  const r = await gm.request(event, request);
  if (!r.ok) throw new Error(`${event}: ${r.code} ${r.msg ?? ''}`);
  return r;
}
const makeHero = (site, key) => asGm(site, key, async (gm) => (await done(gm, 'char:create', { kind: 'pc', name: HERO, init: { owner: PLAYER, abilities: [ABILITY] } })).id);

const gmLinked = (gm) => gm.until('the link to the server', 'document.querySelector(".gm-net-head")?.dataset.state === "online"', LIMIT.page);
const playerLinked = (player) => player.until('the link to the server', 'document.querySelector(".net-status")?.dataset.state === "online"', LIMIT.page);

/** The player's page asks for a name and gets one. */
async function sayName(player) {
  await player.until('the name is asked for', 'document.activeElement?.matches(".net-join input")', LIMIT.page);
  await player.type(PLAYER);
  await player.until('the name typed', `document.querySelector(".net-join input").value === ${JSON.stringify(PLAYER)}`);
  await player.click('the button under the name', 'document.querySelector(".net-join .btn")');
}

/** Puts the cards of the first visit away. */
async function closeCards(p) {
  await p.until('the card of the first visit', 'document.querySelector(".help-overlay.open") !== null', LIMIT.page);
  await p.key('Escape');
  // on a computer without a video card another one says that the game will be slow
  if (await p.run('document.querySelector(".sh-nogpu-ok") !== null')) await p.click('the card about the video card', 'document.querySelector(".sh-nogpu-ok")');
}

/** The player comes to the scene with the button; the id of the figure. */
async function comeIn({ site, key, player, char }) {
  await player.click('the button «Enter the scene»', 'document.querySelector(".hotbar.enter button")');
  await player.until('the panel of the hero', 'document.querySelector(".hot .sl[data-i]:not(.e)") !== null');
  const token = await asGm(site, key, (c) => c.snapshot.table.tokens.find((t) => t.char === char)?.id);
  if (!token) throw new Error('the server knows no figure of the hero');
  return token;
}

/** Where a page draws the figure once it stands still there. */
async function rest(page, eyes, what, ok = () => true) {
  let was = null;
  for (const late = Date.now() + LIMIT.step * 1000; Date.now() < late; await wait(100)) {
    const at = await page.until(what, eyes.place);
    if (was !== null && apart(at, was) < 0.01 && ok(at)) return at;
    was = at;
  }
  throw new Error(`${page.name}: ${what}: the figure stands at ${was?.map((v) => v.toFixed(2)).join(', ')}`);
}

/** Nothing of a page was stopped by an error, and it said nothing of one. */
async function whole(p, eyes) {
  const broken = await p.run(eyes.broken);
  if (broken.length > 0) throw new Error(`${p.name}: stopped by an error: ${broken.join('; ')}`);
  p.sound();
}

/** The section «Scenes» of the console, opened when it is not. */
async function openScenes(gm) {
  if (await gm.run(`document.querySelector('.gm-scenes-list')?.checkVisibility() === true`)) return;
  const tab = `[...document.querySelectorAll('button')].find((b) => /^(Сцены|Scenes)$/.test(b.textContent.trim()) && b.checkVisibility())`;
  if (!await gm.run(`!!(${tab})`)) await gm.key('KeyG', 'g');
  await gm.click('the section of the scenes', tab);
}

/** One scene, from the first page to the reload. `say`: a step went through. */
async function play({ kind, site, key, browser, pages, say }) {
  const char = await makeHero(site, key);
  for (const name of ["the game master's page", "the player's page"]) pages.push(await browser.page(name));
  const [gm, player] = pages;
  const both = (each) => Promise.all(pages.map(each));

  await gm.cookie(site, 'gmkey', key);
  await gm.go(`${site}/gm/?debug`);
  await player.go(`${site}/?debug`);
  await sayName(player);
  await gmLinked(gm);
  await playerLinked(player);
  await both(closeCards);
  // the settings for a weak computer stop what the scene moves by itself, and an error in it would go unseen
  if (kind === '3d') await both((p) => p.until('the scene in motion', '(__quality.set({ decor: true }), __quality.get().decor === true)'));
  const slow = kind === '3d' && await player.run('__scene.ctx.device.software');
  say(`both pages are on the line${slow ? ', drawn without a video card' : ''}`);

  const token = await comeIn({ site, key, player, char });
  const { discRadius } = await import('../engine2d/tokens/geom.ts');
  const radius = kind === '2d' ? discRadius(1, await player.run('__map2d.ctx.map.grid.step')) : 0;
  const eyes = eyesOf(kind, token, radius);
  const from = await rest(player, eyes, 'the figure on the scene');
  await rest(gm, eyes, 'the figure of the player', (at) => apart(at, from) < SAME);
  say('the player entered the scene, the game master sees the figure');

  await player.drag(await player.until('a figure to take', eyes.grip), await player.until('a place to put it', eyes.aside));
  const to = await rest(player, eyes, 'the figure moved', (at) => apart(at, from) > 0.5);
  await rest(gm, eyes, 'the figure moved by the player', (at) => apart(at, to) < SAME);
  say(`the player moved the figure ${apart(from, to).toFixed(1)} m, the game master sees it there`);

  await both((p) => p.key('KeyL', 'l'));
  await player.click('the button of the dice', '[...document.querySelectorAll(".sh-btn")].find((b) => /^(Кубики|Dice)$/.test(b.getAttribute("aria-label")))');
  await player.click('the d20', '[...document.querySelectorAll(".dice-tray-dice button")].find((b) => b.textContent === "d20")');
  const [seen, thrown] = await both((p) => p.until('the roll in the journal', 'document.querySelector(".jr .msg .tot")?.textContent'));
  if (seen !== thrown) throw new Error(`the player rolled ${thrown}, the game master sees ${seen}`);
  say(`the player rolled ${thrown}, both see it`);

  await player.key('Digit1', '1');
  await player.until('the aim', 'document.querySelector(".aim-strip") !== null');
  const lines = (await player.run(LINES)).length;
  await player.press(await player.until('a place to aim at', eyes.grip));
  await both((p) => p.until('the effect of the ability', eyes.casting));
  await both((p) => p.until('the ability in the journal', `${LINES}.length > ${lines}`));
  await both((p) => p.until('the end of the effect', `!(${eyes.casting})`));
  say('the player cast an ability, it played on both pages');

  const show = async (p) => ({ lines: await p.until('the journal', LINES), cells: await p.run(CELLS) });
  const before = await both(show);
  await both((p) => p.reload());
  await both(async (p, i) => {
    await rest(p, eyes, 'the figure after a reload', (at) => apart(at, to) < SAME);
    if (await p.run('document.querySelector(".jr") === null')) await p.key('KeyL', 'l');
    await p.until('the same journal and cells after a reload', `JSON.stringify({ lines: ${LINES}, cells: ${CELLS} }) === ${JSON.stringify(JSON.stringify(before[i]))}`);
  });
  if (kind === '3d') await both((p) => p.until('the scene in motion after a reload', '__quality.get().decor === true'));
  say('a reload brings both pages back to the same table');

  await both((p) => whole(p, eyes));
}

/**
 * The game master moves the table to a scene of the other kind with «Перейти». Neither page is touched: each shows the curtain
 * and never a lost link, loads the new scene, and the hero stands at its entrance.
 */
async function change({ kind, site, key, pages, say }) {
  const [gm, player] = pages;
  const [to, next] = kind === '3d' ? ['example-2d', '2d'] : ['example', '3d'];
  // by its id: the title is in the language of the table
  const row = `document.querySelector('.gm-scenes-list [data-scene="${to}"]')`;
  const button = `${row}?.querySelector('.btn.primary')`;
  await openScenes(gm);
  const title = await gm.until('the other scene in the list', `${row}?.querySelector('b').textContent`);
  await Promise.all(pages.map((p) => p.run(`(() => {
    window.__before = true;
    sessionStorage.removeItem('smoke-curtain');
    sessionStorage.removeItem('smoke-bare');
    let since = null;
    setInterval(() => {
      if (document.querySelector('.bl-veil')) {
        since ??= performance.now();
        sessionStorage.setItem('smoke-curtain', document.querySelector('.bl-title').textContent);
      } else if (since !== null && performance.now() - since > ${CURTAIN_MS} - 1000) return;
      else if (document.querySelector('.net-status, .gm-net-head').dataset.state === 'offline') sessionStorage.setItem('smoke-bare', '1');
    }, 10);
  })()`)));
  for (const p of pages) p.away(true);
  await gm.run(`${button}.scrollIntoView({ block: 'center' })`);
  await gm.click('the button «Open» of the other scene', button);
  for (const p of pages) await p.until('the new scene', 'window.__before !== true && document.readyState === "complete"', LIMIT.build);
  await gmLinked(gm);
  await playerLinked(player);
  for (const p of pages) p.away(false);
  const [told, heard] = await Promise.all(pages.map((p) => p.run("sessionStorage.getItem('smoke-curtain')")));
  if (!told?.includes(title)) throw new Error(`the game master's curtain says ${told}`);
  if (heard === null || heard.includes(title)) throw new Error(`the player's curtain says ${heard}`);
  for (const p of pages) if (await p.run("sessionStorage.getItem('smoke-bare')") !== null) throw new Error(`${p.name}: a lost link was shown beside the curtain`);
  let token;
  for (const late = Date.now() + LIMIT.page * 1000; token === undefined; await wait(200)) {
    token = (await asGm(site, key, (c) => c.snapshot.table.tokens.map((t) => t.id)))[0];
    if (Date.now() > late) throw new Error('nobody put the figure at the entrance');
  }
  const { discRadius } = await import('../engine2d/tokens/geom.ts');
  const eyes = eyesOf(next, token, next === '2d' ? discRadius(1, await player.run('__map2d.ctx.map.grid.step')) : 0);
  const entrance = await gm.run(next === '3d' ? '(() => { const p = __scene.ctx.spawnPoint(); return [p.x, p.z]; })()' : '__map2d.ctx.map.entry');
  for (const p of pages) {
    const at = await p.until('the figure on the new scene', eyes.place, LIMIT.page);
    if (apart(at, entrance) > 1.6) throw new Error(`${p.name}: the figure stands at ${at.join(', ')}, the entrance is at ${entrance.join(', ')}`);
  }
  await player.until('the panel of the hero', 'document.querySelector(".hot .sl[data-i]:not(.e)") !== null');
  for (const p of pages) p.sound();
  say(`the table went to ${to}: a curtain, no word of a lost link, the figure at the entrance`);
}

/**
 * A level of two rooms with a door between them. The game master uploads the file, goes there and sets its light; the page of
 * the player follows. The player comes in, opens the door and walks through it, and sees only then who stands behind it.
 */
async function playLevel({ site, key, browser, pages, say }) {
  const { HOUSE, levelGlb } = await import('../shared/level-testkit.ts');
  // no roof, no wall in front, and the one between the rooms as low as the door: the camera looks in, and on the door from above
  const walls = (blocks) => blocks.filter(([[, y, z]]) => y === 0 && z !== 6).map(([a, b]) => [a, a[0] > 0 && a[0] < 12 ? [b[0], 2.1, b[2]] : b]);
  const rooms = HOUSE.filter((p) => p.name !== 'Roof').map((p) => (p.name === 'Walls' ? { ...p, blocks: walls(p.blocks) } : p));
  const file = levelGlb(rooms, {
    change(json) {
      json.nodes.push({ name: 'Entrance', translation: [3, 0, 3] });
      json.scenes[0].nodes.push(json.nodes.length - 1);
    },
  });
  /** From the entrance, metres: the top of the door, a spot behind it, somebody further on. */
  const [DOOR, BEHIND, FOE] = [[3, 2.05, 0], [4.5, 0.9, 0], [6, 0, 0]];
  const char = await makeHero(site, key);
  // the fog of war is off until the game master switches it on
  await asGm(site, key, (c) => done(c, 'campaign:patch', { fog: true }));
  const gm = await browser.page("the game master's page");
  pages.push(gm);
  const button = (words, root = 'document') => `[...${root}.querySelectorAll('button')].find((b) => ${words}.test(b.textContent.trim()) && b.checkVisibility())`;

  await gm.cookie(site, 'gmkey', key);
  await gm.go(`${site}/gm/?debug`);
  await gmLinked(gm);
  await closeCards(gm);
  await openScenes(gm);
  const add = button('/^(Новая сцена из файла GLB|New scene from a GLB file)$/');
  await gm.until('the button of a new level', `(() => { const b = ${add}; b?.scrollIntoView({ block: 'center' }); return !!b; })()`);
  await gm.click('the button of a new level', add);
  await gm.until('the file taken', `(() => {
    const input = document.querySelector('.gm-level-new input[type="file"]');
    if (!input) return null;
    const files = new DataTransfer();
    files.items.add(new File([Uint8Array.from(atob('${Buffer.from(file).toString('base64')}'), (c) => c.charCodeAt(0))], 'house.glb'));
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await gm.run('window.__before = true');
  gm.away(true);
  await gm.click('the button «Create and open»', button('/^(Создать и перейти|Create and open)$/'));
  await gm.until('the settings of the level', `window.__before !== true && document.querySelector('.gm-map select') !== null`, LIMIT.build);
  await gmLinked(gm);
  gm.away(false);
  say('the game master uploaded a level and stands in it, its settings are open');

  const player = await browser.page("the player's page");
  pages.push(player);
  await player.go(`${site}/?debug`);
  await sayName(player);
  await playerLinked(player);
  await closeCards(player);
  for (const p of pages) await p.run('window.__before = true');
  await gm.run(`(() => { const s = document.querySelector('.gm-map select'); s.value = 'dusk'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await gm.click('the button «Save»', `document.querySelector('.gm-map-foot .btn.primary')`);
  for (const p of pages) await p.until('the level saved', `window.__before !== true && document.readyState === 'complete' && (async () => (await (await fetch('/scene/level.json')).json()).level.light === 'dusk')()`, LIMIT.page);
  await gmLinked(gm);
  await playerLinked(player);
  say('the game master set the light of the level, the page of the player followed');

  const token = await comeIn({ site, key, player, char });
  const eyes = eyesOf('3d', token);
  const from = await rest(player, eyes, 'the figure on the level');
  const entrance = '__scene.ctx.spawnPoint().toArray()';
  const start = await player.run(entrance);
  if (apart(from, [start[0], start[2]]) > 1.6) throw new Error(`the figure stands at ${from.join(', ')}, the entrance is at ${start.join(', ')}`);
  const lurker = await asGm(site, key, async (c) => {
    const { id } = await done(c, 'char:create', { kind: 'npc', name: 'Lurker' });
    await done(c, 'token:add', { char: id, at: [FOE.map((v, i) => start[i] + v)] });
    return id;
  });
  const foe = await asGm(site, key, (c) => c.snapshot.table.tokens.find((t) => t.char === lurker).id);
  const seesFoe = `__tokens.where(${JSON.stringify(foe)}) != null`;
  await gm.until('who stands behind the door', seesFoe);
  if (await player.run(seesFoe)) throw new Error('the player sees through a closed door');
  await player.press(await player.until('the door of the level', onScene(entrance, DOOR)));
  await player.click('the button «Open» of the door', `document.querySelector('.hold-card-use [data-to="open"]')`);
  await player.until('who stands behind the open door', seesFoe);
  say('the player opened the door and sees who stands behind it');

  await player.drag(await player.until('a figure to take', eyes.grip), await player.until('a place behind the door', onScene(entrance, BEHIND)));
  const to = await rest(player, eyes, 'the figure behind the door', (at) => at[0] > start[0] + DOOR[0] + 0.5);
  await rest(gm, eyes, 'the figure that walked through the door', (at) => apart(at, to) < SAME);
  for (const p of pages) await whole(p, eyes);
  say('the player walked through it, the game master sees the figure there');

  // from behind the back wall: what the pointer meets first on the way to his chest, his own depth or that of the wall
  const chest = `(() => {
    const { ctx } = __scene;
    const [x, y, z] = __tokens.where(${JSON.stringify(token)}).feet;
    const { camera, controls } = ctx.rig;
    camera.position.set(x + 1, y + 2.4, ${start[2]} - 11);
    controls.target.set(x, y + 1, z);
    camera.lookAt(controls.target);
    camera.updateMatrixWorld();
    ctx.redraw();
    const far = camera.position.distanceTo(controls.target);
    const at = controls.target.clone().project(camera);
    const box = ctx.renderer.domElement.getBoundingClientRect();
    return far - ctx.depthAt(box.left + (at.x + 1) * box.width / 2, box.top + (1 - at.y) * box.height / 2);
  })()`;
  await player.until('the wall before the figure open', `${chest} < 0.5`);
  await player.run("__scene.ctx.setToggle('cutaway', false)");
  await player.until('the wall whole again without the cutaway', `${chest} > 2`);
  await player.run("__scene.ctx.setToggle('cutaway', true)");
  say('the wall before the figure opens for its player, and closes with the cutaway off');
}

/** The programs of the run, for an interrupted one: they end, the step in hand fails for it, and the way out is the usual one. */
const started = new Set();
let interrupted = false;
const killTree = (pid) => {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore' });
  else process.kill(pid, 'SIGTERM');
};
const own = (child) => {
  started.add(child);
  child.once('exit', () => started.delete(child));
  // a program that does not start says so here, and the wait for it gives up
  child.once('error', () => started.delete(child));
  return child;
};

/** Holds a port of this computer until `close`; null when another program has it. */
const hold = (port) => new Promise((done) => {
  const mark = createServer();
  mark.once('error', () => done(null));
  mark.listen(port, '127.0.0.1', () => done(mark));
});

/** Whether the table of `data` answers at `site`, and not another one that took the port: only it knows the key written there. */
async function answersFor(site, data) {
  const file = join(data, 'gm-key');
  const key = existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
  if (!key) return false;
  const ok = (path, headers) => fetch(site + path, { headers }).then((r) => r.ok, () => false);
  return await ok('/', {}) && await ok('/gm/api/scene.json', { cookie: `gmkey=${encodeURIComponent(key)}` });
}

/**
 * The table of the folder `data` on a port of its own. `start(port)` starts it there; one that ends because another program has
 * taken the port meanwhile is started on the next. `close` lets the port go, once the table has ended.
 */
export async function openTable({ data, start, ports = PORTS, seconds = LIMIT.build, taken = (port) => portTaken(port, '127.0.0.1') }) {
  for (let port = ports[0]; port <= ports[1]; port++) {
    const mark = await hold(port + MARK);
    if (mark === null) continue;
    if (!await taken(port)) {
      const table = start(port);
      const site = `http://127.0.0.1:${port}`;
      let ended = false;
      for (const event of ['exit', 'error']) table.once(event, () => (ended = true));
      for (const late = Date.now() + seconds * 1000; !ended; await wait(100)) {
        if (await answersFor(site, data)) return { table, site, close: () => mark.close() };
        if (Date.now() < late) continue;
        await end(table);
        mark.close();
        throw new Error(`the table did not start within ${seconds} s`);
      }
      if (!await taken(port)) {
        mark.close();
        throw new Error('the table did not start');
      }
    }
    mark.close();
  }
  throw new Error(`no free port from ${ports[0]} to ${ports[1]}`);
}

/** Builds what the tables show, once and before the first of them. */
async function build(scenes) {
  // the table goes from every scene to one of the other kind (`change`), and to the level from the flat example
  const shown = scenes.flatMap((scene) => (scene === LEVEL ? ['example-2d', LEVELS] : [scene, sceneKind(scene) === '3d' ? 'example-2d' : 'example']));
  for (const scene of new Set(shown)) {
    const built = own(spawn(process.execPath, [join(ROOT, 'tools/build.mjs'), scene, '--if-needed'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] }));
    const code = await new Promise((done) => built.once('exit', done).once('error', () => done(null)));
    if (interrupted) throw new Error('interrupted');
    if (code !== 0) throw new Error(`the scene ${scene} was not built`);
  }
}

/** Takes a folder of the run away, or tells that it stayed. */
async function clear(folder) {
  const left = await takeAway(folder);
  if (left !== null) console.log(left);
}

/** The one browser of the run; `close` ends it. */
async function openBrowser(o, chrome) {
  const folder = mkdtempSync(join(tmpdir(), 'smoke-'));
  const profile = join(folder, 'chrome');
  const window = own(startChrome(chrome, profile, [
    `--window-size=${SCREEN.width},${SCREEN.height}`,
    // two pages at once: the one behind draws as the one in front
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
    // where there is no video card Chrome draws 3D by the processor only when it is told that it may
    '--enable-unsafe-swiftshader', ...(o.software ? ['--use-angle=swiftshader', '--disable-gpu-compositing'] : []),
  ]));
  let browser = null;
  const close = async () => {
    browser?.close();
    await end(window);
    await clear(folder);
  };
  try {
    browser = await connectBrowser((await devtoolsOf(profile)).browser);
  } catch (err) {
    await close();
    throw err;
  }
  return { page: browser.page, close };
}

/** The scene in one language on a table of its own; throws with everything that went wrong. */
async function check(scene, lang, o, browser) {
  if (interrupted) throw new Error('interrupted');
  const folder = mkdtempSync(join(tmpdir(), 'smoke-'));
  const data = join(folder, 'data');
  const pages = [];
  let table = null;
  let close = () => {};
  try {
    const opened = await openTable({
      data,
      start: (port) => own(spawn(process.execPath, [join(ROOT, 'tools/run.mjs'), scene === LEVEL ? 'example-2d' : scene, '--port', String(port), '--host', '127.0.0.1', '--data', data, '--no-open'], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, VTT_LANG: lang } })),
    });
    ({ table, close } = opened);
    if (interrupted) throw new Error('interrupted');
    const began = Date.now();
    const game = {
      kind: scene === LEVEL ? 'level' : sceneKind(scene), site: opened.site, key: readFileSync(join(data, 'gm-key'), 'utf8').trim(), browser, pages,
      say: (step) => console.log(`  ✓ ${lang}: ${step} (${((Date.now() - began) / 1000).toFixed(1)} s)`),
    };
    if (scene === LEVEL) await playLevel(game);
    else {
      await play(game);
      await change(game);
    }
    for (const p of pages) {
      const spoken = await p.run('document.documentElement.lang');
      if (spoken !== lang) throw new Error(`${p.name} speaks «${spoken}»`);
    }
    if (existsSync(join(data, 'crash.log'))) throw new Error(`the server: ${readFileSync(join(data, 'crash.log'), 'utf8')}`);
  } catch (err) {
    // what a page says of itself comes first: a step that did not come is often its doing
    const said = pages.flatMap((p) => p.problems.map((text) => `${p.name}: ${text}`));
    if (o.shots) {
      mkdirSync(o.shots, { recursive: true });
      for (const [i, p] of pages.entries()) await p.shot(join(o.shots, `${scene}-${lang}-${i === 0 ? 'gm' : 'player'}.png`)).catch(() => {});
    }
    const log = existsSync(join(data, 'server.log')) ? readFileSync(join(data, 'server.log'), 'utf8').trim().split('\n').slice(-15) : [];
    throw new Error([...new Set([...said, err.message])].join('\n') + (log.length ? `\n  the window of the server:\n${log.map((l) => `    ${l}`).join('\n')}` : ''));
  } finally {
    for (const p of pages) await p.close();
    if (table) await end(table);
    close();
    await clear(folder);
  }
}

/** Every language of `langs` in turn, each played though the one before failed; throws with the faults of all. */
export async function inEach(langs, one) {
  const bad = [];
  for (const lang of langs) await one(lang).catch((err) => bad.push(`${lang}: ${err.message}`));
  if (bad.length > 0) throw new Error(bad.join('\n✗ '));
}

if (isMain(import.meta.url)) {
  process.on('exit', () => {
    for (const child of started) killTree(child.pid);
  });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      // asked twice: at once
      if (interrupted) process.exit(1);
      interrupted = true;
      for (const child of started) void end(child);
    });
  }
  try {
    const o = wanted(process.argv.slice(2));
    const chrome = findChrome();
    const none = withoutChrome(chrome);
    if (none) {
      console.log(none.line);
      process.exitCode = none.code;
    } else {
      await build(o.scenes);
      const browser = await openBrowser(o, chrome);
      try {
        for (const scene of o.scenes) {
          console.log(`▸ ${scene}`);
          await inEach(o.langs, (lang) => check(scene, lang, o, browser));
        }
      } finally {
        await browser.close();
      }
      console.log(`✓ The table works in the browser: ${o.langs.join(', ')}.`);
    }
  } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exitCode = 1;
  }
}
