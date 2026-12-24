// The pictures of the floors a page has left: each takes up to 64 MB unpacked, more than a phone can hold of a whole house.
// One nobody looks at is let go after a while, so that a glance at another floor and back loads nothing anew.

/** So long after a floor was left its picture is kept, ms. */
export const LEFT_MS = 20_000;

/** @param free lets go of what `key` names. Answers with what to call after every change: what is held now and what of it is needed. */
export function createLeft<K>(free: (key: K) => void, ms = LEFT_MS): (held: Iterable<K>, needed: (key: K) => boolean) => void {
  const waits = new Map<K, ReturnType<typeof setTimeout>>();
  return (held, needed) => {
    const now = new Set(held);
    for (const [key, timer] of waits) {
      if (now.has(key) && !needed(key)) continue;
      clearTimeout(timer);
      waits.delete(key);
    }
    for (const key of now) {
      if (needed(key) || waits.has(key)) continue;
      waits.set(key, setTimeout(() => {
        waits.delete(key);
        free(key);
      }, ms));
    }
  };
}
