// A scene made of a GLB file on the server: the file on its way in, what the pages get of the level, and the scene in the
// GM's list — copied, removed, returned, removed for good.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Level, LevelGmPage } from '../shared/level.ts';
import { HOUSE, levelGlb } from '../shared/level-testkit.ts';
import { levelOf, openLevelData, readSceneLevel, receiveModel } from './level.ts';
import { openScenes } from './scenes.ts';
import type { SceneAnswer, SceneKind, ScenesOptions } from './scenes.ts';
import { openBackups } from './store/backups.ts';
import { removeScratch, scratch } from './testkit.ts';

after(removeScratch);
const GLB = Buffer.from(levelGlb(HOUSE.map((p) => ({ ...p, extras: 'SECRET' }))));
const read = (...at: string[]): Level => JSON.parse(fs.readFileSync(path.join(...at), 'utf8'));

/** A server whose every request goes to `answer`. */
async function serve(t: TestContext, answer: (req: http.IncomingMessage) => Promise<SceneAnswer>): Promise<number> {
  const server = http.createServer((req, res) => void answer(req).then((a) => {
    if (!res.destroyed) res.writeHead(a.code, { 'Content-Type': 'application/json' }).end(JSON.stringify(a.body));
  }));
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return (server.address() as AddressInfo).port;
}
const post = async (port: number, body: Buffer): Promise<{ code: number; body: any }> => {
  const res = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body: Uint8Array.from(body) });
  return { code: res.status, body: await res.json() };
};
/** A request told by hand: its headers go, its body when the test says. */
const begin = (port: number, headers: Record<string, string>): http.ClientRequest => {
  const req = http.request({ host: '127.0.0.1', port, method: 'POST', headers });
  req.on('error', () => {});
  req.flushHeaders();
  return req;
};

test('a file comes in as it is sent; one too big, cut short or silent does not', async (t) => {
  const dir = scratch('level-in');
  let n = 0;
  const said: Array<SceneAnswer['body'] | null> = [];
  let wake = (): void => {};
  const port = await serve(t, async (req) => {
    const lost = await receiveModel(req, path.join(dir, `${++n}`), { most: 1000, idleMs: 200 });
    said.push(lost);
    wake();
    return { code: lost?.code ?? 200, body: lost ?? {} };
  });
  const next = (): Promise<void> => new Promise((r) => (wake = r));
  assert.equal((await post(port, Buffer.alloc(1000, 7))).code, 200);
  assert.deepEqual(fs.readFileSync(path.join(dir, '1')), Buffer.alloc(1000, 7));
  const big = await post(port, Buffer.alloc(1001));
  assert.equal(big.code, 413);
  assert.match(big.body.error, /Файл больше 0\.001 МБ/);
  assert.equal(fs.existsSync(path.join(dir, '2')), false, 'its length is said beforehand: nothing is written');

  // without a length the bytes are counted, and the answer comes while the body still runs
  let heard = next();
  const endless = begin(port, { 'Transfer-Encoding': 'chunked' });
  const answered = new Promise<number | undefined>((r) => endless.on('response', (res) => { res.resume(); r(res.statusCode); }));
  for (let i = 0; i < 3; i++) endless.write(Buffer.alloc(600));
  await heard;
  assert.equal(await answered, 413);
  endless.destroy();
  assert.ok(fs.statSync(path.join(dir, '3')).size <= 1000);

  heard = next();
  const cut = begin(port, { 'Content-Length': '500' });
  cut.write(Buffer.alloc(100));
  setTimeout(() => cut.destroy(), 50);
  await heard;
  assert.equal((said.at(-1) as { code: number }).code, 400);

  heard = next();
  const silent = begin(port, { 'Content-Length': '500' });
  silent.write(Buffer.alloc(100));
  await heard;
  assert.match((said.at(-1) as { error: string }).error, /не целиком/, 'a sender gone silent is not waited for');
});

