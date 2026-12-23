// Media in portable files uses the same formats and binary readers as campaign uploads.

import { asString, isPlainObject } from './checkers.ts';
import { GLB_RENDER } from './glb.ts';
import { isAssetId } from './ids.ts';
import type { Issue } from './issue.ts';
import { LIMITS } from './limits.ts';
import type { AssetId } from './model.ts';
import { completeImageContainer } from './portable-images.ts';
import { completeGlbContainer } from './portable-model.ts';
import { HOOKS } from './schema.ts';
import { sniffImage, sniffKind } from './sniff.ts';

const MiB = 1024 * 1024;
/**
 * Bytes. A model is never larger than a page of the table draws (GLB_RENDER.bytes): the one cap that the check, the
 * workshop and the guide for the AI all read.
 */
export const PORTABLE_LIMITS: Readonly<{ file: number; assets: number; image: number; model: number }> = Object.freeze({
  file: 96 * MiB, assets: 64 * MiB, image: 8 * MiB, model: Math.min(32 * MiB, GLB_RENDER.bytes),
});

/** A cap in bytes as a player reads it: whole mebibytes as «N МиБ», else whole megabytes with the exact count of bytes. */
export function sizeText(bytes: number): string {
  if (bytes % MiB === 0) return `${bytes / MiB} МиБ`;
  const exact = String(bytes).replace(/\B(?=(\d{3})+$)/g, '\u00a0');
  return bytes % 1_000_000 === 0 ? `${bytes / 1_000_000} МБ (${exact} байт)` : `${exact} байт`;
}

export const PORTABLE_MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', glb: 'model/gltf-binary' } as const;

export interface PortableAsset {
  id: AssetId;
  name: string;
  mime: string;
  data: string;
}

