// Which pictures and sounds the files of a campaign name. An evening's record may be hundreds of megabytes, so a file is read in
// pieces, and once: what it names is remembered until the file changes.

import { createReadStream } from 'node:fs';
import { fewAtOnce } from './few-at-once.ts';
import { absent } from './store/atomic.ts';

/** A picture or a sound of campaign/assets/, and a picture the console put beside map.json (scenes.ts). */
const NAMED_RE = /map-[0-9a-f]{8}\.(?:png|jpg|webp)|[0-9a-f]{20}\.(?:png|jpg|webp|mp3|ogg|m4a)/g;
/** No name is longer: so much of a piece is read again with the next one. */
const LONGEST = 24;
/** A file of the last seconds may change once more within the step of its clock: it is read every time. */
const SETTLED_MS = 2_000;
/** So much is read and searched in one go, and by so many files at a time: more holds the table while the GM looks. */
const PIECE = 1 << 18;
const AT_ONCE = 4;

export interface TextFile { file: string; size: number; at: number }

export interface Names {
  /** Names met in each of these files. One that cannot be read stops the search: what it names is not known; one that is gone names nothing. */
  of(files: readonly TextFile[]): Promise<Map<string, ReadonlySet<string>>>;
}

async function read(file: string): Promise<ReadonlySet<string>> {
  const names = new Set<string>();
  let tail = '';
  try {
    for await (const piece of createReadStream(file, { encoding: 'latin1', highWaterMark: PIECE }) as AsyncIterable<string>) {
      const text = tail + piece;
      for (const m of text.matchAll(NAMED_RE)) names.add(m[0]);
      tail = text.slice(-LONGEST);
    }
  } catch (e) {
    if (!absent(e)) throw e;
  }
  return names;
}

export function openNames(clock: () => number = Date.now): Names {
  let known = new Map<string, { size: number; at: number; names: ReadonlySet<string> }>();
  return {
    async of(files) {
      const next: typeof known = new Map();
      const out = new Map<string, ReadonlySet<string>>();
      await fewAtOnce(files, async ({ file, size, at }) => {
        const had = known.get(file);
        const names = had && had.size === size && had.at === at ? had.names : await read(file);
        out.set(file, names);
        if (clock() - at > SETTLED_MS) next.set(file, { size, at, names });
      }, AT_ONCE);
      known = next;
      return out;
    },
  };
}