test('the model is written anew beside level.json, and a file that is no level is refused in words', async () => {
  const dir = scratch('level-of');
  const part = path.join(dir, 'upload.part');
  fs.writeFileSync(part, GLB);
  const made = await levelOf(part, dir, 'Дом.glb');
  assert.ok(made.ok);
  assert.match(made.level.file, /^level-[0-9a-f]{8}\.glb$/);
  assert.equal(made.level.source, 'Дом.glb');
  assert.equal(made.level.doors.length, 1);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, made.level.file), 'latin1'), /SECRET|Door|Roof/);
  const why = async (data: Uint8Array): Promise<string> => {
    fs.writeFileSync(part, data);
    const r = await levelOf(part, dir, '');
    assert.ok(!r.ok);
    assert.equal(r.code, 400);
    assert.match(r.error, /^Уровень не сделан: .+\.$/);
    return r.error;
  };
  const files = fs.readdirSync(dir).length;
  await why(Buffer.from('not a model at all, only a text of some length'));
  await why(GLB.subarray(0, 500));
  await why(levelGlb(HOUSE, { change: (j) => { j.extensionsRequired = ['KHR_texture_basisu']; } }));
  await why(levelGlb(HOUSE, { change: (j) => { (j.buffers as object[]).push({ byteLength: 3, uri: 'https://evil.example/x.bin' }); } }));
  await why(levelGlb(HOUSE, { change: (j) => { (j.nodes as Array<{ children?: number[] }>)[0].children = [0]; } }));
  assert.match(await why(levelGlb([{ name: 'Door', blocks: [[[0, 0, 0], [1, 2, 0.1]]] }, { name: 'Land', blocks: [[[0, 0, 0], [5000, 1, 5000]]] }])), /больше 1000 м стол не показывает/);
  assert.equal(fs.readdirSync(dir).length, files, 'nothing is left of them');
});

