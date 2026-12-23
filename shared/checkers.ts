// The primitive checks every validator is built from. Each `as…` answers with the value to store,
// or with null after pushing exactly one error for `path`. None of them throws.

import type { Json, JsonObject } from './foreign.ts';
import { assetKind, isAssetId, isId } from './ids.ts';
import type { Issue, IssueCode } from './issue.ts';
import { LIMITS } from './limits.ts';
import type { AssetId, Id, Vec3 } from './model.ts';
import { t } from './i18n.ts';

function fail(out: Issue[], path: string, code: IssueCode, msg: string): null {
  out.push({ path, code, msg, level: 'error' });
  return null;
}

/** Embeddings, overrides and isolates: they reorder the text around them on screen. */
const BIDI = /[\u{202a}-\u{202e}\u{2066}-\u{2069}]/gu;
/** Half of a surrogate pair cannot be written to a UTF-8 file. */
const LONE_SURROGATE = /\p{Cs}/gu;

// Both compose last: a character taken out from between a letter and its accent leaves the two apart,
// and the stored text would change again the next time it is read.

function cleanLine(v: string): string {
  return v
    .replace(/\s+/gu, ' ')
    .replace(/\p{Cc}/gu, '')
    .replace(BIDI, '')
    .replace(/ {2,}/g, ' ')
    .trim()
    .replace(LONE_SURROGATE, '\u{fffd}')
    .normalize('NFC');
}

function cleanText(v: string): string {
  return v
    .replace(/\r\n?|[\u{2028}\u{2029}]/gu, '\n')
    .replace(/[^\P{Cc}\n\t]/gu, '')
    .replace(BIDI, '')
    .replace(LONE_SURROGATE, '\u{fffd}')
    .normalize('NFC');
}

const signs = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'символа' : 'символов'); // lang: as is

/**
 * A string of at most `max` characters, counted after cleaning. One line by default: whitespace runs become
 * one space and the edges are trimmed. `multiline` keeps line breaks, tabs and spaces as typed.
 * A text that is too long is an error, never cut.
 */
export function asString(v: unknown, max: number, path: string, out: Issue[], o: { min?: number; multiline?: boolean } = {}): string | null {
  if (typeof v !== 'string') return fail(out, path, 'type', t('ожидалась строка'));
  const text = o.multiline ? cleanText(v) : cleanLine(v);
  if (text.length > max) return fail(out, path, 'length', t`не длиннее ${max} ${signs(max)}, а здесь ${text.length}`);
  const min = o.min ?? 0;
  if (text.length < min) {
    return fail(out, path, 'length', min === 1 ? t('не может быть пустым') : t`не короче ${min} ${signs(min)}, а здесь ${text.length}`);
  }
  return text;
}

/** A whole number within `range`, ends included. */
export function asInt(v: unknown, range: readonly [number, number], path: string, out: Issue[]): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fail(out, path, 'type', t('ожидалось целое число'));
  if (!Number.isInteger(v)) return fail(out, path, 'type', t`ожидалось целое число, а здесь ${v}`);
  if (v < range[0] || v > range[1]) return fail(out, path, 'range', t`число от ${range[0]} до ${range[1]}, а здесь ${v}`);
  return v + 0;
}

/** A finite number within `range`, ends included, rounded to `decimals` places. */
export function asNumber(v: unknown, range: readonly [number, number], decimals: number, path: string, out: Issue[]): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fail(out, path, 'type', t('ожидалось число'));
  if (v < range[0] || v > range[1]) return fail(out, path, 'range', t`число от ${range[0]} до ${range[1]}, а здесь ${v}`);
  return round(v, decimals);
}

/** Adding zero turns a negative zero into a plain one: files never show "-0". */
function round(v: number, decimals: number): number {
  const k = 10 ** decimals;
  return Math.round(v * k) / k + 0;
}

/** '#rrggbb', stored in lower case. */
export function asColor(v: unknown, path: string, out: Issue[]): string | null {
  if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) return fail(out, path, 'format', t('цвет вида #rrggbb'));
  return v.toLowerCase();
}

/** Three finite numbers inside the world, rounded to millimetres. */
export function asVec3(v: unknown, path: string, out: Issue[]): Vec3 | null {
  if (!Array.isArray(v) || v.length !== 3) return fail(out, path, 'type', t('ожидались три числа [x, y, z]'));
  const p: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const n: unknown = v[i];
    if (typeof n !== 'number' || !Number.isFinite(n)) return fail(out, path, 'type', t('ожидались три числа [x, y, z]'));
    if (Math.abs(n) > LIMITS.world) return fail(out, path, 'range', t`координаты в пределах от -${LIMITS.world} до ${LIMITS.world}`);
    p[i] = round(n, 3);
  }
  return p;
}

export function asId(v: unknown, path: string, out: Issue[]): Id | null {
  if (!isId(v)) return fail(out, path, 'format', t('идентификатор: латинские буквы в нижнем регистре, цифры и дефис, до 40 знаков'));
  return v;
}

/** The id of an uploaded file of the wanted kind. That such a file exists is checked by the caller. */
export function asAssetId(v: unknown, kind: 'image' | 'model', path: string, out: Issue[]): AssetId | null {
  if (!isAssetId(v) || assetKind(v) !== kind) {
    return fail(out, path, 'format', kind === 'image' ? t('ожидался файл картинки (png, jpg или webp)') : t('ожидался файл модели (glb)'));
  }
  return v;
}

/** True for what JSON calls an object: not an array, not null, not an instance of a class. */
export function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** Real data nests under ten levels; the cap keeps a hostile value from exhausting the stack. */
const MAX_DEPTH = 64;
/** Copied by assignment, `__proto__` would become the prototype of the copy; the other two are refused in files as well. */
const PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function copyAt(v: unknown, depth: number): Json | undefined {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v + 0 : undefined;
  if (depth >= MAX_DEPTH) return undefined;
  if (Array.isArray(v)) {
    const list: Json[] = [];
    for (let i = 0; i < v.length; i++) {
      const item = copyAt(v[i], depth + 1);
      if (item === undefined) return undefined;
      list.push(item);
    }
    return list;
  }
  if (!isPlainObject(v)) return undefined;
  const copy: JsonObject = {};
  for (const key of Object.keys(v)) {
    if (PROTO_KEYS.has(key)) return undefined;
    const item = copyAt(v[key], depth + 1);
    if (item === undefined) return undefined;
    copy[key] = item;
  }
  return copy;
}

/**
 * A deep copy of a JSON value: fresh arrays and objects, keys in their order. Undefined when the value holds
 * anything JSON cannot (a function, a non-finite number, an instance of a class, a hole), a key that could
 * reach a prototype, or nests deeper than 64 levels.
 */
export function copyJson(v: unknown): Json | undefined {
  try {
    return copyAt(v, 0);
  } catch {
    return undefined;
  }
}
