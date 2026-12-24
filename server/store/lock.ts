// One server per campaign folder: the table, the objects, the relay state and the fog are the server's own files
// and nothing merges them, so two servers on one folder would write over each other. campaign/.runtime/server.lock
// names the process that holds the folder and the port it serves; a lock whose server is gone is taken over.
//
// A pid alone does not say the server is gone: after a hard kill or a reboot the file stays, and Windows soon gives
// that pid to another process. A server listens on its port within seconds of taking the lock, so a lock older than
// STARTING_MS whose port nobody listens on is stale even while its pid lives.

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

/** `host`: the address the server listens on; absent: every one of this computer, or 127.0.0.1. */
export interface LockInfo { scene: string; port?: number; host?: string }

export interface Lock {
  /** Removes the lock file while it is still this lock's. Never throws. */
  release(): void;
}

interface Held extends LockInfo { pid: number; at: string; token: string }

/** Tests only. */
export interface LockProbe {
  pid?: number;
  alive?(pid: number): boolean;
  listening?(port: number, host?: string): Promise<boolean>;
}

/** A lock younger than this is trusted on its pid alone: its server may still be opening files before it listens. */
const STARTING_MS = 60_000;
/** A connect to a port on this computer answers at once when something listens; Windows takes about 2 s to refuse. */
const CONNECT_MS = 1_000;
/** The same for an address of the network, where silence says nothing: a refusal is waited for. */
const CONNECT_FAR_MS = 4_000;

const codeOf = (e: unknown) => (typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string' ? e.code : '');

/** Signal 0 only asks: EPERM means the process exists and belongs to somebody else. */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return codeOf(e) === 'EPERM';
  }
}

/**
 * Whether something listens on this port at `host`. An address of the network that neither accepts nor refuses (the
 * cable is out, the address is another today) leaves the lock to its living process.
 */
async function portListening(port: number, host?: string): Promise<boolean> {
  if (host === '::') return (await portListening(port, '::1')) || portListening(port, '127.0.0.1');
  const at = host === undefined || host === '0.0.0.0' || host === 'localhost' ? '127.0.0.1' : host;
  const near = at === '::1' || at.startsWith('127.');
  return new Promise((resolve) => {
    const socket = net.connect({ host: at, port });
    const done = (yes: boolean) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(yes);
    };
    const timer = setTimeout(() => done(!near), near ? CONNECT_MS : CONNECT_FAR_MS);
    socket.once('connect', () => done(true));
    socket.once('error', (e) => done(!near && codeOf(e) !== 'ECONNREFUSED'));
  });
}

function readHeld(file: string): Held | null {
  try {
    const v: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof v !== 'object' || v === null) return null;
    const h = v as Partial<Held>;
    return typeof h.pid === 'number' && Number.isInteger(h.pid) && h.pid > 0 ? (h as Held) : null;
  } catch {
    return null;
  }
}

/** Whether the server a lock of another process names still runs: its pid lives and, past its start, its port listens. */
async function stillHeld(held: Held, probe: LockProbe): Promise<boolean> {
  if (!(probe.alive ?? processAlive)(held.pid)) return false;
  const port = held.port;
  if (typeof port !== 'number' || !Number.isInteger(port) || port <= 0 || port > 65_535) return true;
  const at = Date.parse(held.at);
  if (Number.isFinite(at) && Math.abs(Date.now() - at) < STARTING_MS) return true;
  return (probe.listening ?? portListening)(port, typeof held.host === 'string' ? held.host : undefined);
}

/** An unreadable lock younger than this may be another start between creating the file and writing it. */
const YOUNG_MS = 2_000;

/** Whether the lock file was written less than YOUNG_MS ago (a clock set back counts as young for YOUNG_MS at most). */
function youngLock(file: string): boolean {
  try {
    const age = Date.now() - fs.statSync(file).mtimeMs;
    return age < YOUNG_MS && age > -YOUNG_MS;
  } catch {
    return false;
  }
}

/** Which file stands at this path now: one made anew in its place differs in its inode, time or size. */
function fileId(file: string): string | null {
  try {
    const s = fs.statSync(file, { bigint: true });
    return `${s.ino}:${s.mtimeNs}:${s.size}`;
  } catch {
    return null;
  }
}

/** The living server that holds the campaign folder now, or null. */
export async function heldBy(campaignDir: string, probe: LockProbe = {}): Promise<{ pid: number; port?: number; host?: string; scene: string } | null> {
  const held = readHeld(path.join(campaignDir, '.runtime', 'server.lock'));
  if (!held || held.pid === (probe.pid ?? process.pid) || !(await stillHeld(held, probe))) return null;
  return { pid: held.pid, scene: held.scene, ...(held.port !== undefined ? { port: held.port } : {}), ...(typeof held.host === 'string' ? { host: held.host } : {}) };
}

/**
 * Takes campaign/.runtime/server.lock or rejects with a Russian message naming the server that holds it. The same
 * process may take it again (a test, or a scene opened anew by one process).
 */
export async function takeLock(campaignDir: string, info: LockInfo, probe: LockProbe = {}): Promise<Lock> {
  const pid = probe.pid ?? process.pid;
  const file = path.join(campaignDir, '.runtime', 'server.lock');
  const mine: Held = { pid, scene: info.scene, at: new Date().toISOString(), token: randomBytes(8).toString('hex') };
  if (info.port !== undefined) mine.port = info.port;
  if (info.host !== undefined) mine.host = info.host;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let round = 0; ; round++) {
    try {
      fs.writeFileSync(file, `${JSON.stringify(mine)}\n`, { flag: 'wx' });
      break;
    } catch (e) {
      if (codeOf(e) !== 'EEXIST' || round >= 5) throw e;
    }
    let seen = fileId(file);
    let held = readHeld(file);
    // creating the file and writing it are two steps: an unreadable lock that young is another start still writing
    // (a double click on start.cmd), read again until it reads or grows too old to be one
    while (!held && youngLock(file)) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      seen = fileId(file);
      held = readHeld(file);
    }
    if (held && held.pid !== pid && (await stillHeld(held, probe))) {
      const who = held.port !== undefined ? `процесс ${held.pid}, порт ${held.port}` : `процесс ${held.pid}`;
      throw new Error(`Кампания ${campaignDir} уже открыта другим сервером (${who}, сцена «${held.scene}», с ${held.at}). Два сервера на одной папке кампании пишут файлы стола поверх друг друга: остановите тот сервер или укажите другую папку. Если такого процесса нет, удалите ${path.relative(campaignDir, file).split(path.sep).join('/')}`);
    }
    // gone, broken or this process's own: taken over, unless another start took it over meanwhile (a broken file has
    // no token to tell: it must still be the very file read, not one another start has just made and not yet written)
    const still = held ? readHeld(file)?.token === held.token : readHeld(file) === null && seen !== null && fileId(file) === seen;
    if (still) fs.rmSync(file, { force: true });
  }
  return {
    release() {
      try {
        if (readHeld(file)?.token === mine.token) fs.rmSync(file, { force: true });
      } catch {
        // the next start takes over a lock whose process is gone
      }
    },
  };
}
