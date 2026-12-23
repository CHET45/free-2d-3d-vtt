// How a character stands on the scene: the look, the parts an assembled figure is made of, and their rules.
// Pure: no three.js, no DOM, never throws.

import { asAssetId, asColor, isPlainObject } from './checkers.ts';
import { assetKind, isAssetId, textTag } from './ids.ts';
import type { Issue, IssueCode } from './issue.ts';
import { LIMITS } from './limits.ts';
import type { AssetId } from './model.ts';
import { isRigId } from './rig.ts';
import { mulberry32 } from './rng.ts';
import { t } from './i18n.ts';

/** Height of a figurine at Look.scale = 1, metres. */
export const HUMAN_HEIGHT = 1.7;
/** The accent of the engine. */
export const DEFAULT_COLOR = '#c8644a';
/** Extras one figure wears at most. */
export const MAX_EXTRAS = 3;

export type LookKind = 'figure' | 'standee' | 'model' | 'rig';
export type ModelYaw = 0 | 90 | 180 | 270;
export type StandeeFrame = 'auto' | 'card' | 'cutout';

export interface StandeeSpec {
  /** 'auto': 'cutout' when at least 8 % of the picture is transparent, else 'card'. */
  frame: StandeeFrame;
  /** The point of the picture kept in view when a card crops it: 0..1 from the left and from the top. */
  focus: [number, number];
}

export interface Look {
  kind: LookKind;
  /** '#rrggbb', lower case: base disc, selection ring, plate accent, standee border, distance read-out. */
  color: string;
  /** Height of any kind = HUMAN_HEIGHT x scale. Range LIMITS.scale; a player may set LIMITS.scalePlayer. */
  scale: number;
  /** Assembled figure; kept when another kind is chosen. null with kind 'figure': defaultFigure(color). */
  figure: FigureSpec | null;
  /** Standee picture; null falls back to the character's portrait, then to a monogram card. */
  image: AssetId | null;
  /** GLB file. */
  model: AssetId | null;
  /** Framing of the standee picture; null means { frame: 'auto', focus: [0.5, 0.25] }. */
  standee: StandeeSpec | null;
  /** Degrees about +Y added to the model so that its front looks along +Z. */
  modelYaw: ModelYaw;
  /**
   * The rig the scene offers under this id (`@scene/rig/index.ts`): an animated figurine the scene makes in code. Kept
   * when another kind is chosen, as the model is. Absent: none named.
   */
  rig?: string;
}

export type ColorKey = 'skin' | 'hair' | 'top' | 'bottom' | 'accent';
export type FigureSlot =
  | 'build' | 'head' | 'face' | 'hair' | 'headwear' | 'facewear' | 'top' | 'bottom' | 'back' | 'held' | 'offhand';
/** Keys of the catalogue: `offhand` uses the `held` list, extras have their own. */
export type CatalogKey = Exclude<FigureSlot, 'offhand'> | 'extra';

export interface PartInfo {
  id: string;
  /** Russian label for the editor. */
  name: string;
  /** Preferred by randomFigure(seed, 'creature') and skipped by 'person'. */
  creature?: true;
}

/** Freezes every level, so no caller can change a shared table in place; the type stays as it was written. */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const inner of Object.values(value)) frozen(inner);
    Object.freeze(value);
  }
  return value;
}

