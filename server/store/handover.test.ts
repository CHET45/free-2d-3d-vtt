import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Id } from '../../shared/model.ts';
import { sha256 } from './atomic.ts';
import { openBackups } from './backups.ts';
import { openCollection } from './collection.ts';
import type { FileCollection, StoreProbe } from './collection.ts';
import { openHandover } from './handover.ts';

const ROOT = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'store-handover-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
// the pauses between two tries of a write are timers that hold no process
const alive = setInterval(() => {}, 1000);
after(() => clearInterval(alive));

interface Purse { id: Id; coins: number; note: string }
const IDS = ['rin', 'mio', 'grom'] as const;
const ALL = 90;
/** One that has no part in what is handed over. */
const ASIDE = 'kei';
let folders = 0;
const folder = (): string => path.join(ROOT, String(++folders), 'campaign');
const print = (p: Purse): string => `${JSON.stringify(p)}\n`;
const fileOf = (campaign: string, id: string): string => path.join(campaign, 'abilities', `${id}.json`);
const read = (campaign: string, id: string): Purse => JSON.parse(fs.readFileSync(fileOf(campaign, id), 'utf8'));
const coins = (campaign: string): number[] => IDS.map((id) => read(campaign, id).coins);
const sum = (list: number[]): number => list.reduce((a, b) => a + b, 0);
const plansOf = (campaign: string): string[] => ['handover-abilities.json', 'handover-abilities-exit.json'].map((f) => path.join(campaign, '.runtime', f));
const planned = (campaign: string): boolean => plansOf(campaign).some((f) => fs.existsSync(f));

function write(campaign: string): void {
  fs.mkdirSync(path.join(campaign, 'abilities'), { recursive: true });
  for (const id of IDS) fs.writeFileSync(fileOf(campaign, id), print({ id, coins: ALL / IDS.length, note: '' }));
  fs.writeFileSync(fileOf(campaign, ASIDE), print({ id: ASIDE, coins: 0, note: '' }));
}

async function open(campaign: string, probe?: StoreProbe): Promise<{ store: FileCollection<Purse>; log: string[] }> {
  const log: string[] = [];
  let rev = 0;
  const { store } = await openCollection<Purse>({
    name: 'abilities', dir: path.join(campaign, 'abilities'), single: null, maxBytes: 64_000, maxCount: 50, merge: {}, print,
    parse: (raw, id) => ({ ok: true, value: { id, coins: raw.coins as number, note: raw.note as string }, warnings: [] }),
  }, {
    campaignDir: campaign, tmpDir: path.join(campaign, '.runtime', 'tmp'), backups: openBackups(path.join(campaign, 'backups'), Date.now),
    clock: Date.now, nextRev: () => ++rev, log: (line) => log.push(line), pollMs: 0,
  }, probe);
  return { store, log };
}

/** As gifts.ts does it: the one it comes to first, and the other keeps it until that one is written. */
function move(store: FileCollection<Purse>, from: Id, to: Id, n: number): void {
  const [a, b] = [store.get(from)!, store.get(to)!];
  void store.put(to, { ...b, coins: b.coins + n });
  void store.put(from, { ...a, coins: a.coins - n }, { on: to, back: (p) => ({ ...p, coins: p.coins + n }) });
}

