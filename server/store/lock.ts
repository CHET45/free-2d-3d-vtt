// One server per campaign folder: the table, the objects, the relay state and the fog are the server's own files
// and nothing merges them, so two servers on one folder would write over each other. campaign/.runtime/server.lock
// names the process that holds the folder and the port it serves; a lock whose server is gone is taken over.
//
// A lock written in this very place, this computer since it started and this container (`place`, this-machine.ts), is judged by
// its process: one that is no more, or a pid another program has got since, holds nothing, and the next start waits for nothing.
//
// Elsewhere, and where the system does not name the place, whether it is gone is told by the `beat`, which a living server rewrites every BEAT_MS. Neither a pid nor a port nor the
// name of the machine says it alone: Windows gives a pid of a dead process to another one, and two computers or containers
// may share a name, a pid and a folder. So a lock is taken over only when its beat stood still while it was watched, or is
// long past (FRESH_MS) and no process of this machine answers for it. The clocks of two machines are never compared, and
// the age of a lock is never read off the times of its file: a share or a sync tool (OneDrive) sets those as it likes, and
// a copy it makes of the lock under another name is nobody's.
//
// A server that lost its lock (its computer slept, the share was away) stops without writing the campaign (`lost`). The
// start that took it over leaves the token in .runtime/locks-taken.json, so the one that wakes knows at once, even when the
// other has played and gone, or when a sync tool kept the sleeper's lock file and not the other's. Another server's lock
// without that word is believed once it beats: a sync tool may bring back an old one, and then this server's own is put in
// its place. One of a version before the beat is believed at once: that server cannot say that it lives.

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { inPlace } from './atomic.ts';
import { startedAt, thisPlace } from './this-machine.ts';

/**
 * `host`: the address the server listens on; absent: every one of this computer, or 127.0.0.1. `run`: the mark of the
 * tools/run.mjs above this server; it starts the next server only when the one before has ended, so a lock of the same run
 * is taken at once. `waiting`: told once when another lock is being watched (a line for the window). `lost`: another server
 * has the folder now, with the words for the GM; told once, and from then on the lock file is left alone.
 */
export interface LockInfo { scene: string; port?: number; host?: string; run?: string; waiting?(line: string): void; lost?(line: string): void }

export interface Lock {
  /** Stops the beat and removes the lock file while it is still this lock's. Never throws. */
  release(): void;
}

/**
 * `machine`: the name of the computer or container; `beat`: the last time its server said it lives; `place`: where its pid
 * means something, `boot`: when that computer started, by its clock, which tells a copy of a virtual machine from the first.
 */
interface Held { place?: string; boot?: number; scene: string; port?: number; host?: string; pid: number; at: string; token: string; machine?: string; beat?: string; run?: string }

/** Tests only. */
export interface LockProbe {
  pid?: number;
  alive?(pid: number): boolean;
  listening?(port: number, host?: string): Promise<boolean>;
  machine?: string;
  /** By default the real one; none for a `machine` that is made up. */
  place?: string | null;
  startedAt?(pid: number): Promise<number | null>;
  clock?(): number;
  /** When this computer started, in ms. */
  boot?: number;
  beatMs?: number;
  watchMs?: number;
}

/** How often a living server rewrites its beat. */
const BEAT_MS = 10_000;
/** How long a lock of another machine is watched: three beats, so a busy moment of its server is not taken for death. */
const WATCH_MS = 3 * BEAT_MS + 2_000;
/** The same for a lock of a machine of this name: one beat, with room for a write tried again. */
const WATCH_HERE_MS = 15_000;
/** A beat younger than this may be of a living server, whatever the pid says. Older ones are most often a hard stop. */
const FRESH_MS = 60_000;

