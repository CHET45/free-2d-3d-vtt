// The map of a 2D scene as data, and the scenes the GM makes and sets up from the console, in a folder of the test's own.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { smallOf } from '../shared/map2d.ts';
import type { MapVersion, ScenePage } from '../shared/map2d.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { copyName, readSceneMap } from './map2d.ts';
import { openSceneData, wallsOf } from './scene-data.ts';
import { openScenes, printMap, sceneIdFor, SCENES_MAX } from './scenes.ts';
import type { SceneKind, ScenesOptions } from './scenes.ts';
import { sha256 } from './store/atomic.ts';
import { openBackups } from './store/backups.ts';
import { connectClient, GM_COOKIE, removeScratch, scratch, startTable } from './testkit.ts';

after(removeScratch);

/** The first bytes of a PNG: enough for its size. */
const png = (w: number, h: number, more = ''): Buffer => {
  const b = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return Buffer.concat([b, Buffer.from(more)]);
};
const ASSET = `${'a1'.repeat(10)}.png`;
const WIDE = `${'b2'.repeat(10)}.png`;

const MAP = { v: 1, image: 'map.png', width: 20, grid: { step: 2, offset: [0, 0], show: true, snap: true }, places: [{ id: 'hall', name: 'Зал', note: '', at: [5, 5] }] };

/** What the map settings send. */
const DRAFT = { id: 'inn', title: 'Двор', width: 40, grid: { step: 1.5, offset: [0.5, 0], show: false, snap: true }, places: [{ id: 'place-1', name: 'Колодец', note: 'Вода', at: [3, 4] }] };

function room(name: string, o: Partial<ScenesOptions> = {}, fresh?: (page: ScenePage, players: boolean) => void) {
  const root = scratch(name);
  const scenesDir = path.join(root, 'scenes');
  const campaignDir = path.join(root, 'campaign');
  const inn = path.join(scenesDir, 'inn');
  fs.mkdirSync(inn, { recursive: true });
  fs.mkdirSync(path.join(campaignDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(campaignDir, 'assets', ASSET), png(200, 100));
  fs.writeFileSync(path.join(campaignDir, 'assets', WIDE), png(400, 100));
  fs.writeFileSync(path.join(inn, 'map.png'), png(200, 100));
  fs.writeFileSync(path.join(inn, 'map.json'), JSON.stringify(MAP));
  fs.writeFileSync(path.join(inn, 'meta.json'), '{ "title": "Двор", "music": "rain" }');
  fs.writeFileSync(path.join(inn, 'tokens.json'), '{ "characters": [] }');
  fs.mkdirSync(path.join(scenesDir, 'cave'));
  fs.writeFileSync(path.join(scenesDir, 'cave', 'scene.ts'), '');
  const log: string[] = [];
  const left: string[] = [];
  const kind = (id: string): SceneKind | null => (fs.existsSync(path.join(scenesDir, id, 'scene.ts')) ? '3d' : fs.existsSync(path.join(scenesDir, id, 'map.json')) ? '2d' : null);
  const data = openSceneData({ dir: inn, id: 'inn', secret: 'key', log: (l) => log.push(l), fresh });
  const api = openScenes({
    scenesDir, campaignDir, tmpDir: path.join(root, 'tmp'), backups: openBackups(path.join(campaignDir, 'backups'), () => 1_700_000_000_000),
    current: 'inn', data, list: () => fs.readdirSync(scenesDir).filter((n) => !n.startsWith('_') && kind(n) !== null).sort(), kind,
    settle() {}, fit() {}, floorTaken: () => false, resizing: (run) => run(), saved() {}, canSwitch: true, prepare: async () => null, levelsBuilt: () => true, leave: (to) => left.push(to), log: (l) => log.push(l), ...o,
  });
  const post = async (at: string, body: unknown) => {
    const a = await api.handle('POST', `/gm/api/scenes/${at}`, body);
    assert.ok(a);
    return a;
  };
  return { root, scenesDir, campaignDir, inn, log, left, data, api, post };
}

test('a table whose disk takes nothing does not leave its scene: with the server what it holds in memory would be gone', async () => {
  let [why, builds]: [string | null, number] = ['нет места на диске', 0];
  const r = room('full-disk-switch', { refuses: () => why, prepare: async () => {
    builds++;
    // full by the time the other scene is built
    why = builds === 1 ? 'нет места на диске' : null;
    return null;
  } });
  fs.cpSync(r.inn, path.join(r.scenesDir, 'cave'), { recursive: true });
  const refused = await r.post('switch', { to: 'cave' });
  assert.equal(refused.code, 409);
  assert.match(String((refused.body as { error: string }).error), /Стол остался здесь.*нет места на диске/);
  assert.equal(builds, 0, 'nothing is built for it');
  assert.match(String(await r.api.depart()), /Стол остался здесь/);

  why = null;
  assert.equal((await r.post('switch', { to: 'cave' })).code, 409);
  assert.equal(r.api.going(), null);
  why = null;
  const went = await r.post('switch', { to: 'cave' });
  assert.equal(went.code, 200);
  went.after?.();
  assert.deepEqual(r.left, ['cave']);
});

test('one file that is not written keeps the table on its scene until the GM says to go all the same', async () => {
  let stuck: string | null = null;
  let builds = 0;
  const r = room('one-file-switch', { stuck: async () => stuck, prepare: async () => {
    builds++;
    // held by the time the other scene is built
    stuck = 'characters/rin.json';
    return null;
  } });
  fs.cpSync(r.inn, path.join(r.scenesDir, 'cave'), { recursive: true });
  const late = await r.post('switch', { to: 'cave' });
  assert.deepEqual([late.code, (late.body as { stuck?: string }).stuck, builds], [409, 'characters/rin.json', 1]);
  assert.match(String((late.body as { error: string }).error), /Стол остался здесь: файл characters\/rin\.json не записывается/);
  assert.equal(r.api.going(), null);
  const refused = await r.post('switch', { to: 'cave' });
  assert.deepEqual([refused.code, (refused.body as { stuck?: string }).stuck, builds], [409, 'characters/rin.json', 1], 'nothing is built for it');
  const went = await r.post('switch', { to: 'cave', anyway: true });
  assert.equal(went.code, 200);
  went.after?.();
  assert.deepEqual(r.left, ['cave']);
});

test('a disk that takes nothing holds the table also against «Перейти всё равно»: the next scene could not start', async () => {
  const r = room('full-disk-anyway', { refuses: () => 'нет места на диске', stuck: async () => 'characters/rin.json' });
  fs.cpSync(r.inn, path.join(r.scenesDir, 'cave'), { recursive: true });
  const refused = await r.post('switch', { to: 'cave', anyway: true });
  assert.deepEqual([refused.code, (refused.body as { stuck?: string }).stuck], [409, undefined]);
});

describe('the map of the scene on the table as data', () => {
  test('its rev follows map.json, meta.json and the picture, and nothing else of the folder', async () => {
    const r = room('scene-data');
    const first = await r.data.read() as ScenePage;
    assert.deepEqual(first.size, { w: 20, h: 10 });
    assert.deepEqual(first.picture, { w: 200, h: 100 });
    assert.deepEqual(first.meta, { title: 'Двор' });
    assert.match(first.image, /^\/scene\/picture\/map\.png\?v=[0-9a-f]{12}$/);
    fs.writeFileSync(path.join(r.inn, 'tokens.json'), '{ "characters": [1] }');
    assert.equal((await r.data.read())?.rev, first.rev);
    const revs = new Set([first.rev]);
    const edits: Array<() => void> = [
      () => fs.writeFileSync(path.join(r.inn, 'map.json'), JSON.stringify({ ...MAP, width: 24 })),
      () => fs.writeFileSync(path.join(r.inn, 'meta.json'), '{ "title": "Постоялый двор" }'),
      () => fs.writeFileSync(path.join(r.inn, 'map.png'), png(200, 120, 'more')),
    ];
    for (const edit of edits) {
      edit();
      revs.add((await r.data.read())?.rev ?? '');
    }
    assert.equal(revs.size, 4);
    assert.deepEqual((await r.data.read())?.size, { w: 24, h: 14.4 });
  });

  test('a broken map leaves the last valid one on the table and is told to the GM until it is whole again', async () => {
    const r = room('scene-data-broken');
    const good = await r.data.read();
    fs.writeFileSync(path.join(r.inn, 'map.json'), '{ "v": 1, ');
    assert.deepEqual(await r.data.read(), good);
    await r.data.read();
    assert.equal(r.log.length, 1, r.log.join('\n'));
    const [problem] = r.data.problems();
    assert.equal(problem.file, 'scenes/inn/map.json');
    assert.equal(problem.serving, 'last-good');
    fs.writeFileSync(path.join(r.inn, 'map.json'), JSON.stringify({ ...MAP, width: 30 }));
    assert.equal((await r.data.read())?.size.w, 30);
    assert.deepEqual(r.data.problems(), []);
  });

  test('a file replaced while the map is read is seen at the next ask', async () => {
    const r = room('scene-data-race');
    await r.data.read();
    fs.writeFileSync(path.join(r.inn, 'meta.json'), '{ "title": "Постоялый двор" }');
    // this reading began because of the title; the map is replaced in the middle of it
    const reading = r.data.read();
    const write = (): void => fs.writeFileSync(path.join(r.inn, 'map.json'), JSON.stringify({ ...MAP, width: 48 }));
    await new Promise((go) => setImmediate(go));
    write();
    await reading;
    assert.equal((await r.data.read())?.size.w, 48);
  });

  test('a scene that never had a valid map has none', async () => {
    const r = room('scene-data-none');
    fs.rmSync(path.join(r.inn, 'map.png'));
    assert.equal(await r.data.read(), null);
    assert.equal(r.data.problems()[0].serving, 'nothing');
  });

  test('a place the GM keeps to himself is not in what players get, nor does its edit change their rev', async () => {
    const r = room('scene-data-gm');
    const trap = { id: 'trap', name: 'Засада', note: 'Трое в кустах', at: [2, 2], gm: true };
    const open = await r.data.forPlayers() as ScenePage;
    assert.equal(open.rev, (await r.data.read())?.rev);
    fs.writeFileSync(path.join(r.inn, 'map.json'), JSON.stringify({ ...MAP, places: [...MAP.places, trap] }));
    const full = await r.data.read() as ScenePage;
    assert.deepEqual(full.map.places.map((p) => [p.id, p.gm]), [['hall', undefined], ['trap', true]]);
    assert.notEqual(full.rev, open.rev);
    const now = await r.data.forPlayers() as ScenePage;
    assert.deepEqual(now, open);
    assert.doesNotMatch(JSON.stringify(now), /trap|Засада|кустах/);
    fs.writeFileSync(path.join(r.inn, 'map.json'), JSON.stringify({ ...MAP, places: [...MAP.places, { ...trap, gm: false }] }));
    assert.notEqual((await r.data.forPlayers())?.rev, open.rev);
  });

  test('a save of what only the GM sees is told to his pages alone; one the players see is told to every page', async () => {
    const root = scratch('scene-told');
    const t = await startTable({ campaignDir: path.join(root, 'campaign'), stateDir: path.join(root, 'state'), chronicle: false });
    // as server.mjs joins them
    const r = room('scene-told-files', { saved: () => t.table.sceneSaved(false) }, (page, players) => {
      t.table.mapRead(wallsOf(page));
      t.table.sceneSaved(players);
    });
    try {
      const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
      const others = [await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL }), await connectClient(t.url, { role: 'spectator', protocol: PROTOCOL })];
      let rev = (await r.data.read())?.rev;
      const told = async (more: object): Promise<number[]> => {
        const before = [gm, ...others].map((c) => c.all('scene').length);
        const a = await r.post('map', { ...DRAFT, base: rev, ...more });
        assert.equal(a.code, 200, JSON.stringify(a.body));
        rev = a.body.rev as string;
        for (const c of [gm, ...others]) await c.sync();
        return [gm, ...others].map((c, i) => Math.min(1, c.all('scene').length - before[i]));
      };
      const trap = { id: 'trap', name: 'Засада', note: 'Трое в кустах', at: [2, 2], gm: true };
      assert.deepEqual(await told({}), [1, 1, 1], 'another width of the map');
      assert.deepEqual(await told({ places: [...DRAFT.places, trap] }), [1, 0, 0], 'a place of his own');
      assert.deepEqual(await told({ places: [...DRAFT.places, { ...trap, note: 'Пятеро' }] }), [1, 0, 0], 'his words there');
      assert.deepEqual(await told({ places: [...DRAFT.places, { ...trap, gm: false }] }), [1, 1, 1], 'the place shown to all');
      // a map edited by hand is told the same way
      const file = path.join(r.inn, 'map.json');
      fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), entry: [3, 3] }));
      const before = others.map((c) => c.all('scene').length);
      const heard = gm.next('scene');
      await r.data.read();
      await heard;
      for (const c of others) await c.sync();
      assert.deepEqual(others.map((c) => c.all('scene').length), before, 'the way in is not on their map');
      for (const c of [gm, ...others]) c.close();
    } finally {
      await t.close();
    }
  });

  test('of the files beside the map only the named picture is given', async () => {
    const r = room('scene-data-files');
    assert.equal(r.data.picture('map.png', null), null, 'not before the map is read');
    await r.data.read();
    assert.equal(r.data.picture('map.png', null), path.join(r.inn, 'map.png'));
    for (const name of ['tokens.json', 'map.json', '', '../inn/map.png', 'MAP.PNG', './map.png', 'x/../map.png']) assert.equal(r.data.picture(name, null), null, name);
  });
});

