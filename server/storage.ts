// «Место на диске» of the GM's console: what the campaign's folder holds and what may be thrown away. Nothing goes by
// itself but the session records past their days in the bin: unused pictures go to the bin (pictures.ts), a removed scene
// goes for good a month later. Models are only
// counted: the GM's library offers each of them, used or not.

import { rename, rm, utimes } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { AssetMeta } from '../shared/model.ts';
import type { StorageAmount, StorageLook } from '../shared/protocol.ts';
import { listSessions } from './chronicle-files.ts';
import { filesUnder, REMOVED_DAYS, sized } from './pictures.ts';
import type { PicturesApi } from './pictures.ts';
import { WHY } from './scenes.ts';
import type { SceneAnswer, ScenesApi } from './scenes.ts';
import { makeFolder } from './store/atomic.ts';

export interface StorageOptions {
  campaignDir: string;
  pictures: PicturesApi;
  /** The scenes removed in the console, and the queue their files are changed in (scenes.ts). */
  shelf: Pick<ScenesApi, 'removed' | 'purge' | 'inTurn'>;
  assets(): AssetMeta[];
  /** The record file being written now (TableServer.recording): its session is never offered for removal. */
  recording(): string | null;
  clock(): number;
  log(line: string): void;
}

export interface StorageApi {
  /** Null: nothing lives at this address. */
  handle(method: string | undefined, at: string): Promise<SceneAnswer | null>;
}

const sum = (list: ReadonlyArray<{ size: number }>): StorageAmount => ({ files: list.length, bytes: list.reduce((n, f) => n + f.size, 0) });
/** The newest recorded sessions stay whatever the GM cleans: the replay of the last evenings. */
export const KEEP_RECORDS = 10;

