// The music of the table over real sockets: only the GM turns it on, every screen gets what plays, a restart keeps it, the
// list is the GM's alone, and a player is told no name of a file.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { SoundTrack, TableSound } from '../shared/protocol.ts';
import { playing } from '../shared/sound.ts';
import { NO_SOUND, parseSound, withList } from './sound.ts';
import { connectClient, fakeClock, GM_COOKIE, manualTimers, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';

after(removeScratch);

const RAIN = `${'a1'.repeat(10)}.mp3`;
const PICTURE = `${'b2'.repeat(10)}.png`;

test('the GM starts, turns down and stops a track; everybody hears of it, and it outlives the server', async () => {
  const root = scratch('sound');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, { chars: [] });
  fs.mkdirSync(path.join(campaignDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(campaignDir, 'assets', RAIN), 'ID3 rain');
  fs.writeFileSync(path.join(campaignDir, 'assets', PICTURE), 'x');
  const clock = fakeClock();
  let t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now });
  const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
  assert.deepEqual(mio.snapshot.sound, NO_SOUND);

  const ack = async (c: typeof gm, event: 'sound:play' | 'sound:set' | 'sound:stop', req: unknown): Promise<string> => {
    clock.advance(2_000);
    const r = await c.request(event, req);
    return r.ok ? 'ok' : r.code;
  };
  assert.equal(await ack(mio, 'sound:play', { channel: 'music', asset: RAIN }), 'forbidden');
  assert.equal(await ack(mio, 'sound:stop', { channel: 'music' }), 'forbidden');
  assert.equal(await ack(gm, 'sound:play', { channel: 'music', asset: PICTURE }), 'bad-input');
  assert.equal(await ack(gm, 'sound:play', { channel: 'music', asset: `${'c3'.repeat(10)}.mp3` }), 'not-found');
  assert.equal(await ack(gm, 'sound:play', { channel: 'ambient', asset: RAIN }), 'ok');
  assert.equal(await ack(gm, 'sound:set', { channel: 'ambient', volume: 0.25, loop: false }), 'ok');
  await mio.sync();
  const heard = mio.all('sound').map((a) => a[0] as TableSound);
  assert.equal(heard.length, 2);
  assert.equal(heard[1].music.asset, null);
  assert.deepEqual({ ...heard[1].ambient, t0: 0 }, { asset: RAIN, t0: 0, loop: false, volume: 0.25 });
  assert.equal(heard[1].ambient.t0, heard[0].ambient.t0, 'a change of the volume does not start it again');
  assert.deepEqual(Object.keys(heard[1].ambient).sort(), ['asset', 'loop', 't0', 'volume']);
  gm.close();
  mio.close();
  await t.close();

  t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now });
  const again = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  assert.deepEqual(again.snapshot.sound, heard[1]);
  assert.equal(await ack(again, 'sound:stop', { channel: 'ambient' }), 'ok');
  await again.sync();
  assert.deepEqual((again.all('sound').at(-1)![0] as TableSound).ambient, { asset: null, t0: 0, loop: false, volume: 0.25 });
  again.close();
  await t.close();
});

test('a file of another hand: what is missing gets its default, a picture is no sound', () => {
  assert.deepEqual(parseSound({ v: 1 }), { ok: true, value: NO_SOUND, warnings: [] });
  assert.equal(parseSound({ v: 1, music: { asset: PICTURE } }).ok, false);
  assert.equal(parseSound({ v: 1, music: { volume: 3 } }).ok, false);
});

const A = `${'d4'.repeat(10)}.mp3`;
const B = `${'e5'.repeat(10)}.ogg`;
const C = `${'f6'.repeat(10)}.m4a`;
const LIST = [{ asset: A, ms: 10_000 }, { asset: B, ms: 20_000 }, { asset: C, ms: 30_000 }];

