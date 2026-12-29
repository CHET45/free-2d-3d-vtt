import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { TestContext } from 'node:test';
import { holdRoot, keepPrivate, makeFolder, makeFolderSync, modeOf, privateFiles, readCapped, removeGuarded, replaceGuarded, replaceGuardedSync, sha256 } from './atomic.ts';
import type { ReplaceOptions } from './atomic.ts';

type Step = 'temp' | 'guard' | 'rename';

const ROOT = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'store-atomic-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

let rooms = 0;
/** A fresh folder with a target path in it and its own temp folder. */
function room(): { dir: string; tmpDir: string; file: string } {
  const dir = path.join(ROOT, String(++rooms));
  const tmpDir = path.join(dir, 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  return { dir, tmpDir, file: path.join(dir, 'rin.json') };
}

const bytesOf = (text: string) => Buffer.from(text, 'utf8');
const tagOf = (text: string) => sha256(bytesOf(text));
const textOf = (file: string) => fs.readFileSync(file, 'utf8');
const fsError = (code: string) => Object.assign(new Error(`${code}: injected`), { code });

function statOf(file: string): { mtimeMs: number; size: number } {
  const st = fs.statSync(file);
  return { mtimeMs: st.mtimeMs, size: st.size };
}

/** True when this host refuses to rename over a file that some handle still holds open. */
function renameBlockedByOpenHandle(): boolean {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'held');
  const from = path.join(tmpDir, 'probe');
  fs.writeFileSync(from, 'probe');
  const fd = fs.openSync(file, 'r');
  try {
    fs.renameSync(from, file);
    return false;
  } catch {
    return true;
  } finally {
    fs.closeSync(fd);
  }
}

test('sha256 is the hex digest of the bytes', () => {
  assert.equal(sha256(new Uint8Array(0)), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256(bytesOf('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('readCapped returns the bytes, their hash and the stat the poller would see', async () => {
  const { file } = room();
  fs.writeFileSync(file, '{ "name": "Рин" }\n');
  const r = await readCapped(file, 1000);
  assert.equal(r.state, 'ok');
  if (r.state !== 'ok') return;
  assert.equal(r.bytes.toString('utf8'), '{ "name": "Рин" }\n');
  assert.equal(r.tag, tagOf('{ "name": "Рин" }\n'));
  assert.deepEqual({ mtimeMs: r.mtimeMs, size: r.size }, statOf(file));
});

test('readCapped reads an empty file and a file exactly at the cap', async () => {
  const { dir, file } = room();
  fs.writeFileSync(file, '');
  const empty = await readCapped(file, 10);
  assert.equal(empty.state, 'ok');
  if (empty.state === 'ok') assert.equal(empty.bytes.length, 0);

  const edge = path.join(dir, 'edge.json');
  fs.writeFileSync(edge, 'x'.repeat(10));
  const atCap = await readCapped(edge, 10);
  assert.equal(atCap.state, 'ok');
  if (atCap.state === 'ok') assert.equal(atCap.bytes.toString(), 'x'.repeat(10));
});

test('readCapped refuses a file over the cap without reading it, and tells its size', async () => {
  const { file } = room();
  fs.writeFileSync(file, 'x'.repeat(11));
  assert.deepEqual(await readCapped(file, 10), { state: 'too-big', size: 11 });
});

test('readCapped reads a large file whole', async () => {
  const { file } = room();
  const big = Buffer.alloc(3_000_000, 7);
  fs.writeFileSync(file, big);
  const r = await readCapped(file, 4_000_000);
  assert.equal(r.state, 'ok');
  if (r.state === 'ok') assert.equal(r.tag, sha256(big));
});

test('readCapped calls a missing file, a missing folder and a folder of that name missing', async () => {
  const { dir, file } = room();
  assert.deepEqual(await readCapped(file, 10), { state: 'missing' });
  assert.deepEqual(await readCapped(path.join(dir, 'nowhere', 'rin.json'), 10), { state: 'missing' });
  fs.mkdirSync(file);
  assert.deepEqual(await readCapped(file, 10), { state: 'missing' });
});

test('replaceGuarded creates a file that must not exist yet', async () => {
  const { tmpDir, file } = room();
  const r = await replaceGuarded(file, bytesOf('new'), null, { tmpDir });
  assert.equal(r.state, 'written');
  assert.equal(textOf(file), 'new');
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('replaceGuarded replaces a file whose content hashes to the expected tag', async () => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  const r = await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir });
  assert.equal(r.state, 'written');
  assert.equal(textOf(file), 'new');
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('replaceGuarded reports the hash and the stat of what it wrote', async () => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  const r = await replaceGuarded(file, bytesOf('новый текст'), tagOf('old'), { tmpDir });
  assert.equal(r.state, 'written');
  if (r.state !== 'written') return;
  assert.equal(r.tag, tagOf('новый текст'));
  assert.deepEqual({ mtimeMs: r.mtimeMs, size: r.size }, statOf(file));
});

test('replaceGuarded leaves a target alone that no longer hashes to the expected tag', async () => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'edited outside');
  assert.deepEqual(await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir }), { state: 'changed' });
  assert.equal(textOf(file), 'edited outside');
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('replaceGuarded leaves a file alone that should not exist', async () => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'made outside');
  assert.deepEqual(await replaceGuarded(file, bytesOf('new'), null, { tmpDir }), { state: 'changed' });
  assert.equal(textOf(file), 'made outside');
});

