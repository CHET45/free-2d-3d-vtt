// An archive opened from the page: checked beside the table that plays on, put in its place at the next start, and never half
// of one campaign and half of the other, wherever a kill comes.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { OpenArchive } from '../shared/protocol.ts';
import { writeZip } from '../shared/zip.ts';
import { finishMoves, Halted, listFile, move, whyStuck } from './campaign-moves.ts';
import { openOpener } from './campaign-open.ts';
import type { OpenerOptions } from './campaign-open.ts';
import { checkArchive, lookArchive, openWaiting, restoreCampaign } from './campaign-restore.ts';
import { takeLock } from './store/lock.ts';
import { removeScratch, scratch } from './testkit.ts';

after(removeScratch);

const OLD = { 'campaign/settings.json': 'old', 'campaign/characters/rin.json': 'old', 'state/inn.json': 'old', 'scenes/inn/map.json': 'old', 'scenes/yard/map.json': 'old' };
const FRESH = { 'campaign/settings.json': 'new', 'campaign/characters/mio.json': 'new', 'server/state/inn.json': 'new', 'scenes/inn/map.json': 'new', 'scenes/inn/meta.json': '{"title":"Трактир"}', 'scenes/port/map.json': 'new' };
/** The files of either campaign as the folder has them. */
const NEW_FILES = ['campaign/characters/mio.json', 'campaign/settings.json', 'scenes/inn/map.json', 'scenes/inn/meta.json', 'scenes/port/map.json', 'scenes/yard/map.json', 'state/inn.json'];
const OLD_FILES = Object.keys(OLD).sort();
/** A lock is watched for 15 s in life. */
const PROBE = { beatMs: 20, watchMs: 60, alive: () => false };

const zip = (files: Record<string, string>) => writeZip(Object.entries(files).map(([name, t]) => ({ name, bytes: new TextEncoder().encode(t) })));

function table(name: string, files: Record<string, string> = OLD, over: Partial<OpenerOptions> = {}, most?: number) {
  const base = scratch(name);
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(base, f)), { recursive: true });
    fs.writeFileSync(path.join(base, f), text);
  }
  const to = { base, campaignDir: path.join(base, 'campaign'), scenesDir: path.join(base, 'scenes'), stateDir: path.join(base, 'state'), taken: () => false };
  const log: string[] = [];
  const o = { ...to, restarts: true, leaving: () => null, restart: async () => null, log: (l: string) => void log.push(l), ...over };
  const opener = openOpener(o, most === undefined ? {} : { most });
  const ask = async (method: string, what = '', body: Uint8Array | null = null, headers: Record<string, string> = {}) => {
    const req = Object.assign(Readable.from(body ? [Buffer.from(body)] : []), { method, headers: { ...(body ? { 'content-length': String(body.length) } : {}), ...headers }, complete: true });
    const answer = await opener.handle(req as unknown as IncomingMessage, what);
    return { code: answer?.code ?? 404, body: (answer?.body ?? {}) as unknown as OpenArchive & { error?: string } };
  };
  /** What is there, but for the server's own folders and what is kept of the campaign before. */
  const list = (apart = false) => fs.readdirSync(base, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => path.relative(base, path.join(e.parentPath, e.name)).replaceAll('\\', '/')).filter((f) => !f.includes('.runtime/') && (apart || !f.startsWith('.restoring/')) && !f.startsWith('before-restore-')).sort();
  const texts = () => [...new Set(list().filter((f) => !f.includes('yard') && !f.endsWith('meta.json')).map((f) => fs.readFileSync(path.join(base, f), 'utf8')))];
  return { base, to, log, ask, list, texts, copies: () => fs.readdirSync(base).filter((f) => f.startsWith('before-restore-')) };
}