function listTable(name: string) {
  const root = scratch(name);
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, { chars: [] });
  fs.mkdirSync(path.join(campaignDir, 'assets'), { recursive: true });
  for (const f of [A, B, C]) fs.writeFileSync(path.join(campaignDir, 'assets', f), 'ID3 track');
  const clock = fakeClock();
  const timers = manualTimers();
  const start = () => startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now, timers });
  const join = (url: string, name = 'Мио') => connectClient(url, { role: 'player', name, protocol: PROTOCOL });
  const gm = (url: string) => connectClient(url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  return { campaignDir, clock, timers, start, join, gm };
}
const last = (c: { all(e: string): unknown[][] }): SoundTrack => (c.all('sound').at(-1)![0] as TableSound).music;
const code = async (c: { request(e: string, r: unknown): Promise<{ ok: boolean; code?: string }> }, e: string, r: unknown): Promise<string> => {
  const a = await c.request(e, r);
  return a.ok ? 'ok' : String(a.code);
};

test('a list moves on at the end of a track by the server clock alone; a late player and a restart land in the same place', async () => {
  const { clock, start, join, gm: asGm } = listTable('sound-list');
  let t = await start();
  const gm = await asGm(t.url);
  const early = await join(t.url);
  assert.equal(await code(early, 'sound:list', { items: LIST, shuffle: false }), 'forbidden');
  assert.equal(await code(early, 'sound:next', { index: 0 }), 'forbidden');
  assert.equal(await code(gm, 'sound:next', { index: 0 }), 'not-found', 'no list yet');
  assert.equal(await code(gm, 'sound:list', { items: [...LIST, { asset: `${'c3'.repeat(10)}.mp3`, ms: 10_000 }], shuffle: false }), 'not-found');
  assert.equal(await code(gm, 'sound:list', { items: LIST, shuffle: false }), 'ok');
  assert.equal(await code(gm, 'sound:next', { index: 0 }), 'ok', 'a list not playing starts from its first track');
  await gm.sync();
  const began = last(gm);
  assert.deepEqual([began.asset, began.list?.order, began.list?.at], [A, [0, 1, 2], 0]);
  gm.close();
  early.close();

  // no GM page: 5 s into the second track
  clock.advance(began.t0 - clock.now() + 15_000);
  const late = await join(t.url, 'Рин');
  const now = late.snapshot.sound!.music;
  assert.deepEqual([now.asset, now.t0], [B, began.t0 + 10_000], 'the late player lands in the second track, 5 s in');
  const { asset, t0 } = playing(began, clock.now());
  assert.deepEqual([asset, t0], [now.asset, now.t0], 'a page of the GM that heard the first track is in the same place by itself');
  late.close();
  await t.close();

  // a restart, while the third track plays
  clock.advance(20_000);
  t = await start();
  const back = await asGm(t.url);
  assert.deepEqual([back.snapshot.sound!.music.asset, back.snapshot.sound!.music.t0], [C, began.t0 + 30_000]);
  assert.deepEqual(back.snapshot.sound!.music.list?.items.map(({ asset, ms }) => ({ asset, ms })), LIST, 'the list outlives the server');
  back.close();
  // round the list and into its first track again
  clock.advance(30_000);
  const round = await asGm(t.url);
  assert.deepEqual([round.snapshot.sound!.music.asset, round.snapshot.sound!.music.t0], [A, began.t0 + 60_000]);
  assert.equal(await code(round, 'sound:next', { index: 1 }), 'ok');
  await round.sync();
  assert.deepEqual([last(round).asset, last(round).list?.at, last(round).t0 > clock.now()], [B, 1, true], '«Следующая» starts it for everyone a moment later');
  assert.equal(await code(round, 'sound:next', { index: 2 }), 'ok');
  assert.equal(await code(round, 'sound:next', { index: 5 }), 'not-found');
  await round.sync();
  assert.deepEqual([last(round).asset, last(round).list?.at], [C, 2]);
  // a single track played leaves the list where it is
  assert.equal(await code(round, 'sound:play', { channel: 'music', asset: A }), 'ok');
  await round.sync();
  assert.deepEqual([last(round).asset, last(round).list?.at, last(round).list?.items.length], [A, -1, 3]);
  clock.advance(60_000);
  const after = await join(t.url, 'Рин');
  assert.equal(after.snapshot.sound!.music.asset, A, 'one track does not move on to the list');
  for (const c of [round, after]) c.close();
  await t.close();
});

