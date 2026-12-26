// The building blocks of every reader: issues, the object and list readers with their modes, and the checks of
// numbers, texts and ids that more than one collection uses.

import { asAssetId, asColor, asId, asInt, asNumber, asString, asVec3, copyJson, isPlainObject } from '../checkers.ts';
import { parseFormula } from '../dice.ts';
import type { Issue, IssueCode, Result } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import type { AssetId, AssetKind, Id, Vec3 } from '../model.ts';
import { isRigId } from '../rig.ts';
import { unitUp } from '../surface.ts';

/** Cross-reference lookups; every member optional. A missing reference in a file is a warning; in a request it is an error. */
export interface RefCtx {
  asset?(id: AssetId): AssetKind | null;
  ability?(id: Id): boolean;
  character?(id: Id): boolean;
}

// ── Building blocks ──────────────────────────────────────────────────────────

/** One more segment of a JSON pointer. */
export const at = (path: string, key: string | number) => `${path}/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`;

/** Pushes one error and answers undefined, which is what a reader answers for a value it refuses. */
export function refuse(out: Issue[], path: string, code: IssueCode, msg: string, hint?: string): undefined {
  out.push(hint === undefined ? { path, code, msg, level: 'error' } : { path, code, msg, level: 'error', hint });
  return undefined;
}

export function warn(out: Issue[], path: string, code: IssueCode, msg: string): void {
  out.push({ path, code, msg, level: 'warn' });
}

export const kept = <T>(v: T | null): T | undefined => (v === null ? undefined : v);

/** Keys that could reach a prototype once copied by assignment; a file may not use them anywhere. */
export const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** UTF-8 length of a text, without encoding it. */
function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

export function jsonBytes(v: unknown): number | null {
  try {
    const text = JSON.stringify(v);
    return typeof text === 'string' ? utf8Length(text) : null;
  } catch {
    return null;
  }
}

/** Russian noun forms after a number: 1 элемент, 2 элемента, 5 элементов. */
function counted(n: number, one: string, few: string, many: string): string {
  const tens = n % 100;
  const ones = n % 10;
  if (tens >= 11 && tens <= 14) return many;
  return ones === 1 ? one : ones >= 2 && ones <= 4 ? few : many;
}

/** After «не больше» the noun is in the genitive: singular after a number ending in 1, except 11, plural otherwise. */
export const atMost = (n: number) => `не больше ${n} ${n % 10 === 1 && n % 100 !== 11 ? 'элемента' : 'элементов'}`;

/**
 * Reads one value: what to keep, or undefined after pushing an error. `got` holds the members of the same object
 * read before this one, for a member whose rule depends on another.
 */
export type Read<T> = (v: unknown, path: string, out: Issue[], got: Record<string, unknown>) => T | undefined;

export interface Member {
  read: Read<unknown>;
  /** What an absent member becomes, or undefined after pushing an error. Without it the member is required, unless optional. */
  fallback?: (raw: Record<string, unknown>, path: string, out: Issue[]) => unknown;
  /** An absent member stays absent. */
  optional?: boolean;
}

/** Complete by type: a member without a rule does not compile. */
export type Shape<T> = { [K in keyof T]-?: Member };

/**
 * A file is lenient: an absent member takes its fallback, an unknown key is kept as a copy with a warning.
 * A request is strict: an unknown key is an error. The scene relay drops what it does not know, as it always did.
 */
export type Mode = 'file' | 'request' | 'relay';

