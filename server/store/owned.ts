// One JSON file that only the server writes: the table of a scene, the asset index, the relay state.
// Memory is the truth and the file follows, at most once per gap. Nothing is merged: positions in memory are
// always fresher than a hand edit. Bytes that somebody else put in place are kept before they are written over.

import { stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Issue, Result } from '../../shared/issue.ts';
import { LIMITS } from '../../shared/limits.ts';
import { deepEqual } from '../../shared/merge.ts';
import { SCHEMA } from '../../shared/migrate.ts';
import type { Collection, Id } from '../../shared/model.ts';
import type { FileProblem, Notice } from '../../shared/protocol.ts';
import { DELAYS_MS, givenUp, onReturn, readCapped, replaceGuarded, replaceGuardedSync, settleFlight, sha256 } from './atomic.ts';
import type { Flight } from './atomic.ts';
import { COPY_MAX_BYTES, localMoment, parseStored } from './collection.ts';
import type { StoreEnv, StoreProbe } from './collection.ts';

export interface OwnedSpec<T> {
  file: string;
  maxBytes: number;
  /** Where its backups go. */
  collection: Collection;
  id: Id;
  /** False: its copies are kept beside it, one of each reason. */
  backups: boolean;
  /** After migration. */
  parse(raw: Record<string, unknown>): Result<T>;
  print(value: T): string;
  empty(): T;
  /** 1000 for the table, 200 for the others. */
  minGapMs: number;
  /** A change from outside is reported as this notice; without it, as a console line (the table has a notice of its own). */
  outside?: { code: Notice['code']; text: string };
}

export interface OwnedFile<T> {
  /** Do not mutate the result. */
  get(): T;
  /**
   * Replace the value and schedule the write. `soon`: write within 150 ms even inside the gap. Resolves when
   * written, or at once while the file is in use: the newest value is then tried again every 2 s. Never rejects.
   */
  set(next: T, o?: { soon?: boolean }): Promise<void>;
  /** Writes what is waiting now, gap or not; a file that was in use is tried once more. */
  flush(): Promise<void>;
  /** For a process that is exiting: writes what is waiting, without backups. */
  flushSync(): void;
  /** Something of the memory is neither in the file nor beside it in backups. */
  unsaved(): boolean;
  /** The file, relative to the campaign, when the last write failed and the change waits in memory. */
  stuck(): string | null;
  /** What the GM is to know of the file: at most one problem. */
  problems(): FileProblem[];
  onProblems(fn: () => void): void;
}

const SOON_MS = 150;
/** How long a file in use at open is waited for before the start is refused. */
const OPEN_WAIT_MS = 15_000;
const BUSY_RETRY_MS = 2_000;
/** A write that keeps failing this long becomes a problem of the GM, as a sheet's does. */
const BUSY_PROBLEM_MS = 10_000;
/** A hash no bytes have: the file holds something the server never read, so the first write must look first. */
const UNREAD = '-';

