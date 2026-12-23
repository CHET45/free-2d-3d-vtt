// The music of the table over real sockets: only the GM turns it on, every screen gets the whole of it, a restart keeps it,
// and a player is told no name of a file.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { PROTOCOL } from '../shared/protocol.ts';
import type { TableSound } from '../shared/protocol.ts';
import { NO_SOUND, parseSound } from './sound.ts';
import { connectClient, fakeClock, GM_COOKIE, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';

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
