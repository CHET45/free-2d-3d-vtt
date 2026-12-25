// The deck and the shelf of pictures over real sockets: the deck is the GM's alone, a shown picture stays with those it was
// shown to over a restart of the server, and a forgotten one is gone for everybody.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import type { AssetId } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { JournalEntry, Requests } from '../shared/protocol.ts';
import { parseShown } from './shown.ts';
import { connectClient, fakeClock, GM_COOKIE, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';

after(removeScratch);

const LETTER = `${'a1'.repeat(10)}.png` as AssetId;
const MAP = `${'b2'.repeat(10)}.png` as AssetId;
type Client = Awaited<ReturnType<typeof connectClient>>;
const pictures = (list: JournalEntry[]) => list.flatMap((e) => (e.kind === 'picture' ? [e] : []));
const seen = (c: Client) => pictures(c.snapshot.journal).map((e) => e.title);

test('the deck is told to the GM alone; what was shown outlives the server, each picture with those it was shown to', async () => {
  const root = scratch('shown');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, { chars: [] });
  fs.mkdirSync(path.join(campaignDir, 'assets'), { recursive: true });
  for (const a of [LETTER, MAP]) fs.writeFileSync(path.join(campaignDir, 'assets', a), 'x');
  const clock = fakeClock();
  const start = () => startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now });
  const enter = (name?: string): Promise<Client> => (name === undefined
    ? connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }) : connectClient(t.url, { role: 'player', name, protocol: PROTOCOL }));
  const ack = async <E extends keyof Requests>(c: Client, event: E, req: Requests[E]['req']): Promise<string> => {
    clock.advance(2_000);
    const r = await c.request(event, req);
    return r.ok ? 'ok' : r.code;
  };
  let t = await start();
  let gm = await enter();
  let mio = await enter('Мио');
  let katya = await enter('Катя');
  const deck = [{ asset: LETTER, title: 'Письмо' }, { asset: MAP, title: '' }];
  assert.equal(gm.snapshot.deck, undefined);
  assert.equal(await ack(mio, 'picture:deck', { deck }), 'forbidden');
  assert.equal(await ack(gm, 'picture:deck', { deck: [{ asset: `${'c3'.repeat(10)}.png` as AssetId, title: '' }] }), 'not-found');
  assert.equal(await ack(gm, 'picture:deck', { deck }), 'ok');
  await gm.sync();
  await mio.sync();
  assert.deepEqual(gm.all('deck').at(-1)![0], deck);
  assert.equal(mio.all('deck').length, 0);
  assert.equal(await ack(gm, 'picture:show', { asset: LETTER, title: 'Письмо Мио', to: ['Мио'] }), 'ok');
  assert.equal(await ack(gm, 'picture:show', { asset: MAP, title: 'Карта', to: null }), 'ok');
  for (const c of [gm, mio, katya]) c.close();
  await t.close();

  t = await start();
  [gm, mio, katya] = [await enter(), await enter('Мио'), await enter('Катя')];
  assert.deepEqual(gm.snapshot.deck, deck);
  assert.equal('deck' in mio.snapshot, false);
  assert.deepEqual([seen(gm), seen(mio), seen(katya)], [['Письмо Мио', 'Карта'], ['Письмо Мио', 'Карта'], ['Карта']]);
  const his = pictures(mio.snapshot.journal);
  // lines of this evening still (journal-store.ts), and nobody learns to whom
  assert.ok(his.every((e) => e.shelf !== true && !('to' in e)));
  // a forgotten one is gone for those who had it, and the others are told nothing
  assert.equal(await ack(mio, 'picture:forget', { id: his[0].id }), 'forbidden');
  assert.equal(await ack(gm, 'picture:forget', { id: his[0].id }), 'ok');
  assert.equal(await ack(gm, 'picture:forget', { id: his[0].id }), 'not-found');
  await mio.sync();
  await katya.sync();
  assert.deepEqual(pictures(mio.all('journal:history').at(-1)![0] as JournalEntry[]).map((e) => e.title), ['Карта']);
  assert.equal(katya.all('journal:history').length, 0);
  for (const c of [gm, mio, katya]) c.close();
  await t.close();
  assert.deepEqual((JSON.parse(fs.readFileSync(path.join(campaignDir, 'shown.json'), 'utf8')) as { shown: Array<{ title: string }> }).shown.map((s) => s.title), ['Карта']);
});

test('a file of another hand: what is missing gets its default, a sound is no picture', () => {
  assert.deepEqual(parseShown({ v: 1 }), { ok: true, value: { deck: [], shown: [] }, warnings: [] });
  assert.equal(parseShown({ v: 1, deck: [{ asset: `${'a1'.repeat(10)}.mp3` }] }).ok, false);
});
