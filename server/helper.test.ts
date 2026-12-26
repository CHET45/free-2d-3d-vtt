// The GM's helper over real sockets: a player whom the GM lets turn the music and the turns. Nobody is one at first; the
// right is of his personal link alone; no name of a file the GM did not mark goes to him, no figurine he does not see is
// told of; what he does the GM reads and takes back.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import type { HelpWhat, PlayerKey, Token } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Delta, HelpView, JournalEntry, PlayersOp, Requests, TurnOp, UndoHead } from '../shared/protocol.ts';
import { printPlayers, printTable } from '../shared/stable-json.ts';
import { newPlayerKey } from '../shared/validate.ts';
import type { TurnView } from '../shared/view.ts';
import { connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

const KEYS: Record<string, string> = { Мио: newPlayerKey(), Катя: newPlayerKey() };
const TV_KEY = newPlayerKey();
const OPEN = `${'a1'.repeat(10)}.mp3`;
const SECRET = `${'b2'.repeat(10)}.mp3`;
/** A name of a file says what is to come. */
const BETRAYAL = 'Предательство наставника.mp3';
const TAVERN = 'Таверна.mp3';

const FIGURES = [
  makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }),
  makeChar('ada', { kind: 'pc', unique: true, owner: 'Катя', name: 'Ада' }),
  makeChar('grom', { kind: 'pc', unique: true, owner: 'Катя', name: 'Гром' }),
  makeChar('own', { kind: 'pc', unique: true, owner: 'Мио', name: 'Мио' }),
  makeChar('away', { kind: 'pc', unique: true, owner: 'Аня', name: 'Аня' }),
  makeChar('wolf', { kind: 'npc', unique: false, name: 'Волк' }),
  makeChar('shade', { kind: 'npc', unique: false, name: 'Тень' }),
];

/** The order of turns, by name of the figurine; those of `hidden` the players do not see. */
interface Fight { list: string[]; hidden?: string[]; at?: string | null; round?: number }

async function room(o: { helps?: Record<string, HelpWhat[]>; typed?: true; fight?: Fight } = {}) {
  const root = scratch('helper');
  const campaignDir = path.join(root, 'campaign');
  const hidden = new Set(o.fight?.hidden ?? []);
  const stands: Token[] = (o.fight?.list ?? ['rin', 'ada']).map((id, i) =>
    makeToken(`t-${id}`, id, { p: [i * 3, 0, 0], hidden: hidden.has(id), ...(id === 'wolf' || id === 'shade' ? { vitals: makeChar('wolf').vitals } : {}) }));
  const table = JSON.parse(printTable({ scene: 'example', tokens: stands })) as Record<string, unknown>;
  if (o.fight) {
    table.turn = {
      round: o.fight.round ?? 1,
      queue: { at: o.fight.at == null ? null : `t-${o.fight.at}`, list: o.fight.list.map((id, i) => ({ token: `t-${id}`, init: 20 - i })) },
    };
  }
  const players: PlayerKey[] = Object.entries(KEYS).map(([name, key]) => ({ name, key, ...(o.helps?.[name] ? { helps: o.helps[name] } : {}) }));
  writeCampaign(campaignDir, {
    chars: FIGURES,
    files: { 'tables/example.json': JSON.stringify(table), ...(o.typed ? {} : { 'players.json': printPlayers({ players, tv: { key: TV_KEY } }) }) },
  });
  fs.mkdirSync(path.join(campaignDir, 'assets'), { recursive: true });
  for (const id of [OPEN, SECRET]) fs.writeFileSync(path.join(campaignDir, 'assets', id), `ID3 ${id}`);
  const clock = fakeClock();
  const meta = (id: string, name: string) => ({ id, kind: 'sound', name, by: 'gm', bytes: 28, at: 0 });
  fs.writeFileSync(path.join(campaignDir, 'assets', 'index.json'), JSON.stringify({ v: 1, items: { [OPEN]: meta(OPEN, TAVERN), [SECRET]: meta(SECRET, BETRAYAL) } }));
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now });
  const clients: TestClient[] = [];
  const keep = (c: TestClient) => { clients.push(c); return c; };
  const ask = async <E extends keyof Requests>(c: TestClient, event: E, req: Requests[E]['req']): Promise<string> => {
    clock.advance(4_000);
    const r = await c.request(event, req);
    return r.ok ? 'ok' : r.code;
  };
  return {
    t, campaignDir, clock, ask,
    gm: async () => keep(await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE })),
    player: async (name: string) => keep(await connectClient(t.url, o.typed ? { role: 'player', name, protocol: PROTOCOL } : { role: 'player', name: '', key: KEYS[name], protocol: PROTOCOL })),
    tv: async () => keep(await connectClient(t.url, { role: 'player', name: '', tv: true, key: TV_KEY, protocol: PROTOCOL })),
    turn: (c: TestClient, op: TurnOp) => ask(c, 'turn:set', { op }),
    let: (gm: TestClient, name: string, helps: HelpWhat[]) => ask(gm, 'players:set', { op: { kind: 'helps', name, helps } as PlayersOp }),
    async done() {
      for (const c of clients) c.close();
      await t.close();
    },
  };
}
type Room = Awaited<ReturnType<typeof room>>;

