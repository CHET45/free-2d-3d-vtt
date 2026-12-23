// Pictures for standees: fetched once, kept at reduced size and measured for transparency.

import type { AssetId } from '../../../shared/model.ts';
import type { VisualEnv } from './types.ts';
import { trackLoad } from '../../loading/track.ts';
import { t } from '../../../shared/i18n.ts';

/** `retry` is true for failures of the network, false for failures of the file itself. The message is Russian. */
export type LoadError = Error & { retry: boolean };

export interface AlphaInfo {
  /** Share of pixels with alpha under 128, 0..1. */
  clearShare: number;
  /** Box of pixels with alpha of 128 or more, 0..1: [x0, y0, x1, y1]. The whole picture when no pixel is. */
  opaqueBox: [number, number, number, number];
}

const NO_LINK = t('Картинка не загрузилась: нет связи');
const NO_FILE = t('Картинка не загрузилась: файла нет на сервере');
const BROKEN = t('Картинка не загрузилась: файл повреждён');

const TIMEOUT_MS = 20_000;
/** Answers that say "not now" rather than anything about the file: a busy server, a proxy that ran out of time. */
const ASK_AGAIN = [408, 429];
const PROBE_SIDE = 64;
/** Decoded pictures kept at hand. A baked texture outlives its picture, so this only has to cover re-bakes. */
const KEPT = 12;
/** A picture is decoded at full size before it is reduced: on a phone a dozen of those at once is too much memory. */
const DECODES_AT_ONCE = 2;

function loadError(message: string, retry: boolean): LoadError {
  return Object.assign(new Error(message), { retry });
}

function isLoadError(err: unknown): err is LoadError {
  return err instanceof Error && typeof (err as Partial<LoadError>).retry === 'boolean';
}

/** Pure: RGBA pixels of a probe. */
export function measureAlpha(rgba: Uint8ClampedArray, width: number, height: number): AlphaInfo {
  let clear = 0;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0, i = 3; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      if (rgba[i] < 128) {
        clear++;
        continue;
      }
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return { clearShare: clear > 0 ? 1 : 0, opaqueBox: [0, 0, 1, 1] };
  return { clearShare: clear / (width * height), opaqueBox: [x0 / width, y0 / height, (x1 + 1) / width, (y1 + 1) / height] };
}

let probe: CanvasRenderingContext2D | null = null;

/** Draws the bitmap into a 64 x 64 canvas and measures it. */
export function probeAlpha(bitmap: ImageBitmap): AlphaInfo {
  if (probe === null) {
    const canvas = document.createElement('canvas');
    canvas.width = PROBE_SIDE;
    canvas.height = PROBE_SIDE;
    // every probe is read back: without the hint the canvas lives on the GPU and each read stalls the frame
    probe = canvas.getContext('2d', { willReadFrequently: true });
  }
  // a browser that refuses the context leaves the picture unmeasured: it is framed as an opaque one
  if (probe === null) return { clearShare: 0, opaqueBox: [0, 0, 1, 1] };
  probe.clearRect(0, 0, PROBE_SIDE, PROBE_SIDE);
  probe.imageSmoothingQuality = 'high';
  probe.drawImage(bitmap, 0, 0, PROBE_SIDE, PROBE_SIDE);
  return measureAlpha(probe.getImageData(0, 0, PROBE_SIDE, PROBE_SIDE).data, PROBE_SIDE, PROBE_SIDE);
}

let decoding = 0;
const queue: Array<() => void> = [];

async function inTurn<T>(decode: () => Promise<T>): Promise<T> {
  if (decoding < DECODES_AT_ONCE) decoding++;
  else await new Promise<void>((go) => queue.push(go));
  try {
    return await decode();
  } finally {
    // the place goes straight to the next in line, so a newcomer cannot slip in between
    const next = queue.shift();
    if (next) next();
    else decoding--;
  }
}

