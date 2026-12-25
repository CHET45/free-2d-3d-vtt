// A copy of a scene's table or objects file put back in place from the command line (tools/campaign.mjs restore).
// These files are the server's own: memory is their truth while it runs, so a copy goes back only while no server
// holds the campaign folder. The bytes it replaces are kept first.

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { LIMITS } from '../../shared/limits.ts';
import { parseObjectsFile, parseTableFile } from '../../shared/validate.ts';
import { readCapped, replaceGuarded } from './atomic.ts';
import { fallsBack, openBackups } from './backups.ts';
import { COPY_MAX_BYTES, parseStored } from './collection.ts';
import { heldBy, takeLock } from './lock.ts';
import type { LockProbe } from './lock.ts';

export type Restorable = 'tables' | 'objects';

export interface CopyInfo {
  /** The file name in backups/<collection>/<scene>/. */
  name: string;
  /** UTC, 'YYYY-MM-DD HH:MM:SS'. */
  at: string;
  /** null: a timed copy. */
  reason: string | null;
  bytes: number;
  /** Whether the server would read it. */
  valid: boolean;
}

const NAME_RE = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-\d+)?(?:\.([a-z][a-z0-9]*))?\.json$/;
const SCENE_RE = /^[A-Za-z0-9_-]{1,64}$/;

function parserOf(collection: Restorable, scene: string) {
  const max = collection === 'tables' ? LIMITS.fileBytes.table : LIMITS.fileBytes.objects;
  return (bytes: Uint8Array): { ok: boolean } =>
    collection === 'tables'
      ? parseStored(bytes, max, collection, (raw) => parseTableFile(raw, scene))
      : parseStored(bytes, max, collection, (raw) => parseObjectsFile(raw, scene));
}

const folderOf = (campaignDir: string, collection: Restorable, scene: string) => path.join(campaignDir, 'backups', collection, scene);

/** The copies of one scene's file, oldest first. */
export async function listCopies(campaignDir: string, collection: Restorable, scene: string): Promise<CopyInfo[]> {
  if (!SCENE_RE.test(scene)) throw new Error(`«${scene}» — не имя сцены`);
  const folder = folderOf(campaignDir, collection, scene);
  let names: string[];
  try {
    names = await readdir(folder);
  } catch {
    return [];
  }
  const parse = parserOf(collection, scene);
  const out: CopyInfo[] = [];
  for (const name of names.sort()) {
    const m = NAME_RE.exec(name);
    if (!m) continue;
    let bytes: Buffer;
    try {
      bytes = await readFile(path.join(folder, name));
    } catch {
      continue;
    }
    out.push({ name, at: `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`, reason: m[7] ?? null, bytes: bytes.length, valid: parse(bytes).ok });
  }
  return out;
}

/**
 * Puts copy `name` (when absent the newest valid one that `fallsBack`: never a .replaced, .outside or .pending) in place of tables/<scene>.json or objects/<scene>.json. The file
 * it replaces goes to backups as .replaced first. Throws a Russian message while a server holds the folder, or when the
 * copy is missing or would not be read. `waiting`: told when the lock of a server that may live is watched.
 */
export async function restoreCopy(
  campaignDir: string, collection: Restorable, scene: string, name?: string, probe: LockProbe = {}, waiting?: (line: string) => void,
): Promise<{ from: string; kept: string | null }> {
  const server = await heldBy(campaignDir, probe);
  if (server) {
    throw new Error(`Кампанию держит запущенный сервер (процесс ${server.pid}${server.port !== undefined ? `, порт ${server.port}` : ''}, сцена «${server.scene}»): он перезапишет файл тем, что у него в памяти. Остановите его и повторите`);
  }
  // from here on no server starts on this folder, and one of another computer or just killed is watched for its beat
  const lock = await takeLock(campaignDir, { scene: `campaign.mjs restore ${collection}/${scene}`, waiting }, probe);
  try {
    const copies = await listCopies(campaignDir, collection, scene);
    const chosen = name === undefined ? [...copies].reverse().find((c) => c.valid && fallsBack(c.reason)) : copies.find((c) => c.name === name);
    if (!chosen) throw new Error(name === undefined ? 'Нет ни одной копии, которую сервер прочитает' : `Нет копии ${name}`);
    if (!chosen.valid) throw new Error(`Копия ${chosen.name} не читается сервером: выберите другую`);
    const bytes = await readFile(path.join(folderOf(campaignDir, collection, scene), chosen.name));
    const file = path.join(campaignDir, collection, `${scene}.json`);
    const backups = openBackups(path.join(campaignDir, 'backups'), Date.now);
    const now = await readCapped(file, COPY_MAX_BYTES);
    if (now.state === 'busy') throw new Error(`Файл ${collection}/${scene}.json занят: ${now.error}`);
    if (now.state === 'too-big') throw new Error(`Файл ${collection}/${scene}.json слишком большой, чтобы сохранить его копию`);
    let kept: string | null = null;
    if (now.state === 'ok') kept = await backups.keep(collection, scene, now.bytes, 'replaced');
    const w = await replaceGuarded(file, bytes, now.state === 'ok' ? now.tag : null, { tmpDir: path.join(campaignDir, '.runtime', 'tmp') });
    if (w.state === 'changed') throw new Error(`Файл ${collection}/${scene}.json изменился во время замены: повторите`);
    if (w.state === 'busy') throw new Error(`Файл ${collection}/${scene}.json не записан: ${w.error}`);
    return { from: chosen.name, kept };
  } finally {
    lock.release();
  }
}
