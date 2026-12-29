// The note of an action that changes two files (doing.ts): written before the first of them, gone after the last, and
// what the next start tells the GM of one that was cut.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { DEFAULT_SWITCHES } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Notice } from '../shared/protocol.ts';
import { cutText, openDoing } from './doing.ts';
import { emptyObjects } from './objects.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, testHooks, writeCampaign } from './testkit.ts';
import { openWorld } from './world.ts';

after(removeScratch);

const NOW = Date.UTC(2026, 11, 10, 20, 0, 0);
const tick = () => new Promise((done) => setImmediate(done));

describe('the note itself', () => {
  const open = (dir: string, log: string[] = []) => openDoing({ runtimeDir: dir, scene: 'example', clock: () => NOW, log: (line) => log.push(line) });
  const note = (dir: string, name = 'doing.json') => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as Array<{ files: string[] }>;
    } catch {
      return null;
    }
  };

  test('names the files from the first moment, takes one more, and is gone when the action is over', () => {
    const dir = scratch('doing-note');
    const d = open(dir);
    const mark = d.begin(['characters/rin.json', 'objects/example.json']);
    assert.deepEqual(note(dir), [{ at: NOW, scene: 'example', files: ['characters/rin.json', 'objects/example.json'] }]);
    mark.add('tables/example.json');
    mark.add('tables/example.json');
    assert.deepEqual(note(dir)![0].files, ['characters/rin.json', 'objects/example.json', 'tables/example.json']);
    mark.end(true);
    assert.equal(note(dir), null, 'no file is left');
    mark.end(true);
    mark.add('characters/kei.json');
    assert.equal(note(dir), null, 'an action that is over says no more');
  });

  test('two actions at once are both in it; one whose file the disk did not take stays until the disk takes everything', () => {
    const dir = scratch('doing-two');
    const d = open(dir);
    const first = d.begin(['characters/rin.json', 'tables/example.json']);
    const second = d.begin(['characters/kei.json', 'objects/example.json']);
    assert.deepEqual(note(dir)!.map((c) => c.files[0]), ['characters/rin.json', 'characters/kei.json']);
    first.end(false);
    assert.deepEqual(note(dir)!.map((c) => c.files[0]).sort(), ['characters/kei.json', 'characters/rin.json'], 'the disk refused: it may still be half there');
    second.end(true);
    assert.equal(note(dir), null);
    // a table closed with files still unwritten leaves it to the next start
    d.begin(['characters/rin.json', 'tables/example.json']);
    d.close(false);
    assert.equal(note(dir)!.length, 1);
    d.close(true);
    assert.equal(note(dir), null);
  });

  test('the next start takes what was cut, says it at every start until the GM heard, and then never again', () => {
    const dir = scratch('doing-cut');
    open(dir).begin(['characters/rin.json', 'objects/example.json']);
    const next = open(dir);
    assert.deepEqual(next.cut(), [{ at: NOW, scene: 'example', files: ['characters/rin.json', 'objects/example.json'] }]);
    assert.equal(note(dir), null, 'the note of this run starts empty');
    // this run falls too, in the middle of another action, before any GM came
    next.begin(['characters/kei.json', 'tables/example.json']);
    const third = open(dir);
    assert.deepEqual(third.cut().map((c) => c.files[0]), ['characters/rin.json', 'characters/kei.json']);
    third.heard();
    assert.deepEqual(third.cut(), []);
    assert.deepEqual(open(dir).cut(), []);
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  test('a note cut in its own write is an action of unknown files; one that cannot be written stops nothing', () => {
    const dir = scratch('doing-torn');
    fs.writeFileSync(path.join(dir, 'doing.json'), '[{"at":17,"scene":"exam');
    assert.deepEqual(open(dir).cut(), [{ at: NOW, scene: '', files: [] }]);
    // the folder of the notes is a file: nothing can be written there
    const blocked = path.join(scratch('doing-refused'), 'runtime');
    fs.writeFileSync(blocked, '');
    const log: string[] = [];
    const d = open(blocked, log);
    const mark = d.begin(['characters/rin.json', 'objects/example.json']);
    mark.add('tables/example.json');
    mark.end(true);
    assert.equal(log.filter((line) => line.startsWith('Заметка о начатом действии не записана')).length, 1, 'said once');
  });

  test('the words name a sheet by its character and the files of the scene by what they hold', () => {
    const at = new Date(2026, 11, 10, 21, 4).getTime();
    const names = (id: string) => ({ rin: 'Рин' })[id];
    assert.equal(
      cutText({ at, scene: 'example', files: ['characters/rin.json', 'characters/gone.json', 'objects/example.json', 'tables/example.json', 'abilities/blast.json'] }, 'example', names, () => 'Взрыв'),
      'Сервер остановился, не дописав действие, начатое в 21:04. Оно могло записаться наполовину. Проверьте:\nлист «Рин»\nлист «gone»\nвещи на сцене\nфигурки, раунд и очередь ходов\nспособность «Взрыв»',
    );
    assert.match(cutText({ at, scene: 'harbour', files: ['tables/harbour.json', 'objects/harbour.json'] }, 'example', names, names), /Проверьте:\nфигурки, раунд и очередь ходов сцены «harbour»\nвещи сцены «harbour»$/);
    assert.match(cutText({ at, scene: '', files: [] }, 'example', names, names), /^Сервер остановился, не дописав действие\. Оно могло записаться наполовину: проверьте/);
  });
});