test('an archive is checked beside the campaign, said before the word, and opened at the next start', async () => {
  const t = table('open-whole');
  assert.deepEqual((await t.ask('GET')).body, { look: null, go: false, restarts: true });
  const { code, body } = await t.ask('POST', '', zip({ ...FRESH, 'campaign/x.exe': 'x' }), { 'x-file-name': encodeURIComponent('Моя игра.zip') });
  assert.equal(code, 200, JSON.stringify(body));
  assert.match(body.look?.id ?? '', /^[0-9a-f-]{36}$/);
  assert.deepEqual(body.look && { ...body.look, bytes: 0, id: '' }, {
    id: '', name: 'Моя игра.zip', files: 6, bytes: 0, chars: 1, scenes: ['Трактир', 'port'], scenesLeft: [], scenesStay: ['yard'], left: 1, leftSome: ['campaign/x.exe'],
    sameTable: false, privateLeft: 0, linksEnd: false, whose: 'unmarked',
  });
  assert.deepEqual([t.list(), t.texts()], [OLD_FILES, ['old']], 'the campaign is not touched');
  assert.equal(fs.existsSync(path.join(t.base, '.restoring', 'upload.zip')), false, 'the archive itself is not kept beside what was unpacked');
  assert.equal(await openWaiting(t.to), null, 'nothing opens without the word');
  assert.equal((await t.ask('POST', 'restart')).code, 409);
  assert.equal((await t.ask('POST', 'yes')).body.go, true);
  assert.equal((await t.ask('POST', 'restart')).code, 200);
  const r = await openWaiting(t.to);
  assert.deepEqual([t.list(), t.texts()], [NEW_FILES, ['new']]);
  assert.equal(fs.readFileSync(path.join(r!.kept!, 'campaign', 'characters', 'rin.json'), 'utf8'), 'old');
  assert.equal(await openWaiting(t.to), null, 'once');
  // no server starts on it: the campaign before comes back whole
  fs.writeFileSync(path.join(t.base, 'state', 'last.txt'), 'inn');
  await r!.back();
  assert.deepEqual([t.list(true), t.texts(), t.copies()], [OLD_FILES, ['old'], []]);
});

test('a word taken back, another archive and one that is not in order leave nothing behind', async () => {
  const t = table('open-refused', OLD, {}, 5_000);
  const refused = async (body: Uint8Array, headers: Record<string, string> = {}) => {
    const r = await t.ask('POST', '', body, headers);
    assert.ok(r.code >= 400, String(r.code));
    assert.deepEqual([t.list(true), t.texts()], [OLD_FILES, ['old']]);
    return r.body.error ?? '';
  };
  const whole = zip(FRESH);
  assert.match(await refused(new TextEncoder().encode('not an archive')), /Архив не принят/);
  assert.match(await refused(whole.subarray(0, whole.length - 30)), /Архив не принят/);
  const bent = Buffer.from(whole);
  bent[bent.indexOf('new')] ^= 1;
  assert.match(await refused(bent), /повреждён/);
  assert.match(await refused(zip({ 'holiday/photo.png': 'x' })), /Это не архив кампании/);
  assert.match(await refused(zip({ 'campaign/tables/inn.json': '{"v":99}' })), /более новой версии/);
  assert.match(await refused(new Uint8Array(6_000)), /больше/);
  assert.match(await refused(whole, { 'content-length': String(whole.length + 1) }), /не целиком/);
  await t.ask('POST', '', whole);
  await t.ask('POST', 'yes');
  assert.deepEqual((await t.ask('POST', 'no')).body, { look: null, go: false, restarts: true });
  assert.deepEqual(t.list(true), OLD_FILES);
  assert.equal((await t.ask('POST', 'yes')).code, 409);
  assert.equal(await openWaiting(t.to), null);
  assert.equal((await t.ask('POST', 'anything')).code, 404);
});

