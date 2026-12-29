import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { heldBy, takeLock } from './lock.ts';
import type { LockProbe } from './lock.ts';

const ROOT = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'store-lock-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
let rooms = 0;
const campaign = () => path.join(ROOT, String(++rooms), 'campaign');
const lockFile = (dir: string) => path.join(dir, '.runtime', 'server.lock');
const HOUR = 3_600_000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A beat and a watch short enough for a test. */
const FAST = { beatMs: 40, watchMs: 200 };
/** This computer started long ago: a runner of CI was started minutes ago, and an older lock is one of before its start. */
const LONG_UP = { boot: Date.now() - 7 * 24 * HOUR };
/** Polls, since a busy machine does everything late. */
const until = async (yes: () => boolean) => {
  for (let i = 0; i < 200 && !yes(); i++) await pause(50);
};
const read = (dir: string) => JSON.parse(fs.readFileSync(lockFile(dir), 'utf8'));
/** A lock some server left: its beat `ago` ms old. */
function left(dir: string, ago: number, more: Record<string, unknown> = {}) {
  const at = new Date(Date.now() - ago).toISOString();
  fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
  fs.writeFileSync(lockFile(dir), JSON.stringify({ pid: 1111, scene: 'example', port: 3100, at, beat: at, token: 'x', machine: 'box-a', ...more }));
}
/** Takes the lock if it can; answers whether it did. */
async function takes(dir: string, probe: LockProbe, run?: string): Promise<boolean> {
  try {
    (await takeLock(dir, { scene: 'other', port: 3100, run }, probe)).release();
    return true;
  } catch (e) {
    assert.match((e as Error).message, /уже открыта другим сервером/);
    return false;
  }
}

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
  const second = await takeLock(dir, { scene: 'example', port: 3101 }, { ...FAST, pid: 2222, alive: () => false });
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
    await assert.rejects(takeLock(dir, { scene: 'other', port: 3101 }, { ...LONG_UP, pid: 2222, alive }), /1111/);
    assert.deepEqual(await heldBy(dir, { ...LONG_UP, pid: 2222, alive }), { pid: 1111, port, scene: 'example' });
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
  await takeLock(dir, { scene: 'example' }, { ...FAST, pid: 2222, alive: () => false });
  first.release();
  assert.equal(JSON.parse(fs.readFileSync(lockFile(dir), 'utf8')).pid, 2222);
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
    await assert.rejects(takeLock(dir, { scene: 'other', port: 3101 }, { ...LONG_UP, pid: 2222, alive: (pid) => pid === 1111 }), /1111/);
  } finally {
    await new Promise<void>((done) => live.close(() => done()));
  }
});

// Another computer or container on the same campaign folder: pids and ports mean nothing there, the beat does.
test('a server of another machine that beats keeps its lock, and the refusal names that machine', async () => {
  const dir = campaign();
  const theirs = await takeLock(dir, { scene: 'example', port: 3100 }, { ...FAST, pid: 1111, machine: 'box-a', alive: () => true });
  try {
    const told: string[] = [];
    // the same pid on this machine means nothing: it is another computer's process
    await assert.rejects(takeLock(dir, { scene: 'other', port: 3100, waiting: (l) => told.push(l) }, { ...FAST, pid: 1111, machine: 'box-b', alive: () => false }), /box-a/);
    assert.match(told.join(), /box-a/);
    assert.equal(await heldBy(dir, { pid: 2222, machine: 'box-b' }), null, 'not taken for a table running on this computer');
  } finally {
    theirs.release();
  }
});

test('a lock of another machine whose server fell or whose computer went off is taken over by itself', async () => {
  const dir = campaign();
  fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
  // written a moment ago by the other machine's clock, which says nothing here; it beats no more
  const now = new Date().toISOString();
  fs.writeFileSync(lockFile(dir), JSON.stringify({ pid: 1111, scene: 'example', port: 3100, at: now, beat: now, token: 'x', machine: 'box-a' }));
  const mine = await takeLock(dir, { scene: 'example', port: 3100 }, { ...FAST, pid: 1111, machine: 'box-b', alive: () => true });
  const held = JSON.parse(fs.readFileSync(lockFile(dir), 'utf8'));
  assert.equal(held.machine, 'box-b');
  mine.release();
});

