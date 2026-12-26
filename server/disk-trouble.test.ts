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
import { connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

async function until(ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (ok()) return;
    await sleep(25);
  }
  assert.fail(`never came: ${what}`);
}

const noSpace = () => Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
const told = (c: TestClient) => c.all('notice').map(([n]) => n as Notice);

async function evening(name: string) {
  const root = scratch(name);
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, { chars: [makeChar('rin', { owner: 'Мио' })], table: { scene: 'example', tokens: [makeToken('t-rin', 'rin')] } });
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
    assert.equal(e.xOnDisk(), 4);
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
    // a file open at this very moment holds the folder on Windows
    await until(() => {
      try {
        fs.renameSync(e.dir, away);
        return true;
      } catch {
        return false;
      }
    }, 'a moment to move the folder');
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

/** The folder of the evening goes, and another one stands in its place. */
async function replaced(e: Awaited<ReturnType<typeof evening>>, put: () => void): Promise<void> {
  await until(() => {
    try {
      fs.renameSync(e.dir, `${e.dir}-away`);
      return true;
    } catch {
      return false;
    }
  }, 'a moment to move the folder');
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
    await until(() => {
      try {
        fs.renameSync(e.dir, `${e.dir}-away`);
        return true;
      } catch {
        return false;
      }
    }, 'a moment to move the folder');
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
    await until(() => {
      try {
        fs.renameSync(e.dir, `${e.dir}-away`);
        fs.mkdirSync(e.dir);
        return true;
      } catch {
        return false;
      }
    }, 'a moment to move the folder');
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
