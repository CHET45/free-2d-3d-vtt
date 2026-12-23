// «Быстрый объект» and «Быстрая зона»: a box, a pillar, a slab or a zone typed in a few seconds, then one click on the
// scene. The forms keep their own text (uncontrolled inputs); a render never overwrites what is being typed.

import { html, nothing } from 'lit-html';
import { isHexColor } from '../../../shared/figure.ts';
import { LIMITS } from '../../../shared/limits.ts';
import type { AssetId, ObjectBody, Traits, ZoneArea, ZoneLook, ZonePattern } from '../../../shared/model.ts';
import type { ObjectInit } from '../../../shared/protocol.ts';
import { parseNumber, parseText } from '../../table/state/parse.ts';
import type { Tpl } from '../../table/ui/view.ts';
import type { Table } from '../../table/table.ts';
import { pictureButtons, type PictureSource } from '../picture-file.ts';
import { decimal, t } from '../../../shared/i18n.ts';

export type QuickForm = 'box' | 'pillar' | 'slab';
export type QuickInit = Omit<ObjectInit, 'p'>;

/** The words of the selects, in the order of the model's values. */
export const FORMS: ReadonlyArray<[QuickForm, string]> = [['box', t('Ящик')], ['pillar', t('Столб')], ['slab', t('Плита')]];
export const BODIES: ReadonlyArray<[ZoneLook['body'], string]> = [['flat', t('След на полу')], ['haze', t('Дымка')], ['wall', t('Стена')], ['dome', t('Купол')]];
export const PATTERNS: ReadonlyArray<[ZonePattern, string]> = [
  ['plain', t('Без рисунка')], ['sigil', t('Печать')], ['cracks', t('Трещины')], ['ripples', t('Рябь')], ['grid', t('Сетка')],
  ['runes', t('Руны')], ['flames', t('Пламя')], ['pool', t('Лужа')], ['hex', t('Соты')], ['veil', t('Вуаль')],
];
export const MOTIONS: ReadonlyArray<[ZoneLook['motion'], string]> = [['still', t('Нет')], ['spin', t('Вращение')], ['pulse', t('Пульс')], ['drift', t('Течение')]];
export const SHAPES: ReadonlyArray<['circle' | 'rect', string]> = [['circle', t('Круг')], ['rect', t('Прямоугольник')]];

const OBJECT_COLOR = '#9a8f80';
const ZONE_COLOR = '#8a5cd6';
/** What a field left empty means, metres. */
const DEFAULTS = {
  box: { w: 1, h: 1, d: 1 },
  pillar: { r: 0.3, h: 2.5 },
  slab: { w: 2, h: 0.2, d: 2 },
  zone: { r: 1.5, len: 3, w: 2, h: 2 },
  picture: { w: 1.5 },
} as const;
/** No coordinate of a shape may lie farther than LIMITS.shapeSize from its origin; a size of up to that is always safe. */
const SHAPE_SIZE: readonly [number, number] = [0.05, LIMITS.shapeSize];

const mm = (n: number): number => Math.round(n * 1000) / 1000 + 0;

/** Metres as typed: a comma or a point, empty for the default; undefined when it is no number or out of range. */
export function parseMetres(raw: string, fallback: number, range: readonly [number, number]): number | undefined {
  const text = raw.trim().replace(',', '.');
  if (text === '') return fallback;
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(text)) return undefined;
  const n = Number(text);
  return n >= range[0] && n <= range[1] ? mm(n) : undefined;
}

const pick = <T extends string>(raw: string, list: ReadonlyArray<[T, string]>): T =>
  list.find(([value]) => value === raw)?.[0] ?? list[0][0];

export interface QuickObjectRaw { name: string; form: QuickForm; w: string; h: string; d: string; r: string; hp: string; color: string }
export type QuickObjectField = 'name' | 'w' | 'h' | 'd' | 'r' | 'hp' | 'color';

/**
 * The form «Быстрый объект» as what placing sends, or the first field that cannot be read. An empty name takes the word
 * of the form; empty sizes their defaults; empty «Хиты» means none. A slab is something to stand on.
 */