async function within(o: Parameters<typeof room>[0], fn: (r: Room) => Promise<void>): Promise<void> {
  const r = await room(o);
  try {
    await fn(r);
  } finally {
    await r.done();
  }
}

/** What he may do, as his page holds it now. */
function help(c: TestClient): HelpView | null {
  const told = c.all('help');
  return told.length > 0 ? (told.at(-1)![0] as HelpView | null) : c.snapshot.help ?? null;
}
function turnOf(c: TestClient): TurnView | null {
  let view: TurnView | null = c.snapshot.table.turn ?? null;
  for (const [d] of c.all('delta') as Array<[Delta]>) if (d.turn !== undefined) view = d.turn;
  return view;
}
const goes = (c: TestClient): string => {
  const v = turnOf(c);
  return `${v?.round}/${v?.queue?.at?.slice(2) ?? '-'}`;
};
/** Everything the server ever sent to this page. */
const told = (c: TestClient): string => JSON.stringify([c.snapshot, c.events]);
const lines = (c: TestClient): string[] => (c.all('journal') as Array<[JournalEntry]>).flatMap(([e]) => (e.kind === 'service' ? [e.text] : []));

const ALL_OF_IT: Array<{ [E in keyof Requests]: [E, Requests[E]['req']] }[keyof Requests]> = [
  ['sound:play', { channel: 'music', asset: OPEN }], ['sound:set', { channel: 'music', volume: 0.3 }], ['sound:stop', { channel: 'music' }],
  ['turn:set', { op: { kind: 'next' } }], ['turn:set', { op: { kind: 'pass' } }], ['turn:set', { op: { kind: 'back' } }],
];