/** The members of an object in the order of `shape`, then, in a file, the keys it does not know in the order found. */
export function readObject<T>(raw: unknown, path: string, out: Issue[], shape: Shape<T>, mode: Mode, skip: readonly string[] = []): T | undefined {
  if (!isPlainObject(raw)) return refuse(out, path, 'type', 'ожидался объект { … }');
  const members = shape as Record<string, Member>;
  const value: Record<string, unknown> = {};
  let failed = false;
  for (const key of Object.keys(members)) {
    const member = members[key];
    const where = at(path, key);
    const given = Object.hasOwn(raw, key) ? raw[key] : undefined;
    let read: unknown;
    if (given !== undefined) read = member.read(given, where, out, value);
    else if (member.optional) continue;
    else if (member.fallback) read = member.fallback(raw, where, out);
    else read = refuse(out, where, 'missing', 'нет обязательного поля');
    if (read === undefined) failed = true;
    else value[key] = read;
  }
  for (const key of Object.keys(raw)) {
    if (Object.hasOwn(members, key) || skip.includes(key) || raw[key] === undefined || mode === 'relay') continue;
    const where = at(path, key);
    const copy = mode === 'file' && !FORBIDDEN_KEYS.has(key) ? copyJson(raw[key]) : undefined;
    if (copy !== undefined) {
      warn(out, where, 'unknown-key', 'неизвестное поле (сохранится как есть)');
      value[key] = copy;
      continue;
    }
    failed = true;
    if (FORBIDDEN_KEYS.has(key)) refuse(out, where, 'unknown-key', `ключ ${JSON.stringify(key)} запрещён`);
    else if (mode === 'request') refuse(out, where, 'unknown-key', 'неизвестное поле');
    else refuse(out, where, 'format', 'значение нельзя сохранить: оно не из JSON или вложено глубже 64 уровней');
  }
  return failed ? undefined : (value as T);
}

export const text = (max: number, o: { min?: number; multiline?: boolean } = {}): Read<string> => (v, path, out) =>
  kept(asString(v, max, path, out, o));
export const int = (range: readonly [number, number]): Read<number> => (v, path, out) => kept(asInt(v, range, path, out));
export const decimal = (range: readonly [number, number], decimals: number): Read<number> => (v, path, out) =>
  kept(asNumber(v, range, decimals, path, out));
export const flag: Read<boolean> = (v, path, out) => (typeof v === 'boolean' ? v : refuse(out, path, 'type', 'ожидалось true или false'));
/** The name of a copy the server made at a removal (server/store/backups.ts), and of nothing else in the folder. */
export const removedCopy: Read<string> = (v, path, out) =>
  (typeof v === 'string' && /^\d{8}-\d{6}(?:-\d{1,3})?\.deleted\.json$/.test(v) ? v : refuse(out, path, 'format', 'ожидалось имя копии удалённого'));
export const entityId: Read<Id> = (v, path, out) => kept(asId(v, path, out));
export const color: Read<string> = (v, path, out) => kept(asColor(v, path, out));
export const vec3: Read<Vec3> = (v, path, out) => kept(asVec3(v, path, out));
export const image: Read<AssetId> = (v, path, out) => kept(asAssetId(v, 'image', path, out));
/** The normal under a figurine's feet: three finite numbers with a direction, kept as a unit vector rounded to 1e-4. */
export const surfaceUp: Read<Vec3> = (v, path, out) => {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === 'number')) return refuse(out, path, 'type', 'ожидались три числа [x, y, z]');
  return unitUp(v) ?? refuse(out, path, 'range', 'нормаль поверхности: конечные числа, не все нули');
};

export function oneOf<T extends string>(...values: T[]): Read<T> {
  const list = values.join(', ');
  return (v, path, out) => (values.includes(v as T) ? (v as T) : refuse(out, path, 'format', `одно из: ${list}`, list));
}

export function exactly<T extends string | boolean>(value: T): Read<T> {
  return (v, path, out) => (v === value ? value : refuse(out, path, 'format', `ожидалось ${JSON.stringify(value)}`));
}

export function nullable<T>(read: Read<T>): Read<T | null> {
  return (v, path, out, got) => (v === null ? null : read(v, path, out, got));
}

export function sameAs(expected: string, msg: string): Read<string> {
  return (v, path, out) => (v === expected ? expected : refuse(out, path, 'id-mismatch', msg));
}

interface ListRule {
  min?: number;
  max?: number;
  exact?: number;
  /** Items must differ: as themselves, or by this member. */
  unique?: true | string;
}

