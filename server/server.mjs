// Game-night server: serves a scene's players' page and the GM page behind a key, and runs the table: the
// campaign files, the figurines of the scene, the scene relay (reveals, animations, marks), uploads and casts,
// all over Socket.IO (server/session.ts). Secrets never live here: the GM's browser sends a reveal's geometry
// only at the moment it is shown.
//
// Started through tools/run.mjs (start.cmd / dev.cmd). In dev mode the pages come straight from the sources
// through Vite and reload on every save; nothing is built.

import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { basename, dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dataDir, KIT_DIR, KITS, launcher, places, ROOT, sceneFolders, unfinished } from '../tools/paths.mjs';
import { alive } from '../tools/one-at-a-time.mjs';
import { SQUEEZED } from '../tools/squeeze.mjs';
import { buildingPage } from './building-page.mjs';
import { gmDevPath, privateDevPath } from './dev-source-paths.mjs';
import { isTvEnter, TV_HEADERS, tvPage } from './tv-enter.mjs';
import { ENTER_HEADERS, enterPage, GM_ENTER, gmLink } from './gm-enter.mjs';
import { conceal } from './log-file.mjs';
import { openLog } from './log.mjs';
import { nodeVersionProblem } from '../tools/node-version.mjs';
import { complain, say } from './window.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));

/** Exit code of a server that asks tools/run.mjs to start it again on another scene. */
export const SWITCH_EXIT = 75;
/** Exit code of a server that ended on an error nobody caught (`survive` in startServer). */
export const FALL_EXIT = 70;
/** Exit code of a server whose campaign folder another server took over: it is not started again (tools/run.mjs). */
export const LOST_EXIT = 71;
/** So long the words for the GM have to reach the page before that server ends. */
const LOST_WAIT_MS = 500;
/** crash.log keeps about its newest CRASH_KEEP bytes once it would grow past CRASH_MAX. */
const CRASH_MAX = 1 << 20;
const CRASH_KEEP = 256 << 10;

/** An error's message as one line for the window and the GM's page. */
export const oneLine = (text) => {
  const line = String(text).replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').replace(/\s+/g, ' ').trim();
  return line.length > 300 ? `${line.slice(0, 300)}…` : line;
};

/** Adds an entry to crash.log; a log that would grow past `max` keeps its newest entries within `keep` bytes. */
export function keepCrash(file, entry, max = CRASH_MAX, keep = CRASH_KEEP) {
  let size = 0;
  try {
    size = statSync(file).size;
  } catch {
    /* a new log */
  }
  if (size + Buffer.byteLength(entry) <= max) return appendFileSync(file, entry);
  const old = readFileSync(file);
  const tail = old.subarray(Math.max(0, old.length - keep)).toString('utf8');
  // an entry starts with its time at the start of a line; the cut one is dropped whole
  const from = tail.search(/^\d{4}-\d\d-\d\dT/m);
  writeFileSync(file, (from >= 0 ? tail.slice(from) : '') + entry);
}
/** How long after a start every GM page that connects is told why the table came back to this scene. */
const NOTICE_MS = 120_000;
/** How long a switch waits for tools/run.mjs to build the other scene before it is refused. */
const PREPARE_MS = 5 * 60_000;
/** The mark the GM's page gets after an entry by the older link `/gm/?key=`: it warns (engine/gm/table/problems.ts). */
const OLD_LINK = 'oldlink';
/** How long the pass of a GM page opened by itself is good for: a browser that has to start first takes a while. */
const PASS_MS = 3 * 60_000;
/** How long after tools/run.mjs asked for a stop the console's own Ctrl+C may still reach this process. */
const SAME_STOP_MS = 5_000;

/**
 * What a stop does. The first saves and goes. A second Ctrl+C goes at once, writing what it can synchronously; but a
 * console gives one Ctrl+C to tools/run.mjs and to this process alike, and tools/run.mjs passes it on as well: the
 * signal that comes soon after that ask is the same stop. A second ask never forces.
 * @param {{ stopping: boolean, signal: boolean, askedAt: number | null, now: number }} o
 * @returns {'close' | 'force' | 'ignore'}
 */
export function stopAction({ stopping, signal, askedAt, now }) {
  if (!stopping) return 'close';
  if (!signal) return 'ignore';
  return askedAt !== null && now - askedAt < SAME_STOP_MS ? 'ignore' : 'force';
}

const sendJson = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(body));
};
/** A body: null when it broke off, undefined when it is longer than `max` bytes. */
const readBody = (req, max) => new Promise((resolve) => {
  const parts = [];
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    // the rest of a body too long is read past, so that the answer still finds its way
    if (size <= max) parts.push(c);
    else if (size > max * 8) req.destroy();
  });
  req.on('close', () => resolve(null));
  req.on('end', () => {
    if (size > max) return resolve(undefined);
    resolve(Buffer.concat(parts));
  });
  req.on('error', () => resolve(null));
});
/** A JSON body: null when it is none, undefined when it is longer than `max` bytes. */
const readJson = async (req, max) => {
  const bytes = await readBody(req, max);
  if (!bytes) return bytes;
  try { return JSON.parse(bytes.toString('utf8')); } catch { return null; }
};

// ── GM key: kept between runs so the GM's bookmark keeps working; on a shared computer for the GM's user alone ──
export function loadKey(file, keepPrivate) {
  let key = existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
  if (key.length < 12) {
    key = randomBytes(12).toString('base64url');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, key + '\n', { mode: 0o600 });
  }
  // a key file of a version before was made for everybody
  keepPrivate(file);
  return key;
}

/**
 * The site players open when the server stands behind the GM's own domain (`--public-url`, docs/reverse-proxy.md): its
 * origin, `https://table.example.org`. The pages ask the server by absolute paths, so a site under a path cannot work.
 */
export function publicOrigin(raw) {
  const why = `--public-url: нужен адрес сайта вида https://игра.example.org, без пути (получено: ${raw ?? 'ничего'})`;
  let url;
  try {
    url = new URL(String(raw ?? ''));
  } catch {
    throw new Error(why);
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error(why);
  }
  return url.origin;
}

/** This computer only: 127.0.0.0/8, ::1 or localhost. */
export const loopback = (host) => /^(?:localhost|::1|\[::1\]|127(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3})$/i.test(host);

/** A server told no address of its own listens on every one of this computer. */
export const everywhere = (host) => !host || host === '0.0.0.0' || host === '::';

/** The address of the table on this computer: `localhost`, unless it listens on one address of the network alone. */
export const localSite = (port, host = null) => (everywhere(host) || ['127.0.0.1', 'localhost', '::1'].includes(host) ? `http://localhost:${port}` : `http://${host.includes(':') ? `[${host}]` : host}:${port}`);

/** Adapters of virtual machines, containers and VPNs: an address nobody else in the house reaches. */
const VIRTUAL = /vethernet|wsl|docker|virtualbox|vmware|hyper-v|^(veth|br-|virbr|vmnet|utun|tun|tap|wg\d)|tailscale|zerotier|radmin|hamachi|wireguard|openvpn|nordlynx|proton/i;

/**
 * The addresses of the table in the home network, the likeliest first: a real adapter before a virtual one, then
 * 192.168.x.x, 10.x.x.x and the rest. An address the system gave itself without a network (169.254) is left out.
 */