describe('the world notes an action of two files', () => {
  async function world(name: string) {
    const dir = path.join(scratch(name), 'campaign');
    writeCampaign(dir, {
      chars: [makeChar('rin', { kind: 'pc', owner: 'Мио', name: 'Рин' }), makeChar('kei', { kind: 'pc', owner: 'Катя', name: 'Кэй' })],
      table: { scene: 'example', tokens: [makeToken('t-rin', 'rin'), makeToken('t-kei', 'kei')] },
    });
    const runtime = path.join(dir, '.runtime');
    const doing = openDoing({ runtimeDir: runtime, scene: 'example', clock: () => NOW, log: () => {} });
    const opened = await openWorld({
      campaignDir: dir, scene: 'example', hooks: testHooks(), settings: { ...DEFAULT_SWITCHES }, assets: () => undefined, clock: () => NOW, pollMs: 0, log: () => {}, doing,
    });
    const noted = (): string[][] | null => {
      try {
        return (JSON.parse(fs.readFileSync(path.join(runtime, 'doing.json'), 'utf8')) as Array<{ files: string[] }>).map((c) => c.files);
      } catch {
        return null;
      }
    };
    return { dir, w: opened.world, opened, noted };
  }

  test('a sheet and the things of the scene in one go: noted before either is written, gone once both are', async () => {
    const { dir, w, opened, noted } = await world('doing-world');
    try {
      const rin = w.char('rin')!;
      const sheet = () => fs.readFileSync(path.join(dir, 'characters', 'rin.json'), 'utf8');
      const before = sheet();
      w.putChar({ ...rin, subtitle: 'первая' });
      assert.equal(noted(), null, 'one file is no action to be cut in two');
      w.setEnv(emptyObjects('example'), []);
      assert.deepEqual(noted(), [['characters/rin.json', 'objects/example.json']]);
      assert.equal(sheet(), before, 'and the sheet is not on the disk yet');
      w.setTurn({ round: 2 });
      assert.deepEqual(noted(), [['characters/rin.json', 'objects/example.json', 'tables/example.json']]);
      await w.durable();
      await tick();
      await tick();
      assert.equal(noted(), null);
      assert.notEqual(sheet(), before);
    } finally {
      await opened.close();
    }
  });

  test('two requests, each of one file, are two actions; a thing handed over is the store’s own care', async () => {
    const { w, opened, noted } = await world('doing-apart');
    try {
      w.putChar({ ...w.char('rin')!, subtitle: 'первая' });
      await tick();
      w.setTurn({ round: 2 });
      assert.equal(noted(), null);
      await w.durable();
      await tick();
      const kei = w.char('kei')!;
      w.putChar({ ...w.char('rin')!, subtitle: 'вторая' }, { on: 'kei', back: (c) => c });
      w.putChar({ ...kei, subtitle: 'вторая' });
      assert.equal(noted(), null, 'the sheet a thing left is held by the store');
      await w.durable();
    } finally {
      await opened.close();
    }
  });
});

