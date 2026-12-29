import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Issue, Result } from '../../shared/issue.ts';
import type { Collection } from '../../shared/model.ts';
import type { Notice } from '../../shared/protocol.ts';
import { openBackups } from './backups.ts';
import type { StoreEnv, StoreProbe } from './collection.ts';
import { openOwned } from './owned.ts';
import type { OwnedFile, OwnedSpec } from './owned.ts';

const ROOT = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'store-owned-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

interface Table { scene: string; tokens: Array<{ id: string; x: number }> }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A small stand-in for the table parser: the scene must match, every token needs an id and a number. */
function parseTable(raw: Record<string, unknown>): Result<Table> {
  const issues: Issue[] = [];
  if (raw.scene !== 'example') issues.push({ path: '/scene', code: 'invariant', msg: 'файл другой сцены', level: 'error' });
  const tokens: Table['tokens'] = [];
  if (!Array.isArray(raw.tokens)) {
    issues.push({ path: '/tokens', code: 'type', msg: 'нужен список', level: 'error' });
  } else {
    raw.tokens.forEach((t: unknown, i) => {
      if (isObject(t) && typeof t.id === 'string' && typeof t.x === 'number') tokens.push({ id: t.id, x: t.x });
      else issues.push({ path: `/tokens/${i}`, code: 'type', msg: 'нужны id и x', level: 'error' });
    });
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, value: { scene: 'example', tokens }, warnings: [] };
}

const printTable = (t: Table) => `${JSON.stringify({ v: 1, ...t }, null, 2)}\n`;
const table = (...xs: number[]): Table => ({ scene: 'example', tokens: xs.map((x, i) => ({ id: `t${i}`, x })) });
const EMPTY = table();
const BROKEN = '{ "scene": "example", "tokens": [ { "id": "t0", ';

interface Room {
  campaign: string;
  file: string;
  clock: { now: number };
  notices: Notice[];
  log: string[];
  env: StoreEnv;
  spec: OwnedSpec<Table>;
  prints(): number;
  open(probe?: StoreProbe): Promise<{ file: OwnedFile<Table>; corrupt: { from: 'backup' | 'empty' } | null }>;
  /** Names in the backup folder of this file, oldest first. */
  copies(): string[];
  copyText(name: string): string;
  text(): string;
}

let rooms = 0;

