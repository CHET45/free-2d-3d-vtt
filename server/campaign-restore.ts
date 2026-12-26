// The other way of «Скачать кампанию» (campaign-archive.ts): an archive becomes the campaign of a table, by a command while
// the table does not run (`node tools/campaign.mjs restore <archive>`, `restoreCampaign`), or from «Настройки»: checked and
// unpacked beside the table that goes on playing (`checkArchive`), put in its place by tools/run.mjs between two servers
// (`openWaiting`). An archive comes from anywhere, so nothing of it is trusted: names that leave the folder, links and sizes
// refuse it whole before the first byte is written, a file of a kind no campaign has is left out by name. Everything is
// unpacked aside and checked, and only then changes places with what was there (campaign-moves.ts), which stays in a dated
// folder beside. Whatever fails on the way, the campaign is the one before.

import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { copyFile, mkdir, open, readdir, readFile, rename, rm, rmdir, stat, statfs, writeFile } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createInflateRaw } from 'node:zlib';
import { nameKey } from '../shared/ids.ts';
import { LIMITS as CAPS } from '../shared/limits.ts';
import type { Result } from '../shared/issue.ts';
import { SCHEMA } from '../shared/migrate.ts';
import type { ArchiveLook, ArchiveWhose } from '../shared/protocol.ts';
import { parsePlayersFile } from '../shared/validate/players.ts';
import { listZip, zipDataAt } from '../shared/zip.ts';
import type { ZipItem, ZipLimits, ZipSource } from '../shared/zip.ts';
import { ARCHIVE_MAX, CAMPAIGN_MARK_FILE, LEFT, MARK_FILE, readMark, README_NAME, RECORD_NAME } from './campaign-archive.ts';
import { ASIDE, backwards, carryOut, codeOf, listFile, lockAside, move, there, writeWhole } from './campaign-moves.ts';
import type { Halt, Move, Moves } from './campaign-moves.ts';
import { JOURNAL_FILE, parseJournalFile, printJournalFile, withoutPrivate } from './journal-store.ts';
import { BINDS_FILE, NO_PRINT, parseBinds } from './name-binds.ts';
import { PLAYERS_FILE } from './player-keys.ts';
import { KIT } from './scenes.ts';
import { parseShown, printShown, SHOWN_FILE } from './shown.ts';
import { absent } from './store/atomic.ts';
import { heldBy, takeLock } from './store/lock.ts';
import type { LockProbe } from './store/lock.ts';