test('a table started on a campaign whose last action was cut tells the GM, and nobody else, once', async () => {
  const root = scratch('doing-session');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, {
    chars: [makeChar('rin', { kind: 'pc', owner: 'Мио', name: 'Рин' })],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin')] },
  });
  fs.mkdirSync(path.join(campaignDir, '.runtime'), { recursive: true });
  fs.writeFileSync(path.join(campaignDir, '.runtime', 'doing.json'), JSON.stringify([{ at: NOW, scene: 'example', files: ['characters/rin.json', 'objects/example.json'] }]));
  const told = (c: { all(event: string): unknown[][] }) => c.all('notice').map(([n]) => (n as Notice).text).filter((text) => text.includes('не дописав действие'));
  const start = () => startTable({ campaignDir, stateDir: path.join(root, 'state'), chronicle: false });

  // nobody of the GM's comes: the next start still has it to say
  let t = await start();
  const early = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
  await early.sync();
  assert.deepEqual(told(early), []);
  early.close();
  await t.close();

  t = await start();
  try {
    const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    await Promise.all([gm.sync(), mio.sync()]);
    assert.equal(told(gm).length, 1);
    assert.match(told(gm)[0], /Проверьте:\nлист «Рин»\nвещи на сцене$/);
    assert.deepEqual(told(mio), [], 'a player hears nothing of it');
    assert.equal(JSON.stringify(mio.events).includes('не дописав'), false);
    // his page loaded anew within the minute hears it again
    const again = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    await again.sync();
    assert.equal(told(again).length, 1);
    for (const c of [mio, gm, again]) c.close();
  } finally {
    await t.close();
  }

  t = await start();
  try {
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    await gm.sync();
    assert.deepEqual(told(gm), [], 'heard once, said at no later start');
    gm.close();
  } finally {
    await t.close();
  }
});

test('the line of the journal reaches its file after the sheet it tells of', async (t) => {
  const root = scratch('doing-journal');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, {
    chars: [makeChar('rin', { kind: 'pc', owner: 'Мио', name: 'Рин' })],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin')] },
  });
  // every store puts its file in place by a rename: the order of them is the order the disk saw
  const order: string[] = [];
  const rename = fs.promises.rename;
  Object.defineProperty(fs.promises, 'rename', { configurable: true, writable: true, value: (from: fs.PathLike, to: fs.PathLike) => (order.push(path.basename(String(to))), rename(from, to)) });
  syncBuiltinESMExports();
  t.after(() => {
    Object.defineProperty(fs.promises, 'rename', { configurable: true, writable: true, value: rename });
    syncBuiltinESMExports();
  });
  const table = await startTable({ campaignDir, stateDir: path.join(root, 'state'), chronicle: false });
  // the journal is written by a timer that holds no process up: this one does, until the file is there
  let tick: ReturnType<typeof setInterval> | null = null;
  try {
    const gm = await connectClient(table.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    await gm.sync();
    order.length = 0;
    const res = await gm.request('char:patch', { id: 'rin', set: { vitals: { hp: 3 } } });
    assert.equal(res.ok, true);
    await new Promise<void>((done, fail) => {
      const until = Date.now() + 8_000;
      tick = setInterval(() => {
        // named as the rename begins: the file is there a moment later
        if (order.includes('journal.json') && fs.existsSync(path.join(campaignDir, 'journal.json'))) done();
        else if (Date.now() > until) fail(new Error(`the journal was not written: ${order.join(', ')}`));
      }, 20);
    });
    assert.ok(order.includes('rin.json'), order.join(', '));
    assert.ok(order.indexOf('rin.json') < order.indexOf('journal.json'), order.join(', '));
    assert.match(fs.readFileSync(path.join(campaignDir, 'journal.json'), 'utf8'), /Рин/);
    gm.close();
  } finally {
    if (tick !== null) clearInterval(tick);
    await table.close();
    removeScratch();
  }
});
