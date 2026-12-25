// «Скачать кампанию»: the campaign with the GM's own flat scenes as one archive, written as it is read. Another table
// takes it with `node tools/campaign.mjs restore` (campaign-restore.ts). The players' personal links and the browsers known
// under their names stay behind (they are keys), and so do the backups and what the server keeps for itself while it runs.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { safeZipName, zipWriter } from '../shared/zip.ts';
import { BINDS_FILE } from './name-binds.ts';
import { PLAYERS_FILE } from './player-keys.ts';
import { filesUnder, sized } from './pictures.ts';

// The note inside the archive has both languages (lang: the whole file as is).

/** Without zip64 an archive ends at 4 GB; the rest is room for names. */
export const ARCHIVE_MAX = 4_200_000_000;
/** Not in the archive, nor taken from one. Of the campaign's folder, by the first part of the path. */
export const LEFT: ReadonlySet<string> = new Set([PLAYERS_FILE, BINDS_FILE, 'backups', '.runtime']);

const README = `Кампания стола одним архивом.

Как открыть её на другом компьютере:
1. Поставьте там стол последней версии и один раз запустите его, потом остановите: Ctrl+C.
2. Архив распаковывать не нужно. В папке стола откройте окно команд и выполните (путь к архиву в кавычках):
   node tools/campaign.mjs restore "путь к архиву"
3. Запустите стол снова.

Кампания, которая там уже была, не пропадёт: команда уберёт её в папку before-restore-… с датой и скажет куда. Если стол там запускается с ключом --data, добавьте к команде тот же ключ.

Если архив не открывается, он скачался не целиком: скачайте его ещё раз.

В архиве нет личных ссылок игроков: это ключи от стола. Выдайте новые в разделе «Игроки».
Нет в нём и резервных копий: они остались на прежнем компьютере.

---

The campaign of a table as one archive.

To open it on another computer:
1. Install the latest version of the table there, start it once and stop it: Ctrl+C.
2. Do not unpack the archive. Open a command window in the table's folder and run (the path in quotes):
   node tools/campaign.mjs restore "path to the archive"
3. Start the table again.

A campaign that was there is not lost: the command moves it into a dated folder before-restore-… and says where. If that
table starts with --data, add the same to the command.

The players' personal links are keys and are not in the archive: give new ones in “Players”. Nor are the backups.
`;
export const README_NAME = 'ПРОЧТИ.txt';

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
  yield* zip.add(README_NAME, new TextEncoder().encode(README));
  for (const f of files) {
    const bytes = await readFile(f.file).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; });
    if (bytes) yield* zip.add(f.name, bytes);
  }
  yield zip.end();
}
