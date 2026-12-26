// An archive back into a table: what it brings, what stays out, what refuses it, and that a refusal changes nothing.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { crc32, writeZip } from '../shared/zip.ts';
import { archiveBytes, archiveList, README_NAME } from './campaign-archive.ts';
import { restoreCampaign } from './campaign-restore.ts';
import { takeLock } from './store/lock.ts';
import { removeScratch, scratch } from './testkit.ts';

after(removeScratch);

const TOOL = fileURLToPath(new URL('../tools/campaign.mjs', import.meta.url));
const NOW = new Date(2026, 11, 24, 19, 30, 5);
const COPY = 'before-restore-2026-12-24-193005';

/** A folder of data with these files; its name is one people do give. */
function table(name: string, files: Record<string, string> = {}) {
  const root = path.join(scratch(name), 'Мой стол & ещё один');
  const put = (file: string, text: string | Uint8Array = file) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  fs.mkdirSync(root, { recursive: true });
  for (const [f, text] of Object.entries(files)) put(f, text);
  const at = { base: root, campaignDir: path.join(root, 'campaign'), scenesDir: path.join(root, 'scenes'), stateDir: path.join(root, 'state') };
  return {
    root, put, at,
    read: (file: string) => fs.readFileSync(path.join(root, file), 'utf8'),
    files: () => fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
      .map((e) => path.relative(root, path.join(e.parentPath, e.name)).replaceAll('\\', '/')).sort(),
    restore: (archive: string, o: { taken?: string[]; limits?: { entries: number; bytes: number } } = {}) =>
      restoreCampaign(archive, { ...at, taken: (id) => (o.taken ?? []).includes(id) }, fs.existsSync(at.campaignDir), { now: NOW, ...(o.limits ? { limits: o.limits } : {}) }),
  };
}

const text = (s: string) => new TextEncoder().encode(s);
/** An archive file of these names, each with its own name for a text unless told. */
function zip(files: Record<string, string>, where = scratch('restore-zip')): string {
  const at = path.join(where, 'campaign.zip');
  fs.writeFileSync(at, writeZip(Object.entries(files).map(([name, t]) => ({ name, bytes: text(t) }))));
  return at;
}

