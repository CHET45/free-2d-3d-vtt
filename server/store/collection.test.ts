import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Issue, Result } from '../../shared/issue.ts';
import type { MergeSpec } from '../../shared/merge.ts';
import type { Collection, Id } from '../../shared/model.ts';
import type { Notice } from '../../shared/protocol.ts';
import { openBackups } from './backups.ts';
import type { Backups } from './backups.ts';
import { openCollection, parseStored } from './collection.ts';
import type { ChangeKind, CollectionSpec, FileCollection, LoadReport, StoreEnv, StoreProbe } from './collection.ts';

const ROOT = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'store-collection-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

// ── a small entity with every kind of field the merge cares about ──────────
interface Counter { id: string; name: string; cur: number }
interface Sheet {
  id: Id;
  name: string;
  hp: number;
  hpMax: number;
  notes: string;
  counters: Counter[];
  portrait?: string;
  [key: string]: unknown;
}

const KNOWN = new Set(['v', 'id', 'name', 'hp', 'hpMax', 'notes', 'counters', 'portrait']);
const PICTURES = new Set(['known.png']);
const MERGE_SPEC: MergeSpec = { counters: { listBy: 'id' } };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** Lenient like the file parsers: defaults for what is missing, unknown keys kept and reported, `hp <= hpMax`. */
function parseSheet(raw: Record<string, unknown>, id: Id): Result<Sheet> {
  const issues: Issue[] = [];
  const warnings: Issue[] = [];
  const bad = (at: string, code: Issue['code'], msg: string) => issues.push({ path: at, code, msg, level: 'error' });
  if (raw.id !== undefined && raw.id !== id) bad('/id', 'id-mismatch', 'id не совпадает с именем файла');
  if (typeof raw.name !== 'string' || raw.name === '') bad('/name', 'type', 'нужно имя');
  if (!isInt(raw.hp)) bad('/hp', 'type', 'нужно целое число');
  const hpMax = raw.hpMax === undefined ? 12 : raw.hpMax;
  if (!isInt(hpMax)) bad('/hpMax', 'type', 'нужно целое число');
  if (isInt(raw.hp) && isInt(hpMax) && raw.hp > hpMax) bad('/hp', 'invariant', 'хиты больше максимума');
  const notes = raw.notes === undefined ? '' : raw.notes;
  if (typeof notes !== 'string') bad('/notes', 'type', 'нужен текст');
  const counters: Counter[] = [];
  if (raw.counters !== undefined) {
    if (!Array.isArray(raw.counters)) bad('/counters', 'type', 'нужен список');
    else {
      raw.counters.forEach((c: unknown, i) => {
        if (isObject(c) && typeof c.id === 'string' && typeof c.name === 'string' && isInt(c.cur)) counters.push({ id: c.id, name: c.name, cur: c.cur });
        else bad(`/counters/${i}`, 'type', 'нужны id, name и cur');
      });
    }
  }
  if (raw.portrait !== undefined) {
    if (typeof raw.portrait !== 'string') bad('/portrait', 'type', 'нужно имя файла');
    else if (!PICTURES.has(raw.portrait)) warnings.push({ path: '/portrait', code: 'ref', msg: 'такой картинки нет', level: 'warn' });
  }
  const extra: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(raw)) {
    if (KNOWN.has(key)) continue;
    extra[key] = v;
    warnings.push({ path: `/${key}`, code: 'unknown-key', msg: 'неизвестный ключ', level: 'warn' });
  }
  if (issues.length > 0) return { ok: false, issues };
  const value: Sheet = { id, name: raw.name as string, hp: raw.hp as number, hpMax: hpMax as number, notes: notes as string, counters };
  if (typeof raw.portrait === 'string') value.portrait = raw.portrait;
  return { ok: true, value: { ...value, ...extra }, warnings };
}

const printAs = (v: number) => (s: Sheet) => `${JSON.stringify({ v, ...s }, null, 2)}\n`;
const printSheet = printAs(1);
const sheet = (over: Partial<Sheet> = {}): Sheet => ({ id: 'rin', name: 'Рин', hp: 12, hpMax: 12, notes: '', counters: [], ...over });
const BROKEN = '{\n  "name": "Рин",\n  "hp": 12,\n}\n';

// ── a campaign folder per test ─────────────────────────────────────────────
interface Change { id: Id; kind: ChangeKind; fields: string[]; notice: Notice | null }

interface Room {
  campaign: string;
  dir: string;
  clock: { now: number };
  env: StoreEnv;
  backups: Backups;
  changes: Change[];
  log: string[];
  problemCalls: number;
  prints: number;
  file(name: string): string;
  /** Writes like an editor would, with a modification time no other write in this file has. */
  write(name: string, text: string): void;
  text(name: string): string;
  exists(name: string): boolean;
  /** Names in backups/<collection>/<id>, oldest first. */
  copies(id: Id, collection?: Collection): string[];
  copyText(id: Id, name: string, collection?: Collection): string;
}

let rooms = 0;
let stamps = 0;
const STAMP_BASE = Date.UTC(2020, 0, 1) / 1000;

function room(): Room {
  const campaign = path.join(ROOT, String(++rooms), 'campaign');
  const dir = path.join(campaign, 'characters');
  fs.mkdirSync(dir, { recursive: true });
  const clock = { now: Date.UTC(2026, 10, 13, 18, 0, 0) };
  const backups = openBackups(path.join(campaign, 'backups'), () => clock.now);
  let revs = 0;
  const r: Room = {
    campaign, dir, clock, backups,
    env: {
      campaignDir: campaign,
      tmpDir: path.join(campaign, '.runtime', 'tmp'),
      backups,
      clock: () => clock.now,
      nextRev: () => ++revs,
      log: (line) => r.log.push(line),
      pollMs: 0,
    },
    changes: [],
    log: [],
    problemCalls: 0,
    prints: 0,
    file: (name) => path.join(dir, name),
    write(name, text) {
      const file = path.isAbsolute(name) ? name : path.join(dir, name);
      fs.writeFileSync(file, text);
      const t = STAMP_BASE + ++stamps;
      fs.utimesSync(file, t, t);
    },
    text: (name) => fs.readFileSync(path.join(dir, name), 'utf8'),
    exists: (name) => fs.existsSync(path.join(dir, name)),
    copies(id, collection = 'abilities') {
      const folder = path.join(campaign, 'backups', collection, id);
      return fs.existsSync(folder) ? fs.readdirSync(folder).sort() : [];
    },
    copyText: (id, name, collection = 'abilities') => fs.readFileSync(path.join(campaign, 'backups', collection, id, name), 'utf8'),
  };
  return r;
}

interface OpenOptions {
  maxCount?: number;
  probe?: StoreProbe;
  name?: Collection;
  single?: string | null;
  version?: number;
}

async function open(r: Room, o: OpenOptions = {}): Promise<{ store: FileCollection<Sheet>; report: LoadReport }> {
  const print = printAs(o.version ?? 1);
  const spec: CollectionSpec<Sheet> = {
    // a collection without a migration step: the toy sheet is not a character of version 2
    name: o.name ?? 'abilities',
    dir: o.single ? r.campaign : r.dir,
    single: o.single ?? null,
    maxBytes: 64_000,
    maxCount: o.maxCount ?? 50,
    parse: parseSheet,
    print: (s) => {
      r.prints++;
      return print(s);
    },
    merge: MERGE_SPEC,
  };
  const opened = await openCollection(spec, r.env, o.probe);
  opened.store.on((id, kind, fields, notice) => r.changes.push({ id, kind, fields, notice }));
  opened.store.onProblems(() => r.problemCalls++);
  return opened;
}

/** `passes` poll passes, then every file job they started, and the jobs those started, is done. */
async function settle(store: FileCollection<Sheet>, passes = 2): Promise<void> {
  for (let i = 0; i < passes; i++) await store.poller.tick();
  await store.flush();
}

const fsError = (code: string) => Object.assign(new Error(`${code}: injected`), { code });
const kinds = (r: Room) => r.changes.map((c) => `${c.id}:${c.kind}`);
/** Not a deepEqual against []: that would narrow the list to never[] for the rest of the test. */
const noChanges = (r: Room) => assert.equal(r.changes.length, 0, JSON.stringify(r.changes));
const withSuffix = (names: string[], suffix: string) => names.filter((name) => name.endsWith(suffix));

// ── load ────────────────────────────────────────────────────────────────────

