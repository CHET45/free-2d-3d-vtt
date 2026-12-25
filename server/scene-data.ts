// The map of the 2D scene on the table as its pages get it: map.json, meta.json and the picture read from the scene's
// folder when a page asks, so an edit of the map reaches every page without a build. A picture with a smaller copy beside
// it (map2d.ts `copyName`) goes to the players as the copy alone. Read anew only when one of the files changed; a file broken by a hand edit leaves the last valid map on the table and is told to the GM.

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Issue } from '../shared/issue.ts';
import { playersMap, smallOf } from '../shared/map2d.ts';
import type { FloorPicture, ScenePage } from '../shared/map2d.ts';
import type { FileProblem } from '../shared/protocol.ts';
import { copiesIn, MAP_FILE, markOf as mark, readSceneMap } from './map2d.ts';
import type { KeptLooks, SceneMap } from './map2d.ts';
import type { WallMap } from './walls.ts';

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

/** The map as far as sight, the way and the floors go (server/walls.ts). */
export function wallsOf({ map: m, size, floors = [] }: ScenePage): WallMap {
  const stairs = [{ id: null, places: m.places }, ...(m.floors ?? [])]
    .flatMap((f) => f.places.flatMap((p) => (p.to ? [{ id: p.id, floor: f.id, at: p.at, to: p.to, ...(p.gm ? { gm: true as const } : {}) }] : [])));
  const lamps = [{ id: null, lamps: m.lamps }, ...(m.floors ?? [])].flatMap((f) => (f.lamps ?? []).map((l) => ({ floor: f.id, at: l.at, r: l.r })));
  return {
    walls: m.walls ?? [], w: size.w, h: size.h, step: m.grid.step, offset: m.grid.offset, ...(stairs.length > 0 ? { stairs } : {}), ...(m.pass ? { pass: true } : {}), ...(m.entry ? { entry: m.entry } : {}), ...(m.sight === undefined ? {} : { sight: m.sight, ...(m.dark ? { dark: m.dark } : {}) }),
    ...(lamps.length > 0 ? { lamps } : {}),
    ...(m.ground ? { ground: m.ground } : {}),
    ...(m.floors ? { floors: m.floors.map((f, i) => ({ id: f.id, y: f.y, walls: f.walls ?? [], view: { name: f.name, places: f.places, ...floors[i] } })) } : {}),
  };
}

export interface SceneData {
  /** The map as it is now, or the last valid one; null when the scene never had a valid one. `fresh`: the files have just been written. */
  read(fresh?: boolean): Promise<ScenePage | null>;
  /** The same for a player's page: nothing of the GM's own places, and a `rev` that does not tell they changed. */
  forPlayers(): Promise<ScenePage | null>;
  /**
   * The file of a picture or its copy by the name a page asks; null for any other file of the folder (the GM's notes lie
   * there). `v`: the mark in the address asked. A floor above is given by its whole address alone, the copy as well as the
   * picture, which a page learns only with the floor: the mark is made with `secret`, so nobody works it out.
   */
  picture(name: string, v: string | null): string | null;
  /** The pictures of the folder as they were read last (map2d.ts `lookAt`). */
  readonly looks: KeptLooks;
  /** The map file as a problem for the GM while the last valid map stands in for it. */
  problems(): FileProblem[];
}

const short = (...parts: Array<string | Uint8Array>): string => {
  const h = createHash('sha1');
  for (const p of parts) h.update(p).update('\0');
  return h.digest('hex').slice(0, 12);
};

/**
 * @param o.secret what only this server knows, for the addresses of the floors' pictures
 * @param o.changed called when the file breaks or is whole again; `o.fresh` with the map after every reading of a changed one,
 *   and whether what the players get of it is another now
 */