/** Runs with a copy of the campaign made before and after every rename: what a computer that stopped there leaves. */
async function stops(campaign: string, run: () => Promise<void>): Promise<string[]> {
  const copies: string[] = [];
  const seen = new Set<string>();
  const copy = (): void => {
    const files = [...[...IDS, ASIDE].map((id) => `abilities/${id}.json`), ...plansOf(campaign).map((f) => path.relative(campaign, f))]
      .flatMap((f) => (fs.existsSync(path.join(campaign, f)) ? [[f, fs.readFileSync(path.join(campaign, f), 'utf8')] as const] : []));
    const state = JSON.stringify(files);
    if (seen.has(state)) return;
    seen.add(state);
    const to = folder();
    for (const [f, text] of files) {
      fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true });
      fs.writeFileSync(path.join(to, f), text);
    }
    copies.push(to);
  };
  const { rename } = fsp;
  const { renameSync } = fs;
  fsp.rename = (async (from: string, to: string) => {
    copy();
    await rename(from, to);
    copy();
  }) as typeof rename;
  fs.renameSync = ((from: string, to: string) => {
    copy();
    renameSync(from, to);
    copy();
  }) as typeof renameSync;
  syncBuiltinESMExports();
  try {
    await run();
  } finally {
    fsp.rename = rename;
    fs.renameSync = renameSync;
    syncBuiltinESMExports();
  }
  return copies;
}

for (const [name, seeds, faults, others] of [
  ['a disk that takes every write', [1, 2, 3, 4, 12, 14], 0, false],
  ['a disk that refuses some', [5, 6, 7, 8, 9, 20], 0.5, false],
  ['the sheet of another player written all the while', [3001, 3002, 3003, 3004, 3005, 3006], 0, true],
] as const) {
  test(`wherever the server stops, nothing is there twice and nothing is gone: ${name}`, async () => {
    let torn = 0;
    for (const seed of seeds) {
      let x = seed;
      const random = (): number => (x = (x * 48271) % 2147483647) / 2147483647;
      const campaign = folder();
      write(campaign);
      let well = false;
      const { store } = await open(campaign, {
        delaysMs: [1], retryMs: 3,
        fault: (step) => { if (!well && step === 'temp' && random() < faults) throw Object.assign(new Error('ENOSPC: injected'), { code: 'ENOSPC' }); },
      });
      const copies = await stops(campaign, async () => {
        for (let i = 0; i < 8; i++) {
          const from = IDS[Math.floor(random() * 3)]!;
          const to = IDS[(IDS.indexOf(from) + 1 + Math.floor(random() * 2)) % 3]!;
          move(store, from, to, 1 + Math.floor(random() * 4));
          // there and back at once, and a word of the sheet that has nothing to do with it
          if (random() < 0.4) move(store, to, from, 1);
          if (random() < 0.3) void store.put(from, { ...store.get(from)!, note: `${i}` });
          for (let k = 0; others && k < 3; k++) {
            void store.put(ASIDE, { ...store.get(ASIDE)!, note: `${i}-${k}` });
            await sleep(random() * 4);
          }
          if (random() < 0.6) await sleep(random() * 12);
        }
        well = true;
        if (seed % 2 === 0) store.flushSync();
        await store.flush();
      });
      const now = IDS.map((id) => store.get(id)!.coins);
      assert.deepEqual([sum(now), coins(campaign)], [ALL, now], `seed ${seed}: the files are as the table`);
      assert.equal(planned(campaign), false, `seed ${seed}: and no plan is left`);
      await store.close();
      for (const at of copies) {
        if (sum(coins(at)) !== ALL) torn++;
        const next = await open(at);
        assert.equal(sum(coins(at)), ALL, `seed ${seed}: ${at}`);
        assert.equal(planned(at), false);
        assert.doesNotMatch(next.log.join('\n'), /проверьте листы/, `seed ${seed}: ${at}`);
        await next.store.close();
      }
    }
    assert.ok(torn > 0, 'some of the stops fell between two files');
  });
}

