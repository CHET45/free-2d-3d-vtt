import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { after, describe, test } from 'node:test';
import type { TestContext } from 'node:test';
import { PERMISSIVE_HOOKS } from '../shared/hooks.ts';
import type { GlbCaps, GlbVerdict, SchemaHooks } from '../shared/hooks.ts';
import { nameKey } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import { DEFAULT_SWITCHES, defaultSettings } from '../shared/model.ts';
import type { AssetKind, AssetMeta, Policy } from '../shared/model.ts';
import type { Switches } from '../shared/permissions.ts';
import type { FileProblem, Notice } from '../shared/protocol.ts';
import { HOOKS } from '../shared/schema.ts';
import { parseAssetIndex } from '../shared/validate.ts';
import type { Actor } from '../shared/view.ts';
import { openAssets, UPLOAD_CAPS } from './assets.ts';
import type { Assets, AssetsProbe } from './assets.ts';
import { openBackups } from './store/backups.ts';
import { pngBytes } from './testkit.ts';
import type { StoreEnv } from './store/collection.ts';

const ROOT = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'assets-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

// ── Bytes ────────────────────────────────────────────────────────────────────

const png = pngBytes;

const APP0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];

function jpeg(w: number, h: number): Buffer {
  const frame = [0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01];
  const scan = [0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12];
  return Buffer.from([0xff, 0xd8, ...APP0, ...frame, ...scan, 0xff, 0xd9]);
}

/** Ends before any frame header: nobody can tell its size. */
const JPEG_WITHOUT_SIZE = Buffer.from([0xff, 0xd8, ...APP0, 0xff, 0xd9]);

function webp(w: number, h: number): Buffer {
  const b = Buffer.alloc(30);
  b.write('RIFF', 0, 'latin1');
  b.writeUInt32LE(22, 4);
  b.write('WEBP', 8, 'latin1');
  b.write('VP8L', 12, 'latin1');
  b.writeUInt32LE(10, 16);
  b[20] = 0x2f;
  b.writeUInt32LE(((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14), 21);
  return b;
}

/** A container with nothing but its JSON chunk. */
function glb(json: object = { asset: { version: '2.0' } }): Buffer {
  const text = Buffer.from(JSON.stringify(json), 'utf8');
  const chunk = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const out = Buffer.alloc(20 + chunk.length);
  out.write('glTF', 0, 'latin1');
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(chunk.length, 12);
  out.write('JSON', 16, 'latin1');
  chunk.copy(out, 20);
  return out;
}

const HTML = Buffer.from('<!doctype html><script>alert(1)</script>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
const GIF = Buffer.from('GIF89a\u{1}\u{0}\u{1}\u{0}\u{0}\u{0}\u{0};', 'latin1');

const idOf = (bytes: Uint8Array, ext: string) => `${createHash('sha256').update(bytes).digest('hex').slice(0, 20)}.${ext}`;

// ── Actors and switches ──────────────────────────────────────────────────────

const GM: Actor = { role: 'gm' };
const ANYA: Actor = { role: 'player', name: 'Аня', key: nameKey('Аня') };
const KATYA: Actor = { role: 'player', name: 'Катя', key: nameKey('Катя') };
const YUKI: Actor = { role: 'player', name: 'Юки', key: nameKey('Юки') };
const SPECTATOR: Actor = { role: 'spectator' };

const switches = (policy: Partial<Policy> = {}): Switches => ({
  settings: { ...DEFAULT_SWITCHES },
  policy: { ...defaultSettings().policy, ...policy },
});
const SWITCHES = switches();
const MODELS_ON = switches({ playerModels: true });

// ── The bench: a campaign folder, the assets and an HTTP server in front of them ──

interface Bench {
  dir: string;
  assets: Assets;
  port: number;
  clock: { now: number };
  added: AssetMeta[];
  notices: Notice[];
  problems: Array<{ file: string; p: FileProblem | null }>;
  logs: string[];
  /** Server sides of the connections, in the order they came. */
  conns: net.Socket[];
  /** Files of a folder of the campaign, sorted; [] for a folder that is not there. */
  files(sub: string): string[];
  close(): Promise<void>;
}

let benches = 0;
const START = Date.UTC(2026, 10, 13, 12, 0, 0);

async function bench(t: TestContext, o: { hooks?: SchemaHooks; probe?: AssetsProbe; prepare?(dir: string): void } = {}): Promise<Bench> {
  const dir = path.join(ROOT, String(++benches), 'campaign');
  fs.mkdirSync(dir, { recursive: true });
  o.prepare?.(dir);
  const clock = { now: START };
  const added: AssetMeta[] = [];
  const notices: Notice[] = [];
  const problems: Array<{ file: string; p: FileProblem | null }> = [];
  const logs: string[] = [];
  let revs = 0;
  const env: StoreEnv = {
    campaignDir: dir,
    tmpDir: path.join(dir, '.runtime', 'tmp'),
    backups: openBackups(path.join(dir, 'backups'), () => clock.now),
    clock: () => clock.now,
    nextRev: () => ++revs,
    log: (line) => logs.push(line),
    pollMs: 0,
  };
  const assets = await openAssets(
    {
      campaignDir: dir,
      hooks: o.hooks ?? PERMISSIVE_HOOKS,
      env,
      onAdded: (m) => added.push(m),
      onNotice: (n) => notices.push(n),
      onProblem: (file, p) => problems.push({ file, p }),
    },
    o.probe,
  );
  const conns: net.Socket[] = [];
  // the way the game server hands requests over: the path decoded, then everything that is not the assets' own
  const server = http.createServer((req, res) => {
    let p: string;
    try {
      p = decodeURIComponent(new URL(req.url ?? '/', 'http://local').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (!assets.http(req, res, p)) res.writeHead(404, { 'Content-Type': 'text/plain' }).end('outside');
  });
  server.on('connection', (s) => conns.push(s));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as net.AddressInfo).port;
  let closed = false;
  const b: Bench = {
    dir,
    assets,
    port,
    clock,
    added,
    notices,
    problems,
    logs,
    conns,
    files: (sub) => {
      try {
        return fs.readdirSync(path.join(dir, sub)).sort();
      } catch {
        return [];
      }
    },
    async close() {
      if (closed) return;
      closed = true;
      await assets.flush();
      assets.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  t.after(() => b.close());
  return b;
}

// ── Talking to it ────────────────────────────────────────────────────────────

interface Answer { status: number; headers: http.IncomingHttpHeaders; body: Buffer }

function request(port: number, o: { method?: string; path: string; headers?: http.OutgoingHttpHeaders; body?: Buffer; agent?: http.Agent }): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: o.method ?? 'GET', path: o.path, headers: o.headers, agent: o.agent ?? false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(o.body);
  });
}

type Reply = { ok: true; asset: AssetMeta } | { ok: false; code: string; msg: string };

function ticketFor(b: Bench, actor: Actor, kind: AssetKind, bytes: number, s: Switches = SWITCHES): string {
  const r = b.assets.ticket(actor, kind, bytes, s);
  assert.ok(r.ok, `ticket refused: ${JSON.stringify(r)}`);
  return r.ticket;
}

async function post(
  b: Bench,
  body: Buffer,
  o: { ticket?: string; name?: string; headers?: http.OutgoingHttpHeaders; agent?: http.Agent } = {},
): Promise<{ status: number; reply: Reply; headers: http.IncomingHttpHeaders }> {
  const headers: http.OutgoingHttpHeaders = { 'Content-Length': body.length, ...o.headers };
  if (o.ticket !== undefined) headers['X-Ticket'] = o.ticket;
  if (o.name !== undefined) headers['X-Asset-Name'] = encodeURIComponent(o.name);
  const r = await request(b.port, { method: 'POST', path: '/upload', headers, body, agent: o.agent });
  return { status: r.status, reply: JSON.parse(r.body.toString('utf8')) as Reply, headers: r.headers };
}

/**
 * A client that keeps its connection and sends the whole body right behind the head, as a browser's fetch does.
 * It reads an answer that comes early only when the server leaves the rest of the body to be read: closing on
 * bytes still coming resets the connection, and the reset takes the answer with it.
 */
function browserLike(t: TestContext): http.Agent {
  const agent = new http.Agent({ keepAlive: true });
  t.after(() => agent.destroy());
  return agent;
}

/** Asks for a ticket as `actor` and posts the bytes with it. */
async function upload(
  b: Bench,
  body: Buffer,
  o: { actor?: Actor; kind?: AssetKind; name?: string; s?: Switches } = {},
): Promise<{ status: number; reply: Reply }> {
  const kind = o.kind ?? (body.subarray(0, 4).toString('latin1') === 'glTF' ? 'model' : 'image');
  const ticket = ticketFor(b, o.actor ?? GM, kind, Math.max(1, body.length), o.s ?? (kind === 'model' ? MODELS_ON : SWITCHES));
  return post(b, body, { ticket, name: o.name });
}

function accepted(r: { status: number; reply: Reply }): AssetMeta {
  assert.equal(r.status, 200, JSON.stringify(r.reply));
  if (!r.reply.ok) assert.fail(`refused: ${JSON.stringify(r.reply)}`);
  return r.reply.asset;
}

function refusedWith(r: { status: number; reply: Reply }, status: number, code: string): string {
  assert.equal(r.status, status, JSON.stringify(r.reply));
  if (r.reply.ok) assert.fail(`accepted: ${JSON.stringify(r.reply)}`);
  assert.equal(r.reply.code, code);
  assert.equal(typeof r.reply.msg, 'string');
  assert.ok(r.reply.msg.length > 0);
  return r.reply.msg;
}

/** A plain socket, for requests no HTTP client would send. */
function rawClient(port: number) {
  const socket = net.connect(port, '127.0.0.1');
  const chunks: Buffer[] = [];
  socket.on('data', (c: Buffer) => chunks.push(c));
  // the server may close while bytes are still on their way
  socket.on('error', () => {});
  const closed = new Promise<void>((resolve) => socket.on('close', () => resolve()));
  const text = () => Buffer.concat(chunks).toString('utf8');
  return {
    socket,
    closed,
    text,
    status: () => Number(/^HTTP\/1\.1 (\d{3})/.exec(text())?.[1] ?? 0),
    reply: () => JSON.parse(text().slice(text().indexOf('\r\n\r\n') + 4)) as Reply,
    /** True once the server closed the connection within `ms`. */
    closedWithin: async (ms: number) => (await Promise.race([closed.then(() => true), delay(ms, undefined, { ref: false }).then(() => false)])),
  };
}

const head = (ticket: string, length: number | null, extra = '') =>
  `POST /upload HTTP/1.1\r\nHost: local\r\nX-Ticket: ${ticket}\r\n${length === null ? '' : `Content-Length: ${length}\r\n`}${extra}\r\n`;

async function until(what: string, check: () => boolean, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) assert.fail(`timed out waiting: ${what}`);
    await delay(10);
  }
}