function room(o: { text?: string; backups?: boolean; minGapMs?: number; collection?: Collection; id?: string; maxBytes?: number } = {}): Room {
  const campaign = path.join(ROOT, String(++rooms), 'campaign');
  const file = path.join(campaign, 'tables', 'example.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (o.text !== undefined) fs.writeFileSync(file, o.text);
  const clock = { now: Date.UTC(2026, 10, 13, 18, 0, 0) };
  const notices: Notice[] = [];
  const log: string[] = [];
  let revs = 0;
  const env: StoreEnv = {
    campaignDir: campaign,
    tmpDir: path.join(campaign, '.runtime', 'tmp'),
    backups: openBackups(path.join(campaign, 'backups'), () => clock.now),
    clock: () => clock.now,
    nextRev: () => ++revs,
    log: (line) => log.push(line),
    pollMs: 0,
  };
  let prints = 0;
  const collection = o.collection ?? 'tables';
  const id = o.id ?? 'example';
  const spec: OwnedSpec<Table> = {
    file,
    maxBytes: o.maxBytes ?? 100_000,
    collection,
    id,
    backups: o.backups ?? true,
    parse: parseTable,
    print: (t) => {
      prints++;
      return printTable(t);
    },
    empty: () => table(),
    minGapMs: o.minGapMs ?? 1_000,
  };
  const folder = path.join(campaign, 'backups', collection, id);
  return {
    campaign, file, clock, notices, log, env, spec,
    prints: () => prints,
    open: (probe) => openOwned(spec, env, (n) => notices.push(n), probe),
    copies: () => (fs.existsSync(folder) ? fs.readdirSync(folder).sort() : []),
    copyText: (name) => fs.readFileSync(path.join(folder, name), 'utf8'),
    text: () => fs.readFileSync(file, 'utf8'),
  };
}

const fsError = (code: string) => Object.assign(new Error(`${code}: injected`), { code });
const since = (t0: number) => performance.now() - t0;

test('a missing file opens with the empty value, and the first set writes it at once', async () => {
  const r = room();
  const { file, corrupt } = await r.open();
  assert.equal(corrupt, null);
  assert.deepEqual(file.get(), EMPTY);
  const next = table(1, 2);
  const written = file.set(next);
  assert.deepEqual(file.get(), next);
  await written;
  assert.equal(r.text(), printTable(next));
  assert.deepEqual(r.copies(), []);
  assert.deepEqual(r.notices, []);
});

test('a valid file opens with its value, and its first rewrite keeps a timed copy of the old bytes', async () => {
  const r = room({ text: printTable(table(5)) });
  const { file, corrupt } = await r.open();
  assert.equal(corrupt, null);
  assert.deepEqual(file.get(), table(5));
  await file.set(table(6));
  assert.equal(r.text(), printTable(table(6)));
  const copies = r.copies().filter((name) => !/\.(daily|start)\.json$/.test(name));
  assert.equal(copies.length, 1);
  assert.match(copies[0], /^\d{8}-\d{6}(-\d+)?\.json$/);
  assert.equal(r.copyText(copies[0]), printTable(table(5)));
});

test('inside the gap two sets make one write of the newest value, and it waits for the gap', async () => {
  const r = room({ minGapMs: 300 });
  const { file } = await r.open();
  await file.set(table(1));
  assert.equal(r.prints(), 1);
  const t0 = performance.now();
  await Promise.all([file.set(table(2)), file.set(table(3))]);
  assert.ok(since(t0) >= 290, `waited ${since(t0)} ms`);
  assert.equal(r.prints(), 2);
  assert.equal(r.text(), printTable(table(3)));
});

test('once the gap has passed on the clock, a set writes at once', async () => {
  const r = room({ minGapMs: 60_000 });
  const { file } = await r.open();
  await file.set(table(1));
  r.clock.now += 60_000;
  const t0 = performance.now();
  await file.set(table(2));
  assert.ok(since(t0) < 30_000);
  assert.equal(r.text(), printTable(table(2)));
});

test('soon writes within 150 ms even inside the gap', async () => {
  const r = room({ minGapMs: 60_000 });
  const { file } = await r.open();
  await file.set(table(1));
  const t0 = performance.now();
  await file.set(table(2), { soon: true });
  assert.ok(since(t0) >= 140, `waited ${since(t0)} ms`);
  assert.ok(since(t0) < 30_000);
  assert.equal(r.text(), printTable(table(2)));
});

test('a soon set pulls an earlier plain set into its write', async () => {
  const r = room({ minGapMs: 60_000 });
  const { file } = await r.open();
  await file.set(table(1));
  const plain = file.set(table(2));
  await file.set(table(3), { soon: true });
  await plain;
  assert.equal(r.prints(), 2);
  assert.equal(r.text(), printTable(table(3)));
});

test('a set made while a write is on its way waits for the next write', async () => {
  const r = room({ minGapMs: 200 });
  let owned: OwnedFile<Table> | null = null;
  let later: Promise<void> | null = null;
  let setAt = 0;
  const fault = (step: 'temp' | 'guard' | 'rename') => {
    if (step !== 'temp' || !owned || later) return;
    setAt = performance.now();
    later = owned.set(table(2));
  };
  const { file } = await r.open({ fault });
  owned = file;
  await file.set(table(1));
  // the first write reports its own value, not the one that came while it ran
  assert.equal(r.text(), printTable(table(1)));
  assert.ok(later);
  await later;
  assert.ok(since(setAt) >= 195, `waited ${since(setAt)} ms`);
  assert.equal(r.text(), printTable(table(2)));
});

test('flush writes at once inside the gap and resolves when the bytes are on disk', async () => {
  const r = room({ minGapMs: 60_000 });
  const { file } = await r.open();
  await file.set(table(1));
  const pending = file.set(table(2));
  await file.flush();
  assert.equal(r.text(), printTable(table(2)));
  await pending;
  await file.flush();
  assert.equal(r.prints(), 2);
});

test('flushSync writes the newest value before it returns, and the pending sets resolve', async () => {
  const r = room({ minGapMs: 60_000 });
  const { file } = await r.open();
  await file.set(table(1));
  const pending = file.set(table(2));
  file.flushSync();
  assert.equal(r.text(), printTable(table(2)));
  await pending;
  file.flushSync();
  assert.equal(r.prints(), 2);
});

test('flushSync while the system is moving an older file into place: the newest value is what stays', async () => {
  for (let round = 0; round < 10; round++) {
    const r = room({ minGapMs: 0 });
    let armed = false;
    let seen = '';
    const fault = (s: 'temp' | 'guard' | 'rename') => {
      if (!armed || s !== 'rename') return;
      armed = false;
      // right after the rename was handed to the system
      process.nextTick(() => {
        void file.set(table(3));
        file.flushSync();
        seen = r.text();
      });
    };
    const { file } = await r.open({ fault });
    await file.set(table(1));
    armed = true;
    await file.set(table(2));
    await file.flush();
    assert.equal(seen, printTable(table(3)), 'at once');
    assert.equal(r.text(), printTable(table(3)), 'and after everything settled');
    assert.deepEqual(r.notices, []);
  }
});

test('flushSync writes a value whose own write is still on its way, and that write changes nothing after it', async () => {
  for (const step of ['temp', 'guard', 'rename'] as const) {
    const r = room();
    let seen: string | null = null;
    let armed = false;
    const fault = (s: 'temp' | 'guard' | 'rename') => {
      if (!armed || s !== step) return;
      armed = false;
      file.flushSync();
      seen = r.text();
    };
    const { file } = await r.open({ fault });
    await file.set(table(1));
    r.clock.now += 60_000;
    armed = true;
    await file.set(table(2));
    assert.equal(seen, printTable(table(2)), `on disk at once, at ${step}`);
    await file.flush();
    assert.equal(r.text(), printTable(table(2)));
    assert.deepEqual(r.notices, []);
    assert.deepEqual(r.copies().filter((name) => name.endsWith('.outside.json')), []);
  }
});

test('a broken file at open is copied to backups as .corrupt, and the newest valid backup is used', async () => {
  const r = room();
  await r.env.backups.keep('tables', 'example', Buffer.from(printTable(table(7))));
  fs.writeFileSync(r.file, BROKEN);
  const { file, corrupt } = await r.open();
  assert.deepEqual(corrupt, { from: 'backup' });
  assert.deepEqual(file.get(), table(7));
  const kept = r.copies().filter((name) => name.endsWith('.corrupt.json'));
  assert.equal(kept.length, 1);
  assert.equal(r.copyText(kept[0]), BROKEN);
  assert.ok(r.log.length > 0);

  // the broken bytes are safe, so the next write replaces them without an outside notice
  await file.set(table(8));
  assert.equal(r.text(), printTable(table(8)));
  assert.deepEqual(r.notices, []);
  assert.equal(r.copies().filter((name) => name.endsWith('.outside.json')).length, 0);
});

test('a broken file without a valid backup starts from the empty value', async () => {
  const r = room({ text: BROKEN });
  const { file, corrupt } = await r.open();
  assert.deepEqual(corrupt, { from: 'empty' });
  assert.deepEqual(file.get(), EMPTY);
  assert.equal(r.copies().filter((name) => name.endsWith('.corrupt.json')).length, 1);
});

test('a file that the parser refuses and one over the size cap are corrupt too', async () => {
  const cases: Array<{ what: string; text: string; maxBytes?: number }> = [
    { what: 'parser', text: printTable({ scene: 'other', tokens: [] }) },
    { what: 'size', text: printTable(table(1, 2, 3)), maxBytes: 20 },
  ];
  for (const c of cases) {
    const r = room({ text: c.text, maxBytes: c.maxBytes });
    const { file, corrupt } = await r.open();
    assert.deepEqual(corrupt, { from: 'empty' }, c.what);
    assert.deepEqual(file.get(), EMPTY, c.what);
    const kept = r.copies().filter((name) => name.endsWith('.corrupt.json'));
    assert.equal(kept.length, 1, c.what);
    assert.equal(r.copyText(kept[0]), c.text, c.what);
  }
});

test('without backups the broken bytes are kept beside the file and the value starts empty', async () => {
  const r = room({ text: BROKEN, backups: false, collection: 'state' });
  const { file, corrupt } = await r.open();
  assert.deepEqual(corrupt, { from: 'empty' });
  assert.deepEqual(file.get(), EMPTY);
  assert.equal(fs.readFileSync(path.join(path.dirname(r.file), 'example.corrupt.json'), 'utf8'), BROKEN);
  assert.equal(fs.existsSync(path.join(r.campaign, 'backups')), false);
});

for (const step of ['temp', 'guard', 'rename'] as const) {
  test(`flushSync during a write (step ${step}) leaves the newest value on disk and is not taken for an outside edit`, async () => {
    const r = room({ minGapMs: 0 });
    let owned: OwnedFile<Table> | null = null;
    let armed = false;
    const fault = (s: 'temp' | 'guard' | 'rename') => {
      if (s !== step || !armed || !owned) return;
      armed = false;
      void owned.set(table(3)); // the next drag frame
      owned.flushSync(); // the crash handler runs now
    };
    const { file } = await r.open({ fault });
    owned = file;
    await file.set(table(1));
    await file.flush();
    armed = true;
    await file.set(table(2));
    await file.flush();
    await file.flush();
    assert.equal(armed, false, 'the fault fired');
    assert.equal(r.text(), printTable(table(3)));
    assert.deepEqual(r.notices, []);
    assert.deepEqual(r.copies().filter((name) => name.endsWith('.outside.json')), []);
    const again = await r.open();
    assert.deepEqual(again.file.get(), table(3));
  });
}

test('bytes that somebody else put in place are kept as .outside, the GM is told, and the write goes on', async () => {
  const r = room({ text: printTable(table(1)), minGapMs: 0 });
  const { file } = await r.open();
  const foreign = printTable(table(99, 98));
  fs.writeFileSync(r.file, foreign);
  await file.set(table(2));
  assert.equal(r.text(), printTable(table(2)));
  const kept = r.copies().filter((name) => name.endsWith('.outside.json'));
  assert.equal(kept.length, 1);
  assert.equal(r.copyText(kept[0]), foreign);
  assert.deepEqual(r.notices, [
    { level: 'warn', code: 'table-outside', text: 'Файл стола изменён снаружи и перезаписан; копия в backups', file: 'tables/example.json' },
  ]);

  // after that the server's own bytes are in place again: the next write is an ordinary one
  r.notices.length = 0;
  await file.flush();
  await file.set(table(3));
  assert.equal(r.text(), printTable(table(3)));
  assert.deepEqual(r.notices, []);
});

test('an outside edit that lands while the write is on its way is caught by the guard and kept', async () => {
  const r = room({ text: printTable(table(1)) });
  const foreign = printTable(table(50));
  let armed = true;
  const fault = (step: 'temp' | 'guard' | 'rename') => {
    if (step === 'guard' && armed) {
      armed = false;
      fs.writeFileSync(r.file, foreign);
    }
  };
  const { file } = await r.open({ fault });
  await file.set(table(2));
  assert.equal(r.text(), printTable(table(2)));
  const kept = r.copies().filter((name) => name.endsWith('.outside.json'));
  assert.equal(kept.length, 1);
  assert.equal(r.copyText(kept[0]), foreign);
  assert.equal(r.notices.length, 1);
  assert.equal(r.notices[0].code, 'table-outside');
});

test('the asset index and the relay state take an outside change without a notice', async () => {
  const index = room({ text: printTable(table(1)), collection: 'assets', id: 'index' });
  const opened = await index.open();
  fs.writeFileSync(index.file, printTable(table(40)));
  await opened.file.set(table(2));
  assert.equal(index.text(), printTable(table(2)));
  assert.equal(index.copies().filter((name) => name.endsWith('.outside.json')).length, 1);
  assert.deepEqual(index.notices, []);
  assert.ok(index.log.length > 0);

  const state = room({ text: printTable(table(1)), collection: 'state', backups: false });
  const relay = await state.open();
  fs.writeFileSync(state.file, printTable(table(41)));
  await relay.file.set(table(3));
  assert.equal(state.text(), printTable(table(3)));
  assert.equal(fs.readFileSync(path.join(path.dirname(state.file), 'example.outside.json'), 'utf8'), printTable(table(41)));
  assert.deepEqual(state.notices, []);
  assert.equal(fs.existsSync(path.join(state.campaign, 'backups')), false);
});

test('a file deleted outside is written again, without a copy and without a notice', async () => {
  const r = room({ text: printTable(table(1)) });
  const { file } = await r.open();
  fs.unlinkSync(r.file);
  await file.set(table(2));
  assert.equal(r.text(), printTable(table(2)));
  assert.equal(r.copies().filter((name) => name.endsWith('.outside.json')).length, 0);
  assert.deepEqual(r.notices, []);
});

test('a file in use: the set resolves, the value waits in memory, and flush tries again', async () => {
  const r = room({ text: printTable(table(1)), minGapMs: 0 });
  let busy = true;
  const fault = (step: 'temp' | 'guard' | 'rename') => {
    if (step === 'rename' && busy) throw fsError('EBUSY');
  };
  const { file } = await r.open({ fault, delaysMs: [], retryMs: 0 });
  await file.set(table(2));
  assert.equal(r.text(), printTable(table(1)));
  assert.deepEqual(file.get(), table(2));
  // while the file is in use a set does not wait for it
  await file.set(table(3));
  assert.equal(r.text(), printTable(table(1)));
  assert.ok(r.log.some((line) => line.includes('занят')));

  busy = false;
  await file.flush();
  assert.equal(r.text(), printTable(table(3)));
  assert.equal(fs.readdirSync(r.env.tmpDir).length, 0);
});

test('a file in use is tried again by itself after the retry pause', async () => {
  const r = room({ text: printTable(table(1)), minGapMs: 0 });
  let busy = 0;
  const fault = (step: 'temp' | 'guard' | 'rename') => {
    if (step === 'rename' && busy-- > 0) throw fsError('EBUSY');
  };
  const { file } = await r.open({ fault, delaysMs: [], retryMs: 30 });
  busy = 1;
  await file.set(table(2));
  assert.equal(r.text(), printTable(table(1)));
  for (let i = 0; i < 200 && r.text() !== printTable(table(2)); i++) await new Promise((done) => setTimeout(done, 10));
  assert.equal(r.text(), printTable(table(2)));
});

test('a value set while the try that gets through is on its way is written after it', async () => {
  const r = room({ text: printTable(table(1)), minGapMs: 20 });
  let guards = 0;
  const { file } = await r.open({
    delaysMs: [],
    retryMs: 30,
    fault: (step) => {
      if (step !== 'guard') return;
      // the first write finds the file in use; the figure moves on in the middle of the second one
      if (++guards === 1) throw fsError('EBUSY');
      if (guards === 2) void file.set(table(3));
    },
  });
  await file.set(table(2));
  assert.equal(file.stuck(), 'tables/example.json');
  for (let i = 0; i < 100 && r.text() !== printTable(table(3)); i++) await sleep(20);
  assert.equal(r.text(), printTable(table(3)));
  assert.equal(file.unsaved(), false);
});

test('an older version is read through the migration, and its bytes get a .v1 copy before the first rewrite', async () => {
  interface State { reveals: unknown[]; settings: Record<string, unknown> }
  const parseState = (raw: Record<string, unknown>): Result<State> =>
    Array.isArray(raw.reveals) && isObject(raw.settings)
      ? { ok: true, value: { reveals: raw.reveals, settings: raw.settings }, warnings: [] }
      : { ok: false, issues: [{ path: '', code: 'type', msg: 'не то состояние', level: 'error' }] };
  const printState = (s: State) => `${JSON.stringify({ v: 2, ...s }, null, 2)}\n`;
  const old = `${JSON.stringify({ reveals: { door: { id: 'door' } }, tokens: { a: {} }, props: {}, settings: { camLock: true } })}\n`;

  for (const backups of [true, false]) {
    const r = room({ text: old });
    const spec: OwnedSpec<State> = {
      file: r.file, maxBytes: 100_000, collection: 'state', id: 'example', backups,
      parse: parseState, print: printState, empty: () => ({ reveals: [], settings: {} }), minGapMs: 0,
    };
    const { file, corrupt } = await openOwned(spec, r.env, (n) => r.notices.push(n));
    assert.equal(corrupt, null);
    assert.deepEqual(file.get(), { reveals: [{ id: 'door' }], settings: { camLock: true } });
    // reading never writes
    assert.equal(r.text(), old);
    await file.set({ reveals: [], settings: { camLock: false } });
    assert.equal(r.text(), printState({ reveals: [], settings: { camLock: false } }));
    const folder = path.join(r.campaign, 'backups', 'state', 'example');
    const copies = (fs.existsSync(folder) ? fs.readdirSync(folder) : []).filter((name) => !/\.(daily|start)\.json$/.test(name));
    if (backups) {
      assert.equal(copies.length, 1);
      assert.match(copies[0], /\.v1\.json$/);
      assert.equal(fs.readFileSync(path.join(folder, copies[0]), 'utf8'), old);
    } else {
      assert.deepEqual(copies, []);
    }
  }
});

test('a printer that throws costs the write, not the value', async () => {
  const r = room({ minGapMs: 0 });
  let fail = true;
  r.spec.print = (t) => {
    if (fail) throw new Error('printer failed');
    return printTable(t);
  };
  const { file } = await r.open({ retryMs: 0 });
  await file.set(table(4));
  assert.equal(fs.existsSync(r.file), false);
  assert.ok(r.log.length > 0);
  fail = false;
  await file.flush();
  assert.equal(r.text(), printTable(table(4)));
});

test('a file in use at open is waited for, never replaced by a copy or the empty value', async () => {
  const r = room({ text: printTable(table(5)) });
  await r.env.backups.keep('tables', 'example', Buffer.from(printTable(table(1))));
  let busy = 10;
  const readFault = () => {
    if (busy-- > 0) throw fsError('EBUSY');
  };
  const { file, corrupt } = await r.open({ readFault, delaysMs: [1], openWaitMs: 5_000 });
  assert.equal(corrupt, null);
  assert.deepEqual(file.get(), table(5));
});

test('a file that stays in use at open stops the start and is left as it is', async () => {
  const r = room({ text: printTable(table(5)) });
  await r.env.backups.keep('tables', 'example', Buffer.from(printTable(table(1))));
  const readFault = () => {
    throw fsError('EBUSY');
  };
  await assert.rejects(r.open({ readFault, delaysMs: [1], openWaitMs: 50 }), /занят/);
  assert.equal(r.text(), printTable(table(5)));
  assert.equal(r.copies().filter((name) => name.endsWith('.corrupt.json')).length, 0);
});

/** The parser of the real files is lenient: a broken token is left out with a warning, the rest loads. */
function lenientTable(raw: Record<string, unknown>): Result<Table> {
  const warnings: Issue[] = [];
  const tokens: Table['tokens'] = [];
  (Array.isArray(raw.tokens) ? raw.tokens : []).forEach((t: unknown, i) => {
    if (isObject(t) && typeof t.id === 'string' && typeof t.x === 'number') tokens.push({ id: t.id, x: t.x });
    else warnings.push({ path: `/tokens/${i}`, code: 'type', msg: 'фигурка пропущена', level: 'warn' });
  });
  return { ok: true, value: { scene: 'example', tokens }, warnings };
}

test('a file read with something left out keeps a .lenient copy of its bytes and shows the GM a warning that names it', async () => {
  const text = `${JSON.stringify({ v: 1, scene: 'example', tokens: [{ id: 't0', x: 1 }, { id: 't1' }] }, null, 2)}\n`;
  const r = room({ text });
  r.spec.parse = lenientTable;
  const { file, corrupt } = await r.open();
  assert.equal(corrupt, null);
  assert.deepEqual(file.get(), table(1));
  const kept = r.copies().filter((name) => name.endsWith('.lenient.json'));
  assert.equal(kept.length, 1);
  assert.equal(r.copyText(kept[0]), text);
  const problems = file.problems();
  assert.equal(problems.length, 1);
  assert.deepEqual([problems[0].file, problems[0].kind, problems[0].level], ['tables/example.json', 'schema', 'warn']);
  assert.ok(problems[0].issues.some((i) => i.path === '/tokens/1'));
  assert.ok(problems[0].issues.some((i) => i.msg.includes('.lenient.json')));
  // the write that follows drops what was left out; the copy is what keeps it
  await file.set(table(2));
  assert.equal(r.text(), printTable(table(2)));
});

test('a file read whole keeps no .lenient copy and shows no problem', async () => {
  const r = room({ text: printTable(table(5)) });
  r.spec.parse = lenientTable;
  const { file } = await r.open();
  assert.deepEqual(file.problems(), []);
  assert.deepEqual(r.copies().filter((name) => !name.endsWith('.start.json')), []);
});

test('a write that keeps failing for 10 s is a busy problem of the GM, with the edits pending; it clears once a write gets through', async () => {
  const r = room({ text: printTable(table(1)), minGapMs: 0 });
  let busy = true;
  const fault = (step: 'temp' | 'guard' | 'rename') => {
    if (step === 'rename' && busy) throw fsError('ENOSPC');
  };
  const { file } = await r.open({ fault, delaysMs: [], retryMs: 0 });
  let calls = 0;
  file.onProblems(() => calls++);
  await file.set(table(2));
  assert.deepEqual(file.problems(), []);
  r.clock.now += 11_000;
  await file.flush();
  const p = file.problems();
  assert.equal(p.length, 1);
  assert.deepEqual([p[0].file, p[0].kind, p[0].level, p[0].pending], ['tables/example.json', 'busy', 'error', true]);
  assert.match(p[0].issues[0].msg, /нет места/);
  assert.equal(calls, 1);
  busy = false;
  await file.flush();
  assert.deepEqual(file.problems(), []);
  assert.equal(calls, 2);
  assert.equal(r.text(), printTable(table(2)));
});

test('a file of a newer version stops the start and is left as it is: an older engine never serves a copy in its place', async () => {
  const text = `${JSON.stringify({ v: 2, scene: 'example', tokens: [] })}\n`;
  const r = room({ text });
  await r.env.backups.keep('tables', 'example', Buffer.from(printTable(table(1))));
  await assert.rejects(r.open(), /более новой версией/);
  assert.equal(r.text(), text);
  assert.equal(r.copies().filter((name) => name.endsWith('.corrupt.json')).length, 0);
});

test('a corrupt file is a problem of the GM: what is wrong, what the table serves, where the bytes are', async () => {
  const r = room();
  await r.env.backups.keep('tables', 'example', Buffer.from(printTable(table(7))));
  fs.writeFileSync(r.file, BROKEN);
  const { file } = await r.open();
  const p = file.problems();
  assert.equal(p.length, 1);
  assert.deepEqual([p[0].file, p[0].kind, p[0].level, p[0].serving], ['tables/example.json', 'syntax', 'error', 'last-good']);
  assert.ok(p[0].issues.some((i) => i.msg.includes('.corrupt.json')));

  const empty = room({ text: BROKEN });
  const opened = await empty.open();
  assert.equal(opened.file.problems()[0].serving, 'nothing');
});

test('every start keeps a .start copy of the file it read, ten of them', async () => {
  const r = room({ text: printTable(table(5)) });
  for (let i = 0; i < 12; i++) {
    r.clock.now += 1_000;
    await r.open();
  }
  const starts = r.copies().filter((name) => name.endsWith('.start.json'));
  assert.equal(starts.length, 10);
  assert.equal(r.copyText(starts[9]), printTable(table(5)));
  const none = room();
  await none.open();
  assert.deepEqual(none.copies(), []);
});

test('a table the exit cannot write (the file changed outside that moment) keeps its last state in backups as .pending', async () => {
  const r = room({ minGapMs: 60_000 });
  const { file } = await r.open();
  await file.set(table(1));
  void file.set(table(2));
  fs.writeFileSync(r.file, printTable(table(5)));
  file.flushSync();
  assert.equal(r.text(), printTable(table(5)));
  const kept = r.copies().filter((name) => name.endsWith('.pending.json'));
  assert.equal(kept.length, 1);
  assert.equal(r.copyText(kept[0]), printTable(table(2)));
  assert.ok(r.log.some((line) => line.includes('backups')));
  file.flushSync();
  assert.equal(r.copies().filter((name) => name.endsWith('.pending.json')).length, 1);
});

test('a last state the exit could not write is a warning of the next start until the file is written again', async () => {
  const r = room({ minGapMs: 0 });
  r.clock.now = Date.now();
  const { file } = await r.open();
  await file.set(table(1));
  const old = new Date(Date.now() - 60_000);
  void file.set(table(2));
  fs.writeFileSync(r.file, printTable(table(5)));
  fs.utimesSync(r.file, old, old);
  file.flushSync();
  const next = await r.open();
  const [p] = next.file.problems();
  assert.deepEqual([p.file, p.level, p.serving, p.actions], ['tables/example.json', 'warn', 'last-good', []]);
  assert.match(p.issues[0].msg, /несохранённые правки.*Прежняя расстановка/);
  assert.deepEqual(next.file.get(), table(5), 'the file stays the truth');
  await next.file.set(table(6));
  const at = new Date(Date.now() + 60_000);
  fs.utimesSync(r.file, at, at);
  assert.deepEqual((await r.open()).file.problems(), []);
});

test('a value over the limit is not written: the file the next start reads stays whole, and the GM is told at once', async () => {
  const r = room({ maxBytes: 400 });
  r.clock.now = Date.now();
  const { file } = await r.open();
  await file.set(table(1));
  const good = r.text();
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(r.file, old, old);
  // the state grew past what the next start agrees to read
  await file.set(table(...Array.from({ length: 40 }, (_, i) => i)));
  await file.flush();
  assert.equal(r.text(), good, 'the last good file stays in place');
  const [problem] = file.problems();
  assert.equal(problem?.kind, 'size');
  assert.match(problem.issues[0].msg, /400/);
  assert.equal(r.log.filter((l) => /больше предела/.test(l)).length, 1, 'one line, not one per write');
  await file.set(table(...Array.from({ length: 41 }, (_, i) => i)));
  await file.flush();
  assert.equal(r.log.filter((l) => /больше предела/.test(l)).length, 1);
  // the exit does not write it either, and the state is not lost: it waits in backups as .pending, once
  await file.set(table(...Array.from({ length: 42 }, (_, i) => i)));
  file.flushSync();
  file.flushSync();
  assert.equal(r.text(), good);
  const pending = r.copies().filter((c) => c.includes('.pending'));
  assert.equal(pending.length, 1, r.copies().join());
  assert.equal(JSON.parse(r.copyText(pending[0])).tokens.length, 42);
  // the next start reads the last good file, not a broken one, and names the copy to the GM
  const reopened = await openOwned(r.spec, r.env, () => {});
  assert.equal(reopened.corrupt, null);
  assert.deepEqual(reopened.file.get(), table(1));
  assert.match(reopened.file.problems()[0]?.issues[0].msg ?? '', /несохранённые правки/);
  // once it fits again it is written and the problem goes
  await file.set(table(2));
  await file.flush();
  assert.deepEqual(JSON.parse(r.text()).tokens, [{ id: 't0', x: 2 }]);
  assert.deepEqual(file.problems(), []);
});

test('a file that takes no write for long is one line of the log, and one more once it is written', async () => {
  const r = room({ text: printTable(table(1)) });
  let why: string | null = 'EBUSY';
  const fault = (step: string) => {
    if (step === 'rename' && why !== null) throw fsError(why);
  };
  const { file } = await r.open({ fault, delaysMs: [], retryMs: 5 });
  void file.set(table(2));
  const lines = () => r.log.filter((x) => x.includes('tables/example.json'));
  const until = async (n: number) => {
    for (const end = performance.now() + 10_000; lines().length < n && performance.now() < end;) await sleep(10);
    // tried many times more: the same reason is said once
    await sleep(100);
  };
  await until(1);
  assert.deepEqual(lines(), ['Файл tables/example.json не записан: файл занят другой программой; повторю']);
  // another reason is news
  why = 'ENOSPC';
  await until(2);
  assert.equal(lines().length, 2);
  assert.match(lines()[1], /нет места на диске/);
  why = null;
  await until(3);
  assert.deepEqual(lines().slice(2), ['Файл tables/example.json записан']);
  void file.set(table(3));
  await file.flush();
  assert.equal(lines().length, 3);
});
