// «Скачать кампанию»: the campaign with the GM's own flat scenes as one archive, written as it is read. Another table
// takes it with `node tools/campaign.mjs restore` (campaign-restore.ts). The players' personal links and the browsers known
// under their names stay behind (they are keys), and so do the backups and what the server keeps for itself while it runs.

import { randomBytes } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { safeZipName, zipWriter } from '../shared/zip.ts';
import { BINDS_FILE } from './name-binds.ts';
import { PLAYERS_FILE } from './player-keys.ts';
import { filesUnder, sized } from './pictures.ts';
import { absent } from './store/atomic.ts';

// The note inside the archive has both languages (lang: the whole file as is).

/** Without zip64 an archive ends at 4 GB; the rest is room for names. */
export const ARCHIVE_MAX = 4_200_000_000;
/** Not in the archive, nor taken from one. Of the campaign's folder, by the first part of the path. */
export const LEFT: ReadonlySet<string> = new Set([PLAYERS_FILE, BINDS_FILE, 'backups', '.runtime']);

/** Whose archive it is: a random mark of the table, made with its first archive. A restore compares, and never takes it over. */
export const MARK_FILE = 'table-mark.json';
/**
 * The mark of the campaign, made with it and taken over with its archive: campaigns that take turns on one table each have
 * players of their own.
 */
export const CAMPAIGN_MARK_FILE = 'campaign-mark.json';
/** What the campaign was given of the starter set and the kits (server/kits.ts), at the root of the archive: it lies beside the campaign. */
export const RECORD_NAME = 'starter.json';
const MARK_RE = /^\{"mark":"([0-9a-f]{32})"\}$/;

/** The mark in a file; null: none, or not a mark. */
export async function readMark(file: string): Promise<string | null> {
  return MARK_RE.exec(await readFile(file, 'utf8').catch(() => ''))?.[1] ?? null;
}

async function markTable(campaignDir: string): Promise<void> {
  for (const name of [MARK_FILE, CAMPAIGN_MARK_FILE]) {
    const file = path.join(campaignDir, name);
    // a folder that takes no file still gives an archive; restored, it counts as another table's
    if (await readMark(file) === null) await writeFile(file, `{"mark":"${randomBytes(16).toString('hex')}"}`).catch(() => {});
  }
}

const README = `Кампания стола одним архивом.

Как открыть её на другом компьютере:
1. Поставьте там стол последней версии и один раз запустите его, потом остановите: Ctrl+C.
   Или не останавливайте, а откройте «Настройки» → «Открыть кампанию из архива…» и выберите архив: стол сделает остальное сам.
2. Архив распаковывать не нужно. В папке стола откройте окно команд и выполните (путь к архиву в кавычках):
   node tools/campaign.mjs restore "путь к архиву"
3. Запустите стол снова.

Кампания, которая там уже была, не пропадёт: команда уберёт её в папку before-restore-… с датой и скажет куда. Если стол там запускается с ключом --data, добавьте к команде тот же ключ.

Если архив не открывается, он скачался не целиком: скачайте его ещё раз.

В архиве нет личных ссылок игроков: это ключи от стола. Выдайте новые в разделе «Игроки».
Нет в нём и резервных копий: они остались на прежнем компьютере.
Нет 3D-сцен, написанных кодом: это часть программы. Перенесите папку такой сцены сами, из scenes/ в scenes/ другого стола.

В архиве есть весь журнал, и личное тоже: сообщения игроков ведущему и друг другу, ведущего игрокам, скрытые броски. За другим столом
команда этого не вернёт: скажет до замены, сколько строк останется, и спросит. Там под именем игрока может войти кто угодно. Но прочесть их
в самом архиве может каждый, у кого он есть.

---

The campaign of a table as one archive.

To open it on another computer:
1. Install the latest version of the table there, start it once and stop it: Ctrl+C.
   Or leave it running, open “Settings” → “Open a campaign from an archive…” and choose the archive: the table does the rest.
2. Do not unpack the archive. Open a command window in the table's folder and run (the path in quotes):
   node tools/campaign.mjs restore "path to the archive"
3. Start the table again.

A campaign that was there is not lost: the command moves it into a dated folder before-restore-… and says where. If that
table starts with --data, add the same to the command.

The players' personal links are keys and are not in the archive: give new ones in “Players”. Nor are the backups,
nor the 3D scenes written as code: they are a part of the program. Copy the folder of such a scene yourself, from scenes/
into scenes/ of the other table.

The archive has the whole journal, with what is private: messages of the players to the game master and to each other, the game master's to them, hidden rolls. On
another table the command leaves these out: it says how many lines before it changes anything, and asks. Anybody may join there under a player's name. But
whoever has the archive itself can read them in it.
`;
export const README_NAME = 'ПРОЧТИ.txt';

export interface ArchiveFile { name: string; file: string; size: number }

/** `record`: the file of `RECORD_NAME`. */
export async function archiveList(o: { campaignDir: string; stateDir: string; scenes: Array<{ id: string; dir: string }>; record?: string }): Promise<ArchiveFile[]> {
  await markTable(o.campaignDir);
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
  const record = o.record === undefined ? null : await stat(o.record).catch(() => null);
  if (record?.isFile()) parts.push([{ name: RECORD_NAME, file: o.record!, size: record.size }]);
  return parts.flat();
}

/** Files read ahead of the one that is written, and the bytes they may take: a campaign is over a thousand small files, and one after another they took half a minute. */
const AHEAD = 16;
const AHEAD_BYTES = 32_000_000;

type Read = { bytes: Buffer | null } | { error: unknown };
const readOne = (file: string): Promise<Read> => readFile(file).then((bytes) => ({ bytes }), (error: unknown) => (absent(error) ? { bytes: null } : { error }));

/** The archive in pieces. A file that is gone by its turn is left out; `there` throws when that is because all of them are. */
export async function* archiveBytes(files: ArchiveFile[], there: () => void = () => {}): AsyncGenerator<Uint8Array> {
  const zip = zipWriter();
  yield* zip.add(README_NAME, new TextEncoder().encode(README));
  const ahead: Array<{ f: ArchiveFile; read: Promise<Read> }> = [];
  let next = 0;
  let held = 0;
  while (next < files.length || ahead.length > 0) {
    while (next < files.length && ahead.length < AHEAD && (ahead.length === 0 || held + files[next].size <= AHEAD_BYTES)) {
      const f = files[next++];
      held += f.size;
      ahead.push({ f, read: readOne(f.file) });
    }
    const { f, read } = ahead.shift()!;
    const got = await read;
    if ('error' in got) throw got.error;
    held -= f.size;
    if (got.bytes) yield* zip.add(f.name, got.bytes);
    else there();
  }
  yield zip.end();
}
