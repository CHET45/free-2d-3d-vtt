import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { decodeFog, encodeFog, openFogStore, packDeflated, packKeys, unpackKeys } from './fog-store.ts';
import type { FogFile } from './fog-store.ts';
import { removeScratch, scratch } from './testkit.ts';

after(removeScratch);

const sample = (): FogFile => ({
  cellsId: 'abc123',
  chars: [
    {
      id: 'ilya', explored: Float64Array.from([16, 32, 48, 2 ** 40 + 5, 2 ** 52 - 1]), met: ['t1', 't2'],
      ghosts: [{ key: 't:t9', at: 1234, view: { id: 't9', p: [1, 0, 2] }, points: [[1, 0.2, 2], [1, 1.2, 2]] }, { key: 't:t10', at: 1300, view: { id: 't10', p: [3, 0, 2] }, points: [], card: { name: 'Тень', look: { kind: 'standee', color: '#000000', scale: 1 } as never, portrait: null } }],
      known: [{ key: 't:t2', at: 1400, view: { id: 't2', p: [4, 0, 2] }, points: [], card: { name: 'Страж', look: { kind: 'standee', color: '#000000', scale: 1 } as never, portrait: null } }],
    },
    { id: 'akira', explored: new Float64Array(0), met: [], ghosts: [] },
  ],
});

describe('the fog memory file', () => {
  test('keys pack as varint gaps and come back exactly', () => {
    const keys = Float64Array.from([0, 16, 32, 33, 1000, 2 ** 50]);
    assert.deepEqual([...unpackKeys(packKeys(keys), keys.length)], [...keys]);
    // neighbours 16 apart cost one byte each
    const row = Float64Array.from({ length: 1000 }, (_, i) => 1_000_000 + i * 16);
    assert.ok(packKeys(row).length < 1010);
    assert.throws(() => packKeys(Float64Array.from([5, 3])));
  });

  test('a file round-trips; a broken one is refused', () => {
    const f = sample();
    const back = decodeFog(encodeFog(f));
    assert.equal(back.cellsId, f.cellsId);
    assert.deepEqual(back.chars.map((c) => ({ ...c, explored: [...c.explored] })), f.chars.map((c) => ({ ...c, explored: [...c.explored] })));
    const bytes = encodeFog(f);
    assert.throws(() => decodeFog(bytes.subarray(0, bytes.length - 1)));
    assert.throws(() => decodeFog(new TextEncoder().encode('FOG2....')));
  });

  test('keys packed elsewhere (the worker) are joined as they are; six fully explored characters of the size of a large level encode in under 20 ms', () => {
    // 212 462 cells, keys as cells.ts makes them: rows of voxels 16 apart
    const keys = Float64Array.from({ length: 212_462 }, (_, i) => 2 ** 40 + Math.floor(i / 300) * 1_048_576 + (i % 300) * 16);
    const packed = packDeflated(keys);
    const file = { cellsId: 'core', chars: Array.from({ length: 6 }, (_, i) => ({ id: `pc${i}`, explored: packed, met: ['t1'], ghosts: [] })) };
    encodeFog(file);
    const start = performance.now();
    const bytes = encodeFog(file);
    const ms = performance.now() - start;
    assert.ok(ms < 20, `encode ${ms.toFixed(1)} ms`);
    const back = decodeFog(bytes);
    assert.equal(back.chars.length, 6);
    assert.deepEqual([...back.chars[5].explored.subarray(0, 5)], [...keys.subarray(0, 5)]);
    assert.equal(back.chars[5].explored.length, keys.length);
  });

  test('writes are debounced, land through the atomic store, and a file changed outside is overwritten', async () => {
    const dir = scratch('fog-store');
    const file = path.join(dir, 'fog', 'scene.bin');
    const tmpDir = path.join(dir, 'tmp');
    fs.mkdirSync(tmpDir);
    const log: string[] = [];
    const store = openFogStore({ file, tmpDir, log: (l) => log.push(l), delayMs: 30 });
    assert.equal(await store.load(), null);
    let made = 0;
    const make = () => {
      made++;
      return sample();
    };
    store.schedule(make);
    store.schedule(make);
    store.schedule(make);
    assert.equal(fs.existsSync(file), false, 'not yet');
    await new Promise((r) => setTimeout(r, 80));
    await store.flush();
    assert.equal(made, 1, 'one write for three calls');
    assert.equal(decodeFog(new Uint8Array(fs.readFileSync(file))).cellsId, 'abc123');
    assert.equal(store.lastBytes(), fs.statSync(file).size);

    fs.writeFileSync(file, 'edited by hand');
    store.schedule(() => ({ ...sample(), cellsId: 'second' }));
    await store.flush();
    assert.equal(decodeFog(new Uint8Array(fs.readFileSync(file))).cellsId, 'second');

    store.schedule(() => ({ ...sample(), cellsId: 'third' }));
    store.flushSync(() => ({ ...sample(), cellsId: 'third' }));
    assert.equal(decodeFog(new Uint8Array(fs.readFileSync(file))).cellsId, 'third');

    const again = openFogStore({ file, tmpDir, log: (l) => log.push(l) });
    assert.equal((await again.load())?.cellsId, 'third');
    fs.writeFileSync(file, 'garbage');
    assert.equal(await again.load(), null);
    assert.ok(log.some((l) => /испорчена/.test(l)), log.join('\n'));
  });
});