const thisMachine = (probe: LockProbe) => probe.machine ?? os.hostname();
const nowOf = (probe: LockProbe) => (probe.clock ?? Date.now)();
const bootedAt = (probe: LockProbe) => probe.boot ?? nowOf(probe) - os.uptime() * 1000;
/** Whether a lock was written on another computer or container. */
const elsewhere = (held: Held, probe: LockProbe) => typeof held.machine === 'string' && held.machine !== thisMachine(probe);
const placeOf = (probe: LockProbe): Promise<string | null> => (probe.place !== undefined ? Promise.resolve(probe.place) : probe.machine !== undefined ? Promise.resolve(null) : thisPlace());
/** The clock is put right by less than this now and then; two copies of a virtual machine do not start so close to each other. */
const BOOT_MS = 3_000;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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

/** What stands at the lock's path. `broken`: it reads and is no lock; `busy`: the disk or the share does not give it now. */
type Look = { state: 'held'; held: Held } | { state: 'missing' | 'broken' } | { state: 'busy'; code: string };

function look(file: string): Look {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    const code = codeOf(e);
    return code === 'ENOENT' || code === 'ENOTDIR' ? { state: 'missing' } : { state: 'busy', code };
  }
  try {
    const h = JSON.parse(text) as Partial<Held> | null;
    if (h && typeof h.pid === 'number' && Number.isInteger(h.pid) && h.pid > 0) return { state: 'held', held: h as Held };
  } catch {
    // half of a file, or another's
  }
  return { state: 'broken' };
}

/** Whether a process of this machine answers for the lock: its pid lives and, past its start, its port listens. */
async function answersHere(held: Held, probe: LockProbe): Promise<boolean> {
  // this process has the pid now, so whoever wrote the lock has it no more, or not here
  if (held.pid === (probe.pid ?? process.pid) || !(probe.alive ?? processAlive)(held.pid)) return false;
  const port = held.port;
  if (typeof port !== 'number' || !Number.isInteger(port) || port <= 0 || port > 65_535) return true;
  const at = Date.parse(held.at);
  if (Number.isFinite(at) && Math.abs(nowOf(probe) - at) < STARTING_MS) return true;
  return (probe.listening ?? portListening)(port, typeof held.host === 'string' ? held.host : undefined);
}

const fresh = (held: Held, probe: LockProbe) => held.beat !== undefined && Math.abs(nowOf(probe) - Date.parse(held.beat)) < FRESH_MS;
/** Written before this computer started, by its clock; a minute of slack, the uptime and the clock are not exact. */
const beforeBoot = (held: Held, probe: LockProbe) => Date.parse(held.beat ?? held.at) < bootedAt(probe) - 60_000;

/** Whether the lock is of this very place and its process surely is no more. False says nothing. */
async function deadHere(held: Held, probe: LockProbe): Promise<boolean> {
  if (typeof held.place !== 'string' || typeof held.boot !== 'number' || elsewhere(held, probe) || held.place !== await placeOf(probe)) return false;
  // a clock that was set, a computer started anew, a copy of it: the times below would say nothing
  if (Math.abs(held.boot - bootedAt(probe)) > BOOT_MS || held.pid === (probe.pid ?? process.pid)) return false;
  if (!(probe.alive ?? processAlive)(held.pid)) return true;
  const began = await (probe.startedAt ?? startedAt)(held.pid);
  // the one that wrote the lock lived when it beat
  return began !== null && began > Date.parse(held.beat ?? held.at) + 1_000;
}

type Verdict = 'lives' | 'gone' | 'changed';

