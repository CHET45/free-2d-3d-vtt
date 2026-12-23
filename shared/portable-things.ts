// The things for «Созидание» in the character file: the catalog of the campaign for a character who has the technique
// and the player's own things, in a short shape a player's AI can write, read through the same checks as a library
// file. A thing is a GLB model (`model`, `height`, `yaw`): the model gives only the look; `collide`, the hidden parts
// that stop figurines, the workshop measures from the model. The GM's members of a catalog item (`dc`, `defects`,
// solidity and the like) are never in the file.

import { isPlainObject } from './checkers.ts';
import { isId } from './ids.ts';
import type { Issue } from './issue.ts';
import { LIMITS } from './limits.ts';
import type { AssetId, Id, LibraryItem, ShapePart, ShapeSpec, Vec3 } from './model.ts';
import { CATALOG_PREFIX, KINDS } from './objects/traits/jjk/construct.ts';
import { libraryItemFile } from './validate.ts';

export interface PortableThing {
  id: Id;
  name: string;
  /** One of KINDS of shared/objects/traits/jjk/construct.ts: the heading it gets in the catalog. */
  kind: string;
  note: string;
  /** The GLB in media/ of the archive; a new thing of the workshop has none yet and does not save. */
  model?: AssetId;
  /** Metres the model stands tall. */
  height?: number;
  yaw?: 0 | 90 | 180 | 270;
  /** The hidden parts that stop figurines, as `collide` of a model shape (shared/model.ts); absent: the stand-in column. */
  collide?: ShapePart[];
  hp: number;
  tough: number;
  /** Complexity I–V, which is also its price in cursed energy. */
  tier: number;
}

/** The catalog of the campaign and the player's own things together. */
export const THINGS_MAX = 200;
export const THING_TIERS: readonly [number, number] = [1, 5];
/** The names of the tiers I–V, by tier - 1. */
export const THING_TIER_NAMES: readonly string[] = ['I Простое', 'II Составное', 'III Сложное', 'IV Продвинутое', 'V Военное'];
/** The colour of the stand-in box a model shows while it loads, and of its collision box (never drawn). */
const STAND_IN = '#8a8a8a';
const KEYS = ['id', 'name', 'kind', 'note', 'model', 'height', 'yaw', 'collide', 'hp', 'tough', 'tier'];
const GM_KEYS = ['dc', 'defects'];
/** Where a library file reader's issue lands in the player's shape. */
const PATHS: Record<string, string> = {
  '/name': '/name', '/note': '/note', '/hp': '/hp', '/tough': '/tough', '/cost': '/tier',
  '/body/shape/height': '/height', '/body/shape/yaw': '/yaw', '/body/shape/asset': '/model',
};
const COLLIDE_PATH = '/body/shape/collide';
/** The words for an archive of the time when a thing could be a figure of simple parts. */
export const FIGURE_REFUSED = 'вещь из простых фигур больше не принимается: вещи Созидания теперь только модели GLB. '
  + 'Возьмите у ведущего свежий файл персонажа';

/**
 * The collision box of a model as the table shows it (engine/table/figure/model.ts): the model's box centred on the
 * origin in x and z, its bottom at 0, scaled so that it stands `height` tall, turned by `yaw` (a quarter turn swaps width
 * and depth). `size`: the model's box at any one scale (only the proportions count). Millimetres, width and depth
 * rounded up. null for a model with no height.
 */
export function measuredCollide(size: readonly [number, number, number], height: number, yaw: number): ShapePart[] | null {
  if (!(size[1] > 0) || !(height > 0) || !size.every(Number.isFinite)) return null;
  const k = height / size[1];
  const fit = (v: number) => Math.min(LIMITS.shapeSize, Math.max(0.01, Math.ceil(v * k * 1000 - 1e-6) / 1000));
  const quarter = yaw === 90 || yaw === 270;
  const w = fit(quarter ? size[2] : size[0]);
  const d = fit(quarter ? size[0] : size[2]);
  const box: Vec3 = [w, Math.min(LIMITS.shapeSize, Math.max(0.01, Math.round(height * 1000) / 1000)), d];
  return [{ kind: 'box', size: box, at: [0, 0, 0], color: STAND_IN }];
}

/**
 * Collision parts grown or shrunk about the middle of the base by `k`: every length (`at`, `size`, `r`, `h`, `top`), to
 * the millimetre, never thinner than 1 cm nor past the limit of a shape; turns and colours stay.
 */
export function scaledParts(parts: readonly ShapePart[], k: number): ShapePart[] {
  const mm = (v: number) => Math.round(v * k * 1000) / 1000 + 0;
  const len = (v: number) => Math.min(LIMITS.shapeSize, Math.max(0.01, mm(v)));
  const at = (p: Vec3): Vec3 => [p[0], p[1], p[2]].map((v) => Math.min(LIMITS.shapeSize, Math.max(-LIMITS.shapeSize, mm(v)))) as Vec3;
  return parts.map((p): ShapePart => {
    if (p.kind === 'box') return { ...p, size: [len(p.size[0]), len(p.size[1]), len(p.size[2])], at: at(p.at) };
    if (p.kind === 'cyl') {
      return { ...p, r: len(p.r), h: len(p.h), ...(p.top === undefined ? {} : { top: Math.min(LIMITS.shapeSize, mm(p.top)) }), at: at(p.at) };
    }
    return { ...p, r: len(p.r), at: at(p.at) };
  });
}