test('a memory over the limit is not written nor taken for written: the GM is told at once, the exit keeps it as .pending', async () => {
  const dir = scratch('fog-store-size');
  const file = path.join(dir, 'campaign', 'fog', 'scene.bin');
  const tmpDir = path.join(dir, 'tmp');
  fs.mkdirSync(tmpDir);
  const log: string[] = [];
  const problems: Array<{ kind: string } | null> = [];
  const big = () => ({ ...sample(), cellsId: 'x'.repeat(500) });
  const store = openFogStore({ file, tmpDir, log: (l) => log.push(l), delayMs: 10, onProblem: (p) => problems.push(p), probe: { maxBytes: encodeFog(sample()).length + 10, retryMs: 10 } });
  store.schedule(sample);
  await store.flush();
  const good = fs.readFileSync(file);
  store.schedule(big);
  await store.flush();
  store.schedule(big);
  await store.flush();
  assert.deepEqual(fs.readFileSync(file), good, 'the last memory that fits stays');
  assert.equal(problems.at(-1)?.kind, 'size');
  assert.equal(log.filter((l) => /больше предела/.test(l)).length, 1, log.join('\n'));
  assert.equal(store.unsaved(), true, 'not taken for written');
  store.flushSync(big);
  assert.deepEqual(fs.readFileSync(file), good);
  const copies = fs.readdirSync(path.join(dir, 'campaign', 'backups', 'fog', 'scene'));
  assert.equal(copies.filter((c) => c.endsWith('.pending.bin')).length, 1, copies.join());
  assert.equal(copies.filter((c) => c.endsWith('.decided.bin')).length, 0, copies.join());
  // once it fits again it is written and the problem goes
  store.schedule(sample);
  await store.flush();
  assert.equal(problems.at(-1), null);
  await store.close();
});

