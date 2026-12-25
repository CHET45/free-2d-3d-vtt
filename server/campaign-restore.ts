// The other way of «Скачать кампанию» (campaign-archive.ts): an archive becomes the campaign of a table that does not run
// (`node tools/campaign.mjs restore <archive>`). An archive comes from anywhere, so nothing of it is trusted: names that
// leave the folder, links and sizes refuse it whole before the first byte is written, a file of a kind no campaign has is left
// out by name. Everything is unpacked aside and checked, and only then changes places with what was there, which stays
// in a dated folder beside. Whatever fails on the way, the campaign is the one before.

import { createWriteStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, rmdir, stat, statfs } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createInflateRaw } from 'node:zlib';
import { listZip, zipDataAt } from '../shared/zip.ts';
import type { ZipItem, ZipLimits, ZipSource } from '../shared/zip.ts';
import { ARCHIVE_MAX, LEFT, README_NAME } from './campaign-archive.ts';
import { heldBy, takeLock } from './store/lock.ts';

const LIMITS: ZipLimits = { entries: 65_000, bytes: ARCHIVE_MAX };
/** What the files of a campaign and of a flat scene are. Nothing a computer would run, no code of a scene. */
const KINDS = /\.(?:json|jsonl|txt|md|bin|png|jpe?g|webp|glb|mp3|ogg|m4a)$/i;
/** A part of a path Windows would take for another name, or for a device. */
const ODD_PART = /[<>"|?*]|[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;
/** What archivers and file managers add on their own. */
const LITTER = /(?:^|\/)(?:__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i;
const SCENE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
/** An editor or a virus scanner may hold a file for a moment, and Windows then refuses to move its folder. */
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);
const PIECE = 1 << 20;
const TRIES = 8;
const TRY_MS = 250;

export interface RestoreTo {
  /** Where the campaign lies; the copy of what was there is made in it. */
  base: string;
  campaignDir: string;
  scenesDir: string;
  stateDir: string;
  /** A scene of the program itself has this name: the archive's stays out. */
  taken(scene: string): boolean;
}

export interface Restored {
  files: number;
  bytes: number;
  /** The folder with what was there; null: nothing was. */
  kept: string | null;
  scenes: string[];
  /** Scenes of the archive that stayed out, their names are `taken`. */
  scenesLeft: string[];
  /** Files left out: of a kind no campaign has, or the keys a campaign gives (they work only where they were given). */
  left: string[];
}

interface Wanted { item: ZipItem; to: string }

const codeOf = (e: unknown) => (typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string' ? e.code : '');
const there = (at: string) => stat(at).then(() => true, (e: unknown) => { if (codeOf(e) === 'ENOENT') return false; throw e; });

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
    const parts = name.split('/');
    const sound = KINDS.test(name) && !parts.some((p) => p.startsWith('.') || ODD_PART.test(p));
    const [root, first] = parts;
    if (root === 'scenes' && parts.length > 2 && SCENE_RE.test(first) && taken(first)) scenesLeft.add(first);
    else if (sound && root === 'campaign' && parts.length > 1 && !LEFT.has(first)) wanted.push({ item, to: name });
    else if (sound && root === 'scenes' && parts.length > 2 && SCENE_RE.test(first)) {
      scenes.add(first);
      wanted.push({ item, to: name });
    } else if (sound && root === 'server' && first === 'state' && parts.length === 3 && name.endsWith('.json')) wanted.push({ item, to: `state/${parts[2]}` });
    else left.push(name);
  }
  if (!wanted.some((w) => w.to.startsWith('campaign/'))) throw new Error('Это не архив кампании: в нём нет папки campaign. Нужен файл, который дала кнопка «Скачать кампанию».');
  return { wanted, scenes: [...scenes], scenesLeft: [...scenesLeft], left };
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

async function move(from: string, to: string): Promise<void> {
  await mkdir(path.dirname(to), { recursive: true });
  for (let i = 1; ; i++) {
    try {
      return await rename(from, to);
    } catch (e) {
      if (!BUSY.has(codeOf(e)) || i === TRIES) throw e;
      await new Promise((r) => setTimeout(r, TRY_MS));
    }
  }
}

/** `2026-12-24-193005` by the clock of this computer. */
const stamp = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '');

