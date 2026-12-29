// The table in memory over any storage: the world interface, revisions per level, the world over a storage core and the
// world without files. No disk and no Node module: the character workshop runs it in the browser.

import { withFinalDefense } from '../shared/sheet-calc.ts';
import { withCursedEnergy, withEnergyResource } from '../shared/cursed-energy.ts';
import { defaultSettings, DEFAULT_SWITCHES } from '../shared/model.ts';
import type {
  Ability, AssetId, AssetMeta, CampaignSettings, Character, Id, ObjectsFile, SceneObject, Settings, Token, TurnState, Vec3,
} from '../shared/model.ts';
import type { Result } from '../shared/issue.ts';
import { emptyMask, maskActive, maskTester } from '../shared/mask.ts';
import { leaveQueue } from '../shared/turn.ts';
import type { SceneMask } from '../shared/mask.ts';
import { namesAbility, viewAbility, viewChar, viewToken } from '../shared/view.ts';
import type { AbilityLevel, Actor, CharLevel, KnownFigure, ObjectLevel, TokenLevel, WorldRead } from '../shared/view.ts';
import { emptyObjects, objectsState, objectsText } from './objects.ts';
import type { ObjectsState } from './objects.ts';
import type { DoingMark } from './doing.ts';

export interface World extends WorldRead {
  /** `hold`: a thing that went from it to the character `on`, put before: the thing is in one of the two files whenever the computer stops. */
  putChar(c: Character, hold?: { on: Id; back(c: Character): Character; kept?(): void }): void;
  dropChar(id: Id): void;
  /** `positionOnly`: a move, which takes no revision; `final` writes the table within 150 ms. */
  putToken(t: Token, o?: { positionOnly?: boolean; final?: boolean }): void;
  dropToken(id: Id): void;
  putAbility(a: Ability): void;
  dropAbility(id: Id): void;
  setSettings(s: Settings): void;
  setCampaign(c: CampaignSettings): void;
  /** A file that cannot be used holds this id: a new entity must not take it. */
  reserved(collection: 'characters' | 'abilities', id: Id): boolean;
  /** The fight; null in free mode. */
  readonly turn: TurnState | null;
  /** Stores the fight and schedules the table file soon, every time; null ends it. */
  setTurn(t: TurnState | null): void;
  /** Resolves when everything put since the last call, moves aside, is on disk or parked. */
  durable(): Promise<void>;
  /** Resolves when the writes begun before this call are over, whoever waits for them; at once when there are none. Takes nothing. */
  settled(): Promise<void>;
  /** The environment as stored. Do not mutate. */
  readonly env: ObjectsFile;
  /** Replaces it, notes a revision for every id in `touched` whose projection changed at some level, and schedules the file soon. */
  setEnv(next: ObjectsFile, touched: Iterable<Id>): void;
  /** Length of the file as last printed. */
  envBytes(): number;
  /** A copy of the state file as it is now into campaign/backups/ under the reason 'deleted'. */
  keepEnvCopy(): void;
  objects(): Iterable<SceneObject>;
  object(id: Id): SceneObject | undefined;
  envHead(): { block: boolean; handsOff?: true; seq: number; undo: string | null; redo: string | null };
  objectRev(id: Id, level: ObjectLevel): number;
  /** The scene's fog drawn by hand (shared/mask.ts). Do not mutate. */
  mask(): SceneMask;
  masked(p: Vec3): boolean;
  /** The same for one of very many points asked of once: the answer is not kept. */
  maskedOnce(x: number, z: number): boolean;
  unseen(a: Actor, p: Vec3, key?: string): boolean;
  known(a: Actor, token: Id): KnownFigure | null;
  walled(): boolean;
  /** What the walls of the 2D map hide (server/walls.ts), asked from now on; none before. */
  setWalls(s: { active(): boolean; unseen(a: Actor, p: Vec3, key?: string): boolean; floorOf?(y: number): number; known?(a: Actor, token: Id): KnownFigure | null }): void;
  /** The changes of the fog drawn by hand in this run: 0 at the start, one more for each `setMask`. */
  readonly maskRev: number;
  /** Replaces it and schedules its file soon. */
  setMask(m: SceneMask): void;
}

