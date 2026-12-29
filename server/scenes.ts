// The scenes of the campaign for the GM's console section «Сцены» (server.mjs answers /gm/api/scenes* with it): the
// list, the choice of the listed ones, the move of the table to another scene, a new 2D scene out of a picture, a 3D one
// out of a GLB file (level.ts), and the settings of the 2D scene or the level on the table. A scene is a folder of `scenes/`; the
// files written here are the ones a person may write by hand (docs/guide/scene-files.md).

import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { copyFile, cp, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { assetKind, isAssetId, isId, slugify } from '../shared/ids.ts';
import { LEVEL_FILE, readLevel } from '../shared/level.ts';
import type { Level } from '../shared/level.ts';
import { boxAs, readSaid } from '../shared/level-guess.ts';
import { LIMITS } from '../shared/limits.ts';
import { heightRefusal, IMAGE_RE, mapHeight, MAP_FLOORS, placesOutside, readMap2d, sameShape, wholeCopy } from '../shared/map2d.ts';
import type { Map2d, MapVersion } from '../shared/map2d.ts';
import type { AssetId } from '../shared/model.ts';
import type { SceneGoing } from '../shared/protocol.ts';
import { sniffImage } from '../shared/sniff.ts';
import { levelOf, readSceneLevel, receiveModel } from './level.ts';
import type { LevelData } from './level.ts';
import { undone } from './half-done.ts';
import { floorShift, levelFit, stretch } from './map-fit.ts';
import type { Fit } from './map-fit.ts';
import { copyFits, copyName, lookAt, MAP_BYTES, MAP_FILE, mapPicture, readSceneMap, shapeRefusal } from './map2d.ts';
import { filesOfSession, startOfSession } from './play-session.ts';
import { META_FILE } from './scene-data.ts';
import type { SceneData } from './scene-data.ts';
import { sceneGoing } from './scene-going.ts';
import type { Trip } from './scene-going.ts';
import { noteText, openScenePlan, reordered, SCENE_NOTES } from './scene-plan.ts';
import { makeFolder, removeFile, replaceGuarded, sha256 } from './store/atomic.ts';
import type { Backups } from './store/backups.ts';

/** Scenes a campaign may hold before the console makes no more. */
export const SCENES_MAX = 200;
/** A request body at most, bytes: the map, its places in Cyrillic and what JSON adds. */
export const SCENES_BODY_BYTES = 1_000_000;
/** A new scene being filled aside. */
const ASIDE = '_new-';
/** The scenes that come with the table: an update of the project replaces them, so the GM works on copies. */
export const KIT: ReadonlySet<string> = new Set(['example', 'example-2d', 'example-crypt']);
/** What a scene keeps in the campaign beside its folder: figurines, things, the fog drawn by hand, the open doors and what the characters saw, the drawing. */
const OF_SCENE = ['tables', 'objects', 'masks', 'walls', 'sketches'];
/** The same of a 3D scene, no JSON, by its folder and what follows the scene's name: the sight geometry, the boxes of its things and what the characters explored. */
const BINARIES = [['sight', '.bin'], ['sight', '.frames.bin'], ['fog', '.bin']] as const;
/** What a new scene starts with: 20 cells of 5 feet across. */
const NEW_MAP = { width: 30, grid: { step: 1.5, offset: [0, 0] as [number, number], show: true, snap: true } };

/** `level`: a 3D scene made of a GLB file; the plain '3d' is made of code. */
export type SceneKind = '2d' | '3d' | 'level';

export interface SceneAnswer {
  code: number;
  body: Record<string, unknown>;
  /** Run once the answer is on its way. */
  after?(): void;
}

export interface ScenesOptions {
  scenesDir: string;
  /** The project's scenes when the GM's lie apart (tools/paths.mjs `sceneFolders`): they are played, never changed. */
  kitDir?: string;
  campaignDir: string;
  /** Same volume as `scenesDir`, for files on their way into it. */
  tmpDir: string;
  backups: Backups;
  /** The scene on the table. */
  current: string;
  /** Its map, when it is a 2D scene. */
  data: SceneData | null;
  /** What it is made of, when it is a level. */
  level?: LevelData | null;
  /** The folders that are scenes, and the kind of one (tools/config.mjs). */
  list(): string[];
  kind(id: string): SceneKind | null;
  /** Writes what the scene on the table has not written yet: its files are about to be copied. */
  settle(): void;
  /** The map or the level on the table has changed its size, turn or floors: what stands on it goes along. */
  fit(fit: Fit): Promise<void> | void;
  /** Whether a figurine or a thing stands on a floor over the map on the table. */
  floorTaken(id: string): boolean;
  /** Runs a change of the map's size, the new map read at its end: the table follows it at once, not in parts. */
  resizing<T>(run: () => Promise<T>): Promise<T>;
  /** The map or the level on the table was saved. `players`: they get another level now; of a map they hear as it is read anew. */
  saved(players?: boolean): void;
  /** The bytes of an upload lie in the scene's folder now (pictures.ts `spent`). */
  spent?(id: AssetId): Promise<void>;
  /** Whether the server can move the table to another scene (tools/run.mjs runs it). */
  canSwitch: boolean;
  /** Makes the other scene ready while this one still runs: why it cannot be played, or null. */
  prepare(to: string, trip?: Pick<Trip, 'signal' | 'page'>): Promise<string | null>;
  /** What every page of the GM is told of a change of scene under way. */
  going?(now: SceneGoing | null): void;
  /** Whether the pages every level shares are built already: the first level a table ever opens waits for them. */
  levelsBuilt(): boolean;
  /** Why nothing can be written to the campaign now, Russian; null when it can. */
  refuses?(): string | null;
  /** Writes what waits; then the one file of the campaign that takes no write, or null. */
  stuck?(): Promise<string | null>;
  /** Saves this scene and moves the table. */
  leave(to: string, title: string, party: boolean): void;
  log(line: string): void;
}

export interface ScenesApi {
  /**
   * «Новая сцена из файла GLB»: a scene out of the file that comes as the body of a request; `source` is its name. One at
   * a time, and the table goes nowhere meanwhile.
   */
  createLevel(req: IncomingMessage, o: { title: string; source: string; guess?: unknown }): Promise<SceneAnswer>;
  /** Removes what a killed server left half made: asked once the campaign is this server's own (server/store/lock.ts). */
  sweep(): void;
  /** Null: nothing lives at this address. */
  handle(method: string | undefined, at: string, body: unknown): Promise<SceneAnswer | null>;
  title(id: string): string;
  /** Whether it is an example of the project, not a scene of the GM's. */
  kit(id: string): boolean;
  /** The folder of a scene. */
  dirOf(id: string): string;
  /** The scenes removed in the console: since when (ms) and where their folders lie. */
  removed(): Array<{ id: string; title: string; at: number; dir: string }>;
  /** Throws removed scenes away for good, with their figurines, things, fog and copies of those; answers how many are gone. */
  purge(ids: readonly string[]): Promise<number>;
  /** Runs when no change of the scenes' files is under way, and holds the next one back. */
  inTurn<T>(run: () => Promise<T>): Promise<T>;
  /** The change of scene under way. */
  going(): SceneGoing | null;
  /** Why nothing of the table may be changed now: it is going to another scene. */
  leaving(): string | null;
  /** The table goes for good: the change under way is finished, no other begins. Else why it cannot go now. */
  depart(): Promise<string | null>;
}

type Obj = Record<string, unknown>;
const objOf = (v: unknown): Obj => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const refuse = (code: number, error: string, more: Obj = {}): SceneAnswer => ({ code, body: { error, ...more } });
/** Where the GM reads why the server could not (engine/gm/table/server-log.ts). */
export const WHY = 'Причина — в «Настройках», «Журнал сервера».';
const PLANNING = ['/gm/api/scenes/order', '/gm/api/scenes/note'];
const LEAVING = 'Стол переходит на другую сцену.';
const BUILDING = 'Стол готовит другую сцену. Сцены и архив кампании подождут, пока он перейдёт или вы нажмёте «Остаться здесь».';
const STAYING = 'Переход отменяется. Повторите через несколько секунд.';
const words = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const pretty = (v: unknown): Buffer => Buffer.from(`${JSON.stringify(v, null, 2)}\n`, 'utf8');
const plain = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** map.json as a person would write it: a place, a wall to a line. */
export function printMap(m: Map2d): Buffer {
  const line = JSON.stringify;
  const list = (items: readonly unknown[], pad: string): string => (items.length === 0 ? '[]' : `[\n${items.map((x) => `${pad}  ${line(x)}`).join(',\n')}\n${pad}]`);
  const object = (fields: Array<[string, string | undefined]>, pad: string): string =>
    `{\n${fields.filter(([, v]) => v !== undefined).map(([k, v]) => `${pad}  "${k}": ${v}`).join(',\n')}\n${pad}}`;
  const floors = m.floors?.map((f) => `    ${object([
    ['id', line(f.id)], ['name', line(f.name)], ['y', line(f.y)], ['image', line(f.image)], ['places', list(f.places, '      ')],
    ['walls', f.walls && list(f.walls, '      ')], ['lamps', f.lamps && list(f.lamps, '      ')], ['entry', f.entry && line(f.entry)],
  ], '    ')}`);
  return Buffer.from(`${object([
    ['v', '1'], ['image', line(m.image)], ['width', line(m.width)], ['grid', line(m.grid)], ['places', list(m.places, '  ')],
    ['walls', m.walls && list(m.walls, '  ')], ['pass', m.pass && 'true'], ['entry', m.entry && line(m.entry)],
    ['sight', m.sight === undefined ? undefined : line(m.sight)], ['dark', m.dark && line(m.dark)], ['lamps', m.lamps && list(m.lamps, '  ')],
    ['wallHeight', m.wallHeight === undefined ? undefined : line(m.wallHeight)],
    ['ground', m.ground && line(m.ground)], ['floors', floors && `[\n${floors.join(',\n')}\n  ]`],
  ], '')}\n`, 'utf8');
}

/** The folder of a new scene out of its title: `scene` when nothing of it is left, `-2`, `-3` when it is taken. */
export function sceneIdFor(title: string, taken: (id: string) => boolean): string {
  const slug = slugify(title);
  const base = isId(slug) ? slug : 'scene';
  if (!taken(base)) return base;
  for (let n = 2; ; n++) if (!taken(`${base}-${n}`)) return `${base}-${n}`;
}

/** What the GM is told of a `campaign/scenes.json` that is no list. */
const UNREAD = {
  now: 'Файл campaign/scenes.json не читается, поэтому порядок и короткий список пока обычные. Первая же правка списка запишет его заново, а прежний ляжет в campaign/backups/scene-list.',
  kept: 'Файл campaign/scenes.json не читался, порядок и короткий список начаты заново. Прежний файл лежит в campaign/backups/scene-list.',
};

export function openScenes(o: ScenesOptions): ScenesApi {
  const plan = openScenePlan(o);
  let switching = false;
  /** «Остаться здесь» was pressed and the change has not wound up yet. */
  let staying = false;
  const going = sceneGoing({ now: () => performance.now(), tell: (g) => o.going?.(g) });
  /** One change of the scenes' files at a time: two tabs of the GM must not write between each other's checks. */
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run, run);
    queue = next.catch(() => {});
    return next;
  };
  /** A file of a level is on its way in. */
  let uploading = false;
  function sweep(): void {
    for (const name of existsSync(o.scenesDir) ? readdirSync(o.scenesDir) : []) {
      if (!name.startsWith(ASIDE)) continue;
      try {
        rmSync(path.join(o.scenesDir, name), { recursive: true, force: true });
      } catch {
        // held by another program: the next start tries again
      }
    }
  }
  const newAside = (): string => path.join(o.scenesDir, `${ASIDE}${randomBytes(6).toString('hex')}`);

  function metaIn(dir: string): Obj {
    try {
      return objOf(JSON.parse(readFileSync(path.join(dir, META_FILE), 'utf8').replace(/^\uFEFF/, '')));
    } catch {
      return {};
    }
  }
  const own = (id: string): boolean => o.kitDir === undefined || existsSync(path.join(o.scenesDir, id)) || !existsSync(path.join(o.kitDir, id));
  const dirOf = (id: string): string => path.join(own(id) ? o.scenesDir : o.kitDir!, id);
  /** A scene of the GM's and one of the project's under one name: neither may stand in for the other. */
  const twice = (id: string): string | null => (o.kitDir !== undefined && existsSync(path.join(o.scenesDir, id)) && existsSync(path.join(o.kitDir, id))
    ? `Сцена «${id}» есть и в папке кампании, и в папке проекта. Оставьте одну; если вы переносили игру, уберите ту, что в папке проекта.` : null);
  const metaOf = (id: string): Obj => metaIn(dirOf(id));
  const kit = (id: string): boolean => KIT.has(id) || !own(id);
  const title = (id: string): string => words(metaOf(id).title, LIMITS.title) || id;

  /** The GM's choice of the scenes listed, `campaign/scenes.json`; null when there is none yet. */
  function chosen(all: string[]): Set<string> | null {
    const shown = plan.shown();
    return shown && new Set(shown.filter((id) => all.includes(id)));
  }
  const shownOf = (all: string[]): Set<string> => chosen(all) ?? new Set(all.filter((id) => existsSync(path.join(dirOf(id), META_FILE))));
  /** Every scene in the GM's order, the removed ones too: one that comes back stands where it stood. */
  const everyOne = (): string[] => plan.inOrder([...new Set([...o.list(), ...removed().map((s) => s.id)])].sort());

  interface Uploaded { from: string; name: string; w: number; h: number; copy: { from: string; name: string } | null }
  /**
   * A picture the GM has uploaded: its bytes read from campaign/assets/ and the name it takes beside map.json. `small`: its
   * smaller copy for the players, made by his page; one that is not of this picture is left out, and the picture itself is shown.
   */
  async function pictureOf(asset: unknown, small?: unknown): Promise<Uploaded | null> {
    const look = async (id: unknown, side: number) => {
      if (!isAssetId(id) || assetKind(id) !== 'image') return null;
      const from = path.join(o.campaignDir, 'assets', id);
      const bytes = await readFile(from).catch(() => null);
      const info = bytes && sniffImage(bytes, side);
      return bytes && info?.ok ? { id, from, bytes, ...info.value } : null;
    };
    const pic = await look(asset, LIMITS.mapSide);
    if (!pic) return null;
    const less = small === undefined ? null : await look(small, LIMITS.imageSide.gm);
    const fits = less !== null && wholeCopy(pic, less);
    if (small !== undefined && !fits) o.log(`Уменьшенная копия карты не подошла к картинке ${pic.id}: игроки получат картинку целиком`);
    return {
      from: pic.from, name: `map-${pic.id.slice(0, 8)}.${pic.ext}`, w: pic.w, h: pic.h,
      copy: fits ? { from: less.from, name: copyName(sha256(pic.bytes), less.ext) } : null,
    };
  }
  const NO_PICTURE = 'Картинка не найдена. Загрузите её ещё раз.';

  const removedDir = path.join(o.campaignDir, 'backups', 'scenes-removed');
  const ofScene = (kind: string, id: string): string => path.join(o.campaignDir, kind, `${id}.json`);
  const filesOf = (id: string): string[] => [...OF_SCENE.map((kind) => ofScene(kind, id)), ...BINARIES.map(([kind, end]) => path.join(o.campaignDir, kind, id + end)), ofScene(SCENE_NOTES, id)];
  /** A folder's name nobody has: nor a removed scene, nor files in the campaign that would put their figurines on the new map. */
  const freeId = (name: string): string => sceneIdFor(name, (x) => existsSync(dirOf(x))
    || existsSync(path.join(removedDir, x)) || filesOf(x).some((file) => existsSync(file)));

  /** In the folder of a removed scene: what is kept of its sessions. */
  const sessionsOf = (id: string): string => path.join(removedDir, id, 'play-sessions');
  const sessionsDir = path.dirname(startOfSession(o.campaignDir, ''));

  /** A folder moved; an antivirus looks into a new one for a moment. */
  async function moveFolder(from: string, to: string): Promise<void> {
    for (let n = 0; ; n++) {
      try {
        return await rename(from, to);
      } catch (e) {
        if (n >= 5) throw e;
        await sleep(60 * 2 ** n);
      }
    }
  }
  /** The scene is there already: a list that cannot be written is told beside the success, never instead of it. `fresh`: it goes to the end of them. */
  async function listed(id: string, fresh = true): Promise<{ note?: string }> {
    const choice = chosen(o.list());
    try {
      await plan.save({ ...(choice ? { shown: [...choice.add(id)].sort() } : {}), ...(fresh ? { order: [...everyOne().filter((x) => x !== id), id] } : {}) });
      return {};
    } catch (e) {
      o.log(`Список сцен не записан: ${plain(e)}`);
      if (!choice) return {};
      return { note: 'В короткий список она не попала: поставьте галочку «Настроить список» и нажмите «Показать».' };
    }
  }

  /** Why the files of a scene of this kind cannot be played, or null; what is wrong with a scene of code only its build tells. */
  async function dataProblem(id: string, dir: string): Promise<string | null> {
    const kind = o.kind(id);
    if (kind === 'level') {
      const read = await readSceneLevel(dir);
      return read.ok ? null : read.msg;
    }
    if (kind !== '2d') return null;
    const read = await readSceneMap(dir);
    return read.ok ? null : read.issues[0]?.msg ?? 'карта не читается';
  }

  async function copy(body: Obj): Promise<SceneAnswer> {
    const from = body.id;
    if (typeof from !== 'string' || !o.list().includes(from)) return refuse(400, 'Нет такой сцены.');
    const both = twice(from);
    if (both) return refuse(409, both);
    if (o.kind(from) === '3d') return refuse(400, 'Эту сцену не скопировать: она собирается из кода.');
    const name = words(body.title, LIMITS.title);
    if (!name) return refuse(400, 'Дайте сцене название.');
    if (o.list().length >= SCENES_MAX) return refuse(409, `Сцен уже слишком много (${SCENES_MAX}).`);
    const aside = newAside();
    const id = freeId(name);
    const made: string[] = [];
    try {
      await cp(dirOf(from), aside, { recursive: true });
      await writeFile(path.join(aside, META_FILE), pretty({ ...metaOf(from), title: name }));
      const wrong = await dataProblem(from, aside);
      if (wrong !== null) return refuse(400, `Эта сцена не открывается: ${wrong}.`);
      if (body.table === true) {
        if (from === o.current) o.settle();
        for (const kind of OF_SCENE) {
          // the copy starts unexplored, its doors closed
          if (kind === 'walls') continue;
          const was = await readFile(ofScene(kind, from), 'utf8').catch(() => null);
          if (was === null) continue;
          await writeFile(ofScene(kind, id), pretty({ ...objOf(JSON.parse(was)), scene: id }), { flag: 'wx' });
          made.push(ofScene(kind, id));
        }
      }
      await moveFolder(aside, path.join(o.scenesDir, id));
      await plan.copyNote(from, id).catch((e: unknown) => o.log(`Заметка к копии сцены не записана: ${plain(e)}`));
      o.log(`Копия сцены «${title(from)}»: scenes/${id}`);
      return { code: 200, body: { ok: true, id, title: name, ...await listed(id) } };
    } catch (e) {
      if (!existsSync(path.join(o.scenesDir, id))) await Promise.all(made.map((f) => rm(f, { force: true }).catch(() => {})));
      o.log(`Копия сцены «${title(from)}» не сделана: ${plain(e)}`);
      return refuse(500, `Копия не сделана: файлы не записались. ${WHY}`);
    } finally {
      await rm(aside, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** `was`: the order the GM's page began from; one that sends none is not checked. */
  async function order(ids: unknown, was: unknown): Promise<SceneAnswer> {
    if (!Array.isArray(ids)) return refuse(400, 'Нет такой сцены.');
    if (Array.isArray(was)) {
      // a scene made or removed meanwhile moves none of the others
      const both = plan.inOrder(o.list()).filter((id) => was.includes(id));
      if (both.join('\n') !== was.filter((id) => both.includes(id as string)).join('\n')) return refuse(409, 'Порядок сцен изменили в другом окне. Список обновлён, переставьте ещё раз.');
    }
    try {
      await plan.save({ order: reordered(everyOne(), ids.filter((x): x is string => typeof x === 'string')) });
    } catch (e) {
      o.log(`Список сцен не записан: ${plain(e)}`);
      return refuse(500, 'Список не сохранился. Попробуйте ещё раз.');
    }
    return { code: 200, body: { ok: true } };
  }

  async function writeNote(b: Obj): Promise<SceneAnswer> {
    if (typeof b.id !== 'string' || !o.list().includes(b.id)) return refuse(400, 'Нет такой сцены.');
    const text = noteText(b.text);
    if (text === null) return refuse(400, `Заметка длиннее ${LIMITS.notes} знаков.`);
    try {
      const other = await plan.setNote(b.id, text, noteText(b.was) ?? '');
      if (other) return refuse(409, 'Эту заметку изменили в другом окне.', { note: other.now });
    } catch (e) {
      o.log(`Заметка к сцене не записана: ${plain(e)}`);
      return refuse(500, `Заметка не сохранилась. ${WHY}`);
    }
    return { code: 200, body: { ok: true, note: text } };
  }

  /** The folder goes to the backups; its figurines and things stay in the campaign and wait for it to come back. */
  async function remove(id: unknown): Promise<SceneAnswer> {
    if (typeof id !== 'string' || !o.list().includes(id)) return refuse(400, 'Нет такой сцены.');
    if (id === o.current) return refuse(409, 'Эта сцена на столе. Сначала перейдите на другую.');
    if (KIT.has(id)) return refuse(400, 'Это сцена-пример: её можно только скрыть.');
    if (!own(id)) return refuse(400, 'Эта сцена лежит в папке проекта: её можно только скрыть.');
    if (o.kind(id) === '3d') return refuse(400, 'Эта сцена собирается из кода: её папку уберите сами.');
    if (existsSync(path.join(removedDir, id))) return refuse(409, `Среди удалённых уже есть папка ${id}. Верните ту сцену или переименуйте папку этой.`);
    const name = title(id);
    try {
      await makeFolder(removedDir);
      await moveFolder(path.join(o.scenesDir, id), path.join(removedDir, id));
      // the folder's own time says since when it lies here
      const now = new Date();
      try {
        for (const file of filesOfSession(o.campaignDir, id)) {
          await makeFolder(sessionsOf(id));
          await moveFolder(file, path.join(sessionsOf(id), path.basename(file)));
        }
      } catch (e) {
        // they wait where they are: the scene finds them there when it comes back
        o.log(`Начало сессии сцены «${name}» осталось на месте: ${plain(e)}`);
      }
      await utimes(path.join(removedDir, id), now, now).catch(() => {});
    } catch (e) {
      o.log(`Сцена «${name}» не удалена: ${plain(e)}`);
      return refuse(500, 'Сцена не удалена: её файлы заняты другой программой. Попробуйте ещё раз.');
    }
    o.log(`Сцена «${name}» удалена: campaign/backups/scenes-removed/${id}`);
    return { code: 200, body: { ok: true } };
  }

  async function restore(id: unknown): Promise<SceneAnswer> {
    if (!isId(id) || !existsSync(path.join(removedDir, id))) return refuse(400, 'Этой сцены нет среди удалённых.');
    if (existsSync(dirOf(id))) return refuse(409, `Папка scenes/${id} уже занята.`);
    try {
      if (existsSync(sessionsOf(id))) {
        await makeFolder(sessionsDir);
        for (const file of readdirSync(sessionsOf(id))) await moveFolder(path.join(sessionsOf(id), file), path.join(sessionsDir, file));
        await rm(sessionsOf(id), { recursive: true });
      }
      await moveFolder(path.join(removedDir, id), path.join(o.scenesDir, id));
    } catch (e) {
      o.log(`Сцена ${id} не возвращена: ${plain(e)}`);
      return refuse(500, 'Сцена не возвращена: её файлы заняты другой программой. Попробуйте ещё раз.');
    }
    return { code: 200, body: { ok: true, ...await listed(id, false) } };
  }
  const removed = (): ReturnType<ScenesApi['removed']> => (existsSync(removedDir) ? readdirSync(removedDir) : []).filter((id) => isId(id)).flatMap((id) => {
    const dir = path.join(removedDir, id);
    const st = statSync(dir, { throwIfNoEntry: false });
    // the later of the two: a folder removed before its time was set still has the day of the last edit there
    return st?.isDirectory() ? [{ id, title: words(metaIn(dir).title, LIMITS.title) || id, at: Math.max(st.mtimeMs, st.ctimeMs), dir }] : [];
  });

  async function purge(ids: readonly string[]): Promise<number> {
    let gone = 0;
    for (const { id, title: name, dir } of removed().filter((s) => ids.includes(s.id))) {
      try {
        await rm(dir, { recursive: true });
        // a folder of the same name put back by hand owns these files now
        if (!existsSync(dirOf(id))) {
          await Promise.all([...filesOf(id), ...filesOfSession(o.campaignDir, id)].map(removeFile));
          await Promise.all([...OF_SCENE, 'sight', 'fog', 'scenes', SCENE_NOTES].map((kind) => rm(path.join(o.campaignDir, 'backups', kind, id), { recursive: true, force: true })));
        }
        gone++;
        o.log(`Удалённая сцена «${name}» убрана насовсем`);
      } catch (e) {
        o.log(`Удалённая сцена «${name}» убрана не вся: ${plain(e)}`);
      }
    }
    return gone;
  }

  async function create(body: Obj): Promise<SceneAnswer> {
    const name = words(body.title, LIMITS.title);
    if (!name) return refuse(400, 'Дайте сцене название.');
    if (o.list().length >= SCENES_MAX) return refuse(409, `Сцен уже слишком много (${SCENES_MAX}).`);
    const pic = await pictureOf(body.asset, body.small);
    if (!pic) return refuse(400, NO_PICTURE);
    // the size and the walls out of a map file, checked like any other map
    const given: Obj = typeof body.map === 'object' && body.map !== null ? body.map as Obj : {};
    const read = readMap2d({ v: 1, image: pic.name, ...NEW_MAP, ...(given.width === undefined ? {} : { width: given.width }), ...(given.walls === undefined ? {} : { walls: given.walls }) });
    if (!read.ok) return refuse(400, sentence(read.issues[0]?.msg ?? 'карта не читается'));
    if (heightRefusal(read.value.width, mapHeight(read.value.width, pic.w, pic.h))) return refuse(400, 'Картинка слишком узкая и высокая для карты.');
    // the folder is filled aside and moved in whole, so nobody meets a scene without its picture
    const aside = newAside();
    try {
      await makeFolder(aside);
      for (const p of [pic, ...(pic.copy ? [pic.copy] : [])]) await copyFile(p.from, path.join(aside, p.name));
      await writeFile(path.join(aside, META_FILE), pretty({ title: name }));
      await writeFile(path.join(aside, MAP_FILE), printMap(read.value));
      const made = await readSceneMap(aside);
      if (!made.ok) throw new Error(made.issues[0]?.msg ?? 'карта не читается');
      const id = freeId(name);
      await moveFolder(aside, path.join(o.scenesDir, id));
      o.log(`Новая сцена «${name}»: scenes/${id}`);
      return { code: 200, body: { ok: true, id, title: name, ...await listed(id) } };
    } catch (e) {
      await rm(aside, { recursive: true, force: true }).catch(() => {});
      o.log(`Сцена «${name}» не создана: ${plain(e)}`);
      return refuse(500, `Сцена не создана: файлы не записались. ${WHY}`);
    }
  }

  /** A file of the scene replaced as the store does it: the old bytes to backups (when `kept`), the new ones whole or not at all. */
  async function replace(id: string, file: string, bytes: Buffer, kept?: 'map' | 'level' | 'meta'): Promise<string | null> {
    const target = path.join(o.scenesDir, id, file);
    const old = await readFile(target).catch(() => null);
    if (old?.equals(bytes)) return null;
    const w = await replaceGuarded(target, bytes, old ? sha256(old) : null, {
      tmpDir: o.tmpDir,
      onBefore: async (was) => { if (was && kept) await o.backups.keep('scenes', id, was, kept); },
    });
    if (w.state === 'written') return null;
    return w.state === 'busy' ? w.error : 'файл изменился в эту же минуту';
  }

  /**
   * The scene's file and what stands on the table change together: a server killed in between finds both at its next start
   * as they were before, and one that throws half way puts them back at once (half-done.ts).
   */
  async function together(id: string, file: string, run: () => Promise<string | null>): Promise<string | null> {
    o.settle();
    return undone(o.campaignDir, [path.join(o.scenesDir, id, file), ...OF_SCENE.map((kind) => ofScene(kind, id)), startOfSession(o.campaignDir, id)], async () => {
      const failed = await o.resizing(run);
      o.settle();
      return failed;
    });
  }

  async function save(body: Obj): Promise<SceneAnswer> {
    const id = o.current;
    const now = await o.data?.read() ?? null;
    if (body.id !== id || o.data === null || now === null) return refuse(400, 'Настроить можно только 2D-сцену, которая сейчас на столе.');
    if (body.base !== now.rev) return refuse(409, 'Карту уже изменили в другой вкладке.', { rev: now.rev });
    if (!own(id)) return refuse(400, 'Эта сцена лежит в папке проекта, при обновлении её заменят. Сделайте копию в разделе «Сцены» и меняйте её.');
    // its earlier versions are kept under the folder's name
    if (!isId(id)) return refuse(400, `Папка сцены называется «${id}». Чтобы менять карту в браузере, назовите её латинскими строчными буквами, цифрами и дефисом.`);
    const name = words(body.title, LIMITS.title);
    if (!name) return refuse(400, 'Дайте сцене название.');
    const under = words(body.subtitle, LIMITS.title);
    /** The picture asked for: a new one, or one of the scene's folder, where those the map had before lie still. */
    const picture = async (from: Obj, held: string | null): Promise<Partial<Uploaded> & Pick<Uploaded, 'name' | 'w' | 'h'> | string> => {
      if (from.asset !== undefined) return await pictureOf(from.asset, from.small) ?? NO_PICTURE;
      const image = typeof from.image === 'string' ? from.image : held;
      if (image === now.map.image) return { name: image, ...now.picture };
      const was = image !== null && IMAGE_RE.test(image) ? await mapPicture(path.join(o.scenesDir, id), image) : null;
      return was?.ok ? { name: image!, w: was.w, h: was.h } : 'Прежней картинки больше нет в папке сцены.';
    };
    const pic = await picture(body, now.map.image);
    if (typeof pic === 'string') return refuse(400, pic);
    const { w, h } = pic;
    const pictures: Array<Partial<Uploaded> & Pick<Uploaded, 'name' | 'w' | 'h'>> = [pic];
    const floors: Obj[] = [];
    // a longer list is refused as the map is read, before any of its pictures
    for (const f of Array.isArray(body.floors) ? body.floors.slice(0, MAP_FLOORS + 1).map(objOf) : []) {
      const own = await picture(f, null);
      if (typeof own === 'string') return refuse(400, own);
      if (!sameShape(pic, own)) return refuse(400, sentence(shapeRefusal(words(f.name, LIMITS.title))));
      pictures.push(own);
      floors.push({ id: f.id, name: f.name, y: f.y, image: own.name, places: f.places, walls: f.walls, lamps: f.lamps, entry: f.entry });
    }
    const read = readMap2d({ v: 1, image: pic.name, width: body.width, grid: body.grid, places: body.places, walls: body.walls, pass: body.pass, entry: body.entry, sight: body.sight, dark: body.dark, lamps: body.lamps, wallHeight: body.wallHeight, ground: body.ground, floors });
    if (!read.ok) return refuse(400, sentence(read.issues[0]?.msg ?? 'карта не читается'));
    const height = mapHeight(read.value.width, w, h);
    const tall = heightRefusal(read.value.width, height);
    if (tall) return refuse(400, sentence(tall));
    const outside = placesOutside(read.value, height)[0];
    if (outside) {
      const parts = outside.path.split('/').slice(1);
      const on = parts[0] === 'floors' ? read.value.floors?.[Number(parts[1])] : undefined;
      const [kind, at] = on ? parts.slice(2) : parts;
      if (kind === 'entry') return refuse(400, on ? `Точка входа этажа «${on.name}» за краем карты.` : 'Точка входа за краем карты.');
      if (kind === 'lamps') return refuse(400, on ? `Лампа этажа «${on.name}» за краем карты.` : 'Лампа за краем карты.');
      const place = (on ?? read.value).places[Number(at)]?.name;
      if (outside.path.endsWith('/to/at')) return refuse(400, `Выход лестницы «${place}» за краем карты.`);
      return refuse(400, on ? `Место «${place}» этажа «${on.name}» за краем карты.` : `Место «${place}» за краем карты.`);
    }
    const shift = floorShift(now.map.floors, read.value.floors);
    const taken = shift?.gone.find((x) => o.floorTaken(x));
    if (taken !== undefined) return refuse(409, `На этаже «${now.map.floors?.find((f) => f.id === taken)?.name}» ещё стоят фигурки или вещи. Сначала уберите их оттуда.`);
    const map = printMap(read.value);
    if (map.length > MAP_BYTES) return refuse(400, 'Описания мест слишком длинные: сократите их.');
    const { subtitle: _, ...kept } = metaOf(id);
    const meta = { ...kept, title: name, ...(under ? { subtitle: under } : {}) };
    const write = async (): Promise<string | null> => {
      // the copy is there before the map that is shown by it
      for (const p of pictures.flatMap((x) => [...(x.copy ? [x.copy] : []), x])) {
        const problem = p.from === undefined ? null : await replace(id, p.name, await readFile(p.from));
        if (problem !== null) return problem;
      }
      return replace(id, MAP_FILE, map, 'map');
    };
    try {
      const problem = body.carry !== true && shift === null ? await write() : await together(id, MAP_FILE, async () => {
        const failed = await write();
        if (failed !== null) return failed;
        await o.fit(body.carry === true ? stretch(read.value.width / now.size.w, height / now.size.h, shift) : stretch(1, 1, shift));
        await o.data?.read(true);
        return null;
      });
      if (problem) return refuse(500, `Карта не сохранилась: ${problem}. Попробуйте ещё раз.`);
      const second = await replace(id, META_FILE, pretty(meta), 'meta');
      if (second) return refuse(500, `Карта сохранилась, а название и подпись нет: ${second}. Попробуйте ещё раз.`, { rev: (await o.data.read(true))?.rev });
    } catch (e) {
      o.log(`Карта сцены «${id}» не сохранилась: ${plain(e)}`);
      return refuse(500, `Карта не сохранилась. ${WHY}`);
    }
    const after = await o.data.read(true);
    o.saved();
    return { code: 200, body: { ok: true, rev: after?.rev } };
  }

  /** «Настроить уровень»: what the GM may set of the level on the table; the rest stays as the file of the model gave it. */
  async function saveLevel(body: Obj): Promise<SceneAnswer> {
    const id = o.current;
    const now = await o.level?.forGm() ?? null;
    if (body.id !== id || !o.level || now === null) return refuse(400, 'Настроить можно только уровень, который сейчас на столе.');
    if (body.base !== now.rev) return refuse(409, 'Уровень уже изменили в другой вкладке.', { rev: now.rev });
    if (!own(id)) return refuse(400, 'Эта сцена лежит в папке проекта, при обновлении её заменят. Сделайте копию в разделе «Сцены» и меняйте её.');
    if (!isId(id)) return refuse(400, `Папка сцены называется «${id}». Чтобы менять уровень в браузере, назовите её латинскими строчными буквами, цифрами и дефисом.`);
    const name = words(body.title, LIMITS.title);
    if (!name) return refuse(400, 'Дайте сцене название.');
    const under = words(body.subtitle, LIMITS.title);
    const was = await readSceneLevel(dirOf(id));
    if (!was.ok) return refuse(409, `Файл сцены сейчас не читается: ${was.msg}.`);
    const { scale, turn, tip, cut, entry, light, floors, places, doors } = body;
    // the sky the table found may come back or go; no other part of the model does
    const hidden = Array.isArray(body.hidden) && body.hidden.length > 0 ? was.value.guessed?.sky?.nodes : undefined;
    // stood up another way or with its sky, its box is another one too
    const box = boxAs(was.value, { tip: [1, 2, 3].includes(tip as number) ? tip as Level['tip'] : undefined, hidden });
    const read = readLevel({ ...was.value, scale, turn, tip, box, hidden, cut, entry, light, floors, places, doors });
    if (!read.ok) return refuse(400, `Не сохранилось: ${read.msg}.`);
    const { subtitle: _, ...kept } = metaOf(id);
    const told = (await o.level.forPlayers())?.rev;
    const fit = levelFit(was.value, read.value);
    const write = (): Promise<string | null> => replace(id, LEVEL_FILE, pretty(read.value), 'level');
    try {
      const problem = fit === null ? await write() : await together(id, LEVEL_FILE, async () => {
        const failed = await write();
        if (failed === null) await o.fit(fit);
        return failed;
      });
      if (problem) return refuse(500, `Уровень не сохранился: ${problem}. Попробуйте ещё раз.`);
      const second = await replace(id, META_FILE, pretty({ ...kept, title: name, ...(under ? { subtitle: under } : {}) }), 'meta');
      if (second) return refuse(500, `Уровень сохранился, а название и подпись нет: ${second}. Попробуйте ещё раз.`, { rev: (await o.level.forGm())?.rev });
    } catch (e) {
      o.log(`Уровень сцены «${id}» не сохранился: ${plain(e)}`);
      return refuse(500, `Уровень не сохранился. ${WHY}`);
    }
    const after = await o.level.forGm();
    o.saved((await o.level.forPlayers())?.rev !== told);
    return { code: 200, body: { ok: true, rev: after?.rev } };
  }

  /**
   * The smaller copy of a large picture the map of the scene on the table has without one (laid into its folder by hand),
   * made by the GM's page and uploaded as an asset: it goes beside the picture (`copyName`), and the players get it from
   * now on. `{id, rev, image, small}`: the scene and the state of its map the page made it for, the picture's name in
   * map.json (the map's own or a floor's) and the asset. Without `small` the page only asks whether a copy would be taken,
   * before it draws one, and `wanted: false` says no: the scene lies in the project's folder. A copy there that does not fit is
   * written over, and the answer to one given is `ok` only when the players get it. `had`: it lay there already; `small`: the
   * address of the copy, for the GM's own phone or tablet.
   */
  async function smallCopy(body: Obj): Promise<SceneAnswer> {
    const answer = await takeCopy(body);
    const sent = imageOf(body.small);
    // what was uploaded has done its work, taken or not
    return sent === null ? answer : { ...answer, after: () => void o.spent?.(sent).catch((e: unknown) => o.log(`Файл assets/${sent} не убран: ${plain(e)}`)) };
  }
  const imageOf = (v: unknown): AssetId | null => (isAssetId(v) && assetKind(v) === 'image' ? v : null);

  async function takeCopy(body: Obj): Promise<SceneAnswer> {
    const id = o.current;
    const now = await o.data?.read() ?? null;
    if (body.id !== id || o.data === null || now === null) return refuse(400, 'Уменьшенная копия нужна только карте 2D-сцены, которая сейчас на столе.');
    if (body.rev !== now.rev) return refuse(409, 'Карту уже изменили в другой вкладке.', { rev: now.rev });
    // in the folder of the project a copy is laid with the picture
    if (!own(id)) return { code: 200, body: { ok: true, wanted: false } };
    const image = typeof body.image === 'string' ? body.image : '';
    const i = [now.map.image, ...(now.map.floors ?? []).map((f) => f.image)].indexOf(image);
    if (i < 0 || !IMAGE_RE.test(image)) return refuse(400, 'У карты нет такой картинки.');
    const copyIn = (page: typeof now): string | undefined => (i === 0 ? page.small : page.floors?.[i - 1]?.small);
    const there = copyIn(now);
    if (there !== undefined) return { code: 200, body: { ok: true, had: true, small: there } };
    if (body.small === undefined) return { code: 200, body: { ok: true } };
    const pic = await lookAt(path.join(o.scenesDir, id, image), o.data.looks);
    if (!pic.ok || !pic.info.ok) return refuse(400, 'Картинку карты не прочитать.');
    const less = imageOf(body.small) === null ? null : path.join(o.campaignDir, 'assets', body.small as AssetId);
    const bytes = less === null ? null : await readFile(less).catch(() => null);
    const got = bytes === null ? null : sniffImage(bytes, LIMITS.imageSide.gm);
    if (!less || !got?.ok || got.value.ext === 'jpg' || !copyFits(pic.info.value, got.value)) return refuse(400, 'Копия не подходит к картинке карты.');
    // whole or not at all: a half-written copy would be taken for one from then on
    const problem = await replace(id, copyName(pic.tag, got.value.ext), bytes!);
    const after = problem === null ? await o.data.read(true) : null;
    const small = after === null ? undefined : copyIn(after);
    if (small === undefined) {
      if (problem === null) o.log('Уменьшенная копия карты записана, но не читается');
      else o.log(`Уменьшенная копия карты не записана: ${problem}`);
      return refuse(500, `Копия не записалась. ${WHY}`);
    }
    return { code: 200, body: { ok: true, small } };
  }

  /** What the map on the table was before its saves, newest first, each once; one whose picture is gone is left out. */
  async function versions(): Promise<SceneAnswer> {
    const now = await o.data?.read() ?? null;
    if (now === null) return refuse(400, 'Прежние версии есть только у 2D-сцены.');
    const sizes = new Map<string, Awaited<ReturnType<typeof mapPicture>>>();
    const seen = new Set([JSON.stringify(now.map)]);
    const list: MapVersion[] = [];
    for (const { at, bytes } of await o.backups.copies('scenes', o.current, 'map')) {
      let raw: unknown;
      try {
        raw = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
      } catch {
        continue;
      }
      const read = readMap2d(raw);
      if (!read.ok || seen.has(JSON.stringify(read.value))) continue;
      seen.add(JSON.stringify(read.value));
      const found: Array<{ w: number; h: number }> = [];
      const images = [read.value.image, ...(read.value.floors ?? []).map((f) => f.image)];
      for (const image of images) {
        const size = sizes.get(image) ?? await mapPicture(dirOf(o.current), image);
        sizes.set(image, size);
        if (size.ok) found.push({ w: size.w, h: size.h });
      }
      const [picture, ...floors] = found;
      if (found.length === images.length) list.push({ at, map: read.value, picture, ...(floors.length > 0 ? { floors } : {}) });
    }
    return { code: 200, body: { versions: list } };
  }

  async function createLevel(req: IncomingMessage, { title: said, source, guess }: { title: string; source: string; guess?: unknown }): Promise<SceneAnswer> {
    if (switching) return refuse(409, leaving()!);
    if (uploading) return refuse(409, 'Другой файл ещё загружается. Подождите, пока он загрузится.');
    const name = words(said, LIMITS.title);
    if (!name) return refuse(400, 'Дайте сцене название.');
    if (o.list().length >= SCENES_MAX) return refuse(409, `Сцен уже слишком много (${SCENES_MAX}).`);
    uploading = true;
    const aside = newAside();
    try {
      await makeFolder(aside);
      // outside the scenes' queue: a file is minutes on its way, and the other scenes may be changed meanwhile
      const part = path.join(aside, 'upload.part');
      const lost = await receiveModel(req, part);
      if (lost) return refuse(lost.code, lost.error);
      const made = await levelOf(part, aside, words(source, 200), readSaid(guess));
      if (!made.ok) return refuse(made.code, made.error);
      await rm(part);
      await writeFile(path.join(aside, META_FILE), pretty({ title: name }));
      await writeFile(path.join(aside, LEVEL_FILE), pretty(made.level));
      return await inTurn(async () => {
        const id = freeId(name);
        await moveFolder(aside, path.join(o.scenesDir, id));
        o.log(`Новая сцена «${name}» из файла GLB: scenes/${id}`);
        const { note } = await listed(id);
        const slow = o.levelsBuilt() ? '' : 'Первую сцену из файла стол открывает дольше, до нескольких минут: он готовит для неё страницы. Следующие откроются сразу.';
        return { code: 200, body: { ok: true, id, title: name, ...(note || slow ? { note: [note, slow].filter(Boolean).join(' ') } : {}) } };
      });
    } catch (e) {
      o.log(`Новая сцена из файла GLB не сделана: ${plain(e)}`);
      const full = typeof e === 'object' && e !== null && 'code' in e && e.code === 'ENOSPC';
      return full ? refuse(507, 'Сцена не создана: на диске кончилось место.') : refuse(500, `Сцена не создана: файлы не записались. ${WHY}`);
    } finally {
      await rm(aside, { recursive: true, force: true }).catch(() => {});
      uploading = false;
    }
  }

  /** Why the table must not leave: what it holds only in memory would be gone with this server, and the next could not start. */
  function stays(): string | null {
    const why = o.refuses?.() ?? null;
    return why && `Стол остался здесь: кампания не сохраняется, ${why}. При переходе последние изменения пропали бы: сначала освободите место или верните диск.`;
  }

  /**
   * The answer to a move while one file is not written; its last edits would be left in backups only. The GM may go all the
   * same: a file held for good would hold the table with it.
   */
  async function held(anyway: boolean): Promise<SceneAnswer | null> {
    const file = anyway ? null : await o.stuck?.() ?? null;
    return file === null ? null : refuse(409, `Стол остался здесь: файл ${file} не записывается, его держит другая программа или он только для чтения. Освободите его и перейдите ещё раз. Если перейти сразу, последние изменения этого файла останутся только в папке backups.`, { stuck: file });
  }

  /** `party`: the players' figurines go along. `anyway`: also when one file is not written. */
  async function move(to: unknown, party: boolean, anyway: boolean): Promise<SceneAnswer> {
    if (!o.canSwitch) return refuse(409, 'Сервер запущен без переключения сцен');
    if (typeof to !== 'string' || !o.list().includes(to)) return refuse(400, 'Нет такой сцены');
    if (to === o.current) return { code: 200, body: { ok: true } };
    const both = twice(to);
    if (both) return refuse(409, both);
    if (switching) return refuse(409, staying ? STAYING : 'Переход уже идёт');
    if (uploading) return refuse(409, 'Загружается файл новой сцены: перейдите, когда он загрузится.');
    const stuck = stays();
    if (stuck) return refuse(409, stuck);
    // the next request must not begin a move of its own meanwhile
    switching = true;
    const first = o.stuck ? await held(anyway) : null;
    if (first) {
      switching = false;
      return first;
    }
    const trip = going.begin(to, title(to));
    // what is being written is finished first; nothing new begins
    await queue;
    // the other scene is checked and built while this one still runs: one that fails leaves the table here
    let problem: string | null = null;
    try {
      problem = await dataProblem(to, dirOf(to));
      if (problem === null && !trip.signal.aborted) problem = await o.prepare(to, trip);
    } catch (e) {
      // the channel to tools/run.mjs is gone: no build can be asked for
      problem = plain(e) || 'ошибка сборки';
    }
    // a note sent while it was built
    for (let last: unknown = null; last !== queue;) await (last = queue);
    if (problem === null && !trip.signal.aborted) {
      const why = stays();
      const late = why === null ? await held(anyway) : refuse(409, why);
      if (late) {
        switching = false;
        trip.end();
        return late;
      }
    }
    if (trip.signal.aborted || (problem === null && !trip.start())) {
      [switching, staying] = [false, false];
      o.log(`Ведущий остался на сцене «${o.current}», переход на «${to}» отменён.`);
      return { code: 200, body: { ok: true, stayed: true } };
    }
    if (problem !== null) {
      switching = false;
      trip.end();
      o.log(`Сцена «${to}» не открывается, стол остаётся на «${o.current}».`);
      // without the colour codes Vite writes for a terminal
      const short = problem.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').replace(/\s+/g, ' ').trim();
      return refuse(409, `Сцена «${title(to)}» не собирается, стол остался здесь: ${short.length > 400 ? `${short.slice(0, 400)}…` : short}`);
    }
    return { code: 200, body: { ok: true }, after: () => o.leave(to, title(to), party) };
  }

  const leaving = (): string | null => (!switching ? null : staying ? STAYING : (going.now()?.step ?? 'start') === 'start' ? LEAVING : BUILDING);

  return {
    createLevel,
    sweep,
    title,
    kit,
    dirOf,
    removed,
    purge: (ids) => inTurn(() => purge(ids)),
    inTurn,
    going: () => going.now(),
    leaving,
    async depart() {
      if (switching) return leaving();
      const stuck = stays();
      if (stuck) return stuck;
      switching = true;
      await queue;
      return null;
    },
    async handle(method, at, body) {
      const b = objOf(body);
      if (method === 'GET' && at === '/gm/api/scenes') {
        const all = o.list();
        const shown = shownOf(all);
        const scenes = plan.inOrder(all).map((id) => {
          const note = plan.note(id);
          return { id, title: title(id), shown: shown.has(id), kind: o.kind(id), kit: kit(id), ...(note ? { note } : {}) };
        });
        // `table`: which campaign this is, for what a page remembers of it: another folder may answer at the same address
        return { code: 200, body: { current: o.current, table: sha256(Buffer.from(path.resolve(o.campaignDir))).slice(0, 12), canSwitch: o.canSwitch, scenes, removed: removed().map((s) => ({ id: s.id, title: s.title })), going: going.now(), ...(plan.broken() ? { unread: UNREAD[plan.broken()!] } : {}) } };
      }
      if (method === 'GET' && at === '/gm/api/scenes/versions') return versions();
      if (method !== 'POST') return null;
      if (at === '/gm/api/scenes/stay') {
        // another page of the GM may have asked already: that is what this one wants too
        if (going.stay()) staying = true;
        return staying ? { code: 200, body: { ok: true } } : refuse(409, switching ? 'Поздно: стол уже переходит на новую сцену.' : 'Перехода сейчас нет.');
      }
      // the GM writes on while the next scene is built: nothing of either scene changes with it
      const planning = PLANNING.includes(at) && going.now() !== null && going.now()?.step !== 'start';
      if (switching && !planning && at !== '/gm/api/scenes/switch') return refuse(409, leaving()!);
      switch (at) {
        case '/gm/api/scenes/shown': return inTurn(async () => {
          const all = o.list();
          if (typeof b.id !== 'string' || !all.includes(b.id)) return refuse(400, 'Нет такой сцены');
          const shown = shownOf(all);
          if (b.shown) shown.add(b.id);
          else shown.delete(b.id);
          try {
            await plan.save({ shown: [...shown].sort() });
          } catch (e) {
            o.log(`Список сцен не записан: ${plain(e)}`);
            return refuse(500, 'Список не сохранился. Попробуйте ещё раз.');
          }
          return { code: 200, body: { ok: true } };
        });
        case '/gm/api/scenes/order': return inTurn(() => order(b.ids, b.was));
        case '/gm/api/scenes/note': return inTurn(() => writeNote(b));
        case '/gm/api/scenes/switch': return move(b.to, b.party === true, b.anyway === true);
        case '/gm/api/scenes/new': return inTurn(() => create(b));
        case '/gm/api/scenes/copy': return inTurn(() => copy(b));
        case '/gm/api/scenes/remove': return inTurn(() => remove(b.id));
        case '/gm/api/scenes/restore': return inTurn(() => restore(b.id));
        case '/gm/api/scenes/map': return inTurn(() => save(b));
        case '/gm/api/scenes/level-setup': return inTurn(() => saveLevel(b));
        case '/gm/api/scenes/small': return inTurn(() => smallCopy(b));
        default: return null;
      }
    },
  };
}

const sentence = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?…]$/.test(s) ? '' : '.'}`;
