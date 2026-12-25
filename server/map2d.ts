// The map of a 2D scene read off its folder: map.json through shared/map2d.ts and the size of its picture, for the
// layout tool (server/place.ts), the checks and the server.

import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Issue, Result } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import { heightRefusal, mapHeight, placesOutside, readMap2d, sameShape, wholeCopy } from '../shared/map2d.ts';
import type { Map2d } from '../shared/map2d.ts';
import { sniffImage, type ImageInfo } from '../shared/sniff.ts';
import { decodeJsonText } from '../shared/validate.ts';
import { readCapped } from './store/atomic.ts';

/** map.json at most, bytes. */
export const MAP_BYTES = 512_000;
/** The map picture is read only for its size: its header, or the whole of a large picture at most. */
export const MAP_PICTURE_BYTES = 64_000_000;
export const MAP_SIDE = 65_535;

/** A map of more points than this is heavy for a phone: the page unpacks the picture whole, 4 bytes a point. */
const HEAVY_POINTS = LIMITS.imageSide.gm ** 2;

const COPY_RE = /^small-[0-9a-f]{8}\.(?:webp|png)$/;
/**
 * The file of the smaller copy of a large picture, beside it in the folder of the scene; `hash`: the sha256 of the picture. By this
 * name it goes with what the picture holds: another picture under the old name does not take it, an earlier one that comes back does.
 */
export const copyName = (hash: string, ext: string): string => `small-${hash.slice(0, 8)}.${ext}`;

/** The smaller copies that lie in the folder of a scene, whatever picture they are of. */
export const copiesIn = async (sceneDir: string): Promise<string[]> => (await readdir(sceneDir).catch(() => [])).filter((name) => COPY_RE.test(name)).sort();

export const MAP_FILE = 'map.json';

/** A file as it is now, by its size and the moment it was written; '-': there is none. */
export const markOf = async (file: string): Promise<string> => {
  try {
    const s = await stat(file);
    return `${s.size}:${s.mtimeMs}`;
  } catch {
    return '-';
  }
};

type Look = { ok: true; tag: string; info: Result<ImageInfo> } | { ok: false; busy?: string };
/** What the pictures of a scene were found to be, by their files: a picture of many megabytes is read again only when it is another. */
export type KeptLooks = Map<string, { mark: string; look: Look }>;

/** The sha256 of a picture and what its header says. */
export async function lookAt(file: string, kept?: KeptLooks): Promise<Look> {
  // taken before the reading: a file replaced while it is read has another mark at the next look
  const mark = kept ? await markOf(file) : '';
  const was = kept?.get(file);
  if (was?.mark === mark) return was.look;
  const read = await readCapped(file, MAP_PICTURE_BYTES);
  kept?.delete(file);
  if (read.state !== 'ok') return { ok: false, ...(read.state === 'busy' ? { busy: read.error } : {}) };
  const look: Look = { ok: true, tag: read.tag, info: sniffImage(read.bytes, MAP_SIDE) };
  kept?.set(file, { mark, look });
  return look;
}

/** Whether `copy` is the whole of the picture `of`. A photo lies in its file as the camera held it, and a browser draws it (and its copy) upright. */
export const copyFits = (of: ImageInfo, copy: ImageInfo): boolean => Math.max(copy.w, copy.h) <= LIMITS.imageSide.gm
  && (wholeCopy(of, copy) || (of.ext === 'jpg' && wholeCopy({ w: of.h, h: of.w }, copy)));

export interface SceneMap {
  map: Map2d;
  /** Metres: the width times the picture's proportions. */
  height: number;
  picture: { w: number; h: number };
  /** The pictures of the floors above, as `map.floors` has them. */
  floors: Array<{ w: number; h: number }>;
  /** The files of the smaller copies the players get in their place, the map's own first, then the floors'; null: there is none. */
  copies: Array<string | null>;
}

export type SceneMapRead = { ok: true; value: SceneMap } | { ok: false; missing?: true; issues: Issue[] };

const fail = (msg: string, p = ''): SceneMapRead => ({ ok: false, issues: [{ path: p, code: 'invariant', msg, level: 'error' }] });

type PictureRead = { ok: true; w: number; h: number; copy: string | null } | { ok: false; msg: string };