test('a scene of the archive named in other letters is told as the disk has it: one folder or two', async (run) => {
  const t = table('open-letters');
  const loud = path.join(t.base, 'scenes', 'YARD');
  const one = fs.existsSync(loud);
  try {
    fs.mkdirSync(loud);
    fs.rmdirSync(loud);
  } catch {
    // tools/like-linux.mjs answers as another disk would, and this one still has a single place for both names
    if (!one) return run.skip('the disk takes both names for one');
  }
  const { look } = (await t.ask('POST', '', zip({ 'campaign/settings.json': 'new', 'scenes/Yard/map.json': '{}' }))).body;
  assert.deepEqual(look?.scenesStay, one ? ['inn'] : ['inn', 'yard']);
  await t.ask('POST', 'yes');
  const done = await openWaiting(t.to);
  assert.deepEqual(done?.scenesStay, look?.scenesStay);
  assert.deepEqual(fs.readdirSync(path.join(t.base, 'scenes')).sort(), one ? ['Yard', 'inn'] : ['Yard', 'inn', 'yard']);
});

test('another archive takes the place of the one that waits only when it is in order itself', async () => {
  const t = table('open-second', OLD, {}, 5_000);
  const one = (await t.ask('POST', '', zip(FRESH), { 'x-file-name': 'one.zip' })).body.look!;
  await t.ask('POST', 'yes');
  for (const body of [new TextEncoder().encode('not an archive'), zip({ 'holiday/photo.png': 'x' }), new Uint8Array(6_000)]) {
    assert.ok((await t.ask('POST', '', body)).code >= 400);
    const now = (await t.ask('GET')).body;
    assert.deepEqual([now.look, now.go], [one, true], 'the first one and the word for it stay');
    assert.deepEqual(fs.readdirSync(path.join(t.base, '.restoring')).filter((f) => f !== '.runtime').sort(), ['new', 'ready.json']);
  }
  const two = (await t.ask('POST', '', zip({ 'campaign/settings.json': 'second' }), { 'x-file-name': 'two.zip' })).body;
  assert.deepEqual([two.look?.name, two.go, two.look?.scenes, two.look?.scenesStay], ['two.zip', false, [], ['inn', 'yard']], 'the word was for the first');
  // the page that still shows the first does not open the second
  const old = await t.ask('POST', 'yes', null, { 'x-archive': one.id });
  assert.deepEqual([old.code, (await t.ask('GET')).body.go], [409, false]);
  assert.match(old.body.error ?? '', /другой архив/);
  assert.equal((await t.ask('POST', 'yes', null, { 'x-archive': two.look!.id })).body.go, true);
  await openWaiting(t.to);
  assert.equal(fs.readFileSync(path.join(t.base, 'campaign', 'settings.json'), 'utf8'), 'second');
  assert.equal(fs.existsSync(path.join(t.base, '.restoring')), false);
});

test('a campaign folder a program made between two renames goes aside, and the new campaign takes its place', async () => {
  const t = table('open-meanwhile');
  await t.ask('POST', '', zip(FRESH));
  await t.ask('POST', 'yes');
  const made = path.join(t.base, 'campaign');
  // killed while there is no campaign
  await assert.rejects(openWaiting(t.to, { halt: () => { if (!fs.existsSync(made)) throw new Halted(); } }), Halted);
  fs.mkdirSync(path.join(made, 'backups'), { recursive: true });
  fs.writeFileSync(path.join(made, 'backups', 'x.json'), 'meanwhile');
  const { kept } = (await finishMoves(t.base, {}, PROBE))!;
  assert.deepEqual([t.list(), t.texts()], [NEW_FILES, ['new']]);
  assert.equal(fs.readFileSync(path.join(kept!, 'made-meanwhile', 'campaign', 'backups', 'x.json'), 'utf8'), 'meanwhile');
  assert.equal(fs.readFileSync(path.join(kept!, 'campaign', 'settings.json'), 'utf8'), 'old');
});

