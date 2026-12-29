// The load of a folder reads a few files ahead: what comes of it is the same as one after another, on a slow disk too.

import assert from 'node:assert/strict';
import { pbkdf2 } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import { AHEAD, readAhead } from './ahead.ts';
import { openBackups } from './backups.ts';
import { openCollection } from './collection.ts';
import type { StoreProbe } from './collection.ts';

const ROOT = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'store-ahead-'));
let awake: ReturnType<typeof setInterval>;
before(() => {
  awake = setInterval(() => {}, 1_000);
});
after(() => {
  clearInterval(awake);
  fs.rmSync(ROOT, { recursive: true, force: true });
});
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** A row of numbers from a seed: a failure names the seed, and the same one fails again. */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

test('several folders at once: every name is taken in its order, and no more than AHEAD files are held', async () => {
  for (let seed = 1; seed <= 200; seed++) {
    const rnd = seeded(seed);
    const pause = () => (rnd() < 0.3 ? new Promise<void>((done) => setImmediate(done)) : rnd() < 0.02 ? sleep(1) : Promise.resolve());
    let held = 0;
    let most = 0;
    const folder = async (count: number, breaks: number | null) => {
      const names = Array.from({ length: count }, (_, i) => `${i}`);
      const taken: string[] = [];
      let taking = false;
      const run = readAhead(names, async (name, at) => {
        most = Math.max(most, ++held);
        await pause();
        assert.equal(name, `${at}`);
        return name;
      }, async (name, r) => {
        assert.equal(taking, false, `seed ${seed}`);
        assert.equal(r, name);
        taking = true;
        await pause();
        taking = false;
        if (taken.push(name) === breaks) throw new Error('taking failed');
        held--;
      });
      if (breaks === null) await run;
      else await assert.rejects(run, /taking failed/);
      assert.deepEqual(taken, names.slice(0, breaks ?? count), `seed ${seed}`);
    };
    await Promise.all([folder(Math.floor(rnd() * 30), null), folder(Math.floor(rnd() * 30), null), folder(Math.floor(rnd() * 30), null)]);
    assert.ok(most <= AHEAD, `seed ${seed}: ${most} at once`);
    // a load that fails gives its places back
    await folder(12, 1 + Math.floor(rnd() * 12));
  }
});

interface Note { id: string; text: string; [key: string]: unknown }

async function load(campaign: string, folder: string, o: { maxCount?: number; probe?: StoreProbe } = {}) {
  const log: string[] = [];
  let revs = 0;
  const { store, report } = await openCollection<Note>({
    name: 'abilities', dir: path.join(campaign, folder), single: null, maxBytes: 64_000, maxCount: o.maxCount ?? 100, merge: {},
    parse: (raw, id) => (typeof raw.text === 'string'
      ? { ok: true, value: { id, text: raw.text }, warnings: [] }
      : { ok: false, issues: [{ path: '/text', code: 'type', msg: 'нужен текст', level: 'error' }] }),
    print: (v) => JSON.stringify({ v: 1, ...v }),
  }, {
    campaignDir: campaign, tmpDir: path.join(campaign, '.runtime', 'tmp'), backups: openBackups(path.join(campaign, 'backups'), () => 0),
    clock: () => 1_000, nextRev: () => ++revs, log: (line) => log.push(line), pollMs: 0,
  }, o.probe);
  return { store, report, log, revs: store.ids().map((id) => [id, store.rev(id)]) };
}

/** Files of every kind a folder may hold, of sizes that finish in any order. */
function fill(campaign: string, folder: string): void {
  const dir = path.join(campaign, folder);
  fs.mkdirSync(dir, { recursive: true });
  const put = (name: string, text: string) => fs.writeFileSync(path.join(dir, name), text);
  for (let i = 10; i < 50; i++) put(`n-${i}.json`, JSON.stringify({ v: 1, text: 'x'.repeat(i % 7 === 0 ? 50_000 : i) }));
  put('n-13.json', '{ "text": ');
  put('n-17.json', '{ "v": 1, "text": 5 }');
  put('n-22.json', JSON.stringify({ v: 1, text: 'x'.repeat(70_000) }));
  put('n-30.json', '{ "v": 2, "text": "newer" }');
  put('N 31.json', '{}');
  put('notes.txt', 'text');
}

