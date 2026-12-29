// The files of a folder at a start: read a few ahead, taken in one by one and in their order. The campaign has hundreds of
// them, and on a busy computer or a slow disk each trip there waited for the one before.

/** No more files than this are open, or read and not taken in yet, in all the folders together: a file may be megabytes. */
export const AHEAD = 8;

let free = AHEAD;
const queue: Array<() => void> = [];

/** In the order asked. Whoever holds a place gives it back without asking for another, so nobody waits for good. */
const place = (): Promise<void> => {
  if (free > 0) {
    free--;
    return Promise.resolve();
  }
  return new Promise((done) => queue.push(done));
};
const giveBack = (): void => {
  const next = queue.shift();
  if (next) next();
  else free++;
};

/** `read` for a few names at once, `take` for each in the order of the names, after the one before is done. What either throws ends it. */
export async function readAhead<R>(names: readonly string[], read: (name: string, at: number) => Promise<R>, take: (name: string, r: R) => Promise<void>): Promise<void> {
  const ahead: Array<Promise<R>> = [];
  let next = 0;
  const begin = (): void => {
    const at = next++;
    const one = place().then(() => read(names[at], at));
    // what fails is heard in its turn
    one.catch(() => {});
    ahead.push(one);
  };
  try {
    for (const name of names) {
      while (next < names.length && ahead.length < AHEAD) begin();
      await take(name, await ahead[0]);
      ahead.shift();
      giveBack();
    }
  } finally {
    for (const one of ahead) void one.then(giveBack, giveBack);
  }
}
