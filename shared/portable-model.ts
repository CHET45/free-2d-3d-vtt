// Check the GLB container and buffer ranges before handing the payload to the model loader.

import { isPlainObject } from './checkers.ts';
import { LIMITS } from './limits.ts';
import { glbJsonRange } from './sniff.ts';

const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const MESHOPT = ['EXT_meshopt_compression', 'KHR_meshopt_compression'] as const;

function binLength(bytes: Uint8Array, jsonEnd: number): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let length = 0;
  for (let at = jsonEnd; at < bytes.length;) {
    if (at + 8 > bytes.length) return null;
    const size = view.getUint32(at, true);
    const type = view.getUint32(at + 4, true);
    const end = at + 8 + size;
    if (size % 4 !== 0 || end > bytes.length || type === JSON_CHUNK) return null;
    if (type === BIN_CHUNK) {
      if (at !== jsonEnd) return null;
      length = size;
    }
    at = end;
  }
  return length;
}

function integer(value: unknown, min: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
}

function dataBufferLength(uri: unknown): number | null {
  if (typeof uri !== 'string') return null;
  const header = /^data:application\/(?:octet-stream|gltf-buffer);base64,/i.exec(uri);
  if (!header) return null;
  try {
    return atob(decodeURIComponent(uri.slice(header[0].length))).length;
  } catch {
    return null;
  }
}

interface BufferSize {
  declared: number;
  /** A required meshopt extension can use a placeholder for uncompressed bytes. */
  embedded: boolean;
}

function bufferSizes(raw: unknown, bin: number): BufferSize[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  const sizes: BufferSize[] = [];
  for (const [i, buffer] of raw.entries()) {
    if (!isPlainObject(buffer) || !integer(buffer.byteLength, 1)) return null;
    const declared = buffer.byteLength;
    const embedded = buffer.uri !== undefined || i === 0;
    if (buffer.uri !== undefined) {
      const actual = dataBufferLength(buffer.uri);
      if (actual === null || actual < declared) return null;
    } else if (i === 0 && (bin < declared || bin - declared > 3)) {
      return null;
    }
    sizes.push({ declared, embedded });
  }
  return sizes;
}

function checkRange(view: unknown, sizes: BufferSize[]): BufferSize | null {
  if (!isPlainObject(view) || !integer(view.buffer, 0) || !integer(view.byteLength, 1)) return null;
  const buffer = sizes[view.buffer];
  const offset = view.byteOffset === undefined ? 0 : view.byteOffset;
  return buffer && integer(offset, 0) && offset <= buffer.declared - view.byteLength ? buffer : null;
}

function validBufferViews(json: Record<string, unknown>, bin: number): boolean {
  const sizes = bufferSizes(json.buffers, bin);
  if (sizes === null) return false;
  const views = json.bufferViews === undefined ? [] : json.bufferViews;
  if (!Array.isArray(views)) return false;
  const required = Array.isArray(json.extensionsRequired) ? json.extensionsRequired : [];
  for (const view of views) {
    const fallback = checkRange(view, sizes);
    if (fallback === null || !isPlainObject(view)) return false;
    const extensions = view.extensions;
    let hasRequiredCompression = false;
    if (isPlainObject(extensions)) {
      for (const name of MESHOPT) {
        if (!Object.hasOwn(extensions, name)) continue;
        if (!checkRange(extensions[name], sizes)?.embedded) return false;
        hasRequiredCompression ||= required.includes(name);
      }
    }
    if (!fallback.embedded && !hasRequiredCompression) return false;
  }
  return true;
}

/** Validate embedded binary structure. Accessor and texture decoding belong to the model loader. */
export function completeGlbContainer(bytes: Uint8Array): boolean {
  const range = glbJsonRange(bytes, bytes.length, LIMITS.glbJsonBytes);
  if (!range.ok || range.value.length % 4 !== 0) return false;
  const { start, length } = range.value;
  const end = start + length;
  const bin = binLength(bytes, end);
  if (bin === null) return false;
  try {
    const json: unknown = JSON.parse(UTF8.decode(bytes.subarray(start, end)).replace(/[\0 ]+$/, ''));
    return isPlainObject(json) && validBufferViews(json, bin);
  } catch {
    return false;
  }
}
