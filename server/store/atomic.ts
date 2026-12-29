// Reading a file under a size cap, and replacing a file only while it still holds the bytes the server last saw.
// An edit made outside the server is never overwritten: every replace re-reads the target and compares hashes.

import { randomBytes, createHash } from 'node:crypto';
import fs from 'node:fs';
import { open, readFile, rename, rm, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** Hex. */
export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export type ReadResult =
  | { state: 'ok'; bytes: Buffer; tag: string; mtimeMs: number; size: number }
  | { state: 'missing' }
  | { state: 'too-big'; size: number }
  | { state: 'busy'; error: string };

/** A replace on its way, for the last write of a process that is exiting (`settleFlight`). */
export interface Flight {
  /** The temp file whose rename, or the file whose removal, is with the system right now; null at any other moment. */
  moving: string | null;
  /** Newer bytes are in place: the replace goes no further than the step it is at. */
  stopped: boolean;
}

export interface ReplaceOptions {
  flight?: Flight;
  /** Outside the polled folders. On another drive or volume than the target the temp file is written beside the target. */
  tmpDir: string;
  /** The bytes about to be replaced (for backups); null when the file is new. */
  onBefore?(old: Buffer | null): Promise<void>;
  /** Waits between attempts while the target is in use. Default 15, 30, 60, 120, 250, 500. */
  delaysMs?: readonly number[];
  /** Tests only: called before the named step; may throw or edit the target. */
  fault?(step: 'temp' | 'guard' | 'rename', file: string): void;
}

export type ReplaceResult =
  | { state: 'written'; tag: string; mtimeMs: number; size: number }
  /** The target no longer hashes to `expect`. */
  | { state: 'changed' }
  /** Locked, or no space. `error` is Russian, ready to show. */
  | { state: 'busy'; error: string };

/** Waits between attempts while another program holds a file: about a second in all. */
export const DELAYS_MS: readonly number[] = [15, 30, 60, 120, 250, 500];
// A process that is exiting cannot wait a second per file
const SYNC_DELAYS_MS: readonly number[] = [15, 30, 60];
/** What Windows answers while an editor, an indexer or an antivirus holds the file. */
const IN_USE = new Set(['EPERM', 'EBUSY', 'EACCES']);

function codeOf(e: unknown): string {
  return typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string' ? e.code : '';
}

/** Nothing stands at that path. Under a file Linux and macOS answer ENOTDIR, Windows ENOENT. */
export const absent = (e: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes(codeOf(e));

/** Takes a file away; one that is not there is no mistake, where `rm` with `force` still rejects under a file. */
export const removeFile = (file: string): Promise<void> => rm(file, { force: true }).catch((e: unknown) => { if (!absent(e)) throw e; });

const FULL = 'нет места на диске';
export const GONE = 'папки кампании нет на прежнем месте';
const HELD = 'файл занят другой программой';
/** The words for a GM whose table is not written; `msg`: what the problem of the file says, with a `reason` in it. */
export const unwrittenText = (msg: string): string => (msg.includes(FULL) ? 'Стол не сохраняется: нет места на диске. Освободите место там, где лежит кампания, и не останавливайте стол: изменения пока только в памяти, он запишет их сам.'
  : msg.includes(GONE) ? 'Стол не сохраняется: папки кампании нет на прежнем месте. Подключите её диск или верните папку туда, где она была, и не останавливайте стол: изменения пока только в памяти, он запишет их сам. Картинки и звуки до этого могут не открываться.'
  : msg.includes(HELD) ? 'Стол не сохраняется: файл кампании держит другая программа. Закройте её (это может быть редактор, антивирус или OneDrive) и не останавливайте стол: изменения пока только в памяти, он запишет их сам.'
  : `Стол не сохраняется: ${msg}. Проверьте диск, где лежит кампания, и не останавливайте стол: он запишет всё сам, как только сможет.`);

/** For the GM whose request the disk refused; null: `reason` alone knows no way out. */
export function undoneText(why: string): string | null {
  if (why.includes(GONE)) return 'Не получилось: папки кампании нет на прежнем месте. Подключите её диск или верните папку туда, где она была, и попробуйте ещё раз.';
  if (why.includes(FULL)) return 'Не получилось: нет места на диске. Освободите место там, где лежит кампания, и попробуйте ещё раз.';
  if (why.includes(HELD)) return 'Не получилось: файл кампании держит другая программа. Закройте её (это может быть редактор, антивирус или OneDrive) и попробуйте ещё раз.';
  return null;
}

/** So many files are named to the GM, the rest are counted. */
const NAMED = 5;
/** The words for a GM whose files gave way to the table; `files`: each with the folder its bytes are in. Not empty. */
export function overwrittenText(files: ReadonlyMap<string, string>): string {
  const names = [...files.keys()].sort();
  if (names.length === 1) return `Файл ${names[0]} перезаписан: на столе он новее. Если вы правили его руками, ваша правка цела: она в папке ${files.get(names[0])}, имя кончается на .outside.json.`;
  const more = names.length - NAMED;
  const named = names.slice(0, NAMED).join(', ');
  return more > 0 ? `Файлы ${named} и ещё ${more} перезаписаны: на столе они новее. Если вы правили их руками, ваши правки целы: они в папке backups, у каждого файла своя папка, имена кончаются на .outside.json.`
    : `Файлы ${named} перезаписаны: на столе они новее. Если вы правили их руками, ваши правки целы: они в папке backups, у каждого файла своя папка, имена кончаются на .outside.json.`;
}

/** Why the disk refused, Russian, ready to show. */
export function reason(e: unknown, doing: 'чтения' | 'записи'): string {
  const code = codeOf(e);
  if (code === 'ENOSPC') return FULL;
  if (code === GONE_CODE) return GONE;
  if (IN_USE.has(code)) return HELD;
  // the code, not the message: Node's message spells the full local path
  return `ошибка ${doing}: ${code || (e instanceof Error ? e.message : String(e))}`;
}

/**
 * The whole file when it is at most `maxBytes` long. `mtimeMs` and `size` are taken before the bytes are read:
 * a change that lands during the read then shows as a stat the caller has not seen yet.
 * `fault`: tests only, called before the file is opened; what it throws is taken as the error of the open.
 */
export async function readCapped(file: string, maxBytes: number, fault?: () => void): Promise<ReadResult> {
  let handle;
  try {
    fault?.();
    handle = await open(file, 'r');
  } catch (e) {
    return absent(e) ? { state: 'missing' } : { state: 'busy', error: reason(e, 'чтения') };
  }
  try {
    const st = await handle.stat();
    if (!st.isFile()) return { state: 'missing' };
    if (st.size > maxBytes) return { state: 'too-big', size: st.size };
    // one spare byte, so that the end of the file is seen without another allocation
    let buf = Buffer.allocUnsafe(st.size + 1);
    let total = 0;
    for (;;) {
      if (total === buf.length) {
        // the file grew while it was being read
        if (total > maxBytes) return { state: 'too-big', size: total };
        const wider = Buffer.allocUnsafe(Math.min(maxBytes + 1, Math.max(buf.length * 2, 4096)));
        buf.copy(wider, 0, 0, total);
        buf = wider;
      }
      const { bytesRead } = await handle.read(buf, total, buf.length - total, null);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    const bytes = buf.subarray(0, total);
    return { state: 'ok', bytes, tag: sha256(bytes), mtimeMs: st.mtimeMs, size: st.size };
  } catch (e) {
    return { state: 'busy', error: reason(e, 'чтения') };
  } finally {
    await handle.close().catch(() => {});
  }
}

const tagOrNull = (bytes: Uint8Array | null) => (bytes === null ? null : sha256(bytes));

async function currentBytes(file: string): Promise<Buffer | null> {
  try {
    return await readFile(file);
  } catch (e) {
    if (absent(e)) return null;
    throw e;
  }
}

function currentBytesSync(file: string): Buffer | null {
  try {
    return fs.readFileSync(file);
  } catch (e) {
    if (absent(e)) return null;
    throw e;
  }
}

/**
 * Files only the GM's server may read: the players' personal keys and what is known of their browsers. On a shared
 * computer other users read nothing of them (POSIX modes; Windows keeps a user's folders to that user already).
 */
const PRIVATE = /^(?:players|name-binds)(?:\.[a-z]+)?\.json$/;
/** The mode a new file at this path is made with. */
export const modeOf = (file: string): number => (PRIVATE.test(path.basename(file)) ? 0o600 : 0o666);
/** Those files of a campaign, with every copy of them, as they lie now. Never throws. */
export function privateFiles(campaignDir: string): string[] {
  const names = (dir: string, all: boolean): string[] => {
    try {
      return fs.readdirSync(dir, { recursive: all, withFileTypes: true }).filter((e) => e.isFile() && (all || PRIVATE.test(e.name))).map((e) => path.join(e.parentPath, e.name));
    } catch {
      return [];
    }
  };
  return [...names(campaignDir, false), ...names(path.join(campaignDir, 'backups', 'players'), true)];
}

/** Takes the rights of others away from a private file a version before this one made. Never throws. */
export function keepPrivate(file: string): void {
  try {
    if ((fs.statSync(file).mode & 0o077) !== 0) fs.chmodSync(file, 0o600);
  } catch {
    // absent, or a file system without modes
  }
}

/** The folders this server lost to another one (store/lock.ts): nothing is replaced in them any more. */
const lost = new Set<string>();
export function giveUp(dir: string, yes: boolean): void {
  if (yes) lost.add(path.resolve(dir) + path.sep);
  else lost.delete(path.resolve(dir) + path.sep);
}
export const givenUp = (file: string): boolean => lost.size > 0 && [...lost].some((dir) => path.resolve(file).startsWith(dir));
/** Throws where nothing may be written; the replaces below answer 'busy' then, so what waits for the disk goes to backups. */
function mayWrite(file: string): void {
  if (givenUp(file)) throw new Error('папку кампании занял другой сервер');
  inPlace(file);
}

/** A campaign folder a table is open in. */
interface Root {
  /** What this table wrote into the folder as it opened: the folder that has it is the same one. Null: it could not. */
  mark: string | null;
  /** Something of a campaign lay there as the table opened: a folder with nothing of the kind is not it. */
  known: boolean;
  away: boolean;
  back: Set<(other: boolean, again: boolean) => void>;
  left: Set<() => void>;
  again: ReturnType<typeof setTimeout> | null;
}
const roots = new Map<string, Root>();
const GONE_CODE = 'ROOTGONE';
const gone = (): Error => Object.assign(new Error(GONE), { code: GONE_CODE });
const markOf = (root: string): string => path.join(root, '.runtime', 'open.id');
/** So long the files of another copy may still be arriving (a folder being copied back, a sync tool), ms. */
export const ARRIVING_MS = 60_000;

/** Whether the folder is a campaign, and no empty one: a mount point without its drive, a stub of a sync tool. */
function holdsCampaign(root: string): boolean {
  if (fs.existsSync(path.join(root, 'settings.json'))) return true;
  return ['characters', 'tables', 'abilities'].some((dir) => {
    try {
      return fs.readdirSync(path.join(root, dir)).some((name) => name.endsWith('.json'));
    } catch {
      return false;
    }
  });
}
function writeMark(root: string): string | null {
  const mark = randomBytes(8).toString('hex');
  try {
    fs.mkdirSync(path.dirname(markOf(root)), { recursive: true });
    fs.writeFileSync(markOf(root), mark);
    return mark;
  } catch {
    return null;
  }
}

/**
 * While a table is open in `dir`, that folder is never made anew: gone, it was moved or its drive was pulled out. A new one
 * in its place would be empty, every character in it would count as deleted, and the real one would come back to a stranger.
 */
export function holdRoot(dir: string, yes: boolean): void {
  const root = path.resolve(dir);
  const held = roots.get(root);
  if (yes) {
    if (!held) roots.set(root, { mark: writeMark(root), known: holdsCampaign(root), away: false, back: new Set(), left: new Set(), again: null });
    return;
  }
  if (!held) return;
  roots.delete(root);
  if (held.again) clearTimeout(held.again);
  try {
    if (held.mark !== null && fs.readFileSync(markOf(root), 'utf8') === held.mark) fs.rmSync(markOf(root), { force: true });
  } catch {
    // the next start writes its own
  }
}
function rootOf(file: string): [string, Root] | null {
  const at = path.resolve(file);
  for (const [root, held] of roots) if (at === root || at.startsWith(root + path.sep)) return [root, held];
  return null;
}
/**
 * `fn` runs when the folder was away and is there again: from then on the memory of the table is newer than all its files.
 * `other`: it is not the folder that went but another copy of it; it runs once more (`again`) when the rest of that has arrived.
 */
export function onReturn(file: string, fn: (other: boolean, again: boolean) => void): void {
  rootOf(file)?.[1].back.add(fn);
}

/** `fn` runs when the folder is found gone; it may be back in a moment (`onReturn`). */
export function onAway(file: string, fn: () => void): void {
  rootOf(file)?.[1].left.add(fn);
}

/** Throws when `file`, a folder too, is of an open table whose folder is gone. */
export function inPlace(file: string): void {
  const found = rootOf(file);
  if (!found) return;
  const [root, held] = found;
  let mark: string | null = null;
  try {
    mark = fs.readFileSync(markOf(root), 'utf8');
  } catch (e) {
    // held by another program at this moment: nothing is known, so nothing is decided
    if (!absent(e)) return;
  }
  const same = held.mark !== null && mark === held.mark;
  const there = same || (fs.existsSync(root) && (holdsCampaign(root) || (held.mark === null && !held.known)));
  if (!there) {
    if (!held.away) {
      held.away = true;
      for (const fn of held.left) fn();
    }
    throw gone();
  }
  // without a mark one copy is not told from another
  const other = !same && held.mark !== null;
  if (!held.away && !other) return;
  held.away = false;
  if (other) held.mark = writeMark(root);
  const tell = (again: boolean) => {
    for (const fn of held.back) fn(other, again);
  };
  if (held.again) clearTimeout(held.again);
  held.again = other ? setTimeout(tell, ARRIVING_MS, true) : null;
  held.again?.unref();
  tell(false);
}
/** The same for who looks all the time: a share that answers slowly does not stop the table meanwhile. */
export async function inPlaceSoon(file: string): Promise<void> {
  const found = rootOf(file);
  if (!found) return;
  const [root, held] = found;
  if (!held.away && held.mark !== null && await readFile(markOf(root), 'utf8').catch(() => null) === held.mark) return;
  inPlace(file);
}

/**
 * Makes a folder with those over it, but never the folder of a campaign a table is open in: gone, it was moved, and an
 * empty one in its place would stand in its way when it comes back. The look and the making are one step, without a wait
 * between them in which the folder could go.
 */
export function makeFolderSync(dir: string): void {
  inPlace(dir);
  const root = rootOf(dir)?.[0];
  if (root === undefined) return void fs.mkdirSync(dir, { recursive: true });
  let at = root;
  for (const part of path.relative(root, path.resolve(dir)).split(path.sep).filter(Boolean)) {
    at = path.join(at, part);
    try {
      fs.mkdirSync(at);
    } catch (e) {
      if (codeOf(e) === 'ENOENT' && !fs.existsSync(root)) throw gone();
      if (codeOf(e) !== 'EEXIST' || !fs.statSync(at).isDirectory()) throw e;
    }
  }
}
/** The same; one that is there already costs no blocking look. */
export async function makeFolder(dir: string): Promise<void> {
  if (!await stat(dir).then((s) => s.isDirectory(), () => false)) makeFolderSync(dir);
}

let tempCount = 0;
const tempPath = (tmpDir: string, file: string) =>
  path.join(tmpDir, `${path.basename(file)}.${process.pid}.${++tempCount}.${randomBytes(4).toString('hex')}.tmp`);

/** Writes and syncs a new file in `tmpDir`. Its stat is what the target will show: a rename keeps time and size. */
async function writeTemp(tmpDir: string, file: string, bytes: Uint8Array): Promise<{ tmp: string; mtimeMs: number; size: number }> {
  const tmp = tempPath(tmpDir, file);
  let handle;
  try {
    handle = await open(tmp, 'wx', modeOf(file));
  } catch (e) {
    if (codeOf(e) !== 'ENOENT') throw e;
    await makeFolder(tmpDir);
    handle = await open(tmp, 'wx', modeOf(file));
  }
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    const st = await stat(tmp);
    return { tmp, mtimeMs: st.mtimeMs, size: st.size };
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

function writeTempSync(tmpDir: string, file: string, bytes: Uint8Array): string {
  const tmp = tempPath(tmpDir, file);
  let fd;
  try {
    fd = fs.openSync(tmp, 'wx', modeOf(file));
  } catch (e) {
    if (codeOf(e) !== 'ENOENT') throw e;
    makeFolderSync(tmpDir);
    fd = fs.openSync(tmp, 'wx', modeOf(file));
  }
  try {
    try {
      fs.writeFileSync(fd, bytes);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  return tmp;
}

/** What a table may still have to write as it ends. */
const LAST_BYTES = 256 * 1024;
/** Why the campaign folder takes no file now, Russian; null when it does. A file is really written: a full disk says so only then. */
export function refusesWrites(campaignDir: string): string | null {
  try {
    mayWrite(campaignDir);
    fs.rmSync(writeTempSync(path.join(campaignDir, '.runtime', 'tmp'), 'room', Buffer.alloc(LAST_BYTES)), { force: true });
    return null;
  } catch (e) {
    return reason(e, 'записи');
  }
}

/** The folder of a file that never existed may be missing too. */
async function moveInto(tmp: string, file: string): Promise<void> {
  try {
    await rename(tmp, file);
  } catch (e) {
    if (codeOf(e) !== 'ENOENT') throw e;
    await makeFolder(path.dirname(file));
    await rename(tmp, file);
  }
}

function moveIntoSync(tmp: string, file: string): void {
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    if (codeOf(e) !== 'ENOENT') throw e;
    makeFolderSync(path.dirname(file));
    fs.renameSync(tmp, file);
  }
}

/** A rename does not cross drives (or volumes of a container): the temp file has to lie beside its target then. */
const crossesDrives = (e: unknown): boolean => codeOf(e) === 'EXDEV';

/** Makes the new directory entry durable. Windows refuses to sync a folder and does not need it. */
async function syncDir(dir: string): Promise<void> {
  if (process.platform === 'win32') return;
  try {
    const handle = await open(dir, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // the rename has happened; a file system that cannot sync a folder still has the file
  }
}

function syncDirSync(dir: string): void {
  if (process.platform === 'win32') return;
  try {
    const fd = fs.openSync(dir, 'r');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // the rename has happened; a file system that cannot sync a folder still has the file
  }
}

/** What is being done to a file now. `over`: resolves with its end. `stopped`: a last write (`replaceGuardedSync`) came first. */
interface UnderWay { over: Promise<void>; flight: Flight; stopped: boolean }
const atFile = new Map<string, UnderWay>();
/** One file, however its path is spelled: Windows does not tell letters of two cases apart. */
const fileKey = (file: string): string => (process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file));

/**
 * One at a time for a file, from the look at its bytes to the rename: two that both found it as they expected would both
 * write it, and what the first one wrote would be gone without a word. `step` waits for nothing but the disk, and asks
 * `mine.stopped` right before it changes the file: the last write of a table waits for nobody.
 */
async function alone<V>(file: string, flight: Flight, step: (mine: UnderWay) => Promise<V>): Promise<V> {
  const key = fileKey(file);
  for (let before = atFile.get(key); before; before = atFile.get(key)) await before.over;
  let end = (): void => {};
  const mine: UnderWay = { over: new Promise<void>((done) => (end = done)), flight, stopped: false };
  atFile.set(key, mine);
  try {
    return await step(mine);
  } finally {
    atFile.delete(key);
    end();
  }
}

/**
 * Replace `file` with `bytes` only if its current content hashes to `expect` (null: it must not exist).
 * Never rejects. The target holds either the old or the new bytes at every moment, and no temp file stays behind.
 *
 * What is left open: an in-place write by another program between the last check and the rename. Windows refuses
 * the rename while that program holds the file, the check then runs again and sees the edit; elsewhere such a
 * write is lost.
 */
export async function replaceGuarded(file: string, bytes: Buffer, expect: string | null, o: ReplaceOptions): Promise<ReplaceResult> {
  const delays = o.delaysMs ?? DELAYS_MS;
  let waits = 0;
  /** Repeats a step that failed because the file is in use, after the next delay of the list. */
  const patiently = async <V>(step: () => Promise<V>): Promise<V> => {
    for (;;) {
      try {
        return await step();
      } catch (e) {
        if (!IN_USE.has(codeOf(e)) || waits >= delays.length) throw e;
        await sleep(delays[waits++]);
      }
    }
  };

  const flight: Flight = o.flight ?? { moving: null, stopped: false };
  let tmp: string | null = null;
  try {
    mayWrite(file);
    const old = await patiently(() => currentBytes(file));
    if (tagOrNull(old) !== expect) return { state: 'changed' };
    await o.onBefore?.(old);

    o.fault?.('temp', file);
    let temp = await writeTemp(o.tmpDir, file, bytes);
    tmp = temp.tmp;

    const move = () => patiently(() => alone(file, flight, async (mine) => {
      o.fault?.('guard', file);
      if (tagOrNull(await currentBytes(file)) !== expect || flight.stopped || mine.stopped) return false;
      o.fault?.('rename', file);
      mayWrite(file);
      flight.moving = temp.tmp;
      try {
        await moveInto(temp.tmp, file);
      } finally {
        flight.moving = null;
      }
      return true;
    }));
    const moved = await move().catch(async (e: unknown) => {
      if (!crossesDrives(e)) throw e;
      const far = temp.tmp;
      temp = await writeTemp(path.dirname(file), file, bytes);
      tmp = temp.tmp;
      await rm(far, { force: true }).catch(() => {});
      return move();
    });
    if (!moved) return { state: 'changed' };
    tmp = null;

    await syncDir(path.dirname(file));
    return { state: 'written', tag: sha256(bytes), mtimeMs: temp.mtimeMs, size: temp.size };
  } catch (e) {
    return { state: 'busy', error: reason(e, 'записи') };
  } finally {
    if (tmp !== null) await rm(tmp, { force: true }).catch(() => {});
  }
}

export interface RemoveOptions {
  /** Waits between attempts while the file is in use. Default 15, 30, 60, 120, 250, 500. */
  delaysMs?: readonly number[];
  /** Tests only: called before the named step; may throw or edit the file. */
  fault?(step: 'guard' | 'unlink'): void;
}

export type RemoveResult =
  | { state: 'removed' }
  /** The file no longer hashes to `expect`. */
  | { state: 'changed' }
  /** Locked. `error` is Russian, ready to show. */
  | { state: 'busy'; error: string };

/**
 * Removes `file` only while its content still hashes to `expect`: the caller has a copy of exactly these bytes.
 * A file that is already gone counts as removed. Never rejects.
 */
export async function removeGuarded(file: string, expect: string, o: RemoveOptions = {}): Promise<RemoveResult> {
  const delays = o.delaysMs ?? DELAYS_MS;
  const flight: Flight = { moving: null, stopped: false };
  for (let waits = 0; ; ) {
    try {
      return await alone<RemoveResult>(file, flight, async (mine) => {
        o.fault?.('guard');
        const now = await currentBytes(file);
        if (now === null) return { state: 'removed' };
        if (sha256(now) !== expect || mine.stopped) return { state: 'changed' };
        o.fault?.('unlink');
        mayWrite(file);
        // gone from its place, as a temp file is after its rename
        flight.moving = file;
        try {
          await unlink(file);
        } finally {
          flight.moving = null;
        }
        await syncDir(path.dirname(file));
        return { state: 'removed' };
      });
    } catch (e) {
      if (absent(e)) return { state: 'removed' };
      if (!IN_USE.has(codeOf(e)) || waits >= delays.length) return { state: 'busy', error: reason(e, 'записи') };
      await sleep(delays[waits++]);
    }
  }
}

/** Blocks the thread: only for the last writes of a process that is exiting. */
function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const SETTLE_MS = 300;
/** Those that were waited for in vain: a disk that hangs costs a process that exits this wait once, not at every file it asks about. */
const hung = new WeakSet<Flight>();
/**
 * Waits, at most `SETTLE_MS`, until a rename already given to the system is done: started after the check of
 * the bytes, it could otherwise put an older state over the last one a process writes before it exits.
 */
export function settleFlight(flight: Flight): void {
  const going = () => flight.moving !== null && fs.existsSync(flight.moving);
  if (hung.has(flight) || !going()) return;
  // by the clock: a pause of 5 ms takes 15 on Windows
  for (const till = performance.now() + SETTLE_MS; going(); pause(5)) if (performance.now() >= till) return void hung.add(flight);
}

/**
 * The same guard without backups and with three short retries, for the moment the process exits. Whatever else this process
 * is doing to the file ends first or not at all: 'written' is what the file holds from then on. 'busy' too when it takes longer.
 */
export function replaceGuardedSync(file: string, bytes: Buffer, expect: string | null, tmpDir: string): 'written' | 'changed' | 'busy' {
  const other = atFile.get(fileKey(file));
  let tmp: string | null = null;
  try {
    mayWrite(file);
    if (other) {
      settleFlight(other.flight);
      if (other.flight.moving !== null && fs.existsSync(other.flight.moving)) return 'busy';
    }
    if (tagOrNull(currentBytesSync(file)) !== expect) return 'changed';
    let temp = writeTempSync(tmpDir, file, bytes);
    tmp = temp;
    let beside = false;
    for (let waits = 0; ; waits++) {
      try {
        if (tagOrNull(currentBytesSync(file)) !== expect) return 'changed';
        moveIntoSync(temp, file);
        tmp = null;
        if (other) other.stopped = true;
        syncDirSync(path.dirname(file));
        return 'written';
      } catch (e) {
        if (crossesDrives(e) && !beside) {
          beside = true;
          const far = temp;
          temp = writeTempSync(path.dirname(file), file, bytes);
          tmp = temp;
          fs.rmSync(far, { force: true });
          continue;
        }
        if (!IN_USE.has(codeOf(e)) || waits >= SYNC_DELAYS_MS.length) return 'busy';
        pause(SYNC_DELAYS_MS[waits]);
      }
    }
  } catch {
    return 'busy';
  } finally {
    if (tmp !== null) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // the start of the next server empties the temp folder
      }
    }
  }
}