test('the players get of a level what draws it; its rev, its build and its file follow level.json', async () => {
  const dir = scratch('level-data');
  fs.writeFileSync(path.join(dir, 'upload.part'), GLB);
  const made = await levelOf(path.join(dir, 'upload.part'), dir, 'SECRET-source.glb');
  assert.ok(made.ok);
  const save = (level: object): void => fs.writeFileSync(path.join(dir, 'level.json'), JSON.stringify(level));
  save({ ...made.level, credits: 'SECRET credits' });
  fs.writeFileSync(path.join(dir, 'meta.json'), '{ "title": "Дом", "gmNotes": "SECRET" }');
  const log: string[] = [];
  let changed = 0;
  const data = openLevelData({ dir, id: 'house', build: async () => 'b1', log: (l) => log.push(l), changed: () => changed++ });
  assert.equal(data.model(made.level.file), null, 'nothing before a level is read');
  const page = await data.forPlayers();
  assert.ok(page);
  assert.doesNotMatch(JSON.stringify(page), /SECRET|Door|Roof/);
  assert.deepEqual(Object.keys(page).sort(), ['id', 'level', 'meta', 'rev', 'url']);
  assert.deepEqual(page.meta, { title: 'Дом' });
  const nameOf = (url: string): string => new URL(url, 'http://x').pathname.split('/').at(-1)!;
  assert.equal(data.model(nameOf(page.url)), path.join(dir, made.level.file));
  for (const name of ['level.json', 'upload.part', 'level-00000000.glb', `../${path.basename(dir)}/${made.level.file}`, '']) assert.equal(data.model(name), null, name);

  const gm = await data.forGm() as LevelGmPage;
  assert.deepEqual(gm.nodes.map((n) => n.name), ['Floor', 'Walls', 'Roof', 'Door_01']);
  assert.deepEqual([gm.source, gm.credits], ['SECRET-source.glb', 'SECRET credits']);
  assert.equal(gm.build, await data.sightBuild());
  assert.notEqual(gm.build, 'b1');

  // what only the GM reads changes his page alone
  save({ ...made.level, credits: 'another' });
  const [forAll, forGm] = [await data.forPlayers(), await data.forGm()];
  assert.equal(forAll?.rev, page.rev);
  assert.notEqual(forGm?.rev, gm.rev);
  assert.equal(await data.sightBuild(), gm.build, 'the geometry served goes on: the scene stands as it stood');
  save({ ...made.level, turn: 90 });
  assert.notEqual((await data.forPlayers())?.rev, page.rev);
  assert.notEqual(await data.sightBuild(), gm.build);

  // another model laid under the same name: every page asks it anew, past the copy its browser keeps, and the sight is made again
  const [mine, sight] = [await data.forPlayers(), await data.sightBuild()];
  fs.writeFileSync(path.join(dir, 'other.part'), levelGlb(HOUSE.filter((p) => p.name !== 'Roof')));
  const aside = scratch('level-other');
  const other = await levelOf(path.join(dir, 'other.part'), aside, '');
  assert.ok(other.ok);
  fs.copyFileSync(path.join(aside, other.level.file), path.join(dir, made.level.file));
  const laid = await data.forPlayers();
  assert.notEqual(laid?.rev, mine?.rev);
  assert.notEqual(laid?.url, mine?.url);
  assert.equal(nameOf(laid!.url), made.level.file);
  assert.notEqual(await data.sightBuild(), sight);
  assert.equal((await data.forGm())?.build, await data.sightBuild());

  // broken by hand: the last good one stays on the table, and the GM is told
  assert.deepEqual(data.problems(), []);
  save({ ...made.level, scale: 'big' });
  assert.equal((await data.forPlayers())?.level.turn, 90);
  assert.equal(data.problems()[0].serving, 'last-good');
  assert.match(data.problems()[0].issues[0].msg, /scale/);
  await data.forPlayers();
  assert.equal(log.length, 1, 'said once');
  assert.equal(changed, 1);
  // put half right: what is wrong now is said too, or the window would keep the words of what is right already
  save({ ...made.level, turn: 'left' });
  await data.forPlayers();
  await data.forPlayers();
  assert.deepEqual([log.length, changed], [2, 2]);
  assert.match(log[1], /turn/);
  save({ ...made.level, doors: [{ ...made.level.doors[0], node: 'n999' }] });
  assert.equal((await data.forPlayers())?.level.turn, 90, 'a door of a part the model does not have would stop every page');
  save(made.level);
  await data.forPlayers();
  assert.deepEqual([data.problems(), log.at(-1)], [[], 'Уровень сцены «house» снова читается.']);
  assert.equal(await openLevelData({ dir, id: 'x', build: async () => null, log() {} }).sightBuild(), null, 'no build served, no geometry');
  let half = false;
  const rebuilt = openLevelData({ dir, id: 'x', build: async () => { if (half) throw new Error('half written'); return 'b1'; }, log() {} });
  const whole = await rebuilt.forGm();
  half = true;
  assert.deepEqual(await rebuilt.forGm(), whole, 'the GM page opens while its pages are built anew');
  await assert.rejects(rebuilt.sightBuild(), /half written/, 'the table keeps the build it knows (session.ts)');
  fs.rmSync(path.join(dir, made.level.file));
  assert.match((await readSceneLevel(dir) as { msg: string }).msg, /нет модели level-/);
});

function shelf(name: string, o: Partial<ScenesOptions> = {}) {
  const root = scratch(name);
  const [scenesDir, campaignDir] = [path.join(root, 'scenes'), path.join(root, 'campaign')];
  fs.mkdirSync(path.join(scenesDir, 'yard'), { recursive: true });
  fs.writeFileSync(path.join(scenesDir, 'yard', 'scene.ts'), '');
  const kind = (id: string): SceneKind | null => (fs.existsSync(path.join(scenesDir, id, 'scene.ts')) ? '3d' : fs.existsSync(path.join(scenesDir, id, 'level.json')) ? 'level' : null);
  const api = openScenes({
    scenesDir, campaignDir, tmpDir: path.join(root, 'tmp'), backups: openBackups(path.join(campaignDir, 'backups'), () => 1_700_000_000_000),
    current: 'yard', data: null, list: () => fs.readdirSync(scenesDir).filter((n) => !n.startsWith('_') && kind(n) !== null).sort(), kind,
    settle() {}, fit() {}, floorTaken: () => false, resizing: (run) => run(), saved() {}, canSwitch: true, prepare: async () => null, levelsBuilt: () => true, leave() {}, log() {}, ...o,
  });
  const ask = async (at: string, body: unknown): Promise<any> => {
    const a = await api.handle('POST', `/gm/api/scenes/${at}`, body);
    assert.ok(a);
    return a;
  };
  return { root, scenesDir, campaignDir, api, ask, folders: () => fs.readdirSync(scenesDir).sort() };
}

