// The browser's storage on a replay page: read as it is, written into this tab alone. The page is the GM's own table
// drawn from a recording, and what it would note down belongs to the evening watched: how far the journal was read, the
// character chosen, which section of the console is open. None of it may reach the tab where the table lives.

/** What a first visit opens by itself: the card «Как смотреть карту» has no place over a recording. */
const SEEN: ReadonlyArray<readonly [string, string]> = [['dnd3d-help-seen', '1']];

/** A storage that reads through to `real` and keeps every change to itself. */
export function storageApart(real: () => Storage): Storage {
  const own = new Map<string, string | null>(SEEN);
  let emptied = false;
  const there = (key: string): string | null => {
    if (emptied) return null;
    try {
      return real().getItem(key);
    } catch {
      return null;
    }
  };
  const keys = (): string[] => {
    const all = new Set<string>();
    try {
      if (!emptied) for (let i = 0, s = real(); i < s.length; i++) all.add(s.key(i)!);
    } catch {
      // a private window: only what this page wrote
    }
    for (const [k, v] of own) if (v === null) all.delete(k); else all.add(k);
    return [...all];
  };
  return {
    getItem: (key) => (own.has(String(key)) ? own.get(String(key))! : there(String(key))),
    setItem: (key, value) => void own.set(String(key), String(value)),
    removeItem: (key) => void own.set(String(key), null),
    clear() {
      own.clear();
      emptied = true;
    },
    key: (i) => keys()[i] ?? null,
    get length() {
      return keys().length;
    },
  };
}

/** From here on `localStorage` of this page is one apart. Called before anything of the page is mounted. */
export function keepStorageApart(page: Window & typeof globalThis = window): void {
  const own = Object.getOwnPropertyDescriptor(page, 'localStorage');
  const apart = storageApart(() => own!.get!.call(page) as Storage);
  if (own?.get && own.configurable) Object.defineProperty(page, 'localStorage', { configurable: true, enumerable: true, get: () => apart });
}
