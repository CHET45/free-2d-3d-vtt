// The data folder (`--data`, VTT_DATA, the system's usual place): which copy of the program has one, where things lie with
// it and without it, and a real server that writes nothing of the GM's into the project. The usual place is handed in
// everywhere: no test looks into the real home folder.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { distDir, findScene, kindToBuild, LEVELS, listScenes, pageDir, pagesOf, sceneClash, sceneDir, sceneKind } from './config.mjs';
import { dataFolder, played, prepareData, refreshInside } from './data-folder.mjs';
import { campaignDir, dataDir, holdsFiles, ownFolder, places, ROOT, sceneFolders, SCENES, usualData } from './paths.mjs';
import { parseArgs } from './run.mjs';

const work = mkdtempSync(join(realpathSync.native(tmpdir()), 'vtt data & more-'));
after(() => rmSync(work, { recursive: true, force: true }));

const put = (file, text = '') => {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text);
};

test('without a data folder everything lies where it always did', () => {
  assert.equal(dataDir({}), null);
  assert.equal(dataDir({ VTT_DATA: '  ' }), null);
  assert.deepEqual(places(null), {
    campaignDir: join(ROOT, 'campaign'), scenesDir: join(ROOT, 'scenes'), stateDir: join(ROOT, 'server', 'state'),
    keyFile: join(ROOT, 'server', '.gm-key'), crashLog: join(ROOT, 'server', 'crash.log'), logFile: join(ROOT, 'server', 'server.log'),
    starterFile: join(ROOT, 'server', 'starter.json'),
  });
  assert.deepEqual(sceneFolders(null), [SCENES]);
  assert.equal(parseArgs(['inn'], {}).data, null);
});

test('with one, all of it lies there, and the scenes of the project come second', () => {
  const at = places(work);
  assert.ok(Object.values(at).every((p) => p.startsWith(work)));
  assert.deepEqual(sceneFolders(work), [join(work, 'scenes'), SCENES]);
  assert.equal(parseArgs(['--data', work, 'inn'], {}).data, work);
  assert.equal(parseArgs(['--data', work, 'inn'], {}).scene, 'inn');
  assert.equal(parseArgs([], { VTT_DATA: work }).data, work);
  assert.equal(parseArgs(['--data', work], { VTT_DATA: tmpdir() }).data, work, 'the command line wins');
  process.env.VTT_DATA = work;
  try {
    assert.equal(campaignDir(undefined), join(work, 'campaign'));
    assert.equal(campaignDir(join(work, 'other')), join(work, 'other'));
  } finally {
    delete process.env.VTT_DATA;
  }
});

/** A made-up copy of the program: its folder with these files, and the module of the paths as that copy runs it. */
async function program(name, files = {}) {
  const root = join(work, 'programs', name);
  cpSync(join(ROOT, 'tools', 'paths.mjs'), join(root, 'tools', 'paths.mjs'));
  for (const [f, text] of Object.entries(files)) put(join(root, f), text);
  return { root, at: await import(pathToFileURL(join(root, 'tools', 'paths.mjs')).href) };
}

test('a copy with a campaign inside stays with it, whatever is of it and whatever lies in the usual place', async () => {
  const usual = join(work, 'usual');
  put(join(usual, 'campaign', 'characters', 'other.json'), '{}');
  const signs = ['settings.json', 'characters/sam.json', 'tables/inn.json', 'assets/a.png', 'abilities/bolt.json', '.runtime/server.lock', 'backups/tables/inn/1.json', 'anything'];
  for (const [i, sign] of signs.entries()) {
    const { root, at } = await program(`old ${i} & Игра`, { [`campaign/${sign}`]: 'mine', 'starter/abilities/bolt.json': '{}' });
    const o = { env: {}, own: () => usual };
    assert.equal(at.usualData(o), null, sign);
    assert.equal(at.places(at.usualData(o)).campaignDir, join(root, 'campaign'));
    assert.equal(at.places(null).keyFile, join(root, 'server', '.gm-key'));
    assert.equal(readFileSync(join(root, 'campaign', sign), 'utf8'), 'mine');
  }
  // a campaign that cannot be read is no reason to begin another
  if (process.platform !== 'win32') {
    const { root, at } = await program('link');
    symlinkSync(join(work, 'nowhere'), join(root, 'campaign'));
    assert.equal(at.usualData({ env: {}, own: () => usual }), null);
  }
});