/** The only place where a part id and its label are declared. The first entry of a slot is its default. */
export const FIGURE_CATALOG = frozen({
  build: [
    { id: 'medium', name: t('Обычное') },
    { id: 'slim', name: t('Стройное') },
    { id: 'athletic', name: t('Спортивное') },
    { id: 'heavy', name: t('Крупное') },
    { id: 'petite', name: t('Миниатюрное') },
    { id: 'hulking', name: t('Громила'), creature: true },
  ],
  head: [
    { id: 'round', name: t('Круглая') },
    { id: 'oval', name: t('Овальная') },
    { id: 'angular', name: t('Угловатая') },
  ],
  face: [
    { id: 'dots', name: t('Точки') },
    { id: 'calm', name: t('Спокойное') },
    { id: 'wide', name: t('Большие глаза') },
    { id: 'none', name: t('Без лица'), creature: true },
    { id: 'one', name: t('Один глаз'), creature: true },
  ],
  hair: [
    { id: 'short', name: t('Короткие') },
    { id: 'none', name: t('Без волос') },
    { id: 'spiky', name: t('Шипы') },
    { id: 'bob', name: t('Каре') },
    { id: 'long', name: t('Длинные') },
    { id: 'ponytail', name: t('Хвост') },
    { id: 'bun', name: t('Пучок') },
  ],
  headwear: [
    { id: 'none', name: t('Нет') },
    { id: 'cap', name: t('Кепка') },
    { id: 'hood', name: t('Капюшон') },
    { id: 'horns', name: t('Рога'), creature: true },
  ],
  facewear: [
    { id: 'none', name: t('Нет') },
    { id: 'glasses', name: t('Очки') },
    { id: 'blindfold', name: t('Повязка на глаза') },
    { id: 'mask', name: t('Маска') },
  ],
  top: [
    { id: 'tshirt', name: t('Футболка') },
    { id: 'uniform', name: t('Форма с воротником') },
    { id: 'jacket', name: t('Куртка') },
    { id: 'coat', name: t('Пальто') },
    { id: 'robe', name: t('Роба') },
    { id: 'armor', name: t('Доспех') },
  ],
  bottom: [
    { id: 'trousers', name: t('Брюки') },
    { id: 'wide', name: t('Широкие штаны') },
    { id: 'shorts', name: t('Шорты') },
    { id: 'skirt', name: t('Юбка') },
  ],
  back: [
    { id: 'none', name: t('Нет') },
    { id: 'cape', name: t('Плащ') },
    { id: 'backpack', name: t('Рюкзак') },
  ],
  held: [
    { id: 'none', name: t('Пусто') },
    { id: 'sword', name: t('Меч') },
    { id: 'katana', name: t('Катана') },
    { id: 'spear', name: t('Копьё') },
    { id: 'staff', name: t('Посох') },
    { id: 'shield', name: t('Щит') },
    { id: 'orb', name: t('Сфера') },
  ],
  extra: [
    { id: 'scarf', name: t('Шарф') },
    { id: 'tail', name: t('Звериный хвост'), creature: true },
  ],
} as const satisfies Record<CatalogKey, readonly PartInfo[]>);

export type PartId<K extends CatalogKey> = (typeof FIGURE_CATALOG)[K][number]['id'];

export interface FigureSpec {
  build: PartId<'build'>;
  head: PartId<'head'>;
  face: PartId<'face'>;
  hair: PartId<'hair'>;
  headwear: PartId<'headwear'>;
  facewear: PartId<'facewear'>;
  top: PartId<'top'>;
  bottom: PartId<'bottom'>;
  back: PartId<'back'>;
  /** Right hand. */
  held: PartId<'held'>;
  /** Left hand. */
  offhand: PartId<'held'>;
  /** Unique, at most MAX_EXTRAS, the oldest first; drawn in catalogue order. */
  extras: PartId<'extra'>[];
  /** '#rrggbb' each. */
  colors: Record<ColorKey, string>;
}

export const SLOT_NAMES: Readonly<Record<FigureSlot | 'extras', string>> = frozen({
  build: t('Сложение'),
  head: t('Голова'),
  face: t('Лицо'),
  hair: t('Причёска'),
  headwear: t('Головной убор'),
  facewear: t('На лице'),
  top: t('Верх'),
  bottom: t('Низ'),
  back: t('На спине'),
  held: t('В правой руке'),
  offhand: t('В левой руке'),
  extras: t('Дополнительно'),
});

const NATURAL_SKIN = ['#f6d7c3', '#eec1a2', '#d9a37e', '#b97c56', '#8d5a3b', '#5c3a26'];
const UNNATURAL_SKIN = ['#9aa3ad', '#b9d4e8', '#c9b6e6', '#c2524a', '#7fae6e', '#3a3d45'];
const HAIR_SWATCHES = ['#1b1b1f', '#3b2a20', '#6b4a2f', '#a8743c', '#d9b36a', '#f1e6c8', '#f2f2f2', '#9aa3ad', '#c2413a', '#e58ab0', '#4f7fd1', '#3f9c7c'];
const CLOTH_SWATCHES = ['#1f2430', '#39404d', '#6b7280', '#e7e3da', '#7a2e2e', '#c8644a', '#d9a441', '#3f7d4e', '#2f6f8f', '#3b4c9b', '#6d4a9c', '#b0567c'];

