// «Место на диске»: a picture goes only when nothing names it, a removed scene only after its month.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import type { AssetId, AssetMeta } from '../shared/model.ts';
import type { PicturesLook, StorageLook } from '../shared/protocol.ts';
import { openScenes } from './scenes.ts';
import { openPictures, REMOVED_DAYS } from './pictures.ts';
import { openStorage } from './storage.ts';
import { openBackups } from './store/backups.ts';
import { assetKind } from '../shared/ids.ts';
import { removeScratch, scratch } from './testkit.ts';

after(removeScratch);

const DAY = 86_400_000;
const id = (c: string, ext = 'png') => `${c.repeat(20)}.${ext}`;
const MAP = (image: string) => JSON.stringify({ v: 1, image, width: 20, grid: { step: 2, offset: [0, 0], show: true, snap: true }, places: [] });

function table(name: string) {
  const root = scratch(name);
  const at = (...p: string[]) => path.join(root, ...p);
  const put = (file: string, text: string, daysAgo = 10) => {
    fs.mkdirSync(path.dirname(at(file)), { recursive: true });
    fs.writeFileSync(at(file), text);
    const t = new Date(Date.now() - daysAgo * DAY);
    fs.utimesSync(at(file), t, t);
  };
  let now = Date.now();
  let onSettle = () => {};
  const log: string[] = [];
  const list = (): AssetMeta[] => (fs.existsSync(at('campaign/assets')) ? fs.readdirSync(at('campaign/assets')) : []).filter((n) => n !== 'index.json')
    .map((n) => ({ id: n, kind: assetKind(n), bytes: fs.statSync(at('campaign/assets', n)).size, name: n, by: 'gm', at: fs.statSync(at('campaign/assets', n)).mtimeMs }));
  const scenesDir = at('scenes');
  const flat = () => fs.readdirSync(scenesDir).filter((n) => fs.existsSync(at('scenes', n, 'map.json')));
  const shelf = openScenes({
    scenesDir, campaignDir: at('campaign'), tmpDir: at('tmp'), backups: openBackups(at('campaign/backups'), Date.now), current: 'inn', data: null,
    list: () => fs.readdirSync(scenesDir), kind: (s) => (flat().includes(s) ? '2d' : '3d'),
    settle() {}, fit() {}, floorTaken: () => false, resizing: (run) => run(), saved() {}, canSwitch: true, prepare: async () => null, levelsBuilt: () => true, leave() {}, log: (l) => log.push(l),
  });
  const assetsDir = at('campaign/assets');
  const pictures = openPictures({
    campaignDir: at('campaign'), scenesDir, stateDir: at('state'), scenes: flat, shelf, assets: list,
    drop: async (ids, to) => { const gone = list().filter((a) => ids.includes(a.id)); for (const g of gone) fs.renameSync(path.join(assetsDir, g.id), path.join(to, g.id)); return gone; },
    take: async (file) => { fs.renameSync(file, path.join(assetsDir, path.basename(file))); return { ok: true, value: list().find((a) => a.id === path.basename(file))!, warnings: [] }; },
    settle: () => onSettle(), clock: () => now, log: (l) => log.push(l),
  });
  let recording: string | null = null;
  const api = openStorage({ campaignDir: at('campaign'), pictures, shelf, assets: list, recording: () => recording, clock: () => now, log: (l) => log.push(l) });
  put('scenes/inn/map.json', MAP('map-aaaaaaaa.png'));
  return {
    at, put, log, shelf, api, pictures,
    shown: async () => (await pictures.handle('GET', '/gm/api/pictures', null))?.body as unknown as PicturesLook,
    act: async (what: string, body: object = {}) => pictures.handle('POST', `/gm/api/pictures/${what}`, body),
    later: (days: number) => { now += days * DAY; },
    record: (file: string | null) => { recording = file; }, settling: (f: () => void) => { onSettle = f; },
    look: async () => (await api.handle('GET', '/gm/api/storage'))?.body as unknown as StorageLook,
    clean: async () => { const a = await api.handle('POST', '/gm/api/storage/pictures'); return { code: a?.code, files: a?.body.files }; },
    left: () => fs.readdirSync(at('campaign/assets')).filter((n) => n !== 'index.json').map((n) => n[0]).sort().join(''),
  };
}