test('a file becomes a scene in one move, and nothing is left of one that does not', async (t) => {
  let built = false;
  const r = shelf('level-new', { levelsBuilt: () => built });
  let title = 'Старый дом';
  const port = await serve(t, (req) => r.api.createLevel(req, { title, source: 'house.glb' }));
  const made = await post(port, GLB);
  assert.equal(made.code, 200);
  assert.deepEqual([made.body.id, made.body.title], ['staryy-dom', 'Старый дом']);
  assert.match(made.body.note, /Первую сцену из файла стол открывает дольше/);
  const dir = path.join(r.scenesDir, 'staryy-dom');
  assert.deepEqual(fs.readdirSync(dir).sort(), [read(dir, 'level.json').file, 'level.json', 'meta.json'].sort(), 'the file as it came is not kept');
  assert.ok((await readSceneLevel(dir)).ok);
  built = true;
  const again = await post(port, GLB);
  assert.notEqual(again.body.id, 'staryy-dom');
  assert.doesNotMatch(again.body.note ?? '', /дольше/);
  const were = r.folders();
  assert.equal((await post(port, GLB.subarray(0, 1000))).code, 400);
  title = '';
  assert.equal((await post(port, GLB)).code, 400);
  assert.deepEqual(r.folders(), were);
});

test('while a file is on its way there is no second one and no moving; a link that breaks leaves nothing', async (t) => {
  const r = shelf('level-busy');
  let ended = 0;
  const port = await serve(t, (req) => r.api.createLevel(req, { title: 'Дом', source: '' }).finally(() => ended++));
  const aside = (): boolean => r.folders().some((n) => n.startsWith('_new-'));
  const slow = begin(port, { 'Content-Length': String(GLB.length) });
  slow.write(GLB.subarray(0, 1000));
  while (!aside()) await new Promise((next) => setTimeout(next, 10));
  const second = await post(port, GLB);
  assert.equal(second.code, 409);
  assert.match(second.body.error, /Другой файл ещё загружается/);
  fs.mkdirSync(path.join(r.scenesDir, 'yard2'));
  fs.writeFileSync(path.join(r.scenesDir, 'yard2', 'scene.ts'), '');
  const move = await r.ask('switch', { to: 'yard2' });
  assert.equal(move.code, 409);
  assert.match(move.body.error, /Загружается файл новой сцены/);
  slow.destroy();
  while (ended < 2) await new Promise((next) => setTimeout(next, 10));
  assert.deepEqual(r.folders(), ['yard', 'yard2']);
  assert.equal((await r.ask('switch', { to: 'yard2' })).code, 200, 'and the table is free again');
  assert.equal((await post(port, GLB)).code, 409, 'a table that leaves takes no file');
});