const readIndex = (b: Bench) => {
  const parsed = parseAssetIndex(JSON.parse(fs.readFileSync(path.join(b.dir, 'assets', 'index.json'), 'utf8')));
  if (!parsed.ok) assert.fail(`index refused: ${JSON.stringify(parsed.issues)}`);
  return parsed.value.items;
};

const assetFiles = (b: Bench) => b.files('assets').filter((n) => n !== 'index.json');

// ── Tickets ──────────────────────────────────────────────────────────────────

describe('tickets', () => {
  test('the GM gets a ticket for each kind, up to the GM caps', async (t) => {
    const b = await bench(t);
    const image = b.assets.ticket(GM, 'image', 1000, SWITCHES);
    assert.ok(image.ok);
    assert.match(image.ticket, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(image.max, 40_000_000);
    const model = b.assets.ticket(GM, 'model', 1000, SWITCHES);
    assert.ok(model.ok);
    assert.equal(model.max, 24_000_000);
    assert.notEqual(model.ticket, image.ticket);
  });

  test('a player gets one for pictures while uploads are allowed, and for models only while models are', async (t) => {
    const b = await bench(t);
    const image = b.assets.ticket(ANYA, 'image', 1000, SWITCHES);
    assert.ok(image.ok);
    assert.equal(image.max, 4_000_000);
    assert.deepEqual(b.assets.ticket(KATYA, 'image', 1000, switches({ playerUploads: false })), { ok: false, code: 'forbidden' });
    assert.deepEqual(b.assets.ticket(KATYA, 'model', 1000, SWITCHES), { ok: false, code: 'forbidden' });
    const model = b.assets.ticket(KATYA, 'model', 1000, MODELS_ON);
    assert.ok(model.ok);
    assert.equal(model.max, 8_000_000);
    assert.deepEqual(b.assets.ticket(SPECTATOR, 'image', 1000, SWITCHES), { ok: false, code: 'forbidden' });
  });

  test('more bytes than the role may upload is refused with limit', async (t) => {
    const b = await bench(t);
    const over = (a: Actor, kind: 'image' | 'model', bytes: number, s: Switches) => {
      const r = b.assets.ticket(a, kind, bytes, s);
      return r.ok ? 'ok' : r.code;
    };
    assert.equal(over(ANYA, 'image', 4_000_000, SWITCHES), 'ok');
    assert.equal(over(KATYA, 'image', 4_000_001, SWITCHES), 'limit');
    assert.equal(over(KATYA, 'model', 8_000_001, MODELS_ON), 'limit');
    assert.equal(over(GM, 'image', 40_000_000, SWITCHES), 'ok');
    assert.equal(over(GM, 'image', 40_000_001, SWITCHES), 'limit');
    assert.equal(over(GM, 'model', 24_000_001, SWITCHES), 'limit');
  });

  test('what a player uploaded in this run counts against the quota; the GM has none', async (t) => {
    const b = await bench(t, { probe: { quota: 3000 } });
    const first = png(10, 10, 'x'.repeat(1000 - png(10, 10, 'x').length + 1));
    assert.equal(first.length, 1000);
    accepted(await upload(b, first, { actor: ANYA }));
    const refused = b.assets.ticket(ANYA, 'image', 2001, SWITCHES);
    assert.equal(refused.ok, false);
    assert.equal(refused.ok ? '' : refused.code, 'limit');
    const rest = b.assets.ticket(ANYA, 'image', 2000, SWITCHES);
    assert.ok(rest.ok);
    assert.equal(rest.max, 2000, 'a ticket never lets a player past the quota');
    // the quota is per name: another player and the GM are not touched by it
    assert.ok(b.assets.ticket(KATYA, 'image', 3000, SWITCHES).ok);
    assert.ok(b.assets.ticket(GM, 'image', 5000, SWITCHES).ok);
  });

  test('another name is not another disk: all players share one limit of a run, and the end of the folder is the GM\'s', async (t) => {
    const b = await bench(t, { probe: { quotaAll: 1500 } });
    accepted(await upload(b, png(10, 10, 'x'.repeat(967)), { actor: ANYA }));
    const refused = b.assets.ticket(KATYA, 'image', 501, SWITCHES);
    assert.equal(refused.ok ? '' : refused.code, 'limit');
    assert.ok(b.assets.ticket(GM, 'image', 5000, SWITCHES).ok);
    const full = await bench(t, { probe: { dirCap: 1000 } });
    refusedWith(await upload(full, png(10, 10, 'x'.repeat(857)), { actor: ANYA }), 507, 'full');
    accepted(await upload(full, png(10, 10, 'x'.repeat(857)), { actor: GM }));
  });

  test('files are counted too: tiny ones run out for a player, for all of them and, last, for the campaign', async (t) => {
    const b = await bench(t, { probe: { files: { each: 2, all: 3, campaign: 100 } } });
    const code = (actor: Actor) => {
      const r = b.assets.ticket(actor, 'image', 100, SWITCHES);
      return r.ok ? '' : r.code;
    };
    accepted(await upload(b, png(1, 1), { actor: ANYA }));
    accepted(await upload(b, png(1, 2), { actor: ANYA }));
    assert.equal(code(ANYA), 'limit');
    accepted(await upload(b, png(1, 3), { actor: KATYA }));
    assert.equal(code(KATYA), 'limit', 'all the players together');
    assert.equal(code(GM), '');
    const full = await bench(t, { probe: { files: { each: 100, all: 100, campaign: 5 } } });
    for (let i = 1; i <= 4; i++) accepted(await upload(full, png(2, i)));
    assert.equal(full.assets.ticket(ANYA, 'image', 100, SWITCHES).ok, false, 'the last places are the GM\'s');
    accepted(await upload(full, png(2, 5)));
    const no = full.assets.ticket(GM, 'image', 100, SWITCHES);
    assert.match(no.ok ? '' : no.msg ?? '', /слишком много файлов/);
    const inbox = path.join(full.dir, 'inbox', 'late.png');
    fs.writeFileSync(inbox, png(3, 3));
    const late = await full.assets.ingest(inbox, { by: 'inbox', name: 'late.png', caps: UPLOAD_CAPS.inbox, move: true });
    assert.equal(late.ok, false);
    assert.ok(fs.existsSync(inbox));
  });

  test('at most two tickets are open per name at once', async (t) => {
    const b = await bench(t);
    const one = ticketFor(b, ANYA, 'image', 100);
    ticketFor(b, ANYA, 'image', 100);
    assert.deepEqual(b.assets.ticket(ANYA, 'image', 100, SWITCHES), { ok: false, code: 'rate' });
    assert.ok(b.assets.ticket(KATYA, 'image', 100, SWITCHES).ok, 'another name has its own two');
    accepted(await post(b, png(5, 5), { ticket: one }));
    ticketFor(b, ANYA, 'image', 100);
    assert.deepEqual(b.assets.ticket(ANYA, 'image', 100, SWITCHES), { ok: false, code: 'rate' });
    b.clock.now += 60_000;
    assert.ok(b.assets.ticket(ANYA, 'image', 100, SWITCHES).ok, 'expired tickets are not open any more');
  });

  test('a ticket works once, and for one minute', async (t) => {
    const b = await bench(t);
    const ticket = ticketFor(b, GM, 'image', 100);
    accepted(await post(b, png(5, 5, 'a'), { ticket }));
    refusedWith(await post(b, png(5, 5, 'b'), { ticket }), 401, 'auth');
    const late = ticketFor(b, GM, 'image', 100);
    const inTime = ticketFor(b, GM, 'image', 100);
    b.clock.now += 59_999;
    accepted(await post(b, png(5, 5, 'c'), { ticket: inTime }));
    b.clock.now += 1;
    refusedWith(await post(b, png(5, 5, 'd'), { ticket: late }), 401, 'auth');
  });
});

// ── POST /upload ─────────────────────────────────────────────────────────────

describe('POST /upload', () => {
  test('without a ticket, or with one nobody issued, the answer is 401', async (t) => {
    const b = await bench(t);
    refusedWith(await post(b, png(5, 5)), 401, 'auth');
    refusedWith(await post(b, png(5, 5), { ticket: 'A'.repeat(43) }), 401, 'auth');
    refusedWith(await post(b, png(5, 5), { ticket: '../../etc' }), 401, 'auth');
    assert.deepEqual(assetFiles(b), []);
  });

  test('a body without a declared length is refused with 411', async (t) => {
    const b = await bench(t);
    const c = rawClient(b.port);
    const body = png(5, 5);
    c.socket.write(head(ticketFor(b, GM, 'image', body.length), null, 'Transfer-Encoding: chunked\r\n'));
    c.socket.write(`${body.length.toString(16)}\r\n`);
    c.socket.write(body);
    c.socket.write('\r\n0\r\n\r\n');
    assert.ok(await c.closedWithin(3000));
    assert.equal(c.status(), 411);
    assert.equal(c.reply().ok, false);
    assert.deepEqual(assetFiles(b), []);
  });

  test('a declared length over the ticket max is refused with 413 before the body is read, and the ticket is spent', async (t) => {
    const b = await bench(t);
    const ticket = ticketFor(b, ANYA, 'image', 1000);
    const c = rawClient(b.port);
    c.socket.write(head(ticket, 60_000_000));
    assert.ok(await c.closedWithin(15_000), 'the server closes the connection');
    assert.equal(c.status(), 413);
    assert.match(c.text(), /\r\nConnection: close\r\n/i);
    const reply = c.reply();
    assert.equal(reply.ok ? '' : reply.code, 'too-big');
    const server = b.conns.at(-1);
    assert.ok(server);
    assert.ok(server.bytesRead < 64 * 1024, `the server read ${server.bytesRead} bytes`);
    refusedWith(await post(b, png(5, 5), { ticket }), 401, 'auth');
  });

  test('refused before the body is read, the answer still reaches one who writes it all without waiting', async (t) => {
    const b = await bench(t, { probe: { partMs: 600_000 } });
    const body = Buffer.alloc(300_000, 0x41);
    refusedWith(await post(b, body), 401, 'auth');
    refusedWith(await post(b, body, { ticket: 'A'.repeat(43), agent: browserLike(t) }), 401, 'auth');
    const r = await request(b.port, { method: 'POST', path: '/upload', headers: { 'X-Ticket': ticketFor(b, GM, 'image', 1000), 'Transfer-Encoding': 'chunked' }, body });
    assert.equal(r.status, 411);
    await until('no connection stays', () => b.conns.every((x) => x.destroyed));
    assert.deepEqual(b.files('.runtime/uploads'), []);
  });

  test('a body that keeps coming after the answer is read for a while and no further', async (t) => {
    const b = await bench(t, { probe: { partMs: 600_000 } });
    const c = rawClient(b.port);
    const chunk = Buffer.alloc(64 * 1024, 0x41);
    c.socket.write(head(ticketFor(b, ANYA, 'image', 1000), 60_000_000));
    // as a client that does not wait for the answer: about 30 MB right behind the head
    let sent = 0;
    const pour = () => { while (sent < 480 && c.socket.writable && ++sent && c.socket.write(chunk)); };
    c.socket.on('drain', pour);
    pour();
    assert.ok(await c.closedWithin(15_000));
    const server = b.conns.at(-1);
    assert.ok(server);
    assert.ok(server.bytesRead < 5_000_000, `the server read ${server.bytesRead} of about 30 MB`);
    // one who sends nothing after his head is let go by the clock
    const d = await bench(t, { probe: { partMs: 300 } });
    const mute = rawClient(d.port);
    mute.socket.write(head('A'.repeat(43), 1000));
    assert.ok(await mute.closedWithin(15_000));
    assert.equal(mute.status(), 401);
  });

  test('pictures and models are told by their bytes: HTML, SVG, GIF and an empty body are 415', async (t) => {
    const b = await bench(t);
    for (const body of [HTML, SVG, GIF]) refusedWith(await upload(b, body, { kind: 'image' }), 415, 'type');
    const ticket = ticketFor(b, GM, 'image', 1);
    refusedWith(await post(b, Buffer.alloc(0), { ticket }), 415, 'type');
    assert.deepEqual(assetFiles(b), []);
    assert.deepEqual(b.files('.runtime/uploads'), [], 'no part file is left behind');
  });

  test('a file of the other kind than its ticket is 415', async (t) => {
    const b = await bench(t);
    refusedWith(await upload(b, glb(), { kind: 'image' }), 415, 'type');
    refusedWith(await upload(b, png(5, 5), { kind: 'model' }), 415, 'type');
    assert.deepEqual(assetFiles(b), []);
  });

  test('a picture over the side of the role, or one whose size cannot be read, is 422', async (t) => {
    const b = await bench(t);
    accepted(await upload(b, png(2048, 10), { actor: ANYA }));
    refusedWith(await upload(b, png(2049, 10), { actor: ANYA }), 422, 'dims');
    accepted(await upload(b, png(10, 4096)));
    refusedWith(await upload(b, png(16_001, 10)), 422, 'dims');
    refusedWith(await upload(b, JPEG_WITHOUT_SIZE), 422, 'dims');
    assert.equal(assetFiles(b).length, 2);
  });

  test('a model goes to the glb hook whole, with the caps of the uploader', async (t) => {
    const calls: Array<{ data: Buffer; caps: GlbCaps }> = [];
    const hooks: SchemaHooks = {
      ...PERMISSIVE_HOOKS,
      glb: (data, caps) => {
        calls.push({ data: Buffer.from(data), caps: { ...caps } });
        return { ok: true, triangles: 1234, draws: 3 };
      },
    };
    const b = await bench(t, { hooks });
    const body = glb({ asset: { version: '2.0' }, scenes: [] });
    const asset = accepted(await upload(b, body));
    assert.equal(calls.length, 1);
    assert.ok(calls[0].data.equals(body));
    assert.deepEqual(calls[0].caps, { bytes: 24_000_000, triangles: 300_000, draws: 64, unpacked: LIMITS.glbUnpacked.gm });
    assert.equal(asset.kind, 'model');
    assert.equal(asset.tris, 1234);
    assert.equal(asset.id, idOf(body, 'glb'));
    accepted(await upload(b, glb({ asset: { version: '2.0' }, nodes: [] }), { actor: ANYA, s: MODELS_ON }));
    assert.deepEqual(calls[1].caps, { bytes: 8_000_000, triangles: 60_000, draws: 24, unpacked: LIMITS.glbUnpacked.player, images: LIMITS.glbImages, pixels: LIMITS.glbPixels });
  });

  test('a model the hook refuses is 422 with the hook text; the real hook refuses a model without geometry', async (t) => {
    const refusing: SchemaHooks = { ...PERMISSIVE_HOOKS, glb: () => ({ ok: false, msg: 'Слишком много треугольников: 82 000 (максимум 60 000)' }) };
    const b = await bench(t, { hooks: refusing });
    assert.equal(refusedWith(await upload(b, glb()), 422, 'model'), 'Слишком много треугольников: 82 000 (максимум 60 000)');
    assert.deepEqual(assetFiles(b), []);

    const stage = await bench(t, { hooks: HOOKS });
    assert.equal(refusedWith(await upload(stage, glb()), 422, 'model'), 'В модели нет геометрии');
    accepted(await upload(stage, png(5, 5)));

    const throwing: SchemaHooks = {
      ...PERMISSIVE_HOOKS,
      glb: (): GlbVerdict => {
        throw new Error('boom');
      },
    };
    const broken = await bench(t, { hooks: throwing });
    refusedWith(await upload(broken, glb()), 422, 'model');
    assert.deepEqual(broken.files('.runtime/uploads'), []);
  });

  test('an accepted file is stored under the start of its hash, indexed and announced to the GM', async (t) => {
    const b = await bench(t);
    const body = png(640, 480, 'portrait');
    const r = await upload(b, body, { name: 'Портрет Рин.png' });
    const asset = accepted(r);
    const id = idOf(body, 'png');
    assert.deepEqual(asset, { id, kind: 'image', bytes: body.length, name: 'Портрет Рин.png', by: 'gm', at: START, w: 640, h: 480 });
    assert.ok(fs.readFileSync(path.join(b.dir, 'assets', id)).equals(body));
    assert.deepEqual(b.added, [asset]);
    assert.deepEqual(b.assets.get(id), asset);
    assert.deepEqual(b.assets.list(), [asset]);
    assert.deepEqual(b.files('.runtime/uploads'), []);

    const mine = accepted(await upload(b, jpeg(300, 200), { actor: ANYA, name: 'me.jpg' }));
    assert.equal(mine.by, nameKey('Аня'));
    assert.equal(mine.id, idOf(jpeg(300, 200), 'jpg'));
    assert.deepEqual([mine.w, mine.h], [300, 200]);
    const wide = accepted(await upload(b, webp(1000, 20)));
    assert.equal(wide.id, idOf(webp(1000, 20), 'webp'));
  });

  test('the same bytes uploaded twice make one file, and each answer tells what that upload brought', async (t) => {
    const b = await bench(t);
    const body = png(32, 32, 'twice');
    const first = accepted(await upload(b, body, { name: 'first.png' }));
    b.clock.now += 1000;
    const second = accepted(await upload(b, body, { name: 'second.png' }));
    // the answer a new file would get: nothing in it says that the file was there
    assert.deepEqual(second, { ...first, name: 'second.png', at: START + 1000 });
    assert.deepEqual(assetFiles(b), [first.id]);
    assert.deepEqual(b.files('.runtime/uploads'), []);
    assert.deepEqual(b.added, [first], 'the GM hears about a file once');
    assert.deepEqual(b.assets.get(first.id), first, 'the index keeps the first entry');
  });

  test('a picture sent again is as new as one of today; one moved out to the bin is served no more and can be taken back', async (t) => {
    const b = await bench(t);
    const at = (...p: string[]) => path.join(b.dir, ...p);
    const { id } = accepted(await upload(b, png(4, 4), { name: 'портрет.png' }));
    fs.utimesSync(at('assets', id), new Date(0), new Date(0));
    accepted(await upload(b, png(4, 4)));
    assert.equal(fs.statSync(at('assets', id)).mtimeMs, START);
    fs.utimesSync(at('assets', id), new Date(0), new Date(0));
    fs.writeFileSync(at('again.png'), png(4, 4));
    const caps = UPLOAD_CAPS.inbox;
    assert.ok((await b.assets.ingest(at('again.png'), { by: 'gm', name: 'x', caps, move: true })).ok);
    assert.equal(fs.statSync(at('assets', id)).mtimeMs, START);

    assert.deepEqual((await b.assets.drop([id], at('bin'))).map((m) => m.name), ['портрет.png']);
    assert.equal((await request(b.port, { path: `/media/${id}` })).status, 404);
    assert.deepEqual(b.files('bin'), [id]);
    const back = await b.assets.ingest(at('bin', id), { by: 'gm', name: 'портрет.png', caps, move: true });
    assert.ok(back.ok && back.value.id === id && back.value.name === 'портрет.png');
    assert.deepEqual(b.files('bin'), []);
    assert.equal((await request(b.port, { path: `/media/${id}` })).status, 200);
  });

  test('a player who posts bytes the GM stored gets back what the player sent and nothing of the GM entry', async (t) => {
    const b = await bench(t);
    const body = png(64, 64, 'portrait');
    const marker = 'Рин предаст отряд в главе 3.png';
    const stored = accepted(await upload(b, body, { name: marker }));
    b.clock.now += 5000;
    const r = await upload(b, body, { actor: ANYA, name: 'my-portrait.png' });
    const mine = accepted(r);
    assert.deepEqual(mine, { id: stored.id, kind: 'image', bytes: body.length, name: 'my-portrait.png', by: nameKey('Аня'), at: START + 5000, w: 64, h: 64 });
    const text = JSON.stringify(r.reply);
    for (const gmOnly of [marker, '"gm"', String(stored.at)]) assert.ok(!text.includes(gmOnly), `${gmOnly} reached the player: ${text}`);
    assert.deepEqual(b.assets.get(stored.id), stored, 'the index keeps the GM entry');
    assert.deepEqual(b.added, [stored], 'the GM hears about the file once');
  });

  test('the original name is cleaned: no folders, no control characters, at most 80 characters', async (t) => {
    const b = await bench(t);
    const named = async (name: string | undefined, tail: string) => accepted(await upload(b, png(5, 5, tail), { name })).name;
    assert.equal(await named('C:\\fakepath\\рисунок.png', 'a'), 'рисунок.png');
    assert.equal(await named('dir/sub/pic.png', 'b'), 'pic.png');
    assert.equal(await named('a\u{0}b\u{7}  c\u{202e}.png', 'c'), 'ab c.png');
    assert.equal(await named('я'.repeat(200), 'd'), 'я'.repeat(80));
    const noName = accepted(await upload(b, png(5, 5, 'e')));
    assert.equal(noName.name, noName.id, 'without a name the id stands for it');
    const ticket = ticketFor(b, GM, 'image', 100);
    const odd = accepted(await post(b, png(5, 5, 'f'), { ticket, headers: { 'X-Asset-Name': '%E0%A4%A' } }));
    assert.equal(odd.name, odd.id);
  });

  test('more than three uploads at once: the fourth is 429, and a slot frees when one ends', async (t) => {
    const b = await bench(t);
    // three names: a name holds at most two open tickets, and these are issued before the server spends any
    const slow = [GM, ANYA, KATYA].map((actor) => {
      const c = rawClient(b.port);
      c.socket.write(head(ticketFor(b, actor, 'image', 1000), 1000));
      c.socket.write(png(10, 10));
      return c;
    });
    await until('three uploads in flight', () => b.files('.runtime/uploads').length === 3);
    refusedWith(await upload(b, png(6, 6)), 429, 'busy');
    slow[0].socket.destroy();
    await until('the part of the aborted upload removed', () => b.files('.runtime/uploads').length === 2);
    accepted(await upload(b, png(7, 7)));
    for (const c of slow) c.socket.destroy();
    await until('every part removed', () => b.files('.runtime/uploads').length === 0);
  });

  test('a player name has one upload in flight, which counts as an open ticket until it ends', async (t) => {
    const b = await bench(t);
    const slow = rawClient(b.port);
    slow.socket.write(head(ticketFor(b, ANYA, 'image', 1000), 1000));
    slow.socket.write(png(10, 10));
    await until('one upload in flight', () => b.files('.runtime/uploads').length === 1);
    refusedWith(await upload(b, png(6, 6), { actor: ANYA }), 429, 'busy');
    // the started upload holds one of the two open tickets
    assert.ok(b.assets.ticket(ANYA, 'image', 100, SWITCHES).ok);
    assert.deepEqual(b.assets.ticket(ANYA, 'image', 100, SWITCHES), { ok: false, code: 'rate' });
    slow.socket.destroy();
    await until('the part removed', () => b.files('.runtime/uploads').length === 0);
  });

  test('players never take the last upload slot: the GM can always upload', async (t) => {
    const b = await bench(t);
    const slow = [ANYA, KATYA].map((actor) => {
      const c = rawClient(b.port);
      c.socket.write(head(ticketFor(b, actor, 'image', 1000), 1000));
      c.socket.write(png(10, 10));
      return c;
    });
    await until('two uploads in flight', () => b.files('.runtime/uploads').length === 2);
    refusedWith(await upload(b, png(6, 6), { actor: YUKI }), 429, 'busy');
    accepted(await upload(b, png(7, 7)));
    for (const c of slow) c.socket.destroy();
    await until('every part removed', () => b.files('.runtime/uploads').length === 0);
  });

  test('two uploads that crawl give a place up to a player who waits; nobody is hurried while nobody waits', async (t) => {
    const b = await bench(t, { probe: { slowMs: 200 } });
    const slow = [ANYA, KATYA].map((actor) => {
      const c = rawClient(b.port);
      c.socket.write(head(ticketFor(b, actor, 'image', 1000), 1000));
      c.socket.write(png(10, 10));
      return c;
    });
    await until('two uploads in flight', () => b.files('.runtime/uploads').length === 2);
    refusedWith(await upload(b, png(5, 5), { actor: YUKI }), 429, 'busy');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(b.files('.runtime/uploads').length, 2);
    accepted(await upload(b, png(6, 6), { actor: YUKI }));
    await until('one of them ended', () => b.files('.runtime/uploads').length === 1);
    for (const c of slow) c.socket.destroy();
    await until('every part removed', () => b.files('.runtime/uploads').length === 0);
  });

  test('a player\'s picture has to be there to its end; a header alone is no picture', async (t) => {
    const b = await bench(t);
    const whole = png(20, 20);
    assert.equal(refusedWith(await upload(b, whole.subarray(0, 33), { actor: ANYA }), 422, 'dims'), 'картинка повреждена или обрезана');
    refusedWith(await upload(b, whole.subarray(0, whole.length - 4), { actor: ANYA }), 422, 'dims');
    accepted(await upload(b, whole, { actor: ANYA }));
    // the game master's own files are his to judge: a camera leaves bytes after the picture
    accepted(await upload(b, Buffer.concat([jpeg(30, 30), Buffer.from('tail')]), { actor: GM }));
  });

  test('a 429 reaches a client that sends a large body at once, and the connection stays open', async (t) => {
    const b = await bench(t);
    const agent = browserLike(t);
    const slow = [GM, ANYA, KATYA].map((actor) => {
      const c = rawClient(b.port);
      c.socket.write(head(ticketFor(b, actor, 'image', 1000), 1000));
      c.socket.write(png(10, 10));
      return c;
    });
    await until('three uploads in flight', () => b.files('.runtime/uploads').length === 3);
    const body = png(10, 10, 'b'.repeat(300_000));
    for (let round = 0; round < 3; round++) {
      const r = await post(b, body, { ticket: ticketFor(b, GM, 'image', body.length), agent });
      refusedWith(r, 429, 'busy');
      assert.equal(r.headers.connection, 'keep-alive');
    }
    for (const c of slow) c.socket.destroy();
    await until('every part removed', () => b.files('.runtime/uploads').length === 0);
    accepted(await post(b, png(12, 12), { ticket: ticketFor(b, GM, 'image', 100), agent }));
  });

  test('an upload that stalls, or that takes too long in all, is aborted and leaves nothing', async (t) => {
    const b = await bench(t, { probe: { idleMs: 2000, totalMs: 3000 } });
    const msgOf = (r: Reply) => (r.ok ? '' : r.msg);
    const stalled = rawClient(b.port);
    stalled.socket.write(head(ticketFor(b, GM, 'image', 1000), 1000));
    stalled.socket.write(png(10, 10));
    assert.ok(await stalled.closedWithin(9000), 'a stalled upload is closed');
    assert.equal(stalled.status(), 408);
    assert.match(msgOf(stalled.reply()), /перестали приходить/);

    // a byte every 40 ms keeps the idle timer away; the trickle stops before the total runs out, so that no byte
    // is on its way when the server closes and the answer cannot be lost to a reset. Seconds between the limits: a busy
    // machine that holds this process for half of one is not taken for a client that stalled
    const trickle = rawClient(b.port);
    trickle.socket.write(head(ticketFor(b, GM, 'image', 1000), 1000));
    trickle.socket.write(png(10, 10));
    const timer = setInterval(() => trickle.socket.write('x'), 40);
    setTimeout(() => clearInterval(timer), 1500).unref();
    try {
      assert.ok(await trickle.closedWithin(9000), 'a trickling upload is closed');
    } finally {
      clearInterval(timer);
    }
    assert.equal(trickle.status(), 408);
    assert.match(msgOf(trickle.reply()), /слишком долго/);
    await until('parts removed', () => b.files('.runtime/uploads').length === 0);
    assert.deepEqual(assetFiles(b), []);
    accepted(await upload(b, png(8, 8)));
  });

  test('an upload stopped while its sender still writes: the answer reaches him, and the connection does not stay for long', async (t) => {
    const b = await bench(t, { probe: { idleMs: 60_000, totalMs: 1000, partMs: 1500 } });
    // he never stops by himself; one more takes the place meanwhile
    const slow = rawClient(b.port);
    slow.socket.write(head(ticketFor(b, ANYA, 'image', 1_000_000), 1_000_000));
    slow.socket.write(png(10, 10));
    const timer = setInterval(() => slow.socket.write('x'), 5);
    try {
      await until('the answer', () => slow.status() !== 0);
      assert.equal(slow.status(), 408);
      const said = slow.reply();
      assert.match(said.ok ? '' : said.msg, /слишком долго/);
      await until('his part removed and the connection closed', () => slow.socket.closed && b.files('.runtime/uploads').length === 0);
    } finally {
      clearInterval(timer);
    }
    // one who pours in all he can is not read to the end of the time
    const c = await bench(t, { probe: { idleMs: 60_000, totalMs: 1000, partMs: 600_000 } });
    const flood = rawClient(c.port);
    const [body, chunk] = [30_000_000, Buffer.alloc(100_000, 0x20)];
    flood.socket.write(head(ticketFor(c, GM, 'sound', body), body));
    flood.socket.write(png(10, 10));
    await until('stopped', () => flood.status() === 408);
    let sent = 0;
    const pour = () => { while (sent < body - 1000 && flood.socket.writable && (sent += chunk.length) && flood.socket.write(chunk)); };
    flood.socket.on('drain', pour);
    pour();
    assert.ok(await flood.closedWithin(10_000), 'cut off');
    // and those who wait in silence are few
    const many = Array.from({ length: 7 }, () => rawClient(c.port));
    for (let i = 0; i < many.length; i++) {
      many[i].socket.write(head(ticketFor(c, GM, 'image', 1000), 1000));
      many[i].socket.write(png(10, 10));
      await until(`stopped ${i}`, () => many[i].status() === 408);
    }
    await until('the rest closed at once', () => c.conns.filter((x) => !x.destroyed).length <= 4);
    for (const x of many) x.socket.destroy();
    accepted(await upload(c, png(8, 8)));
  });

  test('a client that leaves in the middle of the body leaves no part behind', async (t) => {
    const b = await bench(t);
    const c = rawClient(b.port);
    c.socket.write(head(ticketFor(b, GM, 'image', 1000), 1000));
    c.socket.write(png(10, 10));
    await until('the upload started', () => b.files('.runtime/uploads').length === 1);
    c.socket.destroy();
    await until('the part removed', () => b.files('.runtime/uploads').length === 0);
    assert.deepEqual(assetFiles(b), []);
    accepted(await upload(b, png(9, 9)));
  });

  test('a body longer than its declared length ends at that length, and the rest is no request', async (t) => {
    const b = await bench(t);
    const c = rawClient(b.port);
    c.socket.write(head(ticketFor(b, ANYA, 'image', 100), 100));
    c.socket.write(Buffer.alloc(100, 0x20));
    c.socket.write(Buffer.alloc(200_000, 0x41));
    assert.ok(await c.closedWithin(3000));
    await until('parts removed', () => b.files('.runtime/uploads').length === 0);
    assert.deepEqual(assetFiles(b), []);
    accepted(await upload(b, png(11, 11)));
  });

  test('a disk that fails while the body comes in answers 507 when it is full, 500 otherwise, and keeps nothing', async (t) => {
    let code = 'ENOSPC';
    let writes = 0;
    let failAt = 1;
    const b = await bench(t, {
      probe: {
        fault: () => {
          if (++writes >= failAt) throw Object.assign(new Error('write failed'), { code });
        },
      },
    });
    refusedWith(await upload(b, png(5, 5)), 507, 'full');
    code = 'EIO';
    writes = 0;
    refusedWith(await upload(b, png(6, 6)), 500, 'io');
    // a megabyte comes in many chunks: after the third write fails the rest is read, and the answer gets through
    code = 'ENOSPC';
    writes = 0;
    failAt = 3;
    refusedWith(await upload(b, png(7, 7, 'm'.repeat(1_000_000))), 507, 'full');
    assert.equal(writes, failAt, 'nothing is written after the failed write');
    assert.deepEqual(b.files('.runtime/uploads'), []);
    assert.deepEqual(assetFiles(b), []);
    assert.ok(b.logs.some((line) => line.includes('нет места на диске')), b.logs.join('\n'));
  });

  test('a full assets folder is 507', async (t) => {
    const b = await bench(t, { probe: { dirCap: 100 } });
    refusedWith(await upload(b, png(5, 5, 'y'.repeat(100))), 507, 'full');
    assert.deepEqual(assetFiles(b), []);
    accepted(await upload(b, png(5, 5)));
    refusedWith(await upload(b, png(6, 6, 'y'.repeat(40))), 507, 'full');
  });

  test('a 507 for a full folder reaches a client that sends a large body at once', async (t) => {
    const b = await bench(t, { probe: { dirCap: 100_000 } });
    const agent = browserLike(t);
    const body = png(10, 10, 'f'.repeat(300_000));
    for (let round = 0; round < 3; round++) {
      const r = await post(b, body, { ticket: ticketFor(b, GM, 'image', body.length), agent });
      refusedWith(r, 507, 'full');
      assert.equal(r.headers.connection, 'keep-alive');
    }
    assert.deepEqual(assetFiles(b), []);
    accepted(await post(b, png(13, 13), { ticket: ticketFor(b, GM, 'image', 100), agent }));
  });

  test('a part file that cannot be made: the body is read all the same, and the client gets the 500', async (t) => {
    const b = await bench(t);
    const agent = browserLike(t);
    const uploads = path.join(b.dir, '.runtime', 'uploads');
    fs.rmSync(uploads, { recursive: true, force: true });
    fs.writeFileSync(uploads, 'a file where the folder of the parts should be');
    const body = png(10, 10, 'p'.repeat(300_000));
    for (let round = 0; round < 3; round++) {
      const r = await post(b, body, { ticket: ticketFor(b, GM, 'image', body.length), agent });
      refusedWith(r, 500, 'io');
      assert.equal(r.headers.connection, 'keep-alive');
    }
    assert.equal(b.logs.filter((line) => line.startsWith('Загрузка файла не сохранена: ')).length, 3, b.logs.join('\n'));
    assert.deepEqual(assetFiles(b), []);
    fs.rmSync(uploads);
    const small = png(14, 14);
    accepted(await post(b, small, { ticket: ticketFor(b, GM, 'image', small.length), agent }));
    assert.deepEqual(assetFiles(b), [idOf(small, 'png')]);
  });

  // the timeout turns an answer that never comes into a failure instead of a run that hangs
  test('a step that fails after the whole body is in is answered with 500, and the connection carries the next upload', { timeout: 15_000 }, async (t) => {
    const b = await bench(t);
    const agent = browserLike(t);
    const body = png(10, 10, 'r'.repeat(300_000));
    const id = idOf(body, 'png');
    // a folder under the file's name makes the move into assets/ fail, as a scanner holding the part file does
    const blocker = path.join(b.dir, 'assets', id);
    fs.mkdirSync(blocker);
    const failures = () => b.logs.filter((line) => line.startsWith('Загрузка файла не сохранена: ')).length;

    // without an agent the client sends Connection: close; both kinds of client wait for this answer
    refusedWith(await post(b, body, { ticket: ticketFor(b, GM, 'image', body.length) }), 500, 'io');
    assert.equal(failures(), 1, b.logs.join('\n'));
    assert.deepEqual(b.files('.runtime/uploads'), []);

    const r = await post(b, body, { ticket: ticketFor(b, GM, 'image', body.length), agent });
    refusedWith(r, 500, 'io');
    assert.equal(r.headers.connection, 'keep-alive');
    assert.equal(failures(), 2, b.logs.join('\n'));
    assert.deepEqual(b.files('.runtime/uploads'), []);
    assert.ok(fs.statSync(blocker).isDirectory(), 'nothing took the place of the folder');
    assert.deepEqual(b.assets.list(), []);
    assert.deepEqual(b.added, []);

    fs.rmdirSync(blocker);
    assert.equal(accepted(await post(b, body, { ticket: ticketFor(b, GM, 'image', body.length), agent })).id, id);
    assert.equal(b.conns.length, 2, 'the keep-alive connection carried the next upload');
    assert.deepEqual(assetFiles(b), [id]);
    assert.deepEqual(b.files('.runtime/uploads'), []);
  });

  test('other methods are not allowed on the two paths, and other paths are not the assets business', async (t) => {
    const b = await bench(t);
    const getUpload = await request(b.port, { path: '/upload' });
    assert.equal(getUpload.status, 405);
    assert.equal(getUpload.headers.allow, 'POST');
    const asset = accepted(await upload(b, png(5, 5)));
    const postMedia = await request(b.port, { method: 'POST', path: `/media/${asset.id}`, headers: { 'Content-Length': 1 }, body: Buffer.from('x') });
    assert.equal(postMedia.status, 405);
    assert.equal(postMedia.headers.allow, 'GET, HEAD');
    for (const p of ['/', '/media', '/mediax/a', '/upload/', '/assets/index-abc.js']) {
      assert.equal((await request(b.port, { path: p })).body.toString(), 'outside', p);
    }
  });
});

// ── GET /media ───────────────────────────────────────────────────────────────

describe('GET /media/<id>', () => {
  test('a stored file is served whole, with its type, length and caching headers', async (t) => {
    const b = await bench(t);
    // a picture with markup in its tail stays a picture: the type comes from its bytes, the browser may not sniff
    const body = png(20, 20, '<script>alert(1)</script>');
    const asset = accepted(await upload(b, body));
    const r = await request(b.port, { path: `/media/${asset.id}` });
    assert.equal(r.status, 200);
    assert.ok(r.body.equals(body));
    assert.equal(r.headers['content-type'], 'image/png');
    assert.equal(r.headers['content-length'], String(body.length));
    assert.equal(r.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal(r.headers.etag, `"${asset.id}"`);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['content-security-policy'], "default-src 'none'; sandbox");
    assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(r.headers['referrer-policy'], 'no-referrer');

    const types: Array<[Buffer, string]> = [[jpeg(10, 10), 'image/jpeg'], [webp(10, 10), 'image/webp'], [glb(), 'model/gltf-binary']];
    for (const [bytes, type] of types) {
      const id = accepted(await upload(b, bytes)).id;
      assert.equal((await request(b.port, { path: `/media/${id}` })).headers['content-type'], type, id);
    }
  });

  test('HEAD has the headers and no body; a matching If-None-Match answers 304', async (t) => {
    const b = await bench(t);
    const body = png(20, 20, 'head');
    const { id } = accepted(await upload(b, body));
    const headOnly = await request(b.port, { method: 'HEAD', path: `/media/${id}` });
    assert.equal(headOnly.status, 200);
    assert.equal(headOnly.headers['content-length'], String(body.length));
    assert.equal(headOnly.body.length, 0);
    for (const tag of [`"${id}"`, `W/"${id}"`, `"other", "${id}"`, '*']) {
      const r = await request(b.port, { path: `/media/${id}`, headers: { 'If-None-Match': tag } });
      assert.equal(r.status, 304, tag);
      assert.equal(r.body.length, 0);
      assert.equal(r.headers.etag, `"${id}"`);
    }
    assert.equal((await request(b.port, { path: `/media/${id}`, headers: { 'If-None-Match': '"other"' } })).status, 200);
  });

  test('a sound is served with its type and in the parts a player asks for', async (t) => {
    const b = await bench(t);
    const body = Buffer.from(`ID3 ${'0123456789'.repeat(20)}`);
    const { id, kind } = accepted(await upload(b, body, { kind: 'sound', name: 'Дождь.mp3' }));
    assert.equal(kind, 'sound');
    const part = async (range: string, extra: http.OutgoingHttpHeaders = {}) => request(b.port, { path: `/media/${id}`, headers: { Range: range, ...extra } });
    const whole = await request(b.port, { path: `/media/${id}` });
    assert.deepEqual([whole.status, whole.headers['content-type'], whole.headers['accept-ranges']], [200, 'audio/mpeg', 'bytes']);
    for (const [range, from, to] of [['bytes=0-1', 0, 1], ['bytes=10-', 10, 203], ['bytes=-5', 199, 203], ['bytes=200-9999', 200, 203]] as const) {
      const r = await part(range);
      assert.equal(r.status, 206, range);
      assert.equal(r.headers['content-range'], `bytes ${from}-${to}/204`);
      assert.ok(r.body.equals(body.subarray(from, to + 1)), range);
    }
    assert.equal((await part('bytes=204-')).status, 416);
    assert.equal((await part('bytes=204-')).headers['content-range'], 'bytes */204');
    for (const range of ['bytes=0-1,4-5', 'bytes=5-2', 'bytes=-', 'lines=1-2']) assert.equal((await part(range)).status, 200, range);
    assert.equal((await part('bytes=0-1', { 'If-Range': '"other"' })).status, 200, 'another file: the whole of this one');
    assert.equal((await part('bytes=0-1', { 'If-Range': `"${id}"` })).status, 206);
  });

  test('a sound is the GM\'s to upload, and what is no sound is told by its name', async (t) => {
    const b = await bench(t);
    assert.deepEqual(b.assets.ticket(ANYA, 'sound', 10, switches({ playerUploads: true, playerModels: true })), { ok: false, code: 'forbidden' });
    assert.match(refusedWith(await upload(b, png(5, 5), { kind: 'sound' }), 415, 'type'), /звук MP3, Ogg или M4A, а это картинка/);
    assert.match(refusedWith(await upload(b, Buffer.from('OggS and more'), { kind: 'image' }), 415, 'type'), /а это звук/);
  });

  test('a path that is not an asset id never reaches the disk', async (t) => {
    const b = await bench(t);
    fs.writeFileSync(path.join(b.dir, 'secret.json'), '{}');
    const { id } = accepted(await upload(b, png(5, 5)));
    const paths = [
      '/media/..%2fsecret.json',
      '/media/..%2f..%2fserver%2f.gm-key',
      '/media/..%5c..%5csecret.json',
      `/media/${'a'.repeat(300)}.png`,
      `/media/${id.toUpperCase()}`,
      `/media/${id}/x`,
      `/media/${id}%00`,
      `/media/x${id}`,
      '/media/',
      `/media/${'0'.repeat(20)}.png`,
      `/media/${'0'.repeat(20)}.gif`,
    ];
    for (const p of paths) {
      const r = await request(b.port, { path: p });
      assert.equal(r.status, 404, p);
      assert.equal(r.body.toString(), 'Not found', p);
    }
    assert.equal((await request(b.port, { path: `/media/${id}` })).status, 200);
  });

  test('a file put into assets/ by hand is adopted when asked for; a miss is remembered for five seconds', async (t) => {
    const b = await bench(t);
    const body = png(12, 12, 'by hand');
    const id = idOf(body, 'png');
    assert.equal((await request(b.port, { path: `/media/${id}` })).status, 404);
    fs.writeFileSync(path.join(b.dir, 'assets', id), body);
    assert.equal((await request(b.port, { path: `/media/${id}` })).status, 404, 'the miss is remembered');
    b.clock.now += 4999;
    assert.equal(b.assets.get(id), undefined);
    b.clock.now += 1;
    const r = await request(b.port, { path: `/media/${id}` });
    assert.equal(r.status, 200);
    assert.ok(r.body.equals(body));
    const meta = b.assets.list().find((m) => m.id === id);
    assert.deepEqual(meta && { name: meta.name, by: meta.by, kind: meta.kind, bytes: meta.bytes }, { name: id, by: 'tool', kind: 'image', bytes: body.length });

    const other = glb({ asset: { version: '2.0' }, copied: true });
    const otherId = idOf(other, 'glb');
    fs.writeFileSync(path.join(b.dir, 'assets', otherId), other);
    assert.equal(b.assets.get(otherId)?.kind, 'model', 'adopted for a reference check as well');
    assert.equal(b.added.length, 0, 'adopting is not an upload');
  });

  test('a file that vanished from disk answers 404', async (t) => {
    const b = await bench(t);
    const { id } = accepted(await upload(b, png(5, 5, 'gone')));
    fs.rmSync(path.join(b.dir, 'assets', id));
    assert.equal((await request(b.port, { path: `/media/${id}` })).status, 404);
  });
});

// ── The inbox ────────────────────────────────────────────────────────────────

describe('campaign/inbox', () => {
  test('a file that is still growing is taken only once it holds still, then moved into assets', async (t) => {
    const b = await bench(t);
    const body = png(800, 600, 'dragon');
    const file = path.join(b.dir, 'inbox', 'dragon.png');
    fs.writeFileSync(file, body.subarray(0, 10));
    await b.assets.scanInbox();
    fs.appendFileSync(file, body.subarray(10));
    await b.assets.scanInbox();
    assert.deepEqual(assetFiles(b), [], 'not while it changes');
    assert.ok(fs.existsSync(file));
    await b.assets.scanInbox();
    const id = idOf(body, 'png');
    assert.deepEqual(assetFiles(b), [id]);
    assert.ok(fs.readFileSync(path.join(b.dir, 'assets', id)).equals(body));
    assert.deepEqual(b.files('inbox'), []);
    assert.deepEqual(b.added, [{ id, kind: 'image', bytes: body.length, name: 'dragon.png', by: 'inbox', at: START, w: 800, h: 600 }]);
    assert.deepEqual(b.notices, [{ level: 'info', code: 'asset-added', text: 'Принят файл dragon.png', file: 'inbox/dragon.png' }]);
    assert.deepEqual(b.problems, []);
    await b.assets.scanInbox();
    await b.assets.scanInbox();
    assert.equal(b.notices.length, 1, 'its own move is not news');
  });

  test('a file that fails stays, becomes a problem, and is not read again until it changes', async (t) => {
    const b = await bench(t);
    const file = path.join(b.dir, 'inbox', 'notes.txt');
    fs.writeFileSync(file, 'не картинка');
    await b.assets.scanInbox();
    await b.assets.scanInbox();
    assert.ok(fs.existsSync(file));
    assert.equal(b.problems.length, 1);
    const { file: where, p } = b.problems[0];
    assert.equal(where, 'inbox/notes.txt');
    assert.ok(p);
    assert.deepEqual({ ...p, issues: [] }, {
      file: 'inbox/notes.txt', kind: 'asset', level: 'error', issues: [], at: START, entity: null, serving: 'nothing', pending: false, actions: [],
    });
    assert.equal(p.issues.length, 1);
    assert.equal(p.issues[0].level, 'error');
    assert.equal(p.issues[0].path, '');
    assert.ok(p.issues[0].msg.length > 0);
    assert.equal(b.notices.length, 1);
    assert.equal(b.notices[0].code, 'asset-rejected');
    assert.equal(b.notices[0].file, 'inbox/notes.txt');
    assert.ok(b.notices[0].text.startsWith('Файл notes.txt не принят: '), b.notices[0].text);
    await b.assets.scanInbox();
    await b.assets.scanInbox();
    assert.equal(b.problems.length, 1, 'not looked at again while it stays the same');
    assert.equal(b.notices.length, 1);

    const body = png(5, 5, 'now a picture');
    fs.writeFileSync(file, body);
    await b.assets.scanInbox();
    await b.assets.scanInbox();
    assert.deepEqual(assetFiles(b), [idOf(body, 'png')]);
    assert.deepEqual(b.problems.at(-1), { file: 'inbox/notes.txt', p: null });
    assert.equal(b.notices.at(-1)?.code, 'asset-added');
  });

  test('taking a refused file out of the inbox clears its problem', async (t) => {
    const b = await bench(t);
    const file = path.join(b.dir, 'inbox', 'page.html');
    fs.writeFileSync(file, HTML);
    await b.assets.scanInbox();
    await b.assets.scanInbox();
    assert.ok(b.problems.at(-1)?.p);
    fs.rmSync(file);
    await b.assets.scanInbox();
    await b.assets.scanInbox();
    assert.deepEqual(b.problems.at(-1), { file: 'inbox/page.html', p: null });
  });

  test('the inbox takes files with the inbox caps', async (t) => {
    const calls: GlbCaps[] = [];
    const hooks: SchemaHooks = { ...PERMISSIVE_HOOKS, glb: (_data, caps) => (calls.push({ ...caps }), { ok: true, triangles: 10, draws: 1 }) };
    const b = await bench(t, { hooks });
    fs.writeFileSync(path.join(b.dir, 'inbox', 'map.png'), png(4096, 4096));
    fs.writeFileSync(path.join(b.dir, 'inbox', 'huge.png'), png(4097, 10));
    fs.writeFileSync(path.join(b.dir, 'inbox', 'statue.glb'), glb());
    await b.assets.scanInbox();
    await b.assets.scanInbox();
    assert.deepEqual(assetFiles(b).sort(), [idOf(png(4096, 4096), 'png'), idOf(glb(), 'glb')].sort());
    assert.deepEqual(calls, [{ bytes: 32_000_000, triangles: 300_000, draws: 64, unpacked: LIMITS.glbUnpacked.inbox }]);
    assert.deepEqual(b.files('inbox'), ['huge.png']);
    assert.equal(b.problems.at(-1)?.file, 'inbox/huge.png');
  });

  test('with the real hook a model without geometry in the inbox is a problem with the hook text', async (t) => {
    const b = await bench(t, { hooks: HOOKS });
    fs.writeFileSync(path.join(b.dir, 'inbox', 'dragon.glb'), glb());
    await b.assets.scanInbox();
    await b.assets.scanInbox();
    assert.deepEqual(assetFiles(b), []);
    assert.equal(b.problems.at(-1)?.p?.issues[0].msg, 'В модели нет геометрии');
  });

  test('a file dropped again after it was taken in is kept once, and leaves the inbox too', async (t) => {
    const b = await bench(t);
    const body = png(5, 5, 'again');
    accepted(await upload(b, body, { name: 'upload.png' }));
    fs.writeFileSync(path.join(b.dir, 'inbox', 'copy.png'), body);
    await b.assets.scanInbox();
    await b.assets.scanInbox();
    assert.deepEqual(assetFiles(b), [idOf(body, 'png')]);
    assert.deepEqual(b.files('inbox'), []);
    assert.equal(b.assets.get(idOf(body, 'png'))?.name, 'upload.png', 'the first name stays');
    assert.equal(b.added.length, 1);
  });

  test('the folder files of the system are left alone', async (t) => {
    const b = await bench(t);
    fs.writeFileSync(path.join(b.dir, 'inbox', 'desktop.ini'), '[.ShellClassInfo]');
    fs.writeFileSync(path.join(b.dir, 'inbox', 'Thumbs.db'), 'x');
    fs.writeFileSync(path.join(b.dir, 'inbox', '.DS_Store'), 'x');
    await b.assets.scanInbox();
    await b.assets.scanInbox();
    assert.deepEqual(b.problems, []);
    assert.deepEqual(b.notices, []);
  });
});

// ── The index ────────────────────────────────────────────────────────────────

describe('campaign/assets/index.json', () => {
  const one = png(30, 30, 'one');
  const two = jpeg(40, 40);
  const ONE = idOf(one, 'png');
  const TWO = idOf(two, 'jpg');
  const putFiles = (dir: string) => {
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'assets', ONE), one);
    fs.writeFileSync(path.join(dir, 'assets', TWO), two);
  };
  const entry = (id: string, bytes: number, extra: Record<string, unknown> = {}) => ({
    id, kind: id.endsWith('.glb') ? 'model' : 'image', bytes, name: `name of ${id.slice(0, 4)}`, by: 'gm', at: START - 1000, ...extra,
  });

  test('without an index the files of the folder are listed with their id as name', async (t) => {
    const b = await bench(t, { prepare: putFiles });
    const byId = new Map(b.assets.list().map((m) => [m.id, m]));
    assert.deepEqual([...byId.keys()].sort(), [ONE, TWO].sort());
    const first = byId.get(ONE);
    assert.ok(first);
    assert.deepEqual({ ...first, at: 0 }, { id: ONE, kind: 'image', bytes: one.length, name: ONE, by: 'tool', at: 0 });
    assert.ok(Number.isInteger(first.at));
    await b.close();
    assert.deepEqual(Object.keys(readIndex(b)).sort(), [ONE, TWO].sort());
  });

  test('entries of files that are gone are dropped, the others keep their names', async (t) => {
    const gone = idOf(Buffer.from('gone'), 'webp');
    const b = await bench(t, {
      prepare: (dir) => {
        putFiles(dir);
        fs.writeFileSync(path.join(dir, 'assets', 'index.json'), JSON.stringify({ v: 1, items: { [ONE]: entry(ONE, one.length), [gone]: entry(gone, 4) } }));
      },
    });
    const byId = new Map(b.assets.list().map((m) => [m.id, m]));
    assert.deepEqual([...byId.keys()].sort(), [ONE, TWO].sort());
    assert.equal(byId.get(ONE)?.name, `name of ${ONE.slice(0, 4)}`);
    assert.equal(byId.get(TWO)?.name, TWO);
    assert.equal(b.assets.get(gone), undefined);
  });

  test('a broken index is set aside and rebuilt from the folder', async (t) => {
    const b = await bench(t, {
      prepare: (dir) => {
        putFiles(dir);
        fs.writeFileSync(path.join(dir, 'assets', 'index.json'), '{ "v": 1, "items": ');
      },
    });
    assert.deepEqual(b.assets.list().map((m) => m.name).sort(), [ONE, TWO].sort());
    assert.ok(b.files('backups/assets/index').some((n) => n.endsWith('.corrupt.json')), 'the broken bytes are kept');
    await b.close();
    assert.deepEqual(Object.keys(readIndex(b)).sort(), [ONE, TWO].sort());
  });

  test('messages carry only the members of AssetMeta, and the file keeps what it does not know', async (t) => {
    const b = await bench(t, {
      prepare: (dir) => {
        putFiles(dir);
        fs.writeFileSync(
          path.join(dir, 'assets', 'index.json'),
          JSON.stringify({ v: 1, items: { [ONE]: entry(ONE, one.length, { w: 30, h: 30, note: 'hand-written' }) }, owner: 'kept' }),
        );
      },
    });
    const listed = b.assets.list().find((m) => m.id === ONE);
    assert.deepEqual(listed, { id: ONE, kind: 'image', bytes: one.length, name: `name of ${ONE.slice(0, 4)}`, by: 'gm', at: START - 1000, w: 30, h: 30 });
    assert.deepEqual(b.assets.get(ONE), listed);
    const fresh = accepted(await upload(b, png(5, 5, 'new')));
    await b.close();
    const text = fs.readFileSync(path.join(b.dir, 'assets', 'index.json'), 'utf8');
    const stored = JSON.parse(text) as { owner: string; items: Record<string, Record<string, unknown>> };
    assert.equal(stored.items[ONE].note, 'hand-written');
    assert.equal(stored.owner, 'kept');
    assert.deepEqual(stored.items[fresh.id], { ...fresh });
    assert.ok(text.endsWith('\n') && !text.includes('\r'));
    assert.ok(text.startsWith('{\n  "v": 1,\n  "items": {'));
  });

  test('part files of an earlier run are cleared at open', async (t) => {
    const b = await bench(t, {
      prepare: (dir) => {
        fs.mkdirSync(path.join(dir, '.runtime', 'uploads'), { recursive: true });
        fs.writeFileSync(path.join(dir, '.runtime', 'uploads', 'left-over.part'), 'half a file');
      },
    });
    assert.deepEqual(b.files('.runtime/uploads'), []);
  });
});