test('load: every valid file is an entity, other files are ignored, and the report counts what was loaded', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  r.write('yuki.json', printSheet(sheet({ id: 'yuki', name: 'Юки', hp: 8, hpMax: 8 })));
  r.write('notes.txt', 'не json');
  const { store, report } = await open(r);
  assert.deepEqual(store.ids().sort(), ['rin', 'yuki']);
  assert.equal(store.has('rin'), true);
  assert.equal(store.has('nobody'), false);
  assert.deepEqual(store.get('rin'), sheet());
  assert.equal(store.get('nobody'), undefined);
  assert.ok(store.rev('rin') > 0);
  assert.notEqual(store.rev('rin'), store.rev('yuki'));
  assert.equal(store.rev('nobody'), 0);
  assert.deepEqual(report, { loaded: 2, problems: [] });
  // the poller knows what the load read: nothing is reported again
  await settle(store, 3);
  noChanges(r);
  store.close();
});

test('load: a broken file is left untouched, its entity is absent, and the problem says what and where', async () => {
  const r = room();
  r.write('rin.json', BROKEN);
  const { store, report } = await open(r);
  assert.equal(store.has('rin'), false);
  assert.equal(report.loaded, 0);
  assert.equal(report.problems.length, 1);
  const p = report.problems[0];
  assert.equal(p.file, 'characters/rin.json');
  assert.equal(p.kind, 'syntax');
  assert.equal(p.level, 'error');
  assert.deepEqual(p.entity, { collection: 'abilities', id: 'rin' });
  assert.equal(p.serving, 'nothing');
  assert.equal(p.pending, false);
  assert.deepEqual(p.actions, []);
  assert.equal(p.issues[0].code, 'syntax');
  assert.equal(p.issues[0].line, 4);
  assert.equal(p.at, r.clock.now);
  assert.deepEqual(store.problems(), report.problems);
  assert.equal(r.text('rin.json'), BROKEN);
  store.close();
});

test('load: an issue of the parser carries the line and column of its pointer', async () => {
  const r = room();
  r.write('rin.json', '{\n  "name": "Рин",\n  "hp": "много"\n}\n');
  const { store, report } = await open(r);
  const issue = report.problems[0].issues[0];
  assert.equal(report.problems[0].kind, 'schema');
  assert.equal(issue.path, '/hp');
  assert.deepEqual([issue.line, issue.col], [3, 9]);
  store.close();
});

test('load: a .json file whose name is not an id gets a name problem and is otherwise ignored', async () => {
  const r = room();
  r.write('Rin.json', printSheet(sheet()));
  r.write('foo (1).json', '{}');
  const { store, report } = await open(r);
  assert.deepEqual(store.ids(), []);
  assert.deepEqual(
    report.problems.map((p) => [p.file, p.kind, p.entity]),
    [['characters/Rin.json', 'name', null], ['characters/foo (1).json', 'name', null]],
  );
  fs.unlinkSync(r.file('Rin.json'));
  await settle(store);
  assert.deepEqual(store.problems().map((p) => p.file), ['characters/foo (1).json']);
  assert.ok(r.problemCalls > 0);
  store.close();
});

test('load: past the count cap the extra files wait with one problem for the folder, and a freed place takes the next', async () => {
  const r = room();
  for (const id of ['a', 'b', 'c']) r.write(`${id}.json`, printSheet(sheet({ id, name: id.toUpperCase() })));
  const { store, report } = await open(r, { maxCount: 2 });
  assert.deepEqual(store.ids().sort(), ['a', 'b']);
  assert.deepEqual(report.problems.map((p) => [p.file, p.kind, p.entity]), [['characters', 'count', null]]);

  fs.unlinkSync(r.file('a.json'));
  await settle(store);
  await settle(store);
  assert.deepEqual(kinds(r), ['a:removed', 'c:added']);
  assert.deepEqual(store.ids().sort(), ['b', 'c']);
  assert.deepEqual(store.problems(), []);
  store.close();
});

test('load: a file of a newer schema version is not loaded, and it is never written', async () => {
  const r = room();
  const newer = '{ "v": 2, "name": "Рин", "hp": 12 }\n';
  r.write('rin.json', newer);
  const { store, report } = await open(r);
  assert.equal(store.has('rin'), false);
  assert.equal(report.problems[0].kind, 'version');
  assert.deepEqual(report.problems[0].actions, []);

  assert.equal(await store.put('rin', sheet({ hp: 5 })), 'parked');
  assert.equal(store.get('rin')?.hp, 5);
  const p = store.problems()[0];
  assert.deepEqual([p.kind, p.pending, p.serving, p.actions], ['version', true, 'last-good', []]);
  assert.deepEqual(await store.resolve('rin', 'overwrite'), { ok: false, code: 'not-found' });
  await store.flush();
  store.flushSync();
  assert.equal(r.text('rin.json'), newer);
  store.close();
});

test('load: warnings (a key nobody knows, a picture that is not there) keep the entity and show as a warning', async () => {
  const r = room();
  r.write('rin.json', JSON.stringify({ name: 'Рин', hp: 12, portrait: 'gone.png', houseRule: 1 }));
  const { store, report } = await open(r);
  assert.equal(store.get('rin')?.houseRule, 1);
  assert.equal(report.loaded, 1);
  const p = report.problems[0];
  assert.deepEqual([p.kind, p.level, p.serving, p.actions], ['schema', 'warn', 'last-good', []]);
  assert.deepEqual(p.issues.map((i) => i.code).sort(), ['ref', 'unknown-key']);

  // once the server writes the file, the warnings are those of the new bytes
  assert.equal(await store.put('rin', { ...sheet(), portrait: 'known.png', houseRule: 1 }), 'saved');
  assert.deepEqual(store.problems()[0].issues.map((i) => i.code), ['unknown-key']);
  assert.equal(await store.put('rin', sheet({ portrait: 'known.png' })), 'saved');
  assert.deepEqual(store.problems(), []);
  assert.equal(JSON.parse(r.text('rin.json')).houseRule, undefined);
  store.close();
});

test('load: a single-file collection reads exactly that file, and its id is the base name', async () => {
  const r = room();
  r.write(path.join(r.campaign, 'settings.json'), JSON.stringify({ name: 'Кампания', hp: 1 }));
  r.write(path.join(r.campaign, 'other.json'), JSON.stringify({ name: 'Другое', hp: 1 }));
  const { store, report } = await open(r, { name: 'settings', single: 'settings.json' });
  assert.deepEqual(store.ids(), ['settings']);
  assert.equal(store.get('settings')?.name, 'Кампания');
  assert.equal(report.loaded, 1);
  assert.equal(await store.put('settings', sheet({ id: 'settings', name: 'Новая' })), 'saved');
  assert.equal(JSON.parse(fs.readFileSync(path.join(r.campaign, 'settings.json'), 'utf8')).name, 'Новая');
  r.write(path.join(r.campaign, 'other.json'), JSON.stringify({ name: 'Ещё', hp: 2 }));
  await settle(store);
  noChanges(r);
  store.close();
});

test('load: a missing single file loads nothing, and the first put creates it', async () => {
  const r = room();
  const { store, report } = await open(r, { name: 'settings', single: 'settings.json' });
  assert.deepEqual(report, { loaded: 0, problems: [] });
  assert.equal(await store.put('settings', sheet({ id: 'settings' })), 'saved');
  assert.ok(fs.existsSync(path.join(r.campaign, 'settings.json')));
  store.close();
});

// ── put and write ───────────────────────────────────────────────────────────

test('put writes the file through the printer and resolves once it is on disk; the poller does not report it', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  const before = store.rev('rin');
  const next = sheet({ hp: 7 });
  const saved = store.put('rin', next);
  assert.equal(store.get('rin'), next);
  assert.ok(store.rev('rin') > before);
  assert.equal(await saved, 'saved');
  assert.equal(r.text('rin.json'), printSheet(next));
  await settle(store, 3);
  noChanges(r);
  assert.equal(fs.readdirSync(r.env.tmpDir).length, 0);
  store.close();
});

test('put of a new entity creates its file', async () => {
  const r = room();
  const { store } = await open(r);
  const yuki = sheet({ id: 'yuki', name: 'Юки' });
  assert.equal(await store.put('yuki', yuki), 'saved');
  assert.equal(r.text('yuki.json'), printSheet(yuki));
  assert.deepEqual(store.ids(), ['yuki']);
  await settle(store);
  noChanges(r);
  store.close();
});

test('puts made while a write waits in the queue join it', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  const results = await Promise.all([store.put('rin', sheet({ hp: 1 })), store.put('rin', sheet({ hp: 2 })), store.put('rin', sheet({ hp: 3 }))]);
  assert.deepEqual(results, ['saved', 'saved', 'saved']);
  assert.equal(r.prints, 1);
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 3 })));
  store.close();
});