test('a picture that any file still names stays: a sheet, a scene not on the table, an earlier version, a record, the memory of the server', async () => {
  const t = table('storage-used');
  for (const c of ['1', '2', '3', '4', '5', '6', '7', '8']) t.put(`campaign/assets/${id(c)}`, 'x'.repeat(100));
  t.put(`campaign/assets/${id('9', 'glb')}`, 'model');
  t.put(`campaign/assets/${id('c')}`, 'x', 0);
  t.put('campaign/assets/index.json', JSON.stringify({ items: { [id('7')]: {}, [id('8')]: {} } }));
  t.put('campaign/backups/assets/index/20261201-101010.json', id('8'));
  t.put('campaign/.runtime/tmp/index.json.1.1.0a1b2c3d.tmp', id('8'));
  t.put('campaign/characters/a.json', JSON.stringify({ portrait: id('1') }));
  t.put('campaign/objects/yard.json', JSON.stringify({ top: id('2') }));
  t.put('campaign/backups/characters/a/20261201-101010.json', JSON.stringify({ portrait: id('3') }));
  t.put('campaign/chronicle/2026-12-01-1.jsonl', `{"portrait":"${id('4')}"}\n`);
  t.put('scenes/crypt/scene.ts', `const url = '/media/${id('5')}';`);
  t.settling(() => t.put('campaign/tables/inn.json', JSON.stringify({ t: id('6') })));
  const look = await t.look();
  assert.deepEqual(look.unused, { files: 2, bytes: 200 }, 'the index and its copies are no use of a picture');
  assert.equal(look.models.files, 1);
  assert.deepEqual(await t.clean(), { code: 200, files: 2 });
  assert.equal(t.left(), '1234569c', 'the model and the picture of today stay too');
  assert.equal((await t.look()).unused.files, 0);
});

test('the sizes come without the search for unused pictures, and say that it is still to come', async () => {
  const t = table('storage-sizes');
  for (const c of ['1', '2']) t.put(`campaign/assets/${id(c)}`, 'x'.repeat(100));
  t.put('campaign/characters/a.json', JSON.stringify({ portrait: id('1') }));
  const quick = (await t.api.handle('GET', '/gm/api/storage/sizes'))?.body as unknown as StorageLook;
  const whole = await t.look();
  assert.equal(quick.searching, true);
  assert.deepEqual([quick.pictures, quick.copies, quick.unused.files], [whole.pictures, whole.copies, 0]);
  assert.deepEqual([whole.unused.files, whole.searching], [1, undefined]);
  assert.equal(await t.api.handle('POST', '/gm/api/storage/sizes'), null);
});

test('of the pictures a map had, those of the map and of its kept versions stay', async () => {
  const t = table('storage-maps');
  for (const c of ['aaaaaaaa', 'bbbbbbbb', 'cccccccc']) t.put(`scenes/inn/map-${c}.png`, 'xxxx');
  t.put('scenes/inn/map.png', 'mine');
  t.put('campaign/backups/scenes/inn/20261201-101010.map.json', MAP('map-bbbbbbbb.png'));
  assert.deepEqual((await t.look()).unused, { files: 1, bytes: 4 });
  assert.equal((await t.clean()).files, 1);
  assert.deepEqual(fs.readdirSync(t.at('scenes/inn')).sort(), ['map-aaaaaaaa.png', 'map-bbbbbbbb.png', 'map.json', 'map.png']);
});

test('while a file cannot be read, nothing is thrown away', async () => {
  const t = table('storage-unread');
  t.put(`campaign/assets/${id('1')}`, 'x');
  t.settling(() => { throw new Error('EBUSY'); });
  const a = await t.api.handle('POST', '/gm/api/storage/pictures');
  assert.equal(a?.code, 500);
  assert.match(String(a?.body.error), /не читается/);
  assert.equal(t.left(), '1');
});

