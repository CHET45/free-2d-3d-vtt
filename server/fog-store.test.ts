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
