// One download of a file of the table: a model of a scene or of a figurine, a picture of a standee. It is cut off when
// nothing arrives for a while, never because the whole file takes long: a model of 30 MB over a slow tunnel or a phone
// may take minutes and still be fine. What failed is told apart: the connection (another try may do) or the file.

/** A download that brings nothing for this long has broken off. */
export const STALL_MS = 30_000;
/** Answers that say "not now" rather than anything about the file: a busy server, a proxy that ran out of time. */
const ASK_AGAIN = [408, 429];

/** The connection failed, or the server said "not now": another try may do. */
export class Broken extends Error {}

/** The server has no such file (or refuses it): the id is a hash of the content, so asking again changes nothing. */
export class Missing extends Error {}

/** The file is longer than the caller takes: `bytes` is what it declared, or what had come when the cap was passed. */
export class TooBig extends Error {
  bytes: number;
  constructor(bytes: number) {
    super('too big');
    this.bytes = bytes;
  }
}

export interface DownloadOptions {
  /** Longer than this is cut off with TooBig: before the body when the length is declared, else once that much came. */
  maxBytes?: number;
  /** For tests: the silence that breaks a download off. */
  stallMs?: number;
  /** The bytes that came so far, and the length the server declared (NaN when it declared none). */
  onBytes?(got: number, of: number): void;
}

/**
 * The file at `url` as a Blob. Rejects with Broken (the connection, a stall of `STALL_MS`, a 5xx, 408 or 429), Missing
 * (any other refusal) or TooBig.
 */
export async function download(url: string, o: DownloadOptions = {}): Promise<Blob> {
  const abort = new AbortController();
  const stall = o.stallMs ?? STALL_MS;
  const max = o.maxBytes ?? Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(), stall);
  };
  alive();
  try {
    const res = await fetch(url, { signal: abort.signal });
    if (res.status >= 500 || ASK_AGAIN.includes(res.status)) throw new Broken();
    if (!res.ok) throw new Missing();
    const declared = Number(res.headers?.get('content-length') ?? NaN);
    if (declared > max) {
      abort.abort();
      throw new TooBig(declared);
    }
    alive();
    // a response without a stream to read (an old browser) comes whole, still under the timer of silence
    if (!res.body) return await res.blob();
    const pieces: BlobPart[] = [];
    let got = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.byteLength;
      if (got > max) {
        abort.abort();
        throw new TooBig(got);
      }
      pieces.push(value as BlobPart);
      o.onBytes?.(got, declared);
      alive();
    }
    return new Blob(pieces);
  } catch (err) {
    if (err instanceof Broken || err instanceof Missing || err instanceof TooBig) throw err;
    // fetch and the reader throw a TypeError for a lost connection and an AbortError for ours
    throw new Broken();
  } finally {
    clearTimeout(timer);
  }
}

/** How many tries `insist` makes, and the pause between them. */
const TRIES = 3;
const RETRY_MS = 1500;

/** Runs `get`, again after a pause while it fails with Broken; the last Broken is thrown on. */
export async function insist<T>(get: () => Promise<T>, o: { tries?: number; pauseMs?: number } = {}): Promise<T> {
  for (let left = o.tries ?? TRIES; ; ) {
    try {
      return await get();
    } catch (err) {
      if (!(err instanceof Broken) || --left <= 0) throw err;
      await new Promise((done) => setTimeout(done, o.pauseMs ?? RETRY_MS));
    }
  }
}

/** At most `n` of the jobs given to the queue run at once; the others wait in the order they came. */
export function queueOf(n: number): <T>(job: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async (job) => {
    if (running < n) running++;
    else await new Promise<void>((go) => waiting.push(go));
    try {
      return await job();
    } finally {
      // the place goes straight to the next in line, so a newcomer cannot slip in between
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}
