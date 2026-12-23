import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pollDir } from './poll.ts';
import type { DirPoller, FileStat } from './poll.ts';

const ROOT = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'store-poll-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

let rooms = 0;
const freshDir = () => path.join(ROOT, String(++rooms));

interface Watch {
  dir: string;
  /** `name:present` or `name:gone`, in the order reported. */
  seen: string[];
  log: string[];
  poller: DirPoller;
  write(name: string, text: string): void;
  ticks(n: number): Promise<void>;
}

const jsonOnly = (name: string) => name.endsWith('.json');

function watch(o: { dir?: string; create?: boolean; everyMs?: number; onChanged?(name: string): void } = {}): Watch {
  const dir = o.dir ?? freshDir();
  if (o.create !== false) fs.mkdirSync(dir, { recursive: true });
  const seen: string[] = [];
  const log: string[] = [];
  const poller = pollDir(
    dir,
    jsonOnly,
    (name, present) => {
      seen.push(`${name}:${present ? 'present' : 'gone'}`);
      o.onChanged?.(name);
    },
    { everyMs: o.everyMs ?? 0, log: (line) => log.push(line) },
  );
  return {
    dir,
    seen,
    log,
    poller,
    write: (name, text) => fs.writeFileSync(path.join(dir, name), text),
    ticks: async (n) => {
      for (let i = 0; i < n; i++) await poller.tick();
    },
  };
}

function statOf(file: string): FileStat {
  const st = fs.statSync(file);
  return { mtimeMs: st.mtimeMs, size: st.size };
}

/** A watch that has already reported `a.json` once. */
async function settled(text = 'one'): Promise<Watch> {
  const w = watch();
  w.write('a.json', text);
  await w.ticks(2);
  assert.deepEqual(w.seen.splice(0), ['a.json:present']);
  return w;
}

test('a new file is reported once, on the second tick that finds it unchanged', async () => {
  const w = watch();
  w.write('a.json', 'one');
  await w.ticks(1);
  assert.deepEqual(w.seen, []);
  await w.ticks(1);
  assert.deepEqual(w.seen, ['a.json:present']);
  await w.ticks(3);
  assert.deepEqual(w.seen, ['a.json:present']);
});

test('a file of another size is reported after two equal ticks', async () => {
  const w = await settled();
  w.write('a.json', 'one and more');
  await w.ticks(1);
  assert.deepEqual(w.seen, []);
  await w.ticks(1);
  assert.deepEqual(w.seen, ['a.json:present']);
  await w.ticks(3);
  assert.deepEqual(w.seen, ['a.json:present']);
});

test('a file of the same size and another time is reported too', async () => {
  const w = await settled();
  const file = path.join(w.dir, 'a.json');
  w.write('a.json', 'two');
  const later = new Date(fs.statSync(file).mtimeMs + 5000);
  fs.utimesSync(file, later, later);
  await w.ticks(2);
  assert.deepEqual(w.seen, ['a.json:present']);
});

test('a vanished file is reported after two ticks and then forgotten', async () => {
  const w = await settled();
  fs.unlinkSync(path.join(w.dir, 'a.json'));
  await w.ticks(1);
  assert.deepEqual(w.seen, []);
  await w.ticks(1);
  assert.deepEqual(w.seen, ['a.json:gone']);
  await w.ticks(3);
  assert.deepEqual(w.seen, ['a.json:gone']);

  w.write('a.json', 'back');
  await w.ticks(2);
  assert.deepEqual(w.seen, ['a.json:gone', 'a.json:present']);
});

test('a file that changes on every tick is never reported, and is reported once it rests', async () => {
  const w = await settled();
  for (let i = 1; i <= 8; i++) {
    w.write('a.json', 'x'.repeat(i * 10));
    await w.ticks(1);
    assert.deepEqual(w.seen, [], `tick ${i}`);
  }
  await w.ticks(1);
  assert.deepEqual(w.seen, ['a.json:present']);
});