const LIMITS: ZipLimits = { entries: 65_000, bytes: ARCHIVE_MAX };
/** What the files of a campaign and of a flat scene are. Nothing a computer would run, no code of a scene. */
const KINDS = /\.(?:json|jsonl|txt|md|bin|png|jpe?g|webp|glb|mp3|ogg|m4a)$/i;
/** A part of a path Windows would take for another name, or for a device. */
const ODD_PART = /[<>"|?*]|[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;
/** What archivers and file managers add on their own. */
const LITTER = /(?:^|\/)(?:__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i;
const SCENE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
/** What a scene of the GM's own has: a map, or a level out of a file. */
const FLAT = ['map.json', 'level.json'];
const PIECE = 1 << 20;
/** A file of a campaign read whole to see its version; the ones with a version are far smaller. */
const VERSION_MAX = 32_000_000;
/**
 * In `ASIDE`: the archive unpacked, what was found in it, and from the page the archive itself while it comes and `NEXT`, where
 * it is unpacked: one checked before waits on until this one is in order too, and lies in `WAS` while they change places.
 */
const [NEW, READY, UPLOAD, NEXT, WAS] = ['new', 'ready.json', 'upload.zip', 'next', 'was'];
/** Of `NEW`: what tells whose archive it is and what is private in it, kept apart until it is settled (`settlePrivate`). */
const APART = 'apart';

export interface RestoreTo {
  /** Where the campaign lies; the copy of what was there is made in it. */
  base: string;
  campaignDir: string;
  scenesDir: string;
  stateDir: string;
  /** A scene of the program itself has this name: the archive's stays out. */
  taken(scene: string): boolean;
  /** What the campaign was given of the starter set and the kits: its record, and that of a campaign which comes without one (server/kits.ts `recordOf`). */
  starter?: { file: string; of(campaign: string): string };
}

/** `RestoreTo.taken` of a table: the examples and the scenes of code are the program's, and a scene in both folders does not open. */
export const takenIn = (scenesDir: string, ofProgram: string) => (id: string): boolean => KIT.has(id)
  || existsSync(path.resolve(scenesDir) === path.resolve(ofProgram) ? path.join(ofProgram, id, 'scene.ts') : path.join(ofProgram, id));

export interface Restored {
  files: number;
  bytes: number;
  /** The folder with what was there; null: nothing was. */
  kept: string | null;
  scenes: string[];
  /** Scenes of the archive that stayed out, their names are `taken`. */
  scenesLeft: string[];
  /** Flat scenes of the campaign before that the archive does not have: they stay in the list. */
  scenesStay: string[];
  /** Files left out: of a kind no campaign has, or the keys a campaign gives (they work only where they were given). */
  left: string[];
  /** The archive is of this very campaign of this very table (both marks), or the GM says so: the players' links and browsers stay as they are. */
  sameTable: boolean;
  whose: ArchiveWhose;
  /** Lines of the journal private to a player that stayed out: this table does not know whose his name is. */
  privateLeft: number;
  /** Such lines that came all the same, by the GM's word: whoever takes the name first reads them. */
  open: number;
}

interface Wanted { item: ZipItem; to: string }

/** The parts of the archive's list that go in, by the place they go to under the folder it is unpacked in. */
function sort(items: ZipItem[], taken: RestoreTo['taken']): { wanted: Wanted[]; scenes: string[]; scenesLeft: string[]; left: string[] } {
  const link = items.find((i) => i.special);
  if (link) throw new Error(`Архив не принят: «${link.name}» в нём ссылка, а не файл. В архиве кампании ссылок не бывает.`);
  let named = items.filter((i) => !LITTER.test(i.name)).map((item) => ({ item, name: item.name }));
  // unpacked and packed again, on a Mac it happens by itself: everything lies one folder deeper
  const top = named[0]?.name.split('/')[0] ?? '';
  if (!named.some((n) => n.name.startsWith('campaign/')) && named.every((n) => n.name.startsWith(`${top}/`))) {
    named = named.map((n) => ({ ...n, name: n.name.slice(top.length + 1) }));
  }
  const wanted: Wanted[] = [];
  const left: string[] = [];
  const [scenes, scenesLeft] = [new Set<string>(), new Set<string>()];
  for (const { item, name } of named) {
    if (name === README_NAME) continue;
    if (name === RECORD_NAME) {
      wanted.push({ item, to: name });
      continue;
    }
    const parts = name.split('/');
    const sound = KINDS.test(name) && !parts.some((p) => p.startsWith('.') || ODD_PART.test(p));
    const [root, first] = parts;
    if (root === 'scenes' && parts.length > 2 && SCENE_RE.test(first) && taken(first)) scenesLeft.add(first);
    else if (sound && root === 'campaign' && parts.length > 1 && !LEFT.has(first.toLowerCase())) wanted.push({ item, to: name });
    else if (sound && root === 'scenes' && parts.length > 2 && SCENE_RE.test(first)) {
      scenes.add(first);
      wanted.push({ item, to: name });
    } else if (sound && root === 'server' && first === 'state' && parts.length === 3 && name.endsWith('.json')) wanted.push({ item, to: `state/${parts[2]}` });
    else left.push(name);
  }
  if (!wanted.some((w) => w.to.startsWith('campaign/'))) throw new Error('Это не архив кампании: в нём нет папки campaign. Нужен файл, который дала кнопка «Скачать кампанию».');
  return { wanted, scenes: [...scenes], scenesLeft: [...scenesLeft], left };
}

/** A JSON file through the reader of the server; null: none, or it does not read. */
async function readKept<T>(file: string, max: number, parse: (raw: unknown) => Result<T>): Promise<T | null> {
  try {
    if ((await stat(file)).size > max) return null;
    const read = parse(JSON.parse(await readFile(file, 'utf8')));
    return read.ok ? read.value : null;
  } catch {
    return null;
  }
}

/**
 * What a player and the GM told each other alone goes by his name, and under a name nobody took yet anybody may join.
 * So it comes in only over the campaign the archive is of, on the table it is of, and there only for the names whose link or
 * browser is known; these come over from the campaign that makes room. Campaigns that take turns on one table have players
 * of their own, hence two marks. In any doubt it stays out, counted. `mine`: the GM says that the archive is of this
 * campaign and this table, and then all of it comes; `open` counts the lines of names nobody guards here. His word stands for
 * a mark that is missing, never against two that differ: the players of another campaign get nothing of this one.
 * `at`: the folder of the unpacked. `was`: the campaign there now. `put`: writes it; else it is only counted. What is read is
 * never what is written, so doing it again after a kill gives the same.
 */
async function settlePrivate(at: string, was: string, put: boolean, said: boolean): Promise<{ sameTable: boolean; whose: ArchiveWhose; privateLeft: number; open: number; left: string[] }> {
  const [apart, fresh] = [path.join(at, APART), path.join(at, 'campaign')];
  const marks = (dir: string) => Promise.all([MARK_FILE, CAMPAIGN_MARK_FILE].map((f) => readMark(path.join(dir, f))));
  const [here, from] = [await marks(was), await marks(apart)];
  const [table, campaign] = here.map((m, i) => (m === null || from[i] === null ? null : m === from[i]));
  const whose = campaign === false ? 'other' : campaign === null || table === null ? 'unmarked' : table ? 'same' : 'elsewhere';
  const mine = said && whose !== 'other';
  const sameTable = mine || whose === 'same';
  if (put) {
    // the first mark is the table's and stays, the second is the campaign's and comes with it
    if (here[0] !== null) await copyFile(path.join(was, MARK_FILE), path.join(fresh, MARK_FILE));
    // by the GM's word it is this table's: with it the next archive of the same table is known without asking
    else if (mine && from[0] !== null) await copyFile(path.join(apart, MARK_FILE), path.join(fresh, MARK_FILE));
    const own = from[1] !== null ? apart : mine && here[1] !== null ? was : null;
    if (own !== null) await copyFile(path.join(own, CAMPAIGN_MARK_FILE), path.join(fresh, CAMPAIGN_MARK_FILE));
  }
  const known = new Set<string>();
  if (sameTable) {
    if (put) for (const f of [PLAYERS_FILE, BINDS_FILE]) await copyFile(path.join(was, f), path.join(fresh, f)).catch((e: unknown) => { if (!absent(e)) throw e; });
    const roster = await readKept(path.join(was, PLAYERS_FILE), CAPS.fileBytes.players, parsePlayersFile);
    const binds = await readKept(path.join(was, BINDS_FILE), CAPS.fileBytes.binds, parseBinds);
    for (const p of roster?.players ?? []) known.add(nameKey(p.name));
    for (const b of [...(binds?.names ?? []), ...(binds?.held ?? [])]) if (b.prints.some((p) => p !== NO_PRINT)) known.add(nameKey(b.name));
  }
  const guarded = (key: string) => known.has(key);
  const left: string[] = [];
  let [privateLeft, open] = [0, 0];
  /** A file the server would not read is not taken: what is in it cannot be told apart. */
  const sift = async <T>(name: string, max: number, parse: (raw: unknown) => Result<T>, split: (file: T) => { printed: string; left: number }) => {
    const file = path.join(apart, name);
    if (!(await there(file))) return;
    const read = await readKept(file, max, parse);
    if (read === null) {
      left.push(`campaign/${name}`);
      return;
    }
    const now = split(read);
    if (mine) open += now.left;
    else privateLeft += now.left;
    if (!put) return;
    if (now.left > 0 && !mine) await writeFile(path.join(fresh, name), now.printed);
    else await copyFile(file, path.join(fresh, name));
  };
  await sift(JOURNAL_FILE, CAPS.fileBytes.journal, parseJournalFile, (f) => {
    const now = withoutPrivate(f, guarded);
    return { printed: printJournalFile(now.file), left: now.left };
  });
  await sift(SHOWN_FILE, CAPS.fileBytes.shown, parseShown, (f) => {
    const shown = f.shown.filter((l) => (l.to ?? []).every((n) => guarded(nameKey(n))));
    return { printed: printShown({ ...f, shown }), left: f.shown.length - shown.length };
  });
  return { sameTable, whose, privateLeft, open, left };
}

/** `length` bytes of the archive from `at`: a model or a track is not read into the memory whole. */
async function* pieces(archive: FileHandle, at: number, length: number): AsyncGenerator<Buffer> {
  for (let done = 0; done < length;) {
    const { buffer, bytesRead } = await archive.read(Buffer.allocUnsafe(Math.min(PIECE, length - done)), 0, undefined, at + done);
    if (bytesRead === 0) return;
    done += bytesRead;
    yield buffer.subarray(0, bytesRead);
  }
}

/** Writes one file of the archive to `file`, checking its size and sum as it goes. */
async function unpack(archive: FileHandle, source: ZipSource, item: ZipItem, end: number, file: string): Promise<void> {
  const broken = (why: string) => new Error(`Архив не принят: файл «${item.name}» ${why}. Скачайте архив ещё раз.`);
  const start = await zipDataAt(source, item, end);
  if (!start.ok) throw broken('обрезан или повреждён');
  let [size, sum] = [0, 0];
  const count = new Transform({
    transform(chunk: Buffer, _enc, next) {
      size += chunk.length;
      sum = crc32(chunk, sum);
      // a small file that unpacks without end stops at the size it named
      if (size > item.size) next(broken('больше, чем указано в архиве'));
      else next(null, chunk);
    },
  });
  // `wx`: two names that are one file here (Rin.json and rin.json on Windows) must not become one silently
  const out = createWriteStream(file, { flags: 'wx' });
  try {
    const data = pieces(archive, start.value, item.packed);
    if (item.deflated) await pipeline(data, createInflateRaw(), count, out);
    else await pipeline(data, count, out);
  } catch (e) {
    if (codeOf(e) === 'EEXIST') throw new Error(`Архив не принят: файл «${item.name}» встречается в нём дважды, большими и маленькими буквами.`);
    if (codeOf(e).startsWith('Z_') || codeOf(e) === 'ERR_BUFFER_TOO_LARGE') throw broken('повреждён');
    throw e;
  }
  if (size !== item.size || sum !== item.crc) throw broken('повреждён');
}

/** `2026-12-24-193005` by the clock of this computer. */
const stamp = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '');

/** What an archive had, once it lies unpacked. `go`: the GM said to open it; the next start of the table does. */
interface Ready { v: 1; id: string; name: string; files: number; bytes: number; scenes: string[]; scenesLeft: string[]; left: string[]; go: boolean; mine?: boolean }

const inAside = (to: { base: string }, ...parts: string[]) => path.join(to.base, ASIDE, ...parts);

/** The same of the archive on its way only: one that was checked before stays. */
export async function clearUpload(base: string): Promise<void> {
  if (await there(inAside({ base }, READY))) for (const f of [UPLOAD, NEXT]) await rm(inAside({ base }, f), { recursive: true, force: true });
  else await clearAside(base);
}

/** Throws away what was unpacked and not put in its place. The list of renames and the lock stay. */
export async function clearAside(base: string): Promise<void> {
  for (const f of [READY, UPLOAD, NEXT, WAS, NEW]) await rm(inAside({ base }, f), { recursive: true, force: true });
  for (const d of [inAside({ base }, '.runtime'), inAside({ base })]) await rmdir(d).catch(() => {});
}

/** A file of a newer table stops the server that meets it: said while there still is another campaign. */
async function refuseNewer(at: string): Promise<void> {
  const newest = SCHEMA as Readonly<Record<string, number>>;
  const look = async (dir: string, of: (file: string) => string) => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const max = Object.hasOwn(newest, of(e.name)) ? newest[of(e.name)] : null;
      if (max === null || !e.isFile() || !e.name.endsWith('.json')) continue;
      const file = path.join(dir, e.name);
      const v = await readKept(file, VERSION_MAX, (raw) => ({ ok: true, value: (raw as { v?: unknown } | null)?.v, warnings: [] }));
      if (typeof v === 'number' && v > max) throw new Error('Архив не принят: его сделал стол более новой версии. Обновите этот стол и откройте архив снова.');
    }
  };
  const campaign = path.join(at, 'campaign');
  await look(campaign, (f) => f.slice(0, -'.json'.length));
  for (const d of await readdir(campaign, { withFileTypes: true })) if (d.isDirectory()) await look(path.join(campaign, d.name), () => d.name);
  await look(path.join(at, 'state'), () => 'state');
}