test('the list is the GM\'s: a player and a watcher get the track that plays and, only in its last seconds, the next', async () => {
  const { clock, timers, start, join, gm: asGm } = listTable('sound-others');
  let t = await start();
  const gm = await asGm(t.url);
  const mio = await join(t.url);
  const watcher = await connectClient(t.url, { role: 'spectator', protocol: PROTOCOL });
  /** The server wakes when it asked to be woken, once `ms` have passed. */
  const pass = async (ms: number): Promise<void> => {
    clock.advance(ms);
    timers.fire();
    for (const c of [gm, mio, watcher]) await c.sync();
  };
  const held = (c: typeof mio): SoundTrack => (c.all('sound').at(-1)?.[0] as TableSound | undefined ?? c.snapshot.sound!).music;
  const long = [{ asset: A, ms: 100_000 }, { asset: B, ms: 60_000 }, { asset: C, ms: 10_000 }];
  assert.equal(await code(gm, 'sound:set', { channel: 'music', loop: false }), 'ok');
  await pass(0);
  const heard = mio.all('sound').length;
  assert.equal(await code(gm, 'sound:list', { items: long, shuffle: false }), 'ok');
  await pass(0);
  assert.equal(last(gm).list?.items.length, 3);
  assert.equal(mio.all('sound').length, heard, 'the GM prepares a list: a player does not even hear that something changed');

  assert.equal(await code(gm, 'sound:next', { index: 0 }), 'ok');
  await pass(0);
  const t0 = last(gm).t0;
  const track = (asset: string, from: number, next?: object) => ({ asset, t0: from, loop: false, volume: 0.7, ...(next ? { next } : {}) });
  assert.deepEqual([held(mio), held(watcher)], [track(A, t0), track(A, t0)], 'no list, no order, no number of tracks');
  await pass(t0 - clock.now() + 74_000);
  assert.deepEqual(held(mio), track(A, t0));
  await pass(1_000);
  assert.deepEqual([held(mio), held(watcher)], [track(A, t0, { asset: B, t0: t0 + 100_000 }), held(mio)], '25 s before its end');
  assert.deepEqual((await join(t.url, 'Рин')).snapshot.sound!.music, held(mio), 'the same to one who comes now');
  await pass(25_000);
  assert.deepEqual([held(mio), held(watcher)], [track(B, t0 + 100_000), held(mio)], 'and a word at the turn');
  assert.deepEqual([last(gm).asset, last(gm).list?.at], [B, 1], 'to the GM too: a page of his from before the lists follows as well');
  await pass(35_000);
  assert.deepEqual(held(mio).next, { asset: C, t0: t0 + 160_000 });
  await pass(25_000);
  assert.deepEqual(held(mio), track(C, t0 + 160_000), 'the last one: nothing follows');
  const told = mio.all('sound').length;
  assert.deepEqual(timers.pending(), [], 'and nothing to wake for');
  await pass(60_000);
  assert.equal(mio.all('sound').length, told);
  for (const c of [mio, watcher]) {
    const all = JSON.stringify([c.snapshot.sound, c.all('sound')]);
    assert.doesNotMatch(all, /"(?:list|order|items|shuffle|ms|at)"/);
  }
  for (const c of [gm, mio, watcher]) c.close();
  await t.close();
  t = await start();
  assert.deepEqual(timers.pending(), []);
  await t.close();
});