/** The size of a picture of the scene's folder and its copy among `copies`, or why it cannot be a map. */
export async function mapPicture(sceneDir: string, image: string, copies: readonly string[] = [], kept?: KeptLooks): Promise<PictureRead> {
  const pic = await lookAt(path.join(sceneDir, image), kept);
  if (!pic.ok) return { ok: false, msg: `картинка карты ${image} не прочитана${pic.busy === undefined ? '' : `: ${pic.busy}`}` };
  if (!pic.info.ok) return { ok: false, msg: `картинка карты ${image}: ${pic.info.issues[0]?.msg ?? 'не читается'}` };
  const of = pic.info.value;
  let copy: string | null = null;
  // one that does not open, is no smaller or is of another picture is left alone, and a damaged one of the other type hides no good one
  for (const name of copies.filter((n) => n.startsWith(copyName(pic.tag, '')))) {
    if (copy !== null) break;
    const less = await lookAt(path.join(sceneDir, name), kept);
    if (less.ok && less.info.ok && copyFits(of, less.info.value)) copy = name;
  }
  return { ok: true, w: of.w, h: of.h, copy };
}

/** map.json of a scene folder and its picture; `missing`: the folder has no map.json (not a 2D scene). `kept`: the pictures it has read before. */
export async function readSceneMap(sceneDir: string, kept?: KeptLooks): Promise<SceneMapRead> {
  const r = await readCapped(path.join(sceneDir, MAP_FILE), MAP_BYTES);
  if (r.state === 'missing') return { ok: false, missing: true, issues: [{ path: '', code: 'missing', msg: 'у сцены нет map.json', level: 'error' }] };
  if (r.state !== 'ok') return fail(r.state === 'busy' ? `map.json не прочитать: ${r.error}` : 'map.json слишком большой');
  const decoded = decodeJsonText(r.bytes, MAP_BYTES);
  if (!decoded.ok) return fail(`map.json не читается: ${decoded.issues[0]?.msg ?? 'не JSON'}`);
  const read = readMap2d(decoded.value);
  if (!read.ok) return { ok: false, issues: read.issues.map((i) => ({ ...i, msg: `map.json: ${i.msg}` })) };
  const { image, width } = read.value;
  const copies = await copiesIn(sceneDir);
  const pic = await mapPicture(sceneDir, image, copies, kept);
  if (!pic.ok) return fail(pic.msg, '/image');
  const { w, h } = pic;
  const height = mapHeight(width, w, h);
  const tall = heightRefusal(width, height);
  if (tall) return fail(`map.json: ${tall}`, '/width');
  const floors: SceneMap['floors'] = [];
  const taken: SceneMap['copies'] = [pic.copy];
  for (const [i, f] of (read.value.floors ?? []).entries()) {
    const own = await mapPicture(sceneDir, f.image, copies, kept);
    if (!own.ok) return fail(`этаж «${f.name}»: ${own.msg}`, `/floors/${i}/image`);
    if (!sameShape(pic, own)) return fail(shapeRefusal(f.name), `/floors/${i}/image`);
    floors.push({ w: own.w, h: own.h });
    taken.push(own.copy);
  }
  return { ok: true, value: { map: read.value, height, picture: { w, h }, floors, copies: taken } };
}

/** Why the picture of a floor is not laid over the map. */
export const shapeRefusal = (name: string): string => `картинка этажа «${name}» других пропорций, чем картинка первого: этажи лежат друг над другом, край в край`;

/**
 * The check of `campaign.mjs check` for the map of a 2D scene: map.json and its picture as the server reads them, and
 * the places past the edge of the map and a picture too large for a phone without a smaller copy. Null for a folder without map.json.
 */
export async function checkSceneMap(sceneDir: string): Promise<{ file: string; issues: Issue[] } | null> {
  const file = path.join(sceneDir, MAP_FILE);
  const r = await readSceneMap(sceneDir);
  if (!r.ok) return r.missing ? null : { file, issues: r.issues };
  const { map, height, picture, floors, copies } = r.value;
  const heavy = [picture, ...floors].flatMap(({ w, h }, i): Issue[] => (w * h > HEAVY_POINTS && copies[i] === null
    ? [{ path: i === 0 ? '/image' : `/floors/${i - 1}/image`, code: 'size', level: 'warn', msg: `картинка карты ${w} × ${h} займёт в браузере около ${Math.round((w * h * 4) / 1e6)} МБ, на телефоне вкладка может закрыться; замените её той же картинкой в «Настроить карту»: игроки получат уменьшенную копию` }]
    : []));
  return { file, issues: [...heavy, ...placesOutside(map, height)] };
}