const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Relative to the campaign, forward slashes; the folder and name for a file that lives elsewhere. */
function relOf(campaignDir: string, file: string): string {
  const rel = path.relative(campaignDir, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return `${path.basename(path.dirname(file))}/${path.basename(file)}`;
  return rel.split(path.sep).join('/');
}

/** Files a GM may edit by hand; the switches, the relay and the index of files are the server's own. */
const BY_HAND: ReadonlySet<string> = new Set(['tables', 'objects', 'masks', 'walls', 'sketches', 'players']);

/**
 * `corrupt`: the file could not be used. Its bytes were copied to backups as .corrupt (beside the file when the
 * spec has no backups) and stay in place until the first write; `from` tells what is used instead.
 * Rejects, with a Russian message, when the file stays in use by another program: nothing is used in its place.
 */
export async function openOwned<T>(
  spec: OwnedSpec<T>,
  env: StoreEnv,
  onOutside: (n: Notice) => void,
  probe: StoreProbe = {},
): Promise<{ file: OwnedFile<T>; corrupt: { from: 'backup' | 'empty' } | null }> {
  const rel = relOf(env.campaignDir, spec.file);
  const parseBytes = (bytes: Uint8Array) => parseStored(bytes, spec.maxBytes, spec.collection, (raw) => spec.parse(raw));

  /** A copy of somebody's bytes before the server puts its own in their place. Null: no copy, so no overwrite. */
  async function setAside(bytes: Uint8Array, reason: 'corrupt' | 'outside' | 'lenient'): Promise<string | null> {
    try {
      if (spec.backups) return await env.backups.keep(spec.collection, spec.id, bytes, reason);
      const beside = path.join(path.dirname(spec.file), `${path.basename(spec.file, '.json')}.${reason}.json`);
      // an older copy beside the file gives way to the newer one
      for (let round = 0; round < 3; round++) {
        const old = await readCapped(beside, COPY_MAX_BYTES);
        if (old.state === 'busy' || old.state === 'too-big') break;
        const r = await replaceGuarded(beside, Buffer.from(bytes), old.state === 'ok' ? old.tag : null, {
          tmpDir: env.tmpDir,
          delaysMs: probe.delaysMs,
        });
        if (r.state === 'written') return beside;
        if (r.state === 'busy') break;
      }
      env.log(`Не удалось сохранить копию ${rel} рядом с ним`);
      return null;
    } catch (e) {
      env.log(`Не удалось сохранить копию ${rel}: ${textOf(e)}`);
      return null;
    }
  }

  const where = (copy: string) => relOf(env.campaignDir, copy);
  const problemOf = (kind: FileProblem['kind'], level: FileProblem['level'], issues: Issue[], rest: Partial<FileProblem> = {}): FileProblem => ({
    file: rel, kind, level, issues: issues.slice(0, LIMITS.issuesPerFile), at: env.clock(), entity: null,
    serving: 'last-good', pending: false, actions: [], ...rest,
  });

  /** Warnings of the parse: what it left out is gone from the next write, so the bytes are kept and the GM is told. */
  async function noted(bytes: Uint8Array, warnings: Issue[]): Promise<FileProblem | null> {
    if (warnings.length === 0) return null;
    const copy = await setAside(bytes, 'lenient');
    const head: Issue = {
      path: '', code: 'invariant', level: 'warn',
      msg: copy !== null
        ? `файл прочитан не целиком: пропущенное исчезнет из него при следующей записи; исходный файл сохранён в ${where(copy)}`
        : 'файл прочитан не целиком: пропущенное исчезнет из него при следующей записи, а копию сохранить не удалось',
    };
    const [{ path: at, msg }] = warnings;
    env.log(copy !== null
      ? `Файл ${rel} прочитан не целиком (${at || '/'}: ${msg}); исходный файл сохранён в ${where(copy)}`
      : `Файл ${rel} прочитан не целиком (${at || '/'}: ${msg})`);
    return problemOf('schema', 'warn', [head, ...warnings]);
  }

  async function newestBackup(): Promise<T | null> {
    if (!spec.backups) return null;
    try {
      return (await env.backups.newestValid(spec.collection, spec.id, parseBytes))?.value ?? null;
    } catch (e) {
      env.log(`Копии ${rel} не читаются: ${textOf(e)}`);
      return null;
    }
  }

  interface Loaded {
    value: T;
    /** Hash of the bytes the server last read or wrote; null: no file; UNREAD: bytes it never saw. */
    diskTag: string | null;
    /** Schema version of the file while it is older than the code's: its bytes get a copy before the first rewrite. */
    oldVersion: number | null;
    corrupt: { from: 'backup' | 'empty' } | null;
    /** What the GM is told of the file as it was read. */
    problem: FileProblem | null;
  }

  /** Something else is used instead of the file; its bytes, when they could be read, are kept first. */
  async function instead(issues: Issue[], bytes: Buffer | null, tag: string): Promise<Loaded> {
    const why = issues[0].msg;
    const restored = await newestBackup();
    const copy = bytes !== null ? await setAside(bytes, 'corrupt') : null;
    env.log(`Файл ${rel} не прочитан (${why}); ${restored ? 'взята последняя рабочая копия' : 'начинаю с пустого'}`);
    const code = issues[0].code;
    const kind: FileProblem['kind'] = code === 'syntax' || code === 'encoding' || code === 'size' ? code : 'schema';
    const head: Issue = {
      path: '', code: 'invariant', level: 'error',
      msg: `файл не прочитан, стол играет ${restored ? 'последнюю рабочую копию из backups' : 'с пустого'}`
        + (copy !== null ? `; сам файл сохранён в ${where(copy)}` : '; копию файла сохранить не удалось, он не будет перезаписан')
        + (spec.collection === 'tables' || spec.collection === 'objects'
          ? `; другую копию вернёт node tools/campaign.mjs restore ${spec.collection}/${spec.id} при остановленном сервере`
          : ''),
    };
    const problem = problemOf(kind, 'error', [head, ...issues], { serving: restored ? 'last-good' : 'nothing' });
    return { value: restored ?? spec.empty(), diskTag: copy !== null ? tag : UNREAD, oldVersion: null, corrupt: { from: restored ? 'backup' : 'empty' }, problem };
  }

  async function load(): Promise<Loaded> {
    const fault = probe.readFault;
    const readOnce = () => readCapped(spec.file, spec.maxBytes, fault ? () => fault(spec.file) : undefined);
    // a file somebody holds (an antivirus, OneDrive, an editor) is the truth all the same: it is waited for, and a
    // start that cannot read it stops rather than serve a copy or nothing and write that over it later
    const delays = probe.delaysMs ?? DELAYS_MS;
    const waitMs = probe.openWaitMs ?? OPEN_WAIT_MS;
    const t0 = performance.now();
    let r = await readOnce();
    for (let i = 0; r.state === 'busy' && performance.now() - t0 < waitMs; i++) {
      await sleep(delays.length > 0 ? delays[Math.min(i, delays.length - 1)] : 0);
      r = await readOnce();
    }
    if (r.state === 'missing') return { value: spec.empty(), diskTag: null, oldVersion: null, corrupt: null, problem: null };
    if (r.state === 'busy') {
      throw new Error(`Файл ${rel} занят другой программой (${r.error}) дольше ${Math.max(1, Math.round(waitMs / 1000))} с. Сервер не запущен, чтобы не подменить файл старой копией: закройте программу, которая его держит (антивирус, OneDrive, редактор), и запустите снова`);
    }
    if (r.state === 'too-big') {
      const whole = await readCapped(spec.file, COPY_MAX_BYTES);
      const why = `файл слишком большой: ${r.size} байт при пределе ${spec.maxBytes}`;
      const issues: Issue[] = [{ path: '', code: 'size', level: 'error', msg: why }];
      return whole.state === 'ok' ? instead(issues, whole.bytes, whole.tag) : instead(issues, null, UNREAD);
    }
    const parsed = parseBytes(r.bytes);
    if (!parsed.ok && parsed.issues[0].code === 'version') {
      // written by a newer engine: an older one rolled back must neither serve a copy nor write over it
      throw new Error(`Файл ${rel} записан более новой версией движка (${parsed.issues[0].msg}). Сервер не запущен, чтобы не заменить его старой копией: обновите движок до той версии, что его записала`);
    }
    if (!parsed.ok) return instead(parsed.issues, r.bytes, r.tag);
    if (spec.backups) {
      // the state each evening started from: a mistake early in a long session still has a copy at its end
      try {
        await env.backups.keep(spec.collection, spec.id, r.bytes, 'start');
      } catch (e) {
        env.log(`Не удалось сохранить копию ${rel} в backups: ${textOf(e)}`);
      }
    }
    return {
      value: parsed.value, diskTag: r.tag, oldVersion: parsed.from < SCHEMA[spec.collection] ? parsed.from : null, corrupt: null,
      problem: await noted(r.bytes, parsed.warnings),
    };
  }

  /**
   * The state an earlier run could not write when it stopped, while the file has not been written since: the GM is told
   * where it lies. The file stays the truth: a scene is put back whole, by the GM's word.
   */
  async function unsaved(served: T): Promise<Issue | null> {
    if (!spec.backups) return null;
    try {
      // a state over the limit is kept as .pending too (flushSync): it is named to the GM all the same
      const found = await env.backups.newestPending(spec.collection, spec.id, (bytes) => parseStored(bytes, COPY_MAX_BYTES, spec.collection, (raw) => spec.parse(raw)));
      if (!found) return null;
      const written = await stat(spec.file).then((st) => st.mtimeMs, () => -Infinity);
      // the stamp of a copy is in whole seconds
      if (written >= found.at + 1000) return null;
      if (deepEqual(found.value, served)) {
        env.backups.decided(spec.collection, spec.id, found.name, true);
        return null;
      }
      const at = localMoment(found.at);
      const copy = `backups/${spec.collection}/${spec.id}/${found.name}`;
      const msg = spec.collection === 'tables' || spec.collection === 'objects'
        ? `остались несохранённые правки от ${at}: сервер не смог записать файл, когда остановился. Их вернёт «Прежняя расстановка» в «Сценах»: выберите это время`
        : `остались несохранённые правки от ${at}: сервер не смог записать файл, когда остановился. Они лежат в ${copy}`;
      env.log(`Остались несохранённые правки ${rel} от ${at}: они лежат в ${copy}`);
      return { path: '', code: 'invariant', level: 'warn', msg };
    } catch (e) {
      env.log(`Несохранённые правки ${rel} не проверены: ${textOf(e)}`);
      return null;
    }
  }

  const loaded = await load();
  const left = await unsaved(loaded.value);
  if (left) loaded.problem = loaded.problem ? { ...loaded.problem, issues: [...loaded.problem.issues, left].slice(0, LIMITS.issuesPerFile) } : problemOf('schema', 'warn', [left]);
  let value = loaded.value;
  let diskTag = loaded.diskTag;
  let oldVersion = loaded.oldVersion;
  /** Of the file as it was read; stays for the run. */
  const readProblem = loaded.problem;
  const problemFns: Array<() => void> = [];
  /** env.clock() of the first failed write since the last one that got through. */
  let failingSince: number | null = null;
  /** Why the last write failed, Russian. */
  let lastFailure = '';
  let busyProblem: FileProblem | null = null;
  /** What the log was last told of a write that did not happen: the same is not said at every try. Null: the file is written. */
  let toldFailure: string | null = null;
  /** The value grew past what a start agrees to read: it is not written, the file keeps the last state that fits. */
  let sizeProblem: FileProblem | null = null;

  /** Whether these bytes may go to the file; one over the limit makes the problem once and is kept from the disk. */
  function fits(bytes: Buffer): boolean {
    if (bytes.length <= spec.maxBytes) {
      if (sizeProblem) {
        sizeProblem = null;
        env.log(`Файл ${rel} снова помещается в предел и записывается`);
        problemsChanged();
      }
      return true;
    }
    if (!sizeProblem) {
      const why = `${bytes.length} байт при пределе ${spec.maxBytes}`;
      env.log(`Файл ${rel} больше предела (${why}) и не записывается: на диске остаётся прежнее состояние`);
      sizeProblem = problemOf('size', 'error', [{ path: '', code: 'size', level: 'error', msg: `состояние больше предела (${why}) и не записывается: на диске остаётся последнее, что в него помещалось, изменения пока только в памяти. Уберите лишнее (например, старые рисунки или записи), и файл запишется сам` }], { pending: true });
      problemsChanged();
    }
    return false;
  }

  function problemsChanged(): void {
    for (const fn of problemFns) {
      try {
        fn();
      } catch (e) {
        env.log(`Сбой при рассылке списка проблем (${rel}): ${textOf(e)}`);
      }
    }
  }

  function logOnce(line: string): void {
    if (toldFailure !== line) env.log(line);
    toldFailure = line;
  }

  function failed(): void {
    failingSince ??= env.clock();
    if (busyProblem || env.clock() - failingSince < BUSY_PROBLEM_MS) return;
    busyProblem = problemOf('busy', 'error', [{ path: '', code: 'missing', level: 'error', msg: `файл не записывается: ${lastFailure || 'причина в консоли'}; изменения стола пока только в памяти` }], { pending: true });
    problemsChanged();
  }

  let dirty = false;
  /** env.clock() when the last write started. */
  let lastWriteAt = -Infinity;
  /** performance.now() by which the next write should start; Infinity: none is wanted. */
  let due = Infinity;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  /** The file was in use: sets stop waiting for it, and the retry timer takes over. */
  let parked = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  /** Hash of the bytes a write is putting in place right now. */
  let writing: string | null = null;
  /** Hash of the bytes flushSync put in place while a write was on its way: the server's own, never an outside edit. */
  let flushedMidWrite: string | null = null;
  /** The replace on its way, for flushSync to outwait and to stop. */
  let flight: Flight | null = null;
  let waiters: Array<() => void> = [];
  /** The folder of the campaign was away: bytes found in the file are of an older copy, not somebody's edit. */
  let older = false;
  /** They may be somebody's edit all the same: it is the folder that went, or the first files of the other one were met before. */
  let edited = false;
  /** The value flushSync last kept as .pending, so that a second exit path does not copy it again. */
  let pendingKept: T | null = null;
  /** The file name of that copy, until a state as new is in the file. */
  let pendingCopy: string | null = null;

  function release(): void {
    const list = waiters;
    waiters = [];
    for (const done of list) done();
  }

  const gapMs = Math.min(spec.minGapMs, env.maxGapMs ?? Infinity);
  function gapLeft(): number {
    // a clock that jumped back must not hold the file for longer than one gap
    return Math.min(gapMs, Math.max(0, lastWriteAt + gapMs - env.clock()));
  }

  function arm(): void {
    if (running || due === Infinity) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(fire, Math.max(0, due - performance.now()));
  }

  function want(delayMs: number): void {
    due = Math.min(due, performance.now() + delayMs);
    arm();
  }

  function start(): Promise<void> {
    if (timer) clearTimeout(timer);
    timer = null;
    due = Infinity;
    running = writeOnce().finally(() => {
      running = null;
      arm();
    });
    return running;
  }

  function fire(): void {
    timer = null;
    if (dirty) {
      void start();
      return;
    }
    due = Infinity;
    release();
  }

  function retryLater(): void {
    const ms = probe.retryMs ?? BUSY_RETRY_MS;
    if (ms <= 0 || retry) return;
    retry = setTimeout(() => {
      retry = null;
      if (dirty && parked) want(0);
    }, ms);
    retry.unref();
  }

  function onWritten(tag: string): void {
    if (toldFailure !== null) env.log(`Файл ${rel} записан`);
    toldFailure = null;
    failingSince = null;
    if (busyProblem) {
      busyProblem = null;
      problemsChanged();
    }
    if (pendingCopy !== null) {
      try {
        env.backups.decided(spec.collection, spec.id, pendingCopy, false);
      } catch (e) {
        env.log(`Копия несохранённых правок ${rel} не отмечена: ${textOf(e)}`);
      }
      pendingCopy = null;
    }
    diskTag = tag;
    oldVersion = null;
    parked = false;
    if (retry) clearTimeout(retry);
    retry = null;
  }

  function reportOutside(): void {
    if (older) {
      env.log(`Файл ${rel} из вернувшейся папки кампании старее стола и перезаписан; копия ${spec.backups ? 'в backups' : 'рядом с ним'}`);
      if (edited && BY_HAND.has(spec.collection)) env.overwritten?.(rel, `backups/${spec.collection}/${spec.id}`);
      return;
    }
    // the GM can act on a changed table; the index and the relay state are the server's own bookkeeping
    if (spec.outside !== undefined || spec.collection === 'tables') {
      const n: Notice = spec.outside !== undefined
        ? { level: 'warn', code: spec.outside.code, text: spec.outside.text, file: rel }
        : { level: 'warn', code: 'table-outside', text: 'Файл стола изменён снаружи и перезаписан; копия в backups', file: rel };
      try {
        onOutside(n);
      } catch (e) {
        env.log(`Сбой при рассылке уведомления о ${rel}: ${textOf(e)}`);
      }
    } else {
      env.log(`Файл ${rel} изменён снаружи и перезаписан; копия ${spec.backups ? 'в backups' : 'рядом с ним'}`);
    }
  }

  /** Puts the bytes in place. Foreign bytes found by the guard are kept first; false: not written, try later. */
  async function replace(bytes: Buffer): Promise<boolean> {
    let expect = diskTag;
    let foreign = false;
    for (let round = 0; round < 3; round++) {
      writing = sha256(bytes);
      flight = { moving: null, stopped: false };
      const r = await replaceGuarded(spec.file, bytes, expect, {
        flight,
        tmpDir: env.tmpDir,
        delaysMs: probe.delaysMs,
        fault: probe.fault,
        onBefore: async (old) => {
          // foreign bytes were set aside already
          if (!old || !spec.backups || foreign) return;
          try {
            await env.backups.keep(spec.collection, spec.id, old, oldVersion === null ? undefined : `v${oldVersion}`);
          } catch (e) {
            env.log(`Не удалось сохранить копию ${rel} в backups: ${textOf(e)}`);
          }
        },
      });
      writing = null;
      flight = null;
      if (r.state === 'written') {
        onWritten(r.tag);
        if (foreign) reportOutside();
        older = false;
        if (flushedMidWrite !== null) {
          const newest = flushedMidWrite;
          flushedMidWrite = null;
          const now = await readCapped(spec.file, COPY_MAX_BYTES);
          if (now.state === 'ok' && now.tag === newest) {
            // flushSync wrote its newer value after this one: the newest is in place
            onWritten(newest);
          } else {
            // this older one landed over it: write the newest again
            dirty = true;
            want(0);
          }
        }
        return true;
      }
      if (r.state === 'busy') {
        lastFailure = r.error;
        logOnce(`Файл ${rel} не записан: ${r.error}; повторю`);
        return false;
      }
      const now = await readCapped(spec.file, COPY_MAX_BYTES);
      if (now.state === 'missing') {
        // deleted from outside: there is nothing to keep, and the file is written again
        expect = null;
        continue;
      }
      if (now.state !== 'ok') {
        lastFailure = 'он изменён снаружи, а копию не сохранить';
        logOnce(`Файл ${rel} изменён снаружи, а копию не сохранить (${now.state === 'busy' ? now.error : 'он слишком большой'}); повторю`);
        return false;
      }
      if (flushedMidWrite !== null && now.tag === flushedMidWrite) {
        // the newer bytes flushSync wrote meanwhile are in place: this older write is not needed
        flushedMidWrite = null;
        onWritten(now.tag);
        return true;
      }
      if (!(await setAside(now.bytes, 'outside'))) return false;
      expect = now.tag;
      foreign = true;
    }
    lastFailure = 'он всё время меняется снаружи';
    logOnce(`Файл ${rel} всё время меняется снаружи; повторю`);
    return false;
  }

  async function writeOnce(): Promise<void> {
    const covered = waiters;
    waiters = [];
    const next = value;
    dirty = false;
    lastWriteAt = env.clock();
    let ok = false;
    try {
      const bytes = Buffer.from(spec.print(next), 'utf8');
      // a file the next start would take for broken is not written: the one on the disk stays the last good state
      if (!fits(bytes)) {
        // not a busy file: the next set writes at once, once it fits again
        parked = false;
        if (retry) clearTimeout(retry);
        retry = null;
        for (const done of covered) done();
        return;
      }
      ok = await replace(bytes);
    } catch (e) {
      lastFailure = `сбой: ${textOf(e)}`;
      logOnce(`Сбой при записи ${rel}: ${textOf(e)}`);
    }
    if (!ok) {
      dirty = true;
      parked = true;
      retryLater();
      failed();
    } else if (dirty) {
      // set while the file was in use and this try was on its way: such a set asks for no write of its own
      want(gapLeft());
    }
    for (const done of covered) done();
  }

  onReturn(spec.file, (other, again) => {
    // never written, and nothing to write
    if (diskTag === null && !dirty) return;
    older = true;
    edited = !other || again;
    dirty = true;
    parked = false;
    want(0);
  });

  const file: OwnedFile<T> = {
    get: () => value,

    set(next, o) {
      value = next;
      dirty = true;
      if (parked) return Promise.resolve();
      const done = new Promise<void>((resolve) => waiters.push(resolve));
      want(o?.soon ? Math.min(SOON_MS, gapLeft()) : gapLeft());
      return done;
    },

    async flush() {
      while (running) await running;
      if (dirty) await start();
    },

    flushSync() {
      if (timer) clearTimeout(timer);
      timer = null;
      due = Infinity;
      // a write on its way may not land before the process ends, so its value is written here as well
      // a state over the limit was never written: it is not lost at exit either
      if (!dirty && running === null && sizeProblem === null) return;
      try {
        const bytes = Buffer.from(spec.print(value), 'utf8');
        if (!fits(bytes)) {
          // the file keeps the last state that fits; this one waits in backups as a busy file's would (once per value)
          if (!spec.backups || pendingKept === value) return;
          const copy = env.backups.keepSync(spec.collection, spec.id, bytes, 'pending');
          pendingKept = value;
          env.log(`Файл ${rel} больше предела и не записан при выходе; последнее состояние сохранено в ${relOf(env.campaignDir, copy)}`);
          return;
        }
        if (flight !== null) settleFlight(flight);
        let state = replaceGuardedSync(spec.file, bytes, diskTag, env.tmpDir);
        // a write that was on its way may have landed already: its bytes are the server's own
        if (state === 'changed' && writing !== null) state = replaceGuardedSync(spec.file, bytes, writing, env.tmpDir);
        if (state !== 'written') {
          const why = givenUp(spec.file) ? 'папку кампании занял другой сервер' : state === 'busy' ? 'файл занят' : 'он изменён снаружи';
          if (!spec.backups) {
            env.log(`Файл ${rel} не записан при выходе: ${why}`);
            return;
          }
          // as a sheet's edits: the last state is not lost, it waits in backups for the GM (once per value)
          if (pendingKept === value) return;
          const copy = env.backups.keepSync(spec.collection, spec.id, bytes, 'pending');
          pendingKept = value;
          pendingCopy = path.basename(copy);
          env.log(`Файл ${rel} не записан при выходе (${why}); последнее состояние сохранено в ${relOf(env.campaignDir, copy)}`);
          return;
        }
        onWritten(sha256(bytes));
        if (writing !== null) flushedMidWrite = sha256(bytes);
        if (flight !== null) flight.stopped = true;
        dirty = false;
        release();
      } catch (e) {
        env.log(`Сбой при записи ${rel}: ${textOf(e)}`);
      }
    },

    unsaved: () => dirty && pendingKept !== value,
    stuck: () => (dirty && parked ? rel : null),

    problems: () => {
      const p = sizeProblem ?? busyProblem ?? readProblem;
      return p ? [p] : [];
    },
    onProblems(fn) {
      problemFns.push(fn);
    },
  };

  return { file, corrupt: loaded.corrupt };

}