/** Decode the bytes of a media entry that has already passed the portable reader. */
export function portableAssetBytes(asset: PortableAsset): Uint8Array<ArrayBuffer> {
  const binary = atob(asset.data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Canonical base64 has no spaces and zero unused bits in the last character before padding. */
function base64Length(data: string): number | null {
  const n = data.length;
  if (n === 0 || n % 4 !== 0) return null;
  const pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  if (/[^A-Za-z0-9+/]/.test(data.slice(0, n - pad))) return null;
  if (pad > 0 && BASE64.indexOf(data[n - pad - 1]) % (pad === 2 ? 16 : 4) !== 0) return null;
  return n / 4 * 3 - pad;
}

/** The checks of an upload on the bytes of one media file: the kind matches the extension and the container is whole. */
function checkMediaBytes(ext: keyof typeof PORTABLE_MIME, bytes: Uint8Array, fail: (code: Issue['code'], msg: string) => void): boolean {
  if (sniffKind(bytes) !== ext) {
    fail('format', 'содержимое не соответствует типу ресурса');
    return false;
  }
  if (ext === 'glb') {
    const checked = HOOKS.glb(bytes, { ...GLB_RENDER, bytes: PORTABLE_LIMITS.model });
    if (!checked.ok) {
      fail('format', checked.msg);
      return false;
    }
    if (!completeGlbContainer(bytes)) {
      fail('format', 'модель GLB повреждена: неполный блок или неверная ссылка на двоичные данные');
      return false;
    }
    return true;
  }
  const checked = sniffImage(bytes, LIMITS.imageSide.inbox);
  if (!checked.ok) {
    fail(checked.issues[0].code, checked.issues[0].msg);
    return false;
  }
  if (!completeImageContainer(bytes, ext)) {
    fail('format', 'структура картинки повреждена или обрезана');
    return false;
  }
  return true;
}

const extOf = (id: AssetId) => id.slice(id.lastIndexOf('.') + 1) as keyof typeof PORTABLE_MIME;
const capOf = (ext: keyof typeof PORTABLE_MIME) => (ext === 'glb' ? PORTABLE_LIMITS.model : PORTABLE_LIMITS.image);

/** Three slots in the look and sheet, and one portrait per record of a person. */
export const SHEET_ASSETS_MAX = LIMITS.people + 3;

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Version 1: media inside the JSON as base64. */
export function readPortableAssets(raw: unknown, out: Issue[]): PortableAsset[] {
  const assets: PortableAsset[] = [];
  if (!Array.isArray(raw)) {
    out.push({ path: '/assets', code: 'type', level: 'error', msg: 'ожидался список ресурсов' });
    return assets;
  }
  if (raw.length > SHEET_ASSETS_MAX) {
    out.push({ path: '/assets', code: 'count', level: 'error', msg: 'слишком много ресурсов для одного листа' });
    return assets;
  }
  const seen = new Set<AssetId>();
  let total = 0;
  for (const [i, entry] of raw.entries()) {
    const path = '/assets/' + i;
    const fail = (field: string, code: Issue['code'], msg: string) => {
      out.push({ path: path + field, code, msg, level: 'error' });
    };
    if (!isPlainObject(entry)) {
      fail('', 'type', 'ожидался объект ресурса');
      continue;
    }
    const { id, mime, data } = entry;
    if (!isAssetId(id)) {
      fail('/id', 'format', 'недопустимый id ресурса');
      continue;
    }
    if (seen.has(id)) {
      fail('/id', 'id', 'id ресурса встречается дважды');
      continue;
    }
    seen.add(id);
    const ext = extOf(id);
    if (typeof mime !== 'string' || mime !== PORTABLE_MIME[ext]) {
      fail('/mime', 'format', 'тип ресурса не соответствует расширению файла');
      continue;
    }
    const name = asString(entry.name, LIMITS.assetName, path + '/name', out, { min: 1 });
    if (name === null) continue;
    const cap = capOf(ext);
    if (typeof data !== 'string') {
      fail('/data', 'type', 'ожидалась строка base64');
      continue;
    }
    if (data.length > 4 * Math.ceil(cap / 3)) {
      fail('/data', 'size', 'ресурс больше ' + sizeText(cap));
      continue;
    }
    const size = base64Length(data);
    if (size === null) {
      fail('/data', 'encoding', 'неверная запись base64');
      continue;
    }
    if (size > cap) {
      fail('/data', 'size', 'ресурс больше ' + sizeText(cap));
      continue;
    }
    total += size;
    if (total > PORTABLE_LIMITS.assets) {
      fail('/data', 'size', 'общий размер ресурсов больше ' + sizeText(PORTABLE_LIMITS.assets));
      break;
    }
    const asset = { id, name, mime, data };
    if (checkMediaBytes(ext, portableAssetBytes(asset), (code, msg) => fail('/data', code, msg))) assets.push(asset);
  }
  return assets;
}

/** Version 2: the list `media` of the archive's character.json names the files of its folder media/. */
export function readMediaFiles(raw: unknown, files: ReadonlyMap<string, Uint8Array>, out: Issue[], max: number): PortableAsset[] {
  const assets: PortableAsset[] = [];
  if (!Array.isArray(raw)) {
    out.push({ path: '/media', code: 'type', level: 'error', msg: 'ожидался список файлов media' });
    return assets;
  }
  if (raw.length > max) {
    out.push({ path: '/media', code: 'count', level: 'error', msg: 'слишком много файлов в media: не больше ' + max });
    return assets;
  }
  const seen = new Set<AssetId>();
  let total = 0;
  for (const [i, entry] of raw.entries()) {
    const path = '/media/' + i;
    const fail = (field: string, code: Issue['code'], msg: string) => {
      out.push({ path: path + field, code, msg, level: 'error' });
    };
    if (!isPlainObject(entry)) {
      fail('', 'type', 'ожидался объект { id, name }');
      continue;
    }
    const { id } = entry;
    if (!isAssetId(id)) {
      fail('/id', 'format', 'недопустимый id файла');
      continue;
    }
    if (seen.has(id)) {
      fail('/id', 'id', 'файл встречается в списке дважды');
      continue;
    }
    seen.add(id);
    const name = asString(entry.name, LIMITS.assetName, path + '/name', out, { min: 1 });
    if (name === null) continue;
    const bytes = files.get('media/' + id);
    if (bytes === undefined) {
      fail('', 'missing', 'нет файла media/' + id + ' в архиве');
      continue;
    }
    const ext = extOf(id);
    const cap = capOf(ext);
    if (bytes.length > cap) {
      fail('', 'size', 'файл больше ' + sizeText(cap));
      continue;
    }
    total += bytes.length;
    if (total > PORTABLE_LIMITS.assets) {
      fail('', 'size', 'общий размер картинок и моделей больше ' + sizeText(PORTABLE_LIMITS.assets));
      break;
    }
    if (checkMediaBytes(ext, bytes, (code, msg) => fail('', code, msg))) {
      assets.push({ id, name, mime: PORTABLE_MIME[ext], data: bytesToBase64(bytes) });
    }
  }
  return assets;
}