test('a put while a write is on its way is written right after it', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  let store: FileCollection<Sheet> | null = null;
  let later: Promise<'saved' | 'parked'> | null = null;
  const fault = (step: 'temp' | 'guard' | 'rename') => {
    if (step === 'rename' && store && !later) later = store.put('rin', sheet({ hp: 2 }));
  };
  store = (await open(r, { probe: { fault } })).store;
  assert.equal(await store.put('rin', sheet({ hp: 1 })), 'saved');
  assert.ok(later);
  assert.equal(await later, 'saved');
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 2 })));
  await settle(store);
  noChanges(r);
  store.close();
});

test('backups: the first rewrite keeps a timed copy of the old bytes, the next only after ten minutes', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  const timed = () => r.copies('rin').filter((name) => !name.endsWith('.daily.json'));
  await store.put('rin', sheet({ hp: 7 }));
  assert.equal(timed().length, 1);
  assert.equal(r.copyText('rin', timed()[0]), printSheet(sheet()));
  await store.put('rin', sheet({ hp: 6 }));
  assert.equal(timed().length, 1);
  r.clock.now += 10 * 60_000;
  await store.put('rin', sheet({ hp: 5 }));
  const copies = timed();
  assert.equal(copies.length, 2);
  assert.equal(r.copyText('rin', copies[1]), printSheet(sheet({ hp: 6 })));
  store.close();
});

test('backups: twelve timed copies and ten of each reason are kept; the newest valid copy is found', async () => {
  const r = room();
  const b = r.backups;
  const text = (n: number) => printSheet(sheet({ hp: n, hpMax: 999 }));
  const bytes = (n: number) => Buffer.from(text(n));
  for (let i = 0; i < 15; i++) {
    r.clock.now += 11 * 60_000;
    assert.ok(await b.keep('abilities', 'rin', bytes(i)));
  }
  assert.equal(await b.keep('abilities', 'rin', bytes(99)), null);
  const timed = r.copies('rin').filter((name) => !name.endsWith('.daily.json'));
  assert.equal(timed.length, 12);
  assert.equal(r.copyText('rin', timed[0]), text(3));

  for (let i = 0; i < 12; i++) assert.ok(await b.keep('abilities', 'rin', bytes(100 + i), 'outside'));
  const outside = withSuffix(r.copies('rin'), '.outside.json');
  assert.equal(outside.length, 10);
  assert.equal(withSuffix(r.copies('rin'), '.json').length - outside.length - withSuffix(r.copies('rin'), '.daily.json').length, 12);
  // copies of one second are numbered in the order they were made, whatever their reason: the last timed copy
  // took number 1 of its second, the twelve that followed 2 to 13, and the oldest two of them are gone
  const numberOf = (name: string) => Number(/^\d{8}-\d{6}(?:-(\d+))?\./.exec(name)?.[1] ?? 1);
  assert.deepEqual(outside.map(numberOf).sort((a, b) => a - b), [4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);

  r.clock.now += 1_000;
  assert.ok(await b.keep('abilities', 'rin', Buffer.from(BROKEN), 'corrupt'));
  const parse = (data: Uint8Array) => parseStored(data, 64_000, 'abilities', (raw) => parseSheet(raw, 'rin'));
  // the newest copies are a broken one and outside edits the server wrote over: the newest valid is the last timed copy
  const found = await b.newestValid('abilities', 'rin', parse);
  assert.equal(found?.value.hp, 14);
  assert.equal(found?.bytes.toString('utf8'), text(14));
  assert.equal(await b.newestValid('abilities', 'nobody', parse), null);
});

test('backups: the first timed copy of each day is kept as .daily too, thirty days of them, outside the count of twelve', async () => {
  const r = room();
  const b = r.backups;
  const bytes = (n: number) => Buffer.from(printSheet(sheet({ hp: n, hpMax: 999 })));
  for (let day = 0; day < 40; day++) {
    for (let i = 0; i < 3; i++) {
      r.clock.now += 11 * 60_000;
      assert.ok(await b.keep('abilities', 'rin', bytes(day * 10 + i)));
    }
    r.clock.now += 24 * 3_600_000 - 33 * 60_000;
  }
  const daily = withSuffix(r.copies('rin'), '.daily.json');
  assert.equal(daily.length, 30);
  assert.equal(new Set(daily.map((name) => name.slice(0, 8))).size, 30);
  assert.equal(r.copyText('rin', daily[29]), printSheet(sheet({ hp: 390, hpMax: 999 })));
  assert.equal(r.copies('rin').length - daily.length, 12);
});

// ── outside changes ─────────────────────────────────────────────────────────

test('an outside edit of a clean entity replaces it: the changed fields, a notice, and a copy of the old value', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  const before = store.rev('rin');
  r.write('rin.json', printSheet(sheet({ hp: 3, notes: 'из файла' })));
  await settle(store);
  assert.equal(r.changes.length, 1);
  const c = r.changes[0];
  assert.deepEqual([c.id, c.kind, [...c.fields].sort()], ['rin', 'outside', ['/hp', '/notes']]);
  assert.equal(c.notice?.code, 'file-changed');
  assert.equal(c.notice?.file, 'characters/rin.json');
  assert.deepEqual([...(c.notice?.fields ?? [])].sort(), ['/hp', '/notes']);
  assert.match(c.notice?.text ?? '', /Рин/);
  assert.deepEqual(store.get('rin'), sheet({ hp: 3, notes: 'из файла' }));
  assert.ok(store.rev('rin') > before);
  const kept = withSuffix(r.copies('rin'), '.outside.json');
  assert.equal(kept.length, 1);
  assert.equal(r.copyText('rin', kept[0]), printSheet(sheet()));
  store.close();
});

test('an outside edit that only respells the file changes nothing, and the next put is not refused', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  const before = store.rev('rin');
  r.write('rin.json', JSON.stringify({ v: 1, ...sheet() }));
  await settle(store);
  noChanges(r);
  assert.equal(store.rev('rin'), before);
  assert.equal(await store.put('rin', sheet({ hp: 4 })), 'saved');
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 4 })));
  store.close();
});

test('a new file is reported on the second pass that finds it unchanged, with a notice', async () => {
  const r = room();
  const { store } = await open(r);
  r.write('yuki.json', printSheet(sheet({ id: 'yuki', name: 'Юки' })));
  await settle(store, 1);
  noChanges(r);
  await settle(store, 1);
  assert.deepEqual(kinds(r), ['yuki:added']);
  assert.equal(r.changes[0].notice?.code, 'file-added');
  assert.equal(store.get('yuki')?.name, 'Юки');
  store.close();
});

test('a half-written file, a truncate-then-write and a delete-and-recreate are never read in between', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  const pass = () => settle(store, 1);

  r.write('rin.json', '{ "name": "Ри');
  await pass();
  r.write('rin.json', printSheet(sheet({ hp: 4 })));
  await pass();
  noChanges(r);
  await pass();

  r.write('rin.json', '');
  await pass();
  r.write('rin.json', printSheet(sheet({ hp: 5 })));
  await pass();
  await pass();

  fs.unlinkSync(r.file('rin.json'));
  await pass();
  r.write('rin.json', printSheet(sheet({ hp: 6 })));
  await pass();
  await pass();

  assert.deepEqual(kinds(r), ['rin:outside', 'rin:outside', 'rin:outside']);
  assert.equal(store.get('rin')?.hp, 6);
  assert.equal(r.problemCalls, 0);
  assert.deepEqual(store.problems(), []);
  store.close();
});

test('a file deleted outside: the entity is dropped, with a notice and a .deleted copy of what the table had', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  await store.put('rin', sheet({ hp: 7 }));
  fs.unlinkSync(r.file('rin.json'));
  await settle(store);
  assert.deepEqual(kinds(r), ['rin:removed']);
  assert.equal(r.changes[0].notice?.code, 'file-removed');
  assert.equal(r.changes[0].notice?.level, 'warn');
  assert.equal(store.has('rin'), false);
  const kept = withSuffix(r.copies('rin'), '.deleted.json');
  assert.equal(kept.length, 1);
  assert.equal(r.copyText('rin', kept[0]), printSheet(sheet({ hp: 7 })));
  store.close();
});

test('a file renamed outside is a removal plus a new file whose id does not match its name', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  fs.renameSync(r.file('rin.json'), r.file('rin-2.json'));
  await settle(store);
  assert.deepEqual(kinds(r), ['rin:removed']);
  assert.equal(store.has('rin-2'), false);
  const p = store.problems();
  assert.equal(p.length, 1);
  assert.equal(p[0].file, 'characters/rin-2.json');
  assert.equal(p[0].kind, 'schema');
  assert.equal(p[0].issues[0].code, 'id-mismatch');
  store.close();
});

