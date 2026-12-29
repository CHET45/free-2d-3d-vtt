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
    const files = [...IDS.map((id) => `abilities/${id}.json`), ...plansOf(campaign).map((f) => path.relative(campaign, f))]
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

for (const [name, seeds, faults] of [['a disk that takes every write', [1, 2, 3, 4, 12, 14], 0], ['a disk that refuses some', [5, 6, 7, 8, 9, 20], 0.5]] as const) {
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

test('a plan finishes only files that are as it knows them; one of before, a broken one and one with a path do no harm', async () => {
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
    [{ on: 'mio.json', tag: sha256(mio), rest: [{ ...rest[0], was: ['0'] }] }],
    [{ on: 'mio.json', tag: sha256(mio), rest: [{ ...rest[0], name: 'nobody.json' }] }],
    [null, 5, { on: 'mio.json' }, { on: 'mio.json', tag: sha256(mio), rest: [{ name: 'rin.json' }] }],
    '{', 'null', '',
  ]) assert.deepEqual(await start(plans), { rin: 30, log: [] }, JSON.stringify(plans));

  const outside = path.join(campaign, 'rin.json');
  fs.writeFileSync(outside, rin);
  await start([{ on: 'mio.json', tag: sha256(mio), rest: [{ ...rest[0], name: '../rin.json' }] }]);
  assert.deepEqual(fs.readFileSync(outside), rin, 'nothing outside the folder is written');
});

test('a plan that cannot be written is told, and the write goes on', async () => {
  const campaign = folder();
  write(campaign);
  const log: string[] = [];
  const h = await openHandover({ campaignDir: campaign, tmpDir: path.join(campaign, '.runtime', 'tmp'), log: (line) => log.push(line) }, 'abilities', path.join(campaign, 'abilities'));
  fs.mkdirSync(plansOf(campaign)[0]!, { recursive: true });
  assert.equal(h.about('mio.json', 'b', [{ name: 'rin.json', was: ['a'], text: '' }]), true);
  await h.keep();
  assert.equal(log.length, 1);
});
