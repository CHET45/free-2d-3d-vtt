// Work on many files, a few of them at a time. Hundreds of questions to the disk sent in one go hold the whole table for a
// fifth of a second on Windows: the sending itself takes that long. A few at a time are no slower.

/** How many files are asked about at once: as many as Node has threads for them. */
const FEW = 4;

/** `fn` of every item, `width` of them at a time; the answers in the order of the items. The first failure ends it. */
export async function fewAtOnce<T, R>(items: readonly T[], fn: (item: T) => Promise<R>, width = FEW): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length && !failed) {
      const i = next++;
      try {
        out[i] = await fn(items[i]);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  }));
  return out;
}