test('a copy without one takes the usual place; `--data` and VTT_DATA win over both', async () => {
  const usual = join(work, 'usual & new');
  const { root, at } = await program('new', { 'starter/abilities/bolt.json': '{}', 'server/.gm-key': 'x' });
  assert.equal(at.usualData({ env: {}, own: () => usual }), usual);
  assert.equal(at.KIT_DIR, join(root, 'starter'));
  // what is left of folders is no campaign: Git leaves none, a file manager its own marks
  mkdirSync(join(root, 'campaign', 'abilities'), { recursive: true });
  put(join(root, 'campaign', '.DS_Store'));
  assert.equal(at.usualData({ env: {}, own: () => usual }), usual);
  assert.equal(at.usualData({ env: { VTT_DATA: work }, own: () => usual }), work);
  put(join(root, 'campaign', 'settings.json'));
  assert.equal(at.usualData({ env: { VTT_DATA: work }, own: () => usual }), work);
  assert.ok(!existsSync(usual), 'only asked, nothing is made');
  // this project itself, whose campaign lies in it
  if (holdsFiles(join(ROOT, 'campaign'))) assert.equal(usualData({ env: {}, own: () => usual }), null);
});

test('the usual place of each system, and what stands in for a variable that is not set', () => {
  const win = (env) => ownFolder({ platform: 'win32', env, home: 'C:\\Users\\you & co' });
  assert.equal(win({ LOCALAPPDATA: 'E:\\Local' }), 'E:\\Local\\free-2d-3d-vtt-data');
  assert.equal(win({}), 'C:\\Users\\you & co\\AppData\\Local\\free-2d-3d-vtt-data');
  const [home, linux] = ['/home/you', (env) => ownFolder({ platform: 'linux', env, home: '/home/you' })];
  assert.equal(ownFolder({ platform: 'darwin', env: { XDG_DATA_HOME: '/x' }, home }), '/home/you/Library/Application Support/free-2d-3d-vtt-data');
  assert.equal(linux({}), '/home/you/.local/share/free-2d-3d-vtt-data');
  assert.equal(linux({ XDG_DATA_HOME: '/data' }), '/data/free-2d-3d-vtt-data');
  assert.equal(linux({ XDG_DATA_HOME: 'not/whole' }), '/home/you/.local/share/free-2d-3d-vtt-data');
});

test('a campaign in the project gets back the starter abilities Git took out of it, and keeps its own', () => {
  const [root, from] = [join(work, 'pulled'), join(work, 'pulled', 'starter')];
  const o = { campaign: join(root, 'campaign'), from, file: join(root, 'server', 'starter.json') };
  mkdirSync(join(root, 'server'), { recursive: true });
  for (const name of ['bolt', 'wave']) put(join(from, 'abilities', `${name}.json`), 'kit');
  put(join(o.campaign, 'abilities', 'wave.json'), 'of the GM');
  put(join(o.campaign, 'settings.json'), 'mine');
  assert.deepEqual(refreshInside(o), { added: 1, updated: 0 });
  assert.deepEqual(['bolt', 'wave'].map((n) => readFileSync(join(o.campaign, 'abilities', `${n}.json`), 'utf8')), ['kit', 'of the GM']);
  rmSync(join(o.campaign, 'abilities', 'bolt.json'));
  assert.deepEqual(refreshInside(o), { added: 0, updated: 0 }, 'what the GM removed since stays removed');
  assert.equal(refreshInside({ ...o, from: o.campaign }), null, 'a copy whose starter set is the campaign itself');
  mkdirSync(join(root, 'none', 'starter.json'), { recursive: true }); // a folder where the record is to go
  assert.equal(refreshInside({ ...o, file: join(root, 'none', 'starter.json'), campaign: join(root, 'other') }), null, 'a disk that refuses stops nothing');
});

test('a data folder inside the project is refused: an update would take it away', () => {
  for (const dir of ['.', 'my-table', 'server/state', '..fake']) assert.throws(() => dataFolder(join(ROOT, dir)), /вне папки проекта/, dir);
  assert.throws(() => parseArgs(['--data'], {}), /нужно значение/);
  assert.equal(dataFolder(join(ROOT, '..', 'my-table')), join(ROOT, '..', 'my-table'));
  // "D:\my table\" reaches a program with the quote at its end
  assert.equal(dataFolder(`${work}"`), work);
});