test('a lock of this machine written before it started is stale, though its pid lives again', async () => {
  const dir = campaign();
  fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
  const beat = new Date(Date.now() - 10 * 60_000).toISOString();
  fs.writeFileSync(lockFile(dir), JSON.stringify({ pid: 1111, scene: 'example', port: 3100, at: beat, beat, token: 'x', machine: 'box-a' }));
  const probe = { ...FAST, pid: 2222, machine: 'box-a', alive: () => true, listening: async () => true, boot: Date.now() - 60_000 };
  assert.equal(await heldBy(dir, probe), null);
  (await takeLock(dir, { scene: 'example', port: 3100 }, probe)).release();
});

test('the lock beats while it is held and stops at release', async () => {
  const dir = campaign();
  const mine = await takeLock(dir, { scene: 'example' }, { beatMs: 20, pid: 1111, machine: 'box-a' });
  const first = read(dir).beat;
  await pause(120);
  assert.notEqual(read(dir).beat, first);
  assert.equal(read(dir).machine, 'box-a');
  mine.release();
  await pause(60);
  assert.equal(fs.existsSync(lockFile(dir)), false, 'no beat after release brings the file back');
});

test('a lock of an older version, without machine or beat, is this machine\'s as before', async () => {
  const dir = campaign();
  fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
  fs.writeFileSync(lockFile(dir), JSON.stringify({ pid: 1111, scene: 'example', port: 3100, at: new Date().toISOString(), token: 'x' }));
  await assert.rejects(takeLock(dir, { scene: 'other' }, { pid: 2222, machine: 'box-b', alive: (pid) => pid === 1111 }), /1111/);
  (await takeLock(dir, { scene: 'other' }, { pid: 2222, machine: 'box-b', alive: () => false })).release();
});


test('a beat long past is not believed for a pid and a port that answer: other programs may have them now', async () => {
  const here = { ...FAST, pid: 2222, machine: 'box-a', alive: () => true, listening: async () => true, boot: Date.now() - 7 * 24 * HOUR };
  for (const port of [3100, undefined]) {
    const dir = campaign();
    left(dir, HOUR, { port });
    assert.equal(await heldBy(dir, here), null, 'the tools ask takeLock, which watches');
    assert.equal(await takes(dir, here), true);
  }
});

test('two computers of one name on a shared folder: a server that beats is not taken over, whatever its pid says here', async () => {
  const dir = campaign();
  const theirs = await takeLock(dir, { scene: 'example', port: 3100 }, { ...FAST, pid: 1111, machine: 'ubuntu' });
  try {
    const here = { ...FAST, machine: 'ubuntu', alive: () => false, listening: async () => false };
    assert.equal(await takes(dir, { ...here, pid: 2222 }), false);
    // two containers of one name give their server the same pid too
    assert.equal(await takes(dir, { ...here, pid: 1111, alive: () => true, listening: async () => true }), false);
  } finally {
    theirs.release();
  }
});

test('how long a start waits for a lock left by a hard stop: not at all after a minute or for the same tools/run.mjs, else one beat', async () => {
  const dead = { ...FAST, machine: 'box-a', pid: 2222, alive: () => false };
  /** Whether the start watched the beat first; without that it asks nobody and waits for nothing. */
  const watched = async (dir: string, probe: LockProbe, run?: string) => {
    const told: string[] = [];
    (await takeLock(dir, { scene: 'other', run, waiting: (l) => told.push(l) }, probe)).release();
    return told.length > 0;
  };
  const cut = campaign();
  left(cut, 61_000);
  assert.equal(await watched(cut, dead), false, 'a power cut: the beat is old');
  const killed = campaign();
  left(killed, 3_000);
  assert.equal(await watched(killed, dead), true, 'a kill a moment ago');
  // the server before of the same tools/run.mjs, killed: the parent has seen it end, even if its pid lives again
  const next = campaign();
  left(next, 0, { run: 'evening' });
  assert.equal(await watched(next, { ...dead, alive: () => true, listening: async () => true }, 'evening'), false);
  // another tools/run.mjs is another table
  left(next, 0, { run: 'evening' });
  assert.equal(await takes(next, { ...dead, alive: () => true, listening: async () => true }, 'other'), false);
});

test('the clock set forward: a living, listening server keeps its lock, though its beat seems older than the start of the computer', async () => {
  const dir = campaign();
  const theirs = await takeLock(dir, { scene: 'example', port: 3100 }, { ...FAST, pid: 1111, machine: 'box-a' });
  try {
    const clock = () => Date.now() + HOUR;
    const probe = { ...FAST, pid: 2222, machine: 'box-a', alive: () => true, listening: async () => true, clock, boot: clock() - 600_000 };
    assert.equal(await takes(dir, probe), false);
  } finally {
    theirs.release();
  }
});

