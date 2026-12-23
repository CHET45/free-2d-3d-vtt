// Objects that grow on demand up to a cap and are never thrown away: after warm-up a cast makes nothing new.

export interface Pool<T> {
  /** A free object made for `key`, or a new one while fewer than `cap` are in use; null at the cap. */
  acquire(key: string): T | null;
  /** False when the object is not from this pool or is already free. */
  release(item: T): boolean;
  readonly used: number;
  /** Objects in use beyond a lowered cap stay until they are released. */
  cap: number;
  /** Every object made so far, in the order it was made. */
  items(): readonly T[];
}

export function createPool<T>(make: (key: string) => T, cap: number): Pool<T> {
  const all: T[] = [];
  const keyOf = new Map<T, string>();
  const free = new Map<string, T[]>();
  const busy = new Set<T>();
  return {
    cap,
    get used() {
      return busy.size;
    },
    acquire(key) {
      if (busy.size >= this.cap) return null;
      let item = free.get(key)?.pop();
      if (item === undefined) {
        item = make(key);
        all.push(item);
        keyOf.set(item, key);
      }
      busy.add(item);
      return item;
    },
    release(item) {
      if (!busy.delete(item)) return false;
      const key = keyOf.get(item) as string;
      let list = free.get(key);
      if (!list) free.set(key, (list = []));
      list.push(item);
      return true;
    },
    items: () => all,
  };
}