test('a new data folder gets the abilities and the things, nothing else of the campaign, and only once', () => {
  const from = join(work, 'old');
  put(join(from, 'abilities', 'bolt.json'), '{}');
  put(join(from, 'library', 'chest.json'), '{}');
  put(join(from, 'characters', 'sam.json'), '{}');
  put(join(from, 'players.json'), '{}');
  const data = join(work, 'made', 'here');
  assert.deepEqual(prepareData(data, from), { made: true, added: 0, updated: 0 });
  assert.deepEqual(readdirSync(join(data, 'campaign')).sort(), ['abilities', 'library']);
  assert.deepEqual(readdirSync(data).sort(), ['campaign', 'scenes', 'starter.json', 'state']);
  rmSync(join(data, 'campaign', 'abilities'), { recursive: true });
  assert.deepEqual(prepareData(data, from), { made: false, added: 0, updated: 0 });
  assert.ok(!existsSync(join(data, 'campaign', 'abilities')), 'what the GM removed stays removed');
  assert.equal(played(from), true);
  assert.equal(played(join(data, 'campaign')), false);
  put(join(work, 'file'));
  assert.throws(() => prepareData(join(work, 'file'), from), /не открывается/);
});

test('a newer kit: the new comes, the untouched is renewed, the changed and the deleted stay as the GM left them', () => {
  const [from, data] = [join(work, 'kit'), join(work, 'older')];
  const kit = (name, text) => put(join(from, 'abilities', `${name}.json`), text);
  const mine = (name) => join(data, 'campaign', 'abilities', `${name}.json`);
  for (const name of ['same', 'touched', 'gone']) kit(name, 'v1');
  prepareData(data, from);
  put(mine('touched'), 'of the GM');
  put(mine('taken'), 'of the GM too');
  rmSync(mine('gone'));
  for (const name of ['same', 'touched', 'gone', 'fresh', 'taken']) kit(name, 'v2');
  assert.deepEqual(prepareData(data, from), { made: false, added: 1, updated: 1 });
  assert.deepEqual(['same', 'fresh', 'touched', 'taken'].map((n) => readFileSync(mine(n), 'utf8')), ['v2', 'v2', 'of the GM', 'of the GM too']);
  assert.ok(!existsSync(mine('gone')));
  assert.deepEqual(prepareData(data, from), { made: false, added: 0, updated: 0 });
  // a folder of the first version has no list yet: what differs counts as the GM's
  rmSync(join(data, 'starter.json'));
  assert.deepEqual(prepareData(data, from), { made: false, added: 1, updated: 0 });
  assert.equal(readFileSync(mine('touched'), 'utf8'), 'of the GM');
});

test('scenes of two folders: a flat one and a level from either, code only from the project, one name in both opens neither', () => {
  const [mine, theirs] = [join(work, 's', 'mine'), join(work, 's', 'theirs')];
  put(join(mine, 'forest', 'map.json'));
  put(join(mine, 'house', 'level.json'));
  put(join(mine, 'cave', 'scene.ts'));
  put(join(mine, 'inn', 'map.json'));
  put(join(mine, '_new-1', 'map.json'));
  put(join(theirs, 'inn', 'map.json'));
  put(join(theirs, 'tower', 'scene.ts'));
  const both = [mine, theirs];
  assert.deepEqual(listScenes(both), ['forest', 'house', 'inn', 'tower']);
  assert.deepEqual(findScene('forest', both), { folder: mine, kind: '2d' });
  assert.deepEqual(findScene('house', both), { folder: mine, kind: 'level' });
  assert.deepEqual(findScene('tower', both), { folder: theirs, kind: '3d' });
  assert.equal(sceneKind('cave', both), null);
  assert.equal(sceneDir('forest', both), join(mine, 'forest'));
  // the pages of a level are one build for all of them
  assert.deepEqual(['forest', 'house', 'tower', LEVELS].map((s) => pageDir(s, 'gm', both)), ['gm2d', 'gmlevel', 'gm', 'gmlevel']);
  assert.equal(distDir('level', 'house', 'gm', 'dist'), distDir('level', LEVELS, 'gm', 'dist'));
  assert.deepEqual(pagesOf('level'), ['player', 'gm']);
  assert.equal(kindToBuild(LEVELS), 'level');
  assert.equal(sceneClash('tower', both), null);
  assert.throws(() => sceneDir('inn', both), /есть в двух папках/);
  assert.throws(() => sceneDir('cave', both), /объёмная/);
  assert.throws(() => sceneDir('nowhere', both), /Нет сцены «nowhere». Есть: forest, house, inn, tower/);
  assert.deepEqual(listScenes([join(work, 'none'), theirs]), ['inn', 'tower']);
});