/**
 * Checks the archive whole and unpacks it into `at`, a folder of `ASIDE`; `before` runs once its list is in order and before a byte is
 * written, and gives what ends the work. Rejects with a sentence for the GM, and then nothing of it is left there.
 */
async function takeApart(archive: string, to: RestoreTo, at: string, name: string, limits: ZipLimits, before?: () => Promise<void>): Promise<Ready> {
  const file = await open(archive, 'r').catch((e: unknown) => {
    throw new Error(codeOf(e) === 'ENOENT' ? `Нет файла ${archive}. Если в пути есть пробелы или «&», возьмите его в кавычки.` : `Файл ${archive} не читается: ${codeOf(e)}`);
  });
  try {
    const about = await file.stat();
    if (!about.isFile()) throw new Error(`${archive} — это папка, а нужен файл архива .zip. Если браузер распаковал его сам, сожмите папку снова.`);
    const source: ZipSource = {
      size: about.size,
      async read(at, length) {
        const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, at);
        return buffer.subarray(0, bytesRead);
      },
    };
    const list = await listZip(source, limits);
    if (!list.ok) throw new Error(`Архив не принят: ${list.issues[0].msg}.`);
    const { wanted, ...rest } = sort(list.value.items, to.taken);
    if (await there(listFile(to.base))) throw new Error('Прошлый перенос кампании ещё не закончен. Запустите стол заново: он закончит его сам.');
    const bytes = wanted.reduce((n, w) => n + w.item.size, 0);
    await before?.();
    await refuseFull(to.base, bytes);
    await rm(at, { recursive: true, force: true });
    for (const w of wanted) {
      const file2 = path.join(at, ...w.to.split('/'));
      if (!file2.startsWith(at + path.sep)) throw new Error(`Архив не принят: недопустимое имя «${w.item.name}».`);
      await mkdir(path.dirname(file2), { recursive: true });
      await unpack(file, source, w.item, list.value.end, file2);
    }
    await refuseNewer(at);
    for (const d of [APART, 'campaign', 'state']) await mkdir(path.join(at, d), { recursive: true });
    for (const f of [MARK_FILE, CAMPAIGN_MARK_FILE, JOURNAL_FILE, SHOWN_FILE]) if (await there(path.join(at, 'campaign', f))) await rename(path.join(at, 'campaign', f), path.join(at, APART, f));
    return { v: 1, id: randomUUID(), name, files: wanted.filter((w) => w.to !== RECORD_NAME && ![MARK_FILE, CAMPAIGN_MARK_FILE].some((f) => w.to === `campaign/${f}`)).length, bytes, ...rest, go: false };
  } finally {
    await file.close();
  }
}