export function parseQuickObject(raw: QuickObjectRaw): QuickInit | { bad: QuickObjectField } {
  const word = FORMS.find(([f]) => f === raw.form)?.[1] ?? t('Ящик');
  const name = raw.name.trim() === '' ? word : parseText(raw.name, { max: LIMITS.objName, required: true });
  if (name === undefined) return { bad: 'name' };
  const color = raw.color.trim() === '' ? OBJECT_COLOR : raw.color.trim().toLowerCase();
  if (!isHexColor(color)) return { bad: 'color' };
  let body: Extract<ObjectBody, { kind: 'shape' }>;
  if (raw.form === 'pillar') {
    const r = parseMetres(raw.r, DEFAULTS.pillar.r, SHAPE_SIZE);
    if (r === undefined) return { bad: 'r' };
    const h = parseMetres(raw.h, DEFAULTS.pillar.h, SHAPE_SIZE);
    if (h === undefined) return { bad: 'h' };
    body = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'cyl', r, h, at: [0, 0, 0], color }] } };
  } else {
    const d0 = raw.form === 'slab' ? DEFAULTS.slab : DEFAULTS.box;
    const w = parseMetres(raw.w, d0.w, SHAPE_SIZE);
    if (w === undefined) return { bad: 'w' };
    const h = parseMetres(raw.h, d0.h, SHAPE_SIZE);
    if (h === undefined) return { bad: 'h' };
    const d = parseMetres(raw.d, d0.d, SHAPE_SIZE);
    if (d === undefined) return { bad: 'd' };
    body = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [w, h, d], at: [0, 0, 0], color }] } };
  }
  const hp = raw.hp.trim() === '' ? 0 : parseNumber(raw.hp, 0, { min: 1, max: LIMITS.hpMax[1] });
  if (hp === undefined) return { bad: 'hp' };
  const traits: Traits = hp > 0 ? { hp: { cur: hp, max: hp, tough: 0, at0: 'break' } } : {};
  return { body, name, solid: true, walk: raw.form === 'slab', traits };
}

export type QuickPictureField = 'name' | 'w' | 'file';

/** The quick form «Картинка»: its texts, and the picture once the server has it, with its size in pixels. */
export interface QuickPictureRaw { name: string; w: string; card: boolean; picture: { id: AssetId; w: number; h: number } }

/** A flat thing as wide as typed and as deep as the picture's proportions make it; it blocks nobody's way. */
export function parseQuickPicture(raw: QuickPictureRaw): QuickInit | { bad: QuickPictureField } {
  const name = raw.name.trim() === '' ? t('Картинка') : parseText(raw.name, { max: LIMITS.objName, required: true });
  if (name === undefined) return { bad: 'name' };
  const w = parseMetres(raw.w, DEFAULTS.picture.w, SHAPE_SIZE);
  if (w === undefined) return { bad: 'w' };
  const d = mm((w * raw.picture.h) / raw.picture.w);
  if (!(d >= SHAPE_SIZE[0] && d <= SHAPE_SIZE[1])) return { bad: 'w' };
  const { id } = raw.picture;
  return {
    body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [w, SHAPE_SIZE[0], d], at: [0, 0, 0], color: OBJECT_COLOR }] } },
    name, solid: false, walk: false, traits: { picture: raw.card ? { top: id, card: id } : { top: id } },
  };
}

export interface QuickZoneRaw {
  name: string; body: string; pattern: string; motion: string; shape: string;
  r: string; len: string; w: string; h: string; rounds: string; solid: boolean; color: string;
}
export type QuickZoneField = 'name' | 'r' | 'len' | 'w' | 'h' | 'rounds' | 'color';

/** The form «Быстрая зона» as what placing sends, or the first field that cannot be read. Empty «Раундов»: until removed. */
export function parseQuickZone(raw: QuickZoneRaw): QuickInit | { bad: QuickZoneField } {
  const name = raw.name.trim() === '' ? t('Зона') : parseText(raw.name, { max: LIMITS.objName, required: true });
  if (name === undefined) return { bad: 'name' };
  const color = raw.color.trim() === '' ? ZONE_COLOR : raw.color.trim().toLowerCase();
  if (!isHexColor(color)) return { bad: 'color' };
  let area: ZoneArea;
  if (pick(raw.shape, SHAPES) === 'rect') {
    const len = parseMetres(raw.len, DEFAULTS.zone.len, LIMITS.zoneSize);
    if (len === undefined) return { bad: 'len' };
    const w = parseMetres(raw.w, DEFAULTS.zone.w, LIMITS.zoneSize);
    if (w === undefined) return { bad: 'w' };
    area = { shape: 'rect', len, w };
  } else {
    const r = parseMetres(raw.r, DEFAULTS.zone.r, LIMITS.zoneSize);
    if (r === undefined) return { bad: 'r' };
    area = { shape: 'circle', r };
  }
  const h = parseMetres(raw.h, DEFAULTS.zone.h, LIMITS.zoneHeight);
  if (h === undefined) return { bad: 'h' };
  const rounds = raw.rounds.trim() === '' ? null : parseNumber(raw.rounds, 0, { min: LIMITS.zoneRounds[0], max: LIMITS.zoneRounds[1] });
  if (rounds === undefined) return { bad: 'rounds' };
  const look: ZoneLook = { body: pick(raw.body, BODIES), pattern: pick(raw.pattern, PATTERNS), fill: 0.4, edge: 0.85, motion: pick(raw.motion, MOTIONS) };
  return {
    body: { kind: 'zone', area, h, look, color },
    name,
    solid: raw.solid,
    traits: rounds === null ? {} : { lasting: { left: rounds, of: rounds } },
  };
}