/** The editor also has a free colour picker; the swatches are the quick choices and what random figures wear. */
export const COLOR_KEYS: ReadonlyArray<{ id: ColorKey; name: string; swatches: readonly string[] }> = frozen([
  { id: 'skin', name: t('Кожа'), swatches: [...NATURAL_SKIN, ...UNNATURAL_SKIN] },
  { id: 'hair', name: t('Волосы'), swatches: [...HAIR_SWATCHES] },
  { id: 'top', name: t('Верх'), swatches: [...CLOTH_SWATCHES] },
  { id: 'bottom', name: t('Низ'), swatches: [...CLOTH_SWATCHES] },
  { id: 'accent', name: t('Акцент'), swatches: [...CLOTH_SWATCHES] },
]);

const KINDS: readonly LookKind[] = ['figure', 'standee', 'model', 'rig'];
const FRAMES: readonly StandeeFrame[] = ['auto', 'card', 'cutout'];
const YAWS: readonly ModelYaw[] = [0, 90, 180, 270];
const LOOK_KEYS: readonly string[] = ['kind', 'color', 'scale', 'figure', 'image', 'model', 'standee', 'modelYaw', 'rig'];
const STANDEE_KEYS: readonly string[] = ['frame', 'focus'];
const SLOTS: readonly FigureSlot[] = ['build', 'head', 'face', 'hair', 'headwear', 'facewear', 'top', 'bottom', 'back', 'held', 'offhand'];
const FIGURE_KEYS: readonly string[] = [...SLOTS, 'extras', 'colors'];
const COLOR_ORDER: readonly ColorKey[] = ['skin', 'hair', 'top', 'bottom', 'accent'];
const [SCALE_MIN, SCALE_MAX] = LIMITS.scale;

/** What the error about an unknown id calls what the slot holds. */
const UNKNOWN_PART: Readonly<Record<FigureSlot | 'extras', string>> = {
  build: t('неизвестное телосложение'),
  head: t('неизвестная форма головы'),
  face: t('неизвестное лицо'),
  hair: t('неизвестная причёска'),
  headwear: t('неизвестный головной убор'),
  facewear: t('неизвестный предмет на лице'),
  top: t('неизвестный верх'),
  bottom: t('неизвестный низ'),
  back: t('неизвестный предмет на спине'),
  held: t('неизвестный предмет в правой руке'),
  offhand: t('неизвестный предмет в левой руке'),
  extras: t('неизвестное дополнение'),
};

/** The member of `list` that equals `v`: the list's own value, so a negative zero comes back as a plain one. */
const oneOf = <T>(list: readonly T[], v: unknown): T | undefined => list.find((x) => x === v);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
/** Adding zero turns a negative zero into a plain one. */
const round = (v: number, decimals: number) => Math.round(v * 10 ** decimals) / 10 ** decimals + 0;
const comma = (n: number) => String(n).replace('.', ',');
/** One more segment of a JSON pointer. */
const at = (path: string, key: string) => `${path}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`;

export function isHexColor(v: unknown): v is string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
}

// ── The catalogue as the functions below read it ─────────────────────────────

const listOf = (slot: FigureSlot | 'extras'): readonly PartInfo[] =>
  FIGURE_CATALOG[slot === 'offhand' ? 'held' : slot === 'extras' ? 'extra' : slot];

/** The catalogue's own id when `v` names a part of the slot. */
function known<S extends FigureSlot>(slot: S, v: unknown): FigureSpec[S] | undefined {
  return listOf(slot).find((p) => p.id === v)?.id as FigureSpec[S] | undefined;
}

/** The first entry of the slot. */
function first<S extends FigureSlot>(slot: S): FigureSpec[S] {
  return listOf(slot)[0].id as FigureSpec[S];
}

const knownExtra = (v: unknown): PartId<'extra'> | undefined => FIGURE_CATALOG.extra.find((p) => p.id === v)?.id;

/** A copy that shares nothing with `spec`. */
function copyFigure(spec: FigureSpec): FigureSpec {
  return { ...spec, extras: [...spec.extras], colors: { ...spec.colors } };
}