test('replaceGuarded does not bring back a file that was deleted outside', async () => {
  const { tmpDir, file } = room();
  assert.deepEqual(await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir }), { state: 'changed' });
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('onBefore receives the bytes about to be replaced while they are still in place', async () => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  const seen: Array<string | null> = [];
  const onBefore = async (old: Buffer | null) => {
    seen.push(old === null ? null : old.toString('utf8'));
    assert.equal(textOf(file), 'old');
  };
  assert.equal((await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir, onBefore })).state, 'written');
  assert.deepEqual(seen, ['old']);
});

test('onBefore receives null for a new file and is not called when the target has changed', async () => {
  const { tmpDir, file } = room();
  const seen: Array<Buffer | null> = [];
  const onBefore = async (old: Buffer | null) => void seen.push(old);
  await replaceGuarded(file, bytesOf('new'), null, { tmpDir, onBefore });
  assert.deepEqual(seen, [null]);
  await replaceGuarded(file, bytesOf('newer'), tagOf('something else'), { tmpDir, onBefore });
  assert.deepEqual(seen, [null]);
});

test('a failing onBefore stops the replace: the target keeps the old text', async () => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  const r = await replaceGuarded(file, bytesOf('new'), tagOf('old'), {
    tmpDir,
    onBefore: async () => {
      throw new Error('no backup');
    },
  });
  assert.equal(r.state, 'busy');
  assert.equal(textOf(file), 'old');
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('a failure before any step leaves the old text whole and no temp file', async () => {
  for (const at of ['temp', 'guard', 'rename'] as const) {
    const { tmpDir, file } = room();
    fs.writeFileSync(file, 'old');
    const fault = (step: Step) => {
      if (step === at) throw new Error(`crash before ${at}`);
    };
    const r = await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir, fault });
    assert.equal(r.state, 'busy', at);
    if (r.state === 'busy') assert.ok(r.error.length > 0);
    assert.equal(textOf(file), 'old', at);
    assert.deepEqual(fs.readdirSync(tmpDir), [], at);
  }
});

test('the steps run in the order temp, guard, rename, and the target changes only at the end', async () => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  const seen: string[] = [];
  const fault = (step: Step) => {
    seen.push(`${step}:${textOf(file)}:${fs.readdirSync(tmpDir).length}`);
  };
  assert.equal((await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir, fault })).state, 'written');
  assert.deepEqual(seen, ['temp:old:0', 'guard:old:1', 'rename:old:1']);
  assert.equal(textOf(file), 'new');
});