describe('who helps', () => {
  test('nobody at first: a player, a television and a table of typed names are refused all of it, and are told nothing', async () => {
    await within({ fight: { list: ['rin', 'ada'], at: 'rin' } }, async (r) => {
      const [gm, mio, tv] = [await r.gm(), await r.player('Мио'), await r.tv()];
      assert.equal(await r.ask(gm, 'sound:mark', { asset: OPEN, on: true }), 'ok');
      for (const [event, req] of ALL_OF_IT) for (const c of [mio, tv]) assert.equal(await r.ask(c, event, req as never), 'forbidden', event);
      for (const c of [mio, tv]) {
        await c.sync();
        assert.equal(c.snapshot.help, undefined);
        assert.equal(c.all('help').length, 0);
        assert.ok(!told(c).includes('Таверна') && !told(c).includes('help'), 'a word of the helper');
      }
      assert.equal(goes(mio), '1/rin');
    });
    await within({ typed: true }, async (r) => {
      const [gm, mio] = [await r.gm(), await r.player('Мио')];
      assert.equal(await r.let(gm, 'Мио', ['turns']), 'not-found', 'the right is of a personal link');
      assert.equal(await r.ask(mio, 'turn:set', { op: { kind: 'next' } }), 'forbidden');
    });
  });

  test('the GM lets one do one thing: that alone he may, and he alone is told', async () => {
    await within({ fight: { list: ['rin', 'ada'], at: 'rin' } }, async (r) => {
      const [gm, mio, katya] = [await r.gm(), await r.player('Мио'), await r.player('Катя')];
      assert.equal(await r.ask(mio, 'players:set', { op: { kind: 'helps', name: 'Мио', helps: ['music'] } as PlayersOp }), 'forbidden');
      assert.equal(await r.let(gm, 'Мио', ['music']), 'ok');
      await mio.sync();
      await katya.sync();
      assert.deepEqual(help(mio), { music: [] });
      assert.equal(katya.all('help').length, 0);
      for (const kind of ['next', 'pass', 'back'] as const) assert.equal(await r.turn(mio, { kind }), 'forbidden', kind);
      assert.equal(await r.ask(mio, 'sound:set', { channel: 'music', volume: 0.3 }), 'ok');
      assert.equal(await r.ask(katya, 'sound:set', { channel: 'music', volume: 0.4 }), 'forbidden');
      assert.equal(await r.let(gm, 'Мио', ['turns']), 'ok');
      await mio.sync();
      assert.deepEqual(help(mio), { turns: true });
      assert.equal(await r.ask(mio, 'sound:stop', { channel: 'music' }), 'forbidden');
      assert.equal(await r.turn(mio, { kind: 'pass' }), 'ok');
      await mio.sync();
      assert.equal(goes(mio), '1/ada');
      const again = await r.player('Мио');
      assert.deepEqual(again.snapshot.help, { turns: true });
      assert.deepEqual(again.snapshot.you, { role: 'player', name: 'Мио', keyed: true });
      assert.deepEqual((await r.player('Катя')).snapshot.help, undefined);
      const file = JSON.parse(fs.readFileSync(path.join(r.campaignDir, 'players.json'), 'utf8')) as { players: PlayerKey[] };
      assert.deepEqual(file.players, [{ name: 'Мио', key: KEYS.Мио, helps: ['turns'] }, { name: 'Катя', key: KEYS.Катя }]);
    });
  });

  test('a changed request: nothing beside what his buttons send', async () => {
    await within({ helps: { Мио: ['music', 'turns'] }, fight: { list: ['rin', 'ada'], at: 'rin' } }, async (r) => {
      const [gm, mio] = [await r.gm(), await r.player('Мио')];
      assert.equal(await r.ask(gm, 'sound:mark', { asset: OPEN, on: true }), 'ok');
      assert.equal(await r.ask(gm, 'sound:play', { channel: 'ambient', asset: SECRET }), 'ok');
      const refused: Array<[keyof Requests, unknown, string]> = [
        // a file he was not given is as one that is not there
        ['sound:play', { channel: 'music', asset: SECRET }, 'not-found'],
        ['sound:play', { channel: 'music', asset: `${'c3'.repeat(10)}.mp3` }, 'not-found'],
        ['sound:play', { channel: 'ambient', asset: OPEN }, 'forbidden'],
        ['sound:set', { channel: 'ambient', volume: 0 }, 'forbidden'],
        ['sound:set', { channel: 'music', volume: 0.5, loop: false }, 'forbidden'],
        ['sound:stop', { channel: 'ambient' }, 'forbidden'],
        ['sound:list', { items: [], shuffle: false }, 'forbidden'],
        ['sound:next', { index: 0 }, 'forbidden'],
        ['sound:mark', { asset: SECRET, on: true }, 'forbidden'],
        ['asset:list', {}, 'forbidden'],
        ['undo:step', { n: 'p1' }, 'forbidden'],
        ['journal:service', { on: true }, 'forbidden'],
        ['players:set', { op: { kind: 'helps', name: 'Катя', helps: ['music'] } }, 'forbidden'],
        ...([
          { kind: 'queue', on: false }, { kind: 'at', token: 't-ada' }, { kind: 'join', tokens: ['t-rin'] }, { kind: 'leave', token: 't-ada' },
          { kind: 'init', token: 't-rin', init: 30 }, { kind: 'roll' }, { kind: 'end' }, { kind: 'end', zones: true },
        ] as TurnOp[]).map((op): [keyof Requests, unknown, string] => ['turn:set', { op }, 'forbidden']),
      ];
      for (const [event, req, answer] of refused) assert.equal(await r.ask(mio, event, req as never), answer, `${event} ${JSON.stringify(req)}`);
      await gm.sync();
      assert.equal(goes(gm), '1/rin');
      assert.equal(gm.all('players').length, 0);
    });
  });
});