describe('the fog memory file at start: busy or broken is never written over without a copy', () => {
  const setup = (name: string) => {
    const dir = scratch(name);
    const file = path.join(dir, 'fog', 'scene.bin');
    const tmpDir = path.join(dir, 'tmp');
    fs.mkdirSync(tmpDir);
    fs.mkdirSync(path.dirname(file));
    const backupDir = path.join(dir, 'backups', 'fog', 'scene');
    const log: string[] = [];
    const copies = () => (fs.existsSync(backupDir) ? fs.readdirSync(backupDir) : []);
    return { dir, file, tmpDir, backupDir, log, copies };
  };
  const busy = () => {
    throw Object.assign(new Error('busy'), { code: 'EBUSY' });
  };

  test('a file busy for a while at start is waited for and read', async () => {
    const s = setup('fog-busy-short');
    fs.writeFileSync(s.file, encodeFog(sample()));
    let n = 5;
    const store = openFogStore({ file: s.file, tmpDir: s.tmpDir, log: (l) => s.log.push(l), probe: { readFault: () => n-- > 0 && busy(), delaysMs: [1], openWaitMs: 5_000 } });
    assert.equal((await store.load())?.cellsId, 'abc123');
    assert.deepEqual(s.copies(), []);
  });

  test('a file busy all the wait starts the memory empty and is copied to backups before the first write', async () => {
    const s = setup('fog-busy-long');
    const old = encodeFog(sample());
    fs.writeFileSync(s.file, old);
    let held = true;
    const store = openFogStore({
      file: s.file, tmpDir: s.tmpDir, log: (l) => s.log.push(l), delayMs: 10_000,
      probe: { readFault: () => held && busy(), delaysMs: [1], openWaitMs: 30 },
    });
    assert.equal(await store.load(), null);
    assert.ok(s.log.some((l) => /занята/.test(l)), s.log.join('\n'));
    held = false;
    store.schedule(() => ({ ...sample(), cellsId: 'fresh' }));
    await store.flush();
    assert.equal(decodeFog(new Uint8Array(fs.readFileSync(s.file))).cellsId, 'fresh');
    const kept = s.copies();
    assert.equal(kept.length, 1, kept.join());
    assert.match(kept[0], /\.unread\.bin$/);
    assert.deepEqual(new Uint8Array(fs.readFileSync(path.join(s.backupDir, kept[0]))), old);
    assert.ok(s.log.some((l) => kept[0] !== undefined && l.includes(kept[0])), s.log.join('\n'));
  });

  test('broken again and again, the copies keep to the limit: the newest stays, and a file of another name is never touched', async () => {
    const s = setup('fog-broken-often');
    fs.mkdirSync(s.backupDir, { recursive: true });
    // copies of older evenings, and a file the GM put there himself
    for (let i = 0; i < 14; i++) fs.writeFileSync(path.join(s.backupDir, `202601${String(i + 10).padStart(2, '0')}-120000.corrupt.bin`), 'old');
    fs.writeFileSync(path.join(s.backupDir, '20260101-120000.pending.bin'), 'memory not written');
    fs.writeFileSync(path.join(s.backupDir, 'keep me.bin'), 'mine');
    fs.writeFileSync(path.join(s.backupDir, '20260101-120000.corrupt.bin.txt'), 'mine too');
    fs.writeFileSync(s.file, 'garbage');
    const store = openFogStore({ file: s.file, tmpDir: s.tmpDir, log: (l) => s.log.push(l) });
    assert.equal(await store.load(), null);
    const corrupt = s.copies().filter((n) => n.endsWith('.corrupt.bin')).sort();
    assert.equal(corrupt.length, 10, corrupt.join());
    const newest = corrupt.at(-1)!;
    assert.equal(fs.readFileSync(path.join(s.backupDir, newest), 'utf8'), 'garbage', 'the copy just made stays');
    assert.ok(!corrupt.includes('20260110-120000.corrupt.bin'), 'the oldest went');
    for (const mine of ['keep me.bin', '20260101-120000.corrupt.bin.txt', '20260101-120000.pending.bin']) assert.ok(s.copies().includes(mine), mine);
  });

  test('a broken file is copied to backups as .corrupt with a console line before the memory starts empty', async () => {
    const s = setup('fog-broken');
    fs.writeFileSync(s.file, 'garbage');
    const store = openFogStore({ file: s.file, tmpDir: s.tmpDir, log: (l) => s.log.push(l) });
    assert.equal(await store.load(), null);
    const kept = s.copies();
    assert.equal(kept.length, 1, kept.join());
    assert.match(kept[0], /\.corrupt\.bin$/);
    assert.equal(fs.readFileSync(path.join(s.backupDir, kept[0]), 'utf8'), 'garbage');
    assert.ok(s.log.some((l) => /испорчена/.test(l) && l.includes(kept[0])), s.log.join('\n'));
    store.schedule(sample);
    await store.flush();
    assert.equal(decodeFog(new Uint8Array(fs.readFileSync(s.file))).cellsId, 'abc123');
  });

  test('a broken file whose copy cannot be made is never written over in that run', async () => {
    const s = setup('fog-broken-nocopy');
    fs.writeFileSync(s.file, 'garbage');
    // the folder of the copies cannot be made: a file stands where it would be
    fs.mkdirSync(path.dirname(s.backupDir), { recursive: true });
    fs.writeFileSync(s.backupDir, 'not a folder');
    const store = openFogStore({ file: s.file, tmpDir: s.tmpDir, log: (l) => s.log.push(l) });
    assert.equal(await store.load(), null);
    store.schedule(sample);
    await store.flush();
    store.schedule(sample);
    store.flushSync(sample);
    assert.equal(fs.readFileSync(s.file, 'utf8'), 'garbage');
    assert.ok(s.log.some((l) => /не будет перезаписан/.test(l)), s.log.join('\n'));
  });

  test('a copy that fails for a moment is tried again at the next save, and the file is written only after it', async () => {
    const s = setup('fog-copy-busy');
    fs.writeFileSync(s.file, 'garbage');
    let copyBusy = 2;
    const store = openFogStore({
      file: s.file, tmpDir: s.tmpDir, log: (l) => s.log.push(l),
      probe: { delaysMs: [1], copyFault: () => copyBusy > 0 && (copyBusy--, busy()) },
    });
    assert.equal(await store.load(), null);
    assert.deepEqual(s.copies(), [], 'the first try at start failed');
    store.schedule(sample);
    await store.flush();
    assert.equal(fs.readFileSync(s.file, 'utf8'), 'garbage', 'no copy yet: not written over');
    store.schedule(sample);
    await store.flush();
    const kept = s.copies();
    assert.equal(kept.length, 1, kept.join());
    assert.match(kept[0], /\.corrupt\.bin$/);
    assert.equal(fs.readFileSync(path.join(s.backupDir, kept[0]), 'utf8'), 'garbage');
    assert.equal(decodeFog(new Uint8Array(fs.readFileSync(s.file))).cellsId, 'abc123', 'written once the copy is there');
  });

  test('a file busy at start whose copy fails for a moment is copied at a later save, never written over before', async () => {
    const s = setup('fog-unread-copy-busy');
    const old = encodeFog(sample());
    fs.writeFileSync(s.file, old);
    let held = true;
    let copyBusy = 1;
    const store = openFogStore({
      file: s.file, tmpDir: s.tmpDir, log: (l) => s.log.push(l),
      probe: { readFault: () => held && busy(), delaysMs: [1], openWaitMs: 20, copyFault: () => copyBusy > 0 && (copyBusy--, busy()) },
    });
    assert.equal(await store.load(), null);
    held = false;
    store.schedule(() => ({ ...sample(), cellsId: 'fresh' }));
    await store.flush();
    assert.deepEqual(new Uint8Array(fs.readFileSync(s.file)), old, 'the copy failed: the file stays');
    store.schedule(() => ({ ...sample(), cellsId: 'fresh' }));
    await store.flush();
    assert.equal(s.copies().length, 1);
    assert.equal(decodeFog(new Uint8Array(fs.readFileSync(s.file))).cellsId, 'fresh');
  });
});