interface Raw { name: string; body: string; mode?: number; size?: number; crc?: number; deflate?: boolean }
/** An archive no honest archiver writes. */
function raw(entries: Raw[]): string {
  const [parts, heads]: [Buffer[], Buffer[]] = [[], []];
  let at = 0;
  for (const e of entries) {
    const [name, plain] = [Buffer.from(e.name), Buffer.from(e.body)];
    const data = e.deflate ? deflateRawSync(plain) : plain;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(0x800, 8);
    head.writeUInt16LE(e.deflate ? 8 : 0, 10);
    head.writeUInt32LE(e.crc ?? crc32(plain), 16);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt32LE(e.size ?? plain.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(((e.mode ?? 0) << 16) >>> 0, 38);
    head.writeUInt32LE(at, 42);
    parts.push(local, name, data);
    heads.push(head, name);
    at += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(heads);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  const file = path.join(scratch('restore-raw'), 'raw.zip');
  fs.writeFileSync(file, Buffer.concat([...parts, dir, end]));
  return file;
}

const OLD = { 'campaign/settings.json': 'old', 'campaign/players.json': 'keys', 'campaign/backups/tables/inn/1.json': 'copy', 'scenes/inn/map.json': 'old inn', 'scenes/yard/map.json': 'yard', 'state/inn.json': 'old', 'state/last.txt': 'inn', 'gm-key': 'KEY' };

test('what one table packs another takes: everything in its place, and what was there in a dated folder', async () => {
  const from = table('restore-from', { 'campaign/settings.json': 'new', 'campaign/characters/rin.json': '{}', 'campaign/chronicle/1.jsonl': '', 'campaign/players.json': 'their keys', 'campaign/scenes.json': 'order', 'campaign/scene-notes/inn.json': '{"v":1}', 'scenes/inn/map.json': 'new inn', 'scenes/inn/tokens/a.webp': 'x', 'state/inn.json': 'new' });
  const parts: Uint8Array[] = [];
  const list = await archiveList({ campaignDir: from.at.campaignDir, stateDir: from.at.stateDir, scenes: [{ id: 'inn', dir: path.join(from.root, 'scenes', 'inn') }] });
  for await (const p of archiveBytes(list)) parts.push(p);
  const archive = path.join(from.root, 'архив & копия.zip');
  fs.writeFileSync(archive, Buffer.concat(parts));

  const to = table('restore-to', OLD);
  const r = await to.restore(archive);
  assert.deepEqual([r.files, r.scenes, r.left, r.kept], [8, ['inn'], [], path.join(to.root, COPY)]);
  assert.deepEqual(to.files(), [
    `${COPY}/campaign/backups/tables/inn/1.json`, `${COPY}/campaign/players.json`, `${COPY}/campaign/settings.json`, `${COPY}/scenes/inn/map.json`, `${COPY}/state/inn.json`, `${COPY}/state/last.txt`,
    'campaign/campaign-mark.json', 'campaign/characters/rin.json', 'campaign/chronicle/1.jsonl', 'campaign/scene-notes/inn.json', 'campaign/scenes.json', 'campaign/settings.json', 'gm-key', 'scenes/inn/map.json', 'scenes/inn/tokens/a.webp', 'scenes/yard/map.json', 'state/inn.json',
  ].sort());
  assert.deepEqual([to.read('campaign/settings.json'), to.read('scenes/inn/map.json'), to.read(`${COPY}/campaign/settings.json`)], ['new', 'new inn', 'old']);

  const empty = table('restore-empty');
  assert.equal((await empty.restore(archive)).kept, null, 'nothing was there');
  assert.equal(empty.read('campaign/settings.json'), 'new');
});

test('an archive packed again, deflated and one folder deeper, still opens', async () => {
  const to = table('restore-deep');
  const again = raw([{ name: 'campaign-2026/campaign/settings.json', body: 'new'.repeat(500), deflate: true, mode: 0o100644 }, { name: '__MACOSX/campaign-2026/._x', body: '' }, { name: `campaign-2026/${README_NAME}`, body: 'x' }]);
  assert.deepEqual((await to.restore(again)).left, []);
  assert.equal(to.read('campaign/settings.json'), 'new'.repeat(500));
});

test('files of other kinds, keys and scenes of the program stay out, and are named', async () => {
  const to = table('restore-kinds');
  const r = await to.restore(zip({ 'campaign/settings.json': '1', 'campaign/run.exe': 'x', 'campaign/players.json': 'x', 'campaign/Name-Binds.json': 'x', 'campaign/Backups/x.json': 'x', 'campaign/.runtime/server.lock': 'x', 'campaign/con.json': 'x', 'campaign/up. /x.json': 'x', 'scenes/inn/scene.ts': 'x', 'scenes/inn/map.json': '1', 'scenes/example/map.json': '1', 'server/server.mjs': 'x', 'server/state/deep/x.json': 'x', 'start.cmd': 'x' }), { taken: ['example'] });
  assert.deepEqual(r.left.sort(), ['campaign/.runtime/server.lock', 'campaign/Backups/x.json', 'campaign/Name-Binds.json', 'campaign/con.json', 'campaign/players.json', 'campaign/run.exe', 'campaign/up. /x.json', 'scenes/inn/scene.ts', 'server/server.mjs', 'server/state/deep/x.json', 'start.cmd']);
  assert.deepEqual([r.scenes, r.scenesLeft], [['inn'], ['example']]);
  assert.deepEqual(to.files(), ['campaign/settings.json', 'scenes/inn/map.json']);
});

test('an archive that is not in order is refused whole, and nothing has changed', async () => {
  const to = table('restore-refused', OLD);
  const before = to.files();
  const good = { name: 'campaign/settings.json', body: 'new' };
  const cases: Array<[string, RegExp, { limits: { entries: number; bytes: number } }?]> = [
    [raw([good, { name: '../outside.json', body: 'x' }]), /недопустимое имя/],
    [raw([good, { name: 'campaign/../../outside.json', body: 'x' }]), /недопустимое имя/],
    [raw([good, { name: 'campaign\\..\\..\\outside.json', body: 'x' }]), /недопустимое имя/],
    [raw([good, { name: '/etc/outside.json', body: 'x' }]), /недопустимое имя/],
    [raw([good, { name: 'C:/outside.json', body: 'x' }]), /недопустимое имя/],
    [raw([good, { name: 'campaign/assets', body: '/etc', mode: 0o120777 }]), /ссылка/],
    [raw([good, { name: 'campaign/big.json', body: 'x'.repeat(5000), deflate: true, size: 10 }]), /больше, чем указано/],
    [raw([good, { name: 'campaign/bad.json', body: 'x', crc: 1 }]), /повреждён/],
    [zip({ 'campaign/a.json': '12345', 'campaign/b.json': '12345' }), /больше 9 байт/, { limits: { entries: 10, bytes: 9 } }],
    [zip({ 'campaign/a.json': '1', 'campaign/b.json': '1' }), /больше 1 файлов/, { limits: { entries: 1, bytes: 9 } }],
    [zip({ 'character.json': '{}' }), /не архив кампании/],
    [zip({}), /не архив кампании/],
    [to.root, /это папка/],
    [path.join(to.root, 'none.zip'), /Нет файла/],
  ];
  if (process.platform === 'win32') cases.push([zip({ 'campaign/Rin.json': '1', 'campaign/rin.json': '2' }), /дважды/]);
  for (const [archive, why, o] of cases) {
    await assert.rejects(to.restore(archive, o), why);
    assert.deepEqual(to.files(), before, String(why));
  }
  assert.ok(!fs.existsSync(path.join(to.root, '..', 'outside.json')));
  const none = table('restore-refused-empty');
  await assert.rejects(none.restore(cases[7][0]), /повреждён/);
  assert.deepEqual(fs.readdirSync(none.root), [], 'and a table that had no campaign has none');
});

test('not while a table runs on the folder', async () => {
  const to = table('restore-running', OLD);
  // the test runner's own parent stands for the server: a process that lives and is not this one
  const lock = await takeLock(to.at.campaignDir, { scene: 'inn' }, { pid: process.ppid });
  await assert.rejects(to.restore(zip({ 'campaign/settings.json': 'new' })), /запущен \(сцена «inn»\)/);
  assert.equal(to.read('campaign/settings.json'), 'old');
  lock.release();
  await to.restore(zip({ 'campaign/settings.json': 'new' }));
  assert.equal(to.read('campaign/settings.json'), 'new');
});

test('a step that fails puts back what was moved already', async () => {
  const to = table('restore-back', { ...OLD, 'file': 'in the way' });
  const before = to.files();
  // the scenes cannot come: a file stands where their folder should be
  const at = { ...to.at, scenesDir: path.join(to.root, 'file', 'scenes'), taken: () => false };
  await assert.rejects(restoreCampaign(zip({ 'campaign/settings.json': 'new', 'scenes/inn/map.json': '1' }), at, true, { now: NOW }), /осталась прежней/);
  assert.deepEqual(to.files(), before);
  assert.equal(to.read('campaign/settings.json'), 'old');
});

test('the command: an archive goes into the data folder named, the folders are said', () => {
  const to = table('restore-command', OLD);
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`campaign/characters/c${i}.json`, '{}']));
  const archive = zip({ ...many, 'campaign/settings.json': 'new', 'scenes/example-2d/map.json': '1', 'campaign/x.exe': 'x' });
  const run = (...args: string[]) => spawnSync(process.execPath, [TOOL, 'restore', ...args], { encoding: 'utf8', env: { ...process.env, VTT_LANG: 'ru' } });
  // the links given here would stop working: nobody is there to answer, so nothing changes
  const before = to.files();
  const asked = run(archive, '--data', to.root);
  assert.equal(asked.status, 1);
  assert.match(asked.stdout, /личные ссылки, выданные игрокам здесь, перестанут действовать[^]*--other-table[^]*--same-table/);
  assert.match(asked.stderr, /Ничего не изменено/);
  assert.deepEqual(to.files(), before);
  const r = run(archive, '--data', to.root, '--other-table');
  assert.deepEqual([r.status, r.stderr], [0, '']);
  assert.ok(r.stdout.includes(`Кампания восстановлена: ${to.at.campaignDir}`), r.stdout);
  assert.match(r.stdout, /before-restore-/);
  assert.match(r.stdout, /example-2d/);
  assert.match(r.stdout, /Личных ссылок игроков в архиве нет/);
  assert.match(r.stdout, /campaign\/x\.exe/);
  assert.match(r.stdout, /остались в списке: inn, yard/);
  assert.equal(to.read('campaign/settings.json'), 'new');
  assert.equal(run(archive, '--dir', to.at.campaignDir).status, 2);
  assert.equal(run(archive, '--data', to.root, '--other-table', '--same-table').status, 2);
  assert.equal(run(path.join(to.root, 'none.zip'), '--data', to.root).status, 1);
});