test('a write that waited for its plan through a flush at once does not put its older bytes back, also where the file looks as before', async () => {
  const campaign = folder();
  write(campaign);
  const { store } = await open(campaign);
  const { rename } = fsp;
  let flushed = 0;
  fsp.rename = (async (from: string, to: string) => {
    if (path.basename(to) === 'handover-abilities.json' && flushed++ === 0) {
      store.flushSync();
      assert.deepEqual(coins(campaign), [30, 30, 30]);
    }
    await rename(from, to);
  }) as typeof rename;
  try {
    const copies = await stops(campaign, async () => {
      // there and back: the sheets end as their files are, and the write on its way has the thing in it still
      move(store, 'rin', 'mio', 1);
      move(store, 'mio', 'rin', 1);
      await store.flush();
    });
    assert.ok(flushed > 0, 'the flush came while a plan was on its way');
    for (const at of copies) {
      const next = await open(at);
      assert.equal(sum(coins(at)), ALL, `${coins(at)}`);
      await next.store.close();
    }
  } finally {
    fsp.rename = rename;
    syncBuiltinESMExports();
  }
  await store.close();
});

test('a plan finishes only files that are there; one of before, a broken one and one with a path do no harm', async () => {
  const campaign = folder();
  write(campaign);
  const [rin, mio] = [fs.readFileSync(fileOf(campaign, 'rin')), fs.readFileSync(fileOf(campaign, 'mio'))];
  const text = print({ id: 'rin', coins: 1, note: '' });
  const start = async (plans: unknown, exit?: unknown): Promise<{ rin: number; log: string[] }> => {
    fs.writeFileSync(fileOf(campaign, 'rin'), rin);
    const [file, atExit] = plansOf(campaign) as [string, string];
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof plans === 'string' ? plans : JSON.stringify(plans));
    if (exit) fs.writeFileSync(atExit, JSON.stringify(exit));
    const { store, log } = await open(campaign);
    await store.close();
    assert.equal(planned(campaign), false);
    return { rin: read(campaign, 'rin').coins, log };
  };
  const rest = [{ name: 'rin.json', was: [sha256(rin)], text }];
  const done = await start([{ on: 'mio.json', tag: sha256(mio), rest }]);
  assert.equal(done.rin, 1);
  assert.match(done.log.join('\n'), /abilities\/rin\.json/);
  assert.equal((await start([{ on: 'mio.json', tag: sha256(mio), rest: [{ ...rest[0], text: 'x' }] }], [{ on: 'mio.json', tag: sha256(mio), rest }])).rin, 1, 'the plan of the exit is the later one');
  for (const plans of [
    [{ on: 'mio.json', tag: '0', rest }],
    [{ on: 'nobody.json', tag: sha256(mio), rest }],
    [{ on: 'mio.json', tag: sha256(mio), rest: [{ ...rest[0], name: 'nobody.json' }] }],
    [null, 5, { on: 'mio.json' }, { on: 'mio.json', tag: sha256(mio), rest: [{ name: 'rin.json' }] }],
    '{', 'null', '',
  ]) assert.deepEqual(await start(plans), { rin: 30, log: [] }, JSON.stringify(plans));

  const outside = path.join(campaign, 'rin.json');
  fs.writeFileSync(outside, rin);
  await start([{ on: 'mio.json', tag: sha256(mio), rest: [{ ...rest[0], name: '../rin.json' }] }]);
  assert.deepEqual(fs.readFileSync(outside), rin, 'nothing outside the folder is written');
});