test('a save that deletes and recreates the file never shows the gap', async () => {
  const w = await settled();
  fs.unlinkSync(path.join(w.dir, 'a.json'));
  await w.ticks(1);
  w.write('a.json', 'saved again');
  await w.ticks(1);
  assert.deepEqual(w.seen, []);
  await w.ticks(1);
  assert.deepEqual(w.seen, ['a.json:present']);
});

test('a save that truncates and then writes never shows the empty file', async () => {
  const w = await settled();
  w.write('a.json', '');
  await w.ticks(1);
  w.write('a.json', 'the whole text at last');
  await w.ticks(1);
  assert.deepEqual(w.seen, []);
  await w.ticks(1);
  assert.deepEqual(w.seen, ['a.json:present']);
});

test('a file that comes and goes between two ticks is never reported', async () => {
  const w = watch();
  w.write('a.json', 'one');
  await w.ticks(1);
  fs.unlinkSync(path.join(w.dir, 'a.json'));
  await w.ticks(4);
  assert.deepEqual(w.seen, []);
});

test('wrote() records a state the server made itself, so it is not reported', async () => {
  const w = await settled();
  w.write('a.json', 'written by the server');
  w.poller.wrote('a.json', statOf(path.join(w.dir, 'a.json')));
  await w.ticks(3);
  assert.deepEqual(w.seen, []);

  w.write('a.json', 'and then edited outside');
  await w.ticks(2);
  assert.deepEqual(w.seen, ['a.json:present']);
});

test('wrote() covers a file the poller has not met yet', async () => {
  const w = watch();
  w.write('new.json', 'made by the server');
  w.poller.wrote('new.json', statOf(path.join(w.dir, 'new.json')));
  await w.ticks(3);
  assert.deepEqual(w.seen, []);
});

test('wrote(name, null) records a delete the server made itself', async () => {
  const w = await settled();
  fs.unlinkSync(path.join(w.dir, 'a.json'));
  w.poller.wrote('a.json', null);
  await w.ticks(3);
  assert.deepEqual(w.seen, []);

  w.write('a.json', 'made outside later');
  await w.ticks(2);
  assert.deepEqual(w.seen, ['a.json:present']);
});

test('a state recorded by wrote() that the file does not have is an outside change', async () => {
  const w = await settled();
  const st = statOf(path.join(w.dir, 'a.json'));
  w.poller.wrote('a.json', { mtimeMs: st.mtimeMs, size: st.size + 1 });
  await w.ticks(2);
  assert.deepEqual(w.seen, ['a.json:present']);
});

test('kick() has an unchanged file reported once more', async () => {
  const w = await settled();
  w.poller.kick('a.json');
  await w.ticks(2);
  assert.deepEqual(w.seen, ['a.json:present']);
  await w.ticks(3);
  assert.deepEqual(w.seen, ['a.json:present']);
});

test('kick() has a missing file reported as gone, once', async () => {
  const w = watch();
  w.poller.kick('ghost.json');
  await w.ticks(1);
  assert.deepEqual(w.seen, []);
  await w.ticks(1);
  assert.deepEqual(w.seen, ['ghost.json:gone']);
  await w.ticks(3);
  assert.deepEqual(w.seen, ['ghost.json:gone']);
});

test('kick() still waits until a changing file rests', async () => {
  const w = await settled();
  w.poller.kick('a.json');
  for (let i = 1; i <= 4; i++) {
    w.write('a.json', 'y'.repeat(i * 7));
    await w.ticks(1);
    assert.deepEqual(w.seen, [], `tick ${i}`);
  }
  await w.ticks(1);
  assert.deepEqual(w.seen, ['a.json:present']);
});

test('only accepted names are polled, and a folder is not a file', async () => {
  const w = watch();
  w.write('a.json', 'one');
  w.write('notes.txt', 'ignored');
  fs.mkdirSync(path.join(w.dir, 'folder.json'));
  await w.ticks(3);
  assert.deepEqual(w.seen, ['a.json:present']);
});

test('files are reported in name order', async () => {
  const w = watch();
  for (const name of ['c.json', 'a.json', 'b.json']) w.write(name, name);
  await w.ticks(2);
  assert.deepEqual(w.seen, ['a.json:present', 'b.json:present', 'c.json:present']);
});