/** Rejects when the disk of `base` has less than this. */
export async function refuseFull(base: string, bytes: number): Promise<void> {
  await mkdir(base, { recursive: true });
  // a file system that does not say has room
  const room = await statfs(base).then((s) => s.bavail * s.bsize, () => Infinity);
  if (room < bytes) throw new Error(`На диске мало места: нужно ${Math.ceil(bytes / 1e6)} МБ, свободно ${Math.floor(room / 1e6)} МБ.`);
}

/** Puts the unpacked in its place. Whoever calls holds both locks. */
async function putIn(ready: Ready, to: RestoreTo, had: boolean, now: Date, halt?: Halt): Promise<Restored & { moves: Moves }> {
  const at = inAside(to, NEW);
  const { left, ...own } = await settlePrivate(at, to.campaignDir, true, ready.mine === true);
  const copy = path.join(to.base, `before-restore-${stamp(now)}`);
  const scenesStay = await scenesBeside(to, ready.scenes);
  const steps: Move[] = [];
  if (had) steps.push([to.campaignDir, path.join(copy, 'campaign')]);
  // only the lock and empty folders
  else await rm(to.campaignDir, { recursive: true, force: true });
  if ((await readdir(to.stateDir).catch(() => [])).length > 0) steps.push([to.stateDir, path.join(copy, 'state')]);
  else if (await there(to.stateDir)) await rm(to.stateDir, { recursive: true, force: true });
  for (const id of ready.scenes) if (await there(path.join(to.scenesDir, id))) steps.push([path.join(to.scenesDir, id), path.join(copy, 'scenes', id)]);
  steps.push([path.join(at, 'campaign'), to.campaignDir], [path.join(at, 'state'), to.stateDir]);
  for (const id of ready.scenes) steps.push([path.join(at, 'scenes', id), path.join(to.scenesDir, id)]);
  if (to.starter) {
    const record = path.join(at, RECORD_NAME);
    const read = await readKept(record, CAPS.fileBytes.players, (raw) => ({ ok: raw !== null && typeof raw === 'object' && !Array.isArray(raw), value: raw, issues: [] }) as Result<unknown>);
    // one of an older version has none: of this very campaign it is the one that is here
    if (read !== null || !(own.sameTable || own.whose === 'elsewhere') || !(await there(to.starter.file))) {
      if (read === null) await writeFile(record, to.starter.of(path.join(at, 'campaign')));
      if (await there(to.starter.file)) steps.push([to.starter.file, path.join(copy, RECORD_NAME)]);
      steps.push([record, to.starter.file]);
    }
  }
  // relative: a data folder moved to another disk after a power cut still ends it
  const rel = (p: string) => path.relative(to.base, p);
  const moves: Moves = { steps: steps.map(([from, into]): Move => [rel(from), rel(into)]), copy: rel(copy) };
  await carryOut(to.base, moves, halt);
  const { v: _v, id: _id, name: _name, go: _go, mine: _mine, ...said } = ready;
  return { ...said, files: said.files - left.length, left: [...said.left, ...left], kept: (await there(copy)) ? copy : null, ...own, scenesStay, moves };
}

