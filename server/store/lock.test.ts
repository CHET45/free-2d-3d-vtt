import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { heldBy, takeLock } from './lock.ts';

const ROOT = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'store-lock-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
let rooms = 0;
const campaign = () => path.join(ROOT, String(++rooms), 'campaign');
const lockFile = (dir: string) => path.join(dir, '.runtime', 'server.lock');
const HOUR = 3_600_000;

test('a second server of another living process on the same campaign is refused, with its pid, port and scene', async () => {
  const dir = campaign();
  const first = await takeLock(dir, { scene: 'example', port: 3100 }, { pid: 1111, alive: () => true });
  await assert.rejects(takeLock(dir, { scene: 'other', port: 3101 }, { pid: 2222, alive: (pid) => pid === 1111 }), (e: Error) => {
    assert.match(e.message, /1111/);
    assert.match(e.message, /3100/);
    assert.match(e.message, /example/);
    return true;
  });
  first.release();
  assert.equal(fs.existsSync(lockFile(dir)), false);
  (await takeLock(dir, { scene: 'other', port: 3101 }, { pid: 2222, alive: () => true })).release();
});

test('a lock left by a process that is gone is taken over', async () => {
  const dir = campaign();
  await takeLock(dir, { scene: 'example', port: 3100 }, { pid: 1111, alive: () => true });
  const second = await takeLock(dir, { scene: 'example', port: 3101 }, { pid: 2222, alive: () => false });
  assert.equal(JSON.parse(fs.readFileSync(lockFile(dir), 'utf8')).pid, 2222);
  second.release();
});

test('a lock whose pid another process took after a hard kill or a reboot is taken over: nothing listens on its port', async () => {
  const dir = campaign();
  // a server that ran an hour ago on a free port; Windows gave its pid to another living process since
  const gone = net.createServer();
  await new Promise<void>((done) => gone.listen(0, '127.0.0.1', done));
  const port = (gone.address() as AddressInfo).port;
  await new Promise<void>((done) => gone.close(() => done()));
  fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
  fs.writeFileSync(lockFile(dir), JSON.stringify({ pid: 1111, scene: 'example', port, at: new Date(Date.now() - HOUR).toISOString(), token: 'x' }));
  const alive = (pid: number) => pid === 1111;
  assert.equal(await heldBy(dir, { pid: 2222, alive }), null, 'restore is not refused for it');
  const mine = await takeLock(dir, { scene: 'example', port: 3101 }, { pid: 2222, alive });
  assert.equal(JSON.parse(fs.readFileSync(lockFile(dir), 'utf8')).pid, 2222);
  mine.release();
});

test('a living server that listens on its port keeps its lock, however old; a lock just taken is trusted before its server listens', async () => {
  const dir = campaign();
  const live = net.createServer();
  await new Promise<void>((done) => live.listen(0, '127.0.0.1', done));
  const port = (live.address() as AddressInfo).port;
  try {
    fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
    fs.writeFileSync(lockFile(dir), JSON.stringify({ pid: 1111, scene: 'example', port, at: new Date(Date.now() - HOUR).toISOString(), token: 'x' }));
    const alive = (pid: number) => pid === 1111;
    await assert.rejects(takeLock(dir, { scene: 'other', port: 3101 }, { pid: 2222, alive }), /1111/);
    assert.deepEqual(await heldBy(dir, { pid: 2222, alive }), { pid: 1111, port, scene: 'example' });
  } finally {
    await new Promise<void>((done) => live.close(() => done()));
  }
  // a server that is still opening its files has not bound its port yet
  const other = campaign();
  await takeLock(other, { scene: 'example', port }, { pid: 1111, alive: () => true });
  await assert.rejects(takeLock(other, { scene: 'other', port: 3101 }, { pid: 2222, alive: () => true }), /1111/);
});

test('release leaves a lock that is not its own', async () => {
  const dir = campaign();
  const first = await takeLock(dir, { scene: 'example' }, { pid: 1111, alive: () => false });
  await takeLock(dir, { scene: 'example' }, { pid: 2222, alive: () => false });
  first.release();
  assert.equal(JSON.parse(fs.readFileSync(lockFile(dir), 'utf8')).pid, 2222);
});

test('a broken lock file is taken over', async () => {
  const dir = campaign();
  fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
  fs.writeFileSync(lockFile(dir), '{ half');
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(lockFile(dir), old, old);
  (await takeLock(dir, { scene: 'example' }, { pid: 2222, alive: () => true })).release();
});

test('an empty lock another start has just created is waited for, never taken as broken', async () => {
  const dir = campaign();
  const file = lockFile(dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // the other start made the file a moment ago and writes its content now
  fs.writeFileSync(file, '');
  const held = JSON.stringify({ pid: 1111, scene: 'example', port: 3100, at: new Date().toISOString(), token: 'other' });
  const writer = setTimeout(() => fs.writeFileSync(file, `${held}\n`), 300);
  try {
    await assert.rejects(takeLock(dir, { scene: 'other' }, { pid: 2222, alive: (pid) => pid === 1111 }), /1111/);
  } finally {
    clearTimeout(writer);
  }
});

test('an empty lock that stays empty is broken and taken over', async () => {
  const dir = campaign();
  const file = lockFile(dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(file, old, old);
  (await takeLock(dir, { scene: 'other' }, { pid: 2222, alive: () => true })).release();
  assert.equal(fs.existsSync(file), false);
});

test('a server on one address of the network is asked at that address', async () => {
  const dir = campaign();
  fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
  const asked: unknown[] = [];
  const probe = { pid: 2222, alive: (pid: number) => pid === 1111, listening: async (port: number, host?: string) => (asked.push([port, host]), true) };
  (await takeLock(dir, { scene: 'example', port: 3100, host: '192.168.1.5' }, { pid: 1111, alive: () => true }));
  const held = JSON.parse(fs.readFileSync(lockFile(dir), 'utf8'));
  assert.equal(held.host, '192.168.1.5');
  fs.writeFileSync(lockFile(dir), JSON.stringify({ ...held, at: new Date(Date.now() - HOUR).toISOString() }));
  await assert.rejects(takeLock(dir, { scene: 'other', port: 3101 }, probe), /1111/);
  assert.deepEqual(asked, [[3100, '192.168.1.5']]);
});

test('a living server bound to an address other than 127.0.0.1 keeps its lock', async (t) => {
  const own = Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal)?.address;
  if (!own) return t.skip('this computer has no address of a network');
  const dir = campaign();
  const live = net.createServer();
  await new Promise<void>((done) => live.listen(0, own, done));
  const port = (live.address() as AddressInfo).port;
  try {
    fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
    fs.writeFileSync(lockFile(dir), JSON.stringify({ pid: 1111, scene: 'example', port, host: own, at: new Date(Date.now() - HOUR).toISOString(), token: 'x' }));
    await assert.rejects(takeLock(dir, { scene: 'other', port: 3101 }, { pid: 2222, alive: (pid) => pid === 1111 }), /1111/);
  } finally {
    await new Promise<void>((done) => live.close(() => done()));
  }
});