/** Whether the server of a lock still runs. */
async function judge(held: Held, probe: LockProbe, file: string, info: LockInfo): Promise<Verdict> {
  if (await deadHere(held, probe)) return 'gone';
  if (elsewhere(held, probe)) {
    const ms = probe.watchMs ?? WATCH_MS;
    info.waiting?.(`Кампания открыта сервером на другом компьютере (${held.machine}). Проверяю, работает ли он, до ${Math.ceil(ms / 1000)} с…`);
    return watch(held, probe, file, ms);
  }
  const answers = await answersHere(held, probe);
  // a version before the beat: there is nothing to watch
  if (held.beat === undefined) return answers && !beforeBoot(held, probe) ? 'lives' : 'gone';
  if (answers === fresh(held, probe)) return answers ? 'lives' : 'gone';
  // nobody answers here for a beat of a moment ago: a hard stop, or another computer of this name. Or something answers for
  // a beat long past: other programs have its pid and port, or its server lives and the clock was set, the computer slept
  const ms = probe.watchMs ?? WATCH_HERE_MS;
  info.waiting?.(`Прошлый сервер этой кампании не закрыл её. Проверяю, не работает ли он ещё, до ${Math.ceil(ms / 1000)} с…`);
  return watch(held, probe, file, ms);
}

/**
 * Whether a lock gets a new beat within `ms`. The time is counted in looks at the file, not by a clock: a clock may be set
 * meanwhile, and a computer that sleeps looks at nothing.
 */
async function watch(held: Held, probe: LockProbe, file: string, ms: number): Promise<Verdict> {
  const step = Math.min(1_000, (probe.beatMs ?? BEAT_MS) / 4);
  let away = 0;
  for (let left = Math.ceil(ms / step); left > 0; left--) {
    await pause(step);
    const now = look(file);
    // a file missing may be the moment its server renames a new beat into place (a share on the network): only several
    // times running is it gone. One that does not read says nothing
    if (now.state === 'missing' && ++away >= 3) return 'changed';
    if (now.state !== 'held') continue;
    away = 0;
    if (now.held.token !== held.token) return 'changed';
    if (now.held.beat !== held.beat) return 'lives';
  }
  return 'gone';
}

/** So long an unreadable lock is read again: another start may stand between creating the file and writing it. */
const YOUNG_MS = 2_000;

/** Which file stands at this path now: one made anew in its place differs in its inode, time or size. */
function fileId(file: string): string | null {
  try {
    const s = fs.statSync(file, { bigint: true });
    return `${s.ino}:${s.mtimeNs}:${s.size}`;
  } catch {
    return null;
  }
}

/** What stands there once it reads, or still does not after YOUNG_MS of one and the same file. */
async function settled(file: string): Promise<Look & { id: string | null }> {
  let id = fileId(file);
  let since = performance.now();
  for (;;) {
    const now = look(file);
    if (now.state === 'held' || now.state === 'missing' || performance.now() - since >= YOUNG_MS) return { ...now, id };
    await pause(50);
    const next = fileId(file);
    if (next !== id) since = performance.now();
    id = next;
  }
}