describe('the music of the helper', () => {
  test('he is given the tracks the GM marked, by name; no other name or file ever reaches him', async () => {
    await within({ helps: { Мио: ['music'] } }, async (r) => {
      const [gm, mio, katya] = [await r.gm(), await r.player('Мио'), await r.player('Катя')];
      assert.deepEqual(mio.snapshot.help, { music: [] });
      assert.deepEqual(gm.snapshot.marks, undefined);
      assert.equal(await r.ask(gm, 'sound:mark', { asset: `${'c3'.repeat(10)}.mp3`, on: true }), 'not-found');
      assert.equal(await r.ask(gm, 'sound:mark', { asset: OPEN, on: true }), 'ok');
      await mio.sync();
      await gm.sync();
      assert.deepEqual(help(mio), { music: [{ asset: OPEN, name: TAVERN }] });
      assert.deepEqual(gm.all('sound:marks').at(-1), [[OPEN]]);
      assert.equal(await r.ask(mio, 'sound:play', { channel: 'music', asset: OPEN }), 'ok');
      assert.equal(await r.ask(mio, 'sound:set', { channel: 'music', volume: 0.2 }), 'ok');
      await katya.sync();
      const heard = katya.all('sound').at(-1)![0] as { music: { asset: string; volume: number } };
      assert.deepEqual([heard.music.asset, heard.music.volume], [OPEN, 0.2]);
      assert.equal(await r.ask(mio, 'sound:stop', { channel: 'music' }), 'ok');
      // the GM's list, with a track he did not mark: its name and that there is a list stay his
      assert.equal(await r.ask(gm, 'sound:list', { items: [{ asset: SECRET, ms: 60_000 }], shuffle: false }), 'ok');
      await mio.sync();
      assert.ok(!told(mio).includes('Предательство') && !told(mio).includes(SECRET));
      assert.ok(!told(katya).includes('Таверна') && !told(katya).includes('help'));
      assert.equal(await r.ask(gm, 'sound:mark', { asset: OPEN, on: false }), 'ok');
      await mio.sync();
      assert.deepEqual(help(mio), { music: [] });
      assert.equal(await r.ask(mio, 'sound:play', { channel: 'music', asset: OPEN }), 'not-found');
    });
  });

  test('the marks outlive the server and every change of the sound; a file that is gone is on his list no more', async () => {
    await within({ helps: { Мио: ['music'] } }, async (r) => {
      const gm = await r.gm();
      assert.equal(await r.ask(gm, 'sound:mark', { asset: OPEN, on: true }), 'ok');
      assert.equal(await r.ask(gm, 'sound:play', { channel: 'music', asset: SECRET }), 'ok');
      r.t.table.flushSync();
      const file = JSON.parse(fs.readFileSync(path.join(r.campaignDir, 'sound.json'), 'utf8')) as { marks?: string[]; music: { asset: string } };
      assert.deepEqual([file.marks, file.music.asset], [[OPEN], SECRET]);
      const again = await r.gm();
      assert.deepEqual(again.snapshot.marks, [OPEN]);
      const mio = await r.player('Мио');
      assert.deepEqual(mio.snapshot.help, { music: [{ asset: OPEN, name: TAVERN }] });
      await r.t.table.assets.drop([OPEN], path.join(r.campaignDir, 'bin'));
      await mio.sync();
      assert.deepEqual(help(mio), { music: [] });
      await gm.sync();
      assert.deepEqual(gm.all('sound:marks').at(-1), [[]]);
    });
  });
});