// ── Revisions per level ──────────────────────────────────────────────────────

type Kind = 'char' | 'token' | 'ability';
const LEVELS: Record<Kind, readonly string[]> = { char: ['card', 'sheet', 'gm'], token: ['public', 'owner', 'gm'], ability: ['public', 'gm'] };

/**
 * What a viewer at `level` sees of an entity, revision aside; for a figurine its place aside too: moves travel apart.
 * `gmOnly`: the abilities a sheet below the GM's leaves out (`gmOnlyIn`).
 */
function projection(kind: Kind, value: object, level: string, gmOnly?: (id: Id) => boolean): unknown {
  if (kind === 'char') return viewChar(value as Character, 0, level as CharLevel, gmOnly);
  if (kind === 'ability') return viewAbility(value as Ability, 0, level as AbilityLevel);
  // the way of a move is a part of the place: it travels with the moves, never as a change of the figurine
  const { path: _path, ...token } = value as Token;
  // every source named: a change of what an effect says is a change at every level
  return viewToken({ ...token, p: [0, 0, 0], ry: 0 }, 0, level as TokenLevel, { named: () => true });
}

export interface RevBook {
  rev(kind: Kind, id: Id, level: string): number;
  /**
   * The entity now holds `value`, changed at `rev`: the GM level takes `rev`, every other level one more of its own count
   * when its projection changed. A level below the GM's counts only what it sees: its numbers tell nothing of the changes
   * it never got, and an entity that goes keeps its counts, so one that comes back under the id never repeats a tag.
   */
  note(kind: Kind, id: Id, value: object, rev: number): void;
  /** The levels below the GM's of a character again, after an ability's `castBy` changed what they list. */
  renote(kind: Kind, id: Id): void;
  forget(kind: Kind, id: Id): void;
  last(kind: Kind, id: Id): object | undefined;
}

/** The sheets that name the ability, after a change of it: whether they name it below the GM's may have changed with it. */
export function renoteHolders(book: RevBook, chars: Iterable<Character>, ability: Id): void {
  for (const c of chars) if (namesAbility(c, ability)) book.renote('char', c.id);
}

/** `gmOnly`: the abilities only the GM casts, which a character's sheet below the GM's leaves out. */
export function revBook(gmOnly?: (id: Id) => boolean): RevBook {
  interface Entry { value: object | null; revs: Record<string, number>; seen: Record<string, string> }
  const book = new Map<string, Entry>();
  const look = (kind: Kind, value: object, level: string) => JSON.stringify(projection(kind, value, level, gmOnly) ?? null);
  /** The levels below the GM's: a count of their own, moved on when what they see changed. */
  const players = (kind: Kind, e: Entry, value: object) => {
    for (const level of LEVELS[kind]) {
      if (level === 'gm') continue;
      const now = look(kind, value, level);
      if (e.value !== null && e.seen[level] === now) continue;
      e.seen[level] = now;
      e.revs[level] = (e.revs[level] ?? 0) + 1;
    }
  };
  return {
    rev: (kind, id, level) => {
      const e = book.get(`${kind}:${id}`);
      return e === undefined || e.value === null ? 0 : (e.revs[level] ?? 0);
    },
    note(kind, id, value, rev) {
      const key = `${kind}:${id}`;
      const e = book.get(key) ?? { value: null, revs: {}, seen: {} };
      players(kind, e, value);
      e.revs.gm = rev;
      e.value = value;
      book.set(key, e);
    },
    renote(kind, id) {
      const e = book.get(`${kind}:${id}`);
      if (e !== undefined && e.value !== null) players(kind, e, e.value);
    },
    forget(kind, id) {
      const e = book.get(`${kind}:${id}`);
      // the counts stay, so that one coming back under the id never repeats a tag; what was seen goes
      if (e !== undefined) {
        e.value = null;
        e.seen = {};
      }
    },
    last: (kind, id) => book.get(`${kind}:${id}`)?.value ?? undefined,
  };
}

