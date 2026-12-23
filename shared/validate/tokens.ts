// The layout of a 2D scene, scenes/<scene>/tokens.json (shared/layout.ts): read by `node tools/campaign.mjs place`
// and checked by `node tools/campaign.mjs check`. Lenient as every file: an absent member takes its default, an unknown
// key is kept with a warning.

import { isPlainObject } from '../checkers.ts';
import { layoutKey } from '../layout.ts';
import type { LayoutChar, LayoutFile, LayoutToken } from '../layout.ts';
import type { Issue, Result } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import {
  at, decimal, entityId, FILE_KEYS, finish, flag, int, listOf, MULTILINE_NOTES, nullable, oneOf, readObject, refuse, text, warn,
} from './common.ts';
import type { Read, Shape } from './common.ts';

/** A picture beside the layout: a relative path of plain names, png, jpg or webp. */
const PICTURE_RE = /^(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:png|jpe?g|webp)$/i;
const picture: Read<string> = (v, path, out) =>
  typeof v === 'string' && PICTURE_RE.test(v) && !v.split('/').includes('..')
    ? v
    : refuse(out, path, 'format', 'путь к картинке от папки сцены: латинские буквы, цифры, - _ . и /, файл png, jpg или webp', 'например tokens/lot01.webp');

const CHAR: Shape<LayoutChar> = {
  id: { read: entityId },
  name: { read: text(LIMITS.charName, { min: 1 }) },
  kind: { read: oneOf('npc', 'pc'), fallback: () => 'npc' },
  template: { read: flag, fallback: () => false },
  image: { read: nullable(picture), fallback: () => null },
  scale: { read: decimal(LIMITS.scale, 2), fallback: () => 1 },
  subtitle: { read: text(LIMITS.subtitle), fallback: () => '' },
  gmNotes: { read: MULTILINE_NOTES, fallback: () => '' },
  hp: { read: nullable(int(LIMITS.hpMax)), fallback: () => null },
  existing: { read: flag, fallback: () => false },
};

const layoutChar: Read<LayoutChar> = (v, path, out) => {
  const c = readObject(v, path, out, CHAR, 'file');
  if (c?.kind === 'pc' && c.template) return refuse(out, at(path, 'template'), 'invariant', 'персонаж игрока не бывает шаблоном');
  return c;
};

const pair = (range: readonly [number, number], what: string): Read<[number, number]> => (v, path, out) => {
  if (!Array.isArray(v) || v.length !== 2) return refuse(out, path, 'type', `ожидались два числа: ${what}`);
  const a = decimal(range, 4)(v[0], at(path, 0), out, {});
  const b = decimal(range, 4)(v[1], at(path, 1), out, {});
  return a === undefined || b === undefined ? undefined : [a, b];
};

const TOKEN: Shape<LayoutToken> = {
  char: { read: entityId },
  uv: { read: pair([0, 1], '[доля слева, доля сверху] картинки карты, от 0 до 1'), optional: true },
  at: { read: pair([0, LIMITS.world], '[x, z] в метрах от левого верхнего угла карты'), optional: true },
  label: { read: nullable(text(LIMITS.label, { min: 1 })), fallback: () => null },
  hidden: { read: flag, fallback: () => false },
};

const layoutToken: Read<LayoutToken> = (v, path, out) => {
  const t = readObject(v, path, out, TOKEN, 'file');
  if (t === undefined) return undefined;
  if ((t.uv === undefined) === (t.at === undefined)) return refuse(out, path, 'invariant', 'место фишки одно: uv (доли картинки) или at (метры)');
  return t;
};

const LAYOUT: Shape<LayoutFile> = {
  characters: { read: listOf(layoutChar, { max: LIMITS.characters, unique: 'id' }), fallback: () => [] },
  tokens: { read: listOf(layoutToken, { max: LIMITS.tokens }), fallback: () => [] },
};

/** tokens.json as `place` takes it: every figurine of a character the file lists, no two with one character and label. */
export function parseLayoutFile(raw: unknown): Result<LayoutFile> {
  const out: Issue[] = [];
  if (isPlainObject(raw) && raw.v !== undefined && raw.v !== 1) {
    return finish<LayoutFile>(refuse(out, '/v', 'version', 'версия файла раскладки — 1'), out);
  }
  const file = readObject(raw, '', out, LAYOUT, 'file', FILE_KEYS);
  if (file === undefined) return finish<LayoutFile>(undefined, out);
  const chars = new Set(file.characters.map((c) => c.id));
  const seen = new Set<string>();
  let failed = false;
  file.tokens.forEach((t, i) => {
    if (!chars.has(t.char)) {
      refuse(out, `/tokens/${i}/char`, 'ref', 'этого персонажа нет в списке characters файла');
      failed = true;
    }
    const key = layoutKey(t.char, t.label);
    if (seen.has(key)) {
      refuse(out, `/tokens/${i}/label`, 'invariant', 'фишка с тем же персонажем и подписью уже есть: по ним place узнаёт фишку на столе, дайте ей свою подпись');
      failed = true;
    }
    seen.add(key);
  });
  const used = new Set(file.tokens.map((t) => t.char));
  file.characters.forEach((c, i) => {
    if (!used.has(c.id)) warn(out, `/characters/${i}`, 'ref', 'у персонажа нет ни одной фишки в раскладке');
  });
  return finish(failed ? undefined : file, out);
}