/** `limits`, `now`, `halt`, `probe`: for the tests. */
interface Options { limits?: ZipLimits; now?: Date; halt?: Halt; probe?: LockProbe; waiting?(line: string): void }

/**
 * Makes the archive the campaign of `to`, whose table does not run. Rejects with a sentence for the GM, and then nothing has
 * changed. `had`: whether `to` holds a campaign now (tools/paths.mjs `holdsFiles`). `ask`: before anything is moved, when
 * private lines or the players' links would be lost: whether the archive is of this campaign and this table after all; it
 * rejects when the GM does not want it.
 */
export async function restoreCampaign(archive: string, to: RestoreTo, had: boolean, { limits = LIMITS, now = new Date(), halt, probe, waiting, ask }: Options & { ask?(lost: Lost): Promise<boolean> } = {}): Promise<Restored> {
  const locks: Array<{ release(): void }> = [];
  try {
    const ready = await takeApart(archive, to, inAside(to, NEW), path.basename(archive), limits, async () => {
      const table = await heldBy(to.campaignDir);
      if (table) throw new Error(`Стол на этой папке сейчас запущен (сцена «${table.scene}»${table.port ? `, порт ${table.port}` : ''}). Остановите его в том окне, Ctrl+C, и повторите.`);
      // from here on a table does not start on this folder
      locks.push(await takeLock(to.campaignDir, { scene: 'restore', waiting }, probe));
      locks.push(await lockAside(to.base, { waiting }, probe));
      // one the page had checked is given up with this
      await rm(inAside(to, READY), { force: true });
    });
    const lost = await wouldLose(to);
    if (ask && lost) ready.mine = await ask(lost);
    const { moves: _moves, ...restored } = await putIn(ready, to, had, now, halt);
    return restored;
  } finally {
    for (const l of locks) l.release();
    if (!(await there(listFile(to.base)))) await clearAside(to.base).catch(() => {});
    // the folder the lock was made in, where there was no campaign and none came
    if (!had) for (const d of [path.join(to.campaignDir, '.runtime'), to.campaignDir]) await rmdir(d).catch(() => {});
  }
}