describe('the turns of the helper', () => {
  test('forward, over the end of the list to the next round, and back', async () => {
    await within({ helps: { Мио: ['turns'] }, fight: { list: ['rin', 'ada', 'wolf'] } }, async (r) => {
      const mio = await r.player('Мио');
      const seen: string[] = [];
      for (const kind of ['pass', 'pass', 'pass', 'pass', 'back', 'back', 'next', 'back', 'back', 'back', 'back', 'back'] as const) {
        assert.equal(await r.turn(mio, { kind }), 'ok');
        await mio.sync();
        seen.push(goes(mio));
      }
      assert.deepEqual(seen, ['1/rin', '1/ada', '1/wolf', '2/rin', '1/wolf', '1/ada', '2/rin', '1/ada', '1/rin', '1/-', '1/-', '1/-']);
    });
  });

  test('a press for a turn that is over passes nobody', async () => {
    await within({ helps: { Мио: ['turns'] }, fight: { list: ['rin', 'ada', 'wolf'], at: 'rin' } }, async (r) => {
      const [gm, mio] = [await r.gm(), await r.player('Мио')];
      assert.equal(await r.turn(gm, { kind: 'pass' }), 'ok');
      assert.equal(await r.turn(mio, { kind: 'pass', round: 1, at: 't-rin' }), 'ok');
      assert.equal(await r.turn(mio, { kind: 'next', round: 4 }), 'ok');
      await mio.sync();
      assert.equal(goes(mio), '1/ada');
    });
  });

  test('a hidden figurine is passed over: his page gets the same, press by press, as if it were not there', async () => {
    const presses = ['pass', 'pass', 'pass', 'back', 'back', 'pass', 'next', 'back', 'pass', 'pass', 'back', 'back', 'back', 'back', 'back', 'pass'] as const;
    const run = async (fight: Fight): Promise<string[]> => {
      const out: string[] = [];
      await within({ helps: { Мио: ['turns'] }, fight }, async (r) => {
        const mio = await r.player('Мио');
        out.push(goes(mio));
        for (const kind of presses) {
          const before = mio.events.length;
          const v = turnOf(mio);
          const answer = await r.turn(mio, kind === 'back' ? { kind } : { kind, round: v!.round, ...(kind === 'pass' ? { at: v!.queue!.at } : {}) });
          await mio.sync();
          const sent = mio.events.slice(before).map((e) => (e.event === 'delta' ? JSON.stringify(e.args).replace(/"init":\d+/g, 'init') : e.event));
          out.push(`${kind} ${answer} ${goes(mio)} ${sent.join(' ')}`);
        }
        assert.ok(!told(mio).includes('shade') && !told(mio).includes('Тень'));
      });
      return out;
    };
    const plain = await run({ list: ['rin', 'ada'] });
    assert.deepEqual(await run({ list: ['rin', 'shade', 'ada'], hidden: ['shade'] }), plain);
    assert.deepEqual(await run({ list: ['shade', 'rin', 'ada', 'wolf'], hidden: ['shade', 'wolf'] }), plain);
    // a character of a player whom the GM hid: of another player, of one who is away, of the helper himself
    for (const id of ['grom', 'away', 'own']) assert.deepEqual(await run({ list: ['rin', id, 'ada'], hidden: [id] }), plain, id);
  });

  test('the GM gives the turn by hand to a hidden one: his page hears nothing, and his next press goes on from what it shows', async () => {
    await within({ helps: { Мио: ['turns'] }, fight: { list: ['rin', 'shade', 'ada', 'wolf'], hidden: ['shade'], at: 'rin' } }, async (r) => {
      const [gm, mio] = [await r.gm(), await r.player('Мио')];
      await r.turn(mio, { kind: 'pass' });
      await r.turn(gm, { kind: 'at', token: 't-wolf' });
      await mio.sync();
      const heard = mio.all('delta').length;
      await r.turn(gm, { kind: 'at', token: 't-shade' });
      await mio.sync();
      assert.deepEqual([goes(mio), mio.all('delta').length], ['1/wolf', heard]);
      assert.equal(await r.turn(mio, { kind: 'pass', round: 1, at: 't-wolf' }), 'ok');
      await gm.sync();
      await mio.sync();
      assert.deepEqual([goes(gm), goes(mio)], ['2/rin', '2/rin'], 'the wolf was the last of the round for him');
      assert.equal(await r.turn(mio, { kind: 'back' }), 'ok');
      await gm.sync();
      await mio.sync();
      assert.deepEqual([goes(gm), goes(mio)], ['1/wolf', '1/wolf']);
      assert.doesNotMatch(told(mio), /shade|Тень|"unseen"|"jump"/);
    });
  });

  test('the turn stands at a hidden one: he goes on from the one his page shows', async () => {
    await within({ helps: { Мио: ['turns'] }, fight: { list: ['rin', 'shade', 'ada'], hidden: ['shade'], at: 'shade' } }, async (r) => {
      const [gm, mio] = [await r.gm(), await r.player('Мио')];
      assert.equal(goes(mio), '1/rin');
      assert.equal(await r.turn(mio, { kind: 'pass', round: 1, at: 't-rin' }), 'ok');
      await gm.sync();
      assert.equal(goes(gm), '1/ada');
      assert.ok(!lines(gm).join().includes('пропущены'), 'the hidden one had its turn');
      assert.equal(await r.turn(gm, { kind: 'back' }), 'ok');
      assert.equal(await r.turn(mio, { kind: 'back' }), 'ok');
      await gm.sync();
      assert.equal(goes(gm), '1/-', 'one press, one step of what he sees');
    });
  });

  test('on a paused table his presses are held as those of every player', async () => {
    await within({ helps: { Мио: ['turns'] } }, async (r) => {
      const [gm, mio] = [await r.gm(), await r.player('Мио')];
      gm.emit('settings', { paused: true });
      await gm.sync();
      assert.equal(await r.turn(mio, { kind: 'next' }), 'paused');
    });
  });
});

