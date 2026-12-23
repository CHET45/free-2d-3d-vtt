// The map of a 2D scene read off its folder: map.json through shared/map2d.ts and the size of its picture, for the
// layout tool (server/place.ts), the checks and the server.

import path from 'node:path';
import type { Issue } from '../shared/issue.ts';
import { heightRefusal, mapHeight, placesOutside, readMap2d, sameShape } from '../shared/map2d.ts';
import type { Map2d } from '../shared/map2d.ts';
import { sniffImage } from '../shared/sniff.ts';
import { decodeJsonText } from '../shared/validate.ts';
import { readCapped } from './store/atomic.ts';

/** map.json at most, bytes. */
export const MAP_BYTES = 512_000;
/** The map picture is read only for its size: its header, or the whole of a large picture at most. */
const MAP_PICTURE_BYTES = 64_000_000;
const MAP_SIDE = 65_535;

/** A map of more points than this is heavy for a phone: the page unpacks the picture whole, 4 bytes a point. */
const HEAVY_POINTS = 4096 * 4096;

export const MAP_FILE = 'map.json';

export interface SceneMap {
  map: Map2d;
  /** Metres: the width times the picture's proportions. */
  height: number;
  picture: { w: number; h: number };
  /** The pictures of the floors above, as `map.floors` has them. */
  floors: Array<{ w: number; h: number }>;
}

export type SceneMapRead = { ok: true; value: SceneMap } | { ok: false; missing?: true; issues: Issue[] };

const fail = (msg: string, p = ''): SceneMapRead => ({ ok: false, issues: [{ path: p, code: 'invariant', msg, level: 'error' }] });

/** The size of a picture of the scene's folder, or why it cannot be a map. */
export async function mapPicture(sceneDir: string, image: string): Promise<{ ok: true; w: number; h: number } | { ok: false; msg: string }> {
  const pic = await readCapped(path.join(sceneDir, image), MAP_PICTURE_BYTES);
  if (pic.state !== 'ok') return { ok: false, msg: `картинка карты ${image} не прочитана${pic.state === 'busy' ? `: ${pic.error}` : ''}` };
  const info = sniffImage(pic.bytes, MAP_SIDE);
  return info.ok ? { ok: true, w: info.value.w, h: info.value.h } : { ok: false, msg: `картинка карты ${image}: ${info.issues[0]?.msg ?? 'не читается'}` };
}

/** map.json of a scene folder and its picture; `missing`: the folder has no map.json (not a 2D scene). */
export async function readSceneMap(sceneDir: string): Promise<SceneMapRead> {
  const r = await readCapped(path.join(sceneDir, MAP_FILE), MAP_BYTES);
  if (r.state === 'missing') return { ok: false, missing: true, issues: [{ path: '', code: 'missing', msg: 'у сцены нет map.json', level: 'error' }] };
  if (r.state !== 'ok') return fail(r.state === 'busy' ? `map.json не прочитать: ${r.error}` : 'map.json слишком большой');
  const decoded = decodeJsonText(r.bytes, MAP_BYTES);
  if (!decoded.ok) return fail(`map.json не читается: ${decoded.issues[0]?.msg ?? 'не JSON'}`);
  const read = readMap2d(decoded.value);
  if (!read.ok) return { ok: false, issues: read.issues.map((i) => ({ ...i, msg: `map.json: ${i.msg}` })) };
  const { image, width } = read.value;
  const pic = await mapPicture(sceneDir, image);
  if (!pic.ok) return fail(pic.msg, '/image');
  const { w, h } = pic;
  const height = mapHeight(width, w, h);
  const tall = heightRefusal(width, height);
  if (tall) return fail(`map.json: ${tall}`, '/width');
  const floors: SceneMap['floors'] = [];
  for (const [i, f] of (read.value.floors ?? []).entries()) {
    const own = await mapPicture(sceneDir, f.image);
    if (!own.ok) return fail(`этаж «${f.name}»: ${own.msg}`, `/floors/${i}/image`);
    if (!sameShape(pic, own)) return fail(shapeRefusal(f.name), `/floors/${i}/image`);
    floors.push({ w: own.w, h: own.h });
  }
  return { ok: true, value: { map: read.value, height, picture: { w, h }, floors } };
}

/** Why the picture of a floor is not laid over the map. */
export const shapeRefusal = (name: string): string => `картинка этажа «${name}» других пропорций, чем картинка первого: этажи лежат друг над другом, край в край`;

/**
 * The check of `campaign.mjs check` for the map of a 2D scene: map.json and its picture as the server reads them, and
 * the places past the edge of the map and a picture too large for a phone. Null for a folder without map.json.
 */
export async function checkSceneMap(sceneDir: string): Promise<{ file: string; issues: Issue[] } | null> {
  const file = path.join(sceneDir, MAP_FILE);
  const r = await readSceneMap(sceneDir);
  if (!r.ok) return r.missing ? null : { file, issues: r.issues };
  const { map, height, picture, floors } = r.value;
  const heavy = [picture, ...floors].flatMap(({ w, h }, i): Issue[] => (w * h > HEAVY_POINTS
    ? [{ path: i === 0 ? '/image' : `/floors/${i - 1}/image`, code: 'size', level: 'warn', msg: `картинка карты ${w} × ${h} займёт в браузере около ${Math.round((w * h * 4) / 1e6)} МБ, на телефоне вкладка может закрыться; уменьшите её до 4096 точек по большей стороне` }]
    : []));
  return { file, issues: [...heavy, ...placesOutside(map, height)] };
}