/** What opening an archive of another table or campaign takes from the players; `links`: those given here stop working. */
export interface Lost { links: boolean; privateLeft: number; whose: ArchiveWhose }

async function wouldLose(to: RestoreTo): Promise<Lost | null> {
  const { sameTable, whose, privateLeft } = await settlePrivate(inAside(to, NEW), to.campaignDir, false, false);
  const links = !sameTable && await there(path.join(to.campaignDir, PLAYERS_FILE));
  return links || privateLeft > 0 ? { links, privateLeft, whose } : null;
}

// ── From «Настройки», while the table runs ──

const readReady = async (base: string): Promise<Ready | null> => {
  const ready = await readFile(inAside({ base }, READY), 'utf8').then((text) => JSON.parse(text) as Ready, () => null);
  // a kill right after the renames leaves the word of the GM and nothing to open
  return ready?.v === 1 && await there(inAside({ base }, NEW, 'campaign')) ? ready : null;
};

/** Where the archive the page sends is written. */
export async function uploadFile(base: string): Promise<string> {
  await clearUpload(base);
  await mkdir(inAside({ base }), { recursive: true });
  return inAside({ base }, UPLOAD);
}

/** Checks the archive of `uploadFile` as the command does and leaves it unpacked, in place of one checked before; the campaign is not touched. `put`: for the tests. */
export async function checkArchive(to: RestoreTo, name: string, limits = LIMITS, put = move): Promise<void> {
  try {
    const ready = await takeApart(inAside(to, UPLOAD), to, inAside(to, NEXT), name, limits);
    await rm(inAside(to, UPLOAD), { force: true });
    const before = await readReady(to.base);
    // without this file nothing waits, whatever lies in the folder
    await rm(inAside(to, READY), { force: true });
    await rm(inAside(to, WAS), { recursive: true, force: true });
    if (before === null) await rm(inAside(to, NEW), { recursive: true, force: true });
    else await put(inAside(to, NEW), inAside(to, WAS)).catch((e: unknown) => writeWhole(inAside(to, READY), JSON.stringify(before)).then(() => { throw e; }));
    try {
      await put(inAside(to, NEXT), inAside(to, NEW));
    } catch (e) {
      if (before !== null) {
        await put(inAside(to, WAS), inAside(to, NEW));
        await writeWhole(inAside(to, READY), JSON.stringify(before));
      }
      throw e;
    }
    await writeWhole(inAside(to, READY), JSON.stringify(ready));
    // what does not go now goes with the next clearing
    await rm(inAside(to, WAS), { recursive: true, force: true }).catch(() => {});
  } catch (e) {
    await clearUpload(to.base).catch(() => {});
    throw e;
  }
}