// ── Messages ──────────────────────────────────────────────────────────────────

/** Ids in messages are cut at this many characters: a message is one short line. */
const SHOWN_ID = 40;

/** A value from a file inside quotes, cut short, escaped onto one line. */
function quoted(v: string): string {
  const chars = Array.from(v);
  const cut = chars.length > SHOWN_ID ? chars.slice(0, SHOWN_ID).join('') + '…' : v;
  return JSON.stringify(cut).replace(/[\u{2028}\u{2029}]/gu, ' ');
}

/** Edits between two strings, compared by code point. */
function distance(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  let row = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const next = [i];
    for (let j = 1; j <= y.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    row = next;
  }
  return row[y.length];
}

/** The id of the list closest to what was written; the first of them on a tie. */
function nearest(v: string, list: readonly PartInfo[]): string {
  // nothing in the catalogue is longer than this; a longer text gains nothing from being compared in full
  const written = Array.from(v.toLowerCase()).slice(0, 64).join('');
  let best = list[0].id;
  let bestDistance = Infinity;
  for (const part of list) {
    const d = distance(written, part.id);
    if (d < bestDistance) {
      best = part.id;
      bestDistance = d;
    }
  }
  return best;
}

const extrasWord = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'дополнения' : 'дополнений'); // lang: as is

// ── Figures ──────────────────────────────────────────────────────────────────

/** Slot defaults, skin '#eec1a2', hair '#3b2a20', top = `color` (DEFAULT_COLOR when it is none), bottom '#39404d', accent '#e7e3da'. */
export function defaultFigure(color?: string): FigureSpec {
  return {
    build: first('build'),
    head: first('head'),
    face: first('face'),
    hair: first('hair'),
    headwear: first('headwear'),
    facewear: first('facewear'),
    top: first('top'),
    bottom: first('bottom'),
    back: first('back'),
    held: first('held'),
    offhand: first('offhand'),
    extras: [],
    colors: { skin: '#eec1a2', hair: '#3b2a20', top: isHexColor(color) ? color.toLowerCase() : DEFAULT_COLOR, bottom: '#39404d', accent: '#e7e3da' },
  };
}

/**
 * The figure of a look, checked against the catalogue. A slot left out takes its first part and a colour left out
 * the default one; an unknown id is a `ref` error with the nearest id as hint. Returns a fresh value in the key
 * order of FigureSpec, or null after pushing at least one error whose path starts with `path`.
 */