test('an outside edit made after the first check is caught by the guard and survives', async () => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  const fault = (step: Step) => {
    if (step === 'guard') fs.writeFileSync(file, 'edited outside');
  };
  assert.deepEqual(await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir, fault }), { state: 'changed' });
  assert.equal(textOf(file), 'edited outside');
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('a file that appears after the first check is not overwritten by a create', async () => {
  const { tmpDir, file } = room();
  const fault = (step: Step) => {
    if (step === 'guard') fs.writeFileSync(file, 'made outside');
  };
  assert.deepEqual(await replaceGuarded(file, bytesOf('new'), null, { tmpDir, fault }), { state: 'changed' });
  assert.equal(textOf(file), 'made outside');
});

test('a rename refused because the target is in use is retried after the listed delays', async () => {
  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    const { tmpDir, file } = room();
    fs.writeFileSync(file, 'old');
    let renames = 0;
    const fault = (step: Step) => {
      if (step === 'rename' && ++renames <= 2) throw fsError(code);
    };
    const r = await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir, delaysMs: [1, 1, 1], fault });
    assert.equal(r.state, 'written', code);
    assert.equal(renames, 3, code);
    assert.equal(textOf(file), 'new', code);
    assert.deepEqual(fs.readdirSync(tmpDir), [], code);
  }
});

test('the guard runs again before every retried rename', async () => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  const seen: Step[] = [];
  let renames = 0;
  const fault = (step: Step) => {
    seen.push(step);
    if (step === 'rename' && ++renames === 1) throw fsError('EPERM');
  };
  await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir, delaysMs: [1], fault });
  assert.deepEqual(seen, ['temp', 'guard', 'rename', 'guard', 'rename']);
});

test('an editor that holds the file while saving it: the retried guard sees the edit', async () => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  let renames = 0;
  const fault = (step: Step) => {
    if (step !== 'rename' || ++renames > 1) return;
    fs.writeFileSync(file, 'edited outside');
    throw fsError('EPERM');
  };
  const r = await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir, delaysMs: [1, 1], fault });
  assert.deepEqual(r, { state: 'changed' });
  assert.equal(textOf(file), 'edited outside');
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('a target that stays in use past every delay is reported busy and left alone', async () => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  let renames = 0;
  const fault = (step: Step) => {
    if (step === 'rename') {
      renames++;
      throw fsError('EBUSY');
    }
  };
  const r = await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir, delaysMs: [1, 1], fault });
  assert.equal(r.state, 'busy');
  if (r.state === 'busy') assert.match(r.error, /занят/);
  assert.equal(renames, 3);
  assert.equal(textOf(file), 'old');
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('without a list of delays a target in use is tried again after 15, 30, 60, 120, 250 and 500 ms', async () => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  const at: number[] = [];
  const fault = (step: Step) => {
    if (step !== 'rename') return;
    at.push(performance.now());
    throw fsError('EPERM');
  };
  assert.equal((await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir, fault })).state, 'busy');
  const gaps = at.slice(1).map((t, i) => t - at[i]);
  assert.equal(gaps.length, 6);
  // only lower bounds: a timer is never early by more than a tick, and a busy machine may be late by any amount
  [15, 30, 60, 120, 250, 500].forEach((ms, i) => assert.ok(gaps[i] >= ms - 2, `gap ${i}: ${gaps[i]} ms`));
  assert.equal(textOf(file), 'old');
});