test('a broken outside edit: the last good value is served, edits wait in memory, the fixed file merges with them', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  r.write('rin.json', BROKEN);
  await settle(store);
  noChanges(r);
  assert.deepEqual(store.get('rin'), sheet());
  let p = store.problems()[0];
  assert.deepEqual([p.kind, p.serving, p.pending, p.actions], ['syntax', 'last-good', false, ['overwrite']]);
  const calls = r.problemCalls;

  assert.equal(await store.put('rin', sheet({ hp: 7 })), 'parked');
  assert.equal(store.get('rin')?.hp, 7);
  p = store.problems()[0];
  assert.equal(p.pending, true);
  assert.ok(r.problemCalls > calls);
  await store.flush();
  assert.equal(r.text('rin.json'), BROKEN);

  r.write('rin.json', printSheet(sheet({ notes: 'исправлено' })));
  await settle(store);
  assert.deepEqual(store.problems(), []);
  assert.deepEqual(r.changes.map((c) => [c.id, c.kind, c.fields]), [['rin', 'merged', ['/notes']]]);
  assert.equal(r.changes[0].notice?.code, 'file-changed');
  assert.deepEqual(store.get('rin'), sheet({ hp: 7, notes: 'исправлено' }));
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 7, notes: 'исправлено' })));
  store.close();
});

test('a broken file put back exactly as it was clears the problem, and the waiting edit is written', async () => {
  const r = room();
  const good = printSheet(sheet());
  r.write('rin.json', good);
  const { store } = await open(r);
  r.write('rin.json', BROKEN);
  await settle(store);
  assert.equal(await store.put('rin', sheet({ hp: 7 })), 'parked');
  r.write('rin.json', good);
  await settle(store);
  assert.deepEqual(store.problems(), []);
  noChanges(r);
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 7 })));
  store.close();
});

test('the same broken bytes reported again are no news', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  r.write('rin.json', BROKEN);
  await settle(store);
  const calls = r.problemCalls;
  const at = store.problems()[0].at;
  r.clock.now += 5_000;
  store.poller.kick('rin.json');
  await settle(store);
  assert.equal(r.problemCalls, calls);
  assert.equal(store.problems()[0].at, at);
  store.close();
});

test('a file that cannot be read now is asked for again, and is a busy problem only after 10 s', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  let locked = false;
  const readFault = (file: string) => {
    if (locked && path.basename(file) === 'rin.json') throw fsError('EBUSY');
  };
  const { store } = await open(r, { probe: { readFault } });
  locked = true;
  r.write('rin.json', printSheet(sheet({ hp: 3 })));
  await settle(store);
  noChanges(r);
  assert.deepEqual(store.problems(), []);

  r.clock.now += 10_000;
  await settle(store);
  const p = store.problems()[0];
  assert.deepEqual([p.kind, p.serving, p.actions], ['busy', 'last-good', []]);
  assert.equal(store.get('rin')?.hp, 12);

  locked = false;
  await settle(store);
  assert.deepEqual(store.problems(), []);
  assert.deepEqual(kinds(r), ['rin:outside']);
  assert.equal(store.get('rin')?.hp, 3);
  store.close();
});

test('a broken file taken away while an edit waits on its id: the problem goes and the edit is written', async () => {
  const r = room();
  r.write('rin.json', BROKEN);
  const { store } = await open(r);
  assert.equal(await store.put('rin', sheet({ hp: 2 })), 'parked');
  fs.unlinkSync(r.file('rin.json'));
  await settle(store);
  assert.deepEqual(store.problems(), []);
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 2 })));
  noChanges(r);
  store.close();
});

// ── collisions ──────────────────────────────────────────────────────────────

/** An editor that saves while the server renames: Windows refuses the rename, the guard runs again. */
function editAtRename(r: Room, name: string, text: string): StoreProbe {
  let armed = true;
  return {
    delaysMs: [1],
    fault: (step) => {
      if (step !== 'rename' || !armed) return;
      armed = false;
      r.write(name, text);
      throw fsError('EPERM');
    },
  };
}

test('a file edited at the moment the server saves is never written over: the guard finds it and the fields merge', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const outside = printSheet(sheet({ notes: 'из файла' }));
  const { store } = await open(r, { probe: editAtRename(r, 'rin.json', outside) });
  assert.equal(await store.put('rin', sheet({ hp: 7 })), 'parked');
  assert.equal(r.text('rin.json'), outside);
  // edits made before the poller delivers the file wait for it
  assert.equal(await store.put('rin', sheet({ hp: 6 })), 'parked');

  await settle(store);
  assert.deepEqual(r.changes.map((c) => [c.id, c.kind, c.fields]), [['rin', 'merged', ['/notes']]]);
  assert.equal(r.changes[0].notice?.code, 'file-changed');
  assert.deepEqual(store.get('rin'), sheet({ hp: 6, notes: 'из файла' }));
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 6, notes: 'из файла' })));
  assert.deepEqual(withSuffix(r.copies('rin'), '.overridden.json'), []);
  store.close();
});

test('the same field changed on both sides: the file wins, the table version goes to backups, the GM is told', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const outside = printSheet(sheet({ hp: 3 }));
  const { store } = await open(r, { probe: editAtRename(r, 'rin.json', outside) });
  assert.equal(await store.put('rin', sheet({ hp: 7 })), 'parked');
  await settle(store);
  assert.deepEqual(r.changes.map((c) => [c.id, c.kind, c.fields]), [['rin', 'merged', ['/hp']]]);
  const notice = r.changes[0].notice;
  assert.equal(notice?.code, 'merge-override');
  assert.equal(notice?.level, 'warn');
  assert.deepEqual(notice?.fields, ['/hp']);
  assert.deepEqual(store.get('rin'), sheet({ hp: 3 }));
  // the file already says what the table now holds: it is not rewritten
  assert.equal(r.text('rin.json'), outside);
  const kept = withSuffix(r.copies('rin'), '.overridden.json');
  assert.equal(kept.length, 1);
  assert.equal(r.copyText('rin', kept[0]), printSheet(sheet({ hp: 7 })));
  store.close();
});

test('counters merge by id: a counter changed at the table and another changed in the file both survive', async () => {
  const r = room();
  const counters = [{ id: 'ce', name: 'Энергия', cur: 4 }, { id: 'luck', name: 'Удача', cur: 2 }];
  r.write('rin.json', printSheet(sheet({ counters })));
  const outside = printSheet(sheet({ counters: [counters[0], { ...counters[1], cur: 0 }] }));
  const { store } = await open(r, { probe: editAtRename(r, 'rin.json', outside) });
  assert.equal(await store.put('rin', sheet({ counters: [{ ...counters[0], cur: 1 }, counters[1]] })), 'parked');
  await settle(store);
  assert.deepEqual(store.get('rin')?.counters.map((c) => c.cur), [1, 0]);
  assert.deepEqual(r.changes.map((c) => c.fields), [['/counters/luck']]);
  store.close();
});

test('a merge that the parser refuses: the file wins whole, and the table version is kept as .overridden', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet({ hp: 8, hpMax: 10 })));
  const outside = printSheet(sheet({ hp: 8, hpMax: 9 }));
  const { store } = await open(r, { probe: editAtRename(r, 'rin.json', outside) });
  // each side alone is valid; together hp 10 would exceed hpMax 9
  assert.equal(await store.put('rin', sheet({ hp: 10, hpMax: 10 })), 'parked');
  await settle(store);
  assert.deepEqual(store.get('rin'), sheet({ hp: 8, hpMax: 9 }));
  assert.deepEqual(r.changes.map((c) => [c.kind, c.fields]), [['merged', ['/hpMax']]]);
  assert.equal(r.changes[0].notice?.code, 'merge-override');
  assert.deepEqual(r.changes[0].notice?.fields, ['/hp']);
  const kept = withSuffix(r.copies('rin'), '.overridden.json');
  assert.equal(kept.length, 1);
  assert.equal(r.copyText('rin', kept[0]), printSheet(sheet({ hp: 10, hpMax: 10 })));
  assert.equal(r.text('rin.json'), outside);
  store.close();
});

test('an entity made in the app while a file of that name appears outside: the file wins whole', async () => {
  const r = room();
  const outside = printSheet(sheet({ id: 'yuki', name: 'Юки из файла' }));
  let armed = true;
  const fault = (step: 'temp' | 'guard' | 'rename') => {
    if (step !== 'guard' || !armed) return;
    armed = false;
    r.write('yuki.json', outside);
  };
  const { store } = await open(r, { probe: { fault } });
  assert.equal(await store.put('yuki', sheet({ id: 'yuki', name: 'Юки' })), 'parked');
  await settle(store);
  assert.equal(store.get('yuki')?.name, 'Юки из файла');
  assert.deepEqual(r.changes.map((c) => [c.id, c.kind, c.fields]), [['yuki', 'merged', ['']]]);
  assert.equal(r.changes[0].notice?.code, 'merge-override');
  const kept = withSuffix(r.copies('yuki'), '.overridden.json');
  assert.equal(kept.length, 1);
  assert.equal(r.copyText('yuki', kept[0]), printSheet(sheet({ id: 'yuki', name: 'Юки' })));
  assert.equal(r.text('yuki.json'), outside);
  store.close();
});