describe('the right is lost at once on an open page', () => {
  test('switched off', async () => {
    await within({ helps: { Мио: ['music', 'turns'] } }, async (r) => {
      const [gm, mio] = [await r.gm(), await r.player('Мио')];
      assert.equal(await r.ask(gm, 'sound:mark', { asset: OPEN, on: true }), 'ok');
      assert.equal(await r.turn(mio, { kind: 'next' }), 'ok');
      assert.equal(await r.let(gm, 'Мио', []), 'ok');
      for (const [event, req] of ALL_OF_IT) assert.equal(await r.ask(mio, event, req as never), 'forbidden', event);
      assert.equal(help(mio), null);
      assert.equal(mio.all('bye').length, 0, 'he plays on');
      assert.deepEqual(gm.all('players').at(-1), [[{ name: 'Мио', key: KEYS.Мио }, { name: 'Катя', key: KEYS.Катя }]]);
    });
  });

  test('a new link and the player taken off: the page is cut off, and the new link helps with nothing', async () => {
    for (const kind of ['rekey', 'remove'] as const) {
      await within({ helps: { Мио: ['music', 'turns'] } }, async (r) => {
        const [gm, mio] = [await r.gm(), await r.player('Мио')];
        // a press that crosses the change on its way does nothing either
        mio.socket.on('bye', () => mio.emit('turn:set', { op: { kind: 'next' } }, () => {}));
        const cut = mio.dropped();
        assert.equal(await r.ask(gm, 'players:set', { op: { kind, name: 'Мио' } }), 'ok');
        await cut;
        const now = gm.all('players').at(-1)![0] as PlayerKey[];
        assert.deepEqual(now.map((p) => [p.name, p.helps]), kind === 'rekey' ? [['Мио', undefined], ['Катя', undefined]] : [['Катя', undefined]]);
        await gm.sync();
        assert.equal(gm.snapshot.table.turn?.round, 1);
        assert.equal(goes(gm), '1/-');
      });
    }
  });
});