test('the server says the turns after a restart too, and finds its place when the clock jumps or the computer slept', async () => {
  const { clock, timers, start, join, gm: asGm } = listTable('sound-turns');
  let t = await start();
  const gm = await asGm(t.url);
  const long = [{ asset: A, ms: 100_000 }, { asset: B, ms: 60_000 }, { asset: C, ms: 90_000 }];
  await gm.request('sound:list', { items: long, shuffle: false });
  await gm.request('sound:next', { index: 0 });
  await gm.sync();
  const { t0 } = last(gm);
  gm.close();
  await t.close();
  assert.deepEqual(timers.pending(), [], 'a closed table wakes for nothing');

  clock.advance(t0 - clock.now() + 90_000);
  t = await start();
  const mio = await join(t.url);
  assert.deepEqual(mio.snapshot.sound!.music.next, { asset: B, t0: t0 + 100_000 });
  assert.deepEqual(timers.pending(), [{ ms: 10_000 }], 'one timer, at the next turn');
  const wake = async (ms: number): Promise<SoundTrack> => {
    clock.advance(ms);
    timers.fire();
    await mio.sync();
    return last(mio);
  };
  assert.deepEqual((await wake(10_000)).asset, B);
  // the computer slept through the rest of B and into C
  const c = await wake(80_000);
  assert.deepEqual([c.asset, c.t0], [C, t0 + 160_000]);
  assert.ok(timers.pending().length === 1 && timers.pending()[0].ms <= 30_000, 'it looks at the clock again in between: a jump of it wakes nobody');
  // the clock set back by an hour: nothing breaks, and no timer runs away
  await wake(-3_600_000);
  assert.ok(timers.pending().every((p) => p.ms >= 1 && p.ms <= 30_000));
  mio.close();
  await t.close();
});

test('«Следующая» on two devices at once goes one track on; so it does when the list has just turned by itself', async () => {
  const { clock, timers, start, gm: asGm } = listTable('sound-next');
  const t = await start();
  const [one, two] = [await asGm(t.url), await asGm(t.url)];
  const press = async (index: number, ...by: Array<typeof one>): Promise<SoundTrack> => {
    for (const r of await Promise.all(by.map((c) => code(c, 'sound:next', { index })))) assert.equal(r, 'ok');
    await one.sync();
    return last(one);
  };
  await code(one, 'sound:list', { items: LIST, shuffle: false });
  await press(0, one);
  const b = await press(1, one, two);
  assert.deepEqual([b.asset, b.list?.at], [B, 1], 'one on, not two');
  clock.advance(b.t0 - clock.now() + 1_000);
  assert.equal((await press(1, two)).t0, b.t0, 'a second later on the other device: it does not begin again');
  clock.advance(4_000);
  assert.ok((await press(1, one)).t0 > b.t0, 'asked for later, the track begins anew');
  // the list turns by itself to C while a hand goes to the button
  clock.advance(21_000);
  timers.fire();
  const c = await press(2, one);
  assert.equal(c.asset, C);
  assert.ok(c.t0 < clock.now(), 'it plays on');
  assert.equal(await code(one, 'sound:next', {}), 'bad-input');
  for (const x of [one, two]) x.close();
  await t.close();
});

