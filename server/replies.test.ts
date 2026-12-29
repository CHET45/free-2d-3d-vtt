// A server that closes with answers on their way: each goes out whole, and no kept connection holds the close.

import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { hangUp, watchReplies } from './replies.ts';
import type { Replies } from './replies.ts';
import { connectClient, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';

// the close waits by timers that keep no process awake, and Node 22 ends a test nothing keeps awake
let awake: ReturnType<typeof setInterval>;
before(() => {
  awake = setInterval(() => {}, 1_000);
});
after(() => {
  clearInterval(awake);
  removeScratch();
});

/** Node keeps a connection five seconds for the next request; far under that is «at once» on the busiest computer. */
const SOON_MS = 3_000;
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

async function serve(handle: (req: http.IncomingMessage, res: http.ServerResponse) => void) {
  const server = http.createServer(handle);
  const replies = watchReplies(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { server, replies, port: (server.address() as AddressInfo).port };
}
const close = async (server: http.Server, replies: Replies): Promise<number> => {
  const t = performance.now();
  replies.end();
  await replies.sent();
  await new Promise<void>((done) => server.close(() => done()));
  return performance.now() - t;
};

/** A connection written to by hand; `text`: all that came, `ended`: once the server let it go. */
function connect(port: number) {
  const socket = net.connect(port, '127.0.0.1');
  const c = { socket, text: '', broken: '', ended: new Promise<void>((done) => socket.once('close', () => done())) };
  socket.setEncoding('latin1');
  socket.on('data', (chunk: string) => (c.text += chunk));
  socket.on('error', (e: NodeJS.ErrnoException) => (c.broken = e.code ?? e.message));
  return c;
}

test('an answer that is not ready when the server closes goes out, and its connection with it', async () => {
  let asked: () => void = () => {};
  const came = new Promise<void>((done) => (asked = done));
  const s = await serve((_req, res) => {
    asked();
    setTimeout(() => res.end('ready'), 100);
  });
  const c = connect(s.port);
  c.socket.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n');
  await came;
  assert.ok(await close(s.server, s.replies) < SOON_MS);
  await c.ended;
  assert.match(c.text, /^HTTP\/1\.1 200 .*\r\nConnection: close\r\n.*ready/s);
  assert.equal(c.broken, '');
});

test('an answer whose beginning is out already is written to its end', async () => {
  const size = 6_000_000;
  let begun: () => void = () => {};
  const begins = new Promise<void>((done) => (begun = done));
  const s = await serve((_req, res) => {
    res.writeHead(200, { 'Content-Length': size });
    res.write(Buffer.alloc(size / 2, 'a'));
    begun();
    setTimeout(() => res.end(Buffer.alloc(size / 2, 'b')), 100);
  });
  const c = connect(s.port);
  c.socket.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n');
  await begins;
  assert.ok(await close(s.server, s.replies) < SOON_MS);
  await c.ended;
  assert.equal(c.text.length - c.text.indexOf('\r\n\r\n') - 4, size);
});

test('a client that is still sending gets the answer it is refused with', async () => {
  let asked: () => void = () => {};
  const came = new Promise<void>((done) => (asked = done));
  const s = await serve((_req, res) => {
    // as an upload refused before its body is read: Node reads the rest and throws it away
    setTimeout(() => res.writeHead(413).end('refused'), 50);
    asked();
  });
  const c = connect(s.port);
  const [piece, pieces] = [Buffer.alloc(100_000), 10];
  c.socket.write(`POST / HTTP/1.1\r\nHost: x\r\nContent-Length: ${piece.length * pieces}\r\n\r\n`);
  await came;
  const closing = close(s.server, s.replies);
  for (let i = 0; i < pieces; i++) {
    c.socket.write(piece);
    await sleep(20);
  }
  assert.ok(await closing < SOON_MS);
  await c.ended;
  assert.match(c.text, /^HTTP\/1\.1 413 .*refused/s);
  assert.equal(c.broken, '');
});

test('a request that comes on an old connection after the close has begun is answered and ends it', async () => {
  const s = await serve((_req, res) => void setTimeout(() => res.end('ok'), 60));
  const c = connect(s.port);
  c.socket.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n');
  while (!c.text.includes('ok')) await sleep(5);
  assert.match(c.text, /Connection: keep-alive/);
  s.replies.end();
  c.text = '';
  c.socket.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n');
  while (!c.text.includes('ok')) await sleep(5);
  assert.match(c.text, /Connection: close/);
  await c.ended;
  assert.ok(await close(s.server, s.replies) < SOON_MS);
});

test('a table that closes for another scene does not wait for the connection a page has just asked on', async () => {
  const campaignDir = path.join(scratch('replies-table'), 'campaign');
  writeCampaign(campaignDir, {});
  let asked: () => void = () => {};
  const came = new Promise<void>((done) => (asked = done));
  const t = await startTable({
    campaignDir,
    route(_req, res, p) {
      if (p !== '/scene.json') return false;
      asked();
      setTimeout(() => res.end('{}'), 50);
      return true;
    },
  });
  const mio = await connectClient(t.url, { name: 'Мио', key: null });
  const c = connect(Number(new URL(t.url).port));
  c.socket.write('GET /scene.json HTTP/1.1\r\nHost: x\r\n\r\n');
  await came;
  const from = performance.now();
  await t.close();
  assert.ok(performance.now() - from < SOON_MS);
  await c.ended;
  assert.match(c.text, /Connection: close.*\{\}$/s);
  mio.close();
});

/** A page whose device sleeps: the link stands, and nobody answers on it. `reads`: whether it takes what is sent. */
async function asleep(url: string, reads: boolean) {
  const c = connect(Number(new URL(url).port));
  c.socket.write('GET /socket.io/?EIO=4&transport=websocket HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n');
  while (!c.text.includes('pingInterval')) await sleep(5);
  if (!reads) c.socket.pause();
  return c;
}

test('a table that closes for another scene does not wait for a phone that sleeps', async () => {
  const campaignDir = path.join(scratch('replies-asleep'), 'campaign');
  writeCampaign(campaignDir, {});
  const t = await startTable({ campaignDir });
  const [phone, tablet] = [await asleep(t.url, true), await asleep(t.url, false)];
  const mio = await connectClient(t.url, { name: 'Мио', key: null });
  const from = performance.now();
  await t.close();
  assert.ok(performance.now() - from < SOON_MS);
  await mio.dropped();
  await phone.ended;
  tablet.socket.destroy();
});

test('a silent link is not cut while something is still on its way to it', async () => {
  let over: () => void = () => {};
  const closed = new Promise<void>((done) => (over = done));
  const cut: string[] = [];
  const link = (name: string, readyState: number, bufferedAmount: number) => ({ name, readyState, bufferedAmount, terminate: () => void cut.push(name) });
  const [busy, idle, open] = [link('busy', 2, 10), link('idle', 2, 0), link('open', 1, 0)];
  const all = hangUp([busy, idle, open], closed);
  while (cut.length === 0) await sleep(20);
  await sleep(200);
  assert.deepEqual(cut, ['idle']);
  busy.bufferedAmount = 0;
  while (cut.length === 1) await sleep(20);
  assert.deepEqual(cut, ['idle', 'busy']);
  over();
  await all;
  assert.equal(cut.length, 2);
});