/**
 * Makes the archive the campaign of `to`. Rejects with a sentence for the GM, and then nothing has changed.
 * `had`: whether `to` holds a campaign now (tools/paths.mjs `holdsFiles`). `limits`, `now`: for the tests.
 */
export async function restoreCampaign(archive: string, to: RestoreTo, had: boolean, { limits = LIMITS, now = new Date(), waiting }: { limits?: ZipLimits; now?: Date; waiting?(line: string): void } = {}): Promise<Restored> {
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

    const table = await heldBy(to.campaignDir);
    if (table) throw new Error(`Стол на этой папке сейчас запущен (сцена «${table.scene}»${table.port ? `, порт ${table.port}` : ''}). Остановите его в том окне, Ctrl+C, и повторите.`);
    const bytes = wanted.reduce((n, w) => n + w.item.size, 0);
    await mkdir(to.base, { recursive: true });
    // a file system that does not say has room
    const room = await statfs(to.base).then((s) => s.bavail * s.bsize, () => Infinity);
    if (room < bytes) throw new Error(`На диске мало места: нужно ${Math.ceil(bytes / 1e6)} МБ, свободно ${Math.floor(room / 1e6)} МБ.`);

    // from here on a table does not start on this folder
    const lock = await takeLock(to.campaignDir, { scene: 'restore', waiting });
    const aside = path.join(to.base, '.restoring');
    try {
      await rm(aside, { recursive: true, force: true });
      for (const w of wanted) {
        const at = path.join(aside, ...w.to.split('/'));
        if (!at.startsWith(aside + path.sep)) throw new Error(`Архив не принят: недопустимое имя «${w.item.name}».`);
        await mkdir(path.dirname(at), { recursive: true });
        await unpack(file, source, w.item, list.value.end, at);
      }
      const kept = await swap(aside, to, rest.scenes, had, path.join(to.base, `before-restore-${stamp(now)}`));
      return { files: wanted.length, bytes, kept, ...rest };
    } finally {
      lock.release();
      await rm(aside, { recursive: true, force: true }).catch(() => {});
      // the folder the lock was made in, where there was no campaign and none came
      if (!had) for (const d of [path.join(to.campaignDir, '.runtime'), to.campaignDir]) await rmdir(d).catch(() => {});
    }
  } finally {
    await file.close();
  }
}

/** Puts what is unpacked in `aside` in its place and what was there into `copy`; a step that fails takes the others back. */
async function swap(aside: string, to: RestoreTo, scenes: string[], had: boolean, copy: string): Promise<string | null> {
  const done: Array<[string, string]> = [];
  const step = async (from: string, at: string) => {
    await move(from, at);
    done.push([from, at]);
  };
  try {
    if (had) await step(to.campaignDir, path.join(copy, 'campaign'));
    // only the lock and empty folders
    else await rm(to.campaignDir, { recursive: true, force: true });
    if ((await readdir(to.stateDir).catch(() => [])).length > 0) await step(to.stateDir, path.join(copy, 'state'));
    else await rm(to.stateDir, { recursive: true, force: true });
    for (const id of scenes) if (await there(path.join(to.scenesDir, id))) await step(path.join(to.scenesDir, id), path.join(copy, 'scenes', id));
    await step(path.join(aside, 'campaign'), to.campaignDir);
    if (await there(path.join(aside, 'state'))) await step(path.join(aside, 'state'), to.stateDir);
    for (const id of scenes) await step(path.join(aside, 'scenes', id), path.join(to.scenesDir, id));
  } catch (e) {
    const stuck: string[] = [];
    for (const [from, at] of done.reverse()) await move(at, from).catch(() => stuck.push(at));
    if (stuck.length) throw new Error(`Не получилось: ${codeOf(e) || e}. Прежние файлы целы, но лежат в ${stuck.join(', ')}: верните их на место сами.`);
    await rm(copy, { recursive: true, force: true });
    throw new Error(`Кампания осталась прежней: её папку держит другая программа (${codeOf(e) || e}). Закройте редактор, проводник и всё, что открыто из этой папки, и повторите.`);
  }
  // the lock went along with the campaign it was taken on
  if (had) await rm(path.join(copy, 'campaign', '.runtime'), { recursive: true, force: true }).catch(() => {});
  return (await there(copy)) ? copy : null;
}
