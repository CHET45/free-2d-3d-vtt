// «Место на диске» of the GM's console: what the campaign's folder holds and what may be thrown away. Nothing goes by
// itself: unused pictures go to the bin (pictures.ts), a removed scene goes for good a month later. Models are only
// counted: the GM's library offers each of them, used or not.

import path from 'node:path';
import type { AssetMeta } from '../shared/model.ts';
import type { StorageAmount, StorageLook } from '../shared/protocol.ts';
import { filesUnder, REMOVED_DAYS, sized } from './pictures.ts';
import type { PicturesApi } from './pictures.ts';
import { WHY } from './scenes.ts';
import type { SceneAnswer, ScenesApi } from './scenes.ts';

export interface StorageOptions {
  campaignDir: string;
  pictures: PicturesApi;
  /** The scenes removed in the console, and the queue their files are changed in (scenes.ts). */
  shelf: Pick<ScenesApi, 'removed' | 'purge' | 'inTurn'>;
  assets(): AssetMeta[];
  clock(): number;
  log(line: string): void;
}

export interface StorageApi {
  /** Null: nothing lives at this address. */
  handle(method: string | undefined, at: string): Promise<SceneAnswer | null>;
}

const sum = (list: ReadonlyArray<{ size: number }>): StorageAmount => ({ files: list.length, bytes: list.reduce((n, f) => n + f.size, 0) });

export function openStorage(o: StorageOptions): StorageApi {
  const old = () => o.shelf.removed().filter((s) => s.at < o.clock() - REMOVED_DAYS * 86_400_000);
  const weigh = (dir: string) => filesUnder(dir).then(sized).then(sum);

  async function look(): Promise<StorageLook> {
    const shelf = o.shelf.removed();
    const expired = new Set(old().map((s) => s.id));
    const [all, copies, bin, sizes] = await Promise.all([
      o.pictures.all(), filesUnder(path.join(o.campaignDir, 'backups')).then(sized), o.pictures.bin(), Promise.all(shelf.map((s) => weigh(s.dir))),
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
      bin: sum(bin),
      removed,
      old: { files: gone.length, bytes: gone.reduce((n, s) => n + s.bytes, 0) },
      days: REMOVED_DAYS,
    };
  }

  return {
    async handle(method, at) {
      const get = method === 'GET' && at === '/gm/api/storage';
      const post = method === 'POST' && (at === '/gm/api/storage/pictures' || at === '/gm/api/storage/scenes');
      if (!get && !post) return null;
      try {
        if (get) return { code: 200, body: { ...await look() } };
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