test('a level is copied, removed, returned and removed for good with all the campaign keeps of it', async (t) => {
  const r = shelf('level-life');
  const port = await serve(t, (req) => r.api.createLevel(req, { title: 'Дом', source: 'house.glb' }));
  const { id } = (await post(port, GLB)).body;
  const kept = [['tables', '.json'], ['objects', '.json'], ['masks', '.json'], ['sketches', '.json'], ['walls', '.json'], ['sight', '.bin'], ['sight', '.frames.bin'], ['fog', '.bin']];
  const fileOf = (scene: string, [kind, ext]: string[]): string => path.join(r.campaignDir, kind, scene + ext);
  for (const k of kept) {
    fs.mkdirSync(path.dirname(fileOf(id, k)), { recursive: true });
    fs.writeFileSync(fileOf(id, k), '{}');
  }
  const copy = await r.ask('copy', { id, title: 'Дом ночью' });
  assert.equal(copy.code, 200);
  assert.deepEqual(read(r.scenesDir, copy.body.id, 'level.json'), read(r.scenesDir, id, 'level.json'));
  const code = await r.ask('copy', { id: 'yard', title: 'Двор 2' });
  assert.equal(code.code, 400);
  assert.match(code.body.error, /собирается из кода/);

  // one broken by hand is neither copied nor played, in words
  const file = path.join(r.scenesDir, copy.body.id, 'level.json');
  const sound = fs.readFileSync(file);
  fs.writeFileSync(file, '{');
  assert.match((await r.ask('copy', { id: copy.body.id, title: 'Ещё' })).body.error, /не открывается: level\.json не читается/);
  assert.match(JSON.stringify((await r.ask('switch', { to: copy.body.id })).body), /level\.json не читается/);
  fs.writeFileSync(file, sound);

  const removed = path.join(r.campaignDir, 'backups', 'scenes-removed', id);
  assert.equal((await r.ask('remove', { id })).code, 200);
  assert.ok(fs.existsSync(path.join(removed, 'level.json')));
  // a scene of the same name never meets the walls and the fog of the removed one
  const other = (await post(port, GLB)).body.id;
  assert.notEqual(other, id);
  assert.equal((await r.ask('restore', { id })).code, 200);
  assert.ok((await readSceneLevel(path.join(r.scenesDir, id))).ok);
  assert.equal((await r.ask('remove', { id })).code, 200);
  await r.api.purge([id]);
  assert.equal(fs.existsSync(removed), false);
  assert.deepEqual(kept.filter((k) => fs.existsSync(fileOf(id, k))), []);
  assert.equal((await r.ask('switch', { to: other })).code, 200);
});

test('what the browser found in the file goes with it; the sky comes back when the GM says so, and no other part goes', async (t) => {
  const said = { sky: { nodes: ['n4'], sure: true }, scale: { rooms: 2 }, entry: [1, 0, 1] };
  let guess: unknown = said;
  const maker = shelf('level-said');
  const port = await serve(t, (req) => maker.api.createLevel(req, { title: 'Дом', source: '', guess }));
  const file = Buffer.from(levelGlb([...HOUSE.map((p) => ({ ...p, name: 'part' })), { name: 'Sky', blocks: [[[-50, -50, -50], [50, 50, 50]]] }]));
  const { id } = (await post(port, file)).body;
  const dir = path.join(maker.scenesDir, id);
  const was = read(dir, 'level.json');
  assert.deepEqual([was.hidden, was.scale, was.entry, was.box.max], [['n4'], 1, [1, 0, 1], [12.2, 3.2, 6.2]]);
  assert.deepEqual(was.guessed, { scale: { file: 1, rooms: 2 }, sky: { nodes: ['n4'], inner: was.box, whole: { min: [-50, -50, -50], max: [50, 50, 50] }, scales: [1, 1] }, dry: { at: [1, 0, 1] } });

  const level = openLevelData({ dir, id, build: async () => 'b', log() {} });
  const now = await level.forGm();
  const open = await level.forPlayers();
  assert.deepEqual([now?.guessed, open?.level.hidden], [was.guessed, ['n4']]);
  assert.doesNotMatch(JSON.stringify(open), /guessed|dry|scales/);
  const api = openScenes({
    scenesDir: maker.scenesDir, campaignDir: maker.campaignDir, tmpDir: path.join(maker.root, 'tmp'), backups: openBackups(path.join(maker.campaignDir, 'backups'), () => 1_700_000_000_000),
    current: id, data: null, level, list: () => [id], kind: () => 'level', settle() {}, fit() {}, floorTaken: () => false, resizing: (run) => run(), saved() {},
    canSwitch: true, prepare: async () => null, levelsBuilt: () => true, leave() {}, log() {},
  });
  let base = now!.rev;
  const save = async (more: object): Promise<any> => {
    const a = await api.handle('POST', '/gm/api/scenes/level-setup', { id, base, title: 'Дом', scale: 2, turn: 0, light: 'day', doors: [], ...more });
    assert.equal(a?.code, 200, JSON.stringify(a?.body));
    base = a!.body.rev as string;
    return read(dir, 'level.json');
  };
  const back = await save({});
  assert.deepEqual([back.hidden, back.box, back.guessed], [undefined, was.guessed.sky.whole, was.guessed]);
  const tipped = await save({ hidden: ['n0', 'n1'], tip: 1 });
  assert.deepEqual([tipped.hidden, Math.round((tipped.box.max[2] - tipped.box.min[2]) * 10)], [['n4'], 34], 'the walls stay whatever the page says');
  assert.deepEqual((await save({ hidden: ['n4'] })).box, was.box);

  for (const odd of ['x', { sky: { nodes: ['n0', 'n1', 'n2', 'n3', 'n4', 'n5'], sure: true }, scale: { rooms: -1 }, tip: { times: 2 }, entry: ['a'] }, { sky: { nodes: ['n77'], sure: true }, entry: [900, 0, 0] }]) {
    guess = odd;
    const made = read(path.join(maker.scenesDir, (await post(port, file)).body.id), 'level.json');
    assert.deepEqual([made.hidden, made.guessed, made.entry, made.tip], [undefined, undefined, undefined, undefined], JSON.stringify(odd));
  }
});

