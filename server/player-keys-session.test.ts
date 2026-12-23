// Ч1, the owner's shape (5 December): every player joins by a personal link; nobody types a name, creates or claims a
// character. The roster is campaign/players.json; without it the table admits by name as before.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, describe, test } from 'node:test';
import type { PlayerKey } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { printPlayers } from '../shared/stable-json.ts';
import { connectClient, GM_COOKIE, makeChar, refusal, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { ClientAuth, TestClient, TestTable } from './testkit.ts';

after(removeScratch);

const MIO = 'MioMioMioMioMioMioMio0';
const YUJI = 'YuliYuliYuliYuliYuli-_';
const WRONG = 'WrongWrongWrongWrong00';
const ROSTER: PlayerKey[] = [{ name: 'Мио', key: MIO }, { name: 'Юлий', key: YUJI }];

interface Room {
  t: TestTable;
  campaignDir: string;
  join(auth: ClientAuth, o?: { cookie?: string }): Promise<TestClient>;
  gm(): Promise<TestClient>;
  keyed(key: string, name?: string): Promise<TestClient>;
  done(): Promise<void>;
}

async function room(o: { players?: PlayerKey[] | string; pollMs?: number } = {}): Promise<Room> {
  const campaignDir = path.join(scratch('keys'), 'campaign');
  const files: Record<string, string> = {};
  if (typeof o.players === 'string') files['players.json'] = o.players;
  else if (o.players) files['players.json'] = printPlayers({ players: o.players });
  writeCampaign(campaignDir, {
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }),
      makeChar('osip', { kind: 'pc', unique: true, owner: 'Мио', name: 'Осип' }),
      makeChar('aoi', { kind: 'pc', unique: true, name: 'Ада' }),
    ],
    files,
  });
  const t = await startTable({ campaignDir, pollMs: o.pollMs, recording: true });
  const clients: TestClient[] = [];
  let closed = false;
  const join = async (auth: ClientAuth, opts?: { cookie?: string }) => {
    const c = await connectClient(t.url, auth, opts);
    clients.push(c);
    return c;
  };
  return {
    t, campaignDir, join,
    gm: () => join({ role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }),
    keyed: (key, name = '') => join({ role: 'player', name, key, protocol: PROTOCOL }),
    async done() {
      if (closed) return;
      closed = true;
      for (const c of clients) c.close();
      await t.close();
    },
  };
}

async function until(check: () => boolean, what: string, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await sleep(20);
  }
}

const rosterFile = (r: Room) => JSON.parse(fs.readFileSync(path.join(r.campaignDir, 'players.json'), 'utf8')) as { v: number; players: PlayerKey[] };

describe('without a roster', () => {
  test('the table admits by a typed name as before; a page that sends a key is still the name it typed', async () => {
    const r = await room();
    try {
      const mio = await r.join({ role: 'player', name: 'Мио', protocol: PROTOCOL });
      assert.deepEqual(mio.snapshot.you, { role: 'player', name: 'Мио' });
      assert.equal(mio.snapshot.players, undefined);
      const guest = await r.join({ role: 'player', name: '', protocol: PROTOCOL });
      assert.equal(guest.snapshot.you.role, 'spectator');
      const keyed = await r.join({ role: 'player', name: 'Юлий', key: MIO, protocol: PROTOCOL });
      assert.deepEqual(keyed.snapshot.you, { role: 'player', name: 'Юлий' });
      const gm = await r.gm();
      assert.deepEqual(gm.snapshot.players, []);
      assert.equal(gm.snapshot.you.keyed, undefined);
      assert.equal((await mio.request('rename', { to: 'Мия', carry: true })).ok, true);
    } finally {
      await r.done();
    }
  });
});