test('a scene removed a month ago goes with its figurines, a later one waits', async () => {
  const t = table('storage-scenes');
  for (const s of ['old', 'new']) {
    t.put(`scenes/${s}/map.json`, MAP('map.png'));
    for (const kind of ['tables', 'objects', 'masks', 'backups/tables', 'backups/scenes']) t.put(`campaign/${kind}/${s}${kind.startsWith('b') ? '/20261201-101010' : ''}.json`, '{}');
  }
  assert.equal((await t.shelf.handle('POST', '/gm/api/scenes/remove', { id: 'old' }))?.code, 200);
  const look = await t.look();
  assert.deepEqual([look.removed.map((s) => s.id), look.old.files], [['old'], 0]);
  assert.equal((await t.api.handle('POST', '/gm/api/storage/scenes'))?.body.files, 0);
  t.later(REMOVED_DAYS + 1);
  assert.equal((await t.look()).old.files, 1);
  assert.equal((await t.api.handle('POST', '/gm/api/storage/scenes'))?.body.files, 1);
  const names = (dir: string) => fs.readdirSync(t.at(dir));
  assert.deepEqual([names('campaign/tables'), names('campaign/objects'), names('campaign/masks'), names('campaign/backups/tables'), names('campaign/backups/scenes-removed')],
    [['new.json'], ['new.json'], ['new.json'], ['new'], []]);
});

test('what was cleaned away lies in the bin under its name and comes back; after its month it may go for good', async () => {
  const t = table('pictures-bin');
  t.put(`campaign/assets/${id('1')}`, 'one');
  t.put('scenes/inn/map-aaaaaaaa.png', 'map');
  t.put('scenes/inn/map-bbbbbbbb.png', 'was');
  assert.equal((await t.clean()).files, 2);
  assert.equal(t.left(), '');
  const { bin, items } = await t.shown();
  assert.deepEqual(bin.map((p) => [p.id, p.scene, p.bytes]).sort(), [[id('1'), null, 3], ['map-bbbbbbbb.png', 'inn', 3]].sort());
  assert.deepEqual(items.map((p) => p.id), ['map-aaaaaaaa.png']);
  assert.deepEqual((await t.look()).bin, { files: 2, bytes: 6 });
  assert.equal(t.pictures.file(bin.find((p) => p.scene)!.url), t.at('campaign/backups/assets-removed/inn/map-bbbbbbbb.png'));

  assert.equal((await t.act('restore', { id: id('1') }))?.code, 200);
  assert.equal((await t.act('restore', { id: 'map-bbbbbbbb.png', scene: 'inn' }))?.code, 200);
  assert.equal(t.left(), '1');
  assert.ok(fs.existsSync(t.at('scenes/inn/map-bbbbbbbb.png')));
  assert.deepEqual((await t.shown()).bin, []);
  assert.deepEqual(fs.readdirSync(t.at('campaign/backups/assets-removed/inn')), [], 'its note went too');
  assert.equal((await t.clean()).files, 0, 'what came back today is as new as an upload');

  assert.equal((await t.act('remove', { id: id('1') }))?.code, 200, 'the GM may still remove it himself');
  await t.act('purge');
  assert.equal((await t.shown()).bin.length, 1, 'not before its month');
  t.later(REMOVED_DAYS + 1);
  await t.act('purge');
  assert.equal((await t.shown()).bin.length, 0);
});