const titleIn = async (dir: string, id: string): Promise<string> => {
  const meta = await readKept<{ title?: unknown }>(path.join(dir, id, 'meta.json'), 100_000, (raw) => ({ ok: true, value: (raw ?? {}) as { title?: unknown }, warnings: [] }));
  return typeof meta?.title === 'string' && meta.title.trim() ? meta.title.trim().slice(0, 120) : id;
};

/** The GM's own flat scenes, by their folders: those an archive does not have stay when it is opened. */
async function flatScenes(to: RestoreTo): Promise<string[]> {
  const dirs = await readdir(to.scenesDir, { withFileTypes: true }).catch(() => []);
  const own = dirs.filter((d) => d.isDirectory() && SCENE_RE.test(d.name) && !to.taken(d.name) && FLAT.some((f) => existsSync(path.join(to.scenesDir, d.name, f))));
  return own.map((d) => d.name).sort();
}

/** Of the GM's flat scenes those that stay beside the archive's. A disk that takes `Inn` and `inn` for one folder has the archive's in its place. */
async function scenesBeside(to: RestoreTo, brought: readonly string[]): Promise<string[]> {
  const own = await flatScenes(to);
  const other = brought.filter((id) => !own.includes(id) && existsSync(path.join(to.scenesDir, id))).map((id) => id.toLowerCase());
  return own.filter((id) => !brought.includes(id) && !other.includes(id.toLowerCase()));
}