test('a temp folder on another drive: the temp file goes beside the target, the guard runs again and nothing stays behind', async () => {
  const { dir, tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  const steps: Step[] = [];
  const w = await replaceGuarded(file, bytesOf('new'), tagOf('old'), {
    tmpDir, fault: (step) => { steps.push(step); if (step === 'rename' && steps.length === 3) throw fsError('EXDEV'); },
  });
  assert.equal(w.state, 'written');
  assert.deepEqual(steps, ['temp', 'guard', 'rename', 'guard', 'rename']);
  assert.equal(textOf(file), 'new');
  if (w.state === 'written') assert.deepEqual({ mtimeMs: w.mtimeMs, size: w.size }, statOf(file));
  assert.deepEqual([fs.readdirSync(tmpDir), fs.readdirSync(dir).sort()], [[], ['rin.json', 'tmp']]);

  const never = await replaceGuarded(file, bytesOf('newer'), tagOf('new'), { tmpDir, fault: (step) => { if (step === 'rename') throw fsError('EXDEV'); } });
  assert.equal(never.state, 'busy');
  assert.equal(textOf(file), 'new');
  assert.deepEqual([fs.readdirSync(tmpDir), fs.readdirSync(dir).sort()], [[], ['rin.json', 'tmp']]);
});

test('replaceGuardedSync writes beside the target too when the temp folder is on another drive', (t) => {
  const { dir, tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  const real = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
    if (path.dirname(String(from)) !== path.dirname(String(to))) throw fsError('EXDEV');
    real(from, to);
  });
  assert.equal(replaceGuardedSync(file, bytesOf('new'), tagOf('old'), tmpDir), 'written');
  assert.equal(textOf(file), 'new');
  assert.deepEqual([fs.readdirSync(tmpDir), fs.readdirSync(dir).sort()], [[], ['rin.json', 'tmp']]);
});

test('a full disk is reported busy with a Russian reason, and nothing is retried', async () => {
  for (const at of ['temp', 'rename'] as const) {
    const { tmpDir, file } = room();
    fs.writeFileSync(file, 'old');
    let calls = 0;
    const fault = (step: Step) => {
      if (step !== at) return;
      calls++;
      throw fsError('ENOSPC');
    };
    const r = await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir, delaysMs: [1, 1, 1], fault });
    assert.deepEqual(r, { state: 'busy', error: 'нет места на диске' }, at);
    assert.equal(calls, 1, at);
    assert.equal(textOf(file), 'old', at);
    assert.deepEqual(fs.readdirSync(tmpDir), [], at);
  }
});