test('the smaller copy of a map goes to the bin, back and for good with its picture, and is never listed', async () => {
  const t = table('pictures-copy');
  t.put('scenes/inn/map-aaaaaaaa.png', 'map');
  t.put('scenes/inn/small-aaaaaaaa.webp', 'map less');
  t.put('scenes/inn/map-bbbbbbbb.png', 'was');
  t.put('scenes/inn/small-bbbbbbbb.webp', 'was less');
  const here = () => fs.readdirSync(t.at('scenes/inn')).sort();
  const all = here();
  assert.deepEqual((await t.shown()).items.map((p) => p.id).sort(), ['map-aaaaaaaa.png', 'map-bbbbbbbb.png']);
  assert.equal((await t.clean()).files, 1);
  assert.deepEqual(here(), ['map-aaaaaaaa.png', 'map.json', 'small-aaaaaaaa.webp']);
  assert.deepEqual((await t.shown()).bin.map((p) => p.id), ['map-bbbbbbbb.png']);
  assert.equal((await t.act('restore', { id: 'map-bbbbbbbb.png', scene: 'inn' }))?.code, 200);
  assert.deepEqual(here(), all);
  assert.equal((await t.act('remove', { id: 'map-bbbbbbbb.png', scene: 'inn' }))?.code, 200);
  t.later(REMOVED_DAYS + 1);
  assert.equal((await t.act('purge'))?.code, 200);
  assert.deepEqual(fs.readdirSync(t.at('campaign/backups/assets-removed/inn')), []);
});

test('the list says who uses a picture, and one in use cannot be removed', async () => {
  const t = table('pictures-uses');
  for (const c of ['1', '2', '3']) t.put(`campaign/assets/${id(c)}`, 'x');
  t.put('campaign/characters/rin.json', JSON.stringify({ name: 'Рин', portrait: id('1') }));
  t.put('campaign/tables/inn.json', JSON.stringify({ tokens: [id('1')] }));
  t.put('campaign/objects/inn.json', JSON.stringify({ top: id('1') }));
  t.put('campaign/backups/characters/rin/20261201-101010.json', id('2'));
  t.put('campaign/chronicle/1.jsonl', id('2'));
  t.put('scenes/inn/meta.json', JSON.stringify({ title: 'Двор' }));
  t.put('scenes/inn/map-aaaaaaaa.png', 'map');
  const { items } = await t.shown();
  const uses = (i: string) => items.find((p) => p.id === i)!.uses.map((u) => `${u.what} ${u.name}`.trim()).sort();
  assert.deepEqual(uses(id('1')), ['char Рин', 'scene Двор']);
  assert.deepEqual(uses(id('2')), ['copy', 'record']);
  assert.deepEqual(uses(id('3')), []);
  assert.deepEqual(uses('map-aaaaaaaa.png'), ['scene Двор']);
  assert.equal((await t.act('remove', { id: id('1') }))?.code, 409);
  assert.equal((await t.act('remove', { id: 'map-aaaaaaaa.png', scene: 'inn' }))?.code, 409);
  assert.equal((await t.act('remove', { id: id('2') }))?.code, 200, 'one that only copies remember may go');
  assert.equal(t.left(), '13');
});

test('a track is counted apart, never cleaned away by itself, and does not go while it plays', async () => {
  const t = table('sounds');
  t.put(`campaign/assets/${id('1', 'mp3')}`, 'xx');
  t.put(`campaign/assets/${id('2', 'ogg')}`, 'x');
  t.put(`campaign/sound.json`, JSON.stringify({ v: 1, music: { asset: id('1', 'mp3') } }));
  const l = await t.look();
  assert.deepEqual([l.sounds, l.pictures.files, l.unused.files], [{ files: 2, bytes: 3 }, 0, 0]);
  assert.deepEqual((await t.shown()).items.map((p) => p.sound), [true, true]);
  assert.equal((await t.clean()).files, 0);
  const refused = await t.act('remove', { id: id('1', 'mp3') });
  assert.equal(refused?.code, 409);
  assert.match(String(refused?.body.error), /сейчас играет/);
  assert.equal((await t.act('remove', { id: id('2', 'ogg') }))?.code, 200);
  assert.equal((await t.shown()).bin[0].sound, true);
  assert.equal((await t.act('restore', { id: id('2', 'ogg') }))?.code, 200);
  assert.equal(t.left(), '12');
});

test('no address leads out of the folders of the pictures', () => {
  const { pictures } = table('pictures-paths');
  for (const at of ['map/inn/../map.json', 'map/inn/map.json', 'map/../campaign/a.png', 'map/other/a.png', 'bin/../x.png', 'bin/inn/a.png', 'bin/index.json', 'map/inn/a.png/b']) {
    assert.equal(pictures.file(`/gm/api/pictures/${at}`), null, at);
  }
  assert.equal(pictures.file('/scene/map.json'), null);
  assert.ok(pictures.file('/gm/api/pictures/map/inn/map.png'));
});