// ── The world over any storage ───────────────────────────────────────────────

/** What the world needs of a set of entities: a file collection, or a map in tests. */
export interface Bag<T> {
  get(id: Id): T | undefined;
  ids(): Id[];
  rev(id: Id): number;
  /** `hold`: what left it stays in its file until the file of the other one has it (store/collection.ts). */
  put(id: Id, value: T, hold?: { on: Id; back(value: T): T; kept?(): void }): Promise<unknown>;
  remove(id: Id): Promise<unknown>;
}

export interface Core {
  scene: string;
  settings: Settings;
  chars: Bag<Character>;
  abilities: Bag<Ability>;
  campaign(): CampaignSettings;
  putCampaign(c: CampaignSettings): Promise<unknown>;
  tokens: Map<Id, Token>;
  /** The server clock, ms; absent in a world of tests that does not give one. */
  now?: () => number;
  /** The fight as the table file held it. */
  turn: TurnState | null;
  /** Writes the figurines and the fight; `soon` within 150 ms, else within the table's gap. */
  saveTable(soon: boolean, turn: TurnState | null): Promise<unknown>;
  nextRev(): number;
  asset(id: AssetId): AssetMeta | undefined;
  reserved(collection: 'characters' | 'abilities', id: Id): boolean;
  book: RevBook;
  objects: ObjectsState;
  /** Writes the state file of the objects within 150 ms. */
  saveObjects(f: ObjectsFile): Promise<unknown>;
  /** Keeps the printed state file in the backups under the reason 'deleted'. */
  keepObjects(text: string): Promise<unknown>;
  /** The scene's fog drawn by hand as its file held it; absent: none. */
  mask?: SceneMask;
  /** Writes the file of the fog within 150 ms; absent: it lives in memory. */
  saveMask?(m: SceneMask): Promise<unknown>;
  /**
   * The note of the actions under way (doing.ts). `table`, `things`: what the two files of the scene are called in it;
   * `clean`: every file of the table is on the disk. Absent: nothing is noted.
   */
  doing?: { begin(files: readonly string[]): DoingMark; clean(): boolean; table: string; things: string };
}

export function* each<T>(bag: Bag<T>): Generator<T> {
  for (const id of bag.ids()) {
    const v = bag.get(id);
    if (v !== undefined) yield v;
  }
}

/** A character file as the world takes it: `defense` the final Защита (withFinalDefense). */
export function finalOnRead(r: Result<Character>): Result<Character> {
  return r.ok ? { ...r, value: withFinalDefense(withCursedEnergy(withEnergyResource(r.value))) } : r;
}