export function lanSites(port, adapters = networkInterfaces()) {
  const rank = (name, address) => (VIRTUAL.test(name) ? 10 : 0) + (address.startsWith('192.168.') ? 0 : address.startsWith('10.') ? 1 : 2);
  return Object.entries(adapters)
    .flatMap(([name, list]) => (list ?? []).map((a) => ({ name, a })))
    .filter(({ a }) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    .sort((x, y) => rank(x.name, x.a.address) - rank(y.name, y.a.address))
    .map(({ a }) => `http://${a.address}:${port}`);
}

/** How often the addresses of this computer are looked at. */
const LAN_MS = 10_000;
/**
 * The addresses of the home network while the table runs: a Wi-Fi that dropped and came back may give this computer another
 * one, and the link the players were given then leads nowhere. `changed`: the list is another; `moved`: the first of it
 * is not the one it was, and not only gone for a while.
 * @param {() => string[]} read
 */
export function watchLan(read, { changed, moved, everyMs = LAN_MS }) {
  let sites = read();
  let first = sites[0];
  const look = () => {
    const now = read();
    if (now.join() === sites.join()) return;
    sites = now;
    changed(sites);
    if (now.length === 0 || now[0] === first) return;
    first = now[0];
    moved(first);
  };
  const timer = everyMs > 0 ? setInterval(look, everyMs) : null;
  timer?.unref();
  return { sites: () => sites, look, stop: () => clearInterval(timer) };
}

/**
 * Why the server may not start so, or null. Dev mode serves the sources, the GM layer among them, and relies on being
 * reachable from this computer alone: a `host` other than loopback, or a public site in front of it, is refused.
 */
export function devAddressProblem({ dev, host = null, publicUrl = null }) {
  if (!dev) return null;
  const why = 'Режим разработки открыт только на этом компьютере: в нём сервер отдаёт исходники, а в них секреты сцены и слой ведущего.';
  const instead = `Для игры по сети или за прокси запускайте без --dev (${launcher('start')} или node tools/run.mjs сцена --host … --public-url …).`;
  if (publicUrl) return `${why} --public-url с --dev не работает. ${instead}`;
  if (host && !loopback(host)) return `${why} --host может быть только 127.0.0.1, ::1 или localhost (получено: ${host}). ${instead}`;
  return null;
}

/**
 * The address a page is sent on to, with what its own had after «?» (the language, the diagnostics); never the key or the
 * pass of the GM. `mark`: a word of the server's, before the rest.
 */
export function onward(path, search, mark = null) {
  const kept = search.slice(1).split('&').filter((part) => part !== '' && ![...new URLSearchParams(part).keys()].some((k) => k === 'key' || k === 'once'));
  const query = [...(mark === null ? [] : [mark]), ...kept].join('&');
  return query === '' ? path : `${path}?${query}`;
}

/** The GM's cookie. `secure`: the site is https (behind a proxy), so the browser never sends the key over plain HTTP. */
export function gmCookie(key, secure = false) {
  return `gmkey=${encodeURIComponent(key)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000${secure ? '; Secure' : ''}`;
}

/** The cookie that opens the map and its picture to a player with a personal link: the key's digest, never the key. */
export function passCookie(key, secure = false) {
  return `${PASS}=${createHash('sha256').update(key, 'utf8').digest('hex')}; Path=/scene/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}
const PASS = 'playerpass';

const cookieOf = (header, name) => {
  for (const part of (header ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k !== name) continue;
    // a cookie anyone can set by hand: one that does not decode is no key, not a fault
    try {
      return decodeURIComponent(v.join('='));
    } catch {
      return null;
    }
  }
  return null;
};
const cookieKey = (header) => cookieOf(header, 'gmkey');

function badRequest(res) {
  res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Bad request');
}

// ── Static files ────────────────────────────────────────────────────────────
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

function notFound(res, headers = {}) {
  // a file that a build has not written yet is there a moment later
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end('Not found');
}

/** One file by its full path, for good in the browser's cache: its address changes with it. */
async function sendPicture(res, file, cache = 'private, max-age=31536000, immutable') {
  let size;
  try {
    size = (await stat(file)).size;
  } catch {
    return notFound(res);
  }
  res.writeHead(200, {
    'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': size,
    'Cache-Control': cache,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

/**
 * No other site shows a page of the table in a frame, where the clicks on it could be guided; and a page runs the scripts
 * of this server alone, whatever a text on it holds. WebAssembly and blobs are the decoders of the models.
 */
const PAGE_HEADERS = {
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': "script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
};

/** Whether an Accept-Encoding takes `name`: named (or `*`) and not with q=0. */
export function takesEncoding(header, name) {
  let any = false;
  for (const part of String(header ?? '').toLowerCase().split(',')) {
    const [what, ...params] = part.split(';').map((x) => x.trim());
    const yes = !params.some((p) => /^q=0(\.0*)?$/.test(p));
    if (what === name) return yes;
    if (what === '*') any = yes;
  }
  return any;
}

/** The squeezed copy of a built file (tools/squeeze.mjs) this browser takes, unless the file is newer than it. */
async function squeezed(file, since, accept) {
  for (const [ext, name] of [['.br', 'br'], ['.gz', 'gzip']]) {
    if (!takesEncoding(accept, name)) continue;
    const s = await stat(file + ext).catch(() => null);
    if (s?.isFile() && s.mtimeMs >= since) return { path: file + ext, name };
  }
  return null;
}

/** A page of the table in the language the GM set for browsers that chose none (shared/i18n.ts reads the `lang`). */
export const withLang = (html, lang) => html.replace(/<html lang="[^"]*"/, () => `<html lang="${lang}"`);

/** No build writes a folder for so long: a mark this old is of one that was killed, whoever has its pid now. */
const BUILDING_MS = 10 * 60_000;
/**
 * Whether a build writes the pages of this folder now (tools/build.mjs): its files are missing, or cut off in the middle. One
 * that was killed leaves its mark with its pid for good; then the folder is served as it is, and so it is by a mark from the
 * future, of a clock that was set back since (a file system may round a time up a little).
 */
function beingBuilt(root) {
  try {
    const age = Date.now() - statSync(unfinished(root)).mtimeMs;
    return age > -3_000 && age < BUILDING_MS && alive(Number(readFileSync(unfinished(root), 'utf8')));
  } catch {
    return false;
  }
}

/**
 * @param lang the language to write into the page; without one, or for Russian, the file goes out as it was built
 * @param headers what goes with the file, whatever it is; without them a page of html has those of every page
 */
async function sendFile(req, res, root, rel, lang = 'ru', headers = null) {
  const file = normalize(join(root, rel));
  if (!file.startsWith(root + sep)) return notFound(res);
  // asked before anything is read: what is read in the middle of a build must not stay in the browser's cache
  const building = beingBuilt(root);
  if (building && extname(file).toLowerCase() === '.html') return buildingPage(res, lang);
  try {
    const s = await stat(file);
    if (!s.isFile()) return notFound(res);
    const worded = lang !== 'ru' && extname(file).toLowerCase() === '.html';
    const small = !worded && SQUEEZED.has(extname(file).toLowerCase()) ? await squeezed(file, s.mtimeMs, req.headers['accept-encoding']) : null;
    const raw = await readFile(small?.path ?? file);
    const body = worded ? Buffer.from(withLang(raw.toString('utf8'), lang)) : raw;
    const hashed = rel.startsWith('assets/');
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': building ? 'no-store' : hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Length': body.length,
      ...(SQUEEZED.has(extname(file).toLowerCase()) ? { Vary: 'Accept-Encoding' } : {}),
      ...(small ? { 'Content-Encoding': small.name } : {}),
      ...(headers ?? (extname(file).toLowerCase() === '.html' ? PAGE_HEADERS : {})),
    });
    res.end(body);
  } catch {
    notFound(res);
  }
}

// ── Cloudflare quick tunnel ─────────────────────────────────────────────────
function findCloudflared() {
  const candidates = [
    join(HERE, 'bin', 'cloudflared.exe'),
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['cloudflared'], { encoding: 'utf8' });
  const found = which.status === 0 ? which.stdout.split(/\r?\n/)[0].trim() : '';
  return found || null;
}

// The quick-tunnel URL is printed a few seconds before its DNS record exists. Opening it too
// early gets "name does not exist" cached by Windows and the browser for minutes, so the link
// is only shown once public resolvers answer. They are asked directly: asking the system
// resolver would itself cache the miss.
async function waitForDns(host, timeoutMs = 60000) {
  const resolver = new Resolver({ timeout: 3000, tries: 1 });
  resolver.setServers(['1.1.1.1', '8.8.8.8']);
  const end = performance.now() + timeoutMs;
  while (performance.now() < end) {
    try {
      if ((await resolver.resolve4(host)).length) {
        // Give the other resolvers a moment to catch up
        await new Promise((r) => setTimeout(r, 3000));
        return true;
      }
    } catch {
      /* not there yet */
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

/** The wait before a fallen tunnel starts again, and the longest: it doubles on every fall, a link that came up resets it. */
const TUNNEL_RETRY_MS = [5_000, 60_000];
/** How long the game master waits for a link through the internet before the window says that there is none. */
const TUNNEL_LATE_MS = 30_000;
/** How often the table opens its own link through the internet, and how soon again after an answer that speaks against it. */
const LINK_MS = [60_000, 30_000];
/**
 * So many answers alike in a row, half a minute apart, and the link is given up: some two minutes when it is surely no more,
 * ten when Cloudflare only says that nothing is connected to it (cloudflared mends that by itself, with the same link).
 */
const LINK_TRIES = { gone: 5, down: 21 };
/** One link lives at least so long: the players are sent a new one by hand. */
const LINK_REST_MS = 15 * 60_000;
/** The header by which a table knows its own answer from another table's: a word of this start of the server. */
const START_HEADER = 'x-table-start';
const START = randomBytes(8).toString('hex');
/** What Cloudflare answers with for a tunnel nothing is connected to (its error 1033). */
const NOT_CONNECTED = 530;
/** What the link is known by: a small file any page may ask for (server/home-screen.ts `MANIFEST_PATH`). */
const LINK_PATH = '/app.webmanifest';

/**
 * Whether the players' link leads to this table: 'here'; 'gone' when its name is no more or another table answers there;
 * 'down' when Cloudflare says that nothing is connected to it; null when nothing can be told: no network here, a page of the
 * Wi-Fi or of a provider in between, an error on the way, the table itself between two scenes. `ask` and `resolve` are for tests.
 */
export async function linkLeadsHere(url, port, {
  ask = async (at) => {
    const r = await fetch(at, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    await r.body?.cancel().catch(() => {});
    return { status: r.status, mark: r.headers.get(START_HEADER) };
  },
  resolve = (name) => {
    const resolver = new Resolver({ timeout: 3000, tries: 1 });
    resolver.setServers(['1.1.1.1', '8.8.8.8']);
    return resolver.resolve4(name);
  },
} = {}) {
  const own = await ask(`http://127.0.0.1:${port}${LINK_PATH}`).catch(() => null);
  if (own?.status !== 200 || !own.mark) return null;
  // a network that knows no other name either says nothing about this one
  const alive = () => resolve('cloudflare.com').then(() => true, () => false);
  let there;
  try {
    there = await ask(`${url}${LINK_PATH}`);
  } catch {
    const none = await resolve(new URL(url).hostname).then(() => false, (e) => e?.code === 'ENOTFOUND');
    return none && await alive() ? 'gone' : null;
  }
  if (there.status === 200 && there.mark) return there.mark === own.mark ? 'here' : 'gone';
  return there.status === NOT_CONNECTED && await alive() ? 'down' : null;
}

/** How to get cloudflared, per platform, as README says. */
const CLOUDFLARED_HOW = {
  win32: 'winget install --id Cloudflare.cloudflared',
  darwin: 'brew install cloudflared',
  linux: 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/',
};

/** The command that installs cloudflared on this computer, or the address of the page that tells how. */
export const cloudflaredHow = (platform = process.platform) => CLOUDFLARED_HOW[platform] ?? CLOUDFLARED_HOW.linux;

/**
 * The players' link as the GM's page is told it (`PlayersLink`). `url`: what the tunnel gave, null without one; `site`:
 * the GM's own domain; `local`: this computer; `lan`: its addresses in the home network; `tunnelled`: a link through the
 * internet is on its way; `missing`: it was asked for, and there is no cloudflared to make it.
 */
export function playersLink(url, { site = null, local, host = null, dev = false, lan = [], tunnelled = false, missing = false, platform = process.platform }) {
  if (site) return { url: site, reach: 'web' };
  if (url) return { url, reach: 'web', ...(lan.length ? { home: lan[0] } : {}) };
  const how = missing ? { cloudflared: cloudflaredHow(platform) } : {};
  // a server told to listen on one address of the network is reached there
  if (!everywhere(host) && !dev && !loopback(host)) return { url: local, reach: 'home', ...how };
  if (dev || !everywhere(host)) return { url: null, reach: 'here' };
  const [nearby = null, ...others] = lan;
  return { url: nearby, reach: tunnelled ? 'soon' : nearby ? 'home' : 'offline', ...(others.length ? { others } : {}), ...how };
}

/**
 * Runs a Cloudflare quick tunnel to the port and hands every link it shows to `onLink` (null while there is none). When
 * cloudflared falls it is started again, with a new link: a quick tunnel never gets its old address back.
 * With no address after TUNNEL_LATE_MS the window says so once and names `home`, the link of the home network.
 * A link that stops leading here while cloudflared runs on (the computer slept, was long without a network) is given up
 * for a new one: what cloudflared says about it is not relied on, the table opens its own link now and then.
 * The other options are for tests: the program, how it is started, the DNS wait, the log and the waits.
 * @returns {{ stop(): void } | null} null without cloudflared
 */
export function startTunnel(port, onLink, { exe = findCloudflared(), run = spawn, dnsReady = waitForDns, log = say, retryMs = TUNNEL_RETRY_MS, lateMs = TUNNEL_LATE_MS, leadsHere = (url) => linkLeadsHere(url, port), linkMs = LINK_MS, linkTries = LINK_TRIES, linkRestMs = LINK_REST_MS, home = lanSites(port)[0] ?? null, platform = process.platform } = {}) {
  if (!exe) {
    log(`  Через интернет: cloudflared не найден, установите: ${cloudflaredHow(platform)}`);
    return null;
  }
  const [firstWait, longestWait] = retryMs;
  let wait = firstWait;
  let child = null;
  let current = null;
  let pending = null;
  let stopped = false;
  let timer = null;
  /** Runs from the first try of a tunnel without a link until a link comes, however often cloudflared falls meanwhile. */
  let late = null;
  /** The cloudflared whose link leads nowhere: it is being ended, and its close starts the next. */
  let givenUp = null;
  let watch = null;
  /** performance.now() of the last link given up. */
  let renewed = -Infinity;
  /** `said`, `times`: the answer against the link, and how often in a row; any other answer begins the count anew. */
  const watchLink = (kid, said = null, times = 0) => {
    clearTimeout(watch);
    watch = setTimeout(async () => {
      const leads = await leadsHere(current).catch(() => null);
      if (stopped || child !== kid || current === null) return;
      const against = leads === 'gone' || leads === 'down' ? leads : null;
      const now = against === null ? 0 : against === said ? times + 1 : 1;
      if (against === null || now < linkTries[against] || performance.now() - renewed < linkRestMs) return watchLink(kid, against, now);
      renewed = performance.now();
      log('  Ссылка для игроков больше не ведёт к этому столу: так бывает, когда компьютер спал или долго был без сети. Завожу новую.');
      givenUp = kid;
      current = pending = null;
      onLink(null);
      kid.kill();
    }, linkMs[times > 0 ? 1 : 0]);
    watch.unref?.();
  };
  const tellLate = () => {
    // an address that waits for the DNS is shown in a minute at the latest
    if (pending) {
      late = null;
      return;
    }
    log(`\n  Ссылки через интернет нет: за ${Math.round(lateMs / 1000)} с Cloudflare не дал адреса. Стол пробует дальше.`);
    if (home) log(`  Дома игроки заходят по ссылке ${home}`);
    log('  Что можно сделать: README.ru.md, раздел «Если что-то не так»\n');
  };
  const up = () => {
    late ??= setTimeout(tellLate, lateMs);
    log('  Через интернет: поднимаю туннель Cloudflare…');
    const kid = run(exe, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { windowsHide: true });
    child = kid;
    const scan = (chunk) => {
      if (givenUp === kid) return;
      const m = String(chunk).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (!m || m[0] === current || m[0] === pending) return;
      pending = m[0];
      log('  Туннель создан, жду, пока адрес появится в DNS…');
      dnsReady(new URL(pending).hostname).then((ok) => {
        if (stopped || child !== kid || pending !== m[0]) return;
        current = pending;
        wait = firstWait;
        clearTimeout(late);
        late = null;
        log(`\n  ▶ Ссылка для игроков: ${current}\n`);
        if (!ok) log('  (DNS ещё не подтвердил адрес — если ссылка не открывается, подождите минуту и обновите страницу)\n');
        onLink(current);
        watchLink(kid);
      });
    };
    kid.stdout.on('data', scan);
    kid.stderr.on('data', scan);
    // a program that cannot start says so here, and closes after it
    kid.on('error', (err) => log(`  Туннель не запустился: ${err?.message ?? err}`));
    kid.on('close', (code) => {
      if (child !== kid) return;
      child = null;
      pending = null;
      if (current) {
        current = null;
        onLink(null);
      }
      if (stopped) return;
      log(`  Туннель остановлен (код ${code}). Поднимаю снова через ${Math.round(wait / 1000)} с; ссылка для игроков будет новой.`);
      timer = setTimeout(up, wait);
      wait = Math.min(wait * 2, longestWait);
    });
  };
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(late);
    clearTimeout(watch);
    child?.kill();
    process.off('exit', stop);
  };
  process.on('exit', stop);
  up();
  return { stop };
}

