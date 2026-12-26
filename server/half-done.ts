// A change that several files make together (a scene of another size and all that stands on it): what they held before it
// lies in campaign/.runtime/half-done/ until the last of them is written. A server killed in between finds the copies at
// its next start and puts the files back, so a table never opens with its figurines at the places of another size; a change
// that fails half way while the server lives is put back at once.

import { existsSync, readFileSync, rmSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { replaceGuarded, sha256 } from './store/atomic.ts';

const LIST = 'files.json';
interface Copied {
  file: string;
  had: boolean;
  /** Is as it was already: the table has gone on writing it since. */
  back?: true;
}
const folderOf = (campaignDir: string): string => path.join(campaignDir, '.runtime', 'half-done');

/** Runs `run`, which writes these files, or some of them, and has them on disk when it is over. One that throws leaves them as they were. */
export async function undone<T>(campaignDir: string, files: readonly string[], run: () => Promise<T>): Promise<T> {
  const folder = folderOf(campaignDir);
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  const list: Copied[] = [];
  for (const [i, file] of files.entries()) {
    const bytes = await readFile(file).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
    if (bytes !== null) await writeFile(path.join(folder, String(i)), bytes, { flush: true });
    list.push({ file: path.relative(campaignDir, file), had: bytes !== null });
  }
  // the list comes last and whole: without it the copies say nothing
  await writeList(folder, list);
  let out: T;
  try {
    out = await run();
  } catch (e) {
    // a file held by another program is left to the next start, and it alone: the others are the table's again
    const held = await putBack(campaignDir, path.join(campaignDir, '.runtime', 'tmp'), list);
    if (held === null) await drop(folder);
    else await writeList(folder, list);
    throw e;
  }
  await drop(folder);
  return out;
}

async function writeList(folder: string, list: readonly Copied[]): Promise<void> {
  await writeFile(path.join(folder, `${LIST}.new`), JSON.stringify(list), { flush: true });
  await rename(path.join(folder, `${LIST}.new`), path.join(folder, LIST));
}

/** The copies are needed no more: the list goes first, without it they say nothing. */
async function drop(folder: string): Promise<void> {
  rmSync(path.join(folder, LIST), { force: true });
  await rm(folder, { recursive: true, force: true }).catch(() => {});
}

/** Puts every file of the list back that is not so yet; answers with why one of them could not be. */
async function putBack(campaignDir: string, tmpDir: string, list: Copied[]): Promise<string | null> {
  let held: string | null = null;
  for (const [i, x] of list.entries()) {
    if (x.back) continue;
    const file = path.resolve(campaignDir, x.file);
    try {
      if (!x.had) await rm(file, { force: true });
      else {
        const [was, now] = [await readFile(path.join(folderOf(campaignDir), String(i))), await readFile(file).catch(() => null)];
        const w = now?.equals(was) ? null : await replaceGuarded(file, was, now ? sha256(now) : null, { tmpDir });
        if (w && w.state !== 'written') throw new Error(w.state === 'busy' ? w.error : 'файл изменился в эту же минуту');
      }
      x.back = true;
    } catch (e) {
      held ??= `${x.file}: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  return held;
}

/** At a start, when the campaign is this server's: puts back what a run killed in the middle has half changed. */
export async function putHalfBack(campaignDir: string, tmpDir: string, log: (line: string) => void): Promise<void> {
  const folder = folderOf(campaignDir);
  if (!existsSync(folder)) return;
  if (existsSync(path.join(folder, LIST))) {
    const list = JSON.parse(readFileSync(path.join(folder, LIST), 'utf8')) as Copied[];
    const held = await putBack(campaignDir, tmpDir, list);
    if (held !== null) throw new Error(held);
    log('Прошлый запуск оборвался, пока сцена меняла размер: сцена и всё, что на ней стоит, возвращены к прежнему размеру.');
  }
  await drop(folder);
}