describe('the smaller copy of a large picture', () => {
  const BIG = `${'c3'.repeat(10)}.png`;
  const LESS = `${'d4'.repeat(10)}.webp`;
  const big = png(8000, 5000, 'the yard');
  /** The start of a WebP without loss: enough for its size. */
  const webp = (w: number, h: number, more = ''): Buffer => {
    const b = Buffer.alloc(25);
    b.write('RIFF', 0, 'latin1');
    b.write('WEBPVP8L', 8, 'latin1');
    b[20] = 0x2f;
    b.writeUInt32LE(((w - 1) | ((h - 1) << 14)) >>> 0, 21);
    return Buffer.concat([b, Buffer.from(more)]);
  };
  const less = webp(4096, 2560);
  const large = (name: string, o: Partial<ScenesOptions> = {}) => {
    const r = room(name, o);
    fs.writeFileSync(path.join(r.campaignDir, 'assets', BIG), big);
    fs.writeFileSync(path.join(r.campaignDir, 'assets', LESS), less);
    const save = async (more: object) => r.post('map', { ...DRAFT, base: (await r.data.read())?.rev, ...more });
    return { ...r, save };
  };
  const nameOf = (address: string): string => new URL(address, 'http://x').pathname.split('/').at(-1)!;
  const v = (address: string): string => new URL(address, 'http://x').searchParams.get('v')!;
  const at = (r: ReturnType<typeof room>, address: string): Buffer | null => {
    const file = r.data.picture(nameOf(address), v(address));
    return file ? fs.readFileSync(file) : null;
  };

  test('a large picture laid into the folder by hand gets its copy from the page of the GM once, and the players get it', async () => {
    const spent: string[] = [];
    const r = large('copy-by-hand', { spent: async (id) => void spent.push(id) });
    fs.writeFileSync(path.join(r.inn, 'map.png'), big);
    const before = await r.data.read() as ScenePage;
    assert.equal(before.small, undefined);
    assert.equal((await r.data.forPlayers())?.image, before.image, 'the whole picture, 8000 points long');
    const on = { id: DRAFT.id, rev: before.rev };
    // what is no copy of it, or of no picture of the map, or for another scene or an older map is refused
    const none = await r.post('small', { ...on, image: 'map.png', small: ASSET });
    none.after?.();
    assert.deepEqual([none.code, spent], [400, [ASSET]], 'an upload that is refused is not kept either');
    assert.equal((await r.post('small', { ...on, image: 'other.png', small: LESS })).code, 400);
    assert.equal((await r.post('small', { ...on, image: '../map.png', small: LESS })).code, 400);
    assert.equal((await r.post('small', { ...on, image: 'map.png', small: 'map.png' })).code, 400);
    assert.equal((await r.post('small', { ...on, id: 'another', image: 'map.png', small: LESS })).code, 400);
    assert.equal((await r.post('small', { ...on, rev: 'old', image: 'map.png', small: LESS })).code, 409);
    const made = await r.post('small', { ...on, image: 'map.png', small: LESS });
    const gm = await r.data.read() as ScenePage;
    assert.deepEqual([made.code, made.body], [200, { ok: true, small: gm.small }], 'with its address, for the phone of the GM himself');
    assert.deepEqual(at(r, gm.small!), less);
    const players = await r.data.forPlayers() as ScenePage;
    assert.equal(players.image, gm.small);
    assert.notEqual(players.rev, before.rev, 'the pages of the players take the map anew');
    assert.equal(gm.rev, before.rev, 'the page of the GM, which has the picture itself, goes on');
    // a second page of the GM finds it made
    assert.deepEqual((await r.post('small', { ...on, rev: gm.rev, image: 'map.png', small: LESS })).body, { ok: true, had: true, small: gm.small });
    assert.deepEqual(fs.readdirSync(r.inn).filter((f) => f.startsWith('small-')).length, 1);
  });

  test('the page asks before it draws: for a scene of the project none is wanted, and the upload is told spent once the copy lies there', async () => {
    const spent: string[] = [];
    const r = large('copy-ask', { spent: async (id) => void spent.push(id) });
    fs.writeFileSync(path.join(r.inn, 'map.png'), big);
    const on = { id: DRAFT.id, rev: (await r.data.read())?.rev, image: 'map.png' };
    const asked = await r.post('small', on);
    assert.deepEqual([asked.code, asked.body], [200, { ok: true }]);
    assert.deepEqual(fs.readdirSync(r.inn).filter((f) => f.startsWith('small-')), []);
    const made = await r.post('small', { ...on, small: LESS });
    made.after?.();
    assert.deepEqual([made.code, spent], [200, [LESS]]);
    const again = await r.post('small', on);
    assert.deepEqual([again.body, again.after], [{ ok: true, had: true, small: (await r.data.read())?.small }, undefined]);
    const kit = path.join(r.root, 'kit');
    fs.mkdirSync(kit);
    fs.renameSync(r.inn, path.join(kit, DRAFT.id));
    const theirs = openSceneData({ dir: path.join(kit, DRAFT.id), id: DRAFT.id, secret: 'key', log: () => {} });
    fs.rmSync(path.join(kit, DRAFT.id, fs.readdirSync(path.join(kit, DRAFT.id)).find((f) => f.startsWith('small-'))!));
    const other = large('copy-ask-kit', { kitDir: kit, data: theirs });
    fs.rmSync(other.inn, { recursive: true });
    const no = await other.post('small', { ...on, rev: (await theirs.read())?.rev });
    assert.deepEqual([no.code, no.body], [200, { ok: true, wanted: false }]);
  });

  test('a copy that does not open is written over, one of the other type hides no good one, and a copy taken away is made again', async () => {
    const r = large('copy-damaged');
    fs.writeFileSync(path.join(r.inn, 'map.png'), big);
    const name = copyName(sha256(big), 'webp');
    for (const broken of [name, copyName(sha256(big), 'png')]) fs.writeFileSync(path.join(r.inn, broken), '');
    const before = await r.data.read() as ScenePage;
    assert.equal(before.small, undefined);
    const on = { id: DRAFT.id, rev: before.rev, image: 'map.png', small: LESS };
    for (const _ of [1, 2]) {
      assert.equal((await r.post('small', on)).body.had, undefined);
      assert.deepEqual(at(r, (await r.data.read())!.small!), less);
      fs.rmSync(path.join(r.inn, name));
      assert.equal((await r.data.read())?.small, undefined, 'the next ask sees it is gone');
    }
    fs.writeFileSync(path.join(r.inn, name), less);
    assert.deepEqual(at(r, (await r.data.read())!.small!), less, 'and one laid by hand');
  });

  test('a question about a copy reads no picture again and tells no page of a change', async () => {
    const r = large('copy-question');
    fs.writeFileSync(path.join(r.inn, 'map.png'), big);
    let told = 0;
    const data = openSceneData({ dir: r.inn, id: 'inn', secret: 'key', log() {}, fresh: () => void told++ });
    const page = await data.read() as ScenePage;
    const o = large('copy-question-ask', { data });
    fs.cpSync(r.inn, o.inn, { recursive: true });
    const looked = data.looks.get(path.join(r.inn, 'map.png'));
    assert.ok(looked);
    for (const _ of [1, 2, 3]) assert.deepEqual((await o.post('small', { id: DRAFT.id, rev: page.rev, image: 'map.png' })).body, { ok: true });
    assert.equal(told, 1);
    // another title: the map is read anew, its picture is not
    fs.writeFileSync(path.join(r.inn, 'meta.json'), '{"title":"Другой"}');
    assert.equal((await data.read())?.meta.title, 'Другой');
    assert.equal(data.looks.get(path.join(r.inn, 'map.png')), looked);
    fs.writeFileSync(path.join(r.inn, 'map.png'), png(9000, 5000, 'wider'));
    assert.equal((await data.read())?.picture.w, 9000);
  });

  test('a photo that lies in its file on its side makes an upright map, and takes the copy a page has drawn upright', async () => {
    const r = large('copy-turned');
    // EXIF orientation 6: turned by a quarter
    const turned = [0xff, 0xe1, 0, 34, ...Buffer.from('Exif\0\0MM'), 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
    const jpg = Buffer.from([0xff, 0xd8, ...turned, 0xff, 0xc0, 0, 11, 8, 6048 >> 8, 6048 & 255, 8064 >> 8, 8064 & 255, 1, 1, 0x11, 0, 0xff, 0xd9]);
    fs.writeFileSync(path.join(r.inn, 'map.jpg'), jpg);
    const file = path.join(r.inn, 'map.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), image: 'map.jpg' }));
    const upright = webp(3072, 4096);
    fs.writeFileSync(path.join(r.campaignDir, 'assets', LESS), upright);
    const page = await r.data.read() as ScenePage;
    assert.deepEqual(page.picture, { w: 6048, h: 8064 });
    assert.ok(page.size.h > page.size.w, 'as the browser draws it');
    assert.equal((await r.post('small', { id: DRAFT.id, rev: page.rev, image: 'map.jpg', small: LESS })).code, 200);
    assert.deepEqual(at(r, (await r.data.read())!.small!), upright);
  });

  test('the players get the copy, the GM both, and nothing of the map but the picture is another', async () => {
    const r = large('copy-save');
    const walls = [{ a: [0, 0], b: [12.3, 7] }, { a: [3, 1], b: [3, 2.5], door: 'd1' }];
    assert.equal((await r.save({ asset: BIG, walls })).code, 200);
    const alone = [await r.data.read(), await r.data.forPlayers()] as ScenePage[];
    assert.equal(alone[0].small, undefined);
    assert.equal(alone[1].image, alone[0].image, 'without a copy the players get the picture itself');
    assert.equal((await r.save({ asset: BIG, small: LESS, walls })).code, 200);
    const [gm, players] = [await r.data.read(), await r.data.forPlayers()] as ScenePage[];
    assert.deepEqual(at(r, gm.image), big);
    assert.deepEqual(at(r, gm.small!), less);
    assert.equal(players.image, gm.small);
    assert.equal('small' in players, false);
    // the size in metres, the grid, the places, the walls and the doors are to a digit what they were
    const bare = ({ rev: _, image: _i, small: _s, ...page }: ScenePage) => page;
    assert.deepEqual(bare(gm), bare(alone[0]));
    assert.deepEqual(bare(players), bare(alone[1]));
    assert.deepEqual([gm.size, gm.picture], [{ w: 40, h: 25 }, { w: 8000, h: 5000 }]);
    // the pages begin anew: the players' too
    assert.notEqual(players.rev, alone[1].rev);
    assert.equal(r.data.picture(nameOf(gm.small!), null), null, 'by its whole address alone');
  });

  test('the copy follows the picture: a new one, one laid by hand over it, an earlier version, a copy of the scene, its removal', async () => {
    const r = large('copy-follows');
    await r.save({ asset: BIG, small: LESS });
    const { map, small } = await r.data.read() as ScenePage;
    // another picture has no copy, the earlier one back has its own
    await r.save({ asset: WIDE });
    assert.equal((await r.data.read())?.small, undefined);
    await r.save({ image: map.image });
    assert.equal(nameOf((await r.data.read())!.small!), nameOf(small!));
    // the scene copied and removed takes it along
    assert.equal((await r.post('copy', { id: 'inn', title: 'Ночь' })).body.id, 'noch');
    const night = path.join(r.scenesDir, 'noch');
    const copies = async (dir: string) => { const m = await readSceneMap(dir); return m.ok ? m.value.copies : null; };
    assert.deepEqual(await copies(night), [nameOf(small!)]);
    await r.post('remove', { id: 'noch' });
    assert.equal(fs.existsSync(night), false);
    await r.post('restore', { id: 'noch' });
    assert.deepEqual(await copies(night), [nameOf(small!)]);
    // other bytes under the same name: the old copy would show the players the old map
    fs.writeFileSync(path.join(r.inn, map.image), png(8000, 5000, 'another yard'));
    const now = await r.data.read() as ScenePage;
    assert.equal(now.small, undefined);
    assert.equal((await r.data.forPlayers())?.image, now.image);
  });

  test('a copy that is gone, broken or of another picture is no copy: the picture itself is shown', async () => {
    const r = large('copy-broken');
    const other = `${'e5'.repeat(10)}.webp`;
    fs.writeFileSync(path.join(r.campaignDir, 'assets', other), webp(4096, 4096));
    assert.equal((await r.save({ asset: BIG, small: other })).code, 200);
    assert.equal((await r.data.read())?.small, undefined);
    assert.match(r.log.join('\n'), /копия карты не подошла/);
    await r.save({ asset: BIG, small: LESS, title: 'Двор' });
    const { small, image } = await r.data.read() as ScenePage;
    const file = path.join(r.inn, nameOf(small!));
    for (const bytes of [Buffer.from('not a picture'), webp(100, 80), null]) {
      if (bytes) fs.writeFileSync(file, bytes);
      else fs.rmSync(file);
      const page = await r.data.forPlayers() as ScenePage;
      assert.equal(page.image, image);
    }
  });

  test('the copy of a floor is as secret as its picture, and nothing of either is told with the map', async () => {
    const r = large('copy-floor');
    const floor = { id: 'up', name: 'Чердак', y: 3, places: [] };
    assert.equal((await r.save({ asset: BIG, ground: 'Зал', floors: [{ ...floor, asset: BIG, small: LESS }] })).code, 200);
    const up = `${'f6'.repeat(10)}.png`;
    fs.writeFileSync(path.join(r.campaignDir, 'assets', up), png(8000, 5000, 'the attic'));
    assert.equal((await r.save({ asset: BIG, ground: 'Зал', floors: [{ ...floor, asset: up, small: LESS }] })).code, 200);
    const page = await r.data.read() as ScenePage;
    const { image, small } = page.floors![0];
    assert.deepEqual(at(r, small!), less);
    const open = JSON.stringify(await r.data.forPlayers());
    for (const word of [nameOf(image), nameOf(small!), v(small!), 'Чердак', '"floors"', '"small"']) assert.ok(!open.includes(word), word);
    const wrong = v(small!) === v(image) ? [] : [v(image)];
    for (const mark of [null, '', 'x', ...wrong]) assert.equal(r.data.picture(nameOf(small!), mark), null);
    // what the mark is made of is not enough for the address: another server's differs
    const other = openSceneData({ dir: r.inn, id: 'inn', secret: 'another', log() {} });
    assert.notEqual(v((await other.read())!.floors![0].small!), v(small!));
    const walls = wallsOf(page);
    assert.deepEqual(walls.floors?.[0].view && smallOf(walls.floors[0].view), small);
  });

  test('a new scene of a large picture has its copy from the start', async () => {
    const r = large('copy-new');
    assert.equal((await r.post('new', { title: 'Лес', asset: BIG, small: LESS })).code, 200);
    const read = await readSceneMap(path.join(r.scenesDir, 'les'));
    assert.ok(read.ok);
    assert.match(read.value.copies[0] ?? '', /^small-[0-9a-f]{8}\.webp$/);
    assert.deepEqual(read.value.picture, { w: 8000, h: 5000 });
  });
});

describe('the floors of a map', () => {
  const upstairs = { id: 'up', name: 'Чердак', y: 3, image: 'up.png', places: [{ id: 'chest', name: 'Сундук', note: '', at: [2, 2] }] };
  const floored = (name: string) => {
    const r = room(name);
    fs.writeFileSync(path.join(r.inn, 'up.png'), png(400, 200, 'up'));
    fs.writeFileSync(path.join(r.inn, 'map.json'), JSON.stringify({ ...MAP, ground: 'Зал', floors: [upstairs] }));
    return r;
  };

  test('the GM gets every floor with its picture; a player neither a word of them nor a picture he may not have', async () => {
    const r = floored('scene-floors');
    const page = await r.data.read() as ScenePage;
    assert.deepEqual(page.map.floors?.map((f) => f.name), ['Чердак']);
    assert.deepEqual(page.floors?.map((f) => f.picture), [{ w: 400, h: 200 }]);
    assert.match(page.floors?.[0].image ?? '', /^\/scene\/picture\/up\.png\?v=[0-9a-f]{12}$/);
    const open = await r.data.forPlayers() as ScenePage;
    assert.doesNotMatch(JSON.stringify(open), /up\.png|Чердак|ground|Сундук|floors/);
    // the picture goes by its whole address, and the address cannot be worked out of the file
    const v = new URL(page.floors![0].image, 'http://x').searchParams.get('v');
    for (const wrong of [null, '', 'x', v!.slice(1)]) assert.equal(r.data.picture('up.png', wrong), null);
    assert.equal(r.data.picture('up.png', v), path.join(r.inn, 'up.png'));
    const other = openSceneData({ dir: r.inn, id: 'inn', secret: 'another', log() {} });
    assert.notEqual((await other.read())?.floors?.[0].image, page.floors![0].image);
    // another picture upstairs is news for the GM's page alone
    fs.writeFileSync(path.join(r.inn, 'up.png'), png(600, 300, 'other'));
    assert.notEqual((await r.data.read())?.rev, page.rev);
    assert.equal((await r.data.forPlayers())?.rev, open.rev);
  });

  test('a floor whose picture is gone or of another shape is told by its name', async () => {
    const r = floored('scene-floors-bad');
    fs.writeFileSync(path.join(r.inn, 'up.png'), png(400, 300));
    assert.equal(await r.data.read(), null);
    assert.match(r.data.problems()[0].issues[0].msg, /«Чердак» других пропорций/);
    fs.rmSync(path.join(r.inn, 'up.png'));
    await r.data.read();
    assert.match(r.data.problems()[0].issues[0].msg, /^этаж «Чердак».*не прочитана/);
  });

  test('a save puts a floor with a new picture beside the map, keeps one it had and says which is wrong', async () => {
    const r = room('scenes-floors-save');
    const rev = async () => (await r.data.read())?.rev;
    const floor = { id: 'up', name: 'Чердак', y: 3, places: [], walls: [{ a: [0, 0], b: [5, 0] }], entry: [1, 1] };
    const save = async (floors: object[]) => r.post('map', { ...DRAFT, base: await rev(), ground: 'Зал', floors });
    assert.match(String((await save([{ ...floor, asset: WIDE }])).body.error), /^Картинка этажа «Чердак» других пропорций/);
    assert.match(String((await save([floor])).body.error), /Прежней картинки больше нет/);
    const done = await save([{ ...floor, asset: ASSET }]);
    assert.equal(done.code, 200, JSON.stringify(done.body));
    const saved = await r.data.read() as ScenePage;
    const image = saved.map.floors![0].image;
    assert.match(image, /^map-[0-9a-f]{8}\.png$/);
    assert.ok(fs.existsSync(path.join(r.inn, image)));
    assert.deepEqual(saved.map.floors, [{ ...floor, image }]);
    assert.equal(saved.map.ground, 'Зал');
    assert.match(String((await save([{ ...floor, image, places: [{ id: 'a', name: 'Мост', note: '', at: [39, 30] }] }])).body.error), /«Мост» этажа «Чердак» за краем карты/);
    assert.equal((await save([{ ...floor, image, name: 'Крыша' }])).code, 200);
    assert.equal((await save([])).code, 200);
    assert.equal((await r.data.read())?.map.floors, undefined);
    // the earlier maps come back with the pictures of their floors
    const { versions } = (await r.api.handle('GET', '/gm/api/scenes/versions', null))!.body as { versions: MapVersion[] };
    assert.deepEqual(versions.find((v) => v.map.floors?.[0].name === 'Крыша')?.floors, [saved.floors![0].picture]);
    const crowd = Array.from({ length: 200 }, (_, i) => ({ id: `p${i}`, name: 'Место', note: 'Ж'.repeat(600), at: [1, 1] }));
    const many = [3, 6, 9].map((y) => ({ ...floor, id: `f${y}`, y, image, places: crowd.map((p) => ({ ...p, id: `${p.id}-${y}` })) }));
    assert.match(String((await save(many)).body.error), /слишком длинные/);
  });
});

describe('the scenes of the console', () => {
  test('the list tells the kind of each scene and which one is on the table', async () => {
    const r = room('scenes-list');
    const a = await r.api.handle('GET', '/gm/api/scenes', null);
    const { table, ...body } = a!.body;
    assert.match(String(table), /^[0-9a-f]{12}$/);
    assert.notEqual(table, (await room('scenes-list-other').api.handle('GET', '/gm/api/scenes', null))!.body.table, 'another folder is another campaign');
    assert.deepEqual(body, {
      current: 'inn', canSwitch: true,
      scenes: [{ id: 'cave', title: 'cave', shown: false, kind: '3d', kit: false }, { id: 'inn', title: 'Двор', shown: true, kind: '2d', kit: false }],
      removed: [],
      going: null,
    });
    assert.equal(await r.api.handle('GET', '/gm/api/scenes/other', null), null);
    assert.equal(await r.api.handle('POST', '/gm/api/scenes/other', {}), null);
  });

  test('the order of the scenes is the GM\'s: kept over a restart, a new one last, one that comes back in its place', async () => {
    const r = room('scenes-order');
    for (const id of ['attic', 'yard']) fs.cpSync(r.inn, path.join(r.scenesDir, id), { recursive: true });
    type Row = { id: string; note?: string };
    const ids = async (api = r.api) => ((await api.handle('GET', '/gm/api/scenes', null))!.body.scenes as Row[]).map((s) => s.id);
    assert.deepEqual(await ids(), ['attic', 'cave', 'inn', 'yard'], 'a campaign without an order: by the names of the folders, as before');
    // chosen by a version before the order
    fs.writeFileSync(path.join(r.campaignDir, 'scenes.json'), '{ "shown": ["inn"], "mine": 1 }');
    assert.equal((await r.post('order', { ids: ['yard', 'cave', 'inn', 'attic'] })).code, 200);
    assert.deepEqual(await ids(room('scenes-order-other', { campaignDir: r.campaignDir, scenesDir: r.scenesDir, list: () => ['attic', 'cave', 'inn', 'yard'] }).api), ['yard', 'cave', 'inn', 'attic']);
    assert.equal((await r.post('new', { title: 'Архив', asset: ASSET })).code, 200);
    assert.deepEqual(await ids(), ['yard', 'cave', 'inn', 'attic', 'arkhiv']);
    // a scene removed, then the others moved, a new one made and one hidden: it comes back where it stood
    assert.equal((await r.post('remove', { id: 'yard' })).code, 200);
    assert.equal((await r.post('order', { ids: ['inn', 'cave', 'attic', 'arkhiv', 'inn', 'nowhere', 5] })).code, 200);
    assert.equal((await r.post('copy', { id: 'inn', title: 'Копия', table: false })).code, 200);
    assert.equal((await r.post('shown', { id: 'cave', shown: true })).code, 200);
    assert.deepEqual(await ids(), ['inn', 'cave', 'attic', 'arkhiv', 'kopiya']);
    assert.equal((await r.post('restore', { id: 'yard' })).code, 200);
    assert.deepEqual(await ids(), ['yard', 'inn', 'cave', 'attic', 'arkhiv', 'kopiya']);
    const file = JSON.parse(fs.readFileSync(path.join(r.campaignDir, 'scenes.json'), 'utf8'));
    assert.deepEqual([file.shown, file.mine], [['arkhiv', 'cave', 'inn', 'kopiya', 'yard'], 1]);
    assert.equal((await r.post('order', { ids: 'yard' })).code, 400);
  });

  test('an order another window has changed since is not written over; a scene made meanwhile is no change of it', async () => {
    const r = room('scenes-order-two');
    fs.cpSync(r.inn, path.join(r.scenesDir, 'attic'), { recursive: true });
    const ids = async () => ((await r.api.handle('GET', '/gm/api/scenes', null))!.body.scenes as Array<{ id: string }>).map((s) => s.id);
    const seen = await ids();
    assert.equal((await r.post('order', { ids: ['inn', 'attic', 'cave'], was: seen })).code, 200);
    const late = await r.post('order', { ids: ['cave', 'attic', 'inn'], was: seen });
    assert.equal(late.code, 409);
    assert.match(String(late.body.error), /в другом окне/);
    assert.deepEqual(await ids(), ['inn', 'attic', 'cave']);
    const was = await ids();
    assert.equal((await r.post('new', { title: 'Архив', asset: ASSET })).code, 200);
    assert.equal((await r.post('order', { ids: ['cave', 'inn', 'attic'], was })).code, 200);
    assert.deepEqual(await ids(), ['cave', 'inn', 'attic', 'arkhiv']);
    // a page of the version before says nothing of where it began
    assert.equal((await r.post('order', { ids: ['attic', 'cave', 'inn'] })).code, 200);
  });

  test('a list of the scenes that does not read is told of, and kept in the backups before a change replaces it', async () => {
    const r = room('scenes-list-broken');
    const file = path.join(r.campaignDir, 'scenes.json');
    const get = async () => (await r.api.handle('GET', '/gm/api/scenes', null))!.body;
    assert.equal((await get()).unread, undefined);
    for (const [n, bad] of ['{ "order": ["inn", "cave"', '["inn"]', ''].entries()) {
      fs.writeFileSync(file, bad);
      assert.match(String((await get()).unread), /не читается/);
      assert.equal(fs.readFileSync(file, 'utf8'), bad, 'looking changes nothing');
      assert.equal((await r.post(n ? 'order' : 'shown', n ? { ids: ['inn', 'cave'] } : { id: 'cave', shown: true })).code, 200);
      assert.match(String((await get()).unread), /начаты заново.*backups\/scene-list/);
      const dir = path.join(r.campaignDir, 'backups', 'scene-list', 'scenes');
      const copies = fs.readdirSync(dir);
      assert.equal(copies.length, n + 1);
      assert.ok(copies.some((f) => f.includes('corrupt') && fs.readFileSync(path.join(dir, f), 'utf8') === bad), bad);
      assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')));
    }
    // a good one is not kept each time
    assert.equal((await r.post('order', { ids: ['cave', 'inn'] })).code, 200);
    assert.equal(fs.readdirSync(path.join(r.campaignDir, 'backups', 'scene-list', 'scenes')).length, 3);
    // what is no file of ours at all is not taken for an empty list
    fs.rmSync(file);
    fs.mkdirSync(file);
    assert.equal((await r.post('order', { ids: ['inn', 'cave'] })).code, 500);
    assert.match(String((await get()).unread), /не читается/);
  });

  test('a note to a scene is the GM\'s: a copy has it, one of another window is not lost, and it goes with the scene for good', async () => {
    const r = room('scenes-note');
    type Row = { id: string; note?: string };
    const note = async (id: string) => ((await r.api.handle('GET', '/gm/api/scenes', null))!.body.scenes as Row[]).find((s) => s.id === id)?.note;
    assert.equal((await r.post('note', { id: 'inn', text: 'Хозяин лжёт.\r\n\r\nКлюч под бочкой.\n', was: '' })).code, 200);
    assert.equal(await note('inn'), 'Хозяин лжёт.\n\nКлюч под бочкой.');
    const late = await r.post('note', { id: 'inn', text: 'Другое', was: '' });
    assert.deepEqual([late.code, late.body.note], [409, 'Хозяин лжёт.\n\nКлюч под бочкой.']);
    assert.equal((await r.post('note', { id: 'inn', text: 'Другое', was: late.body.note })).code, 200);
    assert.equal(fs.readdirSync(path.join(r.campaignDir, 'backups', 'scene-notes', 'inn')).length, 1, 'the one before is kept');
    for (const bad of [{ id: 'nowhere', text: 'x' }, { id: '../inn', text: 'x' }, { id: 'inn', text: 'ж'.repeat(16_001) }, { id: 'inn', text: 5 }]) assert.equal((await r.post('note', bad)).code, 400);
    // nothing of it reaches the folder of the scene, which the players' page is made of
    for (const f of fs.readdirSync(r.inn)) assert.ok(!fs.readFileSync(path.join(r.inn, f)).includes('Другое'), f);
    assert.ok(!JSON.stringify(await r.data.read()).includes('Другое'));
    const { id } = (await r.post('copy', { id: 'inn', title: 'Копия', table: false })).body as { id: string };
    assert.equal(await note(id), 'Другое');
    await r.post('remove', { id });
    await r.post('restore', { id });
    assert.equal(await note(id), 'Другое', 'it waits for a removed scene');
    await r.post('remove', { id });
    await r.api.purge([id]);
    assert.deepEqual(fs.readdirSync(path.join(r.campaignDir, 'scene-notes')), ['inn.json']);
    // a file where one of the folders should be keeps nothing back
    const more = (await r.post('copy', { id: 'inn', title: 'Копия', table: false })).body as { id: string };
    await r.post('remove', { id: more.id });
    fs.rmSync(path.join(r.campaignDir, 'masks'), { recursive: true, force: true });
    fs.writeFileSync(path.join(r.campaignDir, 'masks'), 'x');
    assert.equal(await r.api.purge([more.id]), 1, r.log.at(-1) ?? '');
    fs.rmSync(path.join(r.campaignDir, 'masks'));
    assert.equal((await r.post('note', { id: 'inn', text: ' \n', was: 'Другое' })).code, 200);
    assert.equal(await note('inn'), undefined);
    assert.deepEqual(fs.readdirSync(path.join(r.campaignDir, 'scene-notes')), []);
  });

  test('a change called off winds up in its own words, and asking for it twice is no mistake', async () => {
    const r = room('scenes-staying', { prepare: () => new Promise(() => {}) });
    let copied = (): void => {};
    const slow = r.api.inTurn(() => new Promise<void>((done) => { copied = done; }));
    const going = r.post('switch', { to: 'cave' });
    assert.match(r.api.leaving() ?? '', /готовит другую сцену/);
    for (let i = 0; i < 2; i++) assert.equal((await r.post('stay', {})).code, 200);
    for (const [at, body] of [['shown', { id: 'cave', shown: true }], ['switch', { to: 'cave' }]] as const) assert.match(String((await r.post(at, body)).body.error), /^Переход отменяется/);
    copied();
    await slow;
    assert.deepEqual((await going).body, { ok: true, stayed: true });
    assert.equal(r.api.leaving(), null);
    assert.equal((await r.post('stay', {})).code, 409);
  });

  test('the GM writes notes while the next scene is built, and the last one is on the disk before the table leaves', async () => {
    let built = (_: string | null): void => {};
    const r = room('scenes-note-going', { prepare: () => new Promise((done) => { built = done; }) });
    const going = r.post('switch', { to: 'cave' });
    while (r.api.going() === null) await new Promise((go) => setImmediate(go));
    assert.equal((await r.post('shown', { id: 'cave', shown: true })).code, 409);
    const writes = Promise.all([r.post('note', { id: 'cave', text: 'Паук спит.', was: '' }), r.post('order', { ids: ['inn', 'cave'] })]);
    await new Promise((go) => setImmediate(go));
    built(null);
    const a = await going;
    assert.ok(fs.existsSync(path.join(r.campaignDir, 'scene-notes', 'cave.json')));
    assert.deepEqual((await writes).map((w) => w.code), [200, 200]);
    assert.equal(a.code, 200);
    assert.equal((await r.post('note', { id: 'cave', text: 'Поздно', was: 'Паук спит.' })).code, 409);
  });

  test('the folder of a new scene comes out of its title', () => {
    const none = () => false;
    assert.equal(sceneIdFor('Таверна у моста', none), 'taverna-u-mosta');
    assert.equal(sceneIdFor('../../etc/passwd', none), 'etc-passwd');
    assert.equal(sceneIdFor('_new. ', none), 'new');
    assert.equal(sceneIdFor('地図', none), 'scene');
    assert.equal(sceneIdFor('CON', none), 'scene');
    assert.equal(sceneIdFor('Я'.repeat(80), none).length, 32);
    assert.equal(sceneIdFor('Двор', (id) => ['dvor', 'dvor-2'].includes(id)), 'dvor-3');
  });

  test('a new scene is a whole folder the server can play, listed at once, also when the GM keeps a choice of his own', async () => {
    const r = room('scenes-new');
    await r.post('shown', { id: 'cave', shown: true });
    const a = await r.post('new', { title: '  Таверна   у моста ', asset: ASSET });
    assert.deepEqual(a.body, { ok: true, id: 'taverna-u-mosta', title: 'Таверна у моста' });
    const read = await readSceneMap(path.join(r.scenesDir, 'taverna-u-mosta'));
    assert.ok(read.ok);
    assert.equal(read.value.map.width, 30);
    assert.equal(read.value.height, 15);
    assert.deepEqual(read.value.map.places, []);
    const again = await r.post('new', { title: 'Таверна у моста', asset: ASSET });
    assert.equal(again.body.id, 'taverna-u-mosta-2');
    const list = (await r.api.handle('GET', '/gm/api/scenes', null))?.body.scenes as Array<{ id: string; shown: boolean }>;
    assert.deepEqual(list.filter((s) => s.shown).map((s) => s.id), ['cave', 'inn', 'taverna-u-mosta', 'taverna-u-mosta-2']);
    assert.deepEqual(fs.readdirSync(r.scenesDir).filter((n) => n.startsWith('_')), [], 'nothing left aside');
  });

  test('a new scene out of a map file has its size and its walls at once; broken ones leave nothing behind', async () => {
    const r = room('scenes-new-walls');
    const walls = [{ a: [1.5, 1.5], b: [6, 1.5] }, { a: [6, 1.5], b: [7.5, 1.5], door: 'door-a1' }];
    const a = await r.post('new', { title: 'Склеп', asset: ASSET, map: { width: 15, walls } });
    assert.equal(a.code, 200, JSON.stringify(a.body));
    const read = await readSceneMap(path.join(r.scenesDir, 'sklep'));
    assert.ok(read.ok);
    assert.equal(read.value.map.width, 15);
    assert.deepEqual(read.value.map.walls, walls);
    const before = fs.readdirSync(r.scenesDir);
    for (const map of [{ width: -1 }, { width: 15, walls: [{ a: [1, 1] }] }, { width: 15, walls: 'x' }]) assert.equal((await r.post('new', { title: 'Склеп', asset: ASSET, map })).code, 400);
    assert.deepEqual(fs.readdirSync(r.scenesDir), before);
  });


  test('the scenes of the project, when the GM\'s lie apart, are played and copied but never changed', async () => {
    const kitDir = scratch('scenes-kit');
    const put = (id: string) => { fs.mkdirSync(path.join(kitDir, id)); for (const f of ['map.json', 'map.png', 'meta.json']) fs.copyFileSync(path.join(kitDir, 'src', f), path.join(kitDir, id, f)); };
    fs.mkdirSync(path.join(kitDir, 'src'));
    fs.writeFileSync(path.join(kitDir, 'src', 'map.json'), JSON.stringify(MAP));
    fs.writeFileSync(path.join(kitDir, 'src', 'map.png'), png(200, 100));
    fs.writeFileSync(path.join(kitDir, 'src', 'meta.json'), '{ "title": "Пещера" }');
    for (const id of ['grotto', 'inn']) put(id);
    const r = room('scenes-kit-gm', { kitDir, list: () => ['grotto', 'inn', 'yard'], kind: () => '2d', current: 'yard' });
    const listed = (await r.api.handle('GET', '/gm/api/scenes', null))!.body.scenes as Array<{ id: string; title: string; kit: boolean }>;
    assert.deepEqual(listed.map((s) => [s.id, s.title, s.kit]), [['grotto', 'Пещера', true], ['inn', 'Двор', false], ['yard', 'yard', false]]);
    assert.match(String((await r.post('remove', { id: 'grotto' })).body.error), /лежит в папке проекта/);
    // one name in both: no scene stands in for the other
    for (const a of [await r.post('switch', { to: 'inn' }), await r.post('copy', { id: 'inn', title: 'Ещё двор' })]) {
      assert.equal(a.code, 409);
      assert.match(String(a.body.error), /и в папке кампании, и в папке проекта/);
    }
    assert.equal((await r.post('switch', { to: 'grotto' })).code, 200);
    const s = room('scenes-kit-copy', { kitDir, list: () => ['grotto', 'inn'], kind: () => '2d' });
    const copy = await s.post('copy', { id: 'grotto', title: 'Grotto' });
    assert.equal(copy.body.id, 'grotto-2', 'the name of a scene of the project is taken');
    assert.ok(fs.existsSync(path.join(s.scenesDir, 'grotto-2', 'map.png')));
    assert.deepEqual(fs.readdirSync(kitDir).sort(), ['grotto', 'inn', 'src']);
    // its map is not saved over either
    const data = openSceneData({ dir: path.join(kitDir, 'grotto'), id: 'grotto', secret: 'key', log() {} });
    const t = room('scenes-kit-map', { kitDir, current: 'grotto', data, list: () => ['grotto', 'inn'], kind: () => '2d' });
    const saved = await t.post('map', { ...DRAFT, id: 'grotto', base: (await data.read())?.rev });
    assert.match(String(saved.body.error), /Сделайте копию/);
    assert.equal(fs.readFileSync(path.join(kitDir, 'grotto', 'map.json'), 'utf8'), JSON.stringify(MAP));
  });

  test('a scene without a title or a picture, or past the cap, is refused and leaves nothing behind', async () => {
    const r = room('scenes-new-bad');
    const before = fs.readdirSync(r.scenesDir);
    for (const [body, said] of [
      [{ title: ' ', asset: ASSET }, /Дайте сцене название/], [{ title: 5, asset: ASSET }, /Дайте сцене название/],
      [{ title: 'Лес' }, /Картинка не найдена/], [{ title: 'Лес', asset: '../../server/.gm-key' }, /Картинка не найдена/],
      [{ title: 'Лес', asset: `${'c3'.repeat(10)}.png` }, /Картинка не найдена/], [{ title: 'Лес', asset: `${'c3'.repeat(10)}.glb` }, /Картинка не найдена/],
      [null, /Дайте сцене название/],
    ] as Array<[unknown, RegExp]>) {
      const a = await r.post('new', body);
      assert.equal(a.code, 400);
      assert.match(String(a.body.error), said);
    }
    assert.deepEqual(fs.readdirSync(r.scenesDir), before);
    const full = room('scenes-new-full', { list: () => Array.from({ length: SCENES_MAX }, (_, i) => `s${i}`) });
    assert.equal((await full.post('new', { title: 'Лес', asset: ASSET })).code, 409);
  });

  test('the map saved from the console is what the server reads next; the file before goes to backups, other keys of meta.json stay', async () => {
    const r = room('scenes-map');
    const base = (await r.data.read())?.rev;
    const a = await r.post('map', { ...DRAFT, base, title: 'Постоялый двор', subtitle: 'Вечер' });
    assert.equal(a.code, 200, JSON.stringify(a.body));
    const now = await r.data.read() as ScenePage;
    assert.equal(a.body.rev, now.rev);
    assert.notEqual(now.rev, base);
    assert.deepEqual(now.size, { w: 40, h: 20 });
    assert.deepEqual(now.map, { v: 1, image: 'map.png', width: 40, grid: DRAFT.grid, places: DRAFT.places });
    assert.deepEqual(now.meta, { title: 'Постоялый двор', subtitle: 'Вечер' });
    assert.equal(JSON.parse(fs.readFileSync(path.join(r.inn, 'meta.json'), 'utf8')).music, 'rain');
    const kept = path.join(r.campaignDir, 'backups', 'scenes', 'inn');
    const old = fs.readdirSync(kept).map((n) => fs.readFileSync(path.join(kept, n), 'utf8'));
    assert.ok(old.includes(JSON.stringify(MAP)), 'the map before');
    // the same map again writes nothing and keeps its rev
    const same = await r.post('map', { ...DRAFT, base: now.rev, title: 'Постоялый двор', subtitle: 'Вечер' });
    assert.equal(same.body.rev, now.rev);
    assert.equal(fs.readdirSync(kept).length, old.length);
    // the subtitle taken away
    await r.post('map', { ...DRAFT, base: now.rev, title: 'Постоялый двор', subtitle: '' });
    assert.deepEqual((await r.data.read())?.meta, { title: 'Постоялый двор' });
  });

  test('another picture comes beside the old one, and the height follows it', async () => {
    const r = room('scenes-map-picture');
    const base = (await r.data.read())?.rev;
    const a = await r.post('map', { ...DRAFT, base, asset: WIDE });
    assert.equal(a.code, 200, JSON.stringify(a.body));
    const now = await r.data.read() as ScenePage;
    assert.equal(now.map.image, 'map-b2b2b2b2.png');
    assert.deepEqual(now.size, { w: 40, h: 10 });
    assert.ok(fs.existsSync(path.join(r.inn, 'map.png')));
  });

  test('a save is refused after another tab saved, for another scene, and with a map that would not open', async () => {
    const r = room('scenes-map-bad');
    const base = (await r.data.read())?.rev;
    const before = fs.readFileSync(path.join(r.inn, 'map.json'), 'utf8');
    for (const [change, code, said] of [
      [{ base: 'old' }, 409, /в другой вкладке/], [{ id: 'cave' }, 400, /сейчас на столе/], [{ title: '' }, 400, /название/],
      [{ width: 0 }, 400, /^Ширина карты/], [{ width: '40' }, 400, /^Ширина карты/], [{ grid: { step: 0 } }, 400, /^Шаг сетки/],
      [{ places: [{ id: 'a', name: 'Мост', note: '', at: [39, 30] }] }, 400, /«Мост» за краем карты/],
      [{ lamps: [{ at: [39, 30], r: 6 }] }, 400, /^Лампа за краем карты/],
      [{ places: [{ id: 'a', name: '', note: '', at: [1, 1] }] }, 400, /название места/], [{ asset: 'x' }, 400, /Картинка не найдена/],
    ] as Array<[object, number, RegExp]>) {
      const a = await r.post('map', { ...DRAFT, base, ...change });
      assert.equal(a.code, code, JSON.stringify(change).slice(0, 200));
      assert.match(String(a.body.error), said);
    }
    assert.equal(fs.readFileSync(path.join(r.inn, 'map.json'), 'utf8'), before);
    const flat = room('scenes-map-3d', { data: null });
    assert.equal((await flat.post('map', { ...DRAFT, base })).code, 400);
  });

  test('what stands on the map goes along with a new size only when asked, and only once the map is written', async () => {
    const fits: number[][] = [];
    const r = room('scenes-map-fit', { fit: ({ at }) => void fits.push([at([1, 0, 1])[0], at([1, 0, 1])[2]]) });
    const rev = async () => (await r.data.read())?.rev;
    await r.post('map', { ...DRAFT, base: await rev(), width: 30 });
    assert.deepEqual(fits, []);
    await r.post('map', { ...DRAFT, base: 'old', width: 60, carry: true });
    assert.deepEqual(fits, []);
    await r.post('map', { ...DRAFT, base: await rev(), width: 60, carry: true });
    assert.deepEqual(fits, [[2, 2]]);
    await r.post('map', { ...DRAFT, base: await rev(), width: 60, carry: true, asset: WIDE });
    assert.deepEqual(fits[1], [1, 0.5]);
    // the table holds still from before the map is written until it is read again
    const order: string[] = [];
    const width = () => JSON.parse(fs.readFileSync(path.join(r.inn, 'map.json'), 'utf8')).width as number;
    const s = room('scenes-map-still', { fit: () => void order.push('fit'), resizing: async (run) => {
      order.push('hold');
      const done = await run();
      order.push(`free ${(await s.data.read())?.map.width}`);
      return done;
    } });
    await s.post('map', { ...DRAFT, base: (await s.data.read())?.rev, width: 90, carry: true });
    assert.deepEqual(order, ['hold', 'fit', 'free 90']);
    assert.equal(width(), 60);
  });

  test('a floor somebody stands on is not taken off the map; one set at another height tells the table where to', async () => {
    const shifts: Array<[number, number, number | undefined]> = [];
    let taken = true;
    const r = room('scenes-map-floor-shift', { fit: ({ at }) => void shifts.push([at([1, 3, 1])[0], at([1, 3, 1])[2], at([1, 3, 1])[1]]), floorTaken: () => taken });
    const save = async (floors: object[], more: object = {}) => r.post('map', { ...DRAFT, base: (await r.data.read())?.rev, floors, ...more });
    const up = { id: 'up', name: 'Чердак', y: 3, asset: ASSET, places: [] };
    assert.equal((await save([up])).code, 200);
    assert.deepEqual(shifts, [], 'a new floor moves nothing');
    const image = (await r.data.read())!.map.floors![0].image;
    const kept = { id: 'up', name: 'Чердак', y: 4.5, image, places: [] };
    assert.equal((await save([kept])).code, 200);
    assert.deepEqual(shifts, [[1, 1, 4.5]]);
    const no = await save([]);
    assert.equal(no.code, 409);
    assert.match(String((no.body as { msg?: string }).msg ?? JSON.stringify(no.body)), /Чердак/);
    taken = false;
    assert.equal((await save([])).code, 200);
    assert.equal(shifts.length, 2);
  });

  test('a scene that is there is told so, even when the chosen list cannot be written: no second try makes a double', async () => {
    const r = room('scenes-list-busy');
    await r.post('shown', { id: 'cave', shown: true });
    // the list exists and cannot be replaced: its temporary file has nowhere to go
    fs.rmSync(path.join(r.root, 'tmp'), { recursive: true });
    fs.writeFileSync(path.join(r.root, 'tmp'), '');
    const made = await r.post('new', { title: 'Таверна', asset: ASSET });
    assert.equal(made.code, 200);
    assert.match(String(made.body.note), /Показать/);
    const copy = await r.post('copy', { id: 'inn', title: 'Двор ночью' });
    assert.equal(copy.code, 200);
    assert.match(String(copy.body.note), /Показать/);
    assert.equal((await r.post('remove', { id: 'taverna' })).code, 200);
    const back = await r.post('restore', { id: 'taverna' });
    assert.equal(back.code, 200);
    assert.match(String(back.body.note), /Показать/);
    assert.deepEqual(fs.readdirSync(r.scenesDir).sort(), ['cave', 'dvor-nochyu', 'inn', 'taverna']);
  });

  test('a scene is not removed over an earlier one of the same folder, and the refusal says why', async () => {
    const r = room('scenes-remove-taken');
    await r.post('new', { title: 'Таверна', asset: ASSET });
    fs.mkdirSync(path.join(r.campaignDir, 'backups', 'scenes-removed', 'taverna'), { recursive: true });
    const a = await r.post('remove', { id: 'taverna' });
    assert.equal(a.code, 409);
    assert.match(String(a.body.error), /уже есть папка taverna/);
  });

  test('a map that cannot be written changes nothing: neither the name nor the rev', async () => {
    const r = room('scenes-map-busy');
    fs.writeFileSync(path.join(r.root, 'x'), '');
    const base = (await r.data.read())?.rev;
    const busy = openScenes({
      scenesDir: r.scenesDir, campaignDir: r.campaignDir, tmpDir: path.join(r.root, 'x', 'tmp'), backups: openBackups(path.join(r.campaignDir, 'backups'), () => 1_700_000_000_000),
      current: 'inn', data: r.data, list: () => ['inn'], kind: () => '2d', settle() {}, fit() {}, floorTaken: () => false, resizing: (run) => run(), saved() {}, canSwitch: true, prepare: async () => null, levelsBuilt: () => true, leave: () => {}, log: () => {},
    });
    const a = await busy.handle('POST', '/gm/api/scenes/map', { ...DRAFT, base, title: 'Постоялый двор' });
    assert.equal(a?.code, 500);
    assert.match(String(a?.body.error), /^Карта не сохранилась/);
    assert.equal((await r.data.read())?.rev, base);
    const shown = await busy.handle('POST', '/gm/api/scenes/shown', { id: 'inn', shown: false });
    assert.equal(shown?.code, 500);
    assert.match(String(shown?.body.error), /^Список не сохранился/);
    assert.equal(fs.existsSync(path.join(r.campaignDir, 'scenes.json')), false);
  });

  test('the copies of the map and of its name are told apart by their files', async () => {
    const r = room('scenes-map-copies');
    await r.post('map', { ...DRAFT, base: (await r.data.read())?.rev, title: 'Постоялый двор' });
    const names = fs.readdirSync(path.join(r.campaignDir, 'backups', 'scenes', 'inn'));
    assert.deepEqual(names.map((n) => n.split('.')[1]).sort(), ['map', 'meta']);
  });

  test('the table leaves only when a save under way is done, and nothing is written after that', async () => {
    const r = room('scenes-map-leave');
    await r.post('new', { title: 'Лес', asset: ASSET });
    const base = (await r.data.read())?.rev;
    const saved = r.post('map', { ...DRAFT, base });
    const left = r.post('switch', { to: 'les' });
    const late = r.post('map', { ...DRAFT, base, width: 50 });
    const order: string[] = [];
    await Promise.all([saved.then(() => order.push('saved')), left.then(() => order.push('left'))]);
    assert.deepEqual(order, ['saved', 'left']);
    assert.equal((await saved).code, 200);
    assert.equal((await late).code, 409);
    assert.equal((await r.post('new', { title: 'Луг', asset: ASSET })).code, 409);
  });

  test('new scenes left half made by a killed server are removed when this one has the campaign to itself', () => {
    const r = room('scenes-aside');
    for (const n of ['_new-old', '_new-now', '_mine']) fs.mkdirSync(path.join(r.scenesDir, n));
    fs.writeFileSync(path.join(r.scenesDir, '_new-now', 'upload.part'), 'half of a model');
    r.api.sweep();
    assert.deepEqual(fs.readdirSync(r.scenesDir).filter((n) => n.startsWith('_')), ['_mine']);
  });

  test('a copy has its own folder and name, and the figurines only when asked', async () => {
    let settled = 0;
    const r = room('scenes-copy', { settle: () => settled++ });
    fs.mkdirSync(path.join(r.campaignDir, 'tables'));
    fs.writeFileSync(path.join(r.campaignDir, 'tables', 'inn.json'), '{ "v": 1, "scene": "inn", "tokens": [1] }');
    for (const kind of ['walls', 'sketches']) {
      fs.mkdirSync(path.join(r.campaignDir, kind));
      fs.writeFileSync(path.join(r.campaignDir, kind, 'inn.json'), '{ "v": 1, "scene": "inn" }');
    }
    const bare = await r.post('copy', { id: 'inn', title: 'Двор ночью' });
    assert.equal(bare.code, 200, JSON.stringify(bare.body));
    assert.equal(bare.body.id, 'dvor-nochyu');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(r.scenesDir, 'dvor-nochyu', 'meta.json'), 'utf8')), { title: 'Двор ночью', music: 'rain' });
    assert.ok((await readSceneMap(path.join(r.scenesDir, 'dvor-nochyu'))).ok);
    assert.equal(fs.existsSync(path.join(r.campaignDir, 'tables', 'dvor-nochyu.json')), false);
    assert.equal(settled, 0);
    const full = await r.post('copy', { id: 'inn', title: 'Двор ночью', table: true });
    assert.equal(full.body.id, 'dvor-nochyu-2');
    assert.equal(settled, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(r.campaignDir, 'tables', 'dvor-nochyu-2.json'), 'utf8')), { v: 1, scene: 'dvor-nochyu-2', tokens: [1] });
    assert.equal(fs.existsSync(path.join(r.campaignDir, 'sketches', 'dvor-nochyu-2.json')), true);
    assert.equal(fs.existsSync(path.join(r.campaignDir, 'walls', 'dvor-nochyu-2.json')), false, 'the copy starts unexplored');
    for (const [body, said] of [[{ id: 'cave', title: 'Пещера' }, /из кода/], [{ id: 'nowhere', title: 'x' }, /Нет такой/], [{ id: 'inn', title: ' ' }, /название/]] as Array<[object, RegExp]>) {
      const a = await r.post('copy', body);
      assert.equal(a.code, 400);
      assert.match(String(a.body.error), said);
    }
    assert.deepEqual(fs.readdirSync(r.scenesDir).filter((n) => n.startsWith('_')), []);
  });

  test('a removed scene waits in the backups with its figurines and comes back whole; its name is not taken meanwhile', async () => {
    const r = room('scenes-remove');
    await r.post('new', { title: 'Лес', asset: ASSET });
    fs.mkdirSync(path.join(r.campaignDir, 'tables'));
    fs.writeFileSync(path.join(r.campaignDir, 'tables', 'les.json'), '{ "v": 1, "scene": "les", "tokens": [] }');
    // the start of its last session with the copies before a return, and those of a scene that is only named alike
    const sessions = path.join(r.campaignDir, '.runtime', 'play-sessions');
    const theirs: Record<string, string> = { 'les.json': 'les', 'les.corrupt.json': '', 'before-reset-les-12.json': 'les', 'before-reset-les-7.json': 'before-reset-les-7', 'les-2.json': 'les-2', 'les.fog-0123456789abcdef.bin': '', 'before-reset-les-12.fog.bin': '', 'les-2.fog-0123456789abcdef.bin': '' };
    fs.mkdirSync(sessions, { recursive: true });
    for (const [file, scene] of Object.entries(theirs)) fs.writeFileSync(path.join(sessions, file), `{"v":1,"scene":"${scene}","at":1}`);
    const kept = () => fs.readdirSync(sessions).sort();
    assert.equal((await r.post('remove', { id: 'inn' })).code, 409);
    assert.equal((await r.post('remove', { id: 'cave' })).code, 400);
    assert.equal((await r.post('remove', { id: 'les' })).code, 200);
    assert.deepEqual(kept(), ['before-reset-les-7.json', 'les-2.fog-0123456789abcdef.bin', 'les-2.json'], 'what is kept of its sessions waits with it');
    const list = async () => (await r.api.handle('GET', '/gm/api/scenes', null))?.body as { scenes: Array<{ id: string }>; removed: unknown };
    assert.deepEqual((await list()).scenes.map((s) => s.id), ['cave', 'inn']);
    assert.deepEqual((await list()).removed, [{ id: 'les', title: 'Лес' }]);
    assert.equal((await r.post('new', { title: 'Лес', asset: ASSET })).body.id, 'les-2');
    assert.equal((await r.post('restore', { id: 'les' })).code, 200);
    assert.deepEqual((await list()).removed, []);
    assert.deepEqual(kept(), Object.keys(theirs).sort(), 'and so do they');
    assert.ok(!fs.existsSync(path.join(r.scenesDir, 'les', 'play-sessions')));
    assert.ok((await readSceneMap(path.join(r.scenesDir, 'les'))).ok);
    assert.equal((await r.post('restore', { id: 'les' })).code, 400);
    assert.equal((await r.post('restore', { id: '../../x' })).code, 400);
    // figurines of a folder somebody deleted by hand do not land on a new map
    fs.rmSync(path.join(r.scenesDir, 'les'), { recursive: true });
    assert.equal((await r.post('new', { title: 'Лес', asset: ASSET })).body.id, 'les-3');
    // thrown away for good a scene takes what is kept of its sessions along, also what a removal had to leave behind
    assert.equal((await r.post('remove', { id: 'les-2' })).code, 200);
    assert.ok(!kept().includes('les-2.json'));
    fs.writeFileSync(path.join(sessions, 'les-2.json'), '{}');
    assert.equal(await r.api.purge(['les-2']), 1);
    assert.deepEqual(kept(), Object.keys(theirs).filter((f) => !f.startsWith('les-2.')).sort());
  });

  test('an earlier map is listed once with its picture, and saved again brings both back', async () => {
    let now = 1_700_000_000_000;
    const r = room('scenes-versions');
    const api = openScenes({
      scenesDir: r.scenesDir, campaignDir: r.campaignDir, tmpDir: path.join(r.root, 'tmp'), backups: openBackups(path.join(r.campaignDir, 'backups'), () => (now += 60_000)),
      current: 'inn', data: r.data, list: () => ['inn'], kind: () => '2d', settle() {}, fit() {}, floorTaken: () => false, resizing: (run) => run(), saved() {}, canSwitch: true, prepare: async () => null, levelsBuilt: () => true, leave: () => {}, log: () => {},
    });
    const rev = async () => (await r.data.read())?.rev;
    const save = async (more: object) => api.handle('POST', '/gm/api/scenes/map', { ...DRAFT, base: await rev(), ...more });
    const versions = async () => (await api.handle('GET', '/gm/api/scenes/versions', null))?.body.versions as Array<{ at: number; map: typeof MAP; picture: object }>;
    assert.deepEqual(await versions(), []);
    assert.equal((await save({ asset: WIDE }))?.code, 200);
    assert.equal((await save({ width: 60 }))?.code, 200);
    const list = await versions();
    assert.deepEqual(list.map((v) => [v.map.image, v.map.width, v.picture]), [['map-b2b2b2b2.png', 40, { w: 400, h: 100 }], ['map.png', 20, { w: 200, h: 100 }]]);
    assert.ok(list[0].at > list[1].at);
    const { width, grid, places, image } = list[1].map;
    assert.equal((await save({ width, grid, places, image }))?.code, 200);
    assert.deepEqual((await r.data.read())?.map, MAP);
    assert.ok(!(await versions()).some((v) => v.map.width === 20), 'the one on the table is no earlier version');
    for (const bad of ['gone.png', '../map.png', 'tokens.json']) assert.equal((await save({ image: bad }))?.code, 400, bad);
  });

  test('two saves from the same state: the first is kept, the second is refused', async () => {
    const r = room('scenes-map-race');
    const base = (await r.data.read())?.rev;
    const [a, b] = await Promise.all([r.post('map', { ...DRAFT, base }), r.post('map', { ...DRAFT, base, width: 50 })]);
    assert.deepEqual([a.code, b.code], [200, 409]);
    assert.equal((await r.data.read())?.size.w, 40);
  });

  test('a 2D scene whose map does not open is refused before the table leaves this one', async () => {
    const r = room('scenes-switch');
    await r.post('new', { title: 'Лес', asset: ASSET });
    const ok = await r.post('switch', { to: 'les' });
    assert.equal(ok.code, 200);
    assert.deepEqual(r.left, [], 'not before the answer is sent');
    ok.after?.();
    assert.deepEqual(r.left, ['les']);
    const other = room('scenes-switch-bad');
    await other.post('new', { title: 'Лес', asset: ASSET });
    fs.writeFileSync(path.join(other.scenesDir, 'les', 'map.json'), '{}');
    const a = await other.post('switch', { to: 'les' });
    assert.equal(a.code, 409);
    assert.match(String(a.body.error), /«Лес» не собирается, стол остался здесь/);
    assert.equal((await other.post('switch', { to: 'nowhere' })).code, 400);
  });

  test('the printed map reads back the same', () => {
    const m = { ...MAP, v: 1 as const, grid: { ...MAP.grid, offset: [0, 0] as [number, number] }, places: [{ id: 'a', name: 'А "б"', note: 'x\ny', at: [1, 2] as [number, number] }],
      walls: [{ a: [0, 0] as [number, number], b: [1, 0] as [number, number], low: true as const }], pass: true as const, entry: [1, 2] as [number, number], sight: 9, dark: 'night' as const, lamps: [{ at: [3, 4] as [number, number], r: 6 }], wallHeight: 2.7, ground: 'Зал',
      floors: [{ id: 'up', name: 'Чердак', y: 3, image: 'up.png', places: [], walls: [{ a: [0, 0] as [number, number], b: [1, 0] as [number, number], door: 'd' }], lamps: [{ at: [2, 2] as [number, number], r: 3 }], entry: [1, 1] as [number, number] }, { id: 'top', name: 'Крыша', y: 6, image: 'top.png', places: [] }] };
    assert.deepEqual(JSON.parse(printMap(m).toString('utf8')), m);
    assert.deepEqual(JSON.parse(printMap({ ...m, places: [] }).toString('utf8')).places, []);
  });
});