// ── ingest ───────────────────────────────────────────────────────────────────

describe('ingest', () => {
  test('a local file is checked with the given caps, copied or moved into assets, and indexed', async (t) => {
    const b = await bench(t);
    const source = path.join(ROOT, `source-${benches}.png`);
    const body = png(100, 50, 'seed');
    fs.writeFileSync(source, body);
    const copied = await b.assets.ingest(source, { by: 'tool', name: 'Рин.png', caps: UPLOAD_CAPS.gm, move: false });
    if (!copied.ok) assert.fail(JSON.stringify(copied.issues));
    assert.deepEqual(copied.value, { id: idOf(body, 'png'), kind: 'image', bytes: body.length, name: 'Рин.png', by: 'tool', at: START, w: 100, h: 50 });
    assert.ok(fs.existsSync(source), 'a copy leaves the source');
    assert.ok(fs.readFileSync(path.join(b.dir, 'assets', copied.value.id)).equals(body));
    assert.deepEqual(b.added, [copied.value]);

    const moved = path.join(ROOT, `moved-${benches}.webp`);
    fs.writeFileSync(moved, webp(64, 64));
    const r = await b.assets.ingest(moved, { by: 'tool', name: 'moved.webp', caps: UPLOAD_CAPS.gm, move: true });
    assert.ok(r.ok);
    assert.ok(!fs.existsSync(moved), 'a move takes the source away');
  });

  test('ingest refuses what an upload would, with an issue that says why', async (t) => {
    const b = await bench(t);
    const write = (name: string, bytes: Buffer) => {
      const file = path.join(ROOT, `${benches}-${name}`);
      fs.writeFileSync(file, bytes);
      return file;
    };
    const issueOf = async (file: string, caps = UPLOAD_CAPS.gm) => {
      const r = await b.assets.ingest(file, { by: 'tool', name: 'x', caps, move: true });
      if (r.ok) assert.fail(`accepted ${file}`);
      assert.equal(r.issues[0].level, 'error');
      assert.ok(fs.existsSync(file), 'a refused file stays where it is');
      return r.issues[0].code;
    };
    assert.equal(await issueOf(write('text.png', Buffer.from('plain text'))), 'format');
    assert.equal(await issueOf(write('big.png', png(5, 5, 'z'.repeat(200))), { ...UPLOAD_CAPS.gm, image: 100 }), 'size');
    assert.equal(await issueOf(write('wide.png', png(3000, 10)), UPLOAD_CAPS.player), 'range');
    const missing = await b.assets.ingest(path.join(ROOT, 'no-such-file.png'), { by: 'tool', name: 'x', caps: UPLOAD_CAPS.gm, move: false });
    assert.equal(missing.ok, false);
    assert.deepEqual(assetFiles(b), []);
  });

  test('a model hook that throws or answers no verdict has not judged the model: a hook issue; its own refusal is format', async (t) => {
    const issueOf = async (glbHook: SchemaHooks['glb']) => {
      const b = await bench(t, { hooks: { ...PERMISSIVE_HOOKS, glb: glbHook } });
      const file = path.join(ROOT, `${benches}-model.glb`);
      fs.writeFileSync(file, glb());
      const r = await b.assets.ingest(file, { by: 'tool', name: 'model.glb', caps: UPLOAD_CAPS.gm, move: false });
      if (r.ok) assert.fail('a model the hook did not accept was taken');
      assert.deepEqual(assetFiles(b), []);
      return [r.issues[0].code, r.issues[0].msg];
    };
    const throwing = (): GlbVerdict => {
      throw new Error('boom');
    };
    assert.deepEqual(await issueOf(throwing), ['hook', 'модель не удалось проверить']);
    assert.deepEqual(await issueOf(() => null as unknown as GlbVerdict), ['hook', 'модель не удалось проверить']);
    assert.deepEqual(await issueOf(() => ({ ok: false, msg: 'Слишком много треугольников' })), ['format', 'Слишком много треугольников']);
  });

  test('UPLOAD_CAPS follow LIMITS for every kind of uploader', () => {
    assert.deepEqual(UPLOAD_CAPS.player, { image: 4_000_000, model: 8_000_000, sound: 0, side: 2_048, tris: 60_000, draws: 24, unpacked: 64_000_000, strict: true });
    assert.deepEqual(UPLOAD_CAPS.gm, { image: 40_000_000, model: 24_000_000, sound: 60_000_000, side: 16_000, tris: 300_000, draws: 64, unpacked: 200_000_000 });
    assert.deepEqual(UPLOAD_CAPS.inbox, { image: 24_000_000, model: 32_000_000, sound: 60_000_000, side: 4_096, tris: 300_000, draws: 64, unpacked: 200_000_000 });
  });
});