export function validateFigure(raw: unknown, path: string, out: Issue[]): FigureSpec | null {
  if (!isPlainObject(raw)) {
    out.push({ path, code: 'type', msg: t('ожидался объект с частями фигуры или null'), level: 'error' });
    return null;
  }
  let ok = true;
  const bad = (where: string, code: IssueCode, msg: string, hint?: string): void => {
    out.push(hint === undefined ? { path: where, code, msg, level: 'error' } : { path: where, code, msg, level: 'error', hint });
    ok = false;
  };

  for (const key of Object.keys(raw)) {
    if (!FIGURE_KEYS.includes(key)) bad(at(path, key), 'unknown-key', t('неизвестное поле фигуры'), FIGURE_KEYS.join(', '));
  }

  /** Pushes why `v` names no part of the slot. */
  const wrongPart = (v: unknown, slot: FigureSlot | 'extras', where: string): void => {
    const list = listOf(slot);
    if (typeof v !== 'string') bad(where, 'type', t('ожидался идентификатор части: строка'), list.map((p) => p.id).join(', '));
    else bad(where, 'ref', `${UNKNOWN_PART[slot]} ${quoted(v)}`, t`возможно, ${quoted(nearest(v, list))}`);
  };

  const part = <S extends FigureSlot>(slot: S): FigureSpec[S] => {
    const v = raw[slot];
    if (v === undefined) return first(slot);
    const id = known(slot, v);
    if (id !== undefined) return id;
    wrongPart(v, slot, at(path, slot));
    return first(slot);
  };

  const extras = (): PartId<'extra'>[] => {
    const v = raw.extras;
    const list: PartId<'extra'>[] = [];
    if (v === undefined) return list;
    const where = at(path, 'extras');
    if (!Array.isArray(v)) {
      bad(where, 'type', t('ожидался список дополнений'));
      return list;
    }
    v.forEach((item: unknown, i) => {
      const id = knownExtra(item);
      if (id === undefined) wrongPart(item, 'extras', at(where, String(i)));
      else if (list.includes(id)) bad(at(where, String(i)), 'invariant', t`дополнение ${quoted(id)} уже выбрано`);
      else list.push(id);
    });
    if (v.length > MAX_EXTRAS) bad(where, 'count', t`не больше ${MAX_EXTRAS} ${extrasWord(MAX_EXTRAS)}, а здесь ${v.length}`);
    return list;
  };

  const colors = (): Record<ColorKey, string> => {
    const result = defaultFigure().colors;
    const v = raw.colors;
    if (v === undefined) return result;
    const where = at(path, 'colors');
    if (!isPlainObject(v)) {
      bad(where, 'type', t`ожидался объект с цветами: ${COLOR_ORDER.join(', ')}`);
      return result;
    }
    for (const key of Object.keys(v)) {
      if (!(COLOR_ORDER as readonly string[]).includes(key)) bad(at(where, key), 'unknown-key', t('неизвестный цвет фигуры'), COLOR_ORDER.join(', '));
    }
    for (const key of COLOR_ORDER) {
      if (v[key] === undefined) continue;
      const color = asColor(v[key], at(where, key), out);
      if (color === null) ok = false;
      else result[key] = color;
    }
    return result;
  };

  // the members are read in the order of the interface, so the issues come in that order too
  const spec: FigureSpec = {
    build: part('build'),
    head: part('head'),
    face: part('face'),
    hair: part('hair'),
    headwear: part('headwear'),
    facewear: part('facewear'),
    top: part('top'),
    bottom: part('bottom'),
    back: part('back'),
    held: part('held'),
    offhand: part('offhand'),
    extras: extras(),
    colors: colors(),
  };
  return ok ? spec : null;
}

/**
 * A figure out of anything, for drawing: unknown ids become slot defaults, extras are de-duplicated, cut to the
 * newest MAX_EXTRAS and stripped of unknown ids, wrong colours take the defaults, unknown keys are dropped.
 */
export function normalizeFigure(raw: unknown): FigureSpec {
  const spec = defaultFigure();
  if (!isPlainObject(raw)) return spec;
  const part = <S extends FigureSlot>(slot: S): FigureSpec[S] => known(slot, raw[slot]) ?? first(slot);
  const extras: PartId<'extra'>[] = [];
  if (Array.isArray(raw.extras)) {
    for (const item of raw.extras as unknown[]) {
      const id = knownExtra(item);
      if (id !== undefined && !extras.includes(id)) extras.push(id);
    }
  }
  const colors = spec.colors;
  if (isPlainObject(raw.colors)) {
    for (const key of COLOR_ORDER) {
      const v = raw.colors[key];
      if (isHexColor(v)) colors[key] = v.toLowerCase();
    }
  }
  return {
    build: part('build'),
    head: part('head'),
    face: part('face'),
    hair: part('hair'),
    headwear: part('headwear'),
    facewear: part('facewear'),
    top: part('top'),
    bottom: part('bottom'),
    back: part('back'),
    held: part('held'),
    offhand: part('offhand'),
    extras: extras.slice(-MAX_EXTRAS),
    colors,
  };
}

/** How often a random figure leaves the slot at its first entry, "none". */
const NONE_SHARE: Partial<Record<FigureSlot, number>> = { headwear: 0.7, facewear: 0.75, back: 0.65, held: 0.55, offhand: 0.85 };
/** Held in both hands: the left one stays empty. */
const TWO_HANDED: readonly string[] = ['spear', 'staff', 'bow'];
const EXTRA_SHARE = 0.15;
/** How much more often a creature picks a creature part than any other. */
const CREATURE_WEIGHT = 3;

/**
 * A random figure, the same for a seed on every machine as long as the catalogue stays as it is. 'person' (the
 * default) never takes a creature part and has natural skin; 'creature' takes creature parts three times as often
 * and has unnatural skin. One draw per decision, in a fixed order: the slots of FigureSpec, each extra in catalogue
 * order, then the five colours.
 */