/**
 * Reads the program of the table, some three hundred files, before a server starts: on a slow or busy disk that takes longer
 * than all the rest of a start, and the players of the scene before play on meanwhile (tools/next-server.mjs). A file
 * missing here is only read later, by the start itself.
 */
export async function readAhead() {
  for (const file of ['session.ts', 'scenes.ts', 'scene-data.ts', 'level.ts', 'place.ts', 'campaign-open.ts', 'campaign-restore.ts', 'campaign-archive.ts', 'portable-desk.ts', 'desk-http.ts', 'pictures.ts', 'storage.ts', 'kits.ts', 'home-screen.ts', 'new-version.ts', 'workshop-page.ts', '../tools/workshop-fresh.mjs', 'chronicle-files.ts', '../shared/source.ts', '../shared/lang/en.ts', '../shared/lang/checks-en.ts', '../engine/gm/lang/en.ts', 'lang/window-en.ts']) {
    await import(pathToFileURL(join(HERE, file)).href);
  }
  // whether the sockets keep their limits: tried on two links of its own, once per process (session.ts asks for the answer)
  await (await import(pathToFileURL(join(HERE, 'frames.ts')).href)).frameSelfCheck();
  // the lock of the campaign asks the system where it is
  await (await import(pathToFileURL(join(HERE, 'store', 'this-machine.ts')).href)).thisPlace();
}

/**
 * @param {{ scene: string, port?: number, host?: string | null, publicUrl?: string | null, tunnel?: boolean, dev?: boolean, campaignDir?: string, scenesDir?: string, distRoot?: string, stateDir?: string, keyFile?: string, carry?: object, party?: object[], notice?: string }} opts
 *   `host`: the address to listen on; by default every address, in dev mode this computer only.
 *   `publicUrl`: the site of the GM's own domain in front of this server (docs/reverse-proxy.md): it is the players'
 *   link, a GM page from it may open the GM's socket whatever Host the proxy passes, and an https site makes the GM's
 *   cookie Secure.
 *   `scenesDir`: the one folder scenes are looked for in; by default those of tools/paths.mjs `sceneFolders`.
 *   `carry`: the session the scene before was recording (server/chronicle.ts ChronicleCarry): recording goes on here.
 *   `party`: the players' figurines that come along from it (server/party.ts).
 *   `run`: the mark of that tools/run.mjs, for the lock of the campaign folder (server/store/lock.ts).
 *   `notice`: why tools/run.mjs brought the table back to this scene; every GM page that connects in the first
 *   NOTICE_MS is told; `good`: it is no trouble.
 *   `opened`: when tools/run.mjs put another campaign in place of the one before: the pages of that one load anew.
 * @returns {Promise<{ port: number, once(): string, close(): Promise<void> }>} `once`: an address that opens the GM's page a
 *   single time, within PASS_MS, for a browser started by a command line (tools/open-page.mjs): it holds no key
 */