// ── what the GM decides ─────────────────────────────────────────────────────

test('overwrite: the broken bytes go to backups as .broken, the served value is written, the problem clears', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  await store.put('rin', sheet({ hp: 7 }));
  r.write('rin.json', BROKEN);
  await settle(store);
  assert.deepEqual(await store.resolve('rin', 'restore'), { ok: false, code: 'not-found' });
  assert.deepEqual(await store.resolve('nobody', 'overwrite'), { ok: false, code: 'not-found' });
  assert.deepEqual(await store.resolve('rin', 'overwrite'), { ok: true });
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 7 })));
  assert.deepEqual(store.problems(), []);
  const kept = withSuffix(r.copies('rin'), '.broken.json');
  assert.equal(kept.length, 1);
  assert.equal(r.copyText('rin', kept[0]), BROKEN);
  await settle(store);
  noChanges(r);
  // the file is the server's again: edits are written as usual
  assert.equal(await store.put('rin', sheet({ hp: 6 })), 'saved');
  store.close();
});

test('overwrite refuses bytes that changed after the problem was shown', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  r.write('rin.json', BROKEN);
  await settle(store);
  const newer = '{ "name": "Рин", "hp": ';
  r.write('rin.json', newer);
  assert.deepEqual(await store.resolve('rin', 'overwrite'), { ok: false, code: 'stale' });
  assert.equal(r.text('rin.json'), newer);
  await settle(store);
  assert.deepEqual(await store.resolve('rin', 'overwrite'), { ok: true });
  assert.equal(r.text('rin.json'), printSheet(sheet()));
  store.close();
});

test('restore: a broken file at start with a valid backup offers restore, which brings the entity back', async () => {
  const r = room();
  await r.backups.keep('abilities', 'rin', Buffer.from(printSheet(sheet({ hp: 9 }))));
  r.write('rin.json', BROKEN);
  const { store, report } = await open(r);
  const p = report.problems[0];
  assert.deepEqual([p.serving, p.actions], ['nothing', ['restore']]);
  assert.deepEqual(await store.resolve('rin', 'overwrite'), { ok: false, code: 'not-found' });
  assert.deepEqual(await store.resolve('rin', 'restore'), { ok: true });
  assert.deepEqual(store.get('rin'), sheet({ hp: 9 }));
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 9 })));
  assert.deepEqual(store.problems(), []);
  assert.deepEqual(r.changes.map((c) => [c.id, c.kind, c.notice]), [['rin', 'added', null]]);
  const kept = withSuffix(r.copies('rin'), '.broken.json');
  assert.equal(kept.length, 1);
  assert.equal(r.copyText('rin', kept[0]), BROKEN);
  await settle(store);
  assert.equal(r.changes.length, 1);
  store.close();
});

test('a put on the id of a broken file waits in memory, and overwrite then writes it', async () => {
  const r = room();
  r.write('rin.json', BROKEN);
  const { store } = await open(r);
  assert.equal(await store.put('rin', sheet({ hp: 2 })), 'parked');
  const p = store.problems()[0];
  assert.deepEqual([p.serving, p.pending, p.actions], ['last-good', true, ['overwrite']]);
  assert.deepEqual(await store.resolve('rin', 'overwrite'), { ok: true });
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 2 })));
  store.close();
});

// ── a file that another program holds ───────────────────────────────────────

test('a file in use: the put parks, a busy problem shows after 10 s, and it clears once the write gets through', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  let busy = false;
  const fault = (step: 'temp' | 'guard' | 'rename') => {
    if (step === 'rename' && busy) throw fsError('EBUSY');
  };
  const { store } = await open(r, { probe: { fault, delaysMs: [], retryMs: 0 } });
  busy = true;
  assert.equal(await store.put('rin', sheet({ hp: 7 })), 'parked');
  assert.deepEqual(store.problems(), []);

  r.clock.now += 10_000;
  await store.flush();
  const p = store.problems()[0];
  assert.deepEqual([p.kind, p.serving, p.pending, p.actions], ['busy', 'last-good', true, []]);
  assert.match(p.issues[0].msg, /занят/);

  assert.equal(await store.put('rin', sheet({ hp: 6 })), 'parked');
  busy = false;
  await store.flush();
  assert.deepEqual(store.problems(), []);
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 6 })));
  store.close();
});

test('a file in use is tried again by itself after the retry pause', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  let busy = 1;
  const fault = (step: 'temp' | 'guard' | 'rename') => {
    if (step === 'rename' && busy-- > 0) throw fsError('EBUSY');
  };
  const { store } = await open(r, { probe: { fault, delaysMs: [], retryMs: 20 } });
  assert.equal(await store.put('rin', sheet({ hp: 7 })), 'parked');
  for (let i = 0; i < 200 && r.text('rin.json') !== printSheet(sheet({ hp: 7 })); i++) await new Promise((done) => setTimeout(done, 10));
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 7 })));
  store.close();
});

// ── a thing that goes from one file to another ──

const thing = (n: number): Partial<Sheet> => ({ counters: n === 0 ? [] : [{ id: 'rope', name: 'Верёвка', cur: n }] });
const ropes = (r: Room, name: string) => (JSON.parse(r.text(name)) as Sheet).counters.reduce((n, c) => n + c.cur, 0);
/** One rope from rin to mio, as gifts.ts does it: the receiver first, the giver with what he gave held in his file. */
function handOver(store: FileCollection<Sheet>, kept?: () => void): Promise<Array<'saved' | 'parked'>> {
  const has = (id: Id) => store.get(id)!.counters.reduce((n, c) => n + c.cur, 0);
  const back = (s: Sheet): Sheet => ({ ...s, ...thing(s.counters.reduce((n, c) => n + c.cur, 0) + 1) });
  const got = store.put('mio', { ...store.get('mio')!, ...thing(has('mio') + 1) });
  return Promise.all([got, store.put('rin', { ...store.get('rin')!, ...thing(has('rin') - 1) }, { on: 'mio', back, ...(kept ? { kept } : {}) })]);
}
const pair = (r: Room) => {
  r.write('rin.json', printSheet(sheet(thing(3))));
  r.write('mio.json', printSheet(sheet({ id: 'mio', name: 'Мио' })));
};

test('a thing that goes over: the giver’s file loses it only after the receiver’s has it', async () => {
  const r = room();
  pair(r);
  const order: string[] = [];
  const fault = (step: 'temp' | 'guard' | 'rename', file: string) => {
    if (step === 'rename') order.push(path.basename(file));
  };
  const { store } = await open(r, { probe: { fault, retryMs: 0 } });
  let kept = 0;
  assert.deepEqual(await handOver(store, () => kept++), ['saved', 'saved']);
  assert.deepEqual([order, kept], [['mio.json', 'rin.json'], 1]);
  assert.deepEqual([ropes(r, 'rin.json'), ropes(r, 'mio.json')], [2, 1]);
  store.close();
});

test('the receiver’s file takes no write: the giver’s keeps the thing, whatever else he does, until it is there', async () => {
  const r = room();
  pair(r);
  let busy = true;
  const fault = (step: 'temp' | 'guard' | 'rename', file: string) => {
    if (step === 'rename' && busy && path.basename(file) === 'mio.json') throw fsError('EBUSY');
  };
  const { store } = await open(r, { probe: { fault, delaysMs: [], retryMs: 0 } });
  let kept = 0;
  await handOver(store, () => kept++);
  await handOver(store);
  assert.deepEqual([ropes(r, 'rin.json'), ropes(r, 'mio.json')], [3, 0]);
  await store.put('rin', { ...store.get('rin')!, hp: 5 });
  assert.deepEqual([ropes(r, 'rin.json'), (JSON.parse(r.text('rin.json')) as Sheet).hp, kept], [3, 5, 0], 'his other edits are saved');
  // and one made in the file meanwhile is merged
  r.write('rin.json', printSheet(sheet({ ...thing(3), hp: 5, notes: 'из файла' })));
  await settle(store);
  assert.deepEqual([store.get('rin')!.counters[0]!.cur, store.get('rin')!.notes], [1, 'из файла']);
  busy = false;
  await store.flush();
  assert.deepEqual([ropes(r, 'rin.json'), ropes(r, 'mio.json'), kept], [1, 2, 1]);
  assert.equal(store.unsaved(), false);
  store.close();
});