// ── the forms ──

const value = (f: Element, name: string): string => (f.querySelector(`[name="${name}"]`) as HTMLInputElement | null)?.value ?? '';
const checked = (f: Element, name: string): boolean => (f.querySelector(`[name="${name}"]`) as HTMLInputElement | null)?.checked ?? false;

/** Reads «Быстрый объект» from its form element. */
export function readQuickObject(f: Element, form: QuickForm): QuickObjectRaw {
  return { name: value(f, 'qo-name'), form, w: value(f, 'qo-w'), h: value(f, 'qo-h'), d: value(f, 'qo-d'), r: value(f, 'qo-r'), hp: value(f, 'qo-hp'), color: value(f, 'qo-color') };
}

/** Reads «Быстрая зона» from its form element. */
export function readQuickZone(f: Element, shape: 'circle' | 'rect'): QuickZoneRaw {
  return {
    name: value(f, 'qz-name'), body: value(f, 'qz-body'), pattern: value(f, 'qz-pattern'), motion: value(f, 'qz-motion'), shape,
    r: value(f, 'qz-r'), len: value(f, 'qz-len'), w: value(f, 'qz-w'), h: value(f, 'qz-h'), rounds: value(f, 'qz-rounds'),
    solid: checked(f, 'qz-solid'), color: value(f, 'qz-color'),
  };
}

/** The texts of «Картинка» from its form element. */
export const readQuickPicture = (f: Element): Omit<QuickPictureRaw, 'picture'> => ({ name: value(f, 'qp-name'), w: value(f, 'qp-w'), card: checked(f, 'qp-card') });

const metres = (name: string, label: string, def: number, bad: boolean, off: boolean): Tpl => html`<label class="gm-field"><span>${label}</span>
  <input class="inp num" name=${name} type="text" inputmode="decimal" autocomplete="off" placeholder=${decimal(def)}
    aria-invalid=${bad ? 'true' : 'false'} ?disabled=${off}></label>`;

const select = <T extends string>(name: string, label: string, list: ReadonlyArray<[T, string]>, off: boolean): Tpl => html`<label class="gm-field"><span>${label}</span>
  <select class="inp" name=${name} ?disabled=${off}>${list.map(([v, word]) => html`<option value=${v}>${word}</option>`)}</select></label>`;

const segment = <T extends string>(label: string, list: ReadonlyArray<[T, string]>, now: T, set: (v: T) => void, off: boolean): Tpl => html`<div class="objlib-seg" role="group" aria-label=${label}>
  ${list.map(([v, word]) => html`<button class="btn" type="button" aria-pressed=${v === now ? 'true' : 'false'} ?disabled=${off} @click=${() => set(v)}>${word}</button>`)}
</div>`;

export interface QuickObjectForm { form: QuickForm; bad: QuickObjectField | null; off: boolean; setForm(f: QuickForm): void; submit(f: HTMLFormElement): void }

export function quickObjectForm(o: QuickObjectForm): Tpl {
  const d = o.form === 'slab' ? DEFAULTS.slab : DEFAULTS.box;
  return html`<form class="objlib-form objlib-quick-object" @submit=${(e: Event) => {
      e.preventDefault();
      o.submit(e.currentTarget as HTMLFormElement);
    }}>
    <label class="gm-field"><span>${t('Название')}</span>
      <input class="inp" name="qo-name" type="text" autocomplete="off" maxlength=${LIMITS.objName} aria-invalid=${o.bad === 'name' ? 'true' : 'false'} ?disabled=${o.off}></label>
    ${segment(t('Форма'), FORMS, o.form, o.setForm, o.off)}
    <div class="objlib-form-row">
      ${o.form === 'pillar'
        ? html`${metres('qo-r', t('Радиус, м'), DEFAULTS.pillar.r, o.bad === 'r', o.off)}${metres('qo-h', t('Высота, м'), DEFAULTS.pillar.h, o.bad === 'h', o.off)}`
        : html`${metres('qo-w', t('Ширина, м'), d.w, o.bad === 'w', o.off)}${metres('qo-h', t('Высота, м'), d.h, o.bad === 'h', o.off)}${metres('qo-d', t('Глубина, м'), d.d, o.bad === 'd', o.off)}`}
    </div>
    <div class="objlib-form-row">
      <label class="gm-field"><span>${t('Хиты')}</span>
        <input class="inp num" name="qo-hp" type="text" inputmode="numeric" autocomplete="off" placeholder=${t('нет')} aria-invalid=${o.bad === 'hp' ? 'true' : 'false'} ?disabled=${o.off}></label>
      <label class="gm-field"><span>${t('Цвет')}</span>
        <input class="objlib-color" name="qo-color" type="color" value=${OBJECT_COLOR} ?disabled=${o.off}></label>
      <button class="btn gm-quick-go" type="submit" ?disabled=${o.off}>${t('Поставить')}</button>
    </div>
  </form>`;
}