export async function startServer({ scene, port = 3000, host = null, publicUrl = null, proxy = null, tunnel = false, tunnelAhead = false, tunnelMissing = false, dev = false, campaignDir = places().campaignDir, scenesDir, distRoot = join(ROOT, 'dist'), stateDir = places().stateDir, keyFile = places().keyFile, carry, party, notice, good = false, run, opened = '', onLang }) {
  // dev mode serves the GM layer's sources: never to the network (devAddressProblem)
  const devProblem = devAddressProblem({ dev, host, publicUrl });
  if (devProblem) throw new Error(devProblem);
  // an older Node would fail on the import of the table with no word why
  const tooOld = nodeVersionProblem();
  if (tooOld) throw new Error(tooOld);
  // the lock of the campaign waits for the answer of the system: asked for while the program is read
  void (await import(pathToFileURL(join(HERE, 'store', 'this-machine.ts')).href)).thisPlace();
  const { createTableServer } = await import(pathToFileURL(join(HERE, 'session.ts')).href);
  const { proxiesOf } = await import(pathToFileURL(join(HERE, 'rate.ts')).href);
  const { HOOKS } = await import(pathToFileURL(join(ROOT, 'shared', 'schema.ts')).href);
  const { openBackups } = await import(pathToFileURL(join(HERE, 'store', 'backups.ts')).href);
  const { gmOriginOk } = await import(pathToFileURL(join(HERE, 'session.ts')).href);
  const { openSceneData, PICTURE_PATH, wallsOf } = await import(pathToFileURL(join(HERE, 'scene-data.ts')).href);
  const { openLevelData } = await import(pathToFileURL(join(HERE, 'level.ts')).href);
  const { LEVEL_MODEL_PATH } = await import(pathToFileURL(join(ROOT, 'shared', 'level.ts')).href);
  const { IMAGE_RE } = await import(pathToFileURL(join(ROOT, 'shared', 'map2d.ts')).href);
  const GM_PICTURE_PATH = '/gm/api/scene/picture/';
  const { openOpener } = await import(pathToFileURL(join(HERE, 'campaign-open.ts')).href);
  const { takenIn } = await import(pathToFileURL(join(HERE, 'campaign-restore.ts')).href);
  const { archiveBytes, archiveList, ARCHIVE_MAX } = await import(pathToFileURL(join(HERE, 'campaign-archive.ts')).href);
  const { KIT, openScenes, SCENES_BODY_BYTES, WHY } = await import(pathToFileURL(join(HERE, 'scenes.ts')).href);
  const { firstLayout } = await import(pathToFileURL(join(HERE, 'place.ts')).href);
  const { openDesk } = await import(pathToFileURL(join(HERE, 'portable-desk.ts')).href);
  const { openDeskHttp } = await import(pathToFileURL(join(HERE, 'desk-http.ts')).href);
  const { attachmentHeader } = await import(pathToFileURL(join(ROOT, 'shared', 'file-name.ts')).href);
  const { PORTABLE_LIMITS } = await import(pathToFileURL(join(ROOT, 'shared', 'portable-assets.ts')).href);
  const { openPictures } = await import(pathToFileURL(join(HERE, 'pictures.ts')).href);
  const { openStorage } = await import(pathToFileURL(join(HERE, 'storage.ts')).href);
  const { giveAbilities, kitsState, takeKit } = await import(pathToFileURL(join(HERE, 'kits.ts')).href);
  const { iconFile, manifest, MANIFEST_PATH } = await import(pathToFileURL(join(HERE, 'home-screen.ts')).href);
  const { openNewVersion } = await import(pathToFileURL(join(HERE, 'new-version.ts')).href);
  const { isBuilt, openWorkshopPage, workshopHeaders, WORKSHOP_PATH } = await import(pathToFileURL(join(HERE, 'workshop-page.ts')).href);
  const { TABLE_WORKSHOP, workshopFresh } = await import(pathToFileURL(join(ROOT, 'tools', 'workshop-fresh.mjs')).href);
  const { SOURCE_URL } = await import(pathToFileURL(join(ROOT, 'shared', 'source.ts')).href);
  const { UPLOAD_CAPS } = await import(pathToFileURL(join(HERE, 'assets.ts')).href);
  const { distDir, findScene, listScenes, pageDir, sceneClash, sceneKind } = await import(pathToFileURL(join(ROOT, 'tools', 'config.mjs')).href);
  const { sceneBuildId, servedBuild, withBuildMeta } = await import(pathToFileURL(join(ROOT, 'tools', 'build-id.mjs')).href);

  const newVersion = openNewVersion({
    current: JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version ?? '',
    source: SOURCE_URL,
    how: existsSync('/.dockerenv') ? 'docker' : existsSync(join(ROOT, '.git')) ? 'git' : 'zip',
  });
  const log = openLog();
  if (notice) log.keep(notice);
  // the GM's scenes, and behind them the project's when his lie apart (`--data`)
  const folders = scenesDir ? [scenesDir] : sceneFolders();
  const [ownScenes] = folders;
  const clash = sceneClash(scene, folders);
  if (clash) throw new Error(clash);
  const { kind = null, folder = ownScenes } = findScene(scene, folders) ?? {};
  // a 2D scene and a level are data for their pages: read when they ask, so they need no build of their own
  const { inPlace, keepPrivate, privateFiles, refusesWrites } = await import(pathToFileURL(join(HERE, 'store', 'atomic.ts')).href);
  const KEY = loadKey(keyFile, keepPrivate);
  // new ones are written so (server/store/atomic.ts `modeOf`); those of a version before were made for everybody
  for (const file of privateFiles(campaignDir)) keepPrivate(file);
  conceal(KEY);
  let sceneChanged = () => {};
  let mapRead = () => {};
  const map2d = kind === '2d'
    ? openSceneData({ dir: join(folder, scene), id: scene, secret: KEY, log: (line) => log.write(line), changed: () => sceneChanged(), fresh: (page, players) => mapRead(page, players) })
    : null;
  const distGm = distDir(kind, scene, 'gm', distRoot);
  /** The build of the GM page served now. */
  const gmBuild = servedBuild(scene, { dev, gmDir: distGm });
  const level = kind === 'level'
    ? openLevelData({ dir: join(folder, scene), id: scene, build: gmBuild, log: (line) => log.write(line), changed: () => sceneChanged() })
    : null;
  if (level && await level.forGm() === null) throw new Error(`Сцена «${scene}» не открывается: ${level.problems()[0]?.issues[0]?.msg ?? ''}`);
  if (map2d && await map2d.read() === null) throw new Error(`Сцена «${scene}» не открывается: ${map2d.problems()[0]?.issues[0]?.msg ?? 'карта не читается'}`);

  const distPlayer = distDir(kind, scene, 'player', distRoot);
  /** The pages with the flat map raised (engine/map3d), at `/3d/` and `/gm/3d/`; a scene of code has none. */
  const raisedDir = (page) => {
    if (kind !== '2d') return null;
    const dir = distDir(kind, scene, page, distRoot);
    return dev || existsSync(join(dir, 'index.html')) || beingBuilt(dir) ? dir : null;
  };
  /** `rel`: the path under the page's own; without such a page its reader goes to the flat one, `home`. */
  const serveRaised = (req, res, path, search, home, page) => {
    const dir = raisedDir(page);
    const rel = path.slice(`${home}3d`.length);
    if (dir === null || rel === '') {
      res.writeHead(302, { Location: onward(dir === null ? home : `${home}3d/`, search) });
      return res.end();
    }
    const file = rel.slice(1) || 'index.html';
    if (dev) return serveDev(req, res, path, file === 'index.html' ? page : null);
    return sendFile(req, res, dir, file, table?.lang());
  };
  if (!dev && (!existsSync(join(distPlayer, 'index.html')) || !existsSync(join(distGm, 'index.html')))) {
    throw new Error(`Нет сборки сцены «${scene}». Сначала: node tools/build.mjs ${scene}`);
  }

  const site = publicUrl ? publicOrigin(publicUrl) : null;
  /** The browser is on https: the site is, or the tunnel or a proxy says so. Then a cookie with a key never goes over plain HTTP. */
  const overHttps = (req) => site?.startsWith('https:') === true || String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https';
  const keyBuf = Buffer.from(KEY);
  const keyMatches = (value) => {
    if (typeof value !== 'string') return false;
    const b = Buffer.from(value);
    return b.length === keyBuf.length && timingSafeEqual(b, keyBuf);
  };

  /** The passes given by `once`, each with the end of its time; one that was used is gone. */
  const passes = new Map();
  const passTaken = (value) => {
    const until = passes.get(value);
    passes.delete(value);
    return until !== undefined && Date.now() < until;
  };

  // ── HTTP ──────────────────────────────────────────────────────────────────
  /** Dev mode: pages are built on the fly from the sources. */
  let vite = null;
  let table = null;
  /** The process ends on an error, or on a stop: whatever follows while it goes is part of the same end. */
  let falling = false;
  let stopping = false;
  const devPage = async (req, res, page) => {
    try {
      // a 2D scene is played by the pages of the 2D client (tools/config.mjs pageDir), on the same addresses
      const dir = pageDir(scene, page, folders);
      let raw = readFileSync(join(ROOT, 'pages', dir, 'index.html'), 'utf8').replace('./main.ts', `/pages/${dir}/main.ts`);
      // the GM page carries the id of the sources it is served from: the sight geometry is taken only from this build
      if (page.startsWith('gm')) raw = withBuildMeta(raw, await sceneBuildId(scene));
      if (page) raw = withLang(raw, table?.lang() ?? 'ru');
      const html = await vite.transformIndexHtml(req.url ?? '/', raw);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(html);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(String(err?.stack ?? err));
    }
  };
  const serveDev = (req, res, path, page) => {
    if (page) return devPage(req, res, page);
    // the campaign files and the server's own folder are data, never sources: nobody gets them through Vite
    if (privateDevPath(path)) return notFound(res);
    // GM sources are served only with the GM key, like the built GM page, whether asked for directly or through Vite's
    // absolute-file routes (/@fs/, /@id/)
    if (gmDevPath(path) && !keyMatches(cookieKey(req.headers.cookie))) return notFound(res);
    vite.middlewares(req, res, () => notFound(res));
  };

  const { listSessions, readSession } = await import(pathToFileURL(join(HERE, 'chronicle-files.ts')).href);
  const canSwitch = typeof process.send === 'function';
  // tools/run.mjs builds a scene on request (`prepare`, answered by `prepared` with an error text or none); a parent that
  // does not say it can (DND3D_PREPARE) and dev mode, which builds nothing, switch at once as before
  const builds = new Map();
  let buildSeq = 0;
  /** @returns {Promise<string | null>} why the scene cannot be played, or null */
  const buildBeforeSwitch = (to, trip) => {
    if (dev || process.env.DND3D_PREPARE !== '1') return Promise.resolve(null);
    return new Promise((resolve) => {
      const id = ++buildSeq;
      // a build that hangs, or an answer that never comes, must not hold «Переход уже идёт» for the rest of the evening
      const waitMs = Number(process.env.DND3D_PREPARE_MS) || PREPARE_MS;
      const timer = setTimeout(() => {
        giveUp();
        answer(`сервер не дождался конца сборки за ${Math.round(waitMs / 1000)} с`);
      }, waitMs);
      timer.unref?.();
      const answer = (error) => {
        if (!builds.has(id)) return;
        builds.delete(id);
        clearTimeout(timer);
        resolve(error);
      };
      const giveUp = () => {
        if (builds.has(id) && process.connected) process.send({ drop: id }, () => {});
      };
      builds.set(id, { answer, page: (n, of) => trip.page(n, of) });
      // the GM stays: the build is given up, and the table does not wait for its end
      trip.signal.addEventListener('abort', () => {
        // said after the answer too: the next server waits for its scene by then (tools/next-server.mjs)
        if (process.connected) process.send({ drop: id }, () => {});
        answer(null);
      }, { once: true });
      // a channel to tools/run.mjs that is gone fails here, not with a throw
      process.send({ prepare: to, id }, (err) => {
        if (err) answer(`нет связи с tools/run.mjs: ${err.message}`);
      });
    });
  };
  const scenes = openScenes({
    scenesDir: ownScenes,
    kitDir: folders[1],
    campaignDir,
    tmpDir: join(campaignDir, '.runtime', 'tmp'),
    backups: openBackups(join(campaignDir, 'backups'), Date.now),
    current: scene,
    data: map2d,
    level,
    list: () => listScenes(folders),
    kind: (id) => sceneKind(id, folders),
    settle: () => table.flushSync(),
    fit: (fit) => table.fitMap(fit),
    floorTaken: (id) => table.floorTaken(id),
    resizing: (run) => table.resizing(run),
    // of a flat map the players heard as it was read, if anything of theirs is in it
    saved: (players = false) => table.sceneSaved(players),
    spent: (id) => pictures.spent(id),
    canSwitch,
    refuses: () => refusesWrites(campaignDir),
    stuck: () => table.stuck(),
    prepare: buildBeforeSwitch,
    going: (now) => table.io.to('gm').emit('scene:going', now),
    levelsBuilt: () => dev || existsSync(join(distDir('level', '', 'gm', distRoot), 'index.html')),
    leave(to, title, party) {
      say(`\nПереход на сцену «${to}»: сохраняю «${scene}»…`);
      // the pages draw a curtain in place of the line about a lost link (engine/net/scene-curtain.ts)
      table.leaving(title);
      setTimeout(() => {
        // a session being recorded goes on in the next scene: its last line here says where the GM went
        let recorded = false;
        try {
          recorded = table.playSession.leave(to, title);
        } catch (e) {
          log.write(`Запись сессии не передана новой сцене: ${e?.message ?? e}`);
        }
        table.close().catch(() => {}).finally(() => {
          // taken after close: the pages that drop on the way out still write into this scene's file
          const carry = table.playSession.carried();
          if (recorded && !carry) log.write(`Запись сессии на сцене «${to}» сама не продолжится: начните её снова.`);
          process.send({ switchTo: to, carry, party: party ? table.party() : [] }, () => process.exit(SWITCH_EXIT));
        });
      }, 100);
    },
    log: (line) => log.write(line),
  });
  const scenesOf = (kinds, where = folders) => listScenes(where).filter((id) => kinds.includes(sceneKind(id, where)));
  /** «Скачать кампанию», sent as it is read: a campaign may be bigger than the memory. `check`: only its size, or why not. */
  async function campaignArchive(res, check) {
    const leaving = scenes.leaving();
    if (leaving) return sendJson(res, 409, { error: leaving });
    // an archive without the campaign in it looks like a saved evening
    const noFolder = () => {
      try {
        inPlace(campaignDir);
        return false;
      } catch {
        return true;
      }
    };
    const lost = () => sendJson(res, 409, { error: 'Папки кампании нет на прежнем месте: архив вышел бы без персонажей и сцен. Верните папку или подключите её диск, не останавливайте стол и нажмите ещё раз.' });
    if (noFolder()) return lost();
    table.flushSync();
    const files = await archiveList({ campaignDir, stateDir, scenes: scenesOf(['2d', 'level']).filter((id) => !KIT.has(id)).map((id) => ({ id, dir: scenes.dirOf(id) })), record: kitPlaces.record });
    if (noFolder()) return lost();
    const bytes = files.reduce((n, f) => n + f.size, 0);
    if (bytes > ARCHIVE_MAX) return sendJson(res, 413, { error: 'Кампания больше 4 ГБ: одним архивом её не собрать. Скопируйте папку campaign.' });
    if (check) return sendJson(res, 200, { files: files.length, bytes });
    res.writeHead(200, {
      'Content-Type': 'application/zip', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `attachment; filename="campaign-${new Date().toISOString().slice(0, 10)}.zip"`,
    });
    await pipeline(Readable.from(archiveBytes(files, () => inPlace(campaignDir))), res);
  }
  /** «Открыть кампанию из архива»: checked here, put in its place by tools/run.mjs between this server and the next. */
  const opener = openOpener({
    base: dirname(campaignDir), campaignDir, scenesDir: ownScenes, stateDir,
    taken: takenIn(ownScenes, folders.at(-1)),
    restarts: canSwitch,
    leaving: scenes.leaving,
    async restart() {
      const no = await scenes.depart();
      if (no !== null) return no;
      say('\nОткрываю кампанию из архива: сохраняю нынешнюю…');
      table.leaving('', true);
      // after the answer to the page that asked
      setTimeout(() => {
        table.close().catch(() => {}).finally(() => process.send({ switchTo: scene, open: true }, () => process.exit(SWITCH_EXIT)));
      }, 100);
      return null;
    },
    log: (line) => log.write(line),
  });
  async function openApi(req, res, path) {
    const answer = await opener.handle(req, path.slice('/gm/api/campaign/open'.length).replace(/^\//, ''));
    if (res.destroyed) return;
    if (answer) sendJson(res, answer.code, answer.body);
    else notFound(res);
  }
  /** The folder to copy, and to look for the campaign in: the whole data folder, or the campaign inside the project. */
  function campaignPlace() {
    const data = campaignDir === places().campaignDir ? dataDir() : null;
    return { folder: data ?? campaignDir, apart: data !== null };
  }
  /** «Наборы»: the content kits beside the table (server/kits.ts), and taking one into the campaign. */
  const kitPlaces = {
    campaign: campaignDir,
    base: resolve(KIT_DIR) === resolve(campaignDir) ? null : KIT_DIR,
    kits: KITS,
    examples: [...KIT].map((id) => join(ROOT, 'scenes', id)),
    record: campaignDir === places().campaignDir ? places().starterFile : join(dirname(campaignDir), 'starter.json'),
  };
  async function kitsApi(req, res, path) {
    if (path === '/gm/api/kits' && req.method === 'GET') return sendJson(res, 200, kitsState(kitPlaces));
    const some = path === '/gm/api/kits/abilities';
    if ((path !== '/gm/api/kits/take' && !some) || req.method !== 'POST') return notFound(res);
    const body = await readJson(req, 1000);
    const id = typeof body?.id === 'string' ? body.id : '';
    const asked = Array.isArray(body?.abilities) ? body.abilities.filter((x) => typeof x === 'string') : [];
    const r = some ? giveAbilities(kitPlaces, id, asked) : takeKit(kitPlaces, id, body?.instead === true);
    if (!r.ok) {
      if (r.why) log.write(`Набор «${id}» не записан: ${r.why}`);
      return sendJson(res, r.why ? 500 : 409, { error: r.error });
    }
    const { files, ...counts } = r;
    table.filesGiven(files);
    if (some) {
      if (files.length > 0) log.write(`Из набора «${id}» взяты способности: ${files.length}`);
      return sendJson(res, 200, counts);
    }
    log.write(`Набор «${id}»: способностей и вещей новых ${r.added}, обновлено ${r.updated}, убрано стартовых ${r.removed}`);
    const abilities = files.filter((f) => f.startsWith('abilities/')).map((f) => f.slice('abilities/'.length, -'.json'.length));
    sendJson(res, 200, { ...counts, given: abilities, ...kitsState(kitPlaces) });
  }
  /** «Прежняя расстановка» of the scene on the table. */
  async function layoutsApi(req, res, path) {
    if (path === '/gm/api/layouts' && req.method === 'GET') return sendJson(res, 200, { versions: await table.layouts.list() });
    if (path !== '/gm/api/layouts/restore' || req.method !== 'POST') return notFound(res);
    const body = await readJson(req, 1000);
    // not while the files of the scenes are changed, and never on a table that is going to another scene
    const refusal = await scenes.inTurn(async () => scenes.leaving()
      ?? (await table.layouts.restore(body?.at) ? null : 'Этой расстановки больше нет среди резервных копий. Откройте список ещё раз.'));
    if (refusal) return sendJson(res, 409, { error: refusal });
    log.write('Возвращена прежняя расстановка сцены');
    sendJson(res, 200, { ok: true });
  }
  const pictures = openPictures({
    campaignDir,
    scenesDir: ownScenes,
    kitDir: folders[1],
    stateDir,
    scenes: () => scenesOf(['2d'], ownScenes),
    shelf: scenes,
    assets: () => table.assets.list(),
    drop: (ids, to) => table.assets.drop(ids, to),
    take: (file, { name, by }) => table.assets.ingest(file, { name, by, caps: { ...UPLOAD_CAPS.inbox, image: UPLOAD_CAPS.gm.image, side: UPLOAD_CAPS.gm.side }, move: true }),
    settle: () => table.flushSync(),
    clock: Date.now,
    log: (line) => log.write(line),
  });
  const storage = openStorage({
    campaignDir,
    pictures,
    shelf: scenes,
    assets: () => table.assets.list(),
    recording: () => table.recording(),
    clock: Date.now,
    log: (line) => log.write(line),
  });
  const deskHttp = openDeskHttp({
    desk: openDesk({ campaignDir, hooks: HOOKS, backups: openBackups(join(campaignDir, 'backups'), Date.now) }),
    settle: () => table.flushSync(),
    log: (line) => log.write(line),
  });
  const workshopDir = join(distRoot, basename(TABLE_WORKSHOP));
  const askWorkshop = openWorkshopPage({
    fresh: () => workshopFresh(workshopDir),
    async build() {
      const { buildApart } = await import(pathToFileURL(join(ROOT, 'tools', 'build-apart.mjs')).href);
      const { error } = await buildApart('--table', { script: join(ROOT, 'tools', 'build-workshop.mjs') });
      if (error) log.write(`Мастерская не собралась: ${error}`);
      return error;
    },
  });
  /** The character workshop: `rel`, a file of its page. */
  async function workshop(req, res, rel, search) {
    const headers = workshopHeaders([req.headers.host, site === null ? undefined : new URL(site).host]);
    if (rel !== 'index.html') return await isBuilt(workshopDir, rel) ? sendFile(req, res, workshopDir, rel, 'ru', headers) : notFound(res, headers);
    const lang = table?.lang() ?? 'ru';
    const answer = await askWorkshop(lang, search);
    if (answer.page) return sendFile(req, res, workshopDir, rel, lang, headers);
    res.writeHead(200, answer.headers);
    res.end(answer.html);
  }
  /** «Архивы мастерской»: an archive comes and goes as bytes, everything else as JSON. */
  async function deskApi(req, res, path, query) {
    const body = req.method === 'POST' ? await readBody(req, PORTABLE_LIMITS.file) : null;
    if (body === undefined) return sendJson(res, 413, { error: `Архив больше ${PORTABLE_LIMITS.file / 1048576} МБ: сервер такой не принимает.` });
    const answer = await deskHttp.handle(req.method, path.slice('/gm/api/workshop/'.length), query, body);
    if (!answer) return notFound(res);
    if (!('file' in answer)) return sendJson(res, answer.code, answer.body);
    res.writeHead(200, {
      'Content-Type': 'application/zip', 'Content-Length': answer.file.bytes.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      // the plain name for a client that reads no other; the name of the character for every browser of today
      'Content-Disposition': attachmentHeader(answer.file.name, answer.file.title),
    });
    res.end(answer.file.bytes);
  }
  /** «Новая сцена из файла GLB»: the file is the body, its name, the title of the scene and what the GM's browser found in it are in headers. */
  async function levelApi(req, res) {
    const said = (name) => {
      try { return decodeURIComponent(String(req.headers[name] ?? '')); } catch { return ''; }
    };
    let guess;
    try { guess = JSON.parse(said('x-level-said')); } catch { /* the level is made without it */ }
    const answer = await scenes.createLevel(req, { title: said('x-scene-title'), source: said('x-file-name'), guess });
    if (!res.destroyed) sendJson(res, answer.code, answer.body);
  }
  async function scenesApi(req, res, path) {
    const body = req.method === 'POST' ? await readJson(req, SCENES_BODY_BYTES) : null;
    if (body === undefined) return sendJson(res, 413, { error: 'Слишком много текста: сократите описания мест.' });
    let answer;
    try {
      answer = path.startsWith('/gm/api/storage') ? await storage.handle(req.method, path)
        : path.startsWith('/gm/api/pictures') ? await pictures.handle(req.method, path, body) : await scenes.handle(req.method, path, body);
    } catch (e) {
      log.write(`${path}: ${e?.stack ?? e}`);
      answer = { code: 500, body: { error: `Не получилось. ${WHY}` } };
    }
    if (!answer) return notFound(res);
    sendJson(res, answer.code, answer.body);
    answer.after?.();
  }

  /** The page a television opens by hand and what it asks (server/tv-enter.mjs, server/tv-door.ts). */
  async function tvEnter(req, res) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      res.writeHead(200, TV_HEADERS);
      return res.end(req.method === 'HEAD' ? undefined : tvPage(table?.lang() ?? 'ru'));
    }
    if (req.method !== 'POST' || !table) return notFound(res);
    const answer = table.tvAsk(req, await readJson(req, 1000));
    return answer === null ? notFound(res) : sendJson(res, answer.code, answer.body);
  }

  /** The page of the GM's link and the key it sends (server/gm-enter.mjs). */
  async function gmEnter(req, res) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      res.writeHead(200, ENTER_HEADERS);
      return res.end(req.method === 'HEAD' ? undefined : enterPage(table?.lang() ?? 'ru'));
    }
    const { origin, host: at } = req.headers;
    if (req.method !== 'POST' || typeof origin !== 'string' || !gmOriginOk(origin, at, site ?? undefined)) return notFound(res);
    const body = await readJson(req, 1000);
    if (!keyMatches(body?.key)) return sendJson(res, 403, { error: 'key' });
    res.setHeader('Set-Cookie', gmCookie(KEY, overHttps(req)));
    return sendJson(res, 200, { ok: true });
  }

  const server = http.createServer((req, res) => {
    // '//', '//:0' or an absolute form with a broken host: anyone can send them, so they are answered, not thrown
    let url;
    try {
      url = new URL(req.url ?? '/', 'http://local');
    } catch {
      return badRequest(res);
    }
    let path;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return notFound(res);
    }
    // uploads come as POST, pictures and models as GET; both before the page routes and before Vite
    // engine/net/scene-follow.ts
    if (opened && path.endsWith('/scene.json')) res.setHeader('X-Campaign', opened);
    if (path === '/scene.json' && req.method === 'GET') {
      // to a page that keeps a personal link: the table looks at none, so it is to say who plays (engine/net/player-link.ts)
      if (table?.admits({}) === true) res.setHeader('X-Entry', 'names');
      const data = level ?? map2d;
      if (!data) return sendJson(res, 200, { id: scene });
      return void data.forPlayers().then((page) => sendJson(res, 200, { id: scene, rev: page?.rev })).catch(() => notFound(res));
    }
    // the map of a 2D scene or the level: the page's data and its one picture or model, never another file of the folder
    // (the GM's notes)
    if (path.startsWith('/scene/')) {
      if (!(level ?? map2d) || req.method !== 'GET') return notFound(res);
      // with personal links given, the map is for those who hold one; the page shows its key once, with the map
      const key = req.headers['x-player-key'];
      const byKey = typeof key === 'string' && table?.admits({ key }) === true;
      if (!byKey && !table?.admits({ passHex: cookieOf(req.headers.cookie, PASS) }) && !keyMatches(cookieKey(req.headers.cookie))) {
        return sendJson(res, 403, { error: 'key' });
      }
      if (byKey) res.setHeader('Set-Cookie', passCookie(key, overHttps(req)));
      if (level) {
        return void level.forPlayers().then((page) => {
          if (path === '/scene/level.json') return page ? sendJson(res, 200, page) : notFound(res);
          const file = path.startsWith(LEVEL_MODEL_PATH) ? level.model(path.slice(LEVEL_MODEL_PATH.length)) : null;
          return file === null ? notFound(res) : sendPicture(res, file);
        }).catch(() => notFound(res));
      }
      return void map2d.forPlayers().then((page) => {
        if (path === '/scene/map.json') return page ? sendJson(res, 200, page) : notFound(res);
        const file = path.startsWith(PICTURE_PATH) ? map2d.picture(path.slice(PICTURE_PATH.length), url.searchParams.get('v')) : null;
        return file === null ? notFound(res) : sendPicture(res, file);
      }).catch(() => notFound(res));
    }
    // the same two for the GM's page, with the places he keeps to himself and the names in the file of a level
    if (path === '/gm/api/scene.json' || path === '/gm/api/scene/map.json' || path === '/gm/api/scene/level.json') {
      if (req.method !== 'GET' || !keyMatches(cookieKey(req.headers.cookie))) return notFound(res);
      // a page of a flat map asks it of the scene of code the table went to: another id takes it there
      const data = path === '/gm/api/scene/map.json' ? map2d : path === '/gm/api/scene/level.json' ? level : level ?? map2d;
      if (!data) return path === '/gm/api/scene.json' ? sendJson(res, 200, { id: scene }) : notFound(res);
      return void (level ? level.forGm() : map2d.read()).then((page) => {
        if (path === '/gm/api/scene.json') return sendJson(res, 200, { id: scene, rev: page?.rev });
        return page ? sendJson(res, 200, page) : notFound(res);
      }).catch(() => notFound(res));
    }
    // a picture the map had before, for «Прежние версии» of its settings
    if (path.startsWith(GM_PICTURE_PATH)) {
      const name = path.slice(GM_PICTURE_PATH.length);
      if (!map2d || req.method !== 'GET' || !keyMatches(cookieKey(req.headers.cookie)) || !IMAGE_RE.test(name)) return notFound(res);
      return void sendPicture(res, join(folder, scene, name), 'no-store');
    }
    if (/^\/gm\/api\/(scenes|storage|pictures|workshop|layouts|campaign|kits)(\/|$)/.test(path)) {
      if (!keyMatches(cookieKey(req.headers.cookie))) return notFound(res);
      // a page of another site cannot change the scenes with the GM's cookie
      const { origin, host: at } = req.headers;
      if (req.method !== 'GET' && (typeof origin !== 'string' || !gmOriginOk(origin, at, site ?? undefined))) return notFound(res);
      if (path === '/gm/api/scenes/level' && req.method === 'POST') return void levelApi(req, res).catch(() => res.destroy());
      if (path.startsWith('/gm/api/workshop')) return void deskApi(req, res, path, url.searchParams);
      const picture = req.method === 'GET' ? pictures.file(path) : null;
      if (picture) return void sendPicture(res, picture, 'no-store');
      if (/^\/gm\/api\/(scenes|storage|pictures)/.test(path)) return void scenesApi(req, res, path);
      const job = path.startsWith('/gm/api/layouts') ? layoutsApi(req, res, path)
        : path.startsWith('/gm/api/kits') ? kitsApi(req, res, path)
        : /^\/gm\/api\/campaign\/open(\/|$)/.test(path) ? openApi(req, res, path)
        : req.method === 'GET' && path === '/gm/api/campaign' && url.searchParams.has('where') ? sendJson(res, 200, campaignPlace())
        : req.method === 'GET' && path === '/gm/api/campaign' ? campaignArchive(res, url.searchParams.has('check')) : notFound(res);
      return void Promise.resolve(job).catch((e) => {
        log.write(`${path}: ${e?.message ?? e}`);
        if (res.headersSent) res.destroy();
        else sendJson(res, 500, { error: `Не получилось. ${WHY}` });
      });
    }
    if (path === '/gm/api/log') {
      if (req.method !== 'GET' || !keyMatches(cookieKey(req.headers.cookie))) return notFound(res);
      return sendJson(res, 200, { lines: log.lines() });
    }
    // «Вышла новая версия» of «Настройки»
    if (path === '/gm/api/version') {
      if (req.method !== 'GET' || !keyMatches(cookieKey(req.headers.cookie))) return notFound(res);
      return void newVersion().then((v) => sendJson(res, 200, v));
    }
    // the recorded sessions, read only, for the GM's replay page
    if (path === '/gm/api/chronicle' || path.startsWith('/gm/api/chronicle/')) {
      if (req.method !== 'GET' || !keyMatches(cookieKey(req.headers.cookie))) return notFound(res);
      const dir = join(campaignDir, 'chronicle');
      const read = path === '/gm/api/chronicle' ? listSessions(dir).then((sessions) => ({ sessions })) : readSession(dir, path.slice('/gm/api/chronicle/'.length));
      return void read.then((found) => (found ? sendJson(res, 200, found) : notFound(res))).catch((e) => {
        log.write(`Записи сессий не прочитаны: ${e?.message ?? e}`);
        sendJson(res, 500, { error: `Не получилось. ${WHY}` });
      });
    }
    if (isTvEnter(path)) return void tvEnter(req, res).catch(() => res.destroy());
    if (path === GM_ENTER) return void gmEnter(req, res).catch(() => res.destroy());
    if (table?.http(req, res, path)) return;
    if (req.method !== 'GET' && req.method !== 'HEAD') return notFound(res);
    if (path === MANIFEST_PATH) {
      res.writeHead(200, { 'Content-Type': TYPES['.webmanifest'], [START_HEADER]: START, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      return void res.end(manifest(table?.lang() ?? 'ru'));
    }
    const icon = iconFile(ROOT, path);
    if (icon) return void sendPicture(res, icon, 'public, max-age=86400');

    if (path === '/gm' || path.startsWith('/gm/')) {
      // The key in a link of an older table (now it is `gmLink`) becomes a cookie, then the address bar is cleaned; that
      // address stays in the browser's history and the logs on the way, so the page tells the GM to take the new link
      const fromQuery = url.searchParams.get('key');
      const old = keyMatches(fromQuery);
      if (old || (req.method === 'GET' && passTaken(url.searchParams.get('once')))) {
        res.writeHead(302, {
          'Set-Cookie': gmCookie(KEY, overHttps(req)),
          Location: onward('/gm/', url.search, old ? OLD_LINK : null),
        });
        return res.end();
      }
      if (!keyMatches(cookieKey(req.headers.cookie))) return notFound(res);
      if (path === '/gm') {
        res.writeHead(302, { Location: onward('/gm/', url.search) });
        return res.end();
      }
      if (path === '/gm/workshop') {
        res.writeHead(302, { Location: onward(WORKSHOP_PATH, url.search) });
        return res.end();
      }
      if (path.startsWith(WORKSHOP_PATH)) return void workshop(req, res, path.slice(WORKSHOP_PATH.length) || 'index.html', url.searchParams).catch(() => res.destroy());
      if (path === '/gm/3d' || path.startsWith('/gm/3d/')) return serveRaised(req, res, path, url.search, '/gm/', 'gm3d');
      const rel = path.slice('/gm/'.length) || 'index.html';
      if (dev) return serveDev(req, res, path, rel === 'index.html' ? 'gm' : null);
      return sendFile(req, res, distGm, rel, table?.lang());
    }

    if (path === '/3d' || path.startsWith('/3d/')) return serveRaised(req, res, path, url.search, '/', 'player3d');
    if (dev) return serveDev(req, res, path, path === '/' || path === '/index.html' ? 'player' : null);
    return sendFile(req, res, distPlayer, path === '/' ? 'index.html' : path.slice(1), table?.lang());
  });

  if (dev) {
    const { createServer } = await import(pathToFileURL(join(ROOT, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href);
    const { viteConfig } = await import(pathToFileURL(join(ROOT, 'tools', 'config.mjs')).href);
    const cfg = viteConfig(scene, { dev: true });
    vite = await createServer({
      ...cfg,
      appType: 'custom',
      server: { ...cfg.server, middlewareMode: true, hmr: { server } },
    });
  } else {
    // nobody answers a WebSocket of another address, and unlike a request it has no time limit: anyone could leave any
    // number of them open (in the development mode Vite has one of its own there: session.ts `destroyUpgrade`)
    server.on('upgrade', (req, socket) => {
      if (req.url?.startsWith('/socket.io/')) return;
      socket.on('error', () => {});
      socket.destroy();
    });
  }

  // ── The table ─────────────────────────────────────────────────────────────
  const page2d = await map2d?.read() ?? null;
  if (kind === '2d' && KIT.has(scene)) await firstLayout({ scene, scenesDir: folder, dir: campaignDir, hooks: HOOKS, log: (line) => log.write(line) });
  table = await createTableServer({
    server,
    scene,
    campaignDir,
    stateDir,
    sceneTitle: scenes.title(scene),
    titleOf: (id) => (listScenes(folders).includes(id) ? scenes.title(id) : null),
    // the 3D pages draw no fog drawn by hand, the server warns the GM of one there
    sceneKind: kind === '2d' ? '2d' : '3d',
    sceneProblems: (level ?? map2d)?.problems,
    entrance: level?.entrance,
    map: page2d ? wallsOf(page2d) : undefined,
    carry: carry ?? undefined,
    party,
    port,
    host: host || undefined,
    run,
    lost() {
      falling = true;
      stopping = true;
      setTimeout(() => process.exit(LOST_EXIT), LOST_WAIT_MS);
    },
    publicOrigin: site ?? undefined,
    proxies: proxiesOf(proxy ?? ''),
    cloudflare: tunnelAhead || (tunnel && !dev && !site),
    hooks: HOOKS,
    isGmCookie: (header) => keyMatches(cookieKey(header)),
    log: (line) => log.write(line),
    onLang,
    sightBuild: level ? level.sightBuild : gmBuild,
    // production reads the built page's id again now and then, so a rebuild while running stops the old geometry
    // serving at once; dev mode hashes the sources on each GM check instead (a reload follows every edit)
    sightBuildEvery: dev ? undefined : 15_000,
  });

  // the campaign is this server's own now
  scenes.sweep();
  sceneChanged = () => table.problemsChanged();
  mapRead = (page, players) => {
    table.mapRead(wallsOf(page));
    // a map edited by hand: one page asked and the file was read anew, the others hear of it at once
    table.sceneSaved(players);
  };
  // a map half changed by a run that was killed is put back by the table: read before that, it is read anew
  if (map2d) await map2d.read();

  // a page of the GM may come in the middle of a change of scene, or come back to a table that stayed after all
  table.io.on('connection', (socket) => {
    if (socket.rooms.has('gm')) socket.emit('scene:going', scenes.going());
  });
  if (notice) {
    // after the table's own handler: a GM socket is in the room 'gm' and has its snapshot
    const until = Date.now() + NOTICE_MS;
    table.io.on('connection', (socket) => {
      if (Date.now() < until && socket.rooms.has('gm')) socket.emit('notice', { level: good ? 'info' : 'error', code: 'internal', text: notice });
    });
  }

  const { crashLog } = places();
  // An error nobody caught leaves the server in a state nobody knows, and one in a timer comes again at every tick: the
  // table is written and the process ends. tools/run.mjs starts it again (the tunnel and its link live there), the
  // pages connect anew by themselves, and the GM's page is told why (`fell` of server/came-back.mjs).
  const survive = (kind) => (err) => {
    // the first error ends the server; whatever follows while it goes is part of the same fall
    if (falling) return;
    falling = true;
    const text = err instanceof Error && err.stack ? err.stack : String(err);
    const why = oneLine(err instanceof Error ? err.message : String(err));
    log.keep(`Сбой на сервере (${kind}): ${text}`);
    try {
      table.flushSync();
    } catch {
      /* the log below still says what happened */
    }
    try {
      keepCrash(crashLog, `${new Date().toISOString()} ${kind}: ${text}\n`);
    } catch {
      /* nowhere to write: the console has it */
    }
    // a throw inside this handler would end the process at once: a closed console or a broken channel stays quiet
    try {
      complain(`Сбой на сервере (${kind}): ${why}. Стол записан, сервер перезапускается. Подробности в ${crashLog}`);
    } catch {
      /* the crash log has it */
    }
    const go = () => process.exit(FALL_EXIT);
    try {
      if (process.connected) {
        process.send({ fell: why }, go);
        setTimeout(go, 2_000).unref();
        return;
      }
    } catch {
      /* the channel is gone */
    }
    go();
  };
  process.on('uncaughtException', survive('uncaughtException'));
  process.on('unhandledRejection', survive('unhandledRejection'));

  // Dev mode listens on this computer only (a loopback --host at most, devAddressProblem): its sources include the GM layer
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host || (dev ? '127.0.0.1' : '0.0.0.0'), resolve);
  });
  // behind the GM's own domain the players' link is that site; a tunnel's link is not wanted then
  // a named address other than this computer's or every one: the pages are reached there, not on localhost
  const everyAddress = everywhere(host);
  /** The link of the tunnel as it was told last. */
  let webLink = null;
  const home = watchLan(() => (!dev && !site && everyAddress ? lanSites(port) : []), {
    changed: () => showLink(webLink),
    moved: (to) => say(`\n  Адрес компьютера в сети сменился. Игроки в домашней сети: ${to}\n`),
    everyMs: !dev && !site && everyAddress ? LAN_MS : 0,
  });
  const lan = home.sites();
  /** Whether a tunnel is on its way (or coming back): its link takes the place of the home network's. */
  let tunnelled = tunnelAhead;
  /** The link through the internet was asked for, and this computer has no cloudflared: the console tells how to get it. */
  let missing = tunnelMissing;
  const showLink = (url) => {
    webLink = url;
    table.setLink(playersLink(url, { site, local, host, dev, lan: home.sites(), tunnelled, missing }));
  };

  // Ctrl+C, a kill, or closing the console window (SIGHUP on Windows): write everything, then go
  /** When tools/run.mjs asked for the stop; cleared once the console's own copy of that Ctrl+C has come. */
  let askedAt = null;
  const stop = (signal) => {
    const action = stopAction({ stopping, signal, askedAt, now: Date.now() });
    if (action === 'ignore') {
      if (signal) askedAt = null;
      return;
    }
    if (action === 'force') {
      table.closeSync();
      process.exit(0);
    }
    stopping = true;
    say('\nОстанавливаю сервер и сохраняю всё…');
    table.close().finally(() => {
      if (table.unsaved()) {
        complain(`\n  Последние изменения стола не сохранены: ${refusesWrites(campaignDir) ?? 'файл не записался'}.`);
        complain('  Освободите место или верните диск, потом запускайте стол: он будет таким, каким успел записаться.\n');
      }
      process.exit(0);
    });
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop(true));
  process.on('exit', () => table.closeSync());

  say(dev ? `\nСцена «${scene}» запущена в режиме разработки: страницы обновляются при сохранении файлов.` : `\nСцена «${scenes.title(scene)}» запущена.`);
  const local = localSite(port, host);
  say(`  Ведущий, никому не давать: ${gmLink(site ?? local, KEY)}`);
  if (site) say(`  Игроки: ${site}`);
  else say(`  Игроки на этом компьютере: ${local}`);
  if (dev) {
    say(`  Для игры по сети запускайте ${launcher('start')}: в режиме разработки сцена открыта только на этом компьютере.`);
  }
  for (const u of lan) say(`  Игроки в домашней сети: ${u}`);
  if (lan.length) say('  Дома ссылка не открывается? Разрешите Node.js в брандмауэре этого компьютера для частных сетей.');
  for (const line of table.report()) say(`  ${line}`);
  if (scenes.kit(scene)) say('\n  Своя карта: по ссылке ведущего — консоль (клавиша G) → «Сцены» → «Новая сцена из картинки».');
  if (tunnel && !dev && !site) {
    tunnelled = startTunnel(port, showLink) !== null;
    missing = !tunnelled;
  }
  showLink(null);
  // under tools/run.mjs the tunnel lives in the parent, which outlives a change of scene, and hands its link down
  if (canSwitch) {
    process.on('message', (m) => {
      if (!m || typeof m !== 'object') return;
      if ('link' in m) showLink(m.link);
      // the answer of tools/run.mjs to buildBeforeSwitch
      if (typeof m.prepared === 'string' && builds.has(m.id)) {
        builds.get(m.id).answer(typeof m.error === 'string' && m.error ? m.error : null);
      }
      if ('building' in m) builds.get(m.building)?.page(m.page, m.of);
      // tools/run.mjs asks this way, since a kill on Windows would end the process before it saves; the console's own
      // signal may have started the stop already
      if (m.stop === true && !stopping) {
        askedAt = Date.now();
        stop(false);
      }
    });
    // tools/run.mjs was killed: nobody is left to stop this server, and it would hold the port and the campaign for good.
    // Windows ends it together with its parent, and this never comes. A closed terminal sends its signal as well: that one
    // must not cut the save short
    const orphaned = () => {
      askedAt = Date.now();
      stop(false);
    };
    process.on('disconnect', orphaned);
    // or killed while this server was starting
    if (!process.connected) orphaned();
  }
  say('\nВсё сохраняется само. Закончить: закройте это окно или нажмите Ctrl+C.\n');

  return {
    port: server.address().port,
    once() {
      const pass = randomBytes(24).toString('base64url');
      passes.set(pass, Date.now() + PASS_MS);
      return `${local}/gm/?once=${pass}`;
    },
    async close() {
      await table.close();
      await vite?.close();
    },
  };
}