async function reduce(full: ImageBitmap, width: number, height: number): Promise<ImageBitmap> {
  const small = await createImageBitmap(full, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' }).catch(() => null);
  if (small !== null) {
    if (small.width === width && small.height === height) return small;
    // an older browser takes the options and returns the picture as it was
    small.close();
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (g === null) throw loadError(BROKEN, false);
  g.imageSmoothingQuality = 'high';
  g.drawImage(full, 0, 0, width, height);
  return createImageBitmap(canvas);
}

async function decode(blob: Blob, maxSide: number): Promise<ImageBitmap> {
  let full: ImageBitmap;
  try {
    full = await createImageBitmap(blob);
  } catch {
    throw loadError(BROKEN, false);
  }
  const longest = Math.max(full.width, full.height);
  if (longest <= maxSide) return full;
  const k = maxSide / longest;
  try {
    return await reduce(full, Math.max(1, Math.round(full.width * k)), Math.max(1, Math.round(full.height * k)));
  } catch {
    throw loadError(BROKEN, false);
  } finally {
    full.close();
  }
}

async function download(url: string, maxSide: number): Promise<ImageBitmap> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  let blob: Blob;
  try {
    const res = await fetch(url, { signal: abort.signal });
    if (res.status >= 500 || ASK_AGAIN.includes(res.status)) throw loadError(NO_LINK, true);
    // an id is a hash of the content: an answer about the file itself will not change
    if (!res.ok) throw loadError(NO_FILE, false);
    blob = await res.blob();
  } catch (err) {
    throw isLoadError(err) ? err : loadError(NO_LINK, true);
  } finally {
    clearTimeout(timer);
  }
  return inTurn(() => decode(blob, maxSide));
}

interface Kept {
  promise: Promise<ImageBitmap>;
  bitmap: ImageBitmap | null;
  /** The download has ended, in a picture or in a failure of the file. */
  settled: boolean;
}

/**
 * Oldest first. A dropped bitmap is closed in a later task: whoever waits on its load bakes it in a promise callback,
 * and every such callback runs before the next task.
 */
const kept = new Map<string, Kept>();

function touch(key: string): Kept | undefined {
  const entry = kept.get(key);
  if (entry) {
    kept.delete(key);
    kept.set(key, entry);
  }
  return entry;
}

/**
 * Fetches, decodes, and reduces to `maxSide` on the longer side (createImageBitmap with resizeWidth / resizeHeight;
 * canvas fallback): the size and the orientation are known only once the file is decoded. Cached per (id, maxSide);
 * calls that overlap share one download. Rejects with a LoadError.
 */
export function loadBitmap(id: AssetId, maxSide: number, env: Pick<VisualEnv, 'assetUrl'>): Promise<ImageBitmap> {
  const key = `${id}|${maxSide}`;
  const known = touch(key);
  if (known) return known.promise;
  const entry: Kept = { promise: trackLoad(download(env.assetUrl(id), maxSide)), bitmap: null, settled: false };
  kept.set(key, entry);
  for (const [oldest, held] of kept) {
    if (kept.size <= KEPT) break;
    // a page that loads holds more pictures on their way than this keeps: whoever asks next must share the download
    if (!held.settled) continue;
    kept.delete(oldest);
    const dropped = held.bitmap;
    if (dropped) setTimeout(() => dropped.close(), 0);
  }
  entry.promise.then(
    (bitmap) => {
      entry.bitmap = bitmap;
      entry.settled = true;
    },
    (err: LoadError) => {
      entry.settled = true;
      // only a failure of the file itself is remembered
      if (err.retry && kept.get(key) === entry) kept.delete(key);
    },
  );
  return entry.promise;
}

/** The picture when it has already been decoded at that size and is still at hand; nothing is fetched. */
export function cachedBitmap(id: AssetId, maxSide: number): ImageBitmap | null {
  return touch(`${id}|${maxSide}`)?.bitmap ?? null;
}