test('a sheet changed by hand between the stop and the start stays as it is, and the GM is told of both', async () => {
  const campaign = folder();
  write(campaign);
  const [rin, mio] = [fs.readFileSync(fileOf(campaign, 'rin')), fs.readFileSync(fileOf(campaign, 'mio'))];
  const start = async (plan: object | object[]): Promise<{ told: string[]; log: string }> => {
    fs.mkdirSync(path.dirname(plansOf(campaign)[0]!), { recursive: true });
    fs.writeFileSync(plansOf(campaign)[0]!, JSON.stringify([plan].flat()));
    const { store, log } = await open(campaign);
    const told = store.problems().filter((p) => p.issues.some((i) => /у двоих/.test(i.msg))).map((p) => p.file);
    await store.close();
    assert.deepEqual([fs.readFileSync(fileOf(campaign, 'rin')), fs.readFileSync(fileOf(campaign, 'mio'))], [rin, mio], 'neither is written');
    return { told, log: log.join('\n') };
  };
  const both = ['abilities/mio.json', 'abilities/rin.json'];
  const text = print({ id: 'rin', coins: 1, note: '' });
  const plan = { on: 'mio.json', from: '0', tag: sha256(mio), rest: [{ name: 'rin.json', was: [sha256(rin)], text }] };
  for (const [what, p] of [
    ['the one that is to let go of it', { ...plan, rest: [{ ...plan.rest[0], was: ['1'] }] }],
    ['the same, its own write planned already', [{ ...plan, rest: [{ ...plan.rest[0], was: ['1'] }] }, { on: 'rin.json', from: '1', tag: '2', rest: [] }]],
    ['the one it came to', { ...plan, tag: '1' }],
    ['the same, and a later plan had not begun', [{ ...plan, tag: '1' }, { on: 'rin.json', from: sha256(rin), tag: '2', rest: [] }]],
    ['a text that is no sheet', { ...plan, rest: [{ ...plan.rest[0], text: 'not a sheet' }] }],
  ] as const) {
    const r = await start(p);
    assert.deepEqual(r.told, both, what);
    assert.match(r.log, /rin\.json не дописать .*проверьте листы/, what);
  }
  assert.deepEqual(await start({ ...plan, from: sha256(mio), tag: '1' }), { told: [], log: '' }, 'stopped before the first of the writes: nothing to tell');
});

test('edits kept at the exit with a thing in them: taken at a later start, they take it from the one who gave it', async () => {
  for (const [what, between, coinsThen, told] of [
    ['nothing changed', null, [25, 35, 30], false],
    ['another word of his sheet did', { note: 'later' }, [25, 35, 30], false],
    ['he gave of the same meanwhile', { coins: 29 }, [29, 35, 30], true],
  ] as const) {
    const campaign = folder();
    write(campaign);
    let stuck = true;
    const fault: StoreProbe['fault'] = (step, file) => { if (stuck && step === 'temp' && /mio/.test(file)) throw Object.assign(new Error('ENOSPC: injected'), { code: 'ENOSPC' }); };
    const first = await open(campaign, { delaysMs: [1], retryMs: 0, fault });
    const { renameSync } = fs;
    fs.renameSync = ((from: string, to: string) => {
      if (stuck && path.basename(to) === 'mio.json') throw Object.assign(new Error('EBUSY: injected'), { code: 'EBUSY' });
      renameSync(from, to);
    }) as typeof renameSync;
    syncBuiltinESMExports();
    try {
      move(first.store, 'rin', 'mio', 5);
      await first.store.flush();
      first.store.flushSync();
      await first.store.close();
    } finally {
      fs.renameSync = renameSync;
      syncBuiltinESMExports();
    }
    assert.deepEqual(coins(campaign), [30, 30, 30], `${what}: the giver keeps it`);
    // a start at which the GM does nothing about it changes nothing
    await (await open(campaign)).store.close();
    stuck = false;
    const next = await open(campaign);
    if (between) await next.store.put('rin', { ...next.store.get('rin')!, ...between });
    assert.deepEqual(await next.store.resolve('mio', 'take-unsaved'), { ok: true });
    for (let i = 0; i < 3; i++) await next.store.poller.tick();
    await next.store.flush();
    assert.deepEqual([coins(campaign), IDS.map((id) => next.store.get(id)!.coins)], [coinsThen, coinsThen], what);
    assert.equal(next.store.get('rin')!.note, between && 'note' in between ? between.note : '');
    assert.equal(next.store.problems().some((p) => p.issues.some((i) => /у двоих/.test(i.msg))), told, what);
    assert.deepEqual(fs.readdirSync(path.join(campaign, '.runtime')).filter((f) => /handover/.test(f)), []);
    await next.store.close();
  }
});