test('a track whose file is gone does not hold the list: it is moved and taken off by its name, only a new one needs its file', async () => {
  const { campaignDir, start, gm: asGm, join } = listTable('sound-lost');
  let t = await start();
  let gm = await asGm(t.url);
  assert.equal(await code(gm, 'sound:list', { items: LIST, shuffle: false }), 'ok');
  gm.close();
  await t.close();
  fs.rmSync(path.join(campaignDir, 'assets', B));
  fs.rmSync(path.join(campaignDir, 'assets', C));

  t = await start();
  gm = await asGm(t.url);
  const mio = await join(t.url);
  const items = gm.snapshot.sound!.music.list!.items;
  assert.deepEqual(items.map((i) => [i.asset, typeof i.name]), [[A, 'string'], [B, 'string'], [C, 'string']], 'the list keeps the names of its files');
  assert.equal(await code(gm, 'sound:list', { items: [LIST[1], LIST[0], LIST[2]], shuffle: false }), 'ok', 'another order');
  assert.equal(await code(gm, 'sound:list', { items: [LIST[1], LIST[0]], shuffle: true }), 'ok', 'one of the lost taken off');
  await gm.sync();
  assert.deepEqual(last(gm).list?.items, [items[1], items[0]], 'the name of the other stays');
  assert.equal(await code(gm, 'sound:list', { items: LIST, shuffle: true }), 'not-found', 'and does not come back without its file');
  assert.equal(await code(gm, 'sound:next', { index: 0 }), 'ok');
  await mio.sync();
  assert.doesNotMatch(JSON.stringify(mio.all('sound')), /name/);
  for (const c of [gm, mio]) c.close();
  await t.close();
});

test('a track whose file is gone is passed over in its turn and by «Следующая»; with none left the list stands', async () => {
  const { campaignDir, clock, timers, start, join, gm: asGm } = listTable('sound-over');
  let t = await start();
  let gm = await asGm(t.url);
  await code(gm, 'sound:list', { items: LIST, shuffle: false });
  await code(gm, 'sound:next', { index: 0 });
  await gm.sync();
  const { t0 } = last(gm);
  gm.close();
  await t.close();
  fs.rmSync(path.join(campaignDir, 'assets', B));

  t = await start();
  gm = await asGm(t.url);
  const mio = await join(t.url);
  assert.deepEqual(mio.snapshot.sound!.music.next, { asset: C, t0: t0 + 10_000 }, 'the pages load the one that will play');
  clock.advance(t0 - clock.now() + 10_000);
  timers.fire();
  await gm.sync();
  const c = last(gm);
  assert.deepEqual([c.asset, c.list?.at, c.t0], [C, 2, t0 + 10_000], 'the lost one has no silence of its own');
  clock.advance(1_000);
  assert.equal(await code(gm, 'sound:next', { index: 1 }), 'ok');
  await gm.sync();
  assert.equal(last(gm).t0, c.t0, 'the lost one asked for right after: what plays does not begin again');
  mio.close();
  await code(gm, 'sound:set', { channel: 'music', loop: false });
  assert.equal(await code(gm, 'sound:next', { index: 1 }), 'ok');
  await gm.sync();
  assert.equal(last(gm).asset, C);
  gm.close();
  await t.close();
  for (const f of [A, C]) fs.rmSync(path.join(campaignDir, 'assets', f));
  t = await start();
  gm = await asGm(t.url);
  assert.equal(gm.snapshot.sound!.music.asset, C, 'nothing to go to: it stays where it is');
  gm.close();
  await t.close();
});

test('a track shorter than the least is stretched to it: no turn follows another at once', async () => {
  const least = LIMITS.soundMs[0];
  assert.ok(least >= 3_000);
  const { start, gm: asGm } = listTable('sound-short');
  const t = await start();
  const gm = await asGm(t.url);
  assert.equal(await code(gm, 'sound:list', { items: [{ asset: A, ms: least - 1 }], shuffle: false }), 'bad-input');
  gm.close();
  await t.close();
  const old = parseSound({ v: 1, music: { asset: A, t0: 5, list: { items: [{ asset: A, ms: 100 }, LIST[1]], shuffle: false, order: [0, 1], at: 0 } } });
  assert.ok(old.ok);
  assert.deepEqual(old.value.music.list?.items, [{ asset: A, ms: least }, LIST[1]]);
});