export function listOf<T>(item: Read<T>, rule: ListRule): Read<T[]> {
  return (v, path, out) => {
    if (!Array.isArray(v)) return refuse(out, path, 'type', 'ожидался список [ … ]');
    if (rule.exact !== undefined && v.length !== rule.exact) {
      return refuse(out, path, 'count', `ровно ${rule.exact} ${counted(rule.exact, 'элемент', 'элемента', 'элементов')}, а здесь ${v.length}`);
    }
    if (rule.max !== undefined && v.length > rule.max) return refuse(out, path, 'count', `${atMost(rule.max)}, а здесь ${v.length}`);
    const min = rule.min ?? 0;
    if (v.length < min) return refuse(out, path, 'count', min === 1 ? 'список не может быть пустым' : `не меньше ${min}, а здесь ${v.length}`);
    const items: T[] = [];
    const seen = new Set<string>();
    let failed = false;
    for (let i = 0; i < v.length; i++) {
      const where = at(path, i);
      const x = item(v[i], where, out, {});
      if (x === undefined) {
        failed = true;
        continue;
      }
      if (rule.unique !== undefined) {
        const key = rule.unique === true ? x : (x as Record<string, unknown>)[rule.unique];
        if (seen.has(String(key))) {
          refuse(out, rule.unique === true ? where : at(where, rule.unique), 'invariant', `повторяется: ${String(key)}`);
          failed = true;
          continue;
        }
        seen.add(String(key));
      }
      items.push(x);
    }
    return failed ? undefined : items;
  };
}

const TURN = 2 * Math.PI;
/** The largest angle on the millimetre grid inside (−π, π]: rounding π itself would step outside. */
const EDGE = Math.floor(Math.PI * 1000) / 1000;

/** Radians wrapped to (−π, π] and rounded to 3 decimals, so that reading a stored angle again leaves it as it is. */
function wrapAngle(a: number): number {
  let r = a % TURN;
  if (r > Math.PI) r -= TURN;
  else if (r <= -Math.PI) r += TURN;
  return Math.min(EDGE, Math.max(-EDGE, Math.round(r * 1000) / 1000)) + 0;
}

export const angle: Read<number> = (v, path, out) =>
  typeof v === 'number' && Number.isFinite(v) ? wrapAngle(v) : refuse(out, path, 'type', 'ожидался угол в радианах');

const TAG_RE = /^[0-9a-f]{16}$/;
export const tag = (what: string): Read<string> => (v, path, out) =>
  typeof v === 'string' && TAG_RE.test(v) ? v : refuse(out, path, 'format', `${what}: 16 знаков из 0-9 и a-f`);

export const positive = int([1, Number.MAX_SAFE_INTEGER]);
export const revision = int([0, Number.MAX_SAFE_INTEGER]);

/** A JSON object within a byte cap, as a copy: what the table relays without judging it. */
export function jsonObject(cap: number): Read<Record<string, unknown>> {
  return (v, path, out) => {
    if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект { … }');
    const copy = copyJson(v);
    if (copy === undefined) return refuse(out, path, 'format', 'значение не из JSON или вложено глубже 64 уровней');
    const bytes = utf8Length(JSON.stringify(copy));
    return bytes > cap ? refuse(out, path, 'size', `больше ${cap} байт, а здесь ${bytes}`) : (copy as Record<string, unknown>);
  };
}

/**
 * A value that the figurine or the ability code judges: a JSON object within its byte cap goes to the hook.
 * A hook that throws, or answers null without an error of its own, gets one; one that pushed an error has failed.
 */
export function judged<T>(v: unknown, cap: number, path: string, out: Issue[], hook: (issues: Issue[]) => T | null): T | undefined {
  if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект { … }');
  const bytes = jsonBytes(v);
  if (bytes === null) return refuse(out, path, 'format', 'значение не из JSON');
  if (bytes > cap) return refuse(out, path, 'size', `больше ${cap} байт, а здесь ${bytes}`);
  const issues: Issue[] = [];
  let value: T | null = null;
  let thrown = false;
  try {
    value = hook(issues);
  } catch {
    thrown = true;
  }
  for (const issue of issues) out.push(issue);
  const said = issues.some((i) => i.level === 'error');
  if (!thrown && !said && value !== null && value !== undefined) return value;
  if (thrown || !said) refuse(out, path, 'hook', 'внутренняя ошибка проверки');
  return undefined;
}

export function finish<T>(value: T | undefined, out: Issue[]): Result<T> {
  const errors = out.filter((i) => i.level === 'error');
  if (value !== undefined && errors.length === 0) return { ok: true, value, warnings: out };
  if (errors.length === 0) errors.push({ path: '', code: 'invariant', msg: 'значение не прошло проверку', level: 'error' });
  return { ok: false, issues: [...errors, ...out.filter((i) => i.level !== 'error')] };
}

/** The version key belongs to the file, never to the value: migration has read it already. */
export const FILE_KEYS = ['v'];

export const MULTILINE_NOTES = text(LIMITS.notes, { multiline: true });

