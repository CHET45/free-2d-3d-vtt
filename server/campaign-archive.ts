// «Скачать кампанию»: the campaign with the GM's own flat scenes as one archive, written as it is read. It unpacks over
// the folder of a table on another computer. The players' personal links and the browsers known under their names stay behind
// (they are keys), and so do the backups and what the server keeps for itself while it runs.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { safeZipName, zipWriter } from '../shared/zip.ts';
import { BINDS_FILE } from './name-binds.ts';
import { PLAYERS_FILE } from './player-keys.ts';
import { filesUnder, sized } from './pictures.ts';

/** Without zip64 an archive ends at 4 GB; the rest is room for names. */
export const ARCHIVE_MAX = 4_200_000_000;
/** Of the campaign's folder, by the first part of the path. */
const LEFT = new Set([PLAYERS_FILE, BINDS_FILE, 'backups', '.runtime']);

const README = `Кампания стола одним архивом.

Как открыть её на другом компьютере:
1. Поставьте там стол и один раз запустите его, потом остановите.
2. Распакуйте архив прямо в папку стола и согласитесь заменить файлы. Папки campaign, scenes и server лягут на свои места.
3. Запустите стол снова.

Если там стол запускается с папкой данных (--data), положите campaign и scenes в неё, а файлы из server/state — в её папку state. Сцены, которые там уже лежат в папке scenes самого стола, не кладите: сцена с одним именем в двух папках не откроется.

Если архив не открывается, он скачался не целиком: скачайте его ещё раз.

В архиве нет личных ссылок игроков: это ключи от стола. Выдайте новые в разделе «Игроки».
Нет в нём и резервных копий: они остались на прежнем компьютере.
`;

export interface ArchiveFile { name: string; file: string; size: number }

export async function archiveList(o: { campaignDir: string; stateDir: string; scenes: Array<{ id: string; dir: string }> }): Promise<ArchiveFile[]> {
  const from = async (dir: string, as: string, keep: (rel: string[]) => boolean = () => true): Promise<ArchiveFile[]> => {
    const found = await sized(await filesUnder(dir));
    return found.flatMap(({ file, size }) => {
      const rel = path.relative(dir, file).split(path.sep);
      const name = [as, ...rel].join('/');
      return keep(rel) && !rel.some((p) => p.startsWith('.')) && !name.endsWith('.tmp') && safeZipName(name) ? [{ name, file, size }] : [];
    });
  };
  const parts = await Promise.all([
    from(o.campaignDir, 'campaign', (rel) => !LEFT.has(rel[0])),
    from(o.stateDir, 'server/state', (rel) => rel.length === 1 && rel[0].endsWith('.json')),
    ...o.scenes.map(({ id, dir }) => from(dir, `scenes/${id}`)),
  ]);
  return parts.flat();
}

/** The archive in pieces. A file that is gone by its turn is left out. */
export async function* archiveBytes(files: ArchiveFile[]): AsyncGenerator<Uint8Array> {
  const zip = zipWriter();
  yield* zip.add('ПРОЧТИ.txt', new TextEncoder().encode(README));
  for (const f of files) {
    const bytes = await readFile(f.file).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; });
    if (bytes) yield* zip.add(f.name, bytes);
  }
  yield zip.end();
}