test('a lock file that went away is put back with the next beat', async () => {
  const dir = campaign();
  const lost: string[] = [];
  const mine = await takeLock(dir, { scene: 'example', lost: (l) => lost.push(l) }, { ...FAST, pid: 1111, machine: 'box-a' });
  const { token } = read(dir);
  fs.rmSync(path.dirname(lockFile(dir)), { recursive: true });
  const back = () => {
    try {
      return read(dir).token === token;
    } catch {
      return false;
    }
  };
  await until(back);
  assert.ok(back());
  // half a file nobody finishes, a file that cannot be read: nobody took the folder
  fs.writeFileSync(lockFile(dir), '{ half');
  await until(back);
  assert.ok(back());
  mine.release();
  assert.deepEqual(lost, []);
  assert.equal(fs.existsSync(lockFile(dir)), false);
});

test('the word that a lock was taken over counts though the lock file is this server\'s own', async () => {
  const dir = campaign();
  const lost: string[] = [];
  await takeLock(dir, { scene: 'example', lost: (l) => lost.push(l) }, { ...FAST, pid: 1111, machine: 'box-a' });
  // the other computer has played and gone; the sync tool brought its word and kept this server's lock file
  fs.writeFileSync(path.join(dir, '.runtime', 'locks-taken.json'), JSON.stringify([read(dir).token]));
  await until(() => lost.length > 0);
  assert.equal(lost.length, 1);
  assert.match(lost[0], /backups.*\.pending/);
  assert.equal(fs.existsSync(lockFile(dir)), false, 'the folder is free for the next start');
});

test('a server whose lock the next one of the same tools/run.mjs took hears it, should it live yet', async () => {
  const dir = campaign();
  const lost: string[] = [];
  await takeLock(dir, { scene: 'example', run: 'evening', lost: (l) => lost.push(l) }, { ...FAST, pid: 1111, machine: 'box-a' });
  const next = await takeLock(dir, { scene: 'other', run: 'evening' }, { beatMs: 60_000, pid: 2222, machine: 'box-a', alive: () => true });
  await until(() => lost.length > 0);
  assert.equal(lost.length, 1);
  assert.equal(read(dir).scene, 'other');
  next.release();
});

test('a server of a version before the beat on another computer: this one stops; its lock taken over before and brought back is only old', async () => {
  const dir = campaign();
  const lost: string[] = [];
  left(dir, 0, { token: 'old', beat: undefined, machine: undefined });
  await takeLock(dir, { scene: 'example', lost: (l) => lost.push(l) }, { ...FAST, pid: 2222, machine: 'box-a', alive: () => false });
  const { token } = read(dir);
  left(dir, 0, { token: 'old', beat: undefined, machine: undefined });
  await until(() => read(dir).token === token);
  assert.equal(read(dir).token, token);
  assert.deepEqual(lost, []);
  // that server wrote its lock just now: it does not beat, so nothing tells that it is gone
  left(dir, 0, { token: 'old, at work', beat: undefined, machine: undefined });
  await until(() => lost.length > 0);
  assert.equal(lost.length, 1);
  assert.match(lost[0], /прежней версии/);
  assert.equal(read(dir).token, 'old, at work');
});

test('no false alarm: a computer that slept, a clock set forth and back, a file that cannot be read for a while', async () => {
  const dir = campaign();
  const lost: string[] = [];
  let shift = 0;
  const mine = await takeLock(dir, { scene: 'example', lost: (l) => lost.push(l) }, { ...FAST, pid: 1111, machine: 'box-a', clock: () => Date.now() + shift });
  const { token } = read(dir);
  const beats = async () => {
    const { beat } = read(dir);
    await pause(150);
    assert.equal(read(dir).token, token);
    assert.notEqual(read(dir).beat, beat);
  };
  // nothing of this process runs for longer than the others watch
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600);
  await beats();
  for (shift of [HOUR, -HOUR]) await beats();
  // a folder in the place of the file: every read fails, as on a share that is away
  const kept = fs.readFileSync(lockFile(dir));
  fs.rmSync(lockFile(dir));
  fs.mkdirSync(lockFile(dir));
  await pause(400);
  fs.rmdirSync(lockFile(dir));
  fs.writeFileSync(lockFile(dir), kept);
  await beats();
  mine.release();
  assert.deepEqual(lost, []);
});