test('the order of a shuffled list is the server\'s and the same for every page of the GM; players learn no file names', async () => {
  const { start, join, gm: asGm } = listTable('sound-shuffle');
  const t = await start();
  const gm = await asGm(t.url);
  const two = await asGm(t.url);
  const mio = await join(t.url);
  assert.equal(await code(gm, 'sound:list', { items: LIST, shuffle: false }), 'ok');
  assert.equal(await code(gm, 'sound:next', { index: 1 }), 'ok');
  assert.equal(await code(gm, 'sound:list', { items: LIST, shuffle: true }), 'ok');
  for (const c of [gm, two, mio]) await c.sync();
  const a = last(gm);
  assert.deepEqual(a, last(two));
  assert.deepEqual([...a.list!.order].sort(), [0, 1, 2]);
  assert.deepEqual([a.asset, a.list!.order[0], a.list!.at], [B, 1, 0], 'what plays goes on, first of the new order');
  const fresh = await join(t.url, 'Аки');
  for (const s of [...mio.all('sound').map((x) => x[0] as TableSound), fresh.snapshot.sound!]) {
    assert.deepEqual(Object.keys(s.music).filter((k) => k !== 'next').sort(), ['asset', 'loop', 't0', 'volume']);
  }
  for (const c of [gm, two, mio, fresh]) c.close();
  await t.close();
});

test('a new list keeps what plays in place; shuffled again, the tracks kept keep their order', () => {
  const s = { asset: B, t0: 1_000, loop: true, volume: 0.5 } as SoundTrack;
  const plain = { items: LIST, shuffle: false, order: [0, 1, 2], at: 1 } as SoundTrack['list'];
  assert.deepEqual(withList({ ...s, list: plain }, [LIST[2], LIST[1]] as never, false).list, { items: [LIST[2], LIST[1]], shuffle: false, order: [0, 1], at: 1 });
  const more = [...LIST, { asset: RAIN, ms: 5_000 }];
  const mixed = withList({ ...s, list: { ...plain!, shuffle: true, order: [2, 0, 1], at: 2 } }, more as never, true);
  assert.deepEqual(mixed.list, { items: more, shuffle: true, order: [2, 0, 1, 3], at: 2 });
  assert.deepEqual(withList({ ...s, list: plain }, [], false, 9_000), { ...s, asset: null, t0: 0 }, 'the last track of the playing list taken off: silence');
  assert.deepEqual(withList({ ...s, list: { ...plain!, at: -1 } }, [], false, 9_000), s, 'a track played alone does not need the list');
  const gone = withList({ ...s, list: plain }, [LIST[0]] as never, false, 9_000);
  assert.deepEqual([gone.asset, gone.t0, gone.list?.at], [LIST[0].asset, 9_000, 0], 'a track taken off the list gives way to the next that stays, round the end');
  const after = withList({ ...s, list: plain }, [LIST[0], LIST[2]] as never, false, 9_000);
  assert.deepEqual([after.asset, after.list?.at], [LIST[2].asset, 1], 'the one that followed it, not the first');
  const alone = withList({ ...s, list: { ...plain!, at: -1 } }, [LIST[0]] as never, false, 9_000);
  assert.deepEqual([alone.asset, alone.t0, alone.list?.at], [B, 1_000, -1], 'a track played alone plays on');
});

test('an old file has no list; a list another hand broke is mended, not refused', () => {
  const old = parseSound({ v: 1, music: { asset: RAIN, t0: 5, loop: true, volume: 0.7 } });
  assert.ok(old.ok && old.value.music.list === undefined);
  const broken = parseSound({ v: 1, music: { asset: B, t0: 5, list: { items: LIST, shuffle: true, order: [0, 0, 1], at: 1 } }, ambient: { asset: null, list: { items: LIST } } });
  assert.ok(broken.ok);
  assert.deepEqual(broken.value.music.list, { items: LIST, shuffle: true, order: [0, 1, 2], at: 1 });
  assert.equal(broken.value.ambient.list, undefined, 'the noise of the place plays no list');
  assert.equal(parseSound({ v: 1, music: { list: { items: [LIST[0], LIST[0]] } } }).ok, false);
});