export function openSceneData(o: { dir: string; id: string; secret: string; log(line: string): void; changed?(): void; fresh?(page: ScenePage, players: boolean): void }): SceneData {
  const looks: KeptLooks = new Map();
  let seen = '';
  let good: ScenePage | null = null;
  /** The files of the pictures and of their copies, one for one; the map's own first. */
  let files: { images: string[]; copies: SceneMap['copies'] } = { images: [], copies: [] };
  let players: ScenePage | null = null;
  let issues: Issue[] = [];
  let reading: Promise<void> | null = null;

  const filesOf = ({ map, copies }: SceneMap): typeof files => ({ images: [map.image, ...(map.floors ?? []).map((f) => f.image)], copies });
  const marksWith = async ({ images, copies }: typeof files): Promise<{ all: string; images: string[]; copies: string[] }> => {
    // a copy laid beside its picture, or taken away, is a change of the map though no file it was read from is another
    const beside = await copiesIn(o.dir);
    const [map, meta, ...pictures] = await Promise.all([MAP_FILE, META_FILE, ...images, ...copies].map((name) => (name === null ? '' : mark(path.join(o.dir, name)))));
    return { all: [map, meta, ...pictures, ...beside].join('|'), images: pictures.slice(0, images.length), copies: pictures.slice(images.length) };
  };

  const refresh = async (): Promise<void> => {
    // the marks are taken before the reading: a file replaced while it is read has another mark at the next ask
    let marks = await marksWith(files);
    if (good !== null && marks.all === seen) return;
    let read = await readSceneMap(o.dir, looks);
    let of = files;
    if (read.ok && JSON.stringify(filesOf(read.value)) !== JSON.stringify(files)) {
      of = filesOf(read.value);
      marks = await marksWith(of);
      read = await readSceneMap(o.dir, looks);
      // a copy that came or went between the two readings: both are read as one state at the next ask
      if (read.ok && JSON.stringify(filesOf(read.value)) !== JSON.stringify(of)) {
        of = filesOf(read.value);
        marks = { ...await marksWith(of), all: '' };
      }
    }
    const was = issues.length > 0;
    if (read.ok) {
      const { map: value, height, picture, floors } = read.value;
      const title = await readSceneMeta(o.dir);
      const marked = marks.images.map((m) => short(m));
      const small = marks.copies.map((m) => short(m));
      const revOf = (m: unknown, seenAs: string[]): string => short(JSON.stringify(m), JSON.stringify(title), ...seenAs);
      // the mark of the file in the address: a picture changed under the same name is not taken from a browser's cache
      const address = (image: string, i: number, look: string): string => `${PICTURE_PATH}${encodeURIComponent(image)}?v=${i === 0 ? look : short(o.secret, look)}`;
      const pictureAt = (image: string, i: number): Pick<FloorPicture, 'image' | 'small'> => {
        const copy = of.copies[i];
        return { image: address(image, i, marked[i]), ...(copy ? { small: address(copy, i, small[i]) } : {}) };
      };
      good = {
        id: o.id,
        // without the copies: the GM's page shows the pictures themselves and need not start anew for one it has just made
        rev: revOf(value, marked),
        map: value,
        size: { w: value.width, h: height },
        picture,
        ...pictureAt(value.image, 0),
        ...(value.floors ? { floors: value.floors.map((f, i) => ({ ...pictureAt(f.image, i + 1), picture: floors[i] })) } : {}),
        meta: title,
      };
      const open = playersMap(value);
      const { floors: _, small: _s, ...ground } = good;
      const told = players?.rev;
      players = { ...ground, image: smallOf(good), map: open, rev: revOf(open, [marked[0], ...(of.copies[0] ? [small[0]] : [])]) };
      files = of;
      issues = [];
      seen = marks.all;
      o.fresh?.(good, players.rev !== told);
    } else {
      // read again at the next ask: the file may only have been held for a moment
      seen = '';
      issues = read.issues;
      if (!was) o.log(`Карта сцены «${o.id}» не читается, на столе остаётся прежняя: ${issues[0]?.msg ?? ''}`);
    }
    if (was !== issues.length > 0) o.changed?.();
  };

  const api: SceneData = {
    looks,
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
    picture(name, v) {
      if (good === null) return null;
      const asked = `${PICTURE_PATH}${encodeURIComponent(name)}?v=${v}`;
      const given = name === good.map.image || asked === good.small || (good.floors ?? []).some((f) => f.image === asked || f.small === asked);
      return given ? path.join(o.dir, name) : null;
    },
    problems: () => (issues.length === 0 ? [] : [{
      file: `scenes/${o.id}/${MAP_FILE}`, kind: 'schema', level: 'error', issues, at: Date.now(), entity: null,
      serving: good ? 'last-good' : 'nothing', pending: false, actions: [],
    }]),
  };
  return api;
}
