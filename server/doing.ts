// An action that changes two files at once (a sheet and the things of the scene, a sheet and the table) takes two
// writes, and a server that stops between them leaves a half of it: the energy spent and no thing made, the round of a
// condition counted and the round of the table not. Nothing brings such an action to its end. Instead
// campaign/.runtime/doing.json names the files of every action under way, from before the first of its writes until
// the last; a start that finds it tells the GM which files to look at, and no more than that: the files stay as they
// are, so neither an edit by hand nor a wrong guess can do harm.
//
// The note is written at once and without a flush of the disk: an action of a fight must not wait for it. It outlasts
// the process that is stopped or falls, which is what happens; a computer that loses its power within the same
// moment may lose the note, and then nothing is said. A note that could not be written holds nothing up either: the
// action goes on as it did before there were notes.

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isPlainObject } from '../shared/checkers.ts';
import { makeFolderSync } from './store/atomic.ts';

/** What was under way when the server stopped: when it began, on which scene, and the files it changes (`tables/a.json`). */
export interface Cut { at: number; scene: string; files: string[] }

export interface DoingMark {
  /** One more file of the same action. */
  add(file: string): void;
  /** Its writes are over. `clean`: every file of the table is on the disk now, this one and those before it. */
  end(clean: boolean): void;
}

export interface Doing {
  /** An action is about to change these files: written before this returns, so before any of them is. */
  begin(files: readonly string[]): DoingMark;
  /** What earlier runs left half done and no GM has been told of. */
  cut(): Cut[];
  /** The GM was told: the next start says nothing of it. */
  heard(): void;
  /** The table closes. `clean`: all its files are written, so nothing is under way. */
  close(clean: boolean): void;
}

/** So many actions under way are named; more than that come only of a disk that takes nothing, and the GM hears of that anyway. */
export const MAX_OPEN = 20;
const MAX_FILES = 40;
const MAX_BYTES = 200_000;

const isCut = (v: unknown): v is Cut => isPlainObject(v) && Number.isSafeInteger(v.at) && typeof v.scene === 'string'
  && Array.isArray(v.files) && v.files.every((f) => typeof f === 'string' && f.length < 300);

/** The entries of a note; a note that is there and does not read (cut in the middle of its own write) is one action of unknown files. */
function read(file: string, clock: () => number): Cut[] {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  try {
    if (text.length > MAX_BYTES) throw new Error('too long');
    const raw = JSON.parse(text) as unknown;
    if (!Array.isArray(raw)) throw new Error('no list');
    return raw.filter(isCut).slice(-MAX_OPEN).map((c) => ({ at: c.at, scene: c.scene, files: c.files.slice(0, MAX_FILES) }));
  } catch {
    return [{ at: clock(), scene: '', files: [] }];
  }
}

export function openDoing(o: { runtimeDir: string; scene: string; clock(): number; log(line: string): void }): Doing {
  const file = path.join(o.runtimeDir, 'doing.json');
  const toldFile = path.join(o.runtimeDir, 'doing-cut.json');
  let refused = false;
  /** A note that is not written is told in the server's window once, and the action goes on. */
  const write = (to: string, list: Cut[]): void => {
    try {
      if (list.length === 0) rmSync(to, { force: true });
      else {
        makeFolderSync(path.dirname(to));
        writeFileSync(to, JSON.stringify(list));
      }
      refused = false;
    } catch (e) {
      if (!refused) o.log(`Заметка о начатом действии не записана: ${e instanceof Error ? e.message : String(e)}. Если сервер сейчас остановится, о половине действия сказано не будет.`);
      refused = true;
    }
  };

  // what the run before left, and what the runs before it left untold: kept apart from the note of this run
  const left = read(file, o.clock);
  let cut = [...read(toldFile, o.clock), ...left].slice(-MAX_OPEN);
  if (left.length > 0) {
    write(toldFile, cut);
    write(file, []);
  }

  /** The actions under way, and those whose writes ended while a file of the table did not take its own. */
  let open: Cut[] = [];
  let waiting: Cut[] = [];
  const keep = (): void => write(file, [...waiting, ...open].slice(-MAX_OPEN));

  return {
    begin(files) {
      const mine: Cut = { at: o.clock(), scene: o.scene, files: [...new Set(files)].slice(0, MAX_FILES) };
      open.push(mine);
      keep();
      return {
        add(name) {
          if (mine.files.includes(name) || mine.files.length >= MAX_FILES || !open.includes(mine)) return;
          mine.files.push(name);
          keep();
        },
        end(clean) {
          if (!open.includes(mine)) return;
          open = open.filter((x) => x !== mine);
          if (clean) waiting = [];
          else waiting = [...waiting, mine].slice(-MAX_OPEN);
          keep();
        },
      };
    },
    cut: () => cut.map((c) => ({ ...c, files: [...c.files] })),
    heard() {
      if (cut.length === 0) return;
      cut = [];
      write(toldFile, []);
    },
    close(clean) {
      if (!clean) return;
      open = [];
      waiting = [];
      keep();
    },
  };
}

/**
 * What the GM is told of an action cut short. The files are named as the table calls them: a sheet by the name of its
 * character, the two files of a scene by what they hold. Nothing a player gets: the notice goes to the GM's pages alone.
 */
export function cutText(c: Cut, scene: string, charName: (id: string) => string | undefined, abilityName: (id: string) => string | undefined): string {
  const parts: string[] = [];
  for (const file of c.files) {
    const [folder, name = ''] = file.split('/');
    const id = name.replace(/\.json$/, '');
    const here = c.scene === scene;
    const part = folder === 'characters' ? `лист «${charName(id) ?? id}»`
      : folder === 'abilities' ? `способность «${abilityName(id) ?? id}»`
        : folder === 'tables' ? (here ? 'фигурки, раунд и очередь ходов' : `фигурки, раунд и очередь ходов сцены «${id}»`)
          : folder === 'objects' ? (here ? 'вещи на сцене' : `вещи сцены «${id}»`)
            : `файл кампании ${file}`;
    if (!parts.includes(part)) parts.push(part);
  }
  if (parts.length === 0) return 'Сервер остановился, не дописав действие. Оно могло записаться наполовину: проверьте, чем кончилось последнее, что делали за столом.';
  const at = new Date(c.at);
  const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  return `Сервер остановился, не дописав действие, начатое в ${time}. Оно могло записаться наполовину. Проверьте:\n${parts.join('\n')}`;
}