test('«Настроить уровень» writes what the GM may set, over the state it was made from, and moves what stands there', async (t) => {
  const maker = shelf('level-setup');
  const port = await serve(t, (req) => maker.api.createLevel(req, { title: 'Дом', source: 'house.glb' }));
  const { id } = (await post(port, GLB)).body;
  const dir = path.join(maker.scenesDir, id);
  const level = openLevelData({ dir, id, build: async () => 'b', log() {} });
  const done: unknown[] = [];
  const fit: ScenesOptions['fit'] = ({ at, turn }) => { done.push([at([1, 0.2, 1]), Math.round(turn * 180 / Math.PI)]); };
  const api = openScenes({
    scenesDir: maker.scenesDir, campaignDir: maker.campaignDir, tmpDir: path.join(maker.root, 'tmp'), backups: openBackups(path.join(maker.campaignDir, 'backups'), () => 1_700_000_000_000),
    current: id, data: null, level, list: () => [id], kind: () => 'level', settle() {}, fit, floorTaken: () => false, resizing: (run) => run(), saved: (players) => void done.push(players ? 'saved' : 'the GM alone'),
    canSwitch: true, prepare: async () => null, levelsBuilt: () => true, leave() {}, log() {},
  });
  const ask = async (body: unknown): Promise<any> => api.handle('POST', '/gm/api/scenes/level-setup', body);
  const was = read(dir, 'level.json');
  const now = await level.forGm();
  assert.ok(now);
  const body = { id, base: now.rev, title: 'Дом', subtitle: 'Ночь', scale: was.scale, turn: 0, light: 'night', doors: was.doors };

  const saved = await ask({ ...body, cut: null, doors: [{ ...was.doors[0], name: 'Чёрный ход', free: false }], file: 'level-00000000.glb', nodes: [], box: { min: [0, 0, 0], max: [1, 1, 1] } });
  assert.equal(saved.code, 200);
  assert.deepEqual(done, [[[1, 0.2, 1], 0], 'saved'], 'the table hears of the door, and nothing moves when the size is the same');
  const after = read(dir, 'level.json');
  assert.deepEqual([after.file, after.nodes, after.box, after.source], [was.file, was.nodes, was.box, was.source], 'what the file of the model gave is not the page\'s to change');
  assert.deepEqual([after.cut, after.light, after.doors[0].name, after.doors[0].free], [null, 'night', 'Чёрный ход', false]);
  assert.deepEqual(read(dir, 'meta.json'), { title: 'Дом', subtitle: 'Ночь' });
  assert.equal(saved.body.rev, (await level.forGm())?.rev);
  assert.ok(fs.readdirSync(path.join(maker.campaignDir, 'backups', 'scenes', id)).some((n) => n.endsWith('.level.json')));

  done.length = 0;
  const again = await ask({ ...body, base: saved.body.rev, cut: null, doors: after.doors });
  assert.deepEqual([again.code, done], [200, ['the GM alone']], 'the players do not hear of a save that changes nothing for them');

  done.length = 0;
  const [chest, trap] = [{ id: 'chest', name: 'Сундук', at: [1, 0, 1] }, { id: 'trap', name: 'SECRET', at: [2, 0, 1], gm: true }];
  const built = await level.sightBuild();
  const own = await ask({ ...body, base: again.body.rev, cut: null, doors: after.doors, places: [trap] });
  assert.deepEqual([own.code, done], [200, ['the GM alone']]);
  const told = await ask({ ...body, base: own.body.rev, cut: null, doors: after.doors, places: [chest, trap] });
  assert.deepEqual([told.code, done], [200, ['the GM alone', 'saved']]);
  assert.deepEqual([(await level.forGm())?.level.places, (await level.forPlayers())?.level.places], [[chest, trap], [chest]]);
  assert.equal(await level.sightBuild(), built, 'the sight of the scene is not made anew for a name');
  const back = await ask({ ...body, base: told.body.rev, cut: null, doors: after.doors });
  assert.equal(back.body.rev, again.body.rev);
  done.length = 0;

  const stale = await ask({ ...body, scale: was.scale * 2 });
  assert.deepEqual([stale.code, stale.body.rev], [409, saved.body.rev]);
  assert.deepEqual(read(dir, 'level.json'), after);

  const next = { ...body, base: saved.body.rev };
  for (const [wrong, why] of [[{ title: ' ' }, /название/], [{ scale: 0 }, /масштаб/], [{ scale: null }, /масштаб/], [{ entry: [1e6, 0, 0] }, /вход entry/], [{ doors: [{ ...was.doors[0], node: 'n99' }] }, /нет части n99/], [{ light: 'noon' }, /свет/]] as const) {
    const no = await ask({ ...next, ...wrong });
    assert.equal(no.code, 400);
    assert.match(no.body.error, why);
  }
  assert.equal((await ask({ ...next, id: 'yard' })).code, 400);
  assert.deepEqual(read(dir, 'level.json'), after);

  done.length = 0;
  const [low, high] = [was.box.min[1], was.box.min[1] + 2.5 / was.scale];
  const floors = [{ id: 'floor-1', y: low, name: 'Зал', told: true }, { id: 'floor-2', y: high, name: 'Тайник' }];
  const kept = { ...next, doors: after.doors, cut: null };
  const split = await ask({ ...kept, floors });
  assert.deepEqual([split.code, done], [200, ['saved']], 'nothing moves for a storey');
  assert.deepEqual((await level.forGm())?.level.floors, floors);
  assert.deepEqual((await level.forPlayers())?.level.floors, [{ id: 'floor-1', y: low, name: 'Зал' }, { id: 'floor-2', y: high }], 'a name the GM keeps to himself goes to no player');
  assert.match((await ask({ ...kept, base: split.body.rev, floors: [floors[0]] })).body.error, /floors/);
  assert.equal((await ask({ ...kept, base: split.body.rev })).code, 200);
  assert.deepEqual(read(dir, 'level.json'), after, 'and one level again');

  done.length = 0;
  const wide = await ask({ ...next, scale: was.scale * 2 });
  assert.equal(wide.code, 200);
  assert.deepEqual(done, [[[2, 0.4, 2], 0], 'saved'], 'the figurines go along, up the stairs too');
  assert.equal('cut' in read(dir, 'level.json'), false, 'a roof the page finds itself is left to it');
  done.length = 0;
  assert.equal((await ask({ ...next, base: wide.body.rev, scale: was.scale, turn: 90 })).code, 200);
  const depth = (was.box.max[0] - was.box.min[0]) * was.scale;
  assert.deepEqual(done, [[[0.5, 0.1, Math.round((depth - 0.5) * 1000) / 1000], 90], 'saved'], 'and round the corner with a turn, whatever the size does');
  assert.equal((await maker.ask('level-setup', { ...next, id: 'yard' })).code, 400, 'a scene of code has nothing to set up');
});
