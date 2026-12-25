// Ids of entities and assets, display names and their identity keys, and the tag that tells two texts apart.

import { LIMITS } from './limits.ts';
import type { AssetId, AssetKind, Id } from './model.ts';

export const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const ASSET_RE = /^[0-9a-f]{20}\.(png|jpg|webp|glb|mp3|ogg|m4a)$/;

/** Windows keeps these file names for devices whatever the extension, and an id becomes a file name. */
const DEVICE_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

export function isId(v: unknown): v is Id {
  return typeof v === 'string' && ID_RE.test(v) && !DEVICE_RE.test(v);
}

export function isAssetId(v: unknown): v is AssetId {
  return typeof v === 'string' && ASSET_RE.test(v);
}

export function assetKind(id: AssetId): AssetKind {
  return id.endsWith('.glb') ? 'model' : /\.(?:mp3|ogg|m4a)$/.test(id) ? 'sound' : 'image';
}

/** The only place that knows where assets are served. */
export function assetUrl(id: AssetId): string {
  return '/media/' + id;
}

const ID_SYMBOLS = '0123456789abcdefghijklmnopqrstuvwxyz';

/** 12 random characters of a-z and 0-9. */
export function newId(): Id {
  const bytes = new Uint8Array(24);
  let id = '';
  while (id.length < 12) {
    crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length && id.length < 12; i++) {
      // 252 is 7 x 36: a byte above it would make the first symbols more likely than the rest
      if (bytes[i] < 252) id += ID_SYMBOLS[bytes[i] % 36];
    }
  }
  return id;
}

const TRANSLIT = new Map(Object.entries({
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
}));

/**
 * A readable id out of a name: lower case, Russian letters transliterated, everything else a dash,
 * at most 32 characters. An empty string when nothing is left.
 */
export function slugify(name: string): string {
  let out = '';
  for (const ch of name.normalize('NFC').toLowerCase()) {
    out += /[a-z0-9]/.test(ch) ? ch : TRANSLIT.get(ch) ?? '-';
  }
  return out.replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 32).replace(/-$/, '');
}

/** `base` when it is a valid id nobody has, else base-2, base-3 and so on, else what `fresh` makes. */
export function freeId(base: string, taken: (id: Id) => boolean, fresh: () => Id): Id {
  if (isId(base) && !taken(base)) return base;
  for (let n = 2; n <= 99; n++) {
    const id = `${base}-${n}`;
    if (!isId(id)) break;
    if (!taken(id)) return id;
  }
  return fresh();
}

/** Controls, format characters (zero-width and bidi marks among them), lone surrogates and angle brackets. */
const UNSHOWABLE = /[\p{Cc}\p{Cf}\p{Cs}<>]/gu;

function strip(text: string): string {
  return text.replace(/\s+/gu, ' ').replace(UNSHOWABLE, '').replace(/ {2,}/g, ' ').trim();
}

/**
 * Composed before the strip, so that two spellings of one text lose the same characters, and again after it:
 * a character taken out from between a letter and its accent leaves the two apart. Cleaning twice changes nothing.
 */
function clean(text: string): string {
  return strip(text.normalize('NFC')).normalize('NFC');
}

/** Keys that mark who did something when it was not a player. */
const RESERVED = new Set(['gm', 'ведущий', 'inbox', 'tool']); // lang: as is

/**
 * A display name as the table shows it: composed characters, one space between words, nothing invisible,
 * at most 24 characters. An empty string when nothing usable is left or the name is kept for the table itself.
 */
export function cleanName(v: unknown): string {
  if (typeof v !== 'string') return '';
  let name = clean(v);
  if (name.length > LIMITS.playerName) {
    name = name.slice(0, LIMITS.playerName);
    const last = name.charCodeAt(name.length - 1);
    // the cut went through a pair: half of it is a character nobody can draw
    if (last >= 0xd800 && last <= 0xdbff) name = name.slice(0, -1);
    name = name.trimEnd();
  }
  // a name made of fullwidth angle brackets has an empty key: it would be nobody
  const key = nameKey(name);
  return key === '' || RESERVED.has(key) ? '' : name;
}

/** A name is a key of records («кто видит инвентарь»), and no file may hold these as keys (validate/common.ts). */
const UNKEEPABLE = new Set(['__proto__', 'constructor', 'prototype']);

/** The name a player may take at the table; files that hold an old name of this kind are still read (`cleanName`). */
export function joinName(v: unknown): string {
  const name = cleanName(v);
  return UNKEEPABLE.has(nameKey(name)) ? '' : name;
}

/**
 * Who a name is: the same for "Катя", "катя " and "КАТЯ", for "Алёна" and "Алена". A name and its cleaned form
 * have one key, and the key of a key is that key.
 */
export function nameKey(name: string): string {
  // stripped once more: the fold turns a fullwidth bracket into a plain one and a free-standing accent into a space with a mark
  const folded = strip(clean(name).normalize('NFKC').toLowerCase());
  // "ё" is "е" (U+0435) with two dots (U+0308). They come off while the letters are decomposed:
  // taken off a composed "ё", they would leave a bare "е" for the next mark to compose with
  return folded.normalize('NFKD').replace(/\u{435}\p{M}+/gu, (marks) => marks.replaceAll('\u{308}', '')).normalize('NFKC');
}

/** False when either side is empty or null. */
export function sameName(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const key = nameKey(a);
  return key !== '' && key === nameKey(b);
}

const FNV_PRIME = 0x01000193;

/**
 * 16 hex characters that change when the text changes: two FNV-1a hashes of its UTF-8 bytes, started from
 * different values. For noticing a change only, never for trust. Works on plain http, where the browser's
 * own digests are switched off.
 */
export function textTag(s: string): string {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  const add = (byte: number) => {
    a = Math.imul(a ^ byte, FNV_PRIME);
    b = Math.imul(b ^ byte, FNV_PRIME);
  };
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const low = s.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (low - 0xdc00);
        i++;
      }
    }
    if (c < 0x80) {
      add(c);
    } else if (c < 0x800) {
      add(0xc0 | (c >> 6));
      add(0x80 | (c & 63));
    } else if (c < 0x10000) {
      add(0xe0 | (c >> 12));
      add(0x80 | ((c >> 6) & 63));
      add(0x80 | (c & 63));
    } else {
      add(0xf0 | (c >> 18));
      add(0x80 | ((c >> 12) & 63));
      add(0x80 | ((c >> 6) & 63));
      add(0x80 | (c & 63));
    }
  }
  const hex = (h: number) => (h >>> 0).toString(16).padStart(8, '0');
  return hex(a) + hex(b);
}