test('replaceGuarded never rejects, whatever the hooks throw', async () => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  const hooks: ReplaceOptions[] = [
    { tmpDir, fault: () => { throw 'a string'; } },
    { tmpDir, fault: () => { throw null; } },
    { tmpDir, onBefore: () => Promise.reject(new Error('rejected')) },
  ];
  for (const o of hooks) assert.equal((await replaceGuarded(file, bytesOf('new'), tagOf('old'), o)).state, 'busy');
  assert.equal(textOf(file), 'old');
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('a missing temp folder and a missing folder of a new file are created', async () => {
  const { dir } = room();
  const tmpDir = path.join(dir, 'runtime', 'tmp');
  const file = path.join(dir, 'characters', 'rin.json');
  assert.equal((await replaceGuarded(file, bytesOf('new'), null, { tmpDir })).state, 'written');
  assert.equal(textOf(file), 'new');
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('writes of different files through one temp folder do not collide', async () => {
  const { dir, tmpDir } = room();
  const names = Array.from({ length: 24 }, (_, i) => path.join(dir, `c${i}.json`));
  const results = await Promise.all(names.map((file, i) => replaceGuarded(file, bytesOf(`text ${i}`), null, { tmpDir })));
  assert.ok(results.every((r) => r.state === 'written'));
  names.forEach((file, i) => assert.equal(textOf(file), `text ${i}`));
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('a target held open elsewhere is replaced once the handle is closed', async (t) => {
  if (!renameBlockedByOpenHandle()) return t.skip('this host renames over a file that is held open');
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  const fd = fs.openSync(file, 'r');
  const started = performance.now();
  setTimeout(() => fs.closeSync(fd), 200);
  const r = await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir });
  assert.equal(r.state, 'written');
  assert.ok(performance.now() - started >= 180, 'the write waited for the handle');
  assert.equal(textOf(file), 'new');
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('a target held open past every delay is reported busy and keeps its text', async (t) => {
  if (!renameBlockedByOpenHandle()) return t.skip('this host renames over a file that is held open');
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  const fd = fs.openSync(file, 'r');
  try {
    const r = await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir, delaysMs: [5, 5] });
    assert.equal(r.state, 'busy');
    if (r.state === 'busy') assert.match(r.error, /занят/);
  } finally {
    fs.closeSync(fd);
  }
  assert.equal(textOf(file), 'old');
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('replaceGuardedSync writes, creates, and refuses a target that has changed', () => {
  const { tmpDir, file } = room();
  assert.equal(replaceGuardedSync(file, bytesOf('first'), null, tmpDir), 'written');
  assert.equal(textOf(file), 'first');
  assert.equal(replaceGuardedSync(file, bytesOf('second'), tagOf('first'), tmpDir), 'written');
  assert.equal(textOf(file), 'second');
  assert.equal(replaceGuardedSync(file, bytesOf('third'), tagOf('first'), tmpDir), 'changed');
  assert.equal(replaceGuardedSync(file, bytesOf('third'), null, tmpDir), 'changed');
  assert.equal(textOf(file), 'second');
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('replaceGuardedSync creates a missing temp folder and does not bring back a deleted file', () => {
  const { dir } = room();
  const tmpDir = path.join(dir, 'runtime', 'tmp');
  const file = path.join(dir, 'tables', 'example.json');
  assert.equal(replaceGuardedSync(file, bytesOf('new'), tagOf('old'), tmpDir), 'changed');
  assert.equal(fs.existsSync(file), false);
  assert.equal(replaceGuardedSync(file, bytesOf('new'), null, tmpDir), 'written');
  assert.equal(textOf(file), 'new');
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('replaceGuardedSync reports a target that stays in use as busy and keeps its text', (t) => {
  if (!renameBlockedByOpenHandle()) return t.skip('this host renames over a file that is held open');
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'old');
  const fd = fs.openSync(file, 'r');
  try {
    assert.equal(replaceGuardedSync(file, bytesOf('new'), tagOf('old'), tmpDir), 'busy');
  } finally {
    fs.closeSync(fd);
  }
  assert.equal(textOf(file), 'old');
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('removeGuarded removes a file whose content hashes to the expected tag', async () => {
  const { dir, file } = room();
  fs.writeFileSync(file, 'old');
  fs.writeFileSync(path.join(dir, 'other.json'), 'stays');
  assert.deepEqual(await removeGuarded(file, tagOf('old')), { state: 'removed' });
  assert.equal(fs.existsSync(file), false);
  assert.equal(textOf(path.join(dir, 'other.json')), 'stays');
});

test('removeGuarded leaves a file alone that no longer hashes to the expected tag', async () => {
  const { file } = room();
  fs.writeFileSync(file, 'edited outside');
  assert.deepEqual(await removeGuarded(file, tagOf('old')), { state: 'changed' });
  assert.equal(textOf(file), 'edited outside');
});

test('removeGuarded calls a file that is already gone removed', async () => {
  const { dir, file } = room();
  assert.deepEqual(await removeGuarded(file, tagOf('old')), { state: 'removed' });
  assert.deepEqual(await removeGuarded(path.join(dir, 'nowhere', 'rin.json'), tagOf('old')), { state: 'removed' });
});

test('removeGuarded tries again while the file is in use, and checks the content before every try', async () => {
  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    const { file } = room();
    fs.writeFileSync(file, 'old');
    const seen: string[] = [];
    let unlinks = 0;
    const fault = (step: 'guard' | 'unlink') => {
      seen.push(step);
      if (step === 'unlink' && ++unlinks <= 2) throw fsError(code);
    };
    assert.deepEqual(await removeGuarded(file, tagOf('old'), { delaysMs: [1, 1, 1], fault }), { state: 'removed' }, code);
    assert.deepEqual(seen, ['guard', 'unlink', 'guard', 'unlink', 'guard', 'unlink'], code);
    assert.equal(fs.existsSync(file), false, code);
  }
});

test('removeGuarded sees an edit that lands while it waits for the file', async () => {
  const { file } = room();
  fs.writeFileSync(file, 'old');
  let unlinks = 0;
  const fault = (step: 'guard' | 'unlink') => {
    if (step !== 'unlink' || ++unlinks > 1) return;
    fs.writeFileSync(file, 'edited outside');
    throw fsError('EPERM');
  };
  assert.deepEqual(await removeGuarded(file, tagOf('old'), { delaysMs: [1, 1], fault }), { state: 'changed' });
  assert.equal(textOf(file), 'edited outside');
});

test('removeGuarded reports a file that stays in use past every delay as busy and keeps it', async () => {
  const { file } = room();
  fs.writeFileSync(file, 'old');
  let unlinks = 0;
  const fault = (step: 'guard' | 'unlink') => {
    if (step === 'unlink') {
      unlinks++;
      throw fsError('EBUSY');
    }
  };
  const r = await removeGuarded(file, tagOf('old'), { delaysMs: [1, 1], fault });
  assert.equal(r.state, 'busy');
  if (r.state === 'busy') assert.match(r.error, /занят/);
  assert.equal(unlinks, 3);
  assert.equal(textOf(file), 'old');
});

test('removeGuarded never rejects, whatever the hook throws', async () => {
  const { file } = room();
  fs.writeFileSync(file, 'old');
  const thrown: unknown[] = ['a string', null, new Error('plain')];
  for (const what of thrown) {
    const r = await removeGuarded(file, tagOf('old'), { fault: () => { throw what; } });
    assert.equal(r.state, 'busy');
  }
  assert.equal(textOf(file), 'old');
});

test('the players\' keys and what is known of their browsers are written for the owner alone; other files as before', async (t) => {
  assert.equal(modeOf(path.join('c', 'players.json')), 0o600);
  assert.equal(modeOf(path.join('c', 'name-binds.json')), 0o600);
  assert.equal(modeOf(path.join('c', 'settings.json')), 0o666);
  // Windows has no such modes: the user's folders are the user's
  if (process.platform === 'win32') return t.skip('POSIX modes');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-mode-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'players.json');
  await replaceGuarded(file, Buffer.from('{}'), null, { tmpDir: dir });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const sync = path.join(dir, 'name-binds.json');
  replaceGuardedSync(sync, Buffer.from('{}'), null, dir);
  assert.equal(fs.statSync(sync).mode & 0o777, 0o600);
  // one a version before made for everybody
  const old = path.join(dir, 'old.json');
  fs.writeFileSync(old, '{}', { mode: 0o644 });
  keepPrivate(old);
  assert.equal(fs.statSync(old).mode & 0o777, 0o600);
});

test('the players\' keys and every copy of them are found, whatever their age, and nothing else', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-keys-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (rel: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), '{}');
  };
  const keys = ['players.json', 'name-binds.json', 'name-binds.corrupt.json', 'backups/players/players/20261201-180000.json', 'backups/players/name-binds/20261201-180000.corrupt.json'];
  for (const rel of [...keys, 'settings.json', 'players-notes.json', 'backups/characters/players/20261201-180000.json']) put(rel);
  assert.deepEqual(privateFiles(dir).map((f) => path.relative(dir, f).split(path.sep).join('/')).sort(), [...keys].sort());
  for (const rel of keys.slice(0, 3)) assert.equal(modeOf(path.join(dir, rel)), 0o600);
  assert.equal(modeOf(path.join(dir, 'settings.json')), 0o666);
  assert.deepEqual(privateFiles(path.join(dir, 'nowhere')), []);
});

test('the folder of an open table that goes in the middle of a write is not made anew by that write', async () => {
  for (const at of ['temp', 'guard', 'rename'] as const) {
    const { dir } = room();
    const root = path.join(dir, 'campaign');
    const file = path.join(root, 'characters', 'rin.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(path.join(root, 'settings.json'), '{}');
    fs.writeFileSync(file, 'old');
    holdRoot(root, true);
    try {
      const fault = (step: Step) => {
        if (step === at && fs.existsSync(root)) fs.renameSync(root, `${root}-away`);
      };
      const r = await replaceGuarded(file, bytesOf('new'), tagOf('old'), { tmpDir: path.join(root, '.runtime', 'tmp'), delaysMs: [1], fault });
      assert.notEqual(r.state, 'written', at);
      assert.equal(fs.existsSync(root), false, at);
      assert.equal(textOf(path.join(`${root}-away`, 'characters', 'rin.json')), 'old');
    } finally {
      holdRoot(root, false);
    }
  }
});

test('makeFolder makes the folders within an open table’s, never that one, and nothing in an empty one in its place', async () => {
  const { dir } = room();
  const root = path.join(dir, 'campaign');
  const deep = path.join(root, 'backups', 'characters', 'rin');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'settings.json'), '{}');
  holdRoot(root, true);
  try {
    await makeFolder(deep);
    makeFolderSync(deep);
    assert.ok(fs.statSync(deep).isDirectory());
    // a file in the way is said, as mkdir says it
    fs.writeFileSync(path.join(root, 'assets'), '');
    assert.throws(() => makeFolderSync(path.join(root, 'assets')), { code: 'EEXIST' });
    fs.renameSync(root, `${root}-away`);
    await assert.rejects(makeFolder(deep), /нет на прежнем месте/);
    assert.throws(() => makeFolderSync(root), /нет на прежнем месте/);
    assert.equal(fs.existsSync(root), false);
    fs.mkdirSync(root);
    await assert.rejects(makeFolder(deep), /нет на прежнем месте/);
    assert.deepEqual(fs.readdirSync(root), []);
  } finally {
    holdRoot(root, false);
  }
  // of no table: as mkdir
  await makeFolder(path.join(dir, 'a', 'b'));
  assert.ok(fs.existsSync(path.join(dir, 'a', 'b')));
});

test('two writes of one file at once, both sure of what is in it: one gets there, the other is told that the file changed', async () => {
  const { tmpDir, file } = room();
  for (let i = 0; i < 40; i++) {
    fs.writeFileSync(file, 'before');
    const texts = ['a', 'b', 'c'].map((x) => `${x}${i}`);
    const r = await Promise.all(texts.map((text) => replaceGuarded(file, bytesOf(text), tagOf('before'), { tmpDir })));
    assert.deepEqual(r.map((x) => x.state).sort(), ['changed', 'changed', 'written']);
    assert.equal(textOf(file), texts[r.findIndex((x) => x.state === 'written')]);
  }
});

test('a file written and removed at once: whichever comes second finds it changed', async () => {
  const { tmpDir, file } = room();
  for (let i = 0; i < 40; i++) {
    fs.writeFileSync(file, 'before');
    const [w, gone] = await Promise.all([replaceGuarded(file, bytesOf('after'), tagOf('before'), { tmpDir }), removeGuarded(file, tagOf('before'))]);
    assert.deepEqual([w.state, gone.state].sort(), w.state === 'written' ? ['changed', 'written'] : ['changed', 'removed']);
    assert.equal(fs.existsSync(file), w.state === 'written');
  }
});

/** One function of node:fs/promises gives way to `make(real)` until the test ends. */
function instead<K extends 'readFile' | 'rename'>(t: TestContext, name: K, make: (real: (typeof fs.promises)[K]) => unknown): void {
  const real = fs.promises[name];
  const put = (value: unknown) => {
    Object.defineProperty(fs.promises, name, { value, configurable: true, writable: true });
    syncBuiltinESMExports();
  };
  t.after(() => put(real));
  put(make(real));
}

/** `then` runs when a read of the file is done and nobody has looked at the bytes yet. */
const betweenReadAndLook = (t: TestContext, file: string, then: () => void): void => instead(t, 'readFile', (real) => async (at: string, ...rest: []) => {
  const got = await real(at, ...rest);
  if (at === file) then();
  return got;
});

test('one file under two spellings of its path is one file', async () => {
  const { dir, tmpDir, file } = room();
  const other = process.platform === 'win32' ? file.toUpperCase().replaceAll('\\', '/') : `${dir}/tmp/../rin.json`;
  for (let i = 0; i < 100; i++) {
    fs.writeFileSync(file, 'before');
    const r = await Promise.all([file, other].map((x, n) => replaceGuarded(x, bytesOf(`${n}-${i}`), tagOf('before'), { tmpDir })));
    assert.deepEqual(r.map((x) => x.state).sort(), ['changed', 'written'], `try ${i}`);
    assert.equal(textOf(file), `${r.findIndex((x) => x.state === 'written')}-${i}`);
  }
});

test('the last write of a table, right after another one read the file: the other one finds the file changed', async (t) => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'before');
  let reads = 0;
  // the first read is the one before the temp file, the second the last look before the rename
  betweenReadAndLook(t, file, () => {
    if (++reads === 2) assert.equal(replaceGuardedSync(file, bytesOf('of the table'), tagOf('before'), tmpDir), 'written');
  });
  const r = await replaceGuarded(file, bytesOf('of the archive'), tagOf('before'), { tmpDir });
  assert.equal(reads, 2);
  assert.deepEqual([r.state, textOf(file)], ['changed', 'of the table']);
  assert.deepEqual(fs.readdirSync(tmpDir), []);
});

test('the same with a file being removed: what the table wrote last stays', async (t) => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'before');
  betweenReadAndLook(t, file, () => {
    assert.equal(replaceGuardedSync(file, bytesOf('of the table'), tagOf('before'), tmpDir), 'written');
  });
  const r = await removeGuarded(file, tagOf('before'));
  assert.deepEqual([r.state, fs.existsSync(file) && textOf(file)], ['changed', 'of the table']);
});