/** The library item a thing becomes in the campaign, without the GM's members. */
export function thingItem(thing: PortableThing): LibraryItem {
  const shape: ShapeSpec = {
    kind: 'model', asset: thing.model ?? ('' as AssetId), yaw: thing.yaw ?? 0, height: thing.height ?? 1, color: STAND_IN,
    ...(thing.collide === undefined ? {} : { collide: structuredClone(thing.collide) }),
  };
  return {
    id: thing.id, group: CATALOG_PREFIX + thing.kind, name: thing.name, note: thing.note,
    body: { kind: 'shape', shape },
    hp: thing.hp, tough: thing.tough, solid: true, walk: false, shatter: thing.hp > 0, hidden: false, aura: null, rounds: null,
    cost: thing.tier,
  };
}

/** The thing a library item is in the file, or null for an item that is no GLB thing of «Созидание» of tier I–V. */
export function thingOf(item: LibraryItem): PortableThing | null {
  const shape = item.body.kind === 'shape' ? item.body.shape : null;
  const kind = item.group.startsWith(CATALOG_PREFIX) ? item.group.slice(CATALOG_PREFIX.length) : '';
  if (shape === null || shape.kind !== 'model' || !KINDS.includes(kind) || item.cost === undefined) return null;
  if (item.cost < THING_TIERS[0] || item.cost > THING_TIERS[1]) return null;
  return {
    id: item.id, name: item.name, kind, note: item.note,
    model: shape.asset, height: shape.height, yaw: shape.yaw as NonNullable<PortableThing['yaw']>,
    ...(shape.collide === undefined ? {} : { collide: structuredClone(shape.collide) }),
    hp: item.hp, tough: item.tough, tier: item.cost,
  };
}

function readThing(raw: unknown, path: string, out: Issue[]): PortableThing | null {
  const fail = (at: string, code: Issue['code'], msg: string) => { out.push({ path: path + at, code, msg, level: 'error' }); };
  if (!isPlainObject(raw)) {
    fail('', 'type', 'ожидался объект вещи');
    return null;
  }
  const errorCount = () => out.filter((i) => i.level === 'error').length;
  const errors = errorCount();
  if (raw.shape !== undefined) {
    fail('/shape', 'format', FIGURE_REFUSED);
    return null;
  }
  for (const key of Object.keys(raw)) {
    if (GM_KEYS.includes(key)) fail('/' + key, 'unknown-key', 'это поле ставит ведущий при проверке, в файле игрока его быть не может');
    else if (!KEYS.includes(key)) out.push({ path: path + '/' + key, code: 'unknown-key', msg: 'неизвестное поле пропущено', level: 'warn' });
  }
  if (!isId(raw.id)) fail('/id', 'format', 'недопустимый id: латинские строчные буквы, цифры и дефис');
  if (typeof raw.kind !== 'string' || !KINDS.includes(raw.kind)) fail('/kind', 'enum', 'вид вещи — одно из: ' + KINDS.join(', '));
  const tier = raw.tier;
  if (typeof tier !== 'number' || !Number.isInteger(tier) || tier < THING_TIERS[0] || tier > THING_TIERS[1]) {
    fail('/tier', 'range', 'ступень сложности — целое число от 1 (I) до 5 (V)');
  }
  if (typeof raw.model !== 'string' || !raw.model.endsWith('.glb')) fail('/model', 'format', 'модель вещи — файл GLB из папки media');
  if (errorCount() > errors) return null;

  const thing = {
    id: raw.id, name: raw.name, kind: raw.kind, note: raw.note ?? '', model: raw.model, height: raw.height, yaw: raw.yaw ?? 0,
    ...(raw.collide === undefined ? {} : { collide: raw.collide }),
    hp: raw.hp ?? 0, tough: raw.tough ?? 0, tier,
  } as PortableThing;
  const scratch: Issue[] = [];
  const { id: _id, ...item } = thingItem(thing);
  const read = libraryItemFile(item, thing.id, scratch);
  for (const issue of scratch) {
    const at = issue.path.startsWith(COLLIDE_PATH) ? '/collide' + issue.path.slice(COLLIDE_PATH.length) : PATHS[issue.path] ?? '';
    if (issue.level === 'error' || at !== '') out.push({ ...issue, path: path + at });
  }
  if (read === undefined || scratch.some((i) => i.level === 'error')) return null;
  const shape = read.body.kind === 'shape' && read.body.shape.kind === 'model' ? read.body.shape : null;
  if (shape?.collide !== undefined) thing.collide = shape.collide;
  return thing;
}

export function readPortableThings(raw: unknown, out: Issue[]): PortableThing[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    out.push({ path: '/things', code: 'type', level: 'error', msg: 'ожидался список вещей' });
    return [];
  }
  if (raw.length > THINGS_MAX) {
    out.push({ path: '/things', code: 'count', level: 'error', msg: 'вещей для Созидания в одном файле не больше ' + THINGS_MAX });
    return [];
  }
  // an archive of the time of figures has them by the dozen: one refusal for all of them
  const figures = raw.flatMap((entry, i) => (isPlainObject(entry) && entry.shape !== undefined ? [i] : []));
  if (figures.length > 1) {
    out.push({ path: '/things/' + figures[0] + '/shape', code: 'format', level: 'error',
      msg: `вещей из простых фигур в файле: ${figures.length}. Такие вещи больше не принимаются: вещи Созидания теперь только модели GLB. `
        + 'Возьмите у ведущего свежий файл персонажа' });
    return [];
  }
  const things: PortableThing[] = [];
  const ids = new Set<Id>();
  raw.forEach((entry, i) => {
    const thing = readThing(entry, '/things/' + i, out);
    if (thing === null) return;
    if (ids.has(thing.id)) {
      out.push({ path: '/things/' + i + '/id', code: 'id', level: 'error', msg: 'id вещи встречается дважды' });
      return;
    }
    ids.add(thing.id);
    things.push(thing);
  });
  return things;
}
