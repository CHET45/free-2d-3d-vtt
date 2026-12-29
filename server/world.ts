// The table in memory: characters, abilities and the campaign settings from their files, the figurines of the
// running scene from its table file, the live switches of the scene. Every change takes a revision from one
// counter; a view carries the revision at which what that viewer may see of the entity last changed, so that
// equal revisions mean equal views and a viewer is sent an entity only when its part of it changed.

import path from 'node:path';
import { effectiveStatus } from '../shared/approval.ts';
import type { SchemaHooks } from '../shared/hooks.ts';
import { isId, newId } from '../shared/ids.ts';
import type { Issue } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import { deepEqual, MERGE } from '../shared/merge.ts';
import { defaultSettings } from '../shared/model.ts';
import type {
  Ability, AssetId, AssetMeta, CampaignSettings, Character, Id, ObjectsFile, Settings, TableFile,
} from '../shared/model.ts';
import type { Verdict } from '../shared/permissions.ts';
import type { FileAction, FileProblem, Notice } from '../shared/protocol.ts';
import { printAbility, printCharacter, printMask, printSettings, printTable } from '../shared/stable-json.ts';
import { parseAbilityFile, parseCharacterFile, parseMaskFile, parseObjectsFile, parseSettingsFile, parseTableFile } from '../shared/validate.ts';
import { emptyMask, maskActive } from '../shared/mask.ts';
import type { MaskFile } from '../shared/mask.ts';
import { noneAhead } from './clock.ts';
import { emptyObjects, objectsState, objectsText } from './objects.ts';
import { emptyTouched, normalize } from './ops.ts';
import type { OpEnv, Touched } from './ops.ts';
import { readCapped } from './store/atomic.ts';
import { openBackups } from './store/backups.ts';
import { openCollection } from './store/collection.ts';
import type { ChangeKind, FileCollection, StoreEnv } from './store/collection.ts';
import { openOwned } from './store/owned.ts';

import { finalOnRead, makeWorld, renoteHolders, revBook } from './world-core.ts';
import type { Doing } from './doing.ts';
import type { World } from './world-core.ts';

export { each, finalOnRead, makeWorld, memoryWorld, revBook } from './world-core.ts';
export type { Bag, Core, RevBook, World } from './world-core.ts';

// ── Over the campaign folder ─────────────────────────────────────────────────

const plural = (n: number, one: string, few: string, many: string) => {
  const tens = n % 100;
  const ones = n % 10;
  return `${n} ${tens >= 11 && tens <= 14 ? many : ones === 1 ? one : ones >= 2 && ones <= 4 ? few : many}`;
};

const at = (issue: Issue) => (issue.line !== undefined ? `:${issue.line}:${issue.col ?? 1}` : '');
const pointer = (issue: Issue) => (issue.path === '' ? '' : ` ${issue.path}`);

export interface OpenWorld {
  world: World;
  /** Changes that came from disk, normalised already. */
  onOutside(fn: (t: Touched, n: Notice | null) => void): void;
  problems(): FileProblem[];
  onProblems(fn: () => void): void;
  resolve(file: string, action: FileAction): Promise<Verdict>;
  /** Russian lines for the console. */
  report(): string[];
  close(): Promise<void>;
  /** Writes what is waiting, synchronously, and keeps everything running: for a process in trouble. */
  flushSync(): void;
  /** Something of the table is neither in its file nor in backups. */
  unsaved(): boolean;
  /** Writes what waits; then a file, relative to the campaign, that takes no write, or null. */
  stuck(): Promise<string | null>;
  closeSync(): void;
}