const takenFile = (file: string) => path.join(path.dirname(file), 'locks-taken.json');
/** The tokens of the locks taken over last, for the servers that may wake up yet. */
function takenOver(file: string): string[] {
  try {
    const list: unknown = JSON.parse(fs.readFileSync(takenFile(file), 'utf8'));
    return Array.isArray(list) ? list.filter((t) => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The living server of this computer that holds the campaign folder now, or null. Quick, so it does not watch a beat:
 * `takeLock` has the last word.
 */
export async function heldBy(campaignDir: string, probe: LockProbe = {}): Promise<{ pid: number; port?: number; host?: string; scene: string } | null> {
  const now = look(path.join(campaignDir, '.runtime', 'server.lock'));
  // a server of another machine is not reached at a port of this one: takeLock watches its beat and names it
  if (now.state !== 'held' || elsewhere(now.held, probe)) return null;
  const { held } = now;
  if (held.beat === undefined ? beforeBoot(held, probe) : !fresh(held, probe)) return null;
  if (!(await answersHere(held, probe)) || await deadHere(held, probe)) return null;
  return { pid: held.pid, scene: held.scene, ...(held.port !== undefined ? { port: held.port } : {}), ...(typeof held.host === 'string' ? { host: held.host } : {}) };
}

/** Takes campaign/.runtime/server.lock or rejects with a Russian message naming the server that holds it. */
export async function takeLock(campaignDir: string, info: LockInfo, probe: LockProbe = {}): Promise<Lock> {
  const file = path.join(campaignDir, '.runtime', 'server.lock');
  const at = new Date(nowOf(probe)).toISOString();
  const mine: Held = { pid: probe.pid ?? process.pid, scene: info.scene, at, token: randomBytes(8).toString('hex'), machine: thisMachine(probe), beat: at };
  if (info.port !== undefined) mine.port = info.port;
  if (info.host !== undefined) mine.host = info.host;
  if (info.run) mine.run = info.run;
  const place = await placeOf(probe);
  if (place !== null) [mine.place, mine.boot] = [place, Math.round(bootedAt(probe))];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const create = () => fs.writeFileSync(file, `${JSON.stringify(mine)}\n`, { flag: 'wx' });
  const over: string[] = [];
  for (let round = 0; ; round++) {
    try {
      create();
      break;
    } catch (e) {
      if (codeOf(e) !== 'EEXIST' || round >= 5) throw e;
    }
    const was = await settled(file);
    if (was.state === 'missing') continue;
    if (was.state === 'busy') throw new Error(`Замок кампании не читается (${was.code}): ${file}. Сервер не запущен: неизвестно, не открыта ли кампания другим сервером. Проверьте, что диск или сетевая папка на месте, а у пользователя, который запускает сервер, есть права читать и менять этот файл и его папку, и попробуйте ещё раз. Если кампания точно нигде не открыта, удалите этот файл.`);
    if (was.state === 'held') {
      const { held } = was;
      const verdict = info.run && held.run === info.run ? 'gone' : await judge(held, probe, file, info);
      if (verdict === 'changed') continue;
      if (verdict === 'lives') {
        const who = elsewhere(held, probe) ? `компьютер ${held.machine}` : held.port !== undefined ? `процесс ${held.pid}, порт ${held.port}` : `процесс ${held.pid}`;
        throw new Error(`Кампания ${campaignDir} уже открыта другим сервером (${who}, сцена «${held.scene}», с ${held.at}). Два сервера на одной папке кампании пишут файлы стола поверх друг друга: остановите тот сервер или укажите другую папку. Если того сервера точно нет, удалите файл ${file}.`);
      }
      over.push(held.token);
    }
    // taken over, unless another start took it over meanwhile or its server beat after all (a broken file has no token to
    // tell: it must still be the very file read, not one another start has just made and not yet written)
    const now = look(file);
    const still = was.state === 'held' ? now.state === 'held' && now.held.token === was.held.token && now.held.beat === was.held.beat : now.state === 'broken' && fileId(file) === was.id;
    if (still) fs.rmSync(file, { force: true });
  }
  if (over.length > 0) {
    try {
      fs.writeFileSync(takenFile(file), `${JSON.stringify([...takenOver(file), ...over].slice(-20))}\n`);
    } catch {
      // the one that wakes sees this lock beat all the same
    }
  }
  return keepLock(campaignDir, file, mine, create, info, probe);
}

/** The beat of a lock just taken, and the watch over it. */
function keepLock(campaignDir: string, file: string, mine: Held, create: () => void, info: LockInfo, probe: LockProbe): Lock {
  const beatMs = probe.beatMs ?? BEAT_MS;
  /** After a beat that did not get through, and while another lock stands there. */
  const soonMs = beatMs / 10;
  let timer: ReturnType<typeof setTimeout>;
  let over = false;
  /** Another server's lock in place of this one, and how many looks it has stood still. */
  let other: { token: string; beat?: string; looks: number } | null = null;
  let broken = 0;

  const lose = (by: Held | null) => {
    over = true;
    info.lost?.(by && by.beat === undefined
      ? `Папку кампании ${campaignDir} занял сервер прежней версии (процесс ${by.pid}): он не видит, что кампания открыта здесь. Этот сервер останавливается и больше не меняет её файлы, чтобы не испортить записанное другим. Что он не успел записать, лежит в папке backups кампании, в файлах с «.pending» в имени. Закройте тот сервер, обновите программу на том компьютере и запустите этот снова.`
      : by ? `Папку кампании ${campaignDir} занял другой сервер (${by.machine ?? 'этот компьютер'}, процесс ${by.pid}), пока этот не отвечал. Этот сервер останавливается и больше не меняет её файлы, чтобы не испортить записанное другим. Что он не успел записать, лежит в папке backups кампании, в файлах с «.pending» в имени. Играйте на том сервере или закройте его и запустите этот снова.`
      : `Папку кампании ${campaignDir} занимал другой сервер, пока этот не отвечал. Этот сервер останавливается и больше не меняет её файлы, чтобы не испортить записанное другим. Что он не успел записать, лежит в папке backups кампании, в файлах с «.pending» в имени. Запустите его снова: он прочтёт кампанию заново.`);
  };
  /** Puts this lock where none stands, or none that lives. */
  const putBack = () => {
    // a folder .runtime removed whole; not the campaign's own, which is missing while its share is away
    inPlace(file);
    if (!fs.existsSync(path.dirname(file))) fs.mkdirSync(path.dirname(file));
    mine.beat = new Date(nowOf(probe)).toISOString();
    create();
  };
  /** One beat; answers with the time to the next. */
  const tick = (): number => {
    const now = look(file);
    const own = now.state === 'held' && now.held.token === mine.token;
    const taken = takenOver(file);
    if (taken.includes(mine.token)) {
      // whatever file stands there: a sync tool may have kept this server's over the other's
      lose(now.state === 'held' && !own ? now.held : null);
      if (own) fs.rmSync(file, { force: true });
      return beatMs;
    }
    // the disk or the share does not answer: nothing is known, so nothing is decided
    if (now.state === 'busy') return soonMs;
    if (own) {
      other = null;
      broken = 0;
      // the file is written anew whole: a reader never sees half of it
      mine.beat = new Date(nowOf(probe)).toISOString();
      const temp = `${file}.${mine.token}.tmp`;
      fs.writeFileSync(temp, `${JSON.stringify(mine)}\n`);
      fs.renameSync(temp, file);
      return beatMs;
    }
    if (now.state === 'missing') {
      // removed by hand, or by a sync tool
      putBack();
      return beatMs;
    }
    if (now.state !== 'held') {
      // half of another start's file is whole a moment later
      if (++broken >= 3) {
        fs.rmSync(file, { force: true });
        putBack();
      }
      return soonMs;
    }
    const { held } = now;
    if (taken.includes(held.token)) {
      // a lock that was taken over, brought back by a sync tool; its server, awake again, stops as soon as the list reaches it
      fs.rmSync(file, { force: true });
      putBack();
      other = null;
      return beatMs;
    }
    // a server without a beat may live and write
    if (held.beat === undefined) lose(held);
    else if (other === null || other.token !== held.token) other = { token: held.token, beat: held.beat, looks: 0 };
    else if (other.beat !== held.beat) lose(held);
    else if (++other.looks * soonMs >= (probe.watchMs ?? WATCH_MS)) {
      // an old lock a sync tool brought back
      fs.rmSync(file, { force: true });
      putBack();
      other = null;
    }
    return soonMs;
  };
  const next = (ms: number) => {
    timer = setTimeout(() => {
      let after = soonMs;
      try {
        after = tick();
      } catch {
        // a reader holds the file on Windows, or the folder went away: tried again
      }
      if (!over) next(after);
    }, ms);
    timer.unref();
  };
  next(beatMs);
  return {
    release() {
      clearTimeout(timer);
      if (over) return;
      over = true;
      try {
        const now = look(file);
        if (now.state === 'held' && now.held.token === mine.token) fs.rmSync(file, { force: true });
      } catch {
        // the next start takes over a lock whose process is gone
      }
    },
  };
}