test('a folder kept by a sync tool: file times say nothing, a conflict copy is nobody\'s, an old lock brought back gives way', async () => {
  const dir = campaign();
  const lost: string[] = [];
  const mine = await takeLock(dir, { scene: 'example', port: 3100, lost: (l) => lost.push(l) }, { ...FAST, pid: 1111, machine: 'box-a' });
  const { token } = read(dir);
  const copy = path.join(path.dirname(lockFile(dir)), 'server-BOX-B.lock');
  fs.writeFileSync(copy, JSON.stringify({ ...read(dir), token: 'conflict', machine: 'box-b' }));
  // whatever time the file shows, the beat inside is what counts
  const lie = setInterval(() => {
    try {
      fs.utimesSync(lockFile(dir), new Date(0), new Date(0));
    } catch { /* replaced at this moment */ }
  }, 5);
  assert.equal(await takes(dir, { ...FAST, pid: 2222, machine: 'box-b' }), false);
  clearInterval(lie);
  // a dead server's lock with a time of a moment ago
  const dead = campaign();
  left(dead, HOUR);
  fs.utimesSync(lockFile(dead), new Date(), new Date());
  assert.equal(await takes(dead, { ...FAST, pid: 2222, machine: 'box-a', alive: () => false }), true);
  // yesterday's lock of the other computer comes back in place of this one, and nobody beats there
  left(dir, 0, { token: 'yesterday', machine: 'box-b' });
  await until(() => read(dir).token === token);
  assert.equal(read(dir).token, token);
  assert.deepEqual(lost, []);
  // one that beats is a server at work
  left(dir, 0, { token: 'today', machine: 'box-b' });
  await pause(60);
  left(dir, -5_000, { token: 'today', machine: 'box-b' });
  await until(() => lost.length > 0);
  assert.equal(lost.length, 1);
  assert.equal(read(dir).token, 'today');
  mine.release();
  assert.equal(fs.existsSync(copy), true);
});

test('a server that took a folder over does not stop for the lock it took over, brought back still beating by a sync tool', async () => {
  const dir = campaign();
  fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
  const at = new Date().toISOString();
  const laptop = { pid: 1111, scene: 'example', port: 3000, at, beat: at, token: 'laptop', machine: 'laptop' };
  fs.writeFileSync(lockFile(dir), JSON.stringify(laptop));
  let lost = false;
  const desktop = await takeLock(dir, { scene: 'example', port: 3000, lost: () => { lost = true; } }, { beatMs: 40, watchMs: 200, pid: 2222, machine: 'desktop' });
  for (let i = 1; i <= 6; i++) {
    fs.writeFileSync(lockFile(dir), JSON.stringify({ ...laptop, beat: new Date(Date.now() + i).toISOString() }));
    await new Promise((r) => setTimeout(r, 30));
  }
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline && JSON.parse(fs.readFileSync(lockFile(dir), 'utf8')).token === 'laptop') await new Promise((r) => setTimeout(r, 20));
  assert.equal(lost, false);
  assert.equal(JSON.parse(fs.readFileSync(lockFile(dir), 'utf8')).machine, 'desktop');
  desktop.release();
});

