import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { PROTOCOL } from '../shared/protocol.ts';
import { tableClock } from './clock.ts';
import { emptyObjects } from './objects.ts';
import { printObjects } from '../shared/stable-json.ts';
import { record } from './objects-testkit.ts';
import { connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';

after(removeScratch);

const HOUR = 3_600_000;

test('the table’s clock goes with the computer’s, and goes on when that is set back', () => {
  let [wall, steady] = [1_000_000_000_000, 500.25];
  const clock = tableClock(() => wall, () => steady);
  const pass = (ms: number) => void ([wall, steady] = [wall + ms, steady + ms]);
  assert.equal(clock(), wall);
  pass(250.5);
  assert.equal(clock(), wall);

  const before = clock();
  pass(2_000);
  wall -= HOUR;
  assert.ok(Math.abs(clock() - (before + 2_000)) <= 1, 'the two seconds that went by, and no hour');
  pass(10_000);
  assert.ok(Math.abs(clock() - (before + 12_000)) <= 1);
  // set back once more: a second hour on top
  wall -= HOUR;
  assert.ok(clock() - (before + 12_000) >= 0);
  pass(1_000);
  assert.ok(Math.abs(clock() - (before + 13_000)) <= 1);

  // put right again: the table is on the computer's time, without a jump of its own
  wall += 2 * HOUR;
  assert.ok(Math.abs(clock() - (before + 13_000)) <= 1);
  assert.ok(Math.abs(clock() - wall) <= 1);
});

test('a sleep or a clock set forward takes the table along', () => {
  let [wall, steady] = [1_000_000_000_000, 0];
  const clock = tableClock(() => wall, () => steady);
  clock();
  // a sleep the steady time does not count (Linux)
  wall += 8 * HOUR;
  steady += 5;
  assert.equal(clock(), wall);
  // and one it does (Windows)
  wall += HOUR;
  steady += HOUR;
  assert.equal(clock(), wall);
});

test('a clock set back by hours is told to the game master once: the moments of the journal are wrong till the next start', async (t) => {
  const root = scratch('set-far-back');
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, { chars: [makeChar('rin', { owner: 'Мио' })], table: { scene: 'example', tokens: [makeToken('t-rin', 'rin')] } });
  let back = 0;
  const real = Date.now;
  t.mock.method(Date, 'now', () => real.call(Date) - back);
  const table = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state') });
  const gm = await connectClient(table.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  const mio = await connectClient(table.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
  const told = (c: typeof gm) => c.all('notice').map(([n]) => (n as { text: string }).text);
  try {
    await gm.sync();
    back = HOUR / 2;
    await gm.sync();
    await gm.sync();
    assert.deepEqual(told(gm), []);
    back = 3 * HOUR;
    for (let i = 0; i < 5; i++) await gm.sync();
    assert.equal(told(gm).length, 1);
    assert.match(told(gm)[0], /Часы компьютера перевели назад.*перезапустите стол/);
    await mio.sync();
    assert.deepEqual(told(mio), []);
  } finally {
    gm.close();
    mio.close();
    await table.close();
  }
});

test('a computer’s clock set back an hour in the middle of an evening is no hour for the table', async (t) => {
  const root = scratch('set-back');
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, { chars: [makeChar('rin', { owner: 'Мио' })], table: { scene: 'example', tokens: [makeToken('t-rin', 'rin')] } });
  let back = 0;
  const real = Date.now;
  t.mock.method(Date, 'now', () => real.call(Date) - back);
  const table = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state') });
  const gm = await connectClient(table.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  try {
    const time = () => new Promise<number>((done) => void (gm.socket as unknown as { emit(event: string, ack: (now: number) => void): void }).emit('time', done));
    const before = await time();
    back = HOUR;
    const now = await time();
    assert.ok(now >= before && now < before + 60_000, `${now - before} ms`);
  } finally {
    gm.close();
    await table.close();
  }
});

test('a table started after the clock was put right waits for no moment of the time to come: music, effects, things', async () => {
  const root = scratch('ahead');
  const dir = path.join(root, 'campaign');
  const clock = fakeClock();
  const [ahead, before] = [clock.now() + HOUR, clock.now() - HOUR];
  const track = `${'a1'.repeat(10)}.mp3`;
  const effect = (id: string, t0: number) => ({ id, block: { type: 'code' as const, effect: 'contour' }, color: '#ffffff', t0, seed: 1, ability: 'ward', name: 'Ward', by: 't-rin', ends: null });
  writeCampaign(dir, {
    chars: [makeChar('rin', { owner: 'Мио' })],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin', { effects: [effect('e-new', ahead), effect('e-old', before)], summon: { by: 't-rin', since: ahead } })] },
    files: {
      'objects/example.json': printObjects({ ...emptyObjects('example'), objects: [{ ...record('box-new'), since: ahead }, { ...record('box-old'), since: before }] }),
      'sound.json': JSON.stringify({ v: 1, music: { asset: track, t0: ahead, loop: true, volume: 1 }, ambient: { asset: track, t0: before, loop: true, volume: 1 } }),
      [`assets/${track}`]: 'ID3 rain',
    },
  });
  const table = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), clock: clock.now });
  const gm = await connectClient(table.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  try {
    const { sound, table: at } = gm.snapshot;
    const now = clock.now();
    assert.deepEqual([sound?.music.t0, sound?.ambient.t0], [now, before]);
    const [rin] = at.tokens as unknown as Array<{ effects?: Array<{ id: string; t0: number }>; summon?: { since: number } }>;
    assert.deepEqual(rin.effects?.map((e) => [e.id, e.t0]), [['e-new', now], ['e-old', before]]);
    assert.equal(rin.summon?.since, now);
    assert.deepEqual(at.env?.objects.map((x) => [x.id, 'since' in x ? x.since : null]).sort(), [['box-new', now], ['box-old', before]]);
  } finally {
    gm.close();
    await table.close();
  }
});
