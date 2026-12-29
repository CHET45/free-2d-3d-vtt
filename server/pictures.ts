// The pictures of the campaign for the GM: what lies there, who names each of them, and the bin they go to first
// (campaign/backups/assets-removed/). A picture counts as used when any file of the campaign, of a scene or of the
// server's state names it, the backups and the recorded sessions included: an earlier sheet that comes back must find
// its portrait. The sounds of the table are listed here too and share the bin, but only the GM removes one: a track that
// does not play now is no rubbish. Pictures are uploaded in assets.ts; the maps of the scenes are put beside map.json by scenes.ts.

import type { Dirent } from 'node:fs';
import { readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { assetKind, isAssetId, isId } from '../shared/ids.ts';
import type { Result } from '../shared/issue.ts';
import { IMAGE_RE } from '../shared/map2d.ts';
import type { AssetId, AssetMeta } from '../shared/model.ts';
import type { CampaignPicture, PictureUse, PicturesLook, RemovedPicture } from '../shared/protocol.ts';
import { fewAtOnce } from './few-at-once.ts';
import { copyName } from './map2d.ts';
import { openNames } from './names.ts';
import { WHY } from './scenes.ts';
import type { SceneAnswer, ScenesApi } from './scenes.ts';
import { SHOWN_FILE } from './shown.ts';
import { absent, makeFolder } from './store/atomic.ts';

/** A picture younger than this may be on its way into a sheet or a map somebody has open: it is not cleaned away. */
const FRESH_MS = 86_400_000;
/** What was removed waits this long for the GM to change his mind. */
export const REMOVED_DAYS = 30;
/** An upload this young came for the work it was just used in; an older one the GM had before. */
const SPENT_MS = 600_000;
/** Pictures and other bytes that name nothing; the rest is read as text, whatever its extension. */
const BYTES_RE = /\.(png|jpe?g|webp|gif|glb|gltf|bin|zip|mp3|ogg|wav|woff2?)$/i;
/** A picture the console put beside map.json (scenes.ts). */
const MAP_PICTURE_RE = /^map-[0-9a-f]{8}\.(?:png|jpg|webp)$/;
/** The smaller copy it may have (map2d.ts `copyName`; both names are the hash of the picture): it is not listed, it goes where the picture goes. */
const copiesOf = (id: string): string[] => ['webp', 'png'].map((ext) => copyName(id.slice(4, 12), ext));
const API = '/gm/api/pictures';

export interface PicturesOptions {
  campaignDir: string;
  scenesDir: string;
  /** The project's scenes when the GM's lie apart: what they name is in use too. */
  kitDir?: string;
  stateDir: string;
  /** The folders of `scenesDir` whose pictures are listed and may be cleaned: the flat scenes. */
  scenes(): string[];
  /** The queue the files of the scenes are changed in, and their names (scenes.ts). */
  shelf: Pick<ScenesApi, 'inTurn' | 'title'>;
  assets(): AssetMeta[];
  /** Moves pictures of campaign/assets/ out into a folder; answers with those that are gone. */
  drop(ids: AssetId[], to: string): Promise<AssetMeta[]>;
  /** Takes a file of the bin back into campaign/assets/ (the file goes with it). */
  take(file: string, o: { name: string; by: string }): Promise<Result<AssetMeta>>;
  /** Writes what the server still holds in memory: a picture put in place a moment ago is named only there. */
  settle(): void;
  clock(): number;
  log(line: string): void;
}

export interface Found { file: string; size: number; at: number }

/** A picture of campaign/assets/ (`scene` null) or of the folder of a scene, with the files that name it. */
interface Picture extends Found { id: string; scene: string | null; name: string; w?: number; h?: number; by: string[]; idle: boolean; sound?: true }

export interface PicturesApi {
  /** Null: nothing lives at this address. */
  handle(method: string | undefined, at: string, body: unknown): Promise<SceneAnswer | null>;
  /** The file behind an address of a picture that is not in campaign/assets/, for the GM alone. */
  file(at: string): string | null;
  /** `idle`: nothing names it any more, and it is not of today. `uses` false: at once, and nothing is idle: who names them is not looked for. */
  all(uses?: boolean): Promise<Array<Found & { idle: boolean; sound?: true }>>;
  /** Looks again and puts them into the bin: what goes is unused now, not when the page was drawn. Answers how many went. */
  clean(): Promise<number>;
  bin(): Promise<Found[]>;
  /**
   * An upload that has done its work: its bytes lie elsewhere now (the smaller copy of a map, beside its picture). It goes
   * for good, not to the bin, unless something names it or the campaign had it before.
   */
  spent(id: AssetId): Promise<void>;
  readonly binDir: string;
}

/** Every file under a folder; none when the folder is not there. Links are not followed. */
export async function filesUnder(dir: string): Promise<string[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (e) {
    if (absent(e)) return [];
    throw e;
  }
  const deep = await Promise.all(entries.map((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : e.isFile() ? [path.join(dir, e.name)] : [])));
  return deep.flat();
}

export async function sized(files: string[]): Promise<Found[]> {
  const all = await fewAtOnce(files, async (file) => {
    const st = await stat(file).catch((e: unknown) => { if (absent(e)) return null; throw e; });
    return st && { file, size: st.size, at: st.mtimeMs };
  });
  return all.filter((f) => f !== null);
}

const jsonOf = async (file: string): Promise<Record<string, unknown>> => {
  try {
    const v: unknown = JSON.parse(await readFile(file, 'utf8'));
    return typeof v === 'object' && v !== null ? v as Record<string, unknown> : {};
  } catch {
    return {};
  }
};
const textOf = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

const isSound = (id: string): boolean => isAssetId(id) && assetKind(id) === 'sound';

const refuse = (code: number, error: string): SceneAnswer => ({ code, body: { error } });

export function openPictures(o: PicturesOptions): PicturesApi {
  const assetsDir = path.join(o.campaignDir, 'assets');
  const backupsDir = path.join(o.campaignDir, 'backups');
  const binDir = path.join(backupsDir, 'assets-removed');
  const names = openNames(o.clock);
  // the index lists every picture there is, and so do its copies and the bin: they say nothing about use; nor does a file
  // half written (`settle` has put what it holds in its place)
  const silent = [assetsDir, path.join(backupsDir, 'assets'), binDir, path.join(o.campaignDir, '.runtime', 'tmp')].map((d) => d + path.sep);

  /** `uses` false: what is there, without the search for who names it; then nothing counts as idle. */
  async function scan(uses = true): Promise<Picture[]> {
    o.settle();
    const everything = (await Promise.all([o.campaignDir, o.scenesDir, o.stateDir, ...(o.kitDir ? [o.kitDir] : [])].map(filesUnder))).flat();
    const found = !uses ? new Map<string, ReadonlySet<string>>() : await names.of(await sized(everything.filter((f) => !BYTES_RE.test(f) && !silent.some((d) => f.startsWith(d)))));
    const users = new Map<string, string[]>();
    for (const [file, named] of found) for (const n of named) users.set(n, [...users.get(n) ?? [], file]);
    const before = o.clock() - FRESH_MS;

    const uploaded = o.assets().filter((a) => a.kind !== 'model');
    const there = new Map((await sized(uploaded.map((a) => path.join(assetsDir, a.id)))).map((f) => [path.basename(f.file), f]));
    const pictures = uploaded.flatMap((a): Picture[] => {
      const f = there.get(a.id);
      const by = users.get(a.id) ?? [];
      // by the file, not the index alone: the same picture sent again keeps its first date there
      return f ? [{ ...f, at: Math.max(a.at, f.at), id: a.id, scene: null, name: a.name, w: a.w, h: a.h, by, ...(a.kind === 'sound' ? { sound: true as const, idle: false } : { idle: uses && by.length === 0 && a.at < before && f.at < before }) }] : [];
    });

    const ofScenes = await Promise.all(o.scenes().map(async (id): Promise<Picture[]> => {
      const dir = path.join(o.scenesDir, id);
      const homes = [dir, path.join(backupsDir, 'scenes', id)].map((d) => d + path.sep);
      const mapFile = path.join(dir, 'map.json');
      const map = await jsonOf(mapFile);
      const floors = Array.isArray(map.floors) ? map.floors as Array<Record<string, unknown> | null> : [];
      /** The pictures on the map now: its own and those of its floors. */
      const current = new Set([map, ...floors].map((f) => textOf(f?.image)).filter((n) => IMAGE_RE.test(n)));
      const own = everything.filter((f) => path.dirname(f) === dir && (MAP_PICTURE_RE.test(path.basename(f)) || current.has(path.basename(f))));
      const kept = own.filter((f) => MAP_PICTURE_RE.test(path.basename(f))).length;
      return (await sized(own)).map((f) => {
        const name = path.basename(f.file);
        const by = (users.get(name) ?? []).filter((u) => homes.some((d) => u.startsWith(d)));
        if (current.has(name) && !by.includes(mapFile)) by.push(mapFile);
        return { ...f, id: name, scene: id, name, by, idle: uses && by.length === 0 && kept > 1 && f.at < before };
      });
    }));
    return [...pictures, ...ofScenes.flat()];
  }

  // ── What the GM reads ──────────────────────────────────────────────────────

  /** What a file is to the GM: «copy» and «record» only remember, the rest is in play. */
  async function useOf(file: string): Promise<PictureUse> {
    const inside = (dir: string) => (file.startsWith(dir + path.sep) ? path.relative(dir, file).split(path.sep) : null);
    const scene = inside(o.scenesDir) ?? (o.kitDir ? inside(o.kitDir) : null);
    if (scene) return { what: 'scene', name: o.shelf.title(scene[0]) };
    const [folder, item = ''] = inside(o.campaignDir) ?? [''];
    const id = path.basename(item, '.json');
    switch (folder) {
      case 'backups': return { what: 'copy', name: '' };
      case 'chronicle': return { what: 'record', name: '' };
      case 'tables': case 'objects': case 'masks': case 'walls': case 'sketches': case 'sight': return { what: 'scene', name: o.shelf.title(id) };
      case 'characters': case 'abilities': case 'library': case 'library-drafts': {
        const v = await jsonOf(file);
        return { what: folder === 'characters' ? 'char' : folder === 'abilities' ? 'ability' : 'thing', name: textOf(v.name) || textOf(v.title) || id };
      }
      case SHOWN_FILE: return { what: 'shown', name: '' };
      default: return { what: 'other', name: '' };
    }
  }

  async function usesOf(files: string[], told: Map<string, Promise<PictureUse>>): Promise<PictureUse[]> {
    const uses = new Map<string, PictureUse>();
    for (const f of files) {
      let use = told.get(f);
      if (!use) told.set(f, use = useOf(f));
      const u = await use;
      uses.set(`${u.what} ${u.name}`, u);
    }
    return [...uses.values()];
  }

  const urlOf = (p: { id: string; scene: string | null }, from: 'map' | 'bin') => `${API}/${from}/${p.scene === null ? '' : `${p.scene}/`}${p.id}`;

  async function look(): Promise<PicturesLook> {
    const told = new Map<string, Promise<PictureUse>>();
    const items = await Promise.all((await scan()).map(async (p): Promise<CampaignPicture> => ({
      id: p.id, scene: p.scene, name: p.name, bytes: p.size, at: p.at, ...(p.w && p.h ? { w: p.w, h: p.h } : {}), ...(p.sound ? { sound: true as const } : {}),
      url: p.scene === null ? `/media/${p.id}` : urlOf(p, 'map'), uses: await usesOf(p.by, told),
    })));
    const bin = (await removed()).map(({ file: _, size, by: __, ...p }): RemovedPicture => ({ ...p, bytes: size, url: urlOf(p, 'bin'), ...(isSound(p.id) ? { sound: true as const } : {}) }));
    const newest = (a: { at: number }, b: { at: number }) => b.at - a.at;
    return { items: items.sort(newest), bin: bin.sort(newest), days: REMOVED_DAYS };
  }

  // ── The bin ────────────────────────────────────────────────────────────────

  /** After the picture of a map its copy; without one the picture itself is shown, so a copy left behind is no loss. */
  async function moveCopies(id: string, from: string, to: string): Promise<void> {
    for (const name of copiesOf(id)) {
      await rename(path.join(from, name), path.join(to, name)).catch((e: unknown) => {
        if (!absent(e)) o.log(`Уменьшенная копия карты ${name} не перенесена: ${e instanceof Error ? e.message : String(e)}`);
      });
    }
  }

  const placeInBin = (p: { id: string; scene: string | null }) => path.join(binDir, ...(p.scene === null ? [] : [p.scene]), p.id);

  /** Each file of the bin has a note beside it: the name it came with and who sent it. Its time is that of its removal. */
  async function removed(): Promise<Array<Found & { id: string; scene: string | null; name: string; by: string }>> {
    const files = (await filesUnder(binDir)).filter((f) => {
      const at = path.relative(binDir, f).split(path.sep);
      return at.length === 1 ? isAssetId(at[0]) : at.length === 2 && isId(at[0]) && MAP_PICTURE_RE.test(at[1]);
    });
    return Promise.all((await sized(files)).map(async (f) => {
      const note = await jsonOf(`${f.file}.json`);
      const id = path.basename(f.file);
      const dir = path.dirname(f.file);
      return { ...f, id, scene: dir === binDir ? null : path.basename(dir), name: textOf(note.name) || id, by: textOf(note.by) || 'gm' };
    }));
  }

  async function toBin(list: Picture[]): Promise<number> {
    let gone = 0;
    const by = new Map(o.assets().map((a) => [a.id as string, a.by]));
    for (const p of list) {
      const to = placeInBin(p);
      try {
        await makeFolder(path.dirname(to));
        await writeFile(`${to}.json`, JSON.stringify({ name: p.name, by: by.get(p.id) ?? 'gm' }));
        if (p.scene !== null) {
          await rename(p.file, to);
          await moveCopies(p.id, path.dirname(p.file), path.dirname(to));
        } else if ((await o.drop([p.id as AssetId], binDir)).length === 0) continue;
        await utimes(to, new Date(o.clock()), new Date(o.clock()));
        gone++;
      } catch (e) {
        o.log(`Картинка «${p.name}» не убрана: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return gone;
  }

  type Which = { id: string; scene: string | null };
  function which(body: unknown): Which | null {
    const { id, scene = null } = (typeof body === 'object' && body !== null ? body : {}) as { id?: unknown; scene?: unknown };
    if (scene === null) return isAssetId(id) ? { id, scene } : null;
    return isId(scene) && typeof id === 'string' && MAP_PICTURE_RE.test(id) ? { id, scene } : null;
  }
  const same = (a: Which) => (b: Which) => a.id === b.id && a.scene === b.scene;

  async function remove(w: Which): Promise<SceneAnswer> {
    const p = (await scan()).find(same(w));
    if (!p) return refuse(404, isSound(w.id) ? 'Этого звука в кампании уже нет.' : 'Этой картинки в кампании уже нет.');
    const live = (await usesOf(p.by, new Map())).some((u) => u.what !== 'copy' && u.what !== 'record');
    if (live) return refuse(409, p.sound ? 'Этот звук сейчас играет или стоит в списке музыки: сначала остановите его или уберите из списка.' : 'Эта картинка ещё нужна: сначала замените её там, где она стоит.');
    return await toBin([p]) ? { code: 200, body: { ...await look() } } : refuse(500, `${p.sound ? 'Звук не убран' : 'Картинка не убрана'}. ${WHY}`);
  }

  async function restore(w: Which): Promise<SceneAnswer> {
    const p = (await removed()).find(same(w));
    if (!p) return refuse(404, isSound(w.id) ? 'Этого звука в корзине уже нет.' : 'Этой картинки в корзине уже нет.');
    if (p.scene === null) {
      const back = await o.take(p.file, p);
      if (!back.ok) return refuse(500, `${isSound(p.id) ? 'Звук не вернулся' : 'Картинка не вернулась'}: ${back.issues[0]?.msg ?? 'файл не читается'}.`);
    } else {
      const dir = path.join(o.scenesDir, p.scene);
      if (!o.scenes().includes(p.scene)) return refuse(409, 'Сцены этой картинки сейчас нет. Верните сначала сцену.');
      await utimes(p.file, new Date(o.clock()), new Date(o.clock()));
      await rename(p.file, path.join(dir, p.id));
      await moveCopies(p.id, path.dirname(p.file), dir);
    }
    await rm(`${p.file}.json`, { force: true });
    return { code: 200, body: { ...await look() } };
  }

  async function purge(): Promise<SceneAnswer> {
    const old = (await removed()).filter((p) => p.at < o.clock() - REMOVED_DAYS * 86_400_000);
    for (const p of old) await Promise.all([p.file, `${p.file}.json`, ...(p.scene === null ? [] : copiesOf(p.id).map((name) => path.join(path.dirname(p.file), name)))].map((f) => rm(f, { force: true })));
    if (old.length) o.log(`Корзина картинок: убрано насовсем ${old.length}`);
    return { code: 200, body: { ...await look() } };
  }

  return {
    binDir,
    all: scan,
    clean: async () => toBin((await scan()).filter((p) => p.idle)),
    bin: removed,
    async spent(id) {
      const now = o.clock();
      if (!o.assets().some((a) => a.id === id && a.at > now - SPENT_MS)) return;
      const p = (await scan()).find(same({ id, scene: null }));
      if (!p || p.by.length > 0) return;
      const aside = path.join(o.campaignDir, '.runtime', 'tmp');
      await makeFolder(aside);
      if ((await o.drop([id], aside)).length > 0) await rm(path.join(aside, id), { force: true });
    },
    file(at) {
      if (!at.startsWith(`${API}/`)) return null;
      const [from, a, b, more] = at.slice(API.length + 1).split('/');
      const p = which(b === undefined ? { id: a } : { id: b, scene: a });
      if (from === 'bin') return p && more === undefined ? placeInBin(p) : null;
      // the picture of a map laid by hand has a name of its own
      return from === 'map' && more === undefined && isId(a) && b !== undefined && IMAGE_RE.test(b) && o.scenes().includes(a) ? path.join(o.scenesDir, a, b) : null;
    },
    async handle(method, at, body) {
      try {
        if (method === 'GET') return at === API ? { code: 200, body: { ...await look() } } : null;
        if (method !== 'POST') return null;
        if (at === `${API}/purge`) return await o.shelf.inTurn(purge);
        const act = at === `${API}/remove` ? remove : at === `${API}/restore` ? restore : null;
        if (!act) return null;
        const w = which(body);
        return w ? await o.shelf.inTurn(() => act(w)) : refuse(400, 'Такой картинки нет.');
      } catch (e) {
        o.log(`«Картинки»: ${e instanceof Error ? e.message : String(e)}`);
        return refuse(500, `${method === 'GET' ? 'Папку кампании не удалось прочитать.' : 'Не получилось: один из файлов не читается.'} ${WHY}`);
      }
    },
  };
}