describe('the GM and his helper', () => {
  test('every step stands in the GM’s journal under the name, unasked; the players read nothing of it', async () => {
    await within({ helps: { Мио: ['music', 'turns'] }, fight: { list: ['rin', 'shade', 'ada'], hidden: ['shade'], at: 'rin' } }, async (r) => {
      const [gm, mio, katya] = [await r.gm(), await r.player('Мио'), await r.player('Катя')];
      assert.equal(await r.ask(gm, 'sound:mark', { asset: OPEN, on: true }), 'ok');
      assert.equal(await r.turn(mio, { kind: 'pass' }), 'ok');
      assert.equal(await r.turn(mio, { kind: 'back' }), 'ok');
      assert.equal(await r.turn(mio, { kind: 'next' }), 'ok');
      assert.equal(await r.ask(mio, 'sound:play', { channel: 'music', asset: OPEN }), 'ok');
      assert.equal(await r.ask(mio, 'sound:set', { channel: 'music', volume: 0.3 }), 'ok');
      assert.equal(await r.ask(mio, 'sound:stop', { channel: 'music' }), 'ok');
      // nothing changed: nothing to tell
      assert.equal(await r.ask(mio, 'sound:stop', { channel: 'music' }), 'ok');
      await gm.sync();
      const want = [
        'Мио: следующий ход: Ада; пропущены невидимые игрокам: Тень', 'Мио: предыдущий ход: Рин', 'Мио: следующий раунд: 2',
        'Мио: музыка — «Таверна»', 'Мио: громкость музыки — 30%', 'Мио: музыка выключена',
      ];
      assert.deepEqual(lines(gm), want);
      const again = await r.gm();
      assert.deepEqual((again.snapshot.journal).flatMap((e) => (e.kind === 'service' ? [e.text] : [])), want);
      for (const c of [mio, katya, await r.player('Мио')]) {
        await c.sync();
        assert.deepEqual(lines(c), []);
        assert.ok(!c.snapshot.journal.some((e) => e.kind === 'service'));
        assert.ok(!told(c).includes('Тень'));
      }
    });
  });

  test('the GM takes the helper’s steps back as his own, exactly to where the turn stood', async () => {
    await within({ helps: { Мио: ['turns'] }, fight: { list: ['shade', 'rin', 'ada', 'wolf'], hidden: ['shade', 'wolf'], at: 'wolf', round: 3 } }, async (r) => {
      const [gm, mio] = [await r.gm(), await r.player('Мио')];
      const head = (): UndoHead => gm.all('undo').at(-1)![0] as UndoHead;
      const undo = async (again?: true): Promise<string> => {
        const h = head();
        const out = await r.ask(gm, 'undo:step', { n: (again ? h.again : h.back)!.n, ...(again ? { again } : {}) });
        await gm.sync();
        await mio.sync();
        return out;
      };
      assert.equal(await r.turn(mio, { kind: 'pass' }), 'ok');
      await gm.sync();
      assert.equal(goes(gm), '4/rin');
      assert.equal(head().back!.label, 'раунд 4\nпомощник Мио');
      assert.equal(await r.turn(mio, { kind: 'pass' }), 'ok');
      await gm.sync();
      assert.equal(goes(gm), '4/ada');
      assert.equal(head().back!.label, 'порядок ходов\nпомощник Мио');
      assert.equal(await undo(), 'ok');
      assert.equal(goes(gm), '4/rin');
      assert.equal(await undo(), 'ok');
      assert.equal(goes(gm), '3/wolf');
      assert.equal(goes(mio), '3/ada');
      assert.equal(await undo(true), 'ok');
      assert.equal(goes(gm), '4/rin');
      assert.equal(mio.all('undo').length, 0);
    });
  });
});