/** Rin gives Mio 5 (and Mio gives it on) and changes a word, the disk takes no sheet, and the server stops: the edits of all are kept. */
async function bothKept(campaign: string, on: 'no' | 'on' | 'on with a word' = 'no'): Promise<void> {
  write(campaign);
  const { store } = await open(campaign, { delaysMs: [1], retryMs: 0, fault: (step) => { if (step === 'temp') throw Object.assign(new Error('ENOSPC: injected'), { code: 'ENOSPC' }); } });
  const { renameSync } = fs;
  fs.renameSync = ((from: string, to: string) => {
    if (/(rin|mio|grom)\.json$/.test(to)) throw Object.assign(new Error('EBUSY: injected'), { code: 'EBUSY' });
    renameSync(from, to);
  }) as typeof renameSync;
  syncBuiltinESMExports();
  try {
    move(store, 'rin', 'mio', 5);
    if (on !== 'no') move(store, 'mio', 'grom', 5);
    if (on === 'on with a word') void store.put('mio', { ...store.get('mio')!, note: 'hers' });
    void store.put('rin', { ...store.get('rin')!, note: 'own' });
    await store.flush();
    store.flushSync();
    await store.close();
  } finally {
    fs.renameSync = renameSync;
    syncBuiltinESMExports();
  }
  assert.deepEqual(coins(campaign), [30, 30, 30]);
}

test('the edits of both were kept: whatever the GM takes and refuses, in either order, the thing is at one of them', async () => {
  for (const again of [false, true]) {
    for (const [steps, then, note] of [
      [['rin take', 'mio drop'], [30, 30, 30], 'own'], [['mio drop', 'rin take'], [30, 30, 30], 'own'],
      [['rin take', 'mio take'], [25, 35, 30], 'own'], [['mio take', 'rin take'], [25, 35, 30], 'own'],
      [['rin drop', 'mio drop'], [30, 30, 30], ''], [['mio drop', 'rin drop'], [30, 30, 30], ''],
      [['rin drop', 'mio take'], [25, 35, 30], null], [['mio take', 'rin drop'], [25, 35, 30], null],
    ] as const) {
      const what = `${steps.join(', ')}${again ? ', a start between' : ''}`;
      const campaign = folder();
      await bothKept(campaign);
      let { store } = await open(campaign);
      for (const step of steps) {
        const [id, act] = step.split(' ') as [Id, string];
        // the first of the two may have brought the file to what the other edits were
        if (store.problems().some((p) => p.file === `abilities/${id}.json` && p.unsaved)) assert.deepEqual(await store.resolve(id, act === 'take' ? 'take-unsaved' : 'drop-unsaved'), { ok: true }, what);
        for (let i = 0; i < 3; i++) await store.poller.tick();
        await store.flush();
        if (again) {
          await store.close();
          ({ store } = await open(campaign));
        }
      }
      assert.deepEqual([coins(campaign), IDS.map((id) => store.get(id)!.coins)], [then, then], what);
      if (note !== null) assert.equal(store.get('rin')!.note, note, what);
      assert.deepEqual(store.problems(), [], what);
      assert.deepEqual(fs.readdirSync(path.join(campaign, '.runtime')).filter((f) => /handover/.test(f)), [], what);
      await store.close();
    }
  }
});