/** A recorded session of one part as the chronicle writes it: its first line names it. */
const session = (name: string, day: number) => `{"kind":"session","session":"${name}","part":1,"scene":"inn","title":"Таверна","started":"2026-11-${String(day).padStart(2, '0')}T18:00:00.000Z","at":${day}}\n{"kind":"end","at":${day + 1}}\n`;

test('the records of sessions: the newest ten and the one being recorded stay, and nothing else of the folder is touched', async () => {
  const t = table('storage-records');
  for (let d = 1; d <= 13; d++) t.put(`campaign/chronicle/2026-11-${String(d).padStart(2, '0')}-1.jsonl`, session(`2026-11-${String(d).padStart(2, '0')}-1`, d));
  // a second part of the oldest session, the GM's own notes, a file that only looks like a record
  t.put('campaign/chronicle/2026-11-01-2.jsonl', '{"kind":"session","session":"2026-11-01-1","part":2,"scene":"inn","title":"Таверна","started":"2026-11-01T18:00:00.000Z","at":5}\n');
  t.put('campaign/chronicle/notes.txt', 'mine');
  t.put('campaign/chronicle/2026-11-05-9.jsonl', 'not a record of the table');
  // the session of the second day is being recorded right now (a table that went on after a restart)
  t.record(t.at('campaign/chronicle/2026-11-02-1.jsonl'));
  const look = await t.look();
  assert.equal(look.records?.sessions, 13);
  assert.equal(look.keepRecords, 10);
  assert.deepEqual([look.oldRecords?.sessions, look.oldRecords?.files], [2, 3]);
  const gone = await t.api.handle('POST', '/gm/api/storage/records');
  assert.equal(gone?.code, 200);
  assert.equal(gone?.body.files, 2);
  const left = fs.readdirSync(t.at('campaign/chronicle')).sort();
  for (const kept of ['2026-11-02-1.jsonl', '2026-11-04-1.jsonl', '2026-11-13-1.jsonl', 'notes.txt', '2026-11-05-9.jsonl']) assert.ok(left.includes(kept), kept);
  for (const removed of ['2026-11-01-1.jsonl', '2026-11-01-2.jsonl', '2026-11-03-1.jsonl']) assert.ok(!left.includes(removed), removed);
  assert.equal((await t.look()).oldRecords?.sessions, 0);
  // nothing goes for good at once: the records wait in a bin of the backups for the days of every bin
  const bin = t.at('campaign/backups/chronicle-removed');
  assert.deepEqual(fs.readdirSync(bin).sort(), ['2026-11-01-1.jsonl', '2026-11-01-2.jsonl', '2026-11-03-1.jsonl']);
  // a month later they go for good as soon as the GM looks, and the next cleaning bins the next old session
  t.later(29);
  await t.look();
  assert.equal(fs.readdirSync(bin).length, 3);
  t.later(2);
  await t.look();
  assert.deepEqual(fs.readdirSync(bin), []);
  t.put('campaign/chronicle/2026-11-14-1.jsonl', session('2026-11-14-1', 14));
  await t.api.handle('POST', '/gm/api/storage/records');
  assert.deepEqual(fs.readdirSync(bin), ['2026-11-04-1.jsonl']);
});

test('an upload that has done its work goes for good; one that is named, or was there before, stays', async () => {
  const t = table('storage-spent');
  for (const [c, days] of [['1', 0], ['2', 0], ['3', 1]] as const) t.put(`campaign/assets/${id(c)}`, 'x', days);
  t.put('campaign/characters/mio.json', JSON.stringify({ name: 'Мио', portrait: id('2') }));
  for (const c of ['1', '2', '3']) await t.pictures.spent(id(c) as AssetId);
  assert.equal(t.left(), '23');
  assert.deepEqual(await t.pictures.bin(), []);
  assert.deepEqual(fs.readdirSync(t.at('campaign/.runtime/tmp')), []);
});