test('nothing is lost by a stop while the receiver’s file is broken: the thing is in the giver’s, and the edit of the other in backups', async () => {
  for (const stop of ['flushSync', 'close'] as const) {
    const r = room();
    pair(r);
    const { store } = await open(r);
    r.write('mio.json', BROKEN);
    await settle(store);
    await handOver(store);
    await store.flush();
    if (stop === 'flushSync') store.flushSync();
    store.close();
    assert.equal(ropes(r, 'rin.json'), 3, stop);
    assert.equal(withSuffix(r.copies('mio'), '.pending.json').length, 1, stop);
    assert.equal(withSuffix(r.copies('rin'), '.pending.json').length, 0, stop);
  }
});

test('there and back at once, and an exit in the middle: every file has it once', async () => {
  const r = room();
  pair(r);
  const { store } = await open(r);
  const there = handOver(store);
  const back = (s: Sheet): Sheet => ({ ...s, ...thing(s.counters.reduce((n, c) => n + c.cur, 0) + 1) });
  void store.put('rin', sheet(thing(3)));
  void store.put('mio', sheet({ id: 'mio', name: 'Мио' }), { on: 'rin', back });
  store.flushSync();
  assert.deepEqual([ropes(r, 'rin.json'), ropes(r, 'mio.json')], [3, 0]);
  await there;
  await store.flush();
  assert.deepEqual([ropes(r, 'rin.json'), ropes(r, 'mio.json'), store.unsaved()], [3, 0, false]);
  store.close();
});

test('the receiver goes with the thing: the giver’s file lets it go too', async () => {
  const r = room();
  pair(r);
  const { store } = await open(r);
  r.write('mio.json', BROKEN);
  await settle(store);
  let kept = 0;
  await handOver(store, () => kept++);
  await store.remove('mio');
  await store.flush();
  assert.deepEqual([ropes(r, 'rin.json'), kept, store.unsaved()], [2, 0, false]);
  store.close();
});

// ── remove, flushSync, close ────────────────────────────────────────────────

test('remove drops the entity and moves its file into backups as .deleted', async () => {
  const r = room();
  const text = printSheet(sheet());
  r.write('rin.json', text);
  const { store } = await open(r);
  assert.equal(await store.remove('rin'), 'saved');
  assert.equal(store.has('rin'), false);
  assert.equal(r.exists('rin.json'), false);
  const kept = withSuffix(r.copies('rin'), '.deleted.json');
  assert.equal(kept.length, 1);
  assert.equal(r.copyText('rin', kept[0]), text);
  await settle(store);
  noChanges(r);
  assert.equal(await store.remove('nobody'), 'saved');
  store.close();
});

// ── a removal and the jobs already queued for its file ─────────────────────

interface Hold { reached: Promise<void>; release(): void }

/** The next call of `method` on the backups of `r` waits until the test lets it go; the job that made it holds the chain of its file. */
function holdNext(r: Room, method: 'keep' | 'newestValid'): Hold {
  const real = r.backups;
  let reach: () => void = () => {};
  let release: () => void = () => {};
  const reached = new Promise<void>((done) => {
    reach = () => done();
  });
  const gate = new Promise<void>((done) => {
    release = () => done();
  });
  let armed = true;
  const wait = async (called: 'keep' | 'newestValid') => {
    if (called !== method || !armed) return;
    armed = false;
    reach();
    await gate;
  };
  r.env.backups = {
    async keep(collection, id, bytes, reason) {
      await wait('keep');
      return real.keep(collection, id, bytes, reason);
    },
    keepSync: (collection, id, bytes, reason) => real.keepSync(collection, id, bytes, reason),
    copies: (collection, id, reason) => real.copies(collection, id, reason),
    async newestValid(collection, id, parse) {
      await wait('newestValid');
      return real.newestValid(collection, id, parse);
    },
    withPending: (collection) => real.withPending(collection),
    newestPending: (collection, id, parse) => real.newestPending(collection, id, parse),
    decided: (collection, id, name, older) => real.decided(collection, id, name, older),
    removed: (collection, max) => real.removed(collection, max),
    removedOne: (collection, id, copy) => real.removedOne(collection, id, copy),
    returned: (collection, id, copy) => real.returned(collection, id, copy),
    cameBack: (collection, id, same) => real.cameBack(collection, id, same),
  };
  return { reached, release };
}

const remade = sheet({ name: 'Рин вторая', hp: 5 });

test('an id made again while a write of the removed entity waits in the queue: the new entity is written and stays', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  let store: FileCollection<Sheet> | null = null;
  let during: Array<Promise<'saved' | 'parked'>> = [];
  const fault = (step: 'temp' | 'guard' | 'rename') => {
    if (step !== 'rename' || !store || during.length > 0) return;
    // the first write is on its way: an edit queues the next write, then the character is deleted and made again
    during = [store.put('rin', sheet({ hp: 2 })), store.remove('rin'), store.put('rin', remade)];
  };
  store = (await open(r, { probe: { fault } })).store;
  assert.equal(await store.put('rin', sheet({ hp: 1 })), 'parked');
  assert.deepEqual(await Promise.all(during), ['parked', 'saved', 'saved']);
  assert.equal(r.exists('rin.json'), true);
  assert.equal(r.text('rin.json'), printSheet(remade));
  assert.deepEqual(store.get('rin'), remade);
  const kept = withSuffix(r.copies('rin'), '.deleted.json');
  assert.equal(kept.length, 1);
  assert.equal(r.copyText('rin', kept[0]), printSheet(sheet({ hp: 1 })));
  // nothing waits for a reconcile that the poller would never deliver
  assert.equal(await store.put('rin', { ...remade, hp: 4 }), 'saved');
  await settle(store);
  noChanges(r);
  store.close();
  const again = (await open(r)).store;
  assert.deepEqual(again.get('rin'), { ...remade, hp: 4 });
  again.close();
});

test('an id made again while a reconcile reads the old file: the old file goes to backups, the new entity is written', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  let store: FileCollection<Sheet> | null = null;
  let during: Array<Promise<'saved' | 'parked'>> = [];
  let armed = false;
  const readFault = () => {
    if (!armed || !store) return;
    armed = false;
    during = [store.remove('rin'), store.put('rin', remade)];
  };
  store = (await open(r, { probe: { readFault } })).store;
  const outside = printSheet(sheet({ hp: 3 }));
  r.write('rin.json', outside);
  armed = true;
  await settle(store);
  assert.deepEqual(await Promise.all(during), ['saved', 'saved']);
  assert.equal(r.exists('rin.json'), true);
  assert.equal(r.text('rin.json'), printSheet(remade));
  assert.deepEqual(store.get('rin'), remade);
  noChanges(r);
  const kept = withSuffix(r.copies('rin'), '.deleted.json');
  assert.equal(kept.length, 1);
  assert.equal(r.copyText('rin', kept[0]), outside);
  assert.deepEqual(withSuffix(r.copies('rin'), '.overridden.json'), []);
  store.close();
  const again = (await open(r)).store;
  assert.deepEqual(again.get('rin'), remade);
  again.close();
});

test('remove while a reconcile of the file waits in the queue: the entity stays removed, the file goes, nothing is added', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const hold = holdNext(r, 'keep');
  const { store } = await open(r);
  // the write holds the chain while it keeps a copy of the old bytes; the poller queues the outside edit behind it
  const write = store.put('rin', sheet({ hp: 7 }));
  await hold.reached;
  const outside = printSheet(sheet({ hp: 3 }));
  r.write('rin.json', outside);
  await store.poller.tick();
  await store.poller.tick();
  const removed = store.remove('rin');
  hold.release();
  assert.equal(await write, 'parked');
  assert.equal(await removed, 'saved');
  await settle(store);
  assert.equal(store.has('rin'), false);
  assert.equal(r.exists('rin.json'), false);
  noChanges(r);
  const kept = withSuffix(r.copies('rin'), '.deleted.json');
  assert.equal(kept.length, 1);
  assert.equal(r.copyText('rin', kept[0]), outside);
  store.close();
});

test('remove while a reconcile reads the file: the entity stays removed and the file goes', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  let store: FileCollection<Sheet> | null = null;
  let during: Array<Promise<'saved' | 'parked'>> = [];
  let armed = false;
  const readFault = () => {
    if (!armed || !store) return;
    armed = false;
    during = [store.remove('rin')];
  };
  store = (await open(r, { probe: { readFault } })).store;
  r.write('rin.json', printSheet(sheet({ hp: 3 })));
  armed = true;
  await settle(store);
  assert.deepEqual(await Promise.all(during), ['saved']);
  assert.equal(store.has('rin'), false);
  assert.equal(r.exists('rin.json'), false);
  noChanges(r);
  assert.deepEqual(store.problems(), []);
  store.close();
});

