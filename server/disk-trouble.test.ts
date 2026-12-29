// The disk of the GM's computer in the middle of an evening: it is full, or the folder of the campaign is not there any
// more (a drive pulled out, a folder moved). What the GM's page says, what stays on the table, what comes back.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Notice } from '../shared/protocol.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { refusesWrites } from './store/atomic.ts';
import { connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, pngBytes, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

// the looks and tries of the table keep no process awake, and Node 22 cancels a test once nothing does
const awake = setInterval(() => {}, 1_000);
after(() => {
  clearInterval(awake);
  removeScratch();
});

async function until(ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (ok()) return;
    await sleep(25);
  }
  assert.fail(`never came: ${what}`);
}

/**
 * Moves the campaign to `<dir>-away`; `then` runs before anything else can. A file open at this very moment holds the folder
 * on Windows, and the table looks into it all the time: tried often, and not in step with its looks.
 */
async function moveAway(dir: string, then: () => void = () => {}): Promise<void> {
  for (const end = performance.now() + 30_000; ;) {
    try {
      fs.renameSync(dir, `${dir}-away`);
      break;
    } catch (e) {
      if (performance.now() > end) throw e;
    }
    await sleep(3);
  }
  then();
}

const noSpace = () => Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
const told = (c: TestClient) => c.all('notice').map(([n]) => n as Notice);