/** An object whose keys `key` accepts, each value read by `value`; at most `max` keys. */
export function mapOf<T>(key: (k: string) => boolean, value: Read<T>, max: number, what: string): Read<Record<string, T>> {
  return (v, path, out) => {
    if (!isPlainObject(v)) return refuse(out, path, 'type', 'ожидался объект { … }');
    const keys = Object.keys(v);
    if (keys.length > max) return refuse(out, path, 'count', `${atMost(max)}, а здесь ${keys.length}`);
    const got: Record<string, T> = {};
    let failed = false;
    for (const k of keys) {
      if (FORBIDDEN_KEYS.has(k) || !key(k)) {
        refuse(out, at(path, k), 'format', `${what}: такого ключа нет`);
        failed = true;
        continue;
      }
      // the key goes along, for a value whose range depends on it (overrideRange)
      const x = value(v[k], at(path, k), out, { key: k });
      if (x === undefined) failed = true;
      else got[k] = x;
    }
    return failed ? undefined : got;
  };
}

export const rigId: Read<string> = (v, path, out) =>
  isRigId(v) ? v : refuse(out, path, 'format', 'латинские строчные буквы, цифры, - и _, буква первой, до 32 знаков');

/** Picks the shape of one member of a union by its tag, as `remarkOp` does. */
export function tagged<T>(tag: string, shapes: Record<string, unknown>, mode: Mode = 'request'): Read<T> {
  const names = Object.keys(shapes).join(', ');
  return (v, path, out) => {
    if (!isPlainObject(v)) return refuse(out, path, 'type', `ожидался объект { ${tag}, … }`);
    const key = v[tag];
    if (typeof key !== 'string' || !Object.hasOwn(shapes, key)) return refuse(out, at(path, tag), 'format', `одно из: ${names}`, names);
    return readObject<T>(v, path, out, shapes[key] as Shape<T>, mode);
  };
}

const failure = (scratch: Issue[]) => scratch.find((i) => i.level === 'error');

/** undefined after one warning when the thing does not read; its own warnings are kept when it does. */
export function spared<T>(read: Read<T>, what: string): (v: unknown, path: string, out: Issue[]) => T | undefined {
  return (v, path, out) => {
    const scratch: Issue[] = [];
    const value = read(v, path, scratch, {});
    const first = failure(scratch);
    if (value !== undefined && first === undefined) {
      out.push(...scratch);
      return value;
    }
    const where = first === undefined || first.path === path ? '' : ` (${first.path})`;
    warn(out, path, first?.code ?? 'invariant', `${what}: ${first?.msg ?? 'значение не прошло проверку'}${where}`);
    return undefined;
  };
}

/** Never refuses: a value that is not a list reads as empty, an item that does not read is left out. */
export function sparedList<T>(item: Read<T>, what: string): Read<T[]> {
  const one = spared(item, what);
  return (v, path, out) => {
    if (!Array.isArray(v)) {
      warn(out, path, 'type', 'ожидался список [ … ], прочитан пустой');
      return [];
    }
    const items: T[] = [];
    for (let i = 0; i < v.length; i++) {
      const x = one(v[i], at(path, i), out);
      if (x !== undefined) items.push(x);
    }
    return items;
  };
}

/** A whole number brought inside its range: a hand that typed too much costs nothing but the excess. */
export function clampedInt(range: readonly [number, number]): Read<number> {
  return (v, path, out) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return refuse(out, path, 'type', 'ожидалось целое число');
    const n = Math.min(range[1], Math.max(range[0], Math.round(v))) + 0;
    if (n !== v) warn(out, path, 'range', `число приведено к ${n}: можно от ${range[0]} до ${range[1]}`);
    return n;
  };
}

/** A member that does not read takes its default, with a warning. */
export function defaulted<T>(read: Read<T>, fallback: () => T): Read<T> {
  const one = spared(read, 'значение заменено');
  return (v, path, out) => one(v, path, out) ?? fallback();
}

/** A formula the dice module parses; kept as sent, the server parses it again. */
export const rollFormula: Read<string> = (v, path, out) => {
  const src = kept(asString(v, LIMITS.rollFormula, path, out, { min: 1 }));
  if (src === undefined) return undefined;
  const parsed = parseFormula(src);
  return parsed.ok ? src : refuse(out, path, 'format', parsed.msg, 'например 2d6+3 или 2d20kh1+5');
};