// Each waits for seconds of the clock in a folder of its own, and nothing else: side by side.
describe('waits of whole seconds', { concurrency: true }, () => {
  test('a broken lock file is taken over', async () => {
    const dir = campaign();
    fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
    fs.writeFileSync(lockFile(dir), '{ half');
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(lockFile(dir), old, old);
    (await takeLock(dir, { scene: 'example' }, { pid: 2222, alive: () => true })).release();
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

  test('a lock that cannot be read refuses the start and says what to do', async () => {
    const dir = campaign();
    fs.mkdirSync(lockFile(dir), { recursive: true });
    await assert.rejects(takeLock(dir, { scene: 'example' }), (e: Error) => e.message.includes(lockFile(dir)) && /права читать и менять этот файл/.test(e.message));
  });

  test('a server whose lock another one took hears it once, writes nothing there and leaves the other\'s lock', async () => {
    const dir = campaign();
    const lost: string[] = [];
    const slept = await takeLock(dir, { scene: 'example', lost: (l) => lost.push(l) }, { beatMs: 4_000, pid: 1111, machine: 'box-a' });
    const other = await takeLock(dir, { scene: 'other' }, { beatMs: 20, watchMs: 60, pid: 1111, machine: 'box-b' });
    const { token } = read(dir);
    await until(() => lost.length > 0);
    assert.equal(lost.length, 1);
    assert.match(lost[0], /box-b/);
    slept.release();
    assert.equal(read(dir).token, token);
    other.release();
  });

  test('a server that wakes after the other one has played and gone does not go on over its work', async () => {
    const dir = campaign();
    const lost: string[] = [];
    await takeLock(dir, { scene: 'example', lost: (l) => lost.push(l) }, { beatMs: 4_000, pid: 1111, machine: 'box-a' });
    (await takeLock(dir, { scene: 'other' }, { beatMs: 20, watchMs: 60, pid: 1111, machine: 'box-b' })).release();
    await until(() => lost.length > 0);
    assert.equal(lost.length, 1);
    assert.equal(fs.existsSync(lockFile(dir)), false, 'the folder is free for the next start');
  });
});

/** A server of this very computer, or of a copy of it. */
const PLACE = { place: 'here', boot: Date.now() - HOUR };
/** Whether a start takes the lock, and whether it watched the beat first. */
async function start(dir: string, probe: LockProbe) {
  const told: string[] = [];
  const took = await takeLock(dir, { scene: 'other', waiting: (l) => told.push(l) }, { ...FAST, ...PLACE, machine: 'box-a', pid: 2222, startedAt: async () => null, listening: async () => false, ...probe }).then((l) => (l.release(), true), () => false);
  return [took, told.length > 0];
}

test('a lock left in this very place by a process that is no more is taken at once, however fresh its beat', async () => {
  const kill = (more: Record<string, unknown> = {}) => {
    const dir = campaign();
    left(dir, 1_000, { ...PLACE, ...more });
    return dir;
  };
  const dead = { alive: () => false };
  assert.deepEqual(await start(kill(), dead), [true, false]);
  assert.deepEqual(await start(kill({ boot: PLACE.boot + 900 }), dead), [true, false], 'the clock was put right by a little');
  // another container or a computer of the same name, one started anew or copied, a lock of the version before, a system that says nothing
  for (const [why, dir, more] of [
    ['another place', kill({ place: 'there' }), {}], ['another start of the computer', kill({ boot: PLACE.boot - 60_000 }), {}],
    ['no place in the lock', kill({ place: undefined }), {}], ['no moment of the start in it', kill({ boot: undefined }), {}], ['no place known here', kill(), { place: null }],
    ['its own pid', kill(), { pid: 1111 }],
  ] as const) assert.deepEqual(await start(dir, { ...dead, ...more }), [true, true], why);
  const told: string[] = [];
  (await takeLock(kill(), { scene: 'other', waiting: (l) => told.push(l) }, { ...FAST, ...PLACE, ...dead, pid: 2222, machine: 'box-b' })).release();
  assert.match(told.join(), /другом компьютере/, 'a folder of another computer');
});

test('a pid another program has got since is no server; one that is older than the beat may be', async () => {
  const at = async (began: number | null, more: LockProbe = {}) => {
    const dir = campaign();
    left(dir, 5_000, PLACE);
    const probe = { alive: () => true, startedAt: async () => began, ...more };
    const seen = await heldBy(dir, { ...PLACE, machine: 'box-a', pid: 2222, ...probe });
    return [seen !== null, ...await start(dir, probe)];
  };
  assert.deepEqual(await at(Date.now() - 2_000), [false, true, false]);
  assert.deepEqual(await at(Date.now() - 60_000), [true, false, false], 'it plays');
  assert.deepEqual(await at(null), [true, false, false], 'the system does not say');
});

test('a server killed a moment ago on this computer holds nobody up', async (t) => {
  const { thisPlace, startedAt } = await import('./this-machine.ts');
  if (await thisPlace() === null) return t.skip('this system does not name the place');
  const dir = campaign();
  const kid = spawn(process.execPath, ['--input-type=module', '-e', `
    const { takeLock } = await import(${JSON.stringify(new URL('./lock.ts', import.meta.url).href)});
    await takeLock(${JSON.stringify(dir)}, { scene: 'example' });
    setInterval(() => {}, 1_000);
    const { thisPlace } = await import(${JSON.stringify(new URL('./this-machine.ts', import.meta.url).href)});
    process.send({ place: await thisPlace() });`], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  t.after(() => kid.kill('SIGKILL'));
  const { place } = await new Promise<{ place: string | null }>((done) => kid.once('message', (m) => done(m as { place: string | null })));
  // its lock says nothing of the place then, and is watched
  if (place === null) return t.skip('the system was too busy to name the place to the other server');
  await assert.rejects(takeLock(dir, { scene: 'other' }), new RegExp(String(kid.pid)));
  if (process.platform === 'win32') assert.ok(Math.abs((await startedAt(process.pid))! - (Date.now() - process.uptime() * 1000)) < 5_000);
  const over = new Promise((done) => kid.once('exit', done));
  kid.kill('SIGKILL');
  await over;
  const told: string[] = [];
  (await takeLock(dir, { scene: 'other', waiting: (l) => told.push(l) })).release();
  assert.deepEqual(told, []);
});