export function makeWorld(core: Core): World {
  let settings: Settings = { ...core.settings };
  let turn: TurnState | null = core.turn;
  const saveTable = (soon: boolean) => core.saveTable(soon, turn);
  let pending: Array<Promise<unknown>> = [];
  const writing = new Set<Promise<unknown>>();
  let mask: SceneMask = core.mask ?? emptyMask();
  let maskRev = 0;
  // a drag asks of every frame's point; the points of one mask are kept, a bounded number of them
  let tester = maskTester(mask);
  const closedAt = new Map<string, boolean>();
  let walls: Parameters<World['setWalls']>[0] | null = null;
  /**
   * The files changed in one go, before any other request runs: from the second of them on they are one action that a
   * stop of the server would leave half written, and the note says so until the last of the writes is over (doing.ts).
   */
  interface Act { files: Set<string>; writes: Array<Promise<unknown>>; mark: DoingMark | null }
  let act = null as Act | null;
  const track = (p: Promise<unknown>, file?: string) => {
    pending.push(p);
    writing.add(p);
    const over = () => void writing.delete(p);
    p.then(over, over);
    const doing = core.doing;
    if (doing === undefined || file === undefined) return;
    if (act === null) {
      const mine: Act = { files: new Set<string>(), writes: [], mark: null };
      act = mine;
      setImmediate(() => {
        if (act === mine) act = null;
        const mark = mine.mark;
        if (mark !== null) void Promise.allSettled(mine.writes).then(() => mark.end(doing.clean()));
      });
    }
    act.writes.push(p);
    if (act.files.has(file)) return;
    act.files.add(file);
    if (act.mark !== null) act.mark.add(file);
    else if (act.files.size > 1) act.mark = doing.begin([...act.files]);
  };
  const sheet = (id: Id): string => `characters/${id}.json`;
  return {
    scene: core.scene,
    ...(core.now ? { now: core.now } : {}),
    get settings() {
      return settings;
    },
    get turn() {
      return turn;
    },
    get campaign() {
      return core.campaign();
    },
    char: (id) => core.chars.get(id),
    chars: () => each(core.chars),
    token: (id) => core.tokens.get(id),
    tokens: () => [...core.tokens.values()],
    tokensOf: (char) => [...core.tokens.values()].filter((t) => t.char === char),
    ability: (id) => core.abilities.get(id),
    abilities: () => each(core.abilities),
    rev: (kind, id, level) => core.book.rev(kind, id, level),
    asset: (id) => core.asset(id),

    putChar(given, hold) {
      // `defense` of the file is the final Защита, whatever wrote the character (shared/sheet-calc.ts)
      const c = withFinalDefense(withCursedEnergy(withEnergyResource(given)));
      // a thing handed over is kept whole by the store itself (store/handover.ts)
      track(core.chars.put(c.id, c, hold), hold ? undefined : sheet(c.id));
      core.book.note('char', c.id, c, core.chars.rev(c.id));
    },
    dropChar(id) {
      track(core.chars.remove(id), sheet(id));
      core.book.forget('char', id);
    },
    putToken(t, o) {
      core.tokens.set(t.id, t);
      if (o?.positionOnly) {
        void saveTable(o.final === true);
        return;
      }
      core.book.note('token', t.id, t, core.nextRev());
      track(saveTable(true), core.doing?.table);
    },
    dropToken(id) {
      if (!core.tokens.delete(id)) return;
      core.book.forget('token', id);
      turn = leaveQueue(turn, id);
      track(saveTable(true), core.doing?.table);
    },
    putAbility(a) {
      track(core.abilities.put(a.id, a), `abilities/${a.id}.json`);
      core.book.note('ability', a.id, a, core.abilities.rev(a.id));
      renoteHolders(core.book, each(core.chars), a.id);
    },
    dropAbility(id) {
      track(core.abilities.remove(id), `abilities/${id}.json`);
      core.book.forget('ability', id);
      renoteHolders(core.book, each(core.chars), id);
    },
    setSettings(s) {
      settings = { ...s };
    },
    setCampaign(c) {
      track(core.putCampaign(c));
    },
    reserved: (collection, id) => core.reserved(collection, id),
    setTurn(t) {
      turn = t;
      track(saveTable(true), core.doing?.table);
    },
    async durable() {
      const waiting = pending;
      pending = [];
      await Promise.all(waiting);
    },
    async settled() {
      await Promise.allSettled([...writing]);
    },
    get env() {
      return core.objects.get();
    },
    setEnv(next, touched) {
      core.objects.set(next, touched);
      track(core.saveObjects(next), core.doing?.things);
    },
    envBytes: () => core.objects.bytes(),
    keepEnvCopy() {
      track(core.keepObjects(objectsText(core.objects.get())));
    },
    objects: () => core.objects.get().objects,
    object: (id) => core.objects.object(id),
    envHead: () => core.objects.head(),
    objectRev: (id, level) => core.objects.rev(id, level),
    mask: () => mask,
    masked(p) {
      // the fog is drawn by hand on the map itself, not on the floors over it
      if (!maskActive(mask) || (walls?.floorOf?.(p[1]) ?? 0) > 0) return false;
      const key = `${p[0]},${p[2]}`;
      let closed = closedAt.get(key);
      if (closed === undefined) {
        if (closedAt.size >= MASK_POINTS_KEPT) closedAt.clear();
        closed = tester(p[0], p[2]);
        closedAt.set(key, closed);
      }
      return closed;
    },
    maskedOnce: (x, z) => maskActive(mask) && tester(x, z),
    unseen: (a, p, key) => walls !== null && walls.unseen(a, p, key),
    known: (a, token) => walls?.known?.(a, token) ?? null,
    walled: () => walls !== null && walls.active(),
    setWalls(s) {
      walls = s;
    },
    get maskRev() {
      return maskRev;
    },
    setMask(m) {
      mask = m;
      maskRev++;
      tester = maskTester(m);
      closedAt.clear();
      if (core.saveMask) track(core.saveMask(m));
    },
  };
}

