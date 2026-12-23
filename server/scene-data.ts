// The map of the 2D scene on the table as its pages get it: map.json, meta.json and the picture read from the scene's
// folder when a page asks, so an edit of the map reaches every page without a build. Read anew only when one of the
// three files changed; a file broken by a hand edit leaves the last valid map on the table and is told to the GM.

import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Issue } from '../shared/issue.ts';
import { playersMap } from '../shared/map2d.ts';
import type { ScenePage } from '../shared/map2d.ts';
import type { FileProblem } from '../shared/protocol.ts';
import { MAP_FILE, readSceneMap } from './map2d.ts';

export const META_FILE = 'meta.json';
/** Where the pages ask for the picture: this path and the file's name. */
export const PICTURE_PATH = '/scene/picture/';
const META_TEXT = 80;

export interface SceneMeta { title: string; subtitle?: string }

/** The title and subtitle of a scene's meta.json; without one the folder's name is the title. */
export async function readSceneMeta(dir: string): Promise<SceneMeta> {
  let raw: unknown = null;
  try {
    raw = JSON.parse((await readFile(path.join(dir, META_FILE), 'utf8')).replace(/^\uFEFF/, ''));
  } catch {
    // none, or broken: the folder's name says enough
  }
  const of = (key: 'title' | 'subtitle'): string | undefined => {
    const v = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>)[key] : undefined;
    return typeof v === 'string' && v.trim() ? v.trim().slice(0, META_TEXT) : undefined;
  };
  const subtitle = of('subtitle');
  return { title: of('title') ?? path.basename(dir), ...(subtitle ? { subtitle } : {}) };
}

export interface SceneData {
  /** The map as it is now, or the last valid one; null when the scene never had a valid one. `fresh`: the files have just been written. */
  read(fresh?: boolean): Promise<ScenePage | null>;
  /** The same for a player's page: nothing of the GM's own places, and a `rev` that does not tell they changed. */
  forPlayers(): Promise<ScenePage | null>;
  /** The file of the picture by the name a page asks; null for any other file of the folder (the GM's notes lie there). */
  picture(name: string): string | null;
  /** The map file as a problem for the GM while the last valid map stands in for it. */
  problems(): FileProblem[];
}

const mark = async (file: string): Promise<string> => {
  try {
    const s = await stat(file);
    return `${s.size}:${s.mtimeMs}`;
  } catch {
    return '-';
  }
};

const short = (...parts: Array<string | Uint8Array>): string => {
  const h = createHash('sha1');
  for (const p of parts) h.update(p).update('\0');
  return h.digest('hex').slice(0, 12);
};

/** @param o.changed called when the file breaks or is whole again; `o.fresh` with the map after every reading of a changed one */
export function openSceneData(o: { dir: string; id: string; log(line: string): void; changed?(): void; fresh?(page: ScenePage): void }): SceneData {
  let seen = '';
  let good: ScenePage | null = null;
  let players: ScenePage | null = null;
  let issues: Issue[] = [];
  let reading: Promise<void> | null = null;

  const marksWith = async (image: string | undefined): Promise<{ all: string; image: string }> => {
    const [map, meta, picture] = await Promise.all([mark(path.join(o.dir, MAP_FILE)), mark(path.join(o.dir, META_FILE)), image === undefined ? '' : mark(path.join(o.dir, image))]);
    return { all: `${map}|${meta}|${picture}`, image: picture };
  };

  const refresh = async (): Promise<void> => {
    // the marks are taken before the reading: a file replaced while it is read has another mark at the next ask
    let marks = await marksWith(good?.map.image);
    if (good !== null && marks.all === seen) return;
    let read = await readSceneMap(o.dir);
    if (read.ok && read.value.map.image !== good?.map.image) {
      marks = await marksWith(read.value.map.image);
      read = await readSceneMap(o.dir);
    }
    const was = issues.length > 0;
    if (read.ok) {
      const { map: value, height, picture } = read.value;
      const title = await readSceneMeta(o.dir);
      const look = short(marks.image);
      const revOf = (m: unknown): string => short(JSON.stringify(m), JSON.stringify(title), look);
      good = {
        id: o.id,
        rev: revOf(value),
        map: value,
        size: { w: value.width, h: height },
        picture,
        // the mark of the file in the address: a picture changed under the same name is not taken from a browser's cache
        image: `${PICTURE_PATH}${encodeURIComponent(value.image)}?v=${look}`,
        meta: title,
      };
      const open = playersMap(value);
      players = { ...good, map: open, rev: revOf(open) };
      issues = [];
      seen = marks.all;
      o.fresh?.(good);
    } else {
      // read again at the next ask: the file may only have been held for a moment
      seen = '';
      issues = read.issues;
      if (!was) o.log(`Карта сцены «${o.id}» не читается, на столе остаётся прежняя: ${issues[0]?.msg ?? ''}`);
    }
    if (was !== issues.length > 0) o.changed?.();
  };

  const api: SceneData = {
    async read(fresh = false) {
      if (fresh) {
        // a reading under way may have begun before the files changed
        await reading;
        seen = '';
      }
      reading ??= refresh().finally(() => { reading = null; });
      await reading;
      return good;
    },
    async forPlayers() {
      await api.read();
      return players;
    },
    picture: (name) => (good !== null && name === good.map.image ? path.join(o.dir, name) : null),
    problems: () => (issues.length === 0 ? [] : [{
      file: `scenes/${o.id}/${MAP_FILE}`, kind: 'schema', level: 'error', issues, at: Date.now(), entity: null,
      serving: good ? 'last-good' : 'nothing', pending: false, actions: [],
    }]),
  };
  return api;
}