describe('the fog memory file when a write fails', () => {
  const setup = (name: string, retryMs = 20) => {
    const dir = scratch(name);
    const file = path.join(dir, 'fog', 'scene.bin');
    const tmpDir = path.join(dir, '.runtime', 'tmp');
    const backupDir = path.join(dir, 'backups', 'fog', 'scene');
    const s = { file, tmpDir, held: false, now: 0, log: [] as string[], problems: [] as unknown[], copies: () => (fs.existsSync(backupDir) ? fs.readdirSync(backupDir) : []) };
    const open = () => openFogStore({
      file, tmpDir, log: (l) => s.log.push(l), delayMs: 5, clock: () => s.now, onProblem: (p) => s.problems.push(p),
      probe: { delaysMs: [], retryMs, writeFault: () => { if (s.held) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } },
    });
    return Object.assign(s, { open, onDisk: () => (fs.existsSync(file) ? decodeFog(new Uint8Array(fs.readFileSync(file))).cellsId : null) });
  };
  const as = (cellsId: string) => () => ({ ...sample(), cellsId });
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(ok(), 'in time');
  };
  /** No temporary file can be made: the synchronous write fails as well. */
  const lock = (tmpDir: string) => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(tmpDir), { recursive: true });
    fs.writeFileSync(tmpDir, '');
  };

  test('it is written once the file is let go, without another change, and with the memory of that moment', async () => {
    const s = setup('fog-retry');
    const store = s.open();
    await store.load();
    s.held = true;
    let now = 'first';
    store.schedule(() => as(now)());
    await store.flush();
    assert.equal(s.onDisk(), null);
    assert.equal(store.unsaved(), true);
    assert.deepEqual(s.problems, [], 'a moment is no problem of the GM');
    s.now = 10_000;
    await until(() => s.problems.length === 1);
    const p = s.problems[0] as { file: string; kind: string; pending: boolean; issues: Array<{ msg: string }> };
    assert.deepEqual([p.file, p.kind, p.pending], ['fog/scene.bin', 'busy', true]);
    assert.match(p.issues[0].msg, /занят/);
    now = 'second';
    s.held = false;
    await until(() => s.onDisk() === 'second');
    await until(() => s.problems.length === 2);
    assert.equal(s.problems[1], null);
    assert.equal(store.unsaved(), false);
    assert.equal(s.log.filter((l) => /не записана/.test(l)).length, 1, 'one line, however many tries');
  });

  test('a try that failed never comes back over what was scheduled after it', async () => {
    const s = setup('fog-retry-order');
    const store = s.open();
    await store.load();
    s.held = true;
    store.schedule(as('old'));
    const first = store.flush();
    store.schedule(as('new'));
    const second = store.flush();
    await first;
    await second;
    s.held = false;
    await until(() => !store.unsaved());
    assert.equal(s.onDisk(), 'new');
  });

  test('flushSync writes what a failed write left, and what is still on its way', async () => {
    const s = setup('fog-retry-exit', 10_000);
    const store = s.open();
    await store.load();
    s.held = true;
    store.schedule(as('left'));
    await store.flush();
    store.flushSync(as('left'));
    assert.equal(s.onDisk(), 'left');
    s.held = false;
    store.schedule(as('older'));
    const writing = store.flush();
    store.flushSync(as('newest'));
    assert.equal(s.onDisk(), 'newest');
    await writing;
    assert.equal(s.onDisk(), 'newest', 'the write on its way does not land over it');
  });

  test('a memory the last moment could not write goes to backups, and the next start reads it', async () => {
    const s = setup('fog-aside', 10_000);
    const store = s.open();
    await store.load();
    store.schedule(as('good'));
    await store.flush();
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(s.file, old, old);
    lock(s.tmpDir);
    store.schedule(as('last'));
    store.flushSync(as('last'));
    store.flushSync(as('last'));
    assert.equal(s.onDisk(), 'good');
    assert.equal(s.copies().length, 1, 'one copy, however often the exit asks');
    fs.rmSync(s.tmpDir);

    const next = s.open();
    assert.equal((await next.load())?.cellsId, 'last');
    next.schedule(as('played on'));
    await next.flush();
    assert.equal(s.onDisk(), 'played on');
    assert.match(s.copies()[0], /\.decided\.bin$/, 'kept, and read no more');
    assert.equal((await s.open().load())?.cellsId, 'played on');
  });

  test('close tries for a while, then puts the memory into backups and tries no more', async () => {
    const s = setup('fog-close');
    const store = s.open();
    await store.load();
    s.held = true;
    store.schedule(as('late'));
    setTimeout(() => (s.held = false), 100);
    await store.close();
    assert.equal(s.onDisk(), 'late');

    const other = s.open();
    await other.load();
    s.held = true;
    other.schedule(as('never'));
    await other.close();
    assert.equal(other.unsaved(), false);
    assert.equal(s.copies().length, 1);
    s.held = false;
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(s.onDisk(), 'late', 'nothing is written after the close');
    assert.equal((await s.open().load())?.cellsId, 'never');
  });

  test('a memory not on disk yet is what the next load gives', async () => {
    const s = setup('fog-load-unsaved', 10_000);
    const store = s.open();
    store.schedule(as('good'));
    await store.flush();
    s.held = true;
    store.schedule(as('newer'));
    await store.flush();
    assert.equal((await store.load())?.cellsId, 'newer');
    assert.equal(s.onDisk(), 'good');
  });
});