/** How many points the world keeps the answer of its fog for, between two changes of it. */
const MASK_POINTS_KEPT = 4096;

// ── In memory, for tests ─────────────────────────────────────────────────────

function memoryBag<T extends { id: Id }>(items: T[], nextRev: () => number): Bag<T> {
  const map = new Map<Id, { value: T; rev: number }>();
  for (const v of items) map.set(v.id, { value: v, rev: nextRev() });
  return {
    get: (id) => map.get(id)?.value,
    ids: () => [...map.keys()],
    rev: (id) => map.get(id)?.rev ?? 0,
    put(id, value, hold) {
      map.set(id, { value, rev: nextRev() });
      hold?.kept?.();
      return Promise.resolve('saved');
    },
    remove(id) {
      map.delete(id);
      return Promise.resolve('saved');
    },
  };
}

/**
 * A world without files. `reserved`: ids that a broken file holds, as `World.reserved` answers for both collections.
 * `env`: the state file of the objects, by default the empty one of the scene. `kept` receives the text of every copy
 * that `keepEnvCopy` makes.
 */
export function memoryWorld(seed: Partial<{
  chars: Character[]; tokens: Token[]; abilities: Ability[]; settings: Settings; campaign: CampaignSettings; assets: AssetMeta[];
  reserved: Id[]; turn: TurnState | null; env: ObjectsFile; kept: string[]; clock: () => number; mask: SceneMask;
  /** Looked up after `assets`: the workshop's uploads arrive while the world runs. */
  assetOf: (id: AssetId) => AssetMeta | undefined;
}> = {}): World {
  let revs = 0;
  const nextRev = () => ++revs;
  const chars = memoryBag(seed.chars ?? [], nextRev);
  const abilities = memoryBag(seed.abilities ?? [], nextRev);
  let campaign = seed.campaign ?? defaultSettings();
  const tokens = new Map((seed.tokens ?? []).map((t) => [t.id, t]));
  const assets = new Map((seed.assets ?? []).map((m) => [m.id, m]));
  const reserved = new Set(seed.reserved ?? []);
  const book = revBook((id) => abilities.get(id)?.castBy === 'gm');
  for (const c of each(chars)) book.note('char', c.id, c, chars.rev(c.id));
  for (const a of each(abilities)) book.note('ability', a.id, a, abilities.rev(a.id));
  for (const t of tokens.values()) book.note('token', t.id, t, nextRev());
  return makeWorld({
    scene: 'example',
    settings: seed.settings ?? { ...DEFAULT_SWITCHES },
    chars,
    abilities,
    campaign: () => campaign,
    putCampaign(c) {
      campaign = c;
      return Promise.resolve();
    },
    tokens,
    ...(seed.clock ? { now: seed.clock } : {}),
    turn: seed.turn ?? null,
    saveTable: () => Promise.resolve(),
    nextRev,
    asset: (id) => assets.get(id) ?? seed.assetOf?.(id),
    reserved: (_collection, id) => reserved.has(id),
    book,
    objects: objectsState(seed.env ?? emptyObjects('example')),
    saveObjects: () => Promise.resolve(),
    keepObjects(text) {
      seed.kept?.push(text);
      return Promise.resolve();
    },
    ...(seed.mask ? { mask: seed.mask } : {}),
  });
}