async function evening(name: string, files: Record<string, object> = {}) {
  const root = scratch(name);
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, { chars: [makeChar('rin', { owner: 'Мио' })], table: { scene: 'example', tokens: [makeToken('t-rin', 'rin')] } });
  for (const [rel, value] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), JSON.stringify(value));
  }
  const clock = fakeClock();
  const table = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), clock: clock.now, pollMs: 25 });
  const join = () => connectClient(table.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  const gm = await join();
  const mio = await connectClient(table.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
  const move = async (x: number) => assert.ok((await mio.request('token:move', { id: 't-rin', p: [x, 0, 0], ry: 0, final: true })).ok);
  const xOnDisk = () => (JSON.parse(fs.readFileSync(path.join(dir, 'tables', 'example.json'), 'utf8')) as { tokens: Array<{ p: number[] }> }).tokens[0]?.p[0];
  /** Longer than a file may be in use without a word; the server's own tries go by the real time, one in two seconds. */
  const wait = async (ok: () => boolean, what: string) => {
    await until(() => (clock.advance(1_000), ok()), what);
  };
  return { dir, clock, table, gm, mio, join, move, xOnDisk, wait, async done() { gm.close(); mio.close(); await table.close(); } };
}

test('a full disk: the GM’s page says so aloud, what to do and when it is over; the players hear nothing', async (t) => {
  const e = await evening('full-disk');
  try {
    const real = fsp.open;
    const full = t.mock.method(fsp, 'open', ((file, flags, mode) => (flags === 'wx' ? Promise.reject(noSpace()) : real(file, flags, mode))) as typeof fsp.open);
    syncBuiltinESMExports();
    try {
      await e.move(3);
      await e.wait(() => told(e.gm).length > 0, 'the word to the GM');
      const [n] = told(e.gm);
      assert.equal(n.level, 'error');
      assert.match(n.text, /нет места на диске\. Освободите место/);
      assert.match(n.text, /не останавливайте стол/);
      // the page opened meanwhile is told too, and the table plays on
      const late = await e.join();
      await late.sync();
      assert.deepEqual(told(late).map((x) => x.text), [n.text]);
      late.close();
      await e.move(4);
    } finally {
      full.mock.restore();
      syncBuiltinESMExports();
    }
    await e.wait(() => told(e.gm).length > 1, 'the end of it');
    // the write that was on its way may have had the place before
    await e.wait(() => e.xOnDisk() === 4, 'the last place on the disk');
    const words = told(e.gm);
    assert.equal(words.length, 2, words.map((x) => x.text).join('\n'));
    assert.equal(words[1].level, 'info');
    assert.match(words[1].text, /снова сохраняется/);
    assert.deepEqual(told(e.mio), []);
  } finally {
    await e.done();
  }
});

test('the folder of the campaign gone while the table runs: nobody leaves the table, no empty folder takes its place, and it goes on when the folder is back', async () => {
  const e = await evening('folder-gone');
  const away = `${e.dir}-away`;
  try {
    await moveAway(e.dir);
    await e.move(3);
    await e.wait(() => told(e.gm).length > 0, 'the word to the GM');
    assert.match(told(e.gm)[0].text, /папки кампании нет на прежнем месте\. Подключите/);
    assert.equal(fs.existsSync(e.dir), false);
    const late = await e.join();
    assert.deepEqual(late.snapshot.table.chars.map((c) => c.id), ['rin']);
    late.close();
    fs.renameSync(away, e.dir);
    await e.wait(() => told(e.gm).length > 1, 'the end of it');
    assert.equal(e.xOnDisk(), 3);
    await e.gm.sync();
    assert.deepEqual(e.gm.all('problems').at(-1), [[]]);
  } finally {
    await e.done();
  }
});

test('the folder gone while nobody changes a thing: the GM hears of it by itself, no portrait is forgotten, and it ends with the folder', async () => {
  const e = await evening('gone-quiet');
  const picture = `${'ab'.repeat(10)}.png`;
  const fetched = async () => (await fetch(`${e.table.url}/media/${picture}`)).status;
  try {
    fs.mkdirSync(path.join(e.dir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(e.dir, 'assets', picture), 'a portrait');
    assert.equal(await fetched(), 200);
    // the table adds the hit points of the figurine to its file by itself: with that still to be written, it is the file that is told of
    await until(() => fs.readFileSync(path.join(e.dir, 'tables', 'example.json'), 'utf8').includes('"hpMax"'), 'the first write of the table');
    const listed = path.join(e.dir, 'assets', 'index.json');
    await until(() => fs.existsSync(listed) && fs.readFileSync(listed, 'utf8').includes(picture), 'the picture in the list');
    await moveAway(e.dir);
    assert.notEqual(await fetched(), 200);
    await e.wait(() => told(e.gm).length > 0, 'the word to the GM');
    assert.equal(told(e.gm)[0].level, 'error');
    assert.match(told(e.gm)[0].text, /папки кампании нет на прежнем месте\. Подключите/);
    const late = await e.join();
    assert.deepEqual(late.snapshot.problems.map((p) => [p.file, p.kind, p.level, p.actions]), [['', 'busy', 'error', []]]);
    late.close();
    assert.deepEqual(told(e.mio), []);
    fs.renameSync(`${e.dir}-away`, e.dir);
    await e.wait(() => told(e.gm).length > 1, 'the end of it');
    assert.match(told(e.gm)[1].text, /снова сохраняется/);
    await e.gm.sync();
    assert.deepEqual(e.gm.all('problems').at(-1), [[]]);
    assert.equal(await fetched(), 200);
    await sleep(600);
    const index = JSON.parse(fs.readFileSync(path.join(e.dir, 'assets', 'index.json'), 'utf8')) as { items: object };
    assert.deepEqual(Object.keys(index.items), [picture]);
    assert.equal(told(e.gm).length, 2);
  } finally {
    await e.done();
  }
});

test('while the folder is away a picture and the start of a session are refused with the reason, and go through once it is back', async () => {
  const e = await evening('gone-asked');
  const dot = pngBytes(3, 3);
  const send = async () => {
    const t = await e.mio.request('asset:ticket', { kind: 'image', bytes: dot.length });
    assert.ok(t.ok);
    const res = await fetch(`${e.table.url}/upload`, { method: 'POST', headers: { 'X-Ticket': t.ticket }, body: dot });
    return { status: res.status, ...await res.json() as { ok: boolean; code?: string } };
  };
  const control = (action: 'start' | 'stop', rev: number) => e.gm.request('session:control', { action, rev });
  const rev = () => (e.gm.all('session:state').at(-1)?.[0] as { rev: number } | undefined)?.rev ?? e.gm.snapshot.playSession!.rev;
  try {
    await moveAway(e.dir);
    const sent = await send();
    assert.deepEqual([sent.status, sent.code], [503, 'gone']);
    const refused = await control('start', rev());
    assert.match(refused.ok ? '' : refused.msg ?? '', /папки кампании нет на прежнем месте\. Подключите её диск/);
    fs.renameSync(`${e.dir}-away`, e.dir);
    assert.equal((await send()).ok, true);
    const started = await control('start', rev());
    assert.ok(started.ok, JSON.stringify(started));
    assert.ok((await control('stop', rev())).ok);
    // the state of the session lies in a file now: with the folder it is gone, not changed by somebody
    await moveAway(e.dir);
    const again = await control('start', rev());
    assert.match(again.ok ? '' : again.msg ?? '', /папки кампании нет на прежнем месте/);
    fs.renameSync(`${e.dir}-away`, e.dir);
  } finally {
    await e.done();
  }
});

test('a folder that was away for a moment is no news', async () => {
  const e = await evening('blink');
  try {
    await moveAway(e.dir);
    await sleep(1_300);
    e.clock.advance(5_000);
    fs.renameSync(`${e.dir}-away`, e.dir);
    await sleep(300);
    e.clock.advance(60_000);
    await sleep(1_300);
    assert.deepEqual(told(e.gm), []);
    assert.deepEqual(e.gm.all('problems').flat(2), []);
  } finally {
    await e.done();
  }
});

/** The folder of the evening goes, and another one stands in its place. */
async function replaced(e: Awaited<ReturnType<typeof evening>>, put: () => void): Promise<void> {
  await moveAway(e.dir);
  await e.move(5);
  await e.wait(() => told(e.gm).length > 0, 'the word to the GM');
  put();
}
const nameOnDisk = (dir: string, id = 'rin') => {
  try {
    return (JSON.parse(fs.readFileSync(path.join(dir, 'characters', `${id}.json`), 'utf8')) as { name: string }).name;
  } catch {
    return null;
  }
};
const names = async (e: Awaited<ReturnType<typeof evening>>) => {
  const c = await e.join();
  const out = c.snapshot.table.chars.map((x) => x.name).sort();
  c.close();
  return out;
};
const copiesOf = (dir: string, id: string) => {
  try {
    return fs.readdirSync(path.join(dir, 'backups', 'characters', id));
  } catch {
    return [];
  }
};

test('an old copy in place of the folder: the evening is newer than every file of it, and what lay there is kept', async () => {
  const e = await evening('old-copy');
  const old = `${e.dir}-old`;
  try {
    writeCampaign(e.dir, { chars: [makeChar('ogre', { name: 'Огр' })] });
    await e.wait(() => e.gm.all('notice').some(([n]) => /Огр/.test((n as Notice).text)), 'the ogre');
    fs.cpSync(e.dir, old, { recursive: true });
    fs.rmSync(path.join(old, '.runtime'), { recursive: true, force: true });
    assert.ok((await e.gm.request('char:patch', { id: 'rin', set: { name: 'Рин вечером' } })).ok);
    assert.ok((await e.gm.request('char:delete', { id: 'ogre' })).ok);
    await e.wait(() => nameOnDisk(e.dir) === 'Рин вечером' && nameOnDisk(e.dir, 'ogre') === null, 'the evening written');
    const before = told(e.gm).length;
    await moveAway(e.dir);
    await e.move(5);
    await e.wait(() => told(e.gm).length > before, 'the word to the GM');
    fs.cpSync(old, e.dir, { recursive: true });
    await e.wait(() => told(e.gm).length > before + 1, 'the end of it');
    await e.wait(() => nameOnDisk(e.dir) === 'Рин вечером' && nameOnDisk(e.dir, 'ogre') === null && e.xOnDisk() === 5, 'the evening in the folder');
    assert.deepEqual(await names(e), ['Рин вечером']);
    assert.ok(copiesOf(e.dir, 'rin').some((f) => f.includes('outside')), 'the file of the old copy is kept');
    assert.ok(copiesOf(e.dir, 'ogre').length > 0);
    // a file the copying brings a little later is as old as the others
    fs.copyFileSync(path.join(old, 'characters', 'rin.json'), path.join(e.dir, 'characters', 'rin.json'));
    await sleep(300);
    await e.wait(() => nameOnDisk(e.dir) === 'Рин вечером', 'the evening again');
    assert.deepEqual(await names(e), ['Рин вечером']);
    const words = told(e.gm).slice(before + 1).map((n) => n.text);
    assert.equal(words.length, 1, words.join('\n'));
    assert.match(words[0], /другая копия/);
    assert.doesNotMatch(words[0], /всё накопленное/);
  } finally {
    await e.done();
  }
});

const rename = (file: string, name: string) => fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')) as object, name }, null, 2));

test('a file edited by hand while the folder was away: the table goes over it and names it to the GM, once', async () => {
  const e = await evening('hand-away');
  try {
    await replaced(e, () => {
      rename(path.join(`${e.dir}-away`, 'characters', 'rin.json'), 'Рин руками');
      const table = path.join(`${e.dir}-away`, 'tables', 'example.json');
      fs.writeFileSync(table, fs.readFileSync(table, 'utf8').replace(/\n$/, '\n\n'));
      fs.renameSync(`${e.dir}-away`, e.dir);
    });
    const about = () => told(e.gm).filter((n) => /перезаписан/.test(n.text));
    await e.wait(() => about().length > 0, 'the word of the files');
    assert.equal(about()[0].level, 'warn');
    assert.match(about()[0].text, /characters\/rin\.json/);
    assert.match(about()[0].text, /tables\/example\.json/);
    assert.match(about()[0].text, /backups/);
    assert.match(about()[0].text, /\.outside\.json/);
    assert.equal(nameOnDisk(e.dir), 'Персонаж rin');
    const kept = copiesOf(e.dir, 'rin').filter((f) => f.endsWith('.outside.json'));
    assert.equal(kept.length, 1);
    assert.match(fs.readFileSync(path.join(e.dir, 'backups', 'characters', 'rin', kept[0]), 'utf8'), /Рин руками/);
    await sleep(3_500);
    assert.equal(about().length, 1);
  } finally {
    await e.done();
  }
});

test('the marks on a map, the walls, the fog, the objects and the browsers of the names edited by hand meanwhile are named as well', async () => {
  const scene = 'example';
  const files: Record<string, [kept: string, value: object]> = {
    'sketches/example.json': ['sketches/example', { v: 1, scene, lines: [] }],
    'walls/example.json': ['walls/example', { v: 1, scene, w: 1, h: 1, cols: 1, rows: 1, open: [], seen: {} }],
    'masks/example.json': ['masks/example', { v: 1, scene, base: 'open', actions: [] }],
    'objects/example.json': ['objects/example', { v: 1, scene, block: true, seq: 0, objects: [], undo: [], redo: [] }],
    'name-binds.json': ['players/name-binds', { v: 1, names: [] }],
  };
  const e = await evening('hand-others', Object.fromEntries(Object.entries(files).map(([rel, [, value]]) => [rel, value])));
  try {
    await replaced(e, () => {
      for (const rel of Object.keys(files)) fs.appendFileSync(path.join(`${e.dir}-away`, rel), '\n\n');
      fs.renameSync(`${e.dir}-away`, e.dir);
    });
    const words = () => told(e.gm).filter((n) => /перезаписан/.test(n.text)).map((n) => n.text).join('\n');
    await e.wait(() => words() !== '', 'the word of the files');
    for (const [rel, [kept]] of Object.entries(files)) {
      assert.ok(words().includes(rel), `${rel}: ${words()}`);
      assert.ok(fs.readdirSync(path.join(e.dir, 'backups', kept)).some((f) => f.endsWith('.outside.json')), rel);
    }
  } finally {
    await e.done();
  }
});

test('a file edited by hand in another copy of the folder in its first minute is named too, and the GM is asked to wait', async () => {
  const e = await evening('hand-other');
  const old = `${e.dir}-old`;
  try {
    fs.cpSync(e.dir, old, { recursive: true });
    fs.rmSync(path.join(old, '.runtime'), { recursive: true, force: true });
    assert.ok((await e.gm.request('char:patch', { id: 'rin', set: { name: 'Рин вечером' } })).ok);
    await e.wait(() => nameOnDisk(e.dir) === 'Рин вечером', 'the evening written');
    await replaced(e, () => fs.cpSync(old, e.dir, { recursive: true }));
    await e.wait(() => nameOnDisk(e.dir) === 'Рин вечером' && told(e.gm).some((n) => /другая копия/.test(n.text)), 'the evening in the other copy');
    assert.match(told(e.gm).find((n) => /другая копия/.test(n.text))!.text, /две минуты не правьте/);
    const about = () => told(e.gm).filter((n) => /перезаписан/.test(n.text));
    assert.deepEqual(about(), [], 'the files of the old copy are told of in one word');
    rename(path.join(e.dir, 'characters', 'rin.json'), 'Рин руками');
    await e.wait(() => about().length > 0, 'the word of the file');
    assert.match(about()[0].text, /characters\/rin\.json/);
    assert.equal(nameOnDisk(e.dir), 'Рин вечером');
  } finally {
    await e.done();
  }
});

test('an empty folder in place of the campaign is not the campaign: nobody leaves the table, nothing is written there', async () => {
  const e = await evening('empty-folder');
  try {
    await replaced(e, () => fs.mkdirSync(e.dir));
    await sleep(400);
    e.clock.advance(30_000);
    await sleep(200);
    assert.deepEqual(await names(e), ['Персонаж rin']);
    assert.deepEqual(told(e.gm).map((n) => n.level), ['error']);
    assert.deepEqual(fs.readdirSync(e.dir), []);
    assert.match(String(refusesWrites(e.dir)), /папки кампании нет на прежнем месте/);
    fs.rmdirSync(e.dir);
    fs.renameSync(`${e.dir}-away`, e.dir);
    await e.wait(() => told(e.gm).length > 1, 'the end of it');
    assert.match(told(e.gm)[1].text, /снова сохраняется/);
    assert.equal(e.xOnDisk(), 5);
    assert.deepEqual(await names(e), ['Персонаж rin']);
  } finally {
    await e.done();
  }
});

test('a drive swapped for an empty folder between two looks takes nobody off the table either', async () => {
  const e = await evening('empty-at-once');
  try {
    await moveAway(e.dir, () => fs.mkdirSync(e.dir));
    await sleep(400);
    assert.deepEqual(await names(e), ['Персонаж rin']);
    fs.rmdirSync(e.dir);
    fs.renameSync(`${e.dir}-away`, e.dir);
    await sleep(200);
    assert.deepEqual(await names(e), ['Персонаж rin']);
  } finally {
    await e.done();
  }
});

test('one file that takes no write is named to whoever asks before the table leaves its scene', async (t) => {
  const e = await evening('one-file');
  const file = path.join(e.dir, 'tables', 'example.json');
  const real = fsp.rename;
  try {
    assert.equal(await e.table.table.stuck(), null);
    const held = t.mock.method(fsp, 'rename', ((from, to) => (to === file ? Promise.reject(Object.assign(new Error('EPERM'), { code: 'EPERM' })) : real(from, to))) as typeof fsp.rename);
    syncBuiltinESMExports();
    try {
      await e.move(5);
      assert.equal(refusesWrites(e.dir), null);
      assert.equal(await e.table.table.stuck(), 'tables/example.json');
    } finally {
      held.mock.restore();
      syncBuiltinESMExports();
    }
    assert.equal(await e.table.table.stuck(), null);
    assert.equal(e.xOnDisk(), 5);
  } finally {
    await e.done();
  }
});

test('a table that ends on a full disk knows that its last changes are written nowhere', async (t) => {
  const e = await evening('full-end');
  const real = fsp.open;
  const mocks = [
    t.mock.method(fsp, 'open', ((file, flags, mode) => (flags === 'wx' ? Promise.reject(noSpace()) : real(file, flags, mode))) as typeof fsp.open),
    t.mock.method(fs, 'writeFileSync', () => { throw noSpace(); }),
  ];
  syncBuiltinESMExports();
  try {
    assert.equal(refusesWrites(e.dir), 'нет места на диске');
    await e.move(3);
    await e.done();
    assert.equal(e.table.table.unsaved(), true);
  } finally {
    for (const m of mocks) m.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(refusesWrites(e.dir), null);
  assert.deepEqual(fs.readdirSync(path.join(e.dir, '.runtime', 'tmp')), []);
  // the last words of the process, by then with room again
  e.table.table.closeSync();
  assert.equal(e.table.table.unsaved(), false);
  assert.equal(e.xOnDisk(), 3);
});
