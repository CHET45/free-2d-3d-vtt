// The roster of players and their personal keys, campaign/players.json: the GM's alone, never sent to a player. Beside
// them, in the same file, the key of the screen for a television (`tv`), once the GM makes that link.
// With at least one player in it the table admits players only by their links; without it the table is as before,
// a typed name. Written through the store's guarded writes and read back when the file is edited by hand, as the
// campaign's settings are. A key is never written to a log, a line of the chronicle or a message.

import { createHash, timingSafeEqual } from 'node:crypto';
import { joinName, nameKey } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import { MERGE } from '../shared/merge.ts';
import type { HelpWhat, PlayerKey, PlayerRoster, TvKey } from '../shared/model.ts';
import type { Verdict } from '../shared/permissions.ts';
import type { ErrCode, FileAction, FileProblem, Notice, PlayersOp, TvOp } from '../shared/protocol.ts';
import { printPlayers } from '../shared/stable-json.ts';
import { newPlayerKey, parsePlayersFile } from '../shared/validate.ts';
import { openCollection } from './store/collection.ts';
import type { StoreEnv } from './store/collection.ts';

export const PLAYERS_FILE = 'players.json';
const ID = 'players';

/** Why the GM's change of the roster is refused while its file is not the server's to write. */
export const ROSTER_UNSETTLED =
  'список игроков в campaign/players.json изменён вручную или не читается: подождите, пока сервер прочтёт файл, или разберите его в «Настройках», затем повторите';

/** What a socket keeps of the key it came with: its digest, never the key. */
export type Pass = Buffer;

export const passOf = (key: string): Pass => createHash('sha256').update(key, 'utf8').digest();

export interface PlayerKeys {
  /** The roster as it is now; do not mutate. */
  list(): PlayerKey[];
  /**
   * The table admits players by their links only: the roster has a player, or its file is there but could not be read
   * yet (a broken roster never opens the table to typed names).
   */
  keyed(): boolean;
  /** The roster's name for a presented key, else null. Every entry is compared, in constant time each. */
  nameOf(pass: Pass): string | null;
  /** What the GM lets the player of this name do for him. */
  helps(name: string): readonly HelpWhat[];
  /** The key a socket came with is still the roster's key of that name. */
  holds(pass: Pass, name: string): boolean;
  /** The link of the screen for a television; null: the GM made none, or switched it off. Do not mutate. */
  tv(): TvKey | null;
  /** The key a page came with is still that link's. */
  holdsTv(pass: Pass): boolean;
  /** The GM's change of it, with the answers of `apply`; 'not-found' for the sound of a link that is not there. */
  applyTv(op: TvOp): { ok: true; wait: Promise<'saved' | 'parked'> } | { ok: false; code: ErrCode; msg?: string };
  /** A link just made whose write was parked goes again, while it is still the one: its GM was told that nothing came of it. */
  undoTv(made: TvKey | null): void;
  /**
   * The GM's change; `wait` is the write, 'parked' when the file changed meanwhile and the change did not reach it.
   * Refused ('conflict') while the file has an edit from outside not taken in, is broken or has a problem for the GM:
   * the roster merges as one unit, so the file's version would silently undo the change.
   */
  apply(op: PlayersOp): { ok: true; wait: Promise<'saved' | 'parked'> } | { ok: false; code: ErrCode; msg?: string };
  /** A change of the roster from its file. */
  onChange(fn: (n: Notice | null) => void): void;
  problems(): FileProblem[];
  onProblems(fn: () => void): void;
  resolve(action: FileAction): Promise<Verdict>;
  flush(): Promise<void>;
  flushSync(): void;
  close(): Promise<void>;
}