/** Opens the files of the campaign and the table of the scene; the folder pollers start with it. */
export async function openWorld(o: {
  campaignDir: string; scene: string; hooks: SchemaHooks; settings: Settings;
  assets(id: AssetId): AssetMeta | undefined; clock(): number; pollMs?: number; maxGapMs?: number; overwritten?: StoreEnv['overwritten']; log(line: string): void;
  /** What pages draw the scene (createTableServer's `sceneKind`): on '3d' a fog drawn by hand that closes something is a warning. */
  sceneKind?: '2d' | '3d';
  /** The note of the actions that change two files (doing.ts). */
  doing?: Pick<Doing, 'begin'>;
}): Promise<OpenWorld> {
  const dir = o.campaignDir;
  // a base kept across a restart never matches a revision of the new run by accident
  let revs = o.clock();
  const nextRev = () => ++revs;
  const env: StoreEnv = {
    campaignDir: dir,
    tmpDir: path.join(dir, '.runtime', 'tmp'),
    backups: openBackups(path.join(dir, 'backups'), o.clock),
    clock: o.clock,
    nextRev,
    log: o.log,
    pollMs: o.pollMs ?? 700,
    maxGapMs: o.maxGapMs,
    overwritten: o.overwritten,
  };
  const outsideFns: Array<(t: Touched, n: Notice | null) => void> = [];
  const problemFns: Array<() => void> = [];
  const emit = (t: Touched, n: Notice | null) => {
    for (const fn of outsideFns) {
      try {
        fn(t, n);
      } catch (e) {
        o.log(`Сбой при рассылке изменения из файла: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  };
  const problemsChanged = () => {
    for (const fn of problemFns) {
      try {
        fn();
      } catch (e) {
        o.log(`Сбой при рассылке списка проблем: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  };

  const settingsStore = (await openCollection<CampaignSettings>({
    name: 'settings', dir, single: 'settings.json', maxBytes: LIMITS.fileBytes.settings, maxCount: 1,
    parse: (raw) => parseSettingsFile(raw), print: printSettings, merge: MERGE.settings,
  }, env)).store;
  const abilityStore = (await openCollection<Ability>({
    name: 'abilities', dir: path.join(dir, 'abilities'), single: null, maxBytes: LIMITS.fileBytes.abilities, maxCount: LIMITS.abilities,
    parse: (raw, id) => parseAbilityFile(raw, id, o.hooks), print: (a) => printAbility(a, o.hooks), merge: MERGE.ability,
  }, env)).store;
  const refs = { asset: (id: AssetId) => o.assets(id)?.kind ?? null, ability: (id: Id) => abilityStore.has(id) };
  const charStore = (await openCollection<Character>({
    name: 'characters', dir: path.join(dir, 'characters'), single: null, maxBytes: LIMITS.fileBytes.characters, maxCount: LIMITS.characters,
    // what the world reads takes the final Защита, as what it writes does (putChar): an outside edit leaves no stale `defense`
    parse: (raw, id) => finalOnRead(parseCharacterFile(raw, id, o.hooks, refs)), print: printCharacter, merge: MERGE.character,
  }, env)).store;

  const tableFile = path.join(dir, 'tables', `${o.scene}.json`);
  const tableRel = `tables/${o.scene}.json`;
  const { file: table, corrupt } = await openOwned<TableFile>({
    file: tableFile, maxBytes: LIMITS.fileBytes.table, collection: 'tables', id: o.scene, backups: true,
    parse(raw) {
      const r = parseTableFile(raw, o.scene);
      if (r.ok) noneAhead(r.value, o.clock());
      return r;
    },
    print: printTable, empty: () => ({ scene: o.scene, tokens: [] }), minGapMs: 1000,
  }, env, (n) => emit(emptyTouched(), n));
  const tokens = new Map(table.get().tokens.map((t) => [t.id, t]));

  const objectsRel = `objects/${o.scene}.json`;
  const { file: objectsFile, corrupt: objectsCorrupt } = await openOwned<ObjectsFile>({
    file: path.join(dir, 'objects', `${o.scene}.json`), maxBytes: LIMITS.fileBytes.objects, collection: 'objects', id: o.scene, backups: true,
    parse(raw) {
      const r = parseObjectsFile(raw, o.scene, { asset: (id) => o.assets(id)?.kind ?? null });
      if (r.ok) noneAhead(r.value, o.clock());
      return r;
    },
    // the text the size check of the change already printed (server/objects.ts), not a second print
    print: objectsText,
    empty: () => emptyObjects(o.scene), minGapMs: 1000,
    outside: { code: 'object', text: 'Файл объектов сцены изменён снаружи: правка сохранена в backups и заменена состоянием стола' },
  }, env, (n) => emit(emptyTouched(), n));

  // the GM's fog drawn by hand (shared/mask.ts), a file of its own so that strokes never swell the table's; no file: none
  const masksRel = `masks/${o.scene}.json`;
  const { file: maskFile, corrupt: maskCorrupt } = await openOwned<MaskFile>({
    file: path.join(dir, 'masks', `${o.scene}.json`), maxBytes: LIMITS.fileBytes.masks, collection: 'masks', id: o.scene, backups: true,
    parse: (raw) => parseMaskFile(raw, o.scene), print: printMask, empty: () => ({ scene: o.scene, ...emptyMask() }), minGapMs: 200,
    outside: { code: 'fog', text: 'Файл тумана сцены изменён снаружи: правка сохранена в backups и заменена состоянием стола' },
  }, env, (n) => emit(emptyTouched(), n));

  const DEFAULTS = defaultSettings();
  const book = revBook((id) => abilityStore.get(id)?.castBy === 'gm');
  const bags: Record<'characters' | 'abilities', FileCollection<Character> | FileCollection<Ability>> = { characters: charStore, abilities: abilityStore };
  const world = makeWorld({
    scene: o.scene,
    settings: o.settings,
    chars: charStore,
    abilities: abilityStore,
    campaign: () => settingsStore.get('settings') ?? DEFAULTS,
    putCampaign: (c) => settingsStore.put('settings', c),
    tokens,
    now: o.clock,
    turn: table.get().turn ?? null,
    saveTable: (soon, turn) => {
      // the way of a last move lives in memory only: after a restart every figurine stands at its end
      const file: TableFile = { scene: o.scene, tokens: [...tokens.values()].map(({ path: _path, ...t }) => t) };
      if (turn !== null) file.turn = turn;
      return table.set(file, { soon });
    },
    nextRev,
    asset: o.assets,
    reserved: (collection, id) => bags[collection].problems().some((p) => p.entity?.id === id),
    book,
    ...(o.doing ? { doing: {
      begin: (files: readonly string[]) => o.doing!.begin(files), table: tableRel, things: objectsRel,
      clean: () => [charStore, abilityStore, table, objectsFile].every((s) => s.stuck() === null),
    } } : {}),
    objects: objectsState(objectsFile.get()),
    saveObjects: (f) => objectsFile.set(f, { soon: true }),
    async keepObjects(text) {
      try {
        await env.backups.keep('objects', o.scene, Buffer.from(text, 'utf8'), 'deleted');
      } catch (e) {
        o.log(`Не удалось сохранить копию ${objectsRel}: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    mask: { base: maskFile.get().base, actions: maskFile.get().actions },
    saveMask: (m) => {
      const saved = maskFile.set({ scene: o.scene, base: m.base, actions: m.actions }, { soon: true });
      refreshMaskScene();
      return saved;
    },
  });
  const opEnv: OpEnv = { now: o.clock, newId, random: Math.random, hooks: o.hooks };

  // A figurine goes only when its character's file is not on disk. A character that did not load is
  // still coming: a file in use at this moment or in a folder that could not be listed loads with a later poll, one
  // past the folder's cap when a place frees, a broken one once it is fixed; until then its figurines wait in the
  // file, unseen, under the orphan warning
  const fileless = new Set<Id>();
  for (const char of new Set([...tokens.values()].map((t) => t.char))) {
    if (charStore.has(char)) continue;
    const r = await readCapped(path.join(dir, 'characters', `${char}.json`), LIMITS.fileBytes.characters);
    if (r.state === 'missing') fileless.add(char);
  }
  const homeless = [...tokens.values()].filter((t) => fileless.has(t.char));
  if (homeless.length > 0) {
    const before = await readCapped(tableFile, LIMITS.fileBytes.table);
    let copy: string | null = null;
    if (before.state === 'ok') {
      try {
        copy = await env.backups.keep('tables', o.scene, before.bytes, 'deleted');
      } catch (e) {
        o.log(`Не удалось сохранить копию ${tableRel}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    for (const t of homeless) world.dropToken(t.id);
    const which = homeless.map((t) => `${t.id} (characters/${t.char}.json)`).join(', ');
    o.log(copy === null
      ? `Со стола убраны фигурки, у которых нет файла персонажа: ${which}`
      : `Со стола убраны фигурки, у которых нет файла персонажа: ${which}; прежний стол сохранён в ${path.relative(dir, copy).split(path.sep).join('/')}`);
  }
  // nothing is awaited from here to the listeners below: a change a poller reports in between would reach nobody
  for (const id of charStore.ids()) book.note('char', id, charStore.get(id)!, charStore.rev(id));
  for (const id of abilityStore.ids()) book.note('ability', id, abilityStore.get(id)!, abilityStore.rev(id));
  for (const t of tokens.values()) book.note('token', t.id, t, nextRev());
  normalize(world, { ...emptyTouched(), chars: new Set(charStore.ids()) }, opEnv);

  /** Figurines nobody sees because their character is not loaded: one warning for the table file. */
  function orphansOf(): FileProblem | null {
    const list = [...tokens.values()];
    const lost = list.filter((t) => !charStore.has(t.char));
    if (lost.length === 0) return null;
    return {
      file: tableRel, kind: 'orphan', level: 'warn', at: o.clock(), entity: null, serving: 'last-good', pending: false, actions: [],
      issues: lost.slice(0, LIMITS.issuesPerFile).map((t): Issue => ({
        path: `/tokens/${list.indexOf(t)}`, code: 'ref', level: 'warn',
        msg: `фигурку «${t.label ?? t.id}» никто не видит: персонаж ${t.char} не загружен`,
      })),
    };
  }
  let orphans = orphansOf();
  const refreshOrphans = () => {
    const next = orphansOf();
    if (deepEqual(next?.issues ?? null, orphans?.issues ?? null)) return;
    orphans = next;
    problemsChanged();
  };

  /** The fields whose change moves abilities between sheets, or a character in or out of the folder. */
  const movesAccess = (kind: ChangeKind, fields: string[]) =>
    kind === 'added' || kind === 'removed' || fields.some((f) => f === '' || /^\/(owner|abilities|kind)(\/|$)/.test(f));

  charStore.on((id, kind, fields, notice) => {
    const t = emptyTouched();
    t.chars.add(id);
    const c = charStore.get(id);
    if (kind === 'removed' || !c) book.forget('char', id);
    else book.note('char', id, c, charStore.rev(id));
    t.access = movesAccess(kind, fields);
    const extra = normalize(world, t, opEnv);
    for (const tok of extra.tokens) t.tokens.add(tok);
    if (extra.turn) t.turn = true;
    refreshOrphans();
    emit(t, notice);
  });
  abilityStore.on((id, kind, _fields, notice) => {
    const t = emptyTouched();
    t.abilities.add(id);
    const before = book.last('ability', id) as Ability | undefined;
    const a = abilityStore.get(id);
    if (kind === 'removed' || !a) book.forget('ability', id);
    else book.note('ability', id, a, abilityStore.rev(id));
    renoteHolders(book, charStore.ids().flatMap((c) => charStore.get(c) ?? []), id);
    emit(t, notice);
    if (kind === 'added' && charStore.problems().length > 0) problemsChanged();
    if (a && before && effectiveStatus(before) === 'approved' && effectiveStatus(a) === 'changed') {
      emit(emptyTouched(), {
        level: 'warn', code: 'approval-reset', text: `Способность «${a.name}» изменена после проверки`, file: `abilities/${id}.json`,
      });
    }
  });
  settingsStore.on((_id, _kind, _fields, notice) => {
    emit({ ...emptyTouched(), campaign: true }, notice);
  });
  for (const store of [settingsStore, abilityStore, charStore]) store.onProblems(problemsChanged);
  table.onProblems(problemsChanged);
  objectsFile.onProblems(problemsChanged);
  maskFile.onProblems(problemsChanged);

  /**
   * The fog drawn by hand on a scene the 3D pages draw: it hides figurines from players there, but no page shows it. One
   * warning for its file while it closes something.
   */
  const maskSceneOf = (): FileProblem | null => (o.sceneKind !== '3d' || !maskActive(world.mask()) ? null : {
    file: masksRel, kind: 'schema', level: 'warn', at: o.clock(), entity: null, serving: 'last-good', pending: false, actions: [],
    issues: [{
      path: '', code: 'ref', level: 'warn',
      msg: 'туман от руки на этой сцене действует (фигурки под ним скрыты от игроков), но 3D-страница его не рисует; убрать его: удалить этот файл при остановленном сервере',
    }],
  });
  let maskScene = maskSceneOf();
  function refreshMaskScene(): void {
    const next = maskSceneOf();
    if ((next === null) === (maskScene === null)) return;
    maskScene = next;
    problemsChanged();
  }

  /** The table's own file: what its read found, a write that keeps failing, and the figurines nobody sees, as one entry. */
  const tableProblems = (): FileProblem[] => {
    const own = table.problems();
    if (own.length === 0) return orphans ? [orphans] : [];
    return orphans ? [{ ...own[0], issues: [...own[0].issues, ...orphans.issues].slice(0, LIMITS.issuesPerFile) }] : own;
  };
  /**
   * The sheets' files. An archive of the workshop brings a sheet and its abilities at once, each folder is read at its own time, so
   * a sheet may be read first: an ability that has come since is not missing any more.
   */
  const charProblems = (): FileProblem[] => charStore.problems().flatMap((p) => {
    const names = p.entity === null ? undefined : charStore.get(p.entity.id)?.abilities;
    const issues = p.issues.filter((i) => {
      const at = i.level === 'warn' && i.code === 'ref' ? /^\/abilities\/(\d+)$/.exec(i.path)?.[1] : undefined;
      const id = at === undefined ? undefined : names?.[Number(at)];
      return id === undefined || !abilityStore.has(id);
    });
    return issues.length === p.issues.length ? [p] : issues.length > 0 || p.unsaved ? [{ ...p, issues }] : [];
  });
  const problems = (): FileProblem[] =>
    [...settingsStore.problems(), ...abilityStore.problems(), ...charProblems(), ...tableProblems(), ...objectsFile.problems(), ...maskFile.problems(), ...(maskScene ? [maskScene] : [])]
      .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

  const stores = [settingsStore, abilityStore, charStore];
  const written = () => Promise.all([...stores.map((s) => s.flush()), table.flush(), objectsFile.flush(), maskFile.flush()]);
  const flushSync = () => {
    for (const s of stores) s.flushSync();
    table.flushSync();
    objectsFile.flushSync();
    maskFile.flushSync();
  };
  return {
    world,
    onOutside(fn) {
      outsideFns.push(fn);
    },
    problems,
    async stuck() {
      await written();
      for (const f of [...stores, table, objectsFile, maskFile]) if (f.stuck() !== null) return f.stuck();
      return null;
    },
    unsaved: () => [...stores, table, objectsFile, maskFile].some((f) => f.unsaved()),
    onProblems(fn) {
      problemFns.push(fn);
    },
    resolve(file, action) {
      if (file === 'settings.json') return settingsStore.resolve('settings', action);
      const m = /^(characters|abilities)\/([^/]+)\.json$/.exec(file);
      if (!m || !isId(m[2])) return Promise.resolve({ ok: false, code: 'not-found' });
      return m[1] === 'characters' ? charStore.resolve(m[2], action) : abilityStore.resolve(m[2], action);
    },
    report() {
      const list = problems();
      const broken = list.filter((p) => p.level === 'error').length;
      const people = plural(charStore.ids().length, 'персонаж', 'персонажа', 'персонажей');
      const lines = [
        `Кампания: ${people}, ${plural(abilityStore.ids().length, 'способность', 'способности', 'способностей')}, ${plural(tokens.size, 'фигурка', 'фигурки', 'фигурок')} на сцене; файлов с ошибками: ${broken}`,
      ];
      const fight = world.turn;
      if (fight && fight.round > 1) lines.push(`Раунд ${fight.round}`);
      const things = world.env.objects;
      if (things.length > 0) {
        const wrecked = things.filter((x) => x.wreck !== null).length;
        const zones = things.filter((x) => x.body.kind === 'zone').length;
        lines.push(`Объекты сцены: ${things.length}, разрушено ${wrecked}, зон ${zones}`);
      }
      if (corrupt) lines.push(`  Файл ${tableRel} не прочитан: ${corrupt.from === 'backup' ? 'взята последняя рабочая копия' : 'стол начат пустым'}`);
      if (maskCorrupt) lines.push(`  Файл ${masksRel} не прочитан: ${maskCorrupt.from === 'backup' ? 'взята последняя рабочая копия' : 'туман сцены начат открытым'}`);
      if (objectsCorrupt) {
        lines.push(`  Файл ${objectsRel} не прочитан: ${objectsCorrupt.from === 'backup' ? 'взята последняя рабочая копия' : 'сцена такая, как её строит файл сцены'}`);
      }
      for (const p of list) {
        const first = p.issues[0];
        if (first) lines.push(`  ${p.file}${at(first)}${pointer(first)} [${first.code}] ${first.msg}`);
      }
      return lines;
    },
    async close() {
      await written();
      for (const s of stores) s.close();
      // a pass of a poller still on its way ends first: after close nothing reads the folders any more
      await Promise.all(stores.map((s) => s.poller.tick()));
    },
    flushSync,
    closeSync() {
      flushSync();
      for (const s of stores) s.close();
    },
  };
}