/** The server of `scene` with the data folder `data`, its pages stubbed; `done` stops it. */
async function serve(scene, data) {
  for (const page of ['player', 'gm']) put(join(work, 'dist', '_2d', page, 'index.html'), `<!doctype html><title>${page}</title>`);
  const boot = `
    import { startServer } from ${JSON.stringify(pathToFileURL(join(ROOT, 'server', 'server.mjs')).href)};
    const s = await startServer({ scene: ${JSON.stringify(scene)}, port: 0, distRoot: ${JSON.stringify(join(work, 'dist'))} });
    console.log('PORT=' + s.port);
    process.on('message', async () => { await s.close(); process.exit(0); });
  `;
  let out = '';
  const child = spawn(process.execPath, ['--input-type=module', '-e', boot], { cwd: ROOT, env: { ...process.env, VTT_DATA: data }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const gone = new Promise((r) => child.once('exit', r));
  for (let i = 0; i < 400 && !/PORT=\d+/.test(out) && child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 50));
  const port = /PORT=(\d+)/.exec(out)?.[1];
  return {
    out: () => out,
    base: port ? `http://127.0.0.1:${port}` : null,
    async done() {
      if (child.connected) child.send('stop', () => {});
      await Promise.race([gone, new Promise((r) => setTimeout(r, 5000).unref())]);
      child.kill();
    },
  };
}

test('a server with a data folder writes the GM\'s files there, and keeps them over a start', async () => {
  const data = join(work, 'live');
  prepareData(data);
  // every file of the project, on GitHub with the moment it was written (at home the GM's own table may run beside);
  // `zz--…`: the scenes other tests make and remove meanwhile; the key of the project is theirs too, the first of them writes
  // it into a fresh copy (that this server has another one is asked below)
  const project = (dir = ROOT) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (['.git', '.claude', 'dist', 'node_modules'].includes(e.name) || e.name === '.gm-key' || e.name.startsWith('zz--') || e.isSymbolicLink()) return [];
    const at = join(dir, e.name);
    return e.isDirectory() ? project(at) : [process.env.CI ? `${at} ${statSync(at).mtimeMs}` : at];
  }).sort();
  const before = project();
  const picture = 'a1'.repeat(10);
  cpSync(join(SCENES, 'example-2d', 'map.webp'), join(data, 'campaign', 'assets', `${picture}.webp`));
  const first = await serve('example-2d', data);
  let key;
  try {
    assert.ok(first.base, first.out());
    key = readFileSync(join(data, 'gm-key'), 'utf8').trim();
    assert.ok(first.out().includes(`key=${key}`));
    assert.notEqual(key, existsSync(join(ROOT, 'server', '.gm-key')) ? readFileSync(join(ROOT, 'server', '.gm-key'), 'utf8').trim() : '');
    const made = await fetch(`${first.base}/gm/api/scenes/new`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', cookie: `gmkey=${key}`, origin: first.base },
      body: JSON.stringify({ title: 'Data wood', asset: `${picture}.webp` }),
    });
    assert.equal(made.status, 200, await made.clone().text());
    assert.equal((await made.json()).id, 'data-wood');
  } finally {
    await first.done();
  }
  assert.ok(existsSync(join(data, 'scenes', 'data-wood', 'map.json')));
  assert.ok(existsSync(join(data, 'campaign', 'tables', 'example-2d.json')), 'the figurines of the example stand in the data folder');
  assert.deepEqual(project(), before);

  const second = await serve('data-wood', data);
  try {
    assert.ok(second.base, second.out());
    assert.equal((await (await fetch(`${second.base}/scene.json`)).json()).id, 'data-wood');
    assert.equal(readFileSync(join(data, 'gm-key'), 'utf8').trim(), key);
  } finally {
    await second.done();
  }

  cpSync(join(data, 'scenes', 'data-wood'), join(data, 'scenes', 'example-2d'), { recursive: true });
  const third = await serve('example-2d', data);
  await third.done();
  assert.equal(third.base, null);
  assert.match(third.out(), /есть в двух папках/);
});
