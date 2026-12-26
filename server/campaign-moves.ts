// The change of one campaign for another on the disk (campaign-restore.ts) is a dozen renames, and the computer may go out
// between any two of them. So they are written down first, in `.restoring/moves.json`: whoever starts next, the table or a
// command, carries out what is left (`finishMoves`) before it looks at the campaign. There is never half of one and half
// of the other: a rename that cannot be done takes all of them back. The flat scenes the new campaign does not have are of
// neither: they stay in their folder.

import { mkdir, open, readFile, rename, rm, rmdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { heldBy, takeLock } from './store/lock.ts';
import type { LockInfo, LockProbe } from './store/lock.ts';

/** Beside the campaign: what is unpacked, and the list of the renames while they are done. */
export const ASIDE = '.restoring';
const LIST = 'moves.json';

/** From where, to where; in the order they are done. */
export type Move = [from: string, to: string];
/** `copy`: the folder with the campaign that made room. */
export interface Moves { steps: Move[]; copy: string }

export const listFile = (base: string): string => path.join(base, ASIDE, LIST);

export const codeOf = (e: unknown): string => (typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string' ? e.code : '');
/** What stands at no path: under a file Linux and macOS answer ENOTDIR, Windows ENOENT. */
const ABSENT = new Set(['ENOENT', 'ENOTDIR']);
export const there = (at: string): Promise<boolean> => stat(at).then(() => true, (e: unknown) => { if (ABSENT.has(codeOf(e))) return false; throw e; });

/** An editor or a virus scanner may hold a file for a moment, and Windows then refuses to move its folder. */
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);
const TRIES = 8;
const TRY_MS = 250;

export async function move(from: string, to: string): Promise<void> {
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

/** Whole or not at all, and on the disk before the first rename. */
export async function writeWhole(file: string, text: string): Promise<void> {
  const temp = `${file}.tmp`;
  const f = await open(temp, 'w');
  try {
    await f.writeFile(text);
    await f.sync();
  } finally {
    await f.close();
  }
  await rename(temp, file);
}

/** The folder a rename was to fill, when nothing went into it after all. */
async function clearEmpty(copy: string): Promise<void> {
  for (const d of [path.join(copy, 'scenes'), copy]) await rmdir(d).catch(() => {});
}

/** Why a folder could not be renamed, and what the GM does about it; `at`: the folder with everything in it. */
export function whyStuck(e: unknown, at: string, windows = process.platform === 'win32'): string {
  const code = codeOf(e) || String(e);
  // Linux answers EBUSY for a folder another disk is mounted on, a volume of a container
  if (code === 'EXDEV' || (code === 'EBUSY' && !windows)) return `часть её папок лежит на отдельном диске или томе, и переименовать их нельзя (${code}). Подключите диск или том ко всей папке ${at}, а не к папке внутри неё.`;
  if (BUSY.has(code) && windows) return `её папку держит другая программа или не отдаёт диск (${code}). Закройте редактор, проводник и всё, что открыто из ${at}. Если папка на сетевом диске, перенесите её на диск этого компьютера.`;
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return `нет прав менять её папку (${code}). Проверьте, кому принадлежит ${at} и можно ли туда писать.`;
  return `диск не дал переименовать её папку (${code}). Проверьте диск, на котором лежит ${at}.`;
}

/** Called before each rename with the number done: a test throws `Halted` there, and nothing is taken back, as after a kill. */
export type Halt = (done: number) => void;
export class Halted extends Error {}

async function run(base: string, { steps, copy }: Moves, halt?: Halt): Promise<void> {
  const at = (rel: string) => path.resolve(base, rel);
  const done: Move[] = [];
  try {
    for (const [from, to] of steps) {
      halt?.(done.length);
      let taken = await there(at(to));
      // done in an earlier run, unless the thing still waits to be moved: then a program made a folder here meanwhile
      if (taken && !steps.some(([, later]) => later === from) && await there(at(from))) {
        await move(at(to), path.join(at(copy), 'made-meanwhile', to));
        taken = false;
      }
      if (!taken) await move(at(from), at(to));
      done.push([from, to]);
    }
    halt?.(done.length);
  } catch (e) {
    if (e instanceof Halted) throw e;
    const stuck: string[] = [];
    for (const [from, to] of done.reverse()) await move(at(to), at(from)).catch(() => stuck.push(at(to)));
    if (stuck.length > 0) throw new Error(`Перенос кампании не закончен, файлы целы: ${whyStuck(e, base)} Потом запустите стол или эту команду снова: перенос закончится сам.`);
    await rm(listFile(base), { force: true });
    await clearEmpty(at(copy));
    throw new Error(`Кампания осталась прежней: ${whyStuck(e, base)} Потом повторите.`);
  }
  await rm(listFile(base), { force: true });
  // the lock and what the server keeps while it runs went along with the campaign
  await rm(path.join(at(copy), 'campaign', '.runtime'), { recursive: true, force: true }).catch(() => {});
  await clearEmpty(at(copy));
}

/** Carries out the renames, all or none. Whoever calls holds the lock of `.restoring`. Paths are relative to `base`. */
export async function carryOut(base: string, moves: Moves, halt?: Halt): Promise<void> {
  await writeWhole(listFile(base), JSON.stringify(moves));
  await run(base, moves, halt);
}

/** The same renames the other way round. */
export const backwards = ({ steps, copy }: Moves): Moves => ({ steps: steps.map(([from, to]): Move => [to, from]).reverse(), copy });

/** Holds `.restoring`: two starts, or a start and a command, must not carry out the same renames at once. */
export const lockAside = (base: string, info: Omit<LockInfo, 'scene'>, probe?: LockProbe) => takeLock(path.join(base, ASIDE), { scene: 'restore', ...info }, probe);

/**
 * Ends the change of a campaign that a kill or a power cut broke off; null when there was none. Before anything reads the
 * campaign, or makes a new one where none is. Never under a server that plays on what is there now: it rejects then, with a
 * sentence for the GM. `kept`: the folder with the campaign that made room; null: none did, or it is back in its place.
 */
export async function finishMoves(base: string, info: Omit<LockInfo, 'scene'> = {}, probe?: LockProbe): Promise<{ kept: string | null } | null> {
  if (!(await there(listFile(base)))) return null;
  const locks = [await lockAside(base, info, probe)];
  try {
    // another start may have ended it meanwhile
    const text = await readFile(listFile(base), 'utf8').catch((e: unknown) => { if (codeOf(e) === 'ENOENT') return null; throw e; });
    if (text === null) return null;
    const moves = JSON.parse(text) as Moves;
    const campaign = path.join(base, 'campaign');
    // where there is none nobody plays, and the lock would make its folder
    if (await there(campaign)) {
      const table = await heldBy(campaign, probe);
      if (table) throw new Error(`Перенос кампании из архива прошлый раз не закончен, а на этой папке сейчас работает стол (сцена «${table.scene}»). Остановите его в том окне, Ctrl+C, и повторите: перенос закончится сам. Пока ничего не изменено.`);
      locks.push(await takeLock(campaign, { scene: 'restore', ...info }, probe));
    }
    await run(base, moves);
    const copy = path.resolve(base, moves.copy);
    return { kept: (await there(copy)) ? copy : null };
  } finally {
    for (const l of locks) l.release();
  }
}