test('a missing folder is created by the first tick', async () => {
  const dir = path.join(freshDir(), 'characters');
  const w = watch({ dir, create: false });
  await w.ticks(1);
  assert.ok(fs.statSync(dir).isDirectory());
  w.write('a.json', 'one');
  await w.ticks(2);
  assert.deepEqual(w.seen, ['a.json:present']);
  assert.deepEqual(w.log, []);
});

test('a folder that is deleted takes its files with it and is made again', async () => {
  const w = await settled();
  fs.rmSync(w.dir, { recursive: true });
  await w.ticks(2);
  assert.deepEqual(w.seen, ['a.json:gone']);
  assert.ok(fs.statSync(w.dir).isDirectory());
});

test('a folder that cannot be listed is logged once and tried again on every tick', async () => {
  const dir = freshDir();
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.writeFileSync(dir, 'a file where the folder should be');
  const w = watch({ dir, create: false });
  await w.ticks(3);
  assert.equal(w.log.length, 1);
  assert.deepEqual(w.seen, []);

  fs.unlinkSync(dir);
  fs.mkdirSync(dir);
  w.write('a.json', 'one');
  await w.ticks(2);
  assert.deepEqual(w.seen, ['a.json:present']);
  assert.equal(w.log.length, 1);
});

test('a second tick asked for while one runs waits for it', async () => {
  const w = watch();
  w.write('a.json', 'one');
  await Promise.all([w.poller.tick(), w.poller.tick()]);
  assert.deepEqual(w.seen, ['a.json:present']);
});

test('a listener that throws does not cost the other files their report', async () => {
  const w = watch({
    onChanged: (name) => {
      if (name === 'a.json') throw new Error('listener failed');
    },
  });
  w.write('a.json', 'one');
  w.write('b.json', 'two');
  await w.ticks(2);
  assert.deepEqual(w.seen, ['a.json:present', 'b.json:present']);
  assert.equal(w.log.length, 1);
  await w.ticks(2);
  assert.deepEqual(w.seen, ['a.json:present', 'b.json:present']);
});

test('wrote() during a pass outranks what that pass saw of the file', async () => {
  let armed = false;
  const w = watch({
    onChanged: (name) => {
      if (!armed || name !== 'a.json') return;
      // the pass has already taken the stat of b.json; the server now replaces b.json and says so
      w.write('b.json', 'rewritten by the server');
      w.poller.wrote('b.json', statOf(path.join(w.dir, 'b.json')));
    },
  });
  w.write('a.json', 'one');
  w.write('b.json', 'two');
  await w.ticks(2);
  assert.deepEqual(w.seen.splice(0), ['a.json:present', 'b.json:present']);

  armed = true;
  w.write('a.json', 'one, edited outside');
  await w.ticks(2);
  armed = false;
  await w.ticks(3);
  assert.deepEqual(w.seen, ['a.json:present']);
});

test('kick() during a pass is not undone by that pass', async () => {
  let armed = false;
  const w = watch({
    onChanged: (name) => {
      if (armed && name === 'a.json') w.poller.kick('b.json');
    },
  });
  w.write('a.json', 'one');
  w.write('b.json', 'two');
  await w.ticks(2);
  w.seen.length = 0;

  armed = true;
  w.write('a.json', 'one, edited outside');
  await w.ticks(2);
  armed = false;
  await w.ticks(2);
  assert.deepEqual(w.seen, ['a.json:present', 'b.json:present']);
});

test('with an interval the poller ticks by itself, and close() stops it', async () => {
  const w = watch({ everyMs: 10 });
  w.write('a.json', 'one');
  for (let i = 0; i < 300 && w.seen.length === 0; i++) await sleep(10);
  assert.deepEqual(w.seen, ['a.json:present']);

  w.poller.close();
  w.write('b.json', 'two');
  await sleep(120);
  assert.deepEqual(w.seen, ['a.json:present']);
});

test('after close() a tick reports nothing', async () => {
  const w = watch();
  w.write('a.json', 'one');
  await w.ticks(1);
  w.poller.close();
  await w.ticks(3);
  assert.deepEqual(w.seen, []);
});
