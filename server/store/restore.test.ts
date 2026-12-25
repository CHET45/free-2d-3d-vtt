import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { SCHEMA } from '../../shared/migrate.ts';
import { takeLock } from './lock.ts';
import { listCopies, restoreCopy } from './restore.ts';

const ROOT = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'store-restore-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
let rooms = 0;

const tableText = (label: string) =>
  `${JSON.stringify({ v: SCHEMA.tables, scene: 'example', tokens: [{ id: 't1', char: 'rin', p: [0, 0, 0], ry: 0, hidden: false, label, vitals: null }] })}\n`;

function room() {
  const campaign = path.join(ROOT, String(++rooms), 'campaign');
  const folder = path.join(campaign, 'backups', 'tables', 'example');
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(path.join(campaign, 'tables'), { recursive: true });
  fs.writeFileSync(path.join(folder, '20261201-180000.json'), tableText('старая'));
  fs.writeFileSync(path.join(folder, '20261202-180000.start.json'), tableText('с начала вечера'));
  fs.writeFileSync(path.join(folder, '20261203-180000.corrupt.json'), '{ broken');
  const file = path.join(campaign, 'tables', 'example.json');
  fs.writeFileSync(file, tableText('сейчас'));
  return { campaign, folder, file };
}

test('the copies of a table are listed oldest first, with their time, reason and whether they read', async () => {
  const r = room();
  const list = await listCopies(r.campaign, 'tables', 'example');
  assert.deepEqual(list.map((c) => [c.name, c.at, c.reason, c.valid]), [
    ['20261201-180000.json', '2026-12-01 18:00:00', null, true],
    ['20261202-180000.start.json', '2026-12-02 18:00:00', 'start', true],
    ['20261203-180000.corrupt.json', '2026-12-03 18:00:00', 'corrupt', false],
  ]);
});

test('restore puts the newest copy that reads in place, and keeps the file it replaces as .replaced', async () => {
  const r = room();
  const done = await restoreCopy(r.campaign, 'tables', 'example');
  assert.equal(done.from, '20261202-180000.start.json');
  assert.equal(fs.readFileSync(r.file, 'utf8'), tableText('с начала вечера'));
  assert.ok(done.kept);
  assert.equal(fs.readFileSync(done.kept, 'utf8'), tableText('сейчас'));
  assert.match(path.basename(done.kept), /\.replaced\.json$/);
});

test('restore of a named copy; a copy that does not read is refused and nothing changes', async () => {
  const r = room();
  await restoreCopy(r.campaign, 'tables', 'example', '20261201-180000.json');
  assert.equal(fs.readFileSync(r.file, 'utf8'), tableText('старая'));
  await assert.rejects(restoreCopy(r.campaign, 'tables', 'example', '20261203-180000.corrupt.json'), /не читается/);
  await assert.rejects(restoreCopy(r.campaign, 'tables', 'example', 'nothing.json'), /Нет копии/);
  assert.equal(fs.readFileSync(r.file, 'utf8'), tableText('старая'));
});

test('restore is refused while another living server holds the campaign folder', async () => {
  const r = room();
  const lock = await takeLock(r.campaign, { scene: 'example', port: 3100 }, { pid: 1111 });
  await assert.rejects(restoreCopy(r.campaign, 'tables', 'example', undefined, { alive: (pid) => pid === 1111 }), /3100/);
  assert.equal(fs.readFileSync(r.file, 'utf8'), tableText('сейчас'));
  lock.release();
});

test('restore holds the lock itself: a server of another computer that beats is not written over', async () => {
  const r = room();
  const fast = { beatMs: 40, watchMs: 200 };
  const lock = await takeLock(r.campaign, { scene: 'example', port: 3100 }, { ...fast, pid: 1111, machine: 'box-b' });
  await assert.rejects(restoreCopy(r.campaign, 'tables', 'example', undefined, { ...fast, machine: 'box-a' }), /box-b/);
  assert.equal(fs.readFileSync(r.file, 'utf8'), tableText('сейчас'));
  lock.release();
  await restoreCopy(r.campaign, 'tables', 'example');
  assert.equal(fs.existsSync(path.join(r.campaign, '.runtime', 'server.lock')), false, 'and lets it go');
});

test('restore newest passes over the copies of a state the GM or the server set aside: .replaced, .outside, .pending', async () => {
  const r = room();
  fs.writeFileSync(path.join(r.folder, '20261204-180000.replaced.json'), tableText('отменённое'));
  fs.writeFileSync(path.join(r.folder, '20261204-180001.outside.json'), tableText('чужая правка'));
  fs.writeFileSync(path.join(r.folder, '20261204-180002.pending.json'), tableText('несохранённое'));
  const first = await restoreCopy(r.campaign, 'tables', 'example');
  assert.equal(first.from, '20261202-180000.start.json');
  // the file the first restore set aside is now the newest copy; a second restore does not bring it back
  const again = await restoreCopy(r.campaign, 'tables', 'example');
  assert.equal(again.from, '20261202-180000.start.json');
  assert.equal(fs.readFileSync(r.file, 'utf8'), tableText('с начала вечера'));
});

test('the fallback copy of a broken file is never one the GM or the server set aside', async () => {
  const { openBackups } = await import('./backups.ts');
  const r = room();
  fs.writeFileSync(path.join(r.folder, '20261204-180000.replaced.json'), tableText('отменённое'));
  fs.writeFileSync(path.join(r.folder, '20261204-180001.outside.json'), tableText('чужая правка'));
  const backups = openBackups(path.join(r.campaign, 'backups'), Date.now);
  const found = await backups.newestValid('tables', 'example', (bytes) => {
    try {
      return { ok: true as const, value: JSON.parse(Buffer.from(bytes).toString('utf8')).tokens[0].label as string, warnings: [] };
    } catch {
      return { ok: false as const, issues: [] };
    }
  });
  assert.equal(found?.value, 'с начала вечера');
});