export function randomFigure(seed: string, flavor: 'person' | 'creature' = 'person'): FigureSpec {
  // the first half of textTag is the FNV-1a hash of the seed's UTF-8 bytes
  const rnd = mulberry32(Number.parseInt(textTag(seed).slice(0, 8), 16));
  const weight = (p: PartInfo): number => (p.creature ? (flavor === 'creature' ? CREATURE_WEIGHT : 0) : 1);

  const part = <S extends FigureSlot>(slot: S): FigureSpec[S] => {
    const r = rnd();
    const empty = NONE_SHARE[slot] ?? 0;
    if (r < empty) return first(slot);
    const options = (empty > 0 ? listOf(slot).slice(1) : listOf(slot)).filter((p) => weight(p) > 0);
    const total = options.reduce((sum, p) => sum + weight(p), 0);
    let target = ((r - empty) / (1 - empty)) * total;
    for (const p of options) {
      target -= weight(p);
      if (target < 0) return p.id as FigureSpec[S];
    }
    return (options.at(-1)?.id ?? first(slot)) as FigureSpec[S];
  };

  const build = part('build');
  const head = part('head');
  const face = part('face');
  const hair = part('hair');
  const headwear = part('headwear');
  const facewear = part('facewear');
  const top = part('top');
  const bottom = part('bottom');
  const back = part('back');
  const held = part('held');
  const left = part('offhand');
  const offhand = TWO_HANDED.includes(held) ? first('offhand') : left;
  const extras: PartId<'extra'>[] = [];
  for (const p of FIGURE_CATALOG.extra) {
    const chance = EXTRA_SHARE * weight(p);
    if (rnd() < chance && extras.length < MAX_EXTRAS) extras.push(p.id);
  }
  const swatch = (list: readonly string[]) => list[Math.floor(rnd() * list.length)];
  const colors: Record<ColorKey, string> = {
    skin: swatch(flavor === 'creature' ? UNNATURAL_SKIN : NATURAL_SKIN),
    hair: swatch(HAIR_SWATCHES),
    top: swatch(CLOTH_SWATCHES),
    bottom: swatch(CLOTH_SWATCHES),
    accent: swatch(CLOTH_SWATCHES),
  };
  return { build, head, face, hair, headwear, facewear, top, bottom, back, held, offhand, extras, colors };
}

/** The next or the previous option of a slot, wrapping: the editor's steppers. */
export function stepPart(spec: FigureSpec, slot: FigureSlot, dir: 1 | -1): FigureSpec {
  const ids = listOf(slot).map((p) => p.id);
  const i = Math.max(0, ids.indexOf(spec[slot]));
  const next = copyFigure(spec);
  (next as Record<FigureSlot, string>)[slot] = ids[(i + dir + ids.length) % ids.length];
  return next;
}

/** Adds or removes an extra; adding beyond MAX_EXTRAS drops the oldest. */
export function toggleExtra(spec: FigureSpec, id: PartId<'extra'>): FigureSpec {
  const next = copyFigure(spec);
  if (next.extras.includes(id)) {
    next.extras = next.extras.filter((x) => x !== id);
  } else if (knownExtra(id) !== undefined) {
    next.extras.push(id);
    next.extras = next.extras.slice(-MAX_EXTRAS);
  }
  return next;
}

/** Canonical string of a spec: the cache key of its geometry, the same whatever the order of keys and extras. */
export function figureKey(spec: FigureSpec): string {
  const rank = (id: string) => FIGURE_CATALOG.extra.findIndex((p) => p.id === id);
  const extras = [...spec.extras].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
  return [...SLOTS.map((slot) => spec[slot]), extras.join('+'), ...COLOR_ORDER.map((key) => spec.colors[key].toLowerCase())].join('|');
}

// ── Looks ────────────────────────────────────────────────────────────────────

/**
 * The whole look of a character, checked. A missing key takes its default, so `{}` is a standee in DEFAULT_COLOR;
 * an unknown key or a wrong value is an error, and the figure is checked against the catalogue. Returns a fresh
 * object, or null after pushing at least one error whose path starts with `path`.
 */