/** What the checked archive would bring here and what would stay out, by the campaign as it is now; null: none waits. */
export async function lookArchive(to: RestoreTo): Promise<{ look: ArchiveLook; go: boolean } | null> {
  const ready = await readReady(to.base);
  if (ready === null) return null;
  const at = inAside(to, NEW);
  const { left, open: _open, ...own } = await settlePrivate(at, to.campaignDir, false, ready.mine === true);
  const out = [...ready.left, ...left];
  const chars = (await readdir(path.join(at, 'campaign', 'characters')).catch(() => [])).filter((f) => f.endsWith('.json')).length;
  return {
    go: ready.go,
    look: {
      id: ready.id, name: ready.name, files: ready.files - left.length, bytes: ready.bytes, chars,
      scenes: await Promise.all(ready.scenes.map((id) => titleIn(path.join(at, 'scenes'), id))), scenesLeft: ready.scenesLeft,
      scenesStay: await Promise.all((await scenesBeside(to, ready.scenes)).map((id) => titleIn(to.scenesDir, id))),
      left: out.length, leftSome: out.slice(0, 10), ...own,
      linksEnd: !own.sameTable && await there(path.join(to.campaignDir, PLAYERS_FILE)),
    },
  };
}

/** The GM's word to open the checked archive at the next start, or to leave it; `mine`: he says it is of this campaign and this table. False: none is there. */
export async function sayGo(base: string, go: boolean, mine = false): Promise<boolean> {
  const ready = await readReady(base);
  if (ready === null) return false;
  await writeWhole(inAside({ base }, READY), JSON.stringify({ ...ready, go, mine }));
  return true;
}

/**
 * Between two servers (tools/run.mjs): puts the archive the GM said to open in its place; null: he said nothing. `back` gives
 * the table its campaign again when no server starts on the new one. `run`: the mark of that parent (server/store/lock.ts).
 */
export async function openWaiting(to: RestoreTo, { run, now = new Date(), halt, probe, waiting }: Options & { run?: string } = {}): Promise<Restored & { back(): Promise<void> } | null> {
  const ready = await readReady(to.base);
  if (!ready?.go) return null;
  const locked = async <T>(work: () => Promise<T>): Promise<T> => {
    const locks = [await takeLock(to.campaignDir, { scene: 'restore', run, waiting }, probe)];
    try {
      locks.push(await lockAside(to.base, { run, waiting }, probe));
      return await work();
    } finally {
      for (const l of locks) l.release();
    }
  };
  const { moves, ...restored } = await locked(async () => {
    try {
      return await putIn(ready, to, true, now, halt);
    } catch (e) {
      // the word was given for this start: a folder that stays busy must not be tried at every one
      if (!(await there(listFile(to.base)))) await sayGo(to.base, false);
      throw e;
    }
  });
  // what is left of the unpacked: empty folders, and the word that was carried out
  await clearAside(to.base).catch(() => {});
  return {
    ...restored,
    back: () => locked(async () => {
      // should the clearing above not have gone: the word is not for a second time
      await rm(inAside(to, READY), { force: true });
      await carryOut(to.base, backwards(moves));
    }).then(() => clearAside(to.base)),
  };
}
