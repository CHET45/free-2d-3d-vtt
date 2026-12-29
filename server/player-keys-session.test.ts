// Ч1, the owner's shape (5 December): every player joins by a personal link; nobody types a name, creates or claims a
// character. The roster is campaign/players.json; without it the table admits by name as before.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, describe, test } from 'node:test';
import type { PlayerKey } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { RosterEntry } from '../shared/protocol.ts';
import { printPlayers } from '../shared/stable-json.ts';
import { connectClient, GM_COOKIE, makeChar, pngBytes, refusal, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { ClientAuth, TestClient, TestTable } from './testkit.ts';

after(removeScratch);

const MIO = 'MioMioMioMioMioMioMio0';
const YUJI = 'YuliYuliYuliYuliYuli-_';
const WRONG = 'WrongWrongWrongWrong00';
const ROSTER: PlayerKey[] = [{ name: 'Мио', key: MIO }, { name: 'Юлий', key: YUJI }];

interface Room {
  t: TestTable;
  campaignDir: string;
  join(auth: ClientAuth, o?: { cookie?: string; deaf?: true; from?: string }): Promise<TestClient>;
  /** A player who typed his name, from a browser of his own (`of`), by default one to a name. */
  typed(name: string, of?: string, o?: { deaf?: true; from?: string }): Promise<TestClient>;
  gm(): Promise<TestClient>;
  keyed(key: string, name?: string): Promise<TestClient>;
  done(): Promise<void>;
}

/** The secret of a browser, in the form a page sends it. */
const device = (of: string): string => createHash('sha256').update(of).digest('base64url').slice(0, 22);

async function room(o: { players?: PlayerKey[] | string; pollMs?: number; publicOrigin?: string } = {}): Promise<Room> {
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
  const t = await startTable({ campaignDir, pollMs: o.pollMs, publicOrigin: o.publicOrigin, recording: true });
  const clients: TestClient[] = [];
  let closed = false;
  const join = async (auth: ClientAuth, opts?: { cookie?: string; deaf?: true; from?: string }) => {
    const c = await connectClient(t.url, auth, opts);
    clients.push(c);
    return c;
  };
  return {
    t, campaignDir, join,
    gm: () => join({ role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }),
    typed: (name, of = name, opts) => join({ role: 'player', name, device: device(of), protocol: PROTOCOL }, opts),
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

/** Waits for what the server does by itself, long past the time it takes. */
async function soon(what: string, ready: () => boolean): Promise<void> {
  for (const end = Date.now() + 10_000; !ready();) {
    assert.ok(Date.now() < end, what);
    await sleep(10);
  }
}
/** The names on the line, as this GM was told last. */
const onLine = (gm: TestClient) => ((gm.all('roster').at(-1)?.[0] ?? []) as RosterEntry[]).map((x) => x.name);
/** A picture this page was let send; the answer sends it and gives the status. */
async function pictureOf(r: Room, c: TestClient): Promise<() => Promise<number>> {
  const picture = pngBytes(8, 8);
  const a = await c.request('asset:ticket', { kind: 'image', bytes: picture.length });
  assert.ok(a.ok);
  return async () => {
    const got = await fetch(`${r.t.url}/upload`, { method: 'POST', headers: { 'X-Ticket': a.ticket }, body: new Uint8Array(picture) });
    await got.text();
    return got.status;
  };
}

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

  test('the first player the GM adds closes the table to typed names: his page gets its key and plays on, the others are cut off', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const typed = await r.typed('мио');
      const other = await r.join({ role: 'player', name: 'Юлий', protocol: PROTOCOL });
      const guest = await r.join({ role: 'player', name: '', protocol: PROTOCOL });
      const both = Promise.all([other.dropped(), guest.dropped()]);
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'add', name: 'Мио', hand: ['Мио'] } }), { ok: true });
      await both;
      assert.deepEqual(other.all('bye'), [['key']]);
      assert.deepEqual(other.all('key'), [], 'a key goes to its own player alone');
      assert.equal(await refusal(r.t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL }), 'key');
      const key = rosterFile(r).players[0].key;
      await typed.sync();
      assert.equal(typed.socket.connected, true);
      assert.deepEqual(typed.all('key'), [[key]]);
      assert.equal((typed.all('snapshot').at(-1)![0] as { you: { keyed?: true } }).you.keyed, true);
      typed.close();
      const mio = await r.keyed(key);
      assert.deepEqual(mio.snapshot.you, { role: 'player', name: 'Мио', keyed: true });
      // and the last one taken off opens it again
      const gone = mio.dropped();
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'remove', name: 'Мио' } }), { ok: true });
      assert.equal(await gone, 'io server disconnect');
      const again = await r.typed('Мио', 'мио');
      assert.deepEqual(again.snapshot.you, { role: 'player', name: 'Мио' });
    } finally {
      await r.done();
    }
  });

  test('a picture a player was let send comes no more once his link is taken off', async () => {
    const r = await room({ players: ROSTER });
    try {
      const gm = await r.gm();
      const [mio, yuli] = [await r.keyed(MIO), await r.keyed(YUJI)];
      const [his, others] = [await pictureOf(r, mio), await pictureOf(r, yuli)];
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'remove', name: 'Мио' } }), { ok: true });
      assert.deepEqual([await his(), await others()], [401, 200]);
    } finally {
      await r.done();
    }
  });

  test('a picture let go before the link went comes no more, though no page of its player is on the line', async () => {
    const r = await room({ players: ROSTER, pollMs: 50 });
    try {
      const gm = await r.gm();
      const yuli = await r.keyed(YUJI);
      const remove = () => gm.request('players:set', { op: { kind: 'remove', name: 'Мио' } });
      const rekey = () => gm.request('players:set', { op: { kind: 'rekey', name: 'Мио' } });
      /** The GM wrote another key for him into the file by hand. */
      const byHand = async () => {
        const at = rosterFile(r).players.map((p) => (p.name === 'Мио' ? { ...p, key: MIO } : p));
        fs.writeFileSync(path.join(r.campaignDir, 'players.json'), printPlayers({ players: at }));
        await soon('the file read', () => ((gm.all('players').at(-1)?.[0] ?? []) as PlayerKey[]).some((p) => p.key === MIO));
      };
      for (const [what, change] of [['a new link', rekey], ['a key put into the file by hand', byHand], ['taken off', remove]] as const) {
        const mio = await r.keyed(rosterFile(r).players.find((p) => p.name === 'Мио')!.key);
        const [his, other] = [await pictureOf(r, mio), await pictureOf(r, yuli)];
        mio.close();
        await soon('his page gone', () => !onLine(gm).includes('Мио'));
        await change();
        assert.deepEqual([await his(), await other()], [401, 200], what);
      }
    } finally {
      await r.done();
    }
  });

  test('typed names: once the table admits by links, a picture let go by a page that has left comes no more', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const [mio, yuli] = [await r.typed('Мио'), await r.typed('Юлий')];
      const [his, other] = [await pictureOf(r, mio), await pictureOf(r, yuli)];
      yuli.close();
      await soon('his page gone', () => !onLine(gm).includes('Юлий'));
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'add', name: 'Мио', hand: ['Мио'] } }), { ok: true });
      assert.deepEqual([await his(), await other()], [200, 401], 'Мио got his link and plays on');
    } finally {
      await r.done();
    }
  });

  test('a picture half-way when the link is taken off is stopped and leaves nothing', async () => {
    const r = await room({ players: ROSTER });
    try {
      const gm = await r.gm();
      const mio = await r.keyed(MIO);
      const picture = pngBytes(8, 8, 'x'.repeat(20_000));
      const a = await mio.request('asset:ticket', { kind: 'image', bytes: picture.length });
      assert.ok(a.ok);
      const up = http.request(`${r.t.url}/upload`, { method: 'POST', headers: { 'X-Ticket': a.ticket, 'Content-Length': picture.length } });
      const answer = new Promise<number | undefined>((done) => {
        up.on('response', (g) => { g.resume(); done(g.statusCode); });
        up.on('error', () => done(undefined));
      });
      await new Promise((sent) => up.write(picture.subarray(0, 10_000), sent));
      // the server holds the half: its part file is there
      const parts = () => fs.readdirSync(path.join(r.campaignDir, '.runtime', 'uploads')).length;
      await soon('the first half', () => parts() === 1);
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'remove', name: 'Мио' } }), { ok: true });
      up.end(picture.subarray(10_000));
      const said = await answer;
      assert.ok(said === 401 || said === undefined, String(said));
      const left = await gm.request('asset:list', {});
      assert.deepEqual(left.ok && left.items, []);
      await soon('the half taken away', () => parts() === 0);
    } finally {
      await r.done();
    }
  });

  test('what a player asked while his link was being taken off is not done, whether his page waits or has gone', async () => {
    const r = await room({ players: ROSTER });
    try {
      const gm = await r.gm();
      for (const leaves of [false, true]) {
        const mio = leaves ? await r.keyed(YUJI) : await r.keyed(MIO);
        const name = leaves ? 'Юлий' : 'Мио';
        // the lane is busy with the writes before it: what comes meanwhile waits
        const busy = Array.from({ length: 6 }, (_, i) => gm.request('players:set', { op: { kind: 'add', name: `Гром ${name} ${i}` } }));
        const off = gm.request('players:set', { op: { kind: 'remove', name } });
        await busy[0];
        let answer: unknown = null;
        mio.socket.emit('say', { text: `слова ${name}`, to: 'gm', rid: `r-${name}` }, (x: unknown) => (answer = x));
        if (leaves) {
          // the words are out of the page before it goes
          await new Promise<void>((sent) => mio.socket.io.engine.once('drain', () => sent()));
          mio.close();
        }
        assert.deepEqual([(await Promise.all(busy)).every((x) => x.ok), await off], [true, { ok: true }]);
        await gm.sync();
        assert.equal((answer as { ok?: boolean } | null)?.ok ?? false, false);
        assert.deepEqual(gm.all('journal'), [], name);
      }
    } finally {
      await r.done();
    }
  });

  test('links given to several players at once: everybody who plays stays, one already on the roster keeps his key', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.typed('Мио');
      const yuli = await r.typed('Юлий');
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'add', name: 'Мио', also: ['Юлий', 'мио', 'Надя'], hand: ['Мио', 'Юлий'] } }), { ok: true });
      const list = rosterFile(r).players;
      assert.deepEqual(list.map((p) => p.name), ['Мио', 'Юлий', 'Надя']);
      assert.deepEqual([mio.all('key'), yuli.all('key')], [[[list[0].key]], [[list[1].key]]]);
      assert.deepEqual([mio.socket.connected, yuli.socket.connected], [true, true]);
      assert.deepEqual([mio.all('bye'), yuli.all('bye')], [[], []]);
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'add', name: 'Осип', also: ['Юлий'] } }), { ok: true });
      assert.deepEqual(rosterFile(r).players.slice(0, 3), list);
      assert.deepEqual([mio.socket.connected, yuli.all('key').length], [true, 1]);
    } finally {
      await r.done();
    }
  });

  /** Whose open pages the GM is told would get their link by themselves. */
  const told = (gm: TestClient): string[] => ((gm.all('roster').at(-1)?.[0] ?? gm.snapshot.roster) as RosterEntry[]).filter((e) => e.hand === true).map((e) => e.name);
  const setAll = { kind: 'add', name: 'Юлий', also: ['Мио'], hand: ['Юлий', 'Мио'] };

  test('a table open to the internet hands no key to an open page: a stranger may sit there under a name of the campaign', async () => {
    for (const how of ['web', 'soon', 'was', 'site'] as const) {
      const r = await room(how === 'site' ? { publicOrigin: 'https://table.example' } : {});
      try {
        const gm = await r.gm();
        if (how === 'web' || how === 'was') r.t.table.setLink({ url: 'https://a.example', reach: 'web' });
        if (how === 'soon') r.t.table.setLink({ url: 'http://192.168.0.2:3000', reach: 'soon' });
        const stranger = await r.typed('Мио', 'stranger');
        // the tunnel has gone, who came by it has not
        if (how === 'was') r.t.table.setLink({ url: 'http://192.168.0.2:3000', reach: 'home' });
        assert.equal(stranger.snapshot.you.role, 'player');
        await gm.sync();
        assert.deepEqual(told(gm), [], how);
        const gone = stranger.dropped();
        assert.deepEqual(await gm.request('players:set', { op: setAll }), { ok: true });
        await gone;
        assert.deepEqual([stranger.all('key'), stranger.all('bye')], [[], [['key']]], how);
        assert.equal(await refusal(r.t.url, { role: 'player', name: 'Мио', device: device('stranger'), protocol: PROTOCOL }), 'key');
      } finally {
        await r.done();
      }
    }
  });

  test('a visitor from an address of the internet gets no key by himself, though the table knows of no way in from outside', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const [stranger, mio] = [await r.typed('Мио', 'stranger', { from: '203.0.113.7' }), await r.typed('Юлий', 'yuli', { from: '192.168.0.7', deaf: true })];
      await gm.sync();
      assert.deepEqual(told(gm), ['Юлий']);
      const gone = stranger.dropped();
      assert.deepEqual(await gm.request('players:set', { op: setAll }), { ok: true });
      await gone;
      await mio.sync();
      assert.deepEqual([stranger.all('key').length, mio.all('key').length], [0, 1]);
      mio.close();
      // nor does the browser of the name get it again from there
      const auth = { role: 'player', name: 'Юлий', device: device('yuli'), protocol: PROTOCOL };
      assert.equal(await refusal(r.t.url, auth, { from: '203.0.113.7' }), 'key');
      assert.equal(await refusal(r.t.url, auth, { from: '192.168.0.9' }), 'accepted');
    } finally {
      await r.done();
    }
  });

  test('at home a key goes to the one browser of the name, and the GM is told of it beforehand', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      r.t.table.setLink({ url: 'http://192.168.0.2:3000', reach: 'home' });
      // two pages of one browser, one page that names no browser, two browsers under one name
      const mio = [await r.typed('Мио'), await r.typed('Мио')];
      const bare = await r.join({ role: 'player', name: 'Осип', protocol: PROTOCOL });
      assert.equal((await gm.request('campaign:patch', { policy: { anyDevice: true } })).ok, true);
      const twice = [await r.typed('Юлий', 'one')];
      await gm.sync();
      assert.deepEqual(told(gm).sort(), ['Мио', 'Юлий']);
      twice.push(await r.typed('Юлий', 'two'));
      await gm.sync();
      assert.deepEqual(told(gm), ['Мио']);
      const gone = Promise.all([bare, ...twice].map((c) => c.dropped()));
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'add', name: 'Юлий', also: ['Мио', 'Осип'], hand: ['Юлий', 'Мио', 'Осип'] } }), { ok: true });
      await gone;
      const key = rosterFile(r).players[1].key;
      assert.deepEqual(mio.map((c) => c.all('key')), [[[key]], [[key]]]);
      for (const c of [bare, ...twice]) assert.deepEqual([c.all('key'), c.all('bye')], [[], [['key']]]);
    } finally {
      await r.done();
    }
  });

  test('another browser waiting at the door of a name leaves its key to the GM, and so does a name he was not asked about', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const [mio, yuli] = [await r.typed('Мио'), await r.typed('Юлий')];
      const knock = await r.typed('Мио', 'second');
      assert.equal(knock.snapshot.you.role, 'spectator');
      await gm.sync();
      assert.deepEqual(told(gm), ['Юлий']);
      const gone = Promise.all([mio, yuli, knock].map((c) => c.dropped()));
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'add', name: 'Юлий', also: ['Мио'], hand: ['Мио'] } }), { ok: true });
      await gone;
      for (const c of [mio, yuli, knock]) assert.deepEqual(c.all('key'), []);
    } finally {
      await r.done();
    }
  });

  test('a key nobody answered for is given again to the same browser when it comes back, and to no other', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const lost = await r.typed('Мио', 'mine', { deaf: true });
      assert.deepEqual(await gm.request('players:set', { op: { kind: 'add', name: 'Мио', hand: ['Мио'] } }), { ok: true });
      await lost.sync();
      lost.close();
      const key = rosterFile(r).players[0].key;
      const none = { role: 'player', name: 'Мио', protocol: PROTOCOL };
      for (const auth of [none, { ...none, device: device('other') }, { ...none, name: 'Юлий', device: device('mine') }]) assert.equal(await refusal(r.t.url, auth), 'key');
      assert.equal(r.t.table.admits({}), false, 'the gate of the map takes keys alone: the page asks here first');
      const back = await r.typed('мио', 'mine');
      assert.deepEqual(back.snapshot.you, { role: 'player', name: 'Мио', keyed: true });
      await back.sync();
      assert.deepEqual(back.all('key'), [[key]]);
      back.close();
      // it answered: from now on the key alone opens the table
      assert.equal(await refusal(r.t.url, { ...none, device: device('mine') }), 'key');
      assert.equal((await r.keyed(key)).snapshot.you.name, 'Мио');
    } finally {
      await r.done();
    }
  });

  test('a key not answered for is not given again once it was changed, the player was taken off, or the table opened to the internet', async () => {
    for (const how of ['rekey', 'remove', 'web'] as const) {
      const r = await room();
      try {
        const gm = await r.gm();
        const lost = await r.typed('Мио', 'mine', { deaf: true });
        assert.deepEqual(await gm.request('players:set', { op: { kind: 'add', name: 'Мио', also: ['Юлий'], hand: ['Мио'] } }), { ok: true });
        await lost.sync();
        lost.close();
        if (how === 'web') r.t.table.setLink({ url: 'https://a.example', reach: 'web' });
        else assert.deepEqual(await gm.request('players:set', { op: { kind: how, name: 'Мио' } }), { ok: true });
        assert.equal(await refusal(r.t.url, { role: 'player', name: 'Мио', device: device('mine'), protocol: PROTOCOL }), 'key', how);
      } finally {
        await r.done();
      }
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

  test('a name no file can keep things under does not come in, the others play on, and the GM is told which line to remove and can', async () => {
    const r = await room({ players: [{ name: 'constructor', key: MIO }, { name: 'Юлий', key: YUJI }] });
    try {
      assert.equal(await refusal(r.t.url, { role: 'player', name: '', key: MIO, protocol: PROTOCOL }), 'key');
      const yuji = await r.join({ role: 'player', name: '', key: YUJI, protocol: PROTOCOL });
      const gm = await r.gm();
      assert.match(JSON.stringify(gm.snapshot.problems), /имя «constructor» занято самой программой/);
      assert.ok((await gm.request('players:set', { op: { kind: 'remove', name: 'constructor' } })).ok);
      const add = await gm.request('players:set', { op: { kind: 'add', name: 'constructor' } });
      assert.equal(add.ok, false);
      assert.equal(yuji.socket.connected, true);
      const file = JSON.parse(fs.readFileSync(path.join(r.campaignDir, 'players.json'), 'utf8')) as { players: PlayerKey[] };
      assert.deepEqual(file.players.map((p) => p.name), ['Юлий']);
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