test('an id removed and made again while overwrite is on its way: the removal takes the file, the new entity is written', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  let store: FileCollection<Sheet> | null = null;
  let during: Array<Promise<'saved' | 'parked'>> = [];
  let armed = false;
  const fault = (step: 'temp' | 'guard' | 'rename') => {
    if (step !== 'rename' || !armed || !store) return;
    armed = false;
    during = [store.remove('rin'), store.put('rin', remade)];
  };
  store = (await open(r, { probe: { fault } })).store;
  r.write('rin.json', BROKEN);
  await settle(store);
  armed = true;
  assert.deepEqual(await store.resolve('rin', 'overwrite'), { ok: true });
  assert.deepEqual(await Promise.all(during), ['saved', 'saved']);
  assert.equal(r.exists('rin.json'), true);
  assert.equal(r.text('rin.json'), printSheet(remade));
  assert.deepEqual(store.get('rin'), remade);
  assert.deepEqual(store.problems(), []);
  assert.equal(await store.put('rin', { ...remade, hp: 4 }), 'saved');
  await settle(store);
  noChanges(r);
  store.close();
});

test('remove while the store looks for a backup of a broken file: no problem outlives the file', async () => {
  const r = room();
  const hold = holdNext(r, 'newestValid');
  const { store } = await open(r);
  r.write('rin.json', BROKEN);
  await store.poller.tick();
  await store.poller.tick();
  await hold.reached;
  // the GM makes a character of that id and deletes it again while the reconcile waits for the lookup
  const made = store.put('rin', sheet({ hp: 2 }));
  const removed = store.remove('rin');
  hold.release();
  assert.equal(await made, 'parked');
  assert.equal(await removed, 'saved');
  await settle(store);
  assert.equal(store.has('rin'), false);
  assert.equal(r.exists('rin.json'), false);
  assert.deepEqual(store.problems(), []);
  noChanges(r);
  store.close();
});

test('an id made again while the copy of a file deleted outside is kept: the new entity is written, not the edit queued before', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const hold = holdNext(r, 'keep');
  let store: FileCollection<Sheet> | null = null;
  const edits: Array<Promise<'saved' | 'parked'>> = [];
  let armed = false;
  const readFault = () => {
    if (!armed || !store) return;
    armed = false;
    // an edit lands while the reconcile looks for the deleted file: its write queues behind the reconcile
    edits.push(store.put('rin', sheet({ hp: 2 })));
  };
  store = (await open(r, { probe: { readFault } })).store;
  fs.unlinkSync(r.file('rin.json'));
  armed = true;
  await store.poller.tick();
  await store.poller.tick();
  await hold.reached;
  // the entity went with its file; while its last value is kept as .deleted, the GM makes the id again
  const made = store.put('rin', remade);
  hold.release();
  assert.deepEqual(await Promise.all(edits), ['parked']);
  assert.equal(await made, 'saved');
  await settle(store);
  assert.equal(r.text('rin.json'), printSheet(remade));
  assert.deepEqual(store.get('rin'), remade);
  assert.deepEqual(kinds(r), ['rin:removed']);
  store.close();
  const again = (await open(r)).store;
  assert.deepEqual(again.get('rin'), remade);
  again.close();
});

test('flushSync writes what waits in memory before it returns', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const fault = (step: 'temp' | 'guard' | 'rename') => {
    if (step === 'rename') throw fsError('EBUSY');
  };
  const { store } = await open(r, { probe: { fault, delaysMs: [], retryMs: 0 } });
  assert.equal(await store.put('rin', sheet({ hp: 7 })), 'parked');
  store.flushSync();
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 7 })));
  store.close();
});

/** The next rename onto `file` hangs: `meanwhile` runs, and only then the system does it. */
function hangingRename(t: TestContext, file: string, meanwhile: () => void): void {
  const real = fs.promises.rename;
  const put = (value: unknown) => {
    Object.defineProperty(fs.promises, 'rename', { value, configurable: true, writable: true });
    syncBuiltinESMExports();
  };
  t.after(() => put(real));
  let once = true;
  put(async (from: string, to: string) => {
    await null;
    if (once && to === file) {
      once = false;
      meanwhile();
    }
    return real(from, to);
  });
}

test('a write that hung through a flushSync and got there after it: the table goes on with the newest value, and edits by hand are taken as ever', async (t) => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  hangingRename(t, r.file('rin.json'), () => {
    void store.put('rin', sheet({ hp: 3 }));
    store.flushSync();
    assert.equal(r.text('rin.json'), printSheet(sheet()), 'nothing goes under a rename that is on its way');
  });
  void store.put('rin', sheet({ hp: 2 }));
  await settle(store);
  assert.equal(store.get('rin')?.hp, 3);
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 3 })));
  assert.deepEqual(r.changes.map((c) => c.kind), [], 'its own bytes are nobody\'s edit');
  assert.deepEqual(r.copies('rin').filter((n) => /\.(outside|overridden|pending)\./.test(n)), []);
  assert.equal(store.unsaved(), false);
  // the same text as the write that hung, put there by hand: an edit
  r.write('rin.json', printSheet(sheet({ hp: 2 })));
  await settle(store);
  assert.equal(store.get('rin')?.hp, 2);
  assert.deepEqual(r.changes.map((c) => [c.kind, c.fields]), [['outside', ['/hp']]]);
  store.close();
});

test('an edit by hand right after the write that hung got there is merged with what the table holds', async (t) => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  let hung = false;
  const file = r.file('rin.json');
  hangingRename(t, file, () => {
    void store.put('rin', sheet({ hp: 3 }));
    store.flushSync();
    hung = true;
  });
  const real = fs.promises.rename;
  Object.defineProperty(fs.promises, 'rename', { configurable: true, writable: true, value: async (from: string, to: string) => {
    await real(from, to);
    // the other program saves the moment those bytes are there, before the server hears of its own rename
    if (hung && to === file) {
      hung = false;
      r.write('rin.json', printSheet(sheet({ hp: 2, notes: 'рукой' })));
    }
  } });
  syncBuiltinESMExports();
  void store.put('rin', sheet({ hp: 2 }));
  // the write that finds the edit, the look at it, the write of both
  for (let i = 0; i < 10; i++) await settle(store);
  assert.deepEqual([store.get('rin')?.hp, store.get('rin')?.notes], [3, 'рукой']);
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 3, notes: 'рукой' })));
  store.close();
});

test('a table that is closed writes nothing after a write that hung: what is newer waits in backups', async (t) => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  hangingRename(t, r.file('rin.json'), () => {
    void store.put('rin', sheet({ hp: 3 }));
    store.flushSync();
    store.close();
  });
  void store.put('rin', sheet({ hp: 2 }));
  await store.flush();
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 2 })));
  const kept = r.copies('rin').filter((n) => n.endsWith('.pending.json'));
  assert.deepEqual(kept.map((n) => r.copyText('rin', n)), [printSheet(sheet({ hp: 3 }))]);
});

test('after close the poller reports nothing', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  store.close();
  r.write('rin.json', printSheet(sheet({ hp: 1 })));
  await settle(store);
  noChanges(r);
});

// ── schema versions ─────────────────────────────────────────────────────────

test('an older version is migrated in memory, never written by the load, and copied as .v1 before the first rewrite', async () => {
  const r = room();
  const old = '{\n  "name": "Рин",\n  "hp": 12,\n  "tokens": {}\n}\n';
  r.write('rin.json', old);
  const { store } = await open(r, { name: 'state', version: 2 });
  assert.equal(store.get('rin')?.hp, 12);
  assert.equal(r.text('rin.json'), old);
  assert.equal(await store.put('rin', sheet({ hp: 4 })), 'saved');
  const kept = withSuffix(r.copies('rin', 'state'), '.v1.json');
  assert.equal(kept.length, 1);
  assert.equal(r.copyText('rin', kept[0], 'state'), old);
  assert.equal(JSON.parse(r.text('rin.json')).v, 2);
  store.close();
});

test('the issues of an older version name no line: their pointers address the migrated object', async () => {
  const r = room();
  r.write('rin.json', '{\n  "name": "Рин",\n  "hp": "много"\n}\n');
  const { store, report } = await open(r, { name: 'state', version: 2 });
  const issue = report.problems[0].issues[0];
  assert.equal(issue.path, '/hp');
  assert.equal(issue.line, undefined);
  store.close();
});

// ── what memory holds at the end ────────────────────────────────────────────