export function validateLook(raw: unknown, path: string, out: Issue[]): Look | null {
  if (!isPlainObject(raw)) {
    out.push({ path, code: 'type', msg: t('ожидался объект с обликом'), level: 'error' });
    return null;
  }
  let ok = true;
  const bad = (where: string, code: IssueCode, msg: string, hint?: string): void => {
    out.push(hint === undefined ? { path: where, code, msg, level: 'error' } : { path: where, code, msg, level: 'error', hint });
    ok = false;
  };

  for (const key of Object.keys(raw)) {
    if (!LOOK_KEYS.includes(key)) bad(at(path, key), 'unknown-key', t('неизвестное поле облика'), LOOK_KEYS.join(', '));
  }

  const kind = raw.kind === undefined ? 'standee' : oneOf(KINDS, raw.kind);
  if (kind === undefined) bad(at(path, 'kind'), 'format', t('неизвестный вид фигурки'), KINDS.join(', '));

  let color = DEFAULT_COLOR;
  if (raw.color !== undefined) {
    const value = asColor(raw.color, at(path, 'color'), out);
    if (value === null) ok = false;
    else color = value;
  }

  let scale = 1;
  if (raw.scale !== undefined) {
    if (typeof raw.scale === 'number' && raw.scale >= SCALE_MIN && raw.scale <= SCALE_MAX) scale = round(raw.scale, 2);
    else bad(at(path, 'scale'), 'range', t`масштаб от ${comma(SCALE_MIN)} до ${comma(SCALE_MAX)}`);
  }

  let figure: FigureSpec | null = null;
  if (raw.figure !== undefined && raw.figure !== null) {
    figure = validateFigure(raw.figure, at(path, 'figure'), out);
    if (figure === null) ok = false;
  }

  let image: AssetId | null = null;
  if (raw.image !== undefined && raw.image !== null) {
    image = asAssetId(raw.image, 'image', at(path, 'image'), out);
    if (image === null) ok = false;
  }

  let model: AssetId | null = null;
  if (raw.model !== undefined && raw.model !== null) {
    model = asAssetId(raw.model, 'model', at(path, 'model'), out);
    if (model === null) ok = false;
  }

  let standee: StandeeSpec | null = null;
  if (raw.standee !== undefined && raw.standee !== null) {
    const where = at(path, 'standee');
    const s = raw.standee;
    if (!isPlainObject(s)) {
      bad(where, 'format', t('ожидался объект { frame, focus } или null'));
    } else {
      standee = { frame: 'auto', focus: [0.5, 0.25] };
      for (const key of Object.keys(s)) {
        if (!STANDEE_KEYS.includes(key)) bad(at(where, key), 'unknown-key', t('неизвестное поле рамки'), STANDEE_KEYS.join(', '));
      }
      if (s.frame !== undefined) {
        const frame = oneOf(FRAMES, s.frame);
        if (frame === undefined) bad(at(where, 'frame'), 'format', t('неизвестная рамка картинки'), FRAMES.join(', '));
        else standee.frame = frame;
      }
      if (s.focus !== undefined) {
        const f: unknown = s.focus;
        if (!Array.isArray(f) || f.length !== 2 || !f.every((n) => typeof n === 'number' && Number.isFinite(n))) {
          bad(at(where, 'focus'), 'format', t('ожидались две доли: [слева, сверху]'));
        } else if (!f.every((n) => n >= 0 && n <= 1)) {
          bad(at(where, 'focus'), 'range', t('доли от 0 до 1: [слева, сверху]'));
        } else {
          standee.focus = [round(f[0], 3), round(f[1], 3)];
        }
      }
    }
  }

  const modelYaw = raw.modelYaw === undefined ? 0 : oneOf(YAWS, raw.modelYaw);
  if (modelYaw === undefined) bad(at(path, 'modelYaw'), 'range', t('поворот модели: 0, 90, 180 или 270'), YAWS.join(', '));

  let rig: string | undefined;
  if (raw.rig !== undefined && raw.rig !== null) {
    if (isRigId(raw.rig)) rig = raw.rig;
    else bad(at(path, 'rig'), 'format', t('имя рига: латинские строчные буквы, цифры, - и _, до 32 знаков'));
  }

  if (!ok || kind === undefined || modelYaw === undefined) return null;
  if (kind === 'model' && model === null) {
    out.push({ path: at(path, 'model'), code: 'missing', msg: t('модель не выбрана: будет показана замена'), level: 'warn' });
  }
  if (kind === 'rig' && rig === undefined) {
    out.push({ path: at(path, 'rig'), code: 'missing', msg: t('риг не выбран: будет показана замена'), level: 'warn' });
  }
  const look: Look = { kind, color, scale, figure, image, model, standee, modelYaw };
  if (rig !== undefined) look.rig = rig;
  return look;
}