test('the last write of a table, while the rename of another one is with the system: it never says «written» of bytes that are gone', async (t) => {
  const { tmpDir, file } = room();
  let state = '';
  instead(t, 'rename', (real) => (from: string, to: string) => {
    const going = real(from, to);
    state = replaceGuardedSync(file, bytesOf('of the table'), tagOf('before'), tmpDir);
    return going;
  });
  for (let i = 0; i < 40; i++) {
    fs.writeFileSync(file, 'before');
    const r = await replaceGuarded(file, bytesOf('of the archive'), tagOf('before'), { tmpDir });
    // 'busy': the disk took longer than the last write waits
    assert.ok(state === 'changed' || state === 'busy', `try ${i}: ${state}`);
    assert.deepEqual([r.state, textOf(file)], ['written', 'of the archive'], `try ${i}`);
  }
});

test('a rename that hangs: the last write of a table does not go under it, and says so', async (t) => {
  const { tmpDir, file } = room();
  fs.writeFileSync(file, 'before');
  let state = '';
  instead(t, 'rename', (real) => async (from: string, to: string) => {
    await null;
    state = replaceGuardedSync(file, bytesOf('of the table'), tagOf('before'), tmpDir);
    return real(from, to);
  });
  const r = await replaceGuarded(file, bytesOf('of the archive'), tagOf('before'), { tmpDir });
  assert.deepEqual([state, r.state, textOf(file)], ['busy', 'written', 'of the archive']);
});

test('a rename that hangs is waited for once, some 300 ms by the clock, however often the last writes ask', async (t) => {
  const { tmpDir, file } = room();
  const first: number[] = [];
  const later: number[] = [];
  const ask = (): number => {
    const start = performance.now();
    assert.equal(replaceGuardedSync(file, bytesOf('of the table'), tagOf('before'), tmpDir), 'busy');
    return performance.now() - start;
  };
  instead(t, 'rename', (real) => async (from: string, to: string) => {
    await null;
    first.push(ask());
    later.push(ask() + ask());
    return real(from, to);
  });
  for (let i = 0; i < 5; i++) {
    fs.writeFileSync(file, 'before');
    assert.equal((await replaceGuarded(file, bytesOf('of the archive'), tagOf('before'), { tmpDir })).state, 'written');
  }
  assert.ok(Math.min(...first) >= 250 && Math.min(...first) < 700, `the first: ${first}`);
  assert.ok(Math.min(...later) < 200, `two more: ${later}`);
});