test('edits of a file broken on disk are kept in backups as .pending at close and at flushSync, once, with a console line', async () => {
  for (const end of ['close', 'flushSync'] as const) {
    const r = room();
    r.write('rin.json', printSheet(sheet()));
    const { store } = await open(r);
    r.write('rin.json', BROKEN);
    await settle(store);
    assert.equal(await store.put('rin', sheet({ hp: 7 })), 'parked');
    if (end === 'close') {
      await store.flush();
      store.close();
    } else {
      store.flushSync();
      store.flushSync();
      store.close();
    }
    assert.equal(r.text('rin.json'), BROKEN, end);
    const kept = withSuffix(r.copies('rin'), '.pending.json');
    assert.equal(kept.length, 1, end);
    assert.equal(r.copyText('rin', kept[0]), printSheet(sheet({ hp: 7 })), end);
    assert.ok(r.log.some((line) => line.includes('rin.json') && line.includes('backups')), end);
  }
});

test('a clean entity of a broken file leaves no .pending copy', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  r.write('rin.json', BROKEN);
  await settle(store);
  store.flushSync();
  store.close();
  assert.deepEqual(withSuffix(r.copies('rin'), '.pending.json'), []);
});

test('a fresh edit that the exit cannot write (the file changed outside that moment) is kept as .pending', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  // the edit has not tried its write yet when the process ends: flushSync is its only chance
  const put = store.put('rin', sheet({ hp: 7 }));
  r.write('rin.json', printSheet(sheet({ hp: 2 })));
  store.flushSync();
  const kept = withSuffix(r.copies('rin'), '.pending.json');
  assert.equal(kept.length, 1);
  assert.equal(r.copyText('rin', kept[0]), printSheet(sheet({ hp: 7 })));
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 2 })));
  store.close();
  await put;
});

// ── edits an earlier run could not write ────────────────────────────────────

/** An evening whose edit (7 hit points) went to backups as .pending: the file was broken by hand and stayed so. */
async function evening(r: Room): Promise<void> {
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  r.write('rin.json', BROKEN);
  await settle(store);
  await store.put('rin', sheet({ hp: 7 }));
  store.flushSync();
  store.close();
  r.changes.length = 0;
  r.clock.now += 3_600_000;
}

test('unsaved edits: offered at the next start even when the file was put right by hand since; taken, they are the file and the table', async () => {
  const r = room();
  await evening(r);
  const at = r.clock.now - 3_600_000;
  const byHand = printSheet(sheet({ notes: 'исправлено' }));
  r.write('rin.json', byHand);
  const { store, report } = await open(r);
  assert.equal(store.get('rin')?.hp, 12, 'nothing is taken without the GM');
  const [p] = report.problems;
  assert.deepEqual([p.file, p.level, p.serving, p.actions, p.unsaved], ['characters/rin.json', 'warn', 'last-good', ['take-unsaved', 'drop-unsaved'], { at }]);
  assert.ok(r.log.some((line) => /несохранённые правки/.test(line)));

  assert.deepEqual(await store.resolve('rin', 'take-unsaved'), { ok: true });
  assert.deepEqual(store.get('rin'), sheet({ hp: 7 }));
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 7 })));
  assert.deepEqual(store.problems(), []);
  assert.deepEqual(kinds(r), ['rin:outside'], 'the pages are told');
  const kept = withSuffix(r.copies('rin'), '.replaced.json');
  assert.equal(r.copyText('rin', kept[0]), byHand, 'the file they replaced is kept');
  assert.deepEqual(await store.resolve('rin', 'take-unsaved'), { ok: false, code: 'not-found' });

  // played on from there: the same edits are not offered a second time
  await store.put('rin', sheet({ hp: 3 }));
  store.close();
  const again = await open(r);
  assert.deepEqual(again.report.problems, []);
  assert.equal(again.store.get('rin')?.hp, 3);
  assert.equal(withSuffix(r.copies('rin'), '.decided.json').length, 1, 'the copy itself is still there');
  again.store.close();
});

test('unsaved edits of a file that is still broken: they stand beside the older copy, and taking them brings the entity back', async () => {
  const r = room();
  await evening(r);
  await r.backups.keep('abilities', 'rin', Buffer.from(printSheet(sheet({ hp: 1 }))));
  const { store, report } = await open(r);
  const [p] = report.problems;
  assert.deepEqual([p.kind, p.serving, p.actions], ['syntax', 'nothing', ['take-unsaved', 'drop-unsaved', 'restore']]);
  assert.deepEqual(await store.resolve('rin', 'take-unsaved'), { ok: true });
  assert.equal(store.get('rin')?.hp, 7);
  assert.deepEqual(kinds(r), ['rin:added']);
  assert.ok(withSuffix(r.copies('rin'), '.broken.json').some((name) => r.copyText('rin', name) === BROKEN));
  assert.deepEqual(store.problems(), []);
  store.close();
});

test('unsaved edits turned down: the file and the copy stay as they are, and nothing is offered again', async () => {
  const r = room();
  await evening(r);
  r.write('rin.json', printSheet(sheet({ hp: 9 })));
  const first = await open(r);
  assert.deepEqual(await first.store.resolve('rin', 'drop-unsaved'), { ok: true });
  assert.deepEqual(first.store.problems(), []);
  first.store.close();
  assert.equal(r.text('rin.json'), printSheet(sheet({ hp: 9 })));
  const kept = withSuffix(r.copies('rin'), '.decided.json');
  assert.equal(r.copyText('rin', kept[0]), printSheet(sheet({ hp: 7 })));
  const again = await open(r);
  assert.deepEqual(again.report.problems, []);
  again.store.close();
});

test('unsaved edits left undecided are offered at every start, whatever the table wrote meanwhile', async () => {
  const r = room();
  await evening(r);
  r.write('rin.json', printSheet(sheet()));
  const first = await open(r);
  await first.store.put('rin', sheet({ hp: 4 }));
  first.store.close();
  const again = await open(r);
  assert.ok(again.report.problems[0]?.unsaved);
  again.store.close();
});

test('unsaved edits are not offered for an entity deleted since, for a file that has them, or into a file of a newer version', async () => {
  const gone = room();
  await evening(gone);
  gone.write('rin.json', printSheet(sheet()));
  const a = await open(gone);
  assert.equal(await a.store.remove('rin'), 'saved');
  a.store.close();
  assert.deepEqual((await open(gone)).report.problems, []);

  const same = room();
  await evening(same);
  same.write('rin.json', printSheet(sheet({ hp: 7 })));
  assert.deepEqual((await open(same)).report.problems, []);

  const newer = room();
  await evening(newer);
  newer.write('rin.json', printAs(99)(sheet()));
  const c = await open(newer);
  assert.deepEqual(c.report.problems[0].actions, []);
  assert.deepEqual(await c.store.resolve('rin', 'take-unsaved'), { ok: false, code: 'not-found' });
  assert.equal(newer.text('rin.json'), printAs(99)(sheet()));
});

test('unsaved edits never go over a file edited since the GM was shown it', async () => {
  const r = room();
  await evening(r);
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  const byHand = printSheet(sheet({ notes: 'только что' }));
  r.write('rin.json', byHand);
  assert.deepEqual(await store.resolve('rin', 'take-unsaved'), { ok: false, code: 'stale' });
  assert.equal(r.text('rin.json'), byHand);
  await settle(store);
  assert.equal(store.get('rin')?.notes, 'только что');
  assert.deepEqual(await store.resolve('rin', 'take-unsaved'), { ok: true });
  store.close();
});

test('unsaved edits: an entity that never reached the disk is offered too', async () => {
  const r = room();
  const fault = () => {
    throw fsError('ENOSPC');
  };
  const { store } = await open(r, { probe: { fault, delaysMs: [], retryMs: 0 } });
  assert.equal(await store.put('rin', sheet({ hp: 7 })), 'parked');
  store.close();
  const again = await open(r);
  assert.deepEqual([again.report.problems[0].serving, again.report.problems[0].entity?.id], ['nothing', 'rin']);
  assert.deepEqual(await again.store.resolve('rin', 'take-unsaved'), { ok: true });
  assert.equal(again.store.get('rin')?.hp, 7);
  again.store.close();
});

test('unsaved edits kept while the server goes on, and written after all, are not offered later', async () => {
  const r = room();
  r.write('rin.json', printSheet(sheet()));
  const { store } = await open(r);
  r.write('rin.json', BROKEN);
  await settle(store);
  await store.put('rin', sheet({ hp: 7 }));
  store.flushSync();
  assert.equal(withSuffix(r.copies('rin'), '.pending.json').length, 1);
  assert.deepEqual(await store.resolve('rin', 'overwrite'), { ok: true });
  assert.equal(withSuffix(r.copies('rin'), '.pending.json').length, 0);
  await store.put('rin', sheet({ hp: 2 }));
  store.close();
  const again = await open(r);
  assert.deepEqual(again.report.problems, []);
  again.store.close();
});