export interface QuickPictureForm {
  table: Pick<Table, 'slots'>;
  /** The chosen file's name; null before one is chosen. */
  file: string | null;
  bad: QuickPictureField | null;
  error: string;
  sending: boolean;
  off: boolean;
  pick(file: PictureSource): void;
  submit(f: HTMLFormElement): void;
}

export function quickPictureForm(o: QuickPictureForm): Tpl {
  const off = o.off || o.sending;
  return html`<form class="objlib-form objlib-quick-picture" @submit=${(e: Event) => {
      e.preventDefault();
      o.submit(e.currentTarget as HTMLFormElement);
    }}>
    <label class="gm-field"><span>${t('Название')}</span>
      <input class="inp" name="qp-name" type="text" autocomplete="off" maxlength=${LIMITS.objName} placeholder=${t('Например: Стол')} aria-invalid=${o.bad === 'name' ? 'true' : 'false'} ?disabled=${off}></label>
    <div class="objlib-form-row">
      ${pictureButtons(o.table, t('Выбрать файл…'), off, o.pick)}
      <span class="objlib-file" aria-invalid=${o.bad === 'file' ? 'true' : 'false'}>${o.file ?? t('png, jpg или webp')}</span>
    </div>
    <label class="gm-check"><input name="qp-card" type="checkbox" ?disabled=${off}>${t('Показывать крупно в карточке вещи')}</label>
    <div class="objlib-form-row">
      ${metres('qp-w', t('Ширина, м'), DEFAULTS.picture.w, o.bad === 'w', off)}
      <button class="btn gm-quick-go" type="submit" ?disabled=${off}>${o.sending ? t('Загружаю…') : t('Поставить')}</button>
    </div>
    ${o.error ? html`<p class="gm-play-error" role="alert">${o.error}</p>` : nothing}
  </form>`;
}

export interface QuickZoneForm { shape: 'circle' | 'rect'; bad: QuickZoneField | null; off: boolean; setShape(s: 'circle' | 'rect'): void; submit(f: HTMLFormElement): void }

export function quickZoneForm(o: QuickZoneForm): Tpl {
  return html`<form class="objlib-form objlib-quick-zone" @submit=${(e: Event) => {
      e.preventDefault();
      o.submit(e.currentTarget as HTMLFormElement);
    }}>
    <label class="gm-field"><span>${t('Название')}</span>
      <input class="inp" name="qz-name" type="text" autocomplete="off" maxlength=${LIMITS.objName} aria-invalid=${o.bad === 'name' ? 'true' : 'false'} ?disabled=${o.off}></label>
    <div class="objlib-form-row">
      ${select('qz-body', t('Вид'), BODIES, o.off)}${select('qz-pattern', t('Рисунок'), PATTERNS, o.off)}${select('qz-motion', t('Движение'), MOTIONS, o.off)}
    </div>
    <div class="gm-field"><span>${t('Форма')}</span>${segment(t('Форма'), SHAPES, o.shape, o.setShape, o.off)}</div>
    <div class="objlib-form-row">
      ${o.shape === 'rect'
        ? html`${metres('qz-len', t('Длина, м'), DEFAULTS.zone.len, o.bad === 'len', o.off)}${metres('qz-w', t('Ширина, м'), DEFAULTS.zone.w, o.bad === 'w', o.off)}`
        : metres('qz-r', t('Радиус, м'), DEFAULTS.zone.r, o.bad === 'r', o.off)}
      ${metres('qz-h', t('Высота, м'), DEFAULTS.zone.h, o.bad === 'h', o.off)}
      <label class="gm-field"><span>${t('Раундов')}</span>
        <input class="inp num" name="qz-rounds" type="text" inputmode="numeric" autocomplete="off" placeholder="∞" aria-invalid=${o.bad === 'rounds' ? 'true' : 'false'} ?disabled=${o.off}></label>
    </div>
    <div class="objlib-form-row">
      <label class="gm-field"><span>${t('Цвет')}</span>
        <input class="objlib-color" name="qz-color" type="color" value=${ZONE_COLOR} ?disabled=${o.off}></label>
      <label class="gm-check"><input name="qz-solid" type="checkbox" ?disabled=${o.off}>${t('Преграда')}</label>
      <button class="btn gm-quick-go" type="submit" ?disabled=${o.off}>${t('Поставить')}</button>
    </div>
  </form>`;
}