describe('with a roster', () => {
  test('a player joins by key as the roster names him, whatever name the page typed; no key, a wrong one or none at all is refused', async () => {
    const r = await room({ players: ROSTER });
    try {
      const mio = await r.keyed(MIO, 'Годзё');
      assert.deepEqual(mio.snapshot.you, { role: 'player', name: 'Мио', keyed: true });
      // both characters of the name come as sheets: Рин and Осип
      const sheets = mio.snapshot.table.chars.filter((c) => c.view === 'sheet').map((c) => c.id).sort();
      assert.deepEqual(sheets, ['osip', 'rin']);
      assert.equal(mio.snapshot.players, undefined, 'the roster never reaches a player');
      assert.ok(!JSON.stringify(mio.snapshot).includes(YUJI));
      for (const auth of [
        { role: 'player', name: 'Мио', protocol: PROTOCOL },
        { role: 'player', name: '', protocol: PROTOCOL },
        { role: 'player', name: 'Мио', key: WRONG, protocol: PROTOCOL },
        { role: 'player', name: 'Мио', key: `${MIO}x`, protocol: PROTOCOL },
      ]) assert.equal(await refusal(r.t.url, auth), 'key', JSON.stringify(auth));
      // an old page is told its protocol first: it reloads, and comes back with the key of its link
      assert.equal(await refusal(r.t.url, { role: 'player', key: MIO, protocol: 8 }), 'protocol');
      const gm = await r.gm();
      assert.deepEqual(gm.snapshot.players, ROSTER);
      assert.deepEqual(gm.snapshot.roster, [{ name: 'Мио', screens: 1 }]);
    } finally {
      await r.done();
    }
  });

  test('a player may not rename, create, claim or give up a character, whatever the policy says; the GM still creates', async () => {
    const r = await room({ players: ROSTER });
    try {
      const gm = await r.gm();
      assert.equal((await gm.request('campaign:patch', { policy: { claims: true, playerCreate: true } })).ok, true);
      const mio = await r.keyed(MIO);
      const refused = [
        await mio.request('rename', { to: 'Юлий', carry: true }),
        await mio.request('char:create', { kind: 'pc', name: 'Новый' }),
        await mio.request('char:claim', { id: 'aoi' }),
        await mio.request('char:release', { id: 'rin' }),
      ];
      for (const res of refused) assert.deepEqual(res, { ok: false, code: 'forbidden' });
      assert.equal((await gm.request('char:create', { kind: 'pc', name: 'Толя' })).ok, true);
      await mio.sync();
      assert.equal(mio.socket.connected, true);
    } finally {
      await r.done();
    }
  });

  test('only the GM changes the roster; the list reaches only GM sockets; a new key cuts off the pages of the old one', async () => {
    const r = await room({ players: ROSTER });
    try {
      const gm = await r.gm();
      const mio = await r.keyed(MIO);
      const yuli = await r.keyed(YUJI);
      assert.equal((await mio.request('players:set', { op: { kind: 'add', name: 'Надя' } })).ok, false);

      const told = gm.next('players');
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'add', name: 'Надя' } }), { ok: true });
      const [added] = (await told) as [PlayerKey[]];
      assert.deepEqual(added.map((p) => p.name), ['Мио', 'Юлий', 'Надя']);
      assert.match(added[2].key, /^[A-Za-z0-9_-]{22}$/);
      assert.deepEqual(rosterFile(r), { v: 1, players: added });
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'add', name: 'надя' } }), { ok: false, code: 'taken' });
      const nadya = await r.keyed(added[2].key);
      assert.equal(nadya.snapshot.you.name, 'Надя');

      const gone = mio.dropped();
      const rekeyedTold = gm.next('players');
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'rekey', name: 'мио' } }), { ok: true });
      const [rekeyed] = (await rekeyedTold) as [PlayerKey[]];
      assert.notEqual(rekeyed[0].key, MIO);
      assert.equal(await gone, 'io server disconnect');
      assert.deepEqual(mio.all('bye'), [['key']]);
      assert.equal(await refusal(r.t.url, { role: 'player', key: MIO, protocol: PROTOCOL }), 'key');
      const back = await r.keyed(rekeyed[0].key);
      assert.equal(back.snapshot.you.name, 'Мио');

      const yuliGone = yuli.dropped();
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'remove', name: 'Юлий' } }), { ok: true });
      assert.equal(await yuliGone, 'io server disconnect');
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'remove', name: 'Юлий' } }), { ok: false, code: 'not-found' });

      await Promise.all([back.sync(), nadya.sync()]);
      for (const c of [mio, yuli, back, nadya]) assert.deepEqual(c.all('players'), [], 'no player socket hears the roster');
      assert.equal(nadya.socket.connected, true, 'a change of another player leaves this one on');
    } finally {
      await r.done();
    }
  });

  test('the first player the GM adds closes the table to typed names: their pages are cut off, and come back only by link', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const typed = await r.join({ role: 'player', name: 'Мио', protocol: PROTOCOL });
      const guest = await r.join({ role: 'player', name: '', protocol: PROTOCOL });
      const both = Promise.all([typed.dropped(), guest.dropped()]);
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'add', name: 'Мио' } }), { ok: true });
      await both;
      assert.deepEqual(typed.all('bye'), [['key']]);
      assert.equal(await refusal(r.t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL }), 'key');
      const key = rosterFile(r).players[0].key;
      const mio = await r.keyed(key);
      assert.deepEqual(mio.snapshot.you, { role: 'player', name: 'Мио', keyed: true });
      // and the last one taken off opens it again
      const gone = mio.dropped();
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'remove', name: 'Мио' } }), { ok: true });
      assert.equal(await gone, 'io server disconnect');
      const again = await r.join({ role: 'player', name: 'Мио', protocol: PROTOCOL });
      assert.deepEqual(again.snapshot.you, { role: 'player', name: 'Мио' });
    } finally {
      await r.done();
    }
  });

  test('a roster edited by hand is read again: a key taken out of it cuts off its pages, and the GM gets the new list', async () => {
    const r = await room({ players: ROSTER, pollMs: 50 });
    try {
      const gm = await r.gm();
      const yuli = await r.keyed(YUJI);
      const mio = await r.keyed(MIO);
      const gone = yuli.dropped();
      fs.writeFileSync(path.join(r.campaignDir, 'players.json'), printPlayers({ players: [ROSTER[0], { name: 'Юна', key: 'YunaYunaYunaYunaYuna-_' }] }));
      assert.equal(await gone, 'io server disconnect');
      await until(() => gm.all('players').length > 0, 'the GM told the new roster');
      assert.deepEqual((gm.all('players').at(-1)![0] as PlayerKey[]).map((p) => p.name), ['Мио', 'Юна']);
      assert.equal(mio.socket.connected, true);
    } finally {
      await r.done();
    }
  });

  test('a roster that cannot be read keeps the table closed: every player is refused and the GM sees the file', async () => {
    const r = await room({ players: '{ "v": 1, "players": [ { "name": "Мио", "key": "short" } ] }' });
    try {
      assert.equal(await refusal(r.t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL }), 'key');
      assert.equal(await refusal(r.t.url, { role: 'player', key: MIO, protocol: PROTOCOL }), 'key');
      const gm = await r.gm();
      assert.deepEqual(gm.snapshot.problems.map((p) => p.file), ['players.json']);
      assert.deepEqual(gm.snapshot.players, []);
    } finally {
      await r.done();
    }
  });

  test('a change of the GM is never undone by a hand edit waiting to be read: it is refused and the edit stays', async () => {
    // no poller timer: the hand edit waits unread, as it does in the moments before a poller tick takes it in
    const r = await room({ players: ROSTER });
    try {
      const gm = await r.gm();
      const edited = printPlayers({ players: [...ROSTER, { name: 'Юна', key: 'YunaYunaYunaYunaYuna-_' }] });
      fs.writeFileSync(path.join(r.campaignDir, 'players.json'), edited);
      const rekey = await gm.request('players:set', { op: { kind: 'rekey', name: 'Мио' } });
      assert.equal(rekey.ok, false);
      assert.equal((rekey as { code: string }).code, 'conflict');
      assert.match((rekey as { msg?: string }).msg ?? '', /players\.json/);
      assert.equal(fs.readFileSync(path.join(r.campaignDir, 'players.json'), 'utf8'), edited, 'the hand edit is not written over');
      // until the server has read the edit, every change of the GM is refused before it is made
      const add = await gm.request('players:set', { op: { kind: 'add', name: 'Надя' } });
      assert.deepEqual([add.ok, (add as { code: string }).code], [false, 'conflict']);
      assert.equal(fs.readFileSync(path.join(r.campaignDir, 'players.json'), 'utf8'), edited);
    } finally {
      await r.done();
    }
  });

  test('a roster that cannot be read takes no change of the GM: he is told to mend the file first', async () => {
    const broken = '{ "v": 1, "players": [ { "name": "Мио", "key": "short" } ] }';
    const r = await room({ players: broken });
    try {
      const gm = await r.gm();
      const add = await gm.request('players:set', { op: { kind: 'add', name: 'Надя' } });
      assert.deepEqual([add.ok, (add as { code: string }).code], [false, 'conflict']);
      assert.match((add as { msg?: string }).msg ?? '', /players\.json/);
      await r.done();
      assert.equal(fs.readFileSync(path.join(r.campaignDir, 'players.json'), 'utf8'), broken);
    } finally {
      await r.done();
    }
  });

  test('a broken roster put in by hand closes the table at once: pages of a typed name and nameless ones are cut off', async () => {
    const r = await room({ pollMs: 50 });
    try {
      const gm = await r.gm();
      const typed = await r.join({ role: 'player', name: 'Мио', protocol: PROTOCOL });
      const guest = await r.join({ role: 'player', name: '', protocol: PROTOCOL });
      const both = Promise.all([typed.dropped(), guest.dropped()]);
      fs.writeFileSync(path.join(r.campaignDir, 'players.json'), '{ "v": 1, "players": [ { "name": "Мио", "key": "short" } ] }');
      await until(() => !typed.socket.connected && !guest.socket.connected, 'both pages cut off');
      assert.deepEqual(await both, ['io server disconnect', 'io server disconnect']);
      assert.deepEqual(typed.all('bye'), [['key']]);
      assert.deepEqual(guest.all('bye'), [['key']]);
      assert.equal(await refusal(r.t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL }), 'key');
      assert.equal(gm.socket.connected, true);
    } finally {
      await r.done();
    }
  });

  test('no key is ever written to the chronicle or the log, not even a refused one', async () => {
    const r = await room({ players: ROSTER });
    try {
      const gm = await r.gm();
      await r.keyed(MIO);
      await refusal(r.t.url, { role: 'player', key: WRONG, protocol: PROTOCOL });
      const told = gm.next('players');
      assert.equal((await gm.request('players:set', { op: { kind: 'rekey', name: 'Юлий' } })).ok, true);
      const [list] = (await told) as [PlayerKey[]];
      await r.done();
      const dir = path.join(r.campaignDir, 'chronicle');
      const text = [...fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')), ...r.t.log].join('\n');
      assert.ok(text.includes('"connect"'), 'the chronicle recorded the joins');
      for (const key of [MIO, YUJI, list[1].key, WRONG]) assert.ok(!text.includes(key), key);
    } finally {
      await r.done();
    }
  });
});