export function openStorage(o: StorageOptions): StorageApi {
  const old = () => o.shelf.removed().filter((s) => s.at < o.clock() - REMOVED_DAYS * 86_400_000);
  const weigh = (dir: string) => filesUnder(dir).then(sized).then(sum);
  const chronicle = path.join(o.campaignDir, 'chronicle');
  /** Where removed records wait REMOVED_DAYS before they go for good, as the pictures of the bin do. */
  const chronicleBin = path.join(o.campaignDir, 'backups', 'chronicle-removed');

  /** The records whose days in the bin are over go for good, whenever the GM looks at the place on the disk. */
  async function emptyRecords(): Promise<void> {
    const expired = (await filesUnder(chronicleBin).then(sized)).filter((f) => f.at < o.clock() - REMOVED_DAYS * 86_400_000);
    for (const f of expired) await rm(f.file, { force: true });
    if (expired.length > 0) o.log(`Убранные записи сессий пролежали ${REMOVED_DAYS} дней и удалены насовсем: файлов ${expired.length}`);
  }

  /** Moves the files of the old sessions to the bin, stamped with the time they went. */
  async function binRecords(old: Array<{ files: string[] }>): Promise<number> {
    await makeFolder(chronicleBin);
    let files = 0;
    for (const s of old) {
      // a session goes whole or not at all: a part the disk refuses brings the moved ones back
      const moved: Array<[from: string, to: string]> = [];
      try {
        for (const name of s.files) {
          const from = path.join(chronicle, name);
          let to = path.join(chronicleBin, name);
          for (let n = 2; existsSync(to); n++) to = path.join(chronicleBin, `${n}-${name}`);
          // stamped before the move: a file in the bin always counts its days from its removal
          await utimes(from, new Date(o.clock()), new Date(o.clock()));
          await rename(from, to);
          moved.push([from, to]);
        }
      } catch (e) {
        for (const [from, to] of moved) await rename(to, from).catch(() => {});
        throw e;
      }
      files += moved.length;
    }
    return files;
  }

  /**
   * The sessions of the chronicle with their files, and those that may go: past the newest KEEP_RECORDS and not the one
   * being recorded. Only the files a session is made of (chronicle-files.ts names them); nothing else of the folder.
   */
  async function records() {
    const all = await listSessions(chronicle);
    const now = o.recording();
    const live = now === null ? null : path.basename(now);
    const sizes = async (names: string[]) => sized(names.map((n) => path.join(chronicle, n)));
    const old = all.slice(KEEP_RECORDS).filter((s) => live === null || !s.files.includes(live));
    return { all: await sizes(all.flatMap((s) => s.files)), sessions: all.length, old, oldFiles: await sizes(old.flatMap((s) => s.files)) };
  }

  /** `quick`: the sizes, without the search for unused pictures. */
  async function look(quick = false): Promise<StorageLook> {
    const shelf = o.shelf.removed();
    const expired = new Set(old().map((s) => s.id));
    const [all, copies, bin, sizes, recorded] = await Promise.all([
      o.pictures.all(!quick), filesUnder(path.join(o.campaignDir, 'backups')).then(sized), o.pictures.bin(), Promise.all(shelf.map((s) => weigh(s.dir))), records(),
    ]);
    const removed = shelf.map((s, i) => ({ id: s.id, title: s.title, bytes: sizes[i].bytes }));
    const gone = removed.filter((s) => expired.has(s.id));
    const elsewhere = [o.pictures.binDir, ...shelf.map((s) => s.dir)].map((d) => d + path.sep);
    return {
      pictures: sum(all.filter((p) => !p.sound)),
      models: sum(o.assets().filter((a) => a.kind === 'model').map((a) => ({ size: a.bytes }))),
      sounds: sum(all.filter((p) => p.sound)),
      copies: sum(copies.filter((f) => !elsewhere.some((d) => f.file.startsWith(d)))),
      unused: sum(all.filter((p) => p.idle)),
      ...(quick ? { searching: true as const } : {}),
      bin: sum(bin),
      removed,
      old: { files: gone.length, bytes: gone.reduce((n, s) => n + s.bytes, 0) },
      days: REMOVED_DAYS,
      records: { ...sum(recorded.all), sessions: recorded.sessions },
      oldRecords: { ...sum(recorded.oldFiles), sessions: recorded.old.length },
      keepRecords: KEEP_RECORDS,
    };
  }

  return {
    async handle(method, at) {
      const quick = at === '/gm/api/storage/sizes';
      const get = method === 'GET' && (at === '/gm/api/storage' || quick);
      const post = method === 'POST' && (at === '/gm/api/storage/pictures' || at === '/gm/api/storage/scenes' || at === '/gm/api/storage/records');
      if (!get && !post) return null;
      try {
        // a file somebody holds goes the next time
        await emptyRecords().catch((e: unknown) => o.log(`«Место на диске»: ${e instanceof Error ? e.message : String(e)}`));
        if (get) return { code: 200, body: { ...await look(quick) } };
        if (at.endsWith('/records')) {
          // counted anew now: a session that began meanwhile pushes another one past the newest
          const { old } = await records();
          const files = await binRecords(old);
          o.log(`Старые записи сессий убраны в backups/chronicle-removed на ${REMOVED_DAYS} дней: ${old.length} (файлов ${files})`);
          return { code: 200, body: { files: old.length, look: await look() } };
        }
        if (at.endsWith('/scenes')) {
          const files = await o.shelf.purge(old().map((s) => s.id));
          return { code: 200, body: { files, look: await look() } };
        }
        const files = await o.shelf.inTurn(() => o.pictures.clean());
        o.log(`Ненужные картинки убраны в корзину: ${files}`);
        return { code: 200, body: { files, look: await look() } };
      } catch (e) {
        o.log(`«Место на диске»: ${e instanceof Error ? e.message : String(e)}`);
        return { code: 500, body: { error: `${get ? 'Папку кампании не удалось прочитать.' : 'Убрать не удалось: один из файлов не читается, поэтому неясно, что ещё нужно.'} ${WHY}` } };
      }
    },
  };
}