test('the same with a thing that went through two hands', async () => {
  for (const [order, on] of [
    [['rin', 'mio', 'grom'], 'on with a word'], [['grom', 'mio', 'rin'], 'on with a word'], [['mio', 'grom', 'rin'], 'on with a word'],
    // the edits of the one in the middle are what the file holds: there is nothing to decide about them
    [['rin', 'grom'], 'on'], [['grom', 'rin'], 'on'],
  ] as const) {
    for (let choice = 0; choice < 8; choice++) {
      if (on === 'on' && (choice & 2) !== 0) continue;
      const took = (id: Id): boolean => ((choice >> IDS.indexOf(id as 'rin')) & 1) === 1;
      const what = order.map((id) => `${id} ${took(id) ? 'take' : 'drop'}`).join(', ');
      const campaign = folder();
      await bothKept(campaign, on);
      const { store } = await open(campaign);
      for (const id of order) {
        if (store.problems().some((p) => p.file === `abilities/${id}.json` && p.unsaved)) assert.deepEqual(await store.resolve(id, took(id) ? 'take-unsaved' : 'drop-unsaved'), { ok: true }, what);
        for (let i = 0; i < 3; i++) await store.poller.tick();
        await store.flush();
      }
      const then = took('grom') ? [25, 30, 35] : took('mio') ? [25, 35, 30] : [30, 30, 30];
      assert.deepEqual([coins(campaign), store.problems()], [then, []], what);
      await store.close();
    }
  }
});

/** One turn of the loop more with every round: whatever step the other work is at, one of the rounds meets it. */
const turns = async (n: number): Promise<void> => {
  for (let i = 0; i < n; i++) await new Promise((done) => setImmediate(done));
};

test('a flush at once while a plan is on its way: that plan does not land after it', async () => {
  const { rename } = fsp;
  let flushed = false;
  let late = 0;
  fsp.rename = (async (from: string, to: string) => {
    if (flushed && /handover/.test(to)) late++;
    await rename(from, to);
  }) as typeof rename;
  syncBuiltinESMExports();
  try {
    for (let n = 0; n < 60; n++) {
      const campaign = folder();
      write(campaign);
      const { store } = await open(campaign);
      flushed = false;
      move(store, 'rin', 'mio', 5);
      await turns(n);
      store.flushSync();
      flushed = true;
      assert.equal(planned(campaign), false, `${n}`);
      await store.flush();
      assert.deepEqual([coins(campaign), planned(campaign), late], [[25, 35, 30], false, 0], `${n}`);
      await store.close();
    }
  } finally {
    fsp.rename = rename;
    syncBuiltinESMExports();
  }
});

test('kept edits taken while the giver is written or everything is flushed: the thing is still at one of them', async () => {
  for (const how of ['put', 'flush', 'both'] as const) {
    let taken = 0;
    for (let n = 0; n < 60; n += 6) {
      const campaign = folder();
      await bothKept(campaign);
      const { store } = await open(campaign);
      const taking = store.resolve('mio', 'take-unsaved');
      await turns(n);
      if (how !== 'flush') void store.put('rin', { ...store.get('rin')!, note: 'new' });
      if (how !== 'put') store.flushSync();
      const r = await taking;
      for (let i = 0; i < 4; i++) {
        await store.poller.tick();
        await store.flush();
      }
      if (r.ok) taken++;
      const now = IDS.map((id) => store.get(id)!.coins);
      assert.deepEqual([now, coins(campaign)], r.ok ? [[25, 35, 30], [25, 35, 30]] : [[30, 30, 30], [30, 30, 30]], `${how} ${n}: ${JSON.stringify(r)}`);
      if (how !== 'flush') assert.match(store.get('rin')!.note, /new|own/);
      assert.equal(store.problems().some((p) => p.issues.some((i) => /у двоих/.test(i.msg))), false, `${how} ${n}`);
      await store.close();
    }
    if (how === 'put') assert.ok(taken > 0);
  }
});

test('a plan that cannot be written is told, and the write goes on', async () => {
  const campaign = folder();
  write(campaign);
  const log: string[] = [];
  const h = await openHandover({ campaignDir: campaign, tmpDir: path.join(campaign, '.runtime', 'tmp'), log: (line) => void log.push(line), fits: () => true }, 'abilities', path.join(campaign, 'abilities'));
  fs.mkdirSync(plansOf(campaign)[0]!, { recursive: true });
  assert.equal(h.about('mio.json', 'a', 'b', [{ name: 'rin.json', was: ['a'], text: '' }]), true);
  await h.keep();
  assert.equal(log.length, 1);
});