test('a change broken off is not ended under a table that runs, here or on another computer', async () => {
  const t = table('open-under', { 'campaign/settings.json': 'old', '.restoring/new/campaign/settings.json': 'new' });
  fs.writeFileSync(listFile(t.base), JSON.stringify({ steps: [['campaign', 'before-restore-x/campaign'], ['.restoring/new/campaign', 'campaign']], copy: 'before-restore-x' }));
  const text = () => fs.readFileSync(path.join(t.base, 'campaign', 'settings.json'), 'utf8');
  const beat = { beatMs: 20, watchMs: 400 };
  for (const [who, words] of [[{ pid: 999_999 }, /не закончен.*сцена «inn».*Ctrl\+C/], [{ pid: 999_999, machine: 'other' }, /уже открыта другим сервером \(компьютер other/]] as const) {
    const lock = await takeLock(t.to.campaignDir, { scene: 'inn' }, { ...beat, ...who });
    await assert.rejects(finishMoves(t.base, {}, { ...beat, alive: () => true }), words);
    assert.deepEqual([text(), fs.existsSync(listFile(t.base)), t.copies()], ['old', true, []]);
    lock.release();
  }
  // the start of the table says it too, and starts nothing
  const lock = await takeLock(t.to.campaignDir, { scene: 'inn' });
  const files = t.list(true);
  const run = await start(t.base);
  lock.release();
  assert.match(run.out, /прошлый раз не закончен, а на этой папке сейчас работает стол/);
  assert.deepEqual([run.code, t.list(true), text()], [1, files, 'old']);
  assert.ok(await finishMoves(t.base));
  assert.equal(text(), 'new');
});

/** `tools/run.mjs` on this folder up to its end, `load`: a module it reads first. */
const start = (base: string, load?: string) => new Promise<{ code: number | null; out: string }>((resolve) => {
  const kid = spawn(process.execPath, [...(load ? ['--import', pathToFileURL(load).href] : []), fileURLToPath(new URL('../tools/run.mjs', import.meta.url)), '--data', base, '--host', '127.0.0.1', '--no-open'], { env: { ...process.env, VTT_LANG: 'ru' } });
  let out = '';
  for (const s of [kid.stdout, kid.stderr]) s.on('data', (d) => { out += d; });
  kid.once('exit', (code) => resolve({ code, out }));
});

test('a change that sticks half way starts no table on half a campaign: the window says what to do, and the next start ends it', async () => {
  const t = table('open-stuck');
  await t.ask('POST', '', zip(FRESH));
  await t.ask('POST', 'yes');
  // the new campaign cannot take its place, and the old one cannot go back to it
  const load = path.join(scratch('open-stuck-load'), 'stuck.mjs');
  fs.writeFileSync(load, `import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
const { rename } = fs;
fs.rename = async (from, to) => {
  if (String(to) === ${JSON.stringify(t.to.campaignDir)}) throw Object.assign(new Error('busy'), { code: 'EPERM' });
  return rename(from, to);
};
syncBuiltinESMExports();
`);
  const run = await start(t.base, load);
  assert.equal(run.code, 1, run.out);
  assert.match(run.out, /Перенос кампании не закончен, файлы целы.*запустите стол/s);
  assert.doesNotMatch(run.out, /запущена|осталась прежней/);
  assert.ok(fs.existsSync(listFile(t.base)));
  assert.equal(fs.existsSync(t.to.campaignDir), false, 'no new one was made in the empty place');
  assert.ok((await finishMoves(t.base))?.kept);
  assert.equal(fs.readFileSync(path.join(t.to.campaignDir, 'settings.json'), 'utf8'), 'new');
  assert.deepEqual(NEW_FILES.filter((f) => !fs.existsSync(path.join(t.base, f))), []);
});

test('an archive that waits is there still when the disk does not give the next one its place', async () => {
  const t = table('open-second');
  await t.ask('POST', '', zip(FRESH), { 'x-file-name': 'first.zip' });
  const busy = () => Promise.reject(Object.assign(new Error('busy'), { code: 'EPERM' }));
  for (const stuck of ['new', 'next']) {
    fs.writeFileSync(path.join(t.base, '.restoring', 'upload.zip'), zip({ ...FRESH, 'campaign/characters/two.json': 'new' }));
    await assert.rejects(checkArchive(t.to, 'second.zip', undefined, (from, to) => (path.basename(from) === stuck ? busy() : move(from, to))), /busy/);
    const look = (await lookArchive(t.to))?.look;
    assert.deepEqual([look?.name, look?.chars], ['first.zip', 1], stuck);
    assert.deepEqual(fs.readdirSync(path.join(t.base, '.restoring')).sort(), ['new', 'ready.json'], stuck);
  }
});

test('why a folder could not be renamed is said by what the disk answered', () => {
  const why = (code: string, windows: boolean) => whyStuck(Object.assign(new Error(code), { code }), '/data', windows);
  assert.match(why('EBUSY', true), /другая программа.*проводник.*сетевом диске/);
  assert.match(why('EPERM', true), /другая программа/);
  for (const text of [why('EXDEV', true), why('EXDEV', false), why('EBUSY', false)]) {
    assert.match(text, /отдельном диске или томе/);
    assert.doesNotMatch(text, /проводник/);
  }
  assert.match(why('EACCES', false), /нет прав/);
  assert.match(why('EIO', false), /диск не дал переименовать.*EIO/);
});

test('a table that is going, or was not started by the program that starts it anew, says so', async () => {
  const going = table('open-going', OLD, { leaving: () => 'Стол переходит на другую сцену.' });
  assert.equal((await going.ask('POST', '', zip(FRESH))).code, 409);
  const alone = table('open-alone', OLD, { restarts: false });
  await alone.ask('POST', '', zip(FRESH));
  assert.equal((await alone.ask('POST', 'yes')).body.restarts, false);
  assert.match((await alone.ask('POST', 'restart')).body.error ?? '', /сам не перезапускается/);
});

test('a kill between any two steps leaves the old campaign or the new one at the next start, whichever way it came', async () => {
  for (const [way, had] of [['the page', true], ['the command', true], ['the command, no campaign before', false]] as const) {
    for (let at = 0; ; at++) {
      const label = `${way}, step ${at}`;
      const t = table('open-kill', had ? OLD : {});
      let ended = false;
      const halt = (done: number) => {
        if (done === at) throw new Halted();
      };
      if (way === 'the page') {
        await t.ask('POST', '', zip(FRESH));
        await t.ask('POST', 'yes');
        ended = await openWaiting(t.to, { halt }).then(() => true, (e: unknown) => { assert.ok(e instanceof Halted, String(e)); return false; });
      } else {
        const file = path.join(scratch('open-kill-zip'), 'a.zip');
        fs.writeFileSync(file, zip(FRESH));
        ended = await restoreCampaign(file, t.to, had, { halt }).then(() => true, (e: unknown) => { assert.ok(e instanceof Halted, String(e)); return false; });
      }
      if (ended) {
        assert.ok(at > (had ? 6 : 4), label);
        break;
      }
      // the lock of the one killed is still there
      const lock = await takeLock(path.join(t.base, '.restoring'), { scene: 'restore' }, { pid: 999_999 });
      const beat = path.join(t.base, '.restoring', '.runtime', 'server.lock');
      const left = fs.readFileSync(beat);
      lock.release();
      fs.writeFileSync(beat, left);
      const done = await finishMoves(t.base, {}, PROBE);
      assert.equal(done !== null && (had ? done.kept !== null : done.kept === null), true, label);
      assert.deepEqual([t.list(), t.texts()], [had ? NEW_FILES : NEW_FILES.filter((f) => !f.includes('yard')), ['new']], label);
      assert.equal(fs.existsSync(listFile(t.base)), false, label);
      assert.equal(await finishMoves(t.base), null, label);
      assert.equal(await openWaiting(t.to), null, `${label}: opened once`);
      if (had) assert.equal(fs.readFileSync(path.join(t.base, t.copies()[0], 'campaign', 'settings.json'), 'utf8'), 'old', label);
    }
  }
});

test('a kill on the way back to the campaign before ends there, and the archive is not opened again', async () => {
  const t = table('open-kill-back');
  await t.ask('POST', '', zip(FRESH));
  await t.ask('POST', 'yes');
  await openWaiting(t.to);
  // the list of the way back, of which one step was done
  const [copy] = t.copies();
  const steps = [['state', '.restoring/new/state'], ['campaign', '.restoring/new/campaign'], [`${copy}/scenes/inn`, 'scenes/inn'], [`${copy}/state`, 'state'], [`${copy}/campaign`, 'campaign']];
  fs.mkdirSync(path.join(t.base, '.restoring', 'new'), { recursive: true });
  fs.renameSync(path.join(t.base, 'scenes', 'inn'), path.join(t.base, '.restoring', 'new', 'inn'));
  fs.renameSync(path.join(t.base, 'scenes', 'port'), path.join(t.base, '.restoring', 'new', 'port'));
  fs.renameSync(path.join(t.base, 'state'), path.join(t.base, '.restoring', 'new', 'state'));
  fs.writeFileSync(listFile(t.base), JSON.stringify({ steps, copy }));
  assert.deepEqual(await finishMoves(t.base), { kept: null });
  assert.deepEqual([t.list(), t.texts(), t.copies()], [OLD_FILES, ['old'], []]);
  assert.equal(await openWaiting(t.to), null);
});

test('a folder that stays busy gives the campaign back, and the archive waits for another word', async () => {
  const t = table('open-busy', { ...OLD, file: 'in the way' });
  await t.ask('POST', '', zip(FRESH));
  await t.ask('POST', 'yes');
  const before = t.list();
  await assert.rejects(openWaiting({ ...t.to, stateDir: path.join(t.base, 'file', 'state') }), /осталась прежней/);
  assert.deepEqual([t.list(), fs.existsSync(listFile(t.base))], [before, false]);
  const now = (await t.ask('GET')).body;
  assert.deepEqual([now.go, now.look?.chars], [false, 1]);
  assert.equal(await openWaiting(t.to), null);
});

test('a copy whose campaign lies inside keeps to it while the campaign is between two renames; a command ends them first', () => {
  const t = table('open-inside', { 'before-restore-x/campaign/settings.json': '{"v":1}', '.restoring/new/campaign/settings.json': '{"v":1}' });
  fs.writeFileSync(listFile(t.base), JSON.stringify({ steps: [['.restoring/new/campaign', 'campaign']], copy: 'before-restore-x' }));
  const root = JSON.stringify(t.base);
  const inside = spawnSync(process.execPath, ['--input-type=module', '-e', `import { campaignInside } from ${JSON.stringify(new URL('../tools/paths.mjs', import.meta.url).href)}; console.log(campaignInside(${root}));`], { encoding: 'utf8' });
  assert.equal(inside.stdout.trim(), 'true', inside.stderr);
  // --data asks for a campaign folder first, so the variable names it
  const tool = fileURLToPath(new URL('../tools/campaign.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [tool, 'check'], { encoding: 'utf8', env: { ...process.env, VTT_LANG: 'ru', VTT_DATA: t.base } });
  assert.equal(fs.existsSync(path.join(t.base, 'campaign', 'settings.json')), true, `${r.stdout}${r.stderr}`);
  // and so does every tool that would read a campaign or make its folder
  for (const [name, args] of [['abilities.mjs', ['check']], ['portable.mjs', ['export', '--all']], ['portable.mjs', ['export', '--all', '--campaign', path.join(t.base, 'campaign')]]] as const) {
    fs.renameSync(path.join(t.base, 'campaign'), path.join(t.base, '.kept'));
    fs.mkdirSync(path.join(t.base, '.restoring', 'new'), { recursive: true });
    fs.renameSync(path.join(t.base, '.kept'), path.join(t.base, '.restoring', 'new', 'campaign'));
    fs.writeFileSync(listFile(t.base), JSON.stringify({ steps: [['.restoring/new/campaign', 'campaign']], copy: 'before-restore-x' }));
    const own = args.includes('--campaign' as never) ? { VTT_DATA: scratch('open-elsewhere') } : { VTT_DATA: t.base };
    const done = spawnSync(process.execPath, [fileURLToPath(new URL(`../tools/${name}`, import.meta.url)), ...args], { encoding: 'utf8', env: { ...process.env, VTT_LANG: 'ru', ...own } });
    assert.equal(fs.existsSync(path.join(t.base, 'campaign', 'settings.json')), true, `${name}: ${done.stdout}${done.stderr}`);
    assert.equal(fs.existsSync(listFile(t.base)), false, name);
  }
});