/**
 * A look out of anything, for drawing: what is valid is kept, numbers are clamped, a figure object is brought into
 * the catalogue, the rest falls back to the defaults, unknown keys are dropped. `fallbackColor` stands in when the
 * look has no colour of its own.
 */
export function normalizeLook(raw: unknown, fallbackColor?: string): Look {
  const look: Look = {
    kind: 'standee',
    color: isHexColor(fallbackColor) ? fallbackColor.toLowerCase() : DEFAULT_COLOR,
    scale: 1,
    figure: null,
    image: null,
    model: null,
    standee: null,
    modelYaw: 0,
  };
  if (!isPlainObject(raw)) return look;
  look.kind = oneOf(KINDS, raw.kind) ?? look.kind;
  if (isHexColor(raw.color)) look.color = raw.color.toLowerCase();
  if (typeof raw.scale === 'number' && Number.isFinite(raw.scale)) look.scale = round(clamp(raw.scale, SCALE_MIN, SCALE_MAX), 2);
  if (isPlainObject(raw.figure)) look.figure = normalizeFigure(raw.figure);
  if (isAssetId(raw.image) && assetKind(raw.image) === 'image') look.image = raw.image;
  if (isAssetId(raw.model) && assetKind(raw.model) === 'model') look.model = raw.model;
  if (isPlainObject(raw.standee)) {
    const f: unknown = raw.standee.focus;
    const numbers = Array.isArray(f) && f.length === 2 && f.every((n) => typeof n === 'number' && Number.isFinite(n));
    look.standee = {
      frame: oneOf(FRAMES, raw.standee.frame) ?? 'auto',
      focus: numbers ? [round(clamp(f[0], 0, 1), 3), round(clamp(f[1], 0, 1), 3)] : [0.5, 0.25],
    };
  }
  look.modelYaw = oneOf(YAWS, raw.modelYaw) ?? look.modelYaw;
  if (isRigId(raw.rig)) look.rig = raw.rig;
  return look;
}

/**
 * The look of a new character. An NPC (the default) is a standee: its portrait, else a monogram card. A player
 * character is a random figure, randomFigure(seed ?? color), standing on a base in `color`, which defaults to
 * DEFAULT_COLOR.
 */
export function defaultLook(kind?: 'pc' | 'npc', seed?: string, color?: string): Look {
  const look = normalizeLook({}, color);
  if (kind !== 'pc') return look;
  look.kind = 'figure';
  look.figure = randomFigure(seed ?? look.color);
  return look;
}

function hueToChannel(p: number, q: number, t: number): number {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * 6 * (2 / 3 - t);
  return p;
}

/**
 * The colour of that player's marks as '#rrggbb', without three.js. The engine builds the same colour from HSL
 * in its linear working space and shows it through the sRGB curve; the constants below are the engine's, so the
 * two never differ by a shade.
 */
export function colorHexForName(name: string): string {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const h = (hash % 360) / 360;
  const s = 0.85;
  const l = 0.6;
  const p = l + s - l * s;
  const q = 2 * l - p;
  const channel = (t: number): string => {
    const linear = hueToChannel(q, p, t);
    const srgb = linear < 0.0031308 ? linear * 12.92 : 1.055 * Math.pow(linear, 0.41666) - 0.055;
    return Math.round(clamp(srgb * 255, 0, 255)).toString(16).padStart(2, '0');
  };
  return '#' + channel(h + 1 / 3) + channel(h) + channel(h - 1 / 3);
}

/** HUMAN_HEIGHT x look.scale, metres. */
export function lookHeight(look: Look): number {
  return HUMAN_HEIGHT * look.scale;
}

/** Radius of the base disc, metres: 0.3 x scale, kept within 0.2..1.8. */
export function baseRadius(look: Look): number {
  return clamp(0.3 * look.scale, 0.2, 1.8);
}