/** Every file opens `ms` later than asked, as on a disk of the network. Tells how many opens of the folders of `campaign` were on their way at once. */
function slowDisk(t: TestContext, campaign: string, ms: () => number): { most(): number } {
  const real = fsp.open;
  let now = 0;
  let most = 0;
  fsp.open = (async (...args: Parameters<typeof real>) => {
    // the plans of the handover in .runtime are read before the folder, not with it
    if (!String(args[0]).startsWith(campaign) || String(args[0]).includes('.runtime')) return real(...args);
    most = Math.max(most, ++now);
    try {
      await sleep(ms());
      return await real(...args);
    } finally {
      now--;
    }
  }) as typeof real;
  syncBuiltinESMExports();
  t.after(() => {
    fsp.open = real;
    syncBuiltinESMExports();
  });
  return { most: () => most };
}

test('two folders on a slow disk load as on a quick one: the same order, the same problems, and few files at once', async (t) => {
  const campaign = path.join(ROOT, 'slow');
  for (const folder of ['one', 'two']) fill(campaign, folder);
  const quick = await load(campaign, 'one');
  const names = Array.from({ length: 40 }, (_, i) => `n-${i + 10}`).filter((id) => !['n-13', 'n-17', 'n-22', 'n-30'].includes(id));
  assert.deepEqual(quick.revs, names.map((id, i) => [id, i + 1]));
  assert.deepEqual(quick.report.problems.map((p) => [p.file, p.kind]).sort(), [
    ['one/N 31.json', 'name'], ['one/n-13.json', 'syntax'], ['one/n-17.json', 'schema'], ['one/n-22.json', 'size'], ['one/n-30.json', 'version'],
  ]);
  const rnd = seeded(7);
  const disk = slowDisk(t, campaign, () => rnd() * 30);
  const [one, two] = await Promise.all([load(campaign, 'one'), load(campaign, 'two')]);
  assert.deepEqual(one.revs, quick.revs);
  assert.deepEqual(two.revs, quick.revs);
  assert.deepEqual(one.report, quick.report);
  assert.deepEqual(one.log, quick.log);
  assert.ok(disk.most() > 1 && disk.most() <= AHEAD, `${disk.most()} at once`);
  // nothing the load read is news to the poller
  await two.store.poller.tick();
  await two.store.poller.tick();
  assert.deepEqual(two.store.ids().map((id) => [id, two.store.rev(id)]), two.revs);
  for (const x of [quick, one, two]) x.store.close();
});

test('a load goes on while other work holds the threads of Node', async () => {
  const campaign = path.join(ROOT, 'busy');
  fill(campaign, 'one');
  let over = false;
  const work = Array.from({ length: 8 }, async () => {
    while (!over) await new Promise((done) => pbkdf2('a', 'b', 20_000, 32, 'sha256', done));
  });
  const { store, revs } = await load(campaign, 'one');
  over = true;
  await Promise.all(work);
  assert.equal(revs.length, 36);
  store.close();
});

test('a file in use at the load is left to the poller, and those after it keep their places', async () => {
  const campaign = path.join(ROOT, 'held');
  fill(campaign, 'one');
  let held = true;
  const { store, revs } = await load(campaign, 'one', {
    probe: {
      readFault(file) {
        if (held && file.endsWith('n-12.json')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      },
    },
  });
  assert.equal(store.has('n-12'), false);
  assert.deepEqual(revs.slice(0, 4), [['n-10', 1], ['n-11', 2], ['n-14', 3], ['n-15', 4]]);
  held = false;
  await store.poller.tick();
  await store.poller.tick();
  await store.flush();
  assert.equal(store.get('n-12')?.text, 'x'.repeat(12));
  assert.equal(store.rev('n-12'), 36);
  store.close();
});

test('the files over the count are not read, and one that is gone gives its place to the next', async () => {
  const campaign = path.join(ROOT, 'crowd');
  fill(campaign, 'one');
  const read = new Set<string>();
  const { store, report } = await load(campaign, 'one', { maxCount: 5, probe: { readFault: (file) => void read.add(path.basename(file)) } });
  assert.deepEqual([...read].sort(), ['n-10.json', 'n-11.json', 'n-12.json', 'n-13.json', 'n-14.json']);
  assert.deepEqual(store.ids(), ['n-10', 'n-11', 'n-12', 'n-14']);
  assert.equal(report.problems.some((p) => p.kind === 'count'), true);
  store.close();
});
