// The deck and the shelf of pictures and texts over real sockets: the deck is the GM's alone, a shown picture or text stays
// with those it was shown to over a restart of the server, and a forgotten one is gone for everybody.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import type { AssetId } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { JournalEntry, Requests, ShownPicture } from '../shared/protocol.ts';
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

test('a text the GM shows reaches the players he named alone, live, on the shelf and after a restart', async () => {
  const root = scratch('shown-text');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, { chars: [] });
  const clock = fakeClock();
  const start = () => startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now });
  const enter = (name?: string): Promise<Client> => (name === undefined
    ? connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }) : connectClient(t.url, { role: 'player', name, protocol: PROTOCOL }));
  const ack = async <E extends keyof Requests>(c: Client, event: E, req: Requests[E]['req']): Promise<string> => {
    clock.advance(2_000);
    const r = await c.request(event, req);
    return r.ok ? 'ok' : r.code;
  };
  const LETTER_TEXT = 'Встретимся у старой мельницы.\n\nПриходи один.';
  let t = await start();
  let [gm, mio, rin, katya] = [await enter(), await enter('Мио'), await enter('Рин'), await enter('Катя')];
  assert.equal(await ack(mio, 'picture:show', { title: 'Письмо', text: LETTER_TEXT, to: ['Мио'] }), 'forbidden');
  assert.equal(await ack(gm, 'picture:show', { title: 'Пусто', to: null }), 'bad-input');
  for (const blank of [' \n ', '\u0000 \n \u0000', '\u200b']) assert.equal(await ack(gm, 'picture:show', { title: 'Пусто', text: blank, to: null }), 'bad-input', JSON.stringify(blank));
  assert.equal(await ack(gm, 'picture:show', { title: 'Длинно', text: 'я'.repeat(LIMITS.handoutText + 1), to: null }), 'bad-input');
  assert.equal(await ack(gm, 'picture:show', { title: 'Письмо', text: `${LETTER_TEXT}\u0000`, to: ['Мио', 'Рин'] }), 'ok');
  for (const c of [gm, mio, rin, katya]) await c.sync();
  for (const c of [mio, rin]) assert.deepEqual(c.all('picture').map(([p]) => { const { id: _id, ...rest } = p as ShownPicture; return rest; }), [{ title: 'Письмо', text: LETTER_TEXT }]);
  const line = (c: Client) => (c.all('journal') as Array<[JournalEntry]>).map(([e]) => e).filter((e) => e.kind === 'picture');
  assert.deepEqual(line(mio).map((e) => [e.title, e.text, e.asset, 'to' in e]), [['Письмо', LETTER_TEXT, undefined, false]]);
  assert.deepEqual(line(gm).map((e) => e.to), [['Мио', 'Рин']]);
  assert.equal(katya.all('picture').length + katya.all('journal').length, 0, 'the third player gets nothing');
  assert.ok(!JSON.stringify(rin.all('journal')).includes('Мио'), 'nobody learns whom else it went to');
  for (const c of [gm, mio, rin, katya]) c.close();
  await t.close();

  t = await start();
  [gm, mio, rin, katya] = [await enter(), await enter('Мио'), await enter('Рин'), await enter('Катя')];
  const texts = (c: Client) => pictures(c.snapshot.journal).map((e) => [e.title, e.text, e.shelf === true]);
  // still a line of this evening (journal.json), and on the shelf
  assert.deepEqual([texts(gm), texts(mio), texts(rin), texts(katya)], [[['Письмо', LETTER_TEXT, false]], [['Письмо', LETTER_TEXT, false]], [['Письмо', LETTER_TEXT, false]], []]);
  assert.ok(!JSON.stringify(katya.snapshot).includes('мельниц'));
  assert.equal(await ack(gm, 'picture:forget', { id: pictures(gm.snapshot.journal)[0].id }), 'ok');
  for (const c of [gm, mio, rin, katya]) c.close();
  await t.close();
  assert.deepEqual((JSON.parse(fs.readFileSync(path.join(campaignDir, 'shown.json'), 'utf8')) as { shown: unknown[] }).shown, []);
});

test('the file keeps a text as it keeps a picture; a line with neither is refused, an old line of a picture still reads', () => {
  const at = { id: 'j-1', at: 1, to: null };
  assert.deepEqual(parseShown({ v: 1, shown: [{ ...at, title: 'Записка', text: 'Строка\nещё' }] }).ok, true);
  assert.equal(parseShown({ v: 1, shown: [{ ...at, title: 'Ничего' }] }).ok, false);
  assert.deepEqual(parseShown({ v: 1, shown: [{ ...at, asset: LETTER, title: 'Письмо' }] }), { ok: true, value: { deck: [], shown: [{ ...at, asset: LETTER, title: 'Письмо' }] }, warnings: [] });
});

