// A folder of JSON files as a set of live entities: characters, abilities, the campaign settings.
// Memory is what the table serves and it changes at once; the file follows through guarded writes. An edit made
// outside the server comes back through the poller and is merged field by field. A file that cannot be used never
// replaces the live value and is never written over without a decision of the GM.

import { readFileSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { isId } from '../../shared/ids.ts';
import type { Issue, Result } from '../../shared/issue.ts';
import { locate } from '../../shared/json-locate.ts';
import { LIMITS } from '../../shared/limits.ts';
import { changedPaths, deepEqual, merge3 } from '../../shared/merge.ts';
import type { MergeSpec } from '../../shared/merge.ts';
import { migrate, SCHEMA } from '../../shared/migrate.ts';
import type { Collection, Id } from '../../shared/model.ts';
import type { Verdict } from '../../shared/permissions.ts';
import type { FileAction, FileProblem, Notice } from '../../shared/protocol.ts';
import { decodeJsonText } from '../../shared/validate.ts';
import { readAhead } from './ahead.ts';
import { ARRIVING_MS, givenUp, inPlace, makeFolder, onReturn, readCapped, removeGuarded, replaceGuarded, replaceGuardedSync, settleFlight, sha256 } from './atomic.ts';
import type { Flight, ReadResult, ReplaceOptions, ReplaceResult } from './atomic.ts';
import type { BackupReason, Backups, Pending } from './backups.ts';
import { openHandover } from './handover.ts';
import type { Given, Rest } from './handover.ts';
import { pollDir } from './poll.ts';
import type { DirPoller, FileStat } from './poll.ts';

export interface StoreEnv {
  campaignDir: string;
  /** Same volume as the campaign, outside the polled folders. */
  tmpDir: string;
  backups: Backups;
  clock(): number;
  nextRev(): number;
  log(line: string): void;
  /** Interval of the folder pollers; 0: no timer, the owner calls tick(). */
  pollMs: number;
  /** No file is held longer than this between two writes, whatever its `minGapMs`; absent in play. */
  maxGapMs?: number;
  /** After the folder was away: a file that may have been edited by hand meanwhile gave way to the table. `rel`: the file; `kept`: the folder its bytes are in. */
  overwritten?(rel: string, kept: string): void;
}

export interface CollectionSpec<T extends object> {
  name: Collection;
  dir: string;
  /** null: every '<id>.json' in dir; a string: exactly that file, id = its base name ('settings'). */
  single: string | null;
  maxBytes: number;
  maxCount: number;
  /** After migration. */
  parse(raw: Record<string, unknown>, id: Id): Result<T>;
  print(value: T): string;
  merge: MergeSpec;
}

/**
 * What left this entity went to another one of the folder. Until the file of that one has it, the file of this one keeps it as
 * well: a computer that stops between the two writes never finds the thing in neither. In both it is for that moment only:
 * the next start takes it out of this one (handover.ts).
 */
export interface Hold<T> {
  /** The one it went to, whose put comes first. */
  on: Id;
  /** The value with what left it back in its place. */
  back(value: T): T;
  /** The file of the other one has it. Not called when that one is gone. */
  kept?(): void;
}

export type ChangeKind = 'added' | 'outside' | 'merged' | 'removed';

export interface FileCollection<T extends object> {
  /** Do not mutate the result. */
  get(id: Id): T | undefined;
  /** 0 for an entity that is not there. */
  rev(id: Id): number;
  ids(): Id[];
  has(id: Id): boolean;
  /**
   * A put of this id would go to its file now: no edit of the file from outside waits to be taken in, the file is not
   * broken or in use, and none of its problems waits for the GM. A value merged as one unit (the roster of players)
   * asks this first, so that an edit waiting on disk cannot silently undo the change.
   */
  settled(id: Id): boolean;
  /** Replace the value in memory, mark it dirty, start the write. Resolves when it is durable or parked. */
  put(id: Id, next: T, hold?: Hold<T>): Promise<'saved' | 'parked'>;
  /** Drops the entity and moves its file into backups as .deleted. 'parked': the file could not be taken away and the entity comes back. */
  remove(id: Id): Promise<'saved' | 'parked'>;
  problems(): FileProblem[];
  /** 'not-found': the file has no such way out now. 'stale': the file changed again. 'internal': it could not be written. */
  resolve(id: Id, action: FileAction): Promise<Verdict>;
  /** Changes that came from disk. `fields`: changed pointers. */
  on(fn: (id: Id, kind: ChangeKind, fields: string[], notice: Notice | null) => void): void;
  onProblems(fn: () => void): void;
  poller: DirPoller;
  /** Resolves when every file job queued so far is done; a file that was in use is tried once more first. */
  flush(): Promise<void>;
  /**
   * For a process that is exiting: writes what is dirty and can be written, without backups. Edits a file cannot take
   * (broken, changed outside, in use) go to backups as .pending, as they do at close.
   */
  flushSync(): void;
  /** An edit in the memory is neither in its file nor beside it in backups. */
  unsaved(): boolean;
  /** A file, relative to the campaign, whose last write failed: its edit waits in memory. */
  stuck(): string | null;
  close(): void;
}

export interface LoadReport { loaded: number; problems: FileProblem[] }

/** Tests only. */
export interface StoreProbe {
  /** Passed to every guarded replace. */
  fault?: ReplaceOptions['fault'];
  /** Called before a file of the store is read; what it throws is taken as the error of the read. */
  readFault?(file: string): void;
  delaysMs?: readonly number[];
  /** Pause before a write to a file in use is tried again. Default 2000; 0: only flush() tries again. */
  retryMs?: number;
  /** A file of the server's own (owned.ts) in use at open is waited for this long before the start is refused. Default 15000. */
  openWaitMs?: number;
}

/** The largest file that is read whole to keep a copy of it before the server puts its own bytes in its place. */
export const COPY_MAX_BYTES = 64_000_000;
/** So often what is to go into two files is made anew when one of them was written meanwhile. */
const TRIES = 3;
const BUSY_RETRY_MS = 2_000;
const BUSY_PROBLEM_MS = 10_000;

export type Stored<T> =
  /** `from`: the schema version of the bytes; lower than the code's when they were migrated. */
  | { ok: true; value: T; warnings: Issue[]; from: number }
  | { ok: false; issues: Issue[] };

const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** A moment for a line of the server, by its clock on the wall: «24.12.2026, 21:40». */
export const localMoment = (ms: number): string => new Date(ms).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
/** Errors before warnings, and no more than a problem can carry: each kept issue costs a scan of the text. */
const firstIssues = (issues: Issue[]) =>
  [...issues.filter((i) => i.level === 'error'), ...issues.filter((i) => i.level !== 'error')].slice(0, LIMITS.issuesPerFile);
const UNEXPLAINED: Issue = { path: '', code: 'invariant', msg: 'файл не прошёл проверку', level: 'error' };

/**
 * The bytes of a stored file as a value: decoding, migration, the parser of the collection, and line and column
 * for every issue whose pointer can be found in the text. Never throws; a refusal always names at least one issue.
 */
export function parseStored<T>(
  bytes: Uint8Array,
  maxBytes: number,
  collection: Collection,
  parse: (raw: Record<string, unknown>) => Result<T>,
): Stored<T> {
  try {
    const decoded = decodeJsonText(bytes, maxBytes);
    if (!decoded.ok) return { ok: false, issues: decoded.issues.length > 0 ? firstIssues(decoded.issues) : [UNEXPLAINED] };
    const migrated = migrate(collection, decoded.value);
    if (!migrated.ok) return { ok: false, issues: [migrated.issue] };
    // pointers address the migrated object; in the text of an older version they may name another place
    const sameVersion = migrated.from === SCHEMA[collection];
    let text: string | undefined;
    const placed = (issues: Issue[]) =>
      firstIssues(issues).map((issue) => {
        if (!sameVersion || issue.line !== undefined) return issue;
        text ??= new TextDecoder().decode(bytes);
        const at = locate(text, issue.path);
        return at ? { ...issue, line: at.line, col: at.col } : issue;
      });
    const parsed = parse(migrated.raw);
    if (parsed.ok) return { ok: true, value: parsed.value, warnings: placed([...decoded.warnings, ...parsed.warnings]), from: migrated.from };
    const issues = placed([...parsed.issues, ...decoded.warnings]);
    return { ok: false, issues: issues.length > 0 ? issues : [UNEXPLAINED] };
  } catch (e) {
    return { ok: false, issues: [{ path: '', code: 'hook', msg: `проверка файла прервалась: ${textOf(e)}`, level: 'error' }] };
  }
}

function deepFreeze<V>(value: V): V {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

interface Entry<T> {
  value: T;
  /** Deep-frozen value as of `diskTag`; null when it was never on disk. */
  synced: T | null;
  /** Hash of the bytes last read or written; null when the file does not exist. */
  diskTag: string | null;
  rev: number;
  dirty: boolean;
  /** 'broken': the file cannot be used, edits stay in memory. 'busy': the file is in use, the write is tried again. */
  parked: null | 'broken' | 'busy';
  /** Schema version of the file while it is older than the code's: its bytes get a copy before the first rewrite. */
  oldVersion: number | null;
  /** Counts the puts; `saved`: the last one its file has. */
  puts: number;
  saved: number;
  /** Counts what `holds` let go of; `freedSaved`: how much of that its file is without. */
  freed: number;
  freedSaved: number;
  /** What left it and is not in the file of the other one yet. */
  holds: Array<Hold<T> & { entry: Entry<T>; put: number }>;
  /** The value that is in the file but for `holds`. */
  within?: T;
  /** The value last kept in backups as .pending, so that the same edits are copied once. */
  pendingKept?: T;
  /** The file name of that copy, until the edits are in the file after all. */
  pendingCopy?: string;
}

interface Slot<T> {
  id: Id;
  name: string;
  file: string;
  /** Relative to campaign/, forward slashes. */
  rel: string;
  entry: Entry<T> | null;
  /** The file cannot be used, or stays in use. */
  problem: FileProblem | null;
  /** Warnings of the last parse of the file; gone once the server writes the file itself. */
  notes: FileProblem | null;
  /** Edits an earlier run could not write, offered to the GM until he takes them or turns them down. `seen`: since when. */
  offer: (Pending<T> & { seen: number }) | null;
  /** Hash of the bytes `problem` was found in; null when they were not read. */
  brokenTag: string | null;
  /** A write found bytes it did not expect: the poller owes a reconcile, and nothing is written before it. */
  outsidePending: boolean;
  /** The folder of the campaign was away since the file was looked at: whatever it says now, the memory is newer. */
  older: boolean;
  /** The bytes another copy of the folder came with: the GM was told of them with all the others. */
  cameWith: string | null;
  busySince: number | null;
  retry: ReturnType<typeof setTimeout> | null;
  /** The write that has not started yet; later puts join it. */
  queued: Promise<'saved' | 'parked'> | null;
  /** The write that is putting bytes in place right now: their hash and value, and what the entity had counted by then. `seen`: a flush at once found them in the file and went on from there. */
  writing: (Flight & { tag: string; synced: T; puts: number; freed: number; seen: boolean }) | null;
  /** Removals asked for in the app whose job has not finished. Until it has, that job alone decides about the file. */
  removing: number;
  chain: Promise<void>;
}

type NoticeKind = 'added' | 'changed' | 'removed' | 'override';

/** What a notice says, per collection: `t` is the entity's name, `draft` whether it reads as a draft. */
const WORDING: Partial<Record<Collection, Record<NoticeKind, (t: string, draft: boolean) => string>>> = {
  characters: {
    added: (t) => `Новый персонаж из файла: «${t}»`,
    changed: (t) => `Персонаж «${t}» изменён в файле`,
    removed: (t) => `Файл персонажа «${t}» удалён: за столом его больше нет`,
    override: (t) => `Персонаж «${t}»: одно и то же изменили и в файле, и за столом. Взята версия из файла, версия стола сохранена в backups`,
  },
  abilities: {
    added: (t, draft) => `Новая способность: «${t}»${draft ? ' (черновик)' : ''}`,
    changed: (t) => `Способность «${t}» изменена в файле`,
    removed: (t) => `Файл способности «${t}» удалён: за столом её больше нет`,
    override: (t) => `Способность «${t}»: одно и то же изменили и в файле, и за столом. Взята версия из файла, версия стола сохранена в backups`,
  },
  settings: {
    added: () => 'Настройки кампании взяты из файла',
    changed: () => 'Настройки кампании изменены в файле',
    removed: () => 'Файл настроек кампании удалён',
    override: () => 'Настройки кампании: одно и то же изменили и в файле, и за столом. Взята версия из файла, версия стола сохранена в backups',
  },
  players: {
    added: () => 'Список игроков взят из файла',
    changed: () => 'Список игроков изменён в файле',
    removed: () => 'Файл списка игроков удалён: игроки снова входят по нику',
    override: () => 'Список игроков: его изменили и в файле, и за столом. Взята версия из файла, версия стола сохранена в backups',
  },
};

const NOTICE: Record<NoticeKind, { code: Notice['code']; level: Notice['level'] }> = {
  added: { code: 'file-added', level: 'info' },
  changed: { code: 'file-changed', level: 'info' },
  removed: { code: 'file-removed', level: 'warn' },
  override: { code: 'merge-override', level: 'warn' },
};

export async function openCollection<T extends object>(
  spec: CollectionSpec<T>,
  env: StoreEnv,
  probe: StoreProbe = {},
): Promise<{ store: FileCollection<T>; report: LoadReport }> {
  const slots = new Map<Id, Slot<T>>();
  /** Problems of '.json' files whose name is not an id, by file name. */
  const strays = new Map<string, FileProblem>();
  /** Names of files that were not loaded because the folder holds more than `maxCount`. */
  const overflow = new Set<string>();
  let crowd: FileProblem | null = null;
  const changeFns: Array<(id: Id, kind: ChangeKind, fields: string[], notice: Notice | null) => void> = [];
  const problemFns: Array<() => void> = [];
  let closed = false;
  /** Writes that begin after the write of another file. */
  const following = new Set<Promise<unknown>>();
  /** Ids removed at this table: an older copy of the folder still has their files. */
  const removed = new Set<Id>();
  /** performance.now() until which files of another, older copy of the folder may still arrive. */
  let arrivingTill = -Infinity;
  /** The same for a file of what was removed here while the folder was away. */
  let buriedTill = -Infinity;

  /** The writes of files that hang on one another go one by one: each of them knows what the others have by then. */
  let turn: Promise<unknown> = Promise.resolve();
  /** Counts the flushes at once: a write that waited through one has bytes of before it, also where the file looks the same. */
  let flushes = 0;
  /** The replaces that are no write of an entity: a flush at once lets none of them land after it. */
  const loose = new Set<Flight>();

  const relOf = (file: string) => path.relative(env.campaignDir, file).split(path.sep).join('/');
  const accept = (name: string) => (spec.single !== null ? name === spec.single : name.toLowerCase().endsWith('.json'));
  const parseFile = (bytes: Uint8Array, id: Id) => parseStored(bytes, spec.maxBytes, spec.name, (raw) => spec.parse(raw, id));
  const handover = await openHandover({
    ...env,
    fits: (name, text) => {
      const id = idOf(name);
      return id !== null && parseFile(Buffer.from(text, 'utf8'), id).ok;
    },
  }, spec.name, spec.dir);
  /** Files a thing may be in twice, till the next start: the GM alone can tell where it belongs. */
  const torn = new Set(handover.torn);

  function idOf(name: string): Id | null {
    const id = name.endsWith('.json') ? name.slice(0, -5) : '';
    return isId(id) ? id : null;
  }

  function slotOf(id: Id): Slot<T> {
    let slot = slots.get(id);
    if (!slot) {
      const name = `${id}.json`;
      const file = path.join(spec.dir, name);
      slot = {
        id, name, file, rel: relOf(file), entry: null, problem: null, notes: null, offer: null, brokenTag: null,
        outsidePending: false, older: false, cameWith: null, busySince: null, retry: null, queued: null, writing: null, removing: 0, chain: Promise.resolve(),
      };
      slots.set(id, slot);
    }
    return slot;
  }

  const read = (slot: Pick<Slot<T>, 'file'>, maxBytes: number) => {
    const fault = probe.readFault;
    return readCapped(slot.file, maxBytes, fault ? () => fault(slot.file) : undefined);
  };
  /** The load: a file read ahead, until its turn is over. */
  const early = new Map<string, ReadResult>();

  /** All file work on one entity goes through one chain, so a write and a reconcile of one file never interleave. */
  function run<R>(slot: Slot<T>, job: () => Promise<R>, lost: R): Promise<R> {
    const done = slot.chain.then(job).catch((e) => {
      env.log(`Сбой хранилища (${slot.rel}): ${textOf(e)}`);
      return lost;
    });
    slot.chain = done.then(() => {});
    return done;
  }

  function emit(id: Id, kind: ChangeKind, fields: string[], notice: Notice | null): void {
    for (const fn of changeFns) {
      try {
        fn(id, kind, fields, notice);
      } catch (e) {
        env.log(`Сбой при разборе изменения (${spec.name}/${id}): ${textOf(e)}`);
      }
    }
  }

  function problemsChanged(): void {
    for (const fn of problemFns) {
      try {
        fn();
      } catch (e) {
        env.log(`Сбой при рассылке списка проблем (${spec.name}): ${textOf(e)}`);
      }
    }
  }

  function noticeOf(kind: NoticeKind, slot: Slot<T>, value: T, fields?: string[]): Notice {
    const seen = value as { name?: unknown; status?: unknown };
    const title = typeof seen.name === 'string' && seen.name !== '' ? seen.name : slot.id;
    const generic: Record<NoticeKind, string> = {
      added: `Новый файл: ${slot.rel}`,
      changed: `Файл ${slot.rel} изменён снаружи`,
      removed: `Файл ${slot.rel} удалён`,
      override: `Файл ${slot.rel}: одно и то же изменили и в файле, и за столом. Взята версия из файла, версия стола сохранена в backups`,
    };
    const text = WORDING[spec.name]?.[kind](title, seen.status === 'draft') ?? generic[kind];
    return { ...NOTICE[kind], text, file: slot.rel, ...(fields ? { fields } : {}) };
  }

  function problemOf(slot: Slot<T>, kind: FileProblem['kind'], issues: Issue[], rest: Pick<FileProblem, 'level' | 'serving' | 'pending' | 'actions'>): FileProblem {
    return {
      file: slot.rel, kind, issues: issues.slice(0, LIMITS.issuesPerFile), at: env.clock(),
      entity: { collection: spec.name, id: slot.id }, ...rest,
    };
  }

  function notesOf(slot: Slot<T>, warnings: Issue[]): FileProblem | null {
    if (warnings.length === 0) return null;
    return problemOf(slot, 'schema', warnings, { level: 'warn', serving: 'last-good', pending: false, actions: [] });
  }

  /** What the GM is told of the file: its problem or its warnings, and the edits an earlier run left in backups. */
  function shownOf(slot: Slot<T>): FileProblem | null {
    let p = slot.problem ?? slot.notes;
    if (torn.has(slot.name)) {
      const twice: Issue = { path: '', code: 'ref', msg: 'передача вещи оборвалась вместе с сервером, а листы после этого изменились: вещь может лежать у двоих, проверьте', level: 'warn' };
      p = p ? { ...p, issues: [twice, ...p.issues].slice(0, LIMITS.issuesPerFile) } : problemOf(slot, 'schema', [twice], { level: 'warn', serving: slot.entry ? 'last-good' : 'nothing', pending: false, actions: [] });
    }
    if (!slot.offer) return p;
    const base = p ?? { ...problemOf(slot, 'schema', [], { level: 'warn', serving: slot.entry ? 'last-good' : 'nothing', pending: false, actions: [] }), at: slot.offer.seen };
    // a file that cannot be read now, or one of a newer version, takes nothing
    const ways: FileAction[] = base.kind === 'version' || base.kind === 'busy' ? [] : ['take-unsaved', 'drop-unsaved'];
    return { ...base, actions: [...ways, ...base.actions], unsaved: { at: slot.offer.at } };
  }

  /** The .pending copy is offered no more; a failure means at most that the next start offers it again. */
  function decide(slot: Slot<T>, name: string, older: boolean): boolean {
    try {
      env.backups.decided(spec.name, slot.id, name, older);
      return true;
    } catch (e) {
      env.log(`Копия несохранённых правок ${slot.rel} не отмечена: ${textOf(e)}`);
      return false;
    }
  }

  /** After the file or the value changed: edits kept as .pending that are in the file by now are not offered again. */
  function landed(slot: Slot<T>): void {
    const entry = slot.entry;
    if (entry && !entry.dirty && entry.pendingCopy !== undefined) {
      decide(slot, entry.pendingCopy, false);
      delete entry.pendingCopy;
      delete entry.pendingKept;
      if (!slot.offer) handover.wait(slot.name, null);
    }
    if (entry && slot.offer && deepEqual(entry.value, slot.offer.value)) {
      decide(slot, slot.offer.name, true);
      // what came with these edits and went on with them is not in them: whoever gave it first keeps it while nobody takes it
      if (handover.gave(slot.name, slot.offer.name).length > 0) forgetOffer(slot);
      else {
        slot.offer = null;
        handover.wait(slot.name, null);
      }
      problemsChanged();
    }
  }

  /** Edits an earlier run could not write are told of at the start: neither the file nor the copy is changed by it. */
  async function findUnsaved(): Promise<void> {
    try {
      for (const id of await env.backups.withPending(spec.name)) {
        if (!isId(id) || (spec.single !== null && spec.single !== `${id}.json`)) continue;
        const found = await env.backups.newestPending(spec.name, id, (bytes) => parseFile(bytes, id));
        if (!found) continue;
        const slot = slotOf(id);
        slot.offer = { ...found, value: deepFreeze(found.value), seen: env.clock() };
      }
      for (const slot of slots.values()) {
        const found = slot.offer;
        landed(slot);
        if (found && slot.offer) env.log(`Остались несохранённые правки ${slot.rel} от ${localMoment(found.at)}: взять их или оставить файл как есть можно в «Настройках» на странице ведущего`);
      }
    } catch (e) {
      env.log(`Несохранённые правки в backups/${spec.name} не проверены: ${textOf(e)}`);
    }
  }

  function busyProblem(slot: Slot<T>, error: string): FileProblem {
    const entry = slot.entry;
    return problemOf(slot, 'busy', [{ path: '', code: 'missing', msg: error, level: 'error' }], {
      level: 'error', serving: entry ? 'last-good' : 'nothing', pending: entry?.dirty ?? false, actions: [],
    });
  }

  /** The file is in use. It becomes a problem of the GM only when that lasts. */
  function stillBusy(slot: Slot<T>, error: string): void {
    slot.busySince ??= env.clock();
    if (env.clock() - slot.busySince < BUSY_PROBLEM_MS || slot.problem?.kind === 'busy') return;
    slot.problem = busyProblem(slot, error);
    problemsChanged();
  }

  function clearRetry(slot: Slot<T>): void {
    if (slot.retry) clearTimeout(slot.retry);
    slot.retry = null;
  }

  function retryLater(slot: Slot<T>): void {
    const ms = probe.retryMs ?? BUSY_RETRY_MS;
    if (ms <= 0 || slot.retry || closed) return;
    slot.retry = setTimeout(() => {
      slot.retry = null;
      if (slot.entry?.parked === 'busy') void enqueueWrite(slot);
    }, ms);
    slot.retry.unref();
  }

  /** A copy in backups must not stop the table from saving: a failure is logged and the work goes on. */
  async function keepCopy(slot: Slot<T>, bytes: Uint8Array, reason?: BackupReason): Promise<boolean> {
    try {
      await env.backups.keep(spec.name, slot.id, bytes, reason);
      return true;
    } catch (e) {
      env.log(`Не удалось сохранить копию ${slot.rel} в backups: ${textOf(e)}`);
      return false;
    }
  }

  const occupied = () => {
    let n = 0;
    for (const slot of slots.values()) if (slot.entry || slot.problem) n++;
    return n;
  };

  /** A place became free: the files that did not fit are looked at again, in name order. */
  function admitOverflow(): void {
    let free = spec.maxCount - occupied();
    for (const name of [...overflow].sort()) {
      if (free-- <= 0) break;
      poller.kick(name);
    }
  }

  function setCrowd(on: boolean): void {
    if (on === (crowd !== null)) return;
    crowd = on
      ? {
          file: relOf(spec.dir), kind: 'count', level: 'error', at: env.clock(), entity: null, serving: 'nothing', pending: false, actions: [],
          issues: [{ path: '', code: 'count', msg: `в папке больше ${spec.maxCount} файлов: лишние не загружены`, level: 'error' }],
        }
      : null;
    problemsChanged();
  }

  function onChanged(name: string, present: boolean): void {
    if (closed) return;
    const id = idOf(name);
    if (id === null) {
      if (present === strays.has(name)) return;
      if (present) {
        strays.set(name, {
          file: relOf(path.join(spec.dir, name)), kind: 'name', level: 'error', at: env.clock(), entity: null, serving: 'nothing', pending: false, actions: [],
          issues: [{ path: '', code: 'name', msg: 'имя файла должно быть id: строчные латинские буквы, цифры и дефис, например bolotnik-2.json', level: 'error' }],
        });
      } else {
        strays.delete(name);
      }
      problemsChanged();
      return;
    }
    const slot = slots.get(id);
    if (!slot || (!slot.entry && !slot.problem)) {
      if (present && occupied() >= spec.maxCount) {
        overflow.add(name);
        setCrowd(true);
        return;
      }
      if (overflow.delete(name)) setCrowd(overflow.size > 0);
      if (!present && !slot) return;
    }
    const target = slotOf(id);
    void run(target, () => reconcile(target), undefined);
  }

  /** The holds of an entity that still stand; the rest is forgotten. */
  function standing(entry: Entry<T>): Entry<T>['holds'] {
    const over = entry.holds.filter((h) => slots.get(h.on)?.entry !== h.entry || !h.entry.dirty || h.entry.saved >= h.put);
    if (over.length === 0) return entry.holds;
    entry.holds = entry.holds.filter((h) => !over.includes(h));
    entry.freed += over.length;
    delete entry.within;
    for (const h of over) if (slots.get(h.on)?.entry === h.entry) h.kept?.();
    return entry.holds;
  }

  /** The value as its file takes it now. */
  const forFile = (entry: Entry<T>): T => standing(entry).reduceRight((v, h) => h.back(v), entry.value);

  /** A file was written, or an entity went: those that kept something for it in their files are written without it. */
  function released(): void {
    for (const slot of slots.values()) {
      const entry = slot.entry;
      if (!entry || entry.holds.length === 0) continue;
      const before = entry.holds.length;
      if (standing(entry).length === before) continue;
      if (entry.dirty && entry.parked === null && !slot.outsidePending) void enqueueWrite(slot);
    }
  }

  function enqueueWrite(slot: Slot<T>): Promise<'saved' | 'parked'> {
    if (slot.queued) return slot.queued;
    const entry = slot.entry;
    const queued: Promise<'saved' | 'parked'> = run(
      slot,
      async () => {
        if (slot.queued === queued) slot.queued = null;
        // queued for an entity that is gone since, removed in the app or with its file deleted outside. An entity made
        // again under the same id queues a write of its own, which must not run here, ahead of a removal in the chain
        if (slot.entry !== entry) return 'parked';
        return write(slot);
      },
      'parked',
    );
    slot.queued = queued;
    return queued;
  }

  /** Something is on its way to this entity or from it, and not in both files yet. */
  const hangs = (slot: Slot<T>): boolean => handover.names(slot.name) || slot.entry?.holds.length !== 0 || slot.entry.freed > slot.entry.freedSaved
    || [...slots.values()].some((s) => s.entry?.holds.some((h) => h.on === slot.id));

  /**
   * What is left to do once this one has the bytes with the hash `tag`, which hold its puts up to `puts`: the files that have a
   * thing which is in the file of another one by then. One that is brought up to its value so has what came to it as well,
   * and others are to let go of that in turn.
   */
  function follows(slot: Slot<T>, tag: string, puts: number): Rest[] {
    const has = new Map([[slot, puts]]);
    const next = new Map<Slot<T>, { left: number; rest: Rest }>();
    for (let more = true; more;) {
      more = false;
      for (const s of slots.values()) {
        const entry = s.entry;
        if (!entry?.dirty) continue;
        const left = entry.holds.filter((h) => {
          const on = slots.get(h.on);
          return on?.entry === h.entry && (has.get(on) ?? h.entry.saved) < h.put;
        });
        const owes = s !== slot && entry.freed > entry.freedSaved;
        if (left.length === (next.get(s)?.left ?? (owes ? -1 : entry.holds.length))) continue;
        const value = left.reduceRight((v, h) => h.back(v), entry.value);
        const was = s === slot ? [tag] : [entry.diskTag, s.writing?.tag ?? null].filter((x) => x !== null);
        // one that takes no write keeps what it has, and nothing counts on it
        if (was.length === 0 || !valid(value, s.id)) continue;
        next.set(s, { left: left.length, rest: { name: s.name, was, text: spec.print(value) } });
        has.set(s, entry.puts);
        more = true;
      }
    }
    return [...next.values()].map((x) => x.rest);
  }

  async function write(slot: Slot<T>): Promise<'saved' | 'parked'> {
    const { entry } = slot;
    // one that has no part in it waits for nobody and makes no plan: the plans stand in the order of the writes in `turn`
    if (!entry || !hangs(slot)) return writeNow(slot, true);
    const mine = turn.then(() => (slot.entry === entry ? writeNow(slot) : 'parked'));
    turn = mine.catch(() => {});
    return mine;
  }

  async function writeNow(slot: Slot<T>, alone = false): Promise<'saved' | 'parked'> {
    const entry = slot.entry;
    if (!entry || entry.parked === 'broken' || slot.outsidePending) return 'parked';
    if (!entry.dirty) return 'saved';
    clearRetry(slot);
    const { value, puts } = entry;
    const written = forFile(entry);
    const { holds, freed } = entry;
    if (written !== value) {
      if (entry.within === value) return 'parked';
      if (!valid(written, slot.id)) {
        env.log(`Файл ${slot.rel} ждёт: переданная вещь ещё не записана у получателя`);
        return 'parked';
      }
    }
    const bytes = Buffer.from(spec.print(written), 'utf8');
    const synced = deepFreeze(structuredClone(written));
    const tag = sha256(bytes);
    if (!alone && handover.about(slot.name, entry.diskTag, tag, follows(slot, tag, puts))) {
      const { diskTag } = entry;
      const flushed = flushes;
      await handover.keep();
      if (slot.entry !== entry || entry.diskTag !== diskTag || slot.outsidePending || flushes !== flushed) {
        // changed outside, removed or written by a flush meanwhile: these bytes are of before
        handover.failed(slot.name, tag);
        return writeNow(slot);
      }
    }
    const flight = { tag, synced, puts, freed, seen: false, moving: null, stopped: false };
    slot.writing = flight;
    const r = await replaceGuarded(slot.file, bytes, entry.diskTag, {
      tmpDir: env.tmpDir,
      delaysMs: probe.delaysMs,
      fault: probe.fault,
      flight,
      onBefore: async (old) => {
        if (!old) return;
        await keepCopy(slot, old, entry.oldVersion === null ? undefined : `v${entry.oldVersion}`);
      },
    });
    slot.writing = null;
    if (r.state === 'written') {
      poller.wrote(slot.name, r);
      handover.written(slot.name, r.tag);
    } else handover.failed(slot.name, tag);
    // removed in the app while the bytes were on their way: the removal that waits in the chain takes the file
    if (slot.entry !== entry) return 'parked';
    // a flushSync came in between: it knows whether these bytes got there, and wrote what is newer. Unless they got there
    // after it had waited in vain: the file holds the server's own bytes then, nobody's edit, and what is newer goes over them.
    // A closed table writes nothing more: what is newer waits in backups
    if (flight.stopped && (closed || r.state !== 'written' || flight.seen)) return entry.dirty ? 'parked' : 'saved';
    if (r.state === 'changed') {
      // an outside edit won the race and is never written over: the poller delivers it once the file rests
      slot.outsidePending = true;
      poller.kick(slot.name);
      return 'parked';
    }
    if (r.state === 'busy') {
      entry.parked = 'busy';
      stillBusy(slot, r.error);
      retryLater(slot);
      return 'parked';
    }
    entry.diskTag = r.tag;
    entry.synced = synced;
    entry.oldVersion = null;
    entry.parked = null;
    entry.dirty = entry.value !== written;
    entry.saved = puts;
    entry.freedSaved = freed;
    // with a hold that was let go of meanwhile the file is to be written again, without the thing
    if (written !== value && entry.holds === holds) entry.within = value;
    slot.busySince = null;
    landed(slot);
    released();
    // the warnings belong to the bytes now on disk: a replaced portrait no longer points nowhere
    const check = parseFile(bytes, slot.id);
    if (!check.ok) env.log(`Файл ${slot.rel} записан, но не читается обратно: ${check.issues[0].msg}`);
    const notes = check.ok ? notesOf(slot, check.warnings) : null;
    const sameNotes = deepEqual(slot.notes?.issues ?? null, notes?.issues ?? null);
    if (slot.problem || !sameNotes) {
      slot.problem = null;
      if (!sameNotes) slot.notes = notes;
      problemsChanged();
    }
    // a put that came while the file was in use started no write of its own
    if (entry.dirty && entry.within !== entry.value) void enqueueWrite(slot);
    return entry.within === value ? 'parked' : 'saved';
  }

  const away = (slot: Slot<T>): boolean => {
    try {
      inPlace(slot.file);
      return false;
    } catch {
      return true;
    }
  };

  /** After the folder was away: the value of the table goes over whatever the file holds, and those bytes are kept. */
  async function takeBack(slot: Slot<T>, first = false): Promise<void> {
    const entry = slot.entry;
    if (closed || slot.removing > 0 || !slot.older) return;
    const later = () => poller.kick(slot.name);
    if (!entry) {
      slot.older = false;
      return later();
    }
    const flushed = flushes;
    const r = await read(slot, COPY_MAX_BYTES);
    if (slot.removing > 0 || slot.entry !== entry || flushes !== flushed) return later();
    if (r.state === 'busy' || (r.state === 'missing' && away(slot))) {
      if (r.state === 'busy') stillBusy(slot, r.error);
      return later();
    }
    const tag = r.state === 'ok' ? r.tag : null;
    // broken as it was before, and the GM has not said what to do with it
    if (tag !== null && tag === slot.brokenTag) {
      slot.older = false;
      return;
    }
    if (tag !== entry.diskTag || r.state === 'too-big') {
      if (r.state === 'too-big' || (r.state === 'ok' && !(await keepCopy(slot, r.bytes, 'outside')))) {
        // without a copy nothing is written over it
        slot.older = false;
        slot.outsidePending = false;
        return fail(slot, [{ path: '', code: 'size', msg: 'файл из вернувшейся папки старее стола, а копию его не сохранить', level: 'error' }], tag);
      }
      if (slot.removing > 0 || slot.entry !== entry || flushes !== flushed) return later();
      entry.diskTag = tag;
      entry.oldVersion = null;
      entry.dirty = true;
      if (r.state === 'ok') {
        env.log(`Файл ${slot.rel} из вернувшейся папки кампании старее стола и перезаписан; прежний лежит в backups`);
        if (first) slot.cameWith = tag;
        else if (tag !== slot.cameWith) env.overwritten?.(slot.rel, `backups/${spec.name}/${slot.id}`);
      }
    }
    slot.older = false;
    slot.outsidePending = false;
    slot.busySince = null;
    slot.brokenTag = null;
    entry.parked = null;
    clearRetry(slot);
    if (entry.dirty) void enqueueWrite(slot);
    else if (slot.problem) {
      slot.problem = null;
      problemsChanged();
    }
  }

  onReturn(spec.dir, (other, again) => {
    if (closed) return;
    const first = other && !again;
    buriedTill = performance.now() + ARRIVING_MS;
    if (other) arrivingTill = buriedTill;
    for (const slot of slots.values()) {
      if (!slot.entry) continue;
      slot.older = true;
      void run(slot, () => takeBack(slot, first), undefined);
    }
  });

  /** The file is gone. */
  async function vanished(slot: Slot<T>): Promise<void> {
    const entry = slot.entry;
    slot.outsidePending = false;
    slot.busySince = null;
    slot.brokenTag = null;
    const hadProblem = slot.problem !== null;
    slot.problem = null;
    if (!entry || entry.diskTag === null) {
      // nothing of the server's was on disk: a broken file was taken away, or the entity was never saved
      if (entry) {
        if (entry.parked === 'broken') entry.parked = null;
        if (entry.dirty && entry.parked === null) void enqueueWrite(slot);
      }
      if (hadProblem) problemsChanged();
      if (!entry) admitOverflow();
      return;
    }
    slot.entry = null;
    removed.add(slot.id);
    // the write waiting in the queue was the vanished entity's: a put that makes the id again queues its own
    slot.queued = null;
    const hadNotes = slot.notes !== null;
    slot.notes = null;
    clearRetry(slot);
    released();
    emit(slot.id, 'removed', [], noticeOf('removed', slot, entry.value));
    if (hadProblem || hadNotes) problemsChanged();
    admitOverflow();
    await keepCopy(slot, Buffer.from(spec.print(entry.value), 'utf8'), 'deleted');
  }

  /** The file cannot be used. `tag`: the hash of its bytes, null when they were not read. */
  async function fail(slot: Slot<T>, issues: Issue[], tag: string | null): Promise<void> {
    // the same broken bytes as before say nothing new
    if (tag !== null && tag === slot.brokenTag && slot.problem && slot.problem.kind !== 'busy') return;
    const kind = ((code: Issue['code']): FileProblem['kind'] =>
      code === 'syntax' || code === 'encoding' || code === 'size' || code === 'version' || code === 'name' ? code : 'schema')(issues[0].code);
    const restorable = !slot.entry && kind !== 'version' && (await env.backups.newestValid(spec.name, slot.id, (bytes) => parseFile(bytes, slot.id))) !== null;
    // removed in the app during the lookup: the removal takes the file, and a problem set now would outlive it
    if (slot.removing > 0) return;
    const entry = slot.entry;
    slot.brokenTag = tag;
    slot.busySince = null;
    slot.problem = problemOf(slot, kind, issues, {
      level: 'error',
      serving: entry ? 'last-good' : 'nothing',
      pending: entry?.dirty ?? false,
      // a file of a newer version is never written over
      actions: kind === 'version' ? [] : entry ? ['overwrite'] : restorable ? ['restore'] : [],
    });
    if (entry) {
      entry.parked = 'broken';
      clearRetry(slot);
    }
    problemsChanged();
  }

  /** Whether a value would be read back from its own file. */
  function valid(value: T, id: Id): boolean {
    try {
      return spec.parse(JSON.parse(spec.print(value)) as Record<string, unknown>, id).ok;
    } catch {
      return false;
    }
  }

  /**
   * The poller reported the file, or the store loads it for the first time. While a removal asked for in the app
   * waits in the chain, also one asked for during the read, the file is that removal's: adopting it would bring
   * the removed entity back, or let the old file win over an entity made again under the same id, and the removal
   * would then delete the file of what memory serves. A removal that fails asks the poller for the file again.
   */
  async function reconcile(slot: Slot<T>): Promise<void> {
    if (closed || slot.removing > 0) return;
    if (slot.entry && performance.now() < arrivingTill) slot.older = true;
    if (!slot.entry && performance.now() < buriedTill && removed.delete(slot.id)) {
      env.log(`Файл ${slot.rel} из вернувшейся папки кампании удалён: за столом его удалили раньше`);
      await removeFile(slot);
      return;
    }
    if (slot.older) return takeBack(slot);
    const flushed = flushes;
    const r = early.get(slot.name) ?? await read(slot, spec.maxBytes);
    if (slot.removing > 0) return;
    // a flush came in between: these bytes may be of before it, and are nobody's edit
    if (flushes !== flushed) return poller.kick(slot.name);
    if (r.state === 'busy') {
      poller.kick(slot.name);
      stillBusy(slot, r.error);
      return;
    }
    if (r.state === 'missing') {
      // the folder went between the look and the read
      if (away(slot)) return poller.kick(slot.name);
      return slot.older ? takeBack(slot) : vanished(slot);
    }
    slot.outsidePending = false;
    if (r.state === 'too-big') {
      return fail(slot, [{ path: '', code: 'size', msg: `файл слишком большой: ${r.size} байт при пределе ${spec.maxBytes}`, level: 'error' }], null);
    }
    if (slot.entry && r.tag === slot.entry.diskTag) {
      // the server's own bytes: a write the poller had not been told of, or a broken file put back as it was
      const entry = slot.entry;
      slot.busySince = null;
      slot.brokenTag = null;
      if (entry.parked === 'broken') entry.parked = null;
      if (slot.problem) {
        slot.problem = null;
        problemsChanged();
      }
      if (entry.dirty && entry.parked === null) void enqueueWrite(slot);
      return;
    }
    const parsed = parseFile(r.bytes, slot.id);
    if (!parsed.ok) return fail(slot, parsed.issues, r.tag);

    // from here to the end of the function memory changes in one step: nothing is awaited before the copies
    const theirs = deepFreeze(parsed.value);
    const oldVersion = parsed.from < SCHEMA[spec.name] ? parsed.from : null;
    const notes = notesOf(slot, parsed.warnings);
    const listChanged = slot.problem !== null || slot.notes !== null || notes !== null;
    slot.problem = null;
    slot.notes = notes;
    slot.brokenTag = null;
    slot.busySince = null;
    const entry = slot.entry;
    let lost: { value: T; reason: BackupReason } | null = null;
    if (!entry) {
      slot.entry = { value: theirs, synced: theirs, diskTag: r.tag, rev: env.nextRev(), dirty: false, parked: null, oldVersion, puts: 0, saved: 0, freed: 0, freedSaved: 0, holds: [] };
      removed.delete(slot.id);
      emit(slot.id, 'added', [], noticeOf('added', slot, theirs));
    } else if (!entry.dirty) {
      const before = entry.value;
      entry.synced = theirs;
      entry.diskTag = r.tag;
      entry.parked = null;
      entry.oldVersion = oldVersion;
      if (!deepEqual(before, theirs)) {
        const fields = changedPaths(before, theirs, spec.merge);
        entry.value = theirs;
        entry.rev = env.nextRev();
        lost = { value: before, reason: 'outside' };
        emit(slot.id, 'outside', fields, noticeOf('changed', slot, theirs, fields));
      }
    } else {
      const ours = entry.value;
      const base = entry.synced;
      // without a base the entity was made in the app and outside at once: the file wins whole
      let m = base ? merge3(base, ours, theirs, spec.merge) : { value: theirs, overridden: [''], taken: [''] };
      if (base && !valid(m.value, slot.id)) {
        m = { value: theirs, overridden: changedPaths(base, ours, spec.merge), taken: changedPaths(base, theirs, spec.merge) };
      }
      const moved = !deepEqual(ours, m.value);
      entry.synced = theirs;
      entry.diskTag = r.tag;
      entry.parked = null;
      entry.oldVersion = oldVersion;
      clearRetry(slot);
      if (moved) {
        entry.value = m.value;
        entry.rev = env.nextRev();
      }
      entry.dirty = !deepEqual(entry.value, theirs);
      delete entry.within;
      if (m.overridden.length > 0) lost = { value: ours, reason: 'overridden' };
      if (moved) {
        const notice = m.overridden.length > 0 ? noticeOf('override', slot, entry.value, m.overridden) : noticeOf('changed', slot, entry.value, m.taken);
        emit(slot.id, 'merged', m.taken, notice);
      }
      if (entry.dirty) void enqueueWrite(slot);
      else released();
    }
    if (listChanged) problemsChanged();
    landed(slot);
    if (lost) await keepCopy(slot, Buffer.from(spec.print(lost.value), 'utf8'), lost.reason);
    // here again as it was removed, by a removal that failed or by hand: «Удалённые» does not offer it beside itself
    if (!entry) {
      await env.backups.cameBack(spec.name, slot.id, (bytes) => {
        const was = parseFile(bytes, slot.id);
        return was.ok && deepEqual(was.value, theirs);
      }).catch((e: unknown) => env.log(`Копия удалённого ${slot.rel} в backups не проверена: ${textOf(e)}`));
    }
  }

  async function replace(file: string, bytes: Buffer, expect: string | null): Promise<ReplaceResult> {
    const flight: Flight = { moving: null, stopped: false };
    loose.add(flight);
    try {
      return await replaceGuarded(file, bytes, expect, { tmpDir: env.tmpDir, delaysMs: probe.delaysMs, fault: probe.fault, flight });
    } finally {
      loose.delete(flight);
    }
  }

  /** What differs between the texts `before` and `after`, done to `now`; null when the same place there was changed otherwise. */
  function applied(id: Id, before: string, after: string, now: string | Uint8Array): string | null {
    const [base, ours, theirs] = [before, after, now].map((v) => parseFile(typeof v === 'string' ? Buffer.from(v, 'utf8') : v, id));
    if (!base!.ok || !ours!.ok || !theirs!.ok) return null;
    const m = merge3(base!.value, ours!.value, theirs!.value, spec.merge);
    return m.overridden.length === 0 && valid(m.value, id) ? spec.print(m.value) : null;
  }

  /**
   * The edits kept of one who gave something away are without it. While the receiver's are not taken, or were refused, it is
   * nowhere else: the text of these edits with it, and what the receiver's are to take out of that.
   */
  function withGiven(slot: Slot<T>, offer: Pending<T>): { text: string; now: Given[] } {
    const gave = handover.gave(slot.name, offer.name);
    let text = spec.print(offer.value);
    const back = gave.map((g) => {
      const next = applied(slot.id, g.text, g.back, text);
      text = next ?? text;
      return next !== null;
    });
    if (back.includes(false)) env.log(`Взятые правки ${slot.rel} уже без переданной вещи: если правки получателя не взять, её не будет ни у кого, проверьте листы`);
    return { text, now: gave.map((g, i) => ({ ...g, whole: text, text: (back[i] ? applied(slot.id, g.whole, g.text, text) : null) ?? text, back: text })) };
  }

  /**
   * `put` writes the edits of `slot` that an earlier run kept, and what they were given leaves the files of `given`: only that,
   * not the giver's own edits, as an edit made outside is taken in. Where the same was changed since, the file stays, and
   * the GM is told.
   */
  function takenFrom(slot: Slot<T>, tag: string, from: string | null, given: Given[], put: () => Promise<ReplaceResult>): Promise<ReplaceResult> {
    /** The file of the giver without the thing, as that file is now. */
    const without = async (x: Given): Promise<Rest | null> => {
      const id = idOf(x.name);
      const other = id === null ? undefined : slots.get(id);
      const r = other?.entry ? await read(other, spec.maxBytes) : null;
      if (r?.state !== 'ok') return null;
      const text = applied(id!, x.whole, x.text, r.bytes);
      return text === null ? null : { name: x.name, was: [r.tag], text };
    };
    const mine = turn.then(async () => {
      let rest: Array<Rest | null> = [];
      // a sheet written while the plan was on its way: the plan is made anew, of what the files hold now
      for (let round = 0; round < TRIES; round++) {
        rest = [];
        for (const x of given) rest.push(await without(x));
        const due = rest.filter((x) => x !== null);
        if (handover.about(slot.name, from, tag, due)) await handover.keep();
        if (due.every((x) => slots.get(idOf(x.name)!)?.entry?.diskTag === x.was[0])) break;
        if (round < TRIES - 1) handover.failed(slot.name, tag);
      }
      const w = await put();
      if (w.state === 'written') {
        const left: string[] = [];
        for (const [i, x] of given.entries()) {
          let next: Rest | null = rest[i] ?? null;
          let done = false;
          for (let round = 0; round < TRIES && next && !done; round++) {
            const g = await replace(slots.get(idOf(x.name)!)!.file, Buffer.from(next.text, 'utf8'), next.was[0]!);
            if (g.state === 'written') done = true;
            else if (g.state === 'busy') break;
            // written since by the table itself or by hand: the thing is taken out of what is there now
            else next = await without(x);
          }
          if (done) onChanged(x.name, true);
          else left.push(x.name);
        }
        for (const name of left) for (const n of [slot.name, name]) torn.add(n);
        if (left.length > 0) problemsChanged();
      }
      handover.failed(slot.name, tag);
      return w;
    });
    turn = mine.catch(() => {});
    return mine;
  }

  /**
   * The edits of an earlier run put into the file, which is then taken in as any edit made outside is. What the file held
   * is kept first; without that copy nothing is written.
   */
  async function takeUnsaved(slot: Slot<T>, offer: Pending<T>): Promise<Verdict> {
    const flushed = flushes;
    const r = await read(slot, COPY_MAX_BYTES);
    if (r.state === 'busy' || r.state === 'too-big') {
      env.log(`Файл ${slot.rel} не заменён: ${r.state === 'busy' ? r.error : 'он слишком большой, чтобы сохранить его копию'}`);
      return { ok: false, code: 'internal' };
    }
    if (slot.removing > 0) return { ok: false, code: 'not-found' };
    const tag = r.state === 'ok' ? r.tag : null;
    if (tag !== (slot.brokenTag ?? slot.entry?.diskTag ?? null) && !(slot.problem && slot.brokenTag === null)) {
      // the file changed since the GM was shown it: the poller brings the new state first
      poller.kick(slot.name);
      return { ok: false, code: 'stale' };
    }
    if (r.state === 'ok' && !(await keepCopy(slot, r.bytes, slot.problem ? 'broken' : 'replaced'))) return { ok: false, code: 'internal' };
    const own = withGiven(slot, offer);
    const bytes = Buffer.from(own.text, 'utf8');
    // a flush in between wrote what the table holds, also where the file looks the same: it is not what the GM was shown
    const put = () => (flushes === flushed ? replace(slot.file, bytes, tag) : Promise.resolve<ReplaceResult>({ state: 'changed' }));
    // edits with a thing in them that another one had given: it leaves the file of that one now
    const given = handover.waiting(slot.name, offer.name);
    const w = given.length === 0 ? await put() : await takenFrom(slot, sha256(bytes), tag, given, put);
    if (w.state === 'changed') {
      poller.kick(slot.name);
      return { ok: false, code: 'stale' };
    }
    if (w.state === 'busy') {
      env.log(`Файл ${slot.rel} не заменён: ${w.error}`);
      return { ok: false, code: 'internal' };
    }
    poller.wrote(slot.name, w);
    decide(slot, offer.name, true);
    handover.settled(slot.name, offer.name, own.now);
    for (const x of given) {
      const less = (text: string): string => applied(idOf(x.name)!, x.whole, x.text, text) ?? text;
      handover.left(x.name, (g) => ({ ...g, whole: less(g.whole), text: less(g.text), back: less(g.back) }));
    }
    slot.offer = null;
    handover.wait(slot.name, null);
    problemsChanged();
    await reconcile(slot);
    return { ok: true };
  }

  /** The edits kept are not wanted: a thing that came with them stays with the one who gave it, whose own may still wait. */
  function forgetOffer(slot: Slot<T>): void {
    if (slot.offer) handover.settled(slot.name, slot.offer.name);
    slot.offer = null;
    handover.refuse(slot.name, (g) => g.own !== undefined && slots.get(idOf(g.name) ?? '')?.offer?.name === g.own);
  }

  async function resolveNow(slot: Slot<T>, action: FileAction): Promise<Verdict> {
    if (!shownOf(slot)?.actions.includes(action)) return { ok: false, code: 'not-found' };
    if (action === 'take-unsaved') return takeUnsaved(slot, slot.offer!);
    if (action === 'drop-unsaved') {
      if (!decide(slot, slot.offer!.name, true)) return { ok: false, code: 'internal' };
      forgetOffer(slot);
      problemsChanged();
      return { ok: true };
    }
    let restored: T | null = null;
    if (action === 'restore') {
      const found = await env.backups.newestValid(spec.name, slot.id, (bytes) => parseFile(bytes, slot.id));
      if (!found) return { ok: false, code: 'not-found' };
      restored = deepFreeze(found.value);
    }
    const r = await read(slot, COPY_MAX_BYTES);
    if (r.state === 'busy' || r.state === 'too-big') {
      env.log(`Файл ${slot.rel} не заменён: ${r.state === 'busy' ? r.error : 'он слишком большой, чтобы сохранить его копию'}`);
      return { ok: false, code: 'internal' };
    }
    let expect: string | null = null;
    if (r.state === 'ok') {
      if (slot.brokenTag !== null && r.tag !== slot.brokenTag) {
        // not the bytes the GM decided about: the poller brings the new state first
        poller.kick(slot.name);
        return { ok: false, code: 'stale' };
      }
      // these bytes are somebody's work: without a copy they are not written over
      if (!(await keepCopy(slot, r.bytes, 'broken'))) return { ok: false, code: 'internal' };
      expect = r.tag;
    }
    const entry = slot.entry;
    const own = entry?.value;
    const puts = entry?.puts ?? 0;
    const value = action === 'restore' ? restored : entry ? forFile(entry) : null;
    if (value === null) return { ok: false, code: 'not-found' };
    const bytes = Buffer.from(spec.print(value), 'utf8');
    const synced = deepFreeze(structuredClone(value));
    const w = await replace(slot.file, bytes, expect);
    if (w.state === 'changed') {
      poller.kick(slot.name);
      return { ok: false, code: 'stale' };
    }
    if (w.state === 'busy') {
      env.log(`Файл ${slot.rel} не заменён: ${w.error}`);
      return { ok: false, code: 'internal' };
    }
    poller.wrote(slot.name, w);
    slot.problem = null;
    slot.notes = null;
    slot.brokenTag = null;
    slot.busySince = null;
    if (slot.removing > 0) {
      // removed in the app meanwhile: the removal that waits in the chain takes the file and tells the poller it is
      // gone, so nothing here may wait for a reconcile of it; an entity made again is written after the removal
      problemsChanged();
      return { ok: true };
    }
    if (slot.entry !== entry) {
      // the entity was made in the app meanwhile: the file that now exists comes back through the poller
      slot.outsidePending = true;
      poller.kick(slot.name);
    } else if (entry) {
      slot.outsidePending = false;
      entry.diskTag = w.tag;
      entry.synced = synced;
      entry.oldVersion = null;
      entry.parked = null;
      entry.dirty = entry.value !== value;
      entry.saved = puts;
      if (own !== value) entry.within = own;
      landed(slot);
      released();
      if (entry.dirty && entry.within !== entry.value) void enqueueWrite(slot);
    } else {
      slot.outsidePending = false;
      slot.entry = { value, synced, diskTag: w.tag, rev: env.nextRev(), dirty: false, parked: null, oldVersion: null, puts: 0, saved: 0, freed: 0, freedSaved: 0, holds: [] };
      emit(slot.id, 'added', [], null);
    }
    problemsChanged();
    return { ok: true };
  }

  /** The entity is already gone from memory; its file follows once a copy of exactly its bytes is in backups. */
  async function removeFile(slot: Slot<T>): Promise<'saved' | 'parked'> {
    for (let round = 0; round < 3; round++) {
      const r = await read(slot, COPY_MAX_BYTES);
      if (r.state === 'missing') {
        poller.wrote(slot.name, null);
        return 'saved';
      }
      let why = r.state === 'busy' ? r.error : 'он слишком большой, чтобы сохранить его копию';
      if (r.state === 'ok') {
        if (!(await keepCopy(slot, r.bytes, 'deleted'))) break;
        const gone = await removeGuarded(slot.file, r.tag, { delaysMs: probe.delaysMs });
        if (gone.state === 'removed') {
          poller.wrote(slot.name, null);
          admitOverflow();
          return 'saved';
        }
        if (gone.state === 'changed') continue;
        why = gone.error;
      }
      env.log(`Файл ${slot.rel} не удалён: ${why}`);
      break;
    }
    // the file stays, so the entity is still there: the poller brings it back
    poller.kick(slot.name);
    return 'parked';
  }

  async function statOf(file: string): Promise<FileStat | null> {
    try {
      const st = await stat(file);
      return st.isFile() ? { mtimeMs: st.mtimeMs, size: st.size } : null;
    } catch {
      return null;
    }
  }

  /** A folder that cannot be listed now loads nothing: the server still starts, and the poller keeps trying. */
  async function listNames(): Promise<string[]> {
    try {
      await makeFolder(spec.dir);
      return spec.single !== null ? [spec.single] : (await readdir(spec.dir)).filter(accept).sort();
    } catch (e) {
      env.log(`Папка ${relOf(spec.dir) || '.'} не читается: ${textOf(e)}`);
      return spec.single !== null ? [spec.single] : [];
    }
  }

  const poller = pollDir(spec.dir, accept, onChanged, { everyMs: env.pollMs, log: env.log });
  const listed = await listNames();
  // what is over `maxCount` is not read, however much lies there
  const fits = new Set(listed.filter((name) => idOf(name) !== null).slice(0, spec.maxCount));
  await readAhead(listed, async (name) => {
    const st = await statOf(path.join(spec.dir, name));
    return { st, r: st && fits.has(name) ? await read({ file: path.join(spec.dir, name) }, spec.maxBytes) : null };
  }, async (name, { st, r }) => {
    if (!st) return;
    // the poller is told of the state before the read, so the first passes report only what changed since
    poller.wrote(name, st);
    if (r) early.set(name, r);
    onChanged(name, true);
    const id = idOf(name);
    if (id !== null) await slots.get(id)?.chain;
    early.delete(name);
  });
  await findUnsaved();

  const store: FileCollection<T> = {
    get: (id) => slots.get(id)?.entry?.value,
    rev: (id) => slots.get(id)?.entry?.rev ?? 0,
    ids: () => [...slots.values()].filter((slot) => slot.entry).map((slot) => slot.id),
    has: (id) => Boolean(slots.get(id)?.entry),
    settled(id) {
      const slot = slots.get(id);
      return !slot || (slot.problem === null && !slot.outsidePending && (slot.entry?.parked ?? null) === null);
    },

    put(id, next, hold) {
      const slot = slotOf(id);
      let entry = slot.entry;
      if (entry) {
        entry.value = next;
        entry.rev = env.nextRev();
        entry.dirty = true;
      } else {
        removed.delete(id);
        entry = slot.entry = { value: next, synced: null, diskTag: null, rev: env.nextRev(), dirty: true, parked: null, oldVersion: null, puts: 0, saved: 0, freed: 0, freedSaved: 0, holds: [] };
        // a file that cannot be used already holds the place: the new value waits in memory like any edit of a broken file
        if (slot.problem && slot.problem.kind !== 'busy') entry.parked = 'broken';
      }
      entry.puts++;
      const on = hold && slots.get(hold.on);
      if (hold && on?.entry) entry.holds.push({ ...hold, entry: on.entry, put: on.entry.puts });
      if (entry.parked !== null) {
        const p = slot.problem;
        if (p && !(p.pending && p.serving === 'last-good')) {
          const actions: FileProblem['actions'] = p.kind === 'version' || p.kind === 'busy' ? [] : ['overwrite'];
          slot.problem = { ...p, pending: true, serving: 'last-good', actions };
          problemsChanged();
        }
        return Promise.resolve('parked');
      }
      if (slot.outsidePending) return Promise.resolve('parked');
      // the other file first; one that takes no write now leaves this one to be written with what left it
      if (!on?.queued) return enqueueWrite(slot);
      const then = on.queued.then(() => enqueueWrite(slot));
      following.add(then);
      return then.finally(() => following.delete(then));
    },

    remove(id) {
      const slot = slots.get(id);
      if (!slot?.entry) return Promise.resolve('saved');
      slot.entry = null;
      removed.add(id);
      slot.brokenTag = null;
      slot.busySince = null;
      slot.older = false;
      slot.outsidePending = false;
      // the write waiting in the queue was the removed entity's: a put that makes the id again queues behind the removal
      slot.queued = null;
      slot.removing++;
      clearRetry(slot);
      const told = shownOf(slot) !== null;
      released();
      if (slot.offer) decide(slot, slot.offer.name, true);
      forgetOffer(slot);
      slot.problem = null;
      slot.notes = null;
      if (told) problemsChanged();
      const job = () =>
        removeFile(slot).finally(() => {
          slot.removing--;
        });
      return run(slot, job, 'parked');
    },

    problems() {
      const list: FileProblem[] = [...strays.values()];
      for (const slot of slots.values()) {
        const p = shownOf(slot);
        if (p) list.push(p);
      }
      if (crowd) list.push(crowd);
      return list.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
    },

    resolve(id, action) {
      const slot = slots.get(id);
      if (!slot) return Promise.resolve({ ok: false, code: 'not-found' });
      return run<Verdict>(slot, () => resolveNow(slot, action), { ok: false, code: 'internal' });
    },

    on(fn) {
      changeFns.push(fn);
    },
    onProblems(fn) {
      problemFns.push(fn);
    },
    poller,

    async flush() {
      for (const slot of slots.values()) if (slot.entry?.parked === 'busy' && slot.entry.dirty) void enqueueWrite(slot);
      // a job may queue another one behind it: wait until no chain has grown
      for (;;) {
        const chains = [...slots.values()].map((slot) => slot.chain);
        await Promise.all([...chains, ...following]);
        const now = [...slots.values()];
        if (now.length === chains.length && now.every((slot, i) => slot.chain === chains[i]) && following.size === 0) return;
      }
    },

    flushSync() {
      try {
        flushNow();
      } finally {
        keepPending();
      }
    },

    unsaved: () => [...slots.values()].some(({ entry }) => entry?.dirty === true && entry.pendingKept !== entry.value && entry.within !== entry.value),
    stuck: () => [...slots.values()].find(({ entry }) => entry?.dirty === true && entry.parked === 'busy')?.rel ?? null,

    close() {
      keepPending();
      closed = true;
      poller.close();
      for (const slot of slots.values()) clearRetry(slot);
    },
  };

  /** What memory holds and the file cannot take now (broken, changed outside, in use) is copied to backups as .pending. */
  function keepPending(): void {
    for (const slot of slots.values()) {
      const entry = slot.entry;
      if (!entry || !entry.dirty || (entry.parked === null && !slot.outsidePending && (entry.holds.length === 0 || entry.within === entry.value)) || entry.pendingKept === entry.value) continue;
      try {
        const copy = env.backups.keepSync(spec.name, slot.id, Buffer.from(spec.print(entry.value), 'utf8'), 'pending');
        entry.pendingKept = entry.value;
        entry.pendingCopy = path.basename(copy);
        const why = givenUp(slot.file) ? 'папку кампании занял другой сервер' : entry.parked === 'busy' ? 'он занят' : entry.parked === 'broken' ? 'он сломан' : slot.outsidePending ? 'он изменён снаружи' : 'переданная вещь не записана у получателя';
        env.log(`Правки ${slot.rel} не записаны в файл (${why}); они сохранены в ${path.relative(env.campaignDir, copy).split(path.sep).join('/')}`);
      } catch (e) {
        env.log(`Правки ${slot.rel} не записаны и не сохранены: ${textOf(e)}`);
      }
    }
    // after all the copies: what one gave names the copy of the giver
    for (const slot of slots.values()) {
      const entry = slot.entry;
      if (entry?.dirty && entry.pendingCopy !== undefined && entry.pendingKept === entry.value) keepWaiting(slot, entry, entry.pendingCopy);
    }
  }

  /** The edits kept have a thing whose giver still has it in his file: taken at the next start, they take it from there. */
  function keepWaiting(slot: Slot<T>, entry: Entry<T>, copy: string): void {
    const rest = follows(slot, '', entry.puts).flatMap((x): Given[] => {
      const giver = slots.get(idOf(x.name) ?? '')?.entry;
      if (x.name === slot.name || !giver) return [];
      try {
        const text = parseFile(Buffer.from(x.text, 'utf8'), idOf(x.name)!);
        if (!x.was.includes(sha256(readFileSync(path.join(spec.dir, x.name)))) || !text.ok) return [];
        const kept = (value: T, holds: Entry<T>['holds']): string => spec.print(holds.filter((h) => h.entry.saved < h.put).reduceRight((v, h) => h.back(v), value));
        const own = giver.pendingKept === giver.value ? giver.pendingCopy : undefined;
        return [{ name: x.name, whole: kept(giver.value, giver.holds), text: x.text, back: kept(text.value, giver.holds.filter((h) => h.entry === entry)), ...(own === undefined ? {} : { own }) }];
      } catch {
        return [];
      }
    });
    handover.wait(slot.name, rest.length > 0 ? { on: slot.name, copy, rest } : null);
  }

  /** Those that keep something for another one after all the others, and once more when that one was written after them. */
  function flushNow(): void {
    flushes++;
    handover.halt();
    for (const flight of loose) {
      settleFlight(flight);
      flight.stopped = true;
    }
    for (const slot of slots.values()) arrived(slot);
    flushPass((entry) => standing(entry).length === 0);
    flushPass(() => true);
    flushPass((entry) => standing(entry).length === 0);
  }

  /** A write that is on its way at the exit: whether its bytes are there is what the plans of the next writes hang on. */
  function arrived(slot: Slot<T>): void {
    const { entry, writing } = slot;
    if (!entry || !writing) return;
    settleFlight(writing);
    writing.stopped = true;
    try {
      if (sha256(readFileSync(slot.file)) !== writing.tag) return;
    } catch {
      return; // in use or away: the pass finds out
    }
    writing.seen = true;
    entry.diskTag = writing.tag;
    entry.synced = writing.synced;
    entry.oldVersion = null;
    entry.saved = writing.puts;
    entry.freedSaved = writing.freed;
    handover.written(slot.name, writing.tag);
  }

  function flushPass(due: (entry: Entry<T>) => boolean): void {
    for (const slot of slots.values()) {
      const entry = slot.entry;
      if (!entry || !entry.dirty || entry.parked === 'broken' || slot.outsidePending || !due(entry)) continue;
      try {
        const own = entry.value;
        const value = forFile(entry);
        if (value !== own && (entry.within === own || !valid(value, slot.id))) continue;
        const bytes = Buffer.from(spec.print(value), 'utf8');
        const tag = sha256(bytes);
        if (handover.about(slot.name, entry.diskTag, tag, follows(slot, tag, entry.puts))) handover.keepSync();
        let state = replaceGuardedSync(slot.file, bytes, entry.diskTag, env.tmpDir);
        // a write that was on its way may have landed already: its bytes are the server's own
        if (state === 'changed' && slot.writing !== null) {
          state = replaceGuardedSync(slot.file, bytes, slot.writing.tag, env.tmpDir);
          if (state === 'written') slot.writing.seen = true;
        }
        if (state === 'written') handover.written(slot.name, tag);
        else handover.failed(slot.name, tag);
        // not written: marked as the async write marks it, so that keepPending copies an edit that never tried before
        if (state === 'changed') {
          slot.outsidePending = true;
          if (!closed) poller.kick(slot.name);
          continue;
        }
        if (state !== 'written') {
          // as the async write does: tried again later (a flushSync of a server that goes on, `survive`), named when it lasts
          entry.parked = 'busy';
          stillBusy(slot, 'файл занят');
          retryLater(slot);
          continue;
        }
        entry.diskTag = tag;
        entry.synced = deepFreeze(structuredClone(value));
        entry.oldVersion = null;
        entry.dirty = value !== own;
        entry.saved = entry.puts;
        entry.freedSaved = entry.freed;
        if (value !== own) entry.within = own;
        entry.parked = null;
        clearRetry(slot);
        landed(slot);
      } catch (e) {
        env.log(`Сбой хранилища (${slot.rel}): ${textOf(e)}`);
      }
    }
  }

  return { store, report: { loaded: store.ids().length, problems: store.problems() } };
}