export async function openPlayerKeys(env: StoreEnv): Promise<PlayerKeys> {
  const store = (await openCollection<PlayerRoster>({
    name: 'players', dir: env.campaignDir, single: PLAYERS_FILE, maxBytes: LIMITS.fileBytes.players, maxCount: 1,
    parse: (raw) => parsePlayersFile(raw), print: printPlayers, merge: MERGE.players,
  }, env)).store;
  const list = (): PlayerKey[] => store.get(ID)?.players ?? [];
  /** The digests of the keys of those who may come in, made again only when the roster changes. */
  let digests: { of: PlayerKey[]; passes: Array<{ name: string; pass: Pass }> } | null = null;
  const passes = () => {
    const now = list();
    if (digests?.of !== now) digests = { of: now, passes: now.filter((p) => joinName(p.name) !== '').map((p) => ({ name: p.name, pass: passOf(p.key) })) };
    return digests.passes;
  };
  const tv = (): TvKey | null => store.get(ID)?.tv ?? null;
  let tvPass: { of: TvKey; pass: Pass } | null = null;
  const put = (players: PlayerKey[]) => store.put(ID, { ...(store.get(ID) ?? {}), players });
  const find = (name: string) => list().findIndex((p) => nameKey(p.name) === nameKey(name));

  return {
    list,
    keyed: () => list().length > 0 || (!store.has(ID) && store.problems().length > 0),
    nameOf(pass) {
      let found: string | null = null;
      // no early exit: how long the search takes says nothing about which entry, or whether one, matched
      for (const p of passes()) if (timingSafeEqual(p.pass, pass) && found === null) found = p.name;
      return found;
    },
    helps: (name) => list()[find(name)]?.helps ?? [],
    holds(pass, name) {
      const p = passes().find((x) => nameKey(x.name) === nameKey(name));
      return p !== undefined && timingSafeEqual(p.pass, pass);
    },
    tv,
    holdsTv(pass) {
      const now = tv();
      if (now === null) return false;
      if (tvPass?.of !== now) tvPass = { of: now, pass: passOf(now.key) };
      return timingSafeEqual(tvPass.pass, pass);
    },
    applyTv(op) {
      if (!store.settled(ID)) return { ok: false, code: 'conflict', msg: ROSTER_UNSETTLED };
      const { tv: was, ...rest } = store.get(ID) ?? { players: [] };
      if (op.kind === 'off') return { ok: true, wait: was === undefined ? Promise.resolve('saved') : store.put(ID, rest) };
      if (op.kind === 'sound' && was === undefined) return { ok: false, code: 'not-found' };
      const { sound: heard, ...held } = was ?? { key: '' };
      const sound = op.kind === 'sound' ? op.on : heard === true;
      return { ok: true, wait: store.put(ID, { ...rest, tv: { ...held, ...(op.kind === 'new' ? { key: newPlayerKey() } : {}), ...(sound ? { sound: true as const } : {}) } }) };
    },
    undoTv(made) {
      const { tv: now, ...rest } = store.get(ID) ?? { players: [] };
      if (made !== null && now?.key === made.key) void store.put(ID, rest);
    },
    apply(op) {
      if (!store.settled(ID)) return { ok: false, code: 'conflict', msg: ROSTER_UNSETTLED };
      const now = list();
      const at = find(op.name);
      if (op.kind === 'add') {
        if (at >= 0) return { ok: false, code: 'taken' };
        const names = [op.name];
        for (const n of op.also ?? []) if (find(n) < 0 && !names.some((x) => nameKey(x) === nameKey(n))) names.push(n);
        if (now.length + names.length > LIMITS.players) return { ok: false, code: 'limit' };
        return { ok: true, wait: put([...now, ...names.map((name) => ({ name, key: newPlayerKey() }))]) };
      }
      if (at < 0) return { ok: false, code: 'not-found' };
      // what the player may do for the GM goes with the link: a new one may be given to somebody else
      if (op.kind === 'rekey') return { ok: true, wait: put(now.map((p, i) => (i === at ? { name: p.name, key: newPlayerKey() } : p))) };
      if (op.kind === 'helps') return { ok: true, wait: put(now.map(({ name, key, ...p }, i) => ({ name, key, ...(i !== at ? p : op.helps.length > 0 ? { helps: op.helps } : {}) }))) };
      return { ok: true, wait: put(now.filter((_, i) => i !== at)) };
    },
    onChange(fn) {
      store.on((_id, _kind, _fields, notice) => fn(notice));
    },
    problems: () => store.problems(),
    onProblems: (fn) => store.onProblems(fn),
    resolve: (action) => store.resolve(ID, action),
    flush: () => store.flush(),
    flushSync: () => store.flushSync(),
    async close() {
      await store.flush();
      store.close();
      await store.poller.tick();
    },
  };
}