test('every page of the GM knows that something he showed is still on the screens, one opened later too, until he takes it off', async () => {
  const root = scratch('shown-up');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, { chars: [] });
  const start = () => startTable({ campaignDir, stateDir: path.join(root, 'state') });
  let t = await start();
  const open: Client[] = [];
  const enter = async (gm: boolean): Promise<Client> => {
    const c = gm ? await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }) : await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
    await c.sync();
    open.push(c);
    return c;
  };
  const told = (c: Client) => c.all('picture:up').map(([on]) => on);
  try {
    let gm = await enter(true);
    const mio = await enter(false);
    assert.equal('pictureUp' in gm.snapshot, false);
    assert.ok((await gm.request('picture:show', { title: 'Письмо', text: 'Приходите', to: ['Мио'] })).ok);
    const other = await enter(true);
    assert.deepEqual([told(gm), other.snapshot.pictureUp], [[true], true]);
    assert.ok((await other.request('picture:hide', {})).ok);
    await gm.sync();
    assert.deepEqual([told(gm), told(mio), 'pictureUp' in mio.snapshot], [[true, false], [], false]);
    // a line taken off the journals takes it off as well, and a restart changes nothing
    assert.ok((await gm.request('picture:show', { title: 'Письмо', text: 'Приходите', to: null })).ok);
    for (const c of open.splice(0)) c.close();
    await t.close();
    t = await start();
    gm = await enter(true);
    assert.equal(gm.snapshot.pictureUp, true);
    const line = gm.snapshot.journal!.filter((e) => e.kind === 'picture').at(-1)!;
    assert.ok((await gm.request('picture:forget', { id: line.id })).ok);
    await gm.sync();
    assert.deepEqual(told(gm), [false]);
  } finally {
    for (const c of open) c.close();
    await t.close();
  }
});

test('a page that connects a moment after the show gets it over the page too, until the GM takes it off', async () => {
  const root = scratch('shown-late');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, { chars: [] });
  const clock = fakeClock();
  const start = () => startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now });
  let t = await start();
  const open: Client[] = [];
  const enter = async (name?: string): Promise<Client> => {
    const c = name === undefined ? await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }) : await connectClient(t.url, { role: 'player', name, protocol: PROTOCOL });
    await c.sync();
    open.push(c);
    return c;
  };
  let gm: Client;
  const ok = async <E extends keyof Requests>(event: E, req: Requests[E]['req']) => {
    clock.advance(2_000);
    assert.ok((await gm.request(event, req)).ok, event);
  };
  const got = (c: Client) => c.all('picture').map(([p]) => (p as ShownPicture | null)?.title ?? null);
  try {
    gm = await enter();
    const first = await enter('Мио');
    await ok('picture:show', { title: 'Всем', text: 'Объявление', to: null });
    await first.sync();
    clock.advance(20_000);
    const again = await enter('Мио');
    assert.deepEqual([got(first), got(again), got(await enter())], [['Всем'], ['Всем'], []]);
    // the same one: the page that closed it does not open it again
    assert.equal((first.all('picture')[0][0] as ShownPicture).id, (again.all('picture')[0][0] as ShownPicture).id);
    await ok('picture:show', { title: 'Мио', text: 'Тайна', to: ['Мио'] });
    assert.deepEqual([got(await enter('Катя')), got(await enter('Мио'))], [['Всем'], ['Мио']], 'each comes back to the newest of his own');
    // under a new name, and after a restart of the server or a move to another scene, which is one
    const mio = await enter('Мио');
    clock.advance(2_000);
    assert.ok((await mio.request('rename', { to: 'Мая', carry: true })).ok);
    assert.deepEqual([got(await enter('Мая')), got(await enter('Мио'))], [['Мио'], ['Всем']]);
    const was = (mio.all('picture')[0][0] as ShownPicture).id;
    const restart = async () => {
      for (const c of open.splice(0)) c.close();
      await t.close();
      t = await start();
      gm = await enter();
    };
    await restart();
    const back = await enter('Мая');
    assert.deepEqual([got(back), got(await enter('Катя'))], [['Мио'], ['Всем']]);
    assert.equal((back.all('picture')[0][0] as ShownPicture).id, was, 'the page that had it before the restart does not open it again');
    await ok('picture:hide', {});
    assert.deepEqual(got(await enter('Мая')), [null], 'a page that was away while the GM took it off still has it: told so');
    await restart();
    assert.deepEqual(got(await enter('Мая')), [null], 'taken off, it stays off');
    await ok('picture:show', { title: 'Ошибка', text: 'не то', to: null });
    await ok('picture:forget', { id: pictures((await enter()).snapshot.journal).at(-1)!.id });
    assert.deepEqual(got(await enter('Мио')), [null]);
    await ok('picture:show', { title: 'Давно', text: 'давно', to: null });
    clock.advance(10 * 60_000);
    const late = await enter('Мио');
    assert.deepEqual([got(late), seen(late).at(-1)], [[], 'Давно'], 'then its line alone, which the page counts as not read');
    // shown to another since: the earlier one stays with those who have it, until the GM takes everything off
    await ok('picture:show', { title: 'Кате', text: 'тайна', to: ['Катя'] });
    assert.deepEqual(got(await enter('Мио')), []);
    await restart();
    assert.deepEqual(got(await enter('Мио')), []);
    await ok('picture:hide', {});
    await ok('picture:show', { title: 'Кате', text: 'ещё', to: ['Катя'] });
    assert.deepEqual([got(await enter('Мио')), got(await enter('Катя'))], [[null], ['Кате']]);
  } finally {
    for (const c of open) c.close();
    await t.close();
  }
});
