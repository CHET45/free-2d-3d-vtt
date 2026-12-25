// While players join by a typed name, the name belongs to the browsers that played under it. A page sends a secret of its
// own (engine/net/device.ts); of it only the digest is kept: in campaign/name-binds.json when the name owns characters or
// the GM let the browser in, else in memory and beside them in the file (`held`): the journal keeps the private rolls and
// messages of such a name over a restart (journal-store.ts), and a start frees the names it keeps nothing for. The first browser under a name is taken at its word; every other one waits until the GM lets it in (server/session.ts).

import { createHash } from 'node:crypto';
import path from 'node:path';
import { nameKey } from '../shared/ids.ts';
import type { Issue, Result } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import type { Notice } from '../shared/protocol.ts';
import { FILE_KEYS, finish, listOf, readObject, refuse, text } from '../shared/validate/common.ts';
import type { Read, Shape } from '../shared/validate/common.ts';
import type { StoreEnv } from './store/collection.ts';
import { openOwned } from './store/owned.ts';

export const BINDS_FILE = 'name-binds.json';

/** The digest of a page's secret. A page that sends none is one browser more, the same for all such pages. */
export type Print = string;
export const NO_PRINT: Print = 'none';
export const printOf = (device: string | null): Print => (device === null ? NO_PRINT : createHash('sha256').update(device, 'utf8').digest('hex'));

interface Bound { name: string; prints: Print[] }
/** `held`: the names without characters that the last run knew. */
interface BindsFile { names: Bound[]; held: Bound[] }

const PRINT_RE = /^(none|[0-9a-f]{64})$/;
const print: Read<Print> = (v, at, out) => (typeof v === 'string' && PRINT_RE.test(v) ? v : refuse(out, at, 'format', 'ожидался отпечаток браузера'));
const BOUND: Shape<Bound> = {
  name: { read: text(LIMITS.playerName, { min: 1 }) },
  prints: { read: listOf(print, { max: LIMITS.devicesPerName }) },
};
const FILE: Shape<BindsFile> = {
  names: { read: listOf((v, at, out) => readObject(v, at, out, BOUND, 'file'), { max: LIMITS.boundNames }), fallback: () => [] },
  held: { read: listOf((v, at, out) => readObject(v, at, out, BOUND, 'file'), { max: LIMITS.boundNames }), fallback: () => [] },
};
export function parseBinds(raw: unknown): Result<BindsFile> {
  const out: Issue[] = [];
  return finish(readObject(raw, '', out, FILE, 'file', FILE_KEYS), out);
}
const printed = (f: BindsFile): string => `${JSON.stringify({ v: 1, names: f.names, ...(f.held.length > 0 ? { held: f.held } : {}) }, null, 2)}\n`;

export interface NameBinds {
  /** This browser may join under a name at once: it played under it before, or nobody did. */
  knows(name: string, print: Print): boolean;
  /** The name is bound to this browser, among others it may be; a page that names no browser is never the one. */
  bound(name: string, print: Print): boolean;
  /**
   * From now on the name knows this browser. The oldest browser makes room, and so does the oldest name. A name that had
   * none in the file takes with it all that held it.
   */
  remember(name: string, print: Print): void;
  /**
   * The same as `knows` for a name without characters: nobody holds it (`keepHeld` says which outlast a start), or this browser is known.
   * While the names held are at their limit, a name none of them is waits for the GM: a crowd of made-up names must not
   * leave the next newcomer's name free for a second browser. `live`: the keys of the names that never make room (name-door.ts).
   */
  holds(name: string, print: Print, live: ReadonlySet<string>): boolean;
  /**
   * Such a name is this browser's too. At the limit of names a name nobody played under for `LIMITS.heldNameMs` and nobody
   * plays under now makes room, the longest unused first; while there is none, the new name stays unheld (and `holds` shuts it).
   */
  hold(name: string, print: Print, live: ReadonlySet<string>): void;
  /** At a start: of the names held in the last run only these stay held, the others are free again. */
  keepHeld(keys: ReadonlySet<string>): void;
  flush(): Promise<void>;
  flushSync(): void;
}

export async function openNameBinds(env: StoreEnv, onNotice: (n: Notice) => void): Promise<NameBinds> {
  const { file } = await openOwned<BindsFile>({
    file: path.join(env.campaignDir, BINDS_FILE), maxBytes: LIMITS.fileBytes.binds, collection: 'players', id: 'name-binds', backups: true,
    parse: parseBinds, print: printed, empty: () => ({ names: [], held: [] }), minGapMs: 200,
  }, env, onNotice);
  const of = (name: string): Bound | undefined => {
    const key = nameKey(name);
    return file.get().names.find((b) => nameKey(b.name) === key);
  };
  /** The names without characters: their browsers, and when somebody last played under them. */
  const held = new Map<string, { name: string; prints: Print[]; at: number }>();
  for (const { name, prints } of file.get().held) held.set(nameKey(name), { name, prints, at: env.clock() });
  const heldList = (): Bound[] => [...held.values()].map(({ name, prints }) => ({ name, prints }));
  const keepList = (): void => void file.set({ ...file.get(), held: heldList() }, { soon: true });
  /** At the limit: the names unused for long and unused now go. Whether there is room afterwards. */
  const room = (live: ReadonlySet<string>): boolean => {
    if (held.size < LIMITS.boundNames) return true;
    const old = env.clock() - LIMITS.heldNameMs;
    for (const [key, h] of held) if (h.at < old && !live.has(key)) held.delete(key);
    return held.size < LIMITS.boundNames;
  };
  const binds: NameBinds = {
    holds(name, p, live) {
      // the second device of a player the GM let in, after a change of scene
      if (of(name)?.prints.includes(p) === true) return true;
      const h = held.get(nameKey(name));
      return h === undefined ? room(live) : h.prints.includes(p);
    },
    hold(name, p, live) {
      const key = nameKey(name);
      const h = held.get(key);
      if (h === undefined) {
        if (!room(live)) return;
        held.set(key, { name, prints: [p], at: env.clock() });
        keepList();
        return;
      }
      h.at = env.clock();
      if (h.prints.includes(p)) return;
      h.prints = [...h.prints, p].slice(-LIMITS.devicesPerName);
      keepList();
    },
    keepHeld(keys) {
      const before = held.size;
      for (const key of held.keys()) if (!keys.has(key)) held.delete(key);
      if (held.size !== before) keepList();
    },
    bound: (name, p) => p !== NO_PRINT && (of(name)?.prints.includes(p) === true || held.get(nameKey(name))?.prints.includes(p) === true),
    knows(name, p) {
      const b = of(name);
      return b === undefined || b.prints.length === 0 || b.prints.includes(p);
    },
    remember(name, p) {
      binds.hold(name, p, new Set([nameKey(name)]));
      const b = of(name);
      if (b?.prints.includes(p)) return;
      const rest = file.get().names.filter((x) => x !== b);
      const before = b?.prints ?? (held.get(nameKey(name))?.prints ?? []).filter((x) => x !== p);
      const prints = [...before, p].slice(-LIMITS.devicesPerName);
      void file.set({ ...file.get(), names: [...rest, { name, prints }].slice(-LIMITS.boundNames) }, { soon: true });
    },
    flush: () => file.flush(),
    flushSync: () => file.flushSync(),
  };
  return binds;
}
