import { PROTOCOL } from '../shared/protocol.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, describe, test } from 'node:test';
import { textTag } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import { SCHEMA } from '../shared/migrate.ts';
import type { Ability, AssetMeta, Character } from '../shared/model.ts';
import type { Delta, FileProblem, Mark, Notice, Requests, RevealPayload, RosterEntry, Snapshot, TokenMove } from '../shared/protocol.ts';
import type { AbilityGm, CharView } from '../shared/view.ts';
import { gmOriginOk, RATES } from './session.ts';
import type { TableServerProbe } from './session.ts';
import { CONNECTS, MAKES } from './rate.ts';
import {
  connectClient, fakeClock, GM_COOKIE, makeAbility, makeChar, makeToken, pngBytes, refusal, removeScratch, scratch, startTable, writeCampaign,
} from './testkit.ts';
import type { ClientAuth, FakeClock, TestClient, TestTable } from './testkit.ts';

after(removeScratch);

// ── A table to play on ───────────────────────────────────────────────────────

function campaign(): Parameters<typeof writeCampaign>[1] {
  return {
    chars: [
      makeChar('rin', {
        kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['strike'],
        vitals: { hp: 12, hpMax: 12, hpTemp: 0, counters: [{ id: 'ce', name: 'ПЭ', cur: 4, max: 4, reset: 'none', pinned: true }] },
      }),
      makeChar('aoi', { kind: 'pc', unique: true, name: 'Ада' }),
      makeChar('curse', { kind: 'npc', unique: false, name: 'Проклятие', vitals: { hp: 22, hpMax: 22, hpTemp: 0, counters: [] } }),
    ],
    abilities: [makeAbility('strike', { name: 'Удар' })],
    table: {
      scene: 'example',
      tokens: [
        makeToken('t-rin', 'rin', { p: [1, 0, 1] }),
        makeToken('t-curse', 'curse', { label: 'Проклятие 1', p: [3, 0, 3], vitals: { hp: 22, hpMax: 22, hpTemp: 0, counters: [] } }),
      ],
    },
  };
}

interface Room {
  t: TestTable;
  campaignDir: string;
  stateDir: string;
  join(auth: ClientAuth, o?: { cookie?: string; origin?: string }): Promise<TestClient>;
  gm(): Promise<TestClient>;
  player(name: string): Promise<TestClient>;
  done(): Promise<void>;
}

async function room(o: {
  files?: Parameters<typeof writeCampaign>[1] | null; clock?: FakeClock; pollMs?: number; probe?: TableServerProbe; dir?: string; publicOrigin?: string; carry?: Parameters<typeof startTable>[0]['carry'];
} = {}): Promise<Room> {
  const root = o.dir ?? scratch('session');
  const campaignDir = path.join(root, 'campaign');
  const stateDir = path.join(root, 'state');
  if (o.files !== null && o.dir === undefined) writeCampaign(campaignDir, o.files ?? campaign());
  const t = await startTable({ campaignDir, stateDir, clock: o.clock?.now, pollMs: o.pollMs, probe: o.probe, publicOrigin: o.publicOrigin, carry: o.carry });
  const clients: TestClient[] = [];
  const join = async (auth: ClientAuth, opts?: { cookie?: string; origin?: string }) => {
    const c = await connectClient(t.url, auth, opts);
    clients.push(c);
    return c;
  };
  return {
    t, campaignDir, stateDir, join,
    gm: () => join({ role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }),
    player: (name) => join({ role: 'player', name, protocol: PROTOCOL }),
    async done() {
      for (const c of clients) c.close();
      await t.close();
    },
  };
}

const ask = async <E extends keyof Requests>(c: TestClient, event: E, req: unknown) => {
  const r = await c.request(event, req);
  if (!r.ok) assert.fail(`${event}: ${JSON.stringify(r)}`);
  return r;
};

const deltas = (c: TestClient) => c.all('delta').map(([d]) => d as Delta);

/** Waits until `check` holds, for files the server writes in the background. */
async function until(check: () => boolean, what: string, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await sleep(20);
  }
}

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;

// ── Handshake and identity ───────────────────────────────────────────────────

/** The protocol of a page older than the refusal (tabletop-v1 before request ids). */
const OLD = 7;

describe('handshake', () => {
  test('a page of a protocol that reads the refusal, but not this one, is refused at the handshake', async () => {
    const r = await room();
    try {
      assert.equal(await refusal(r.t.url, { role: 'gm', protocol: PROTOCOL + 1 }, { cookie: GM_COOKIE }), 'protocol');
      assert.equal(await refusal(r.t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL + 1 }), 'protocol');
      // PROTOCOL 8 was the first to read the refusal: a page of it is told, and reloads
      assert.equal(await refusal(r.t.url, { role: 'player', name: 'Мио', protocol: 8 }), 'protocol');
    } finally {
      await r.done();
    }
  });

  test('a page older than the refusal joins only to turn stale: its snapshot names another protocol and nothing it sends is done', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      // tabletop-v1 sent PROTOCOL 7; a page older still sent none. Neither reads a refusal: Socket.IO never retries
      // after one, and the page would hang on «Нет связи». The snapshot's other protocol makes its store stale instead.
      const old = [
        await r.join({ role: 'player', name: 'Мио', protocol: OLD }),
        await r.join({ role: 'player', name: 'Мио' }),
        await r.join({ role: 'gm', protocol: OLD }, { cookie: GM_COOKIE }),
      ];
      for (const c of old) {
        assert.equal(c.snapshot.protocol, PROTOCOL);
        const moved = await c.request('token:move', { id: 't-rin', p: [5, 0, 5], final: true });
        assert.equal(moved.ok, false);
        assert.equal(!moved.ok && moved.code, 'stale');
        c.emit('mark', { p: [1, 0, 1] });
        assert.equal(c.socket.connected, true, 'a stale page is not pushed out for what it sends');
      }
      // an old GM page still needs the key
      assert.equal(await refusal(r.t.url, { role: 'gm', protocol: OLD }), 'forbidden');
      await gm.sync();
      assert.deepEqual(gm.all('token:move'), []);
      assert.deepEqual(gm.all('mark'), []);
      // an old page of a name pushes out no screen of the current version
      const live = await r.player('Мио');
      for (let i = 0; i < LIMITS.screensPerName; i++) await r.join({ role: 'player', name: 'Мио', protocol: OLD });
      await live.sync();
      assert.equal(live.socket.connected, true);
      assert.deepEqual((await ask(live, 'token:move', { id: 't-rin', p: [2, 0, 2], final: true })).ok, true);
    } finally {
      await r.done();
    }
  });

  test('a GM page from the public site in front of the server opens the GM socket, whatever Host the proxy passes', async () => {
    // the rule: this Host, or the public site; nothing else, and nothing that is no address
    assert.equal(gmOriginOk('http://127.0.0.1:3000', '127.0.0.1:3000'), true);
    assert.equal(gmOriginOk('https://table.example.org', '127.0.0.1:3000'), false);
    assert.equal(gmOriginOk('https://table.example.org', '127.0.0.1:3000', 'https://table.example.org'), true);
    assert.equal(gmOriginOk('https://TABLE.example.org:443', 'x', 'https://table.example.org'), true);
    assert.equal(gmOriginOk('http://table.example.org', '127.0.0.1:3000', 'https://table.example.org'), false);
    assert.equal(gmOriginOk('https://evil.example.org', '127.0.0.1:3000', 'https://table.example.org'), false);
    assert.equal(gmOriginOk('null', '127.0.0.1:3000', 'https://table.example.org'), false);
    const r = await room({ publicOrigin: 'https://table.example.org' });
    try {
      const gm = await r.join({ role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE, origin: 'https://table.example.org' });
      assert.deepEqual(gm.snapshot.you, { role: 'gm', name: '' });
      assert.equal(await refusal(r.t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE, origin: 'https://other.example.org' }), 'forbidden');
      // the key is still needed
      assert.equal(await refusal(r.t.url, { role: 'gm', protocol: PROTOCOL }, { origin: 'https://table.example.org' }), 'forbidden');
    } finally {
      await r.done();
    }
  });

  test('behind a public site the window says once that the web server in front is not named', async () => {
    for (const publicOrigin of ['https://table.example.org', undefined]) {
      const r = await room({ publicOrigin });
      try {
        // the engine's connection as a proxy in another container makes it
        (r.t.table.io.engine as unknown as NodeJS.EventEmitter).on('connection', (c: { remoteAddress: string; request: { headers: Record<string, string> } }) => {
          c.remoteAddress = '::ffff:172.18.0.1';
          c.request.headers['x-forwarded-for'] = '203.0.113.5';
        });
        await r.join({ role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
        await r.join({ role: 'player', name: 'Аня', protocol: PROTOCOL });
        const said = r.t.log.filter((l) => l.includes('--proxy'));
        assert.equal(said.length, publicOrigin ? 1 : 0);
        if (publicOrigin) assert.match(said[0], /--proxy 172\.18\.0\.1 /);
      } finally {
        await r.done();
      }
    }
  });

  test('the GM needs the key cookie and, when the page names an origin, this host', async () => {
    const r = await room();
    try {
      assert.equal(await refusal(r.t.url, { role: 'gm', protocol: PROTOCOL }), 'forbidden');
      assert.equal(await refusal(r.t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE, origin: 'http://localhost:5999' }), 'forbidden');
      const gm = await r.join({ role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE, origin: r.t.url });
      const s: Snapshot = gm.snapshot;
      assert.deepEqual(s.you, { role: 'gm', name: '' });
      assert.equal(s.protocol, PROTOCOL);
      assert.equal(s.scene, 'example');
      assert.equal(s.fxCatalog, 0);
      assert.deepEqual(s.settings, { camLock: false, lockSheets: false, grid: true });
      assert.equal(s.table.chars.find((c) => c.id === 'rin')?.view, 'gm');
      assert.deepEqual(s.problems, []);
    } finally {
      await r.done();
    }
  });

  test('a name that is empty or kept for the table watches; a player page in the GM\'s browser stays a player', async () => {
    const r = await room();
    try {
      assert.deepEqual((await r.player('')).snapshot.you, { role: 'spectator', name: '' });
      assert.deepEqual((await r.player('  ВЕДУЩИЙ ')).snapshot.you, { role: 'spectator', name: '' });
      const mio = await r.join({ role: 'player', name: '  Мио\u{200b} ', protocol: PROTOCOL }, { cookie: GM_COOKIE });
      assert.deepEqual(mio.snapshot.you, { role: 'player', name: 'Мио' });
      const rin = mio.snapshot.table.chars.find((c) => c.id === 'rin');
      assert.equal(rin?.view, 'sheet');
      assert.deepEqual(mio.snapshot.problems, []);
      assert.deepEqual(mio.snapshot.roster, []);
      assert.deepEqual(mio.snapshot.table.abilities.map((a) => [a.id, a.view]), [['strike', 'public']]);
      const watcher = await r.player('');
      assert.deepEqual(watcher.snapshot.table.chars.map((c) => [c.id, c.view]).sort(), [['aoi', 'card'], ['curse', 'card'], ['rin', 'card']]);
      assert.deepEqual(watcher.snapshot.table.abilities, []);
    } finally {
      await r.done();
    }
  });

  test('named screens are capped; the GM still joins', async () => {
    const r = await room();
    try {
      for (let i = 0; i < LIMITS.sockets; i++) await r.player(`Игрок ${i}`);
      assert.equal(await refusal(r.t.url, { role: 'player', name: 'Лишний', protocol: PROTOCOL }), 'full');
      assert.equal((await r.gm()).snapshot.you.role, 'gm');
    } finally {
      await r.done();
    }
  });

  test('a page that connects in a loop is told to wait; the GM still gets in, and with time so does the player', async () => {
    const clock = fakeClock();
    const r = await room({ clock });
    try {
      const ask = { role: 'player', name: 'Петля', protocol: PROTOCOL } as const;
      for (let i = 0; i < CONNECTS.each.burst; i++) (await r.player('Петля')).close();
      assert.equal(await refusal(r.t.url, ask), 'busy');
      assert.equal((await r.gm()).snapshot.you.role, 'gm');
      clock.advance(5_000);
      assert.equal((await r.player('Петля')).snapshot.you.role, 'player');
    } finally {
      await r.done();
    }
  });

  test('nameless screens have a small cap of their own: the newest pushes out the oldest, and named players still get in', async () => {
    const r = await room();
    try {
      const watchers: TestClient[] = [];
      for (let i = 0; i < LIMITS.sockets; i++) watchers.push(await r.player(''));
      const named = await r.player('Миша');
      assert.equal(named.snapshot.you.role, 'player');
      assert.equal(await watchers[0].dropped(), 'io server disconnect');
      assert.equal(watchers.filter((w) => w.socket.connected).length, LIMITS.spectators);
      assert.ok(watchers.at(-1)!.socket.connected);
    } finally {
      await r.done();
    }
  });

  test('a seventh screen pushes out the screen silent longest, not a live one that joined first, and tells it why', async () => {
    const clock = fakeClock();
    const r = await room({ clock });
    try {
      const laptop = await r.player('Сеня');
      clock.advance(1_000);
      const phones: TestClient[] = [];
      for (let i = 1; i < LIMITS.screensPerName; i++) {
        phones.push(await r.player('сеня'));
        clock.advance(10);
      }
      clock.advance(20_000);
      await laptop.socket.timeout(2_000).emitWithAck('time');
      const newest = await r.player('Сеня');
      assert.equal(await phones[0].dropped(), 'io server disconnect');
      assert.deepEqual(phones[0].all('bye'), [['screens']]);
      assert.ok(laptop.socket.connected, 'the live laptop stays');
      assert.ok(newest.socket.connected);
    } finally {
      await r.done();
    }
  });

  test('a seventh screen of one name pushes out the oldest', async () => {
    const r = await room();
    try {
      const screens: TestClient[] = [];
      for (let i = 0; i < LIMITS.screensPerName; i++) screens.push(await r.player('Мио'));
      const gm = await r.gm();
      const newest = await r.player('мио');
      assert.equal(await screens[0].dropped(), 'io server disconnect');
      assert.ok(newest.socket.connected);
      assert.ok(screens.slice(1).every((s) => s.socket.connected));
      await gm.sync();
      const last = gm.all('roster').at(-1)![0] as RosterEntry[];
      assert.deepEqual(last, [{ name: 'Мио', screens: LIMITS.screensPerName }]);
    } finally {
      await r.done();
    }
  });
});

describe('the gate', () => {
  test('a frame over the player cap ends that connection; others are answered, the GM may send large frames', async () => {
    const r = await room();
    try {
      const mio = await r.player('Мио');
      const katya = await r.player('Катя');
      const gm = await r.gm();
      mio.emit('char:patch', { id: 'rin', set: { notes: { base: textTag(''), text: 'x'.repeat(LIMITS.frameBytes.player + 100) } } }, () => {});
      assert.equal(await mio.dropped(), 'io server disconnect');
      assert.equal((await katya.request('char:claim', { id: 'aoi' })).ok, true);
      gm.emit('reveal', { id: 'big', title: 'Большое', level: 'ground', object: { data: 'y'.repeat(200_000) }, view: { place: 'hall' } }, false, null);
      await gm.sync();
      assert.ok(gm.socket.connected);
    } finally {
      await r.done();
    }
  });

  test('an event outside the role is refused; a page that keeps sending them is cut off', async () => {
    const r = await room();
    try {
      const mio = await r.player('Мио');
      const watcher = await r.player('');
      const gm = await r.gm();
      assert.deepEqual(await mio.request('char:delete', { id: 'aoi' }), { ok: false, code: 'forbidden' });
      assert.deepEqual(await watcher.request('char:claim', { id: 'aoi' }), { ok: false, code: 'forbidden' });
      assert.deepEqual(await gm.request('rename', { to: 'Мастер', carry: false }), { ok: false, code: 'forbidden' });
      // the doll of an old page
      mio.emit('token', [1, 0, 1]);
      mio.emit('tokenGone', 'Мио');
      await mio.sync();
      assert.ok(mio.socket.connected);
      for (let i = 0; i < 300; i++) watcher.emit('token', [i, 0, 0]);
      assert.equal(await watcher.dropped(), 'io server disconnect');
      assert.ok(mio.socket.connected);
    } finally {
      await r.done();
    }
  });

  test('rate buckets per socket, on the server\'s clock; a final move is never lost to its bucket', async () => {
    const clock = fakeClock();
    const r = await room({ clock });
    try {
      const mio = await r.player('Мио');
      const gm = await r.gm();
      const results: string[] = [];
      for (let i = 0; i < 31; i++) {
        const a = await mio.request('char:patch', { id: 'rin', set: { vitals: { hp: i } } });
        results.push(a.ok ? 'ok' : a.code);
      }
      assert.deepEqual(results.slice(28), ['ok', 'ok', 'rate']);
      clock.advance(1_000);
      const more: string[] = [];
      for (let i = 0; i < 16; i++) {
        const a = await mio.request('char:patch', { id: 'rin', set: { vitals: { hp: i } } });
        more.push(a.ok ? 'ok' : a.code);
      }
      assert.equal(more.filter((x) => x === 'ok').length, 15);
      for (let i = 0; i < 30; i++) mio.emit('token:move', { id: 't-rin', p: [i / 10, 0, 1], final: false });
      const finals = [];
      for (let i = 0; i < 30; i++) finals.push(await mio.request('token:move', { id: 't-rin', p: [2, 0, i / 10], final: true }));
      assert.ok(finals.every((a) => a.ok));
      await gm.sync();
      const streamed = gm.all('token:move').filter(([m]) => !(m as TokenMove).final);
      assert.ok(streamed.length >= 1 && streamed.length <= RATES.move.burst, `${streamed.length} intermediate frames`);
    } finally {
      await r.done();
    }
  });

  test('a time request over its bucket goes unanswered: the answer to time is a number, never a refusal', async () => {
    const clock = fakeClock();
    const r = await room({ clock });
    try {
      const mio = await r.player('Мио');
      const answers: unknown[] = [];
      for (let i = 0; i < RATES.time.burst; i++) answers.push(await mio.socket.timeout(2_000).emitWithAck('time'));
      assert.deepEqual(answers, Array(RATES.time.burst).fill(clock.now()));
      await assert.rejects(mio.socket.timeout(300).emitWithAck('time'), /timed out/);
      assert.ok(mio.socket.connected);
    } finally {
      await r.done();
    }
  });

  test('a handler that throws answers internal and tells the GM; the next request works', async () => {
    let boom = false;
    const r = await room({ probe: { op: (event) => { if (boom && event === 'char:patch') throw new Error('сбой для проверки'); } } });
    try {
      const mio = await r.player('Мио');
      const gm = await r.gm();
      boom = true;
      const told = gm.next('notice');
      assert.deepEqual(await mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 1 } } }), { ok: false, code: 'internal' });
      const [n] = (await told) as [Notice];
      assert.equal(n.code, 'internal');
      assert.match(n.text, /сбой для проверки/);
      boom = false;
      assert.equal((await mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 2 } } })).ok, true);
      await mio.sync();
      assert.equal(mio.all('notice').length, 0);
    } finally {
      await r.done();
    }
  });

  test('a request that does not read is bad input with its issues', async () => {
    const r = await room();
    try {
      const mio = await r.player('Мио');
      const a = await mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 'много' } }, extra: 1 });
      assert.equal(a.ok, false);
      assert.ok(!a.ok && a.code === 'bad-input' && a.issues && a.issues.length >= 2 && typeof a.msg === 'string');
    } finally {
      await r.done();
    }
  });
});

describe('screens and names', () => {
  test('two screens of one name: an edit reaches the other screen; a figurine put down is told to both, a frame of a drag not to the hand', async () => {
    const r = await room();
    try {
      const phone = await r.player('Мио');
      const laptop = await r.player('мио');
      await ask(phone, 'char:patch', { id: 'rin', set: { vitals: { hp: 5 } } });
      await laptop.sync();
      const sheet = deltas(laptop).flatMap((d) => d.chars ?? []).find((c) => c.id === 'rin') as CharView & { vitals: { hp: number } };
      assert.equal(sheet.vitals.hp, 5);
      phone.emit('token:move', { id: 't-rin', p: [3, 0, 3], final: false });
      await phone.sync();
      await laptop.sync();
      assert.deepEqual([laptop.all('token:move').map(([m]) => (m as TokenMove).p), phone.all('token:move').length], [[[3, 0, 3]], 0]);
      await ask(phone, 'token:move', { id: 't-rin', p: [4, 0, 4], final: true });
      await laptop.sync();
      await phone.sync();
      assert.deepEqual(laptop.all('token:move').map(([m]) => (m as TokenMove).p), [[3, 0, 3], [4, 0, 4]]);
      assert.deepEqual(phone.all('token:move').map(([m]) => [(m as TokenMove).p, (m as TokenMove).final]), [[[4, 0, 4], true]]);
    } finally {
      await r.done();
    }
  });

  test('F12: rename carries the characters when the new name is free; the other screen of the old name loses the sheet', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const second = await r.player('Мио');
      const said = await ask(mio, 'say', { text: 'иду', to: 'all', rid: 'r-1' });
      const res = await ask(mio, 'rename', { to: 'Мия', carry: true });
      assert.deepEqual(res, { ok: true, name: 'Мия', carried: 1 });
      assert.deepEqual(await ask(mio, 'say', { text: 'иду', to: 'all', rid: 'r-1' }), said, 'sent again under the new name, it is the one before');
      await gm.sync();
      await second.sync();
      const rin = deltas(second).flatMap((d) => d.chars ?? []).find((c) => c.id === 'rin');
      assert.equal(rin?.view, 'card');
      assert.deepEqual(deltas(second).flatMap((d) => d.gone?.abilities ?? []), ['strike']);
      const roster = gm.all('roster').at(-1)![0] as RosterEntry[];
      assert.deepEqual(roster.map((e) => [e.name, e.screens]).sort(), [['Мио', 1], ['Мия', 1]]);
      const katya = await r.player('Катя');
      await ask(katya, 'char:claim', { id: 'aoi' });
      // a name somebody else holds characters under carries nothing
      assert.deepEqual(await ask(mio, 'rename', { to: 'Катя', carry: true }), { ok: true, name: 'Катя', carried: 0 });
      const watcher = await r.player('');
      assert.deepEqual(await ask(watcher, 'rename', { to: 'Ира', carry: false }), { ok: true, name: 'Ира', carried: 0 });
      assert.deepEqual((await watcher.request('rename', { to: '   ', carry: false })).ok, false);
    } finally {
      await r.done();
    }
  });

  test('a page cannot take name after name, nor a watcher a place at a full table', async () => {
    const clock = fakeClock();
    const r = await room({ clock });
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      for (let i = 0; i < 20; i++) await ask(mio, 'rename', { to: `Имя ${i}`, carry: false });
      const code = async (to: string) => {
        const a = await mio.request('rename', { to, carry: false });
        return a.ok ? 'ok' : a.code;
      };
      assert.equal(await code('Имя 20'), 'rate');
      clock.advance(2_000);
      assert.deepEqual([await code('Имя 21'), await code('Имя 22')], ['ok', 'rate']);
      await gm.sync();
      assert.deepEqual(gm.all('roster').at(-1), [[{ name: 'Имя 21', screens: 1 }]]);

      const watcher = await r.player('');
      await Promise.all(Array.from({ length: LIMITS.sockets - 1 }, (_, i) => r.player(`Игрок ${i}`)));
      const full = await watcher.request('rename', { to: 'Ира', carry: false });
      assert.equal(!full.ok && full.code, 'limit');
      clock.advance(2_000);
      assert.equal(await code('Мио'), 'ok', 'who sits already changes his name');
    } finally {
      await r.done();
    }
  });

  test('F8: a refused move is answered with the stored place; a reconnect brings a fresh snapshot', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      mio.emit('token:move', { id: 't-rin', p: [2, 0, 2], final: false });
      await ask(mio, 'token:move', { id: 't-rin', p: [2.5, 0, 2.5], final: true });
      await gm.sync();
      await mio.sync();
      // a player may not put his figurine on a wall: refused, and answered with the stored place
      const back = mio.next('token:move');
      assert.deepEqual(await mio.request('token:move', { id: 't-rin', p: [4.9, 2, 2], up: [-1, 0, 0], final: true }), { ok: false, code: 'forbidden' });
      assert.deepEqual((await back)[0], { id: 't-rin', p: [2.5, 0, 2.5], ry: 0, final: true });
      mio.close();
      const again = await r.player('Мио');
      assert.deepEqual(again.snapshot.table.tokens.find((t) => t.id === 't-rin')?.p, [2.5, 0, 2.5]);
    } finally {
      await r.done();
    }
  });

  test('a refused move of a figurine on a wall is answered with its place and its surface', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      await ask(gm, 'token:move', { id: 't-rin', p: [4.9, 1.4, 2], ry: 0.5, up: [-1, 0, 0], final: true });
      await mio.sync();
      const back = mio.next('token:move');
      assert.deepEqual(await mio.request('token:move', { id: 't-rin', p: [4.9, 2, 2], up: [-1, 0, 0], final: true }), { ok: false, code: 'forbidden' });
      assert.deepEqual((await back)[0], { id: 't-rin', p: [4.9, 1.4, 2], ry: 0.5, up: [-1, 0, 0], final: true });
    } finally {
      await r.done();
    }
  });
});

describe('moves with a path', () => {
  const SEGS = [
    { kind: 'run', points: [[3, 0, 3], [3, 0, 6]], up: [0, 1, 0] },
    { kind: 'climb', points: [[3, 0, 6], [3, 2, 6]], up: [0, 0, -1] },
  ];

  test('the start is the server’s moment; every screen gets the path, the mover too; a late screen finds it in its snapshot', async () => {
    const clock = fakeClock();
    const root = scratch('session-path');
    writeCampaign(path.join(root, 'campaign'), campaign());
    const r = await room({ clock, dir: root });
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      clock.advance(1_234);
      const seen = mio.next('token:move');
      const own = gm.next('token:move');
      await ask(gm, 'token:move', { id: 't-curse', p: [0, 0, 0], final: true, path: { segs: SEGS, speed: 2.5 } });
      const expected = { t0: clock.now(), dur: 2_000, segs: SEGS };
      const [m] = (await seen) as [TokenMove];
      assert.deepEqual(m, { id: 't-curse', p: [3, 2, 6], ry: m.ry, up: [0, 0, -1], path: expected, final: true });
      assert.deepEqual(((await own) as [TokenMove])[0].path, expected, 'the GM’s own screen plays it on the same clock');
      clock.advance(800);
      const late = await r.player('Катя');
      const t = late.snapshot.table.tokens.find((x) => x.id === 't-curse');
      assert.deepEqual(t?.path, expected, 'mid-way: the page draws it where it is now');
      assert.deepEqual(t?.p, [3, 2, 6]);
      // a player's own path on foot, and a refusal of one over the ceiling
      await ask(mio, 'token:move', { id: 't-rin', p: [0, 0, 0], final: true, path: { segs: [{ kind: 'run', points: [[1, 0, 1], [2, 0, 1]], up: [0, 1, 0] }] } });
      const ceiling = [{ kind: 'ceiling', points: [[1, 0, 1], [2, 0, 1]], up: [0, -1, 0] }, { kind: 'drop', points: [[2, 0, 1], [2, 0, 2]], up: [0, 1, 0] }];
      assert.deepEqual(await mio.request('token:move', { id: 't-rin', p: [0, 0, 0], final: true, path: { segs: ceiling } }), { ok: false, code: 'forbidden' });
      const bad = await mio.request('token:move', { id: 't-rin', p: [0, 0, 0], final: false, path: { segs: SEGS } });
      assert.equal(bad.ok === false && bad.code, 'bad-input');
      // after the end a screen that comes gets the end alone
      clock.advance(2_000);
      const after = await r.player('Юки');
      const done = after.snapshot.table.tokens.find((x) => x.id === 't-curse');
      assert.equal(done !== undefined && 'path' in done, false);
      assert.deepEqual(done?.p, [3, 2, 6]);
    } finally {
      await r.done();
    }
    // the table file keeps the end and never the way
    const table = readJson(path.join(root, 'campaign', 'tables', 'example.json')) as { tokens: Array<Record<string, unknown>> };
    const curse = table.tokens.find((x) => x.id === 't-curse');
    assert.deepEqual(curse?.p, [3, 2, 6]);
    assert.deepEqual(curse?.up, [0, 0, -1]);
    assert.equal(JSON.stringify(table).includes('"path"'), false);
  });
});

describe('moves with a path: their own bucket', () => {
  test('a player\u2019s path moves take a bucket of their own; plain final moves and drags keep theirs', async () => {
    const clock = fakeClock();
    const r = await room({ clock });
    try {
      const mio = await r.player('Мио');
      const walk = (i: number) => ({ id: 't-rin', p: [0, 0, 0], final: true, path: { segs: [{ kind: 'run', points: [[1, 0, i % 2 + 1], [1, 0, 2 - i % 2]], up: [0, 1, 0] }] } });
      const answers: string[] = [];
      for (let i = 0; i < RATES.path.burst + 1; i++) {
        const a = await mio.request('token:move', walk(i));
        answers.push(a.ok ? 'ok' : a.code);
      }
      assert.deepEqual(answers, [...Array.from({ length: RATES.path.burst }, () => 'ok'), 'rate']);
      // a plain final move is never lost to a bucket, and the bucket of paths fills again on the server's clock
      assert.deepEqual(await mio.request('token:move', { id: 't-rin', p: [2, 0, 2], final: true }), { ok: true });
      clock.advance(1_000);
      assert.deepEqual(await mio.request('token:move', walk(9)), { ok: true });
      const gm = await r.gm();
      for (let i = 0; i < 10; i++) assert.deepEqual(await gm.request('token:move', walk(i)), { ok: true }, 'the GM has no bucket');
    } finally {
      await r.done();
    }
  });
});

describe('flows', () => {
  test('F1, F2, F3: join, claim, put the figurine down, lower HP, and a notes conflict', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const katya = await r.player('Катя');
      const other = await r.player('Юки');
      assert.deepEqual(katya.snapshot.table.chars.filter((c) => c.kind === 'pc').map((c) => [c.id, c.owner]).sort(), [['aoi', null], ['rin', 'Мио']]);
      await ask(katya, 'char:claim', { id: 'aoi' });
      await katya.sync();
      const claimed = deltas(katya).flatMap((d) => d.chars ?? []).find((c) => c.id === 'aoi');
      assert.equal(claimed?.view, 'sheet');
      const { ids } = await ask(katya, 'token:add', { char: 'aoi', at: [[0, 0, 0]] });
      await other.sync();
      assert.ok(deltas(other).some((d) => d.tokens?.some((t) => t.id === ids[0])));
      await ask(katya, 'char:patch', { id: 'aoi', set: { vitals: { hp: 7 } } });
      await other.sync();
      const card = deltas(other).flatMap((d) => d.chars ?? []).filter((c) => c.id === 'aoi').at(-1) as { hp: { hp: number } };
      assert.equal(card.hp.hp, 7);
      await ask(gm, 'char:patch', { id: 'aoi', set: { notes: { base: textTag(''), text: 'T1' } } });
      const conflict = await katya.request('char:patch', { id: 'aoi', set: { notes: { base: textTag(''), text: 'моё' } } });
      assert.deepEqual(conflict, { ok: false, code: 'conflict', current: 'T1' });
      await ask(katya, 'char:patch', { id: 'aoi', set: { notes: { base: textTag('T1'), text: 'моё' } } });
      const file = readJson(path.join(r.campaignDir, 'characters', 'aoi.json'));
      assert.equal(file.notes, 'моё');
      assert.equal(file.owner, 'Катя');
      assert.equal((file.vitals as { hp: number }).hp, 7);
    } finally {
      await r.done();
    }
  });

  test('F5: save, remark, approve, assign: the file changes in those values, the owner gets the ability with the sheet', async () => {
    const r = await room({
      files: {
        ...campaign(),
        abilities: [makeAbility('strike', { name: 'Удар' }), makeAbility('hollow', { name: 'Пурпур', description: 'шар' })],
      },
    });
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const file = path.join(r.campaignDir, 'abilities', 'hollow.json');
      const before = fs.readFileSync(file, 'utf8').split('\n');
      const rev = (gm.snapshot.table.abilities.find((a) => a.id === 'hollow') as AbilityGm).rev;
      const saved = await ask(gm, 'ability:save', { id: 'hollow', base: rev, ops: [{ path: '/fx/blocks/1/at', value: 0.4 }] });
      const after = fs.readFileSync(file, 'utf8').split('\n');
      const changed = after.filter((line, i) => line !== before[i]);
      assert.deepEqual(changed.map((l) => l.trim()), ['"at": 0.4,']);
      const remark = await ask(gm, 'ability:remark', { id: 'hollow', op: { kind: 'add', text: 'сделай снаряд медленнее' } });
      const withRemark = readJson(file);
      assert.deepEqual(Object.keys(withRemark).slice(0, 6), ['v', 'id', 'name', 'status', 'remarks', 'icon']);
      assert.equal((withRemark.remarks as Array<{ at: number }>)[0].at, remark.at);
      await ask(gm, 'ability:status', { id: 'hollow', base: remark.rev, status: 'approved' });
      const approved = readJson(file);
      assert.equal(approved.status, 'approved');
      assert.match(String(approved.approvedTag), /^[0-9a-f]{16}$/);
      assert.ok(saved.rev < remark.rev);
      await mio.sync();
      const quiet = deltas(mio).length;
      await ask(gm, 'char:patch', { id: 'rin', set: { abilities: ['strike', 'hollow'] } });
      await mio.sync();
      const fresh = deltas(mio).slice(quiet);
      assert.equal(fresh.length, 1);
      assert.deepEqual(fresh[0].abilities?.map((a) => [a.id, a.view]), [['hollow', 'public']]);
      assert.deepEqual(fresh[0].chars?.map((c) => [c.id, c.view]), [['rin', 'sheet']]);
    } finally {
      await r.done();
    }
  });

  test('F4, F6: a new ability file is a draft for the GM only; an outside edit of an approved one is "changed" and stays on the sheet', async () => {
    const r = await room({ pollMs: 25 });
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const told = gm.next('notice', 5_000);
      fs.writeFileSync(path.join(r.campaignDir, 'abilities', 'purple.json'), JSON.stringify({ name: 'Пурпур', target: { kind: 'token' }, fx: { blocks: [] } }));
      const [n] = (await told) as [Notice];
      assert.equal(n.code, 'file-added');
      assert.equal(n.text, 'Новая способность: «Пурпур» (черновик)');
      await gm.sync();
      const added = deltas(gm).flatMap((d) => d.abilities ?? []).find((a) => a.id === 'purple') as AbilityGm;
      assert.equal(added.effective, 'draft');
      await mio.sync();
      assert.equal(deltas(mio).flatMap((d) => d.abilities ?? []).length, 0);

      const rev = (gm.snapshot.table.abilities.find((a) => a.id === 'strike') as AbilityGm).rev;
      await ask(gm, 'ability:status', { id: 'strike', base: rev, status: 'approved' });
      const file = path.join(r.campaignDir, 'abilities', 'strike.json');
      const edited = readJson(file) as unknown as Ability & { fx: { blocks: Array<Record<string, unknown>> } };
      edited.fx.blocks[0].dur = 2.5;
      await mio.sync();
      const mioBefore = mio.all('delta').length;
      fs.writeFileSync(file, JSON.stringify(edited, null, 2));
      const resetOf = () => gm.all('notice').map(([x]) => x as Notice).find((x) => x.code === 'approval-reset');
      await until(() => resetOf() !== undefined, 'approval-reset', 5_000);
      assert.equal(resetOf()!.text, 'Способность «Удар» изменена после проверки');
      assert.equal(resetOf()!.file, 'abilities/strike.json');
      await gm.sync();
      const latest = deltas(gm).flatMap((d) => d.abilities ?? []).filter((a) => a.id === 'strike').at(-1) as AbilityGm;
      assert.equal(latest.effective, 'changed');
      await mio.sync();
      assert.equal(mio.all('delta').length, mioBefore);
    } finally {
      await r.done();
    }
  });

  test('files of a kit the GM has just taken come to the table without a notice each; the next change of one is news', async () => {
    const r = await room({ pollMs: 25 });
    try {
      const gm = await r.gm();
      const put = (id: string, name: string) => fs.writeFileSync(path.join(r.campaignDir, 'abilities', `${id}.json`), JSON.stringify({ name, target: { kind: 'token' }, fx: { blocks: [] } }));
      const files = () => gm.all('notice').map(([n]) => (n as Notice).file);
      const came = () => deltas(gm).flatMap((d) => d.abilities ?? []).some((x) => x.id === 'bless');
      put('bless', 'Благословение');
      r.t.table.filesGiven(['abilities/bless.json', 'library/well.json']);
      // not given: its notice comes. Either of the two may be read first
      put('purple', 'Пурпур');
      await until(() => came() && files().length > 0, 'both files on the table and the notice of one');
      await gm.sync();
      assert.deepEqual(files(), ['abilities/purple.json']);
      const second = gm.next('notice', 5_000);
      put('bless', 'Благословение и ещё');
      const [n] = (await second) as [Notice];
      assert.deepEqual([n.code, n.file], ['file-changed', 'abilities/bless.json']);
    } finally {
      await r.done();
    }
  });

  test('F7: edits made while a file is broken are held and merged when it is fixed', async () => {
    const r = await room({ pollMs: 25 });
    try {
      const gm = await r.gm();
      const file = path.join(r.campaignDir, 'characters', 'curse.json');
      const good = fs.readFileSync(file, 'utf8');
      const broke = gm.next('problems', 5_000);
      fs.writeFileSync(file, good.replace('"stats"', '"stats" 7'));
      const [list] = (await broke) as [FileProblem[]];
      const p = list.find((x) => x.file === 'characters/curse.json')!;
      assert.equal(p.kind, 'syntax');
      assert.equal(p.serving, 'last-good');
      assert.deepEqual(p.actions, ['overwrite']);
      await ask(gm, 'char:patch', { id: 'curse', set: { vitals: { hp: 15 } } });
      await ask(gm, 'char:patch', { id: 'curse', set: { vitals: { hp: 11 } } });
      await gm.sync();
      const pending = (gm.all('problems').at(-1)![0] as FileProblem[]).find((x) => x.file === 'characters/curse.json')!;
      assert.equal(pending.pending, true);
      const fixed = JSON.parse(good) as Character;
      fixed.stats = [18, 12, 14, 6, 10, 6];
      const merged = gm.next('notice', 5_000);
      fs.writeFileSync(file, JSON.stringify(fixed, null, 2));
      const [n] = (await merged) as [Notice];
      assert.equal(n.code, 'file-changed');
      // B2: the world takes a file with the final Защита, so Dexterity 10 → 12 moves it from 10 to 11 as well
      assert.deepEqual(n.fields, ['/stats', '/defense']);
      await until(() => {
        const now = readJson(file) as unknown as Character;
        return now.vitals.hp === 11 && now.stats[0] === 18;
      }, 'the merged file');
      await gm.sync();
      assert.equal((gm.all('problems').at(-1)![0] as FileProblem[]).some((x) => x.file === 'characters/curse.json'), false);
    } finally {
      await r.done();
    }
  });

  test('F13: a broken character file at start: its figurines wait unseen, the GM sees why; fixing the file brings them back', async () => {
    const files = campaign();
    const root = scratch('session-f13');
    const campaignDir = path.join(root, 'campaign');
    writeCampaign(campaignDir, {
      ...files,
      chars: files.chars!.filter((c) => c.id !== 'rin'),
      table: { scene: 'example', tokens: [...files.table!.tokens, makeToken('t-ghost', 'ghost')] },
      files: { 'characters/rin.json': '{\n  "kind": "pc",\n  "name": "Рин"\n  "owner": "Мио"\n}\n' },
    });
    const r = await room({ dir: root, pollMs: 25 });
    try {
      const report = r.t.table.report();
      assert.match(report[0], /^Кампания: 2 персонажа, 1 способность, 2 фигурки на сцене; файлов с ошибками: 1$/);
      assert.ok(report.some((l) => l.startsWith('  characters/rin.json:4:3 [syntax]')));
      const ids = () => (readJson(path.join(campaignDir, 'tables', 'example.json')) as { tokens: Array<{ id: string }> }).tokens.map((t) => t.id);
      await until(() => ids().join() === 't-rin,t-curse', 'the table without the figurine whose file is gone');
      const copies = fs.readdirSync(path.join(campaignDir, 'backups', 'tables', 'example'));
      assert.ok(copies.some((name) => name.endsWith('.deleted.json')));
      const gm = await r.gm();
      const broken = gm.snapshot.problems.find((p) => p.file === 'characters/rin.json')!;
      assert.equal(broken.serving, 'nothing');
      assert.deepEqual(broken.actions, []);
      const orphan = gm.snapshot.problems.find((p) => p.kind === 'orphan')!;
      assert.equal(orphan.file, 'tables/example.json');
      assert.equal(orphan.level, 'warn');
      assert.equal(gm.snapshot.table.tokens.some((t) => t.id === 't-rin'), false);
      const katya = await r.player('Катя');
      assert.equal(katya.snapshot.table.tokens.some((t) => t.id === 't-rin'), false);
      const back = katya.next('delta', 5_000);
      fs.writeFileSync(path.join(campaignDir, 'characters', 'rin.json'), '{ "kind": "pc", "name": "Рин", "owner": "Мио" }');
      const [d] = (await back) as [Delta];
      assert.deepEqual(d.tokens?.map((t) => t.id), ['t-rin']);
      assert.deepEqual(d.chars?.map((c) => c.id), ['rin']);
      await gm.sync();
      assert.equal((gm.all('problems').at(-1)![0] as FileProblem[]).length, 0);
    } finally {
      await r.done();
    }
  });

  test('a figurine whose character file exists but did not load stays on the table, unseen, until the character loads', async () => {
    const root = scratch('session-cap');
    const campaignDir = path.join(root, 'campaign');
    // one file more than the folder takes: the last in name order does not load, and it has no problem of its own
    const chars = Array.from({ length: LIMITS.characters + 1 }, (_, i) => makeChar(`c${String(i).padStart(3, '0')}`));
    const first = chars[0].id;
    const last = chars[LIMITS.characters].id;
    writeCampaign(campaignDir, {
      chars,
      table: { scene: 'example', tokens: [makeToken('t-first', first), makeToken('t-last', last), makeToken('t-ghost', 'ghost')] },
    });
    const ids = (file: string) => (readJson(file) as { tokens: Array<{ id: string }> }).tokens.map((t) => t.id);
    const tableFile = path.join(campaignDir, 'tables', 'example.json');
    const dropLines = (t: TestTable) => t.log.filter((l) => l.startsWith('Со стола убраны'));
    // no poller during the start: which files the cap leaves out is then decided by name order alone
    const r = await room({ dir: root });
    try {
      const report = r.t.table.report();
      assert.equal(report[0], 'Кампания: 500 персонажей, 0 способностей, 2 фигурки на сцене; файлов с ошибками: 1');
      assert.ok(report.includes(`  tables/example.json /tokens/1 [ref] фигурку «t-last» никто не видит: персонаж ${last} не загружен`));
      const dropped = dropLines(r.t);
      assert.equal(dropped.length, 1);
      const line = /^Со стола убраны фигурки, у которых нет файла персонажа: t-ghost \(characters\/ghost\.json\); прежний стол сохранён в (backups\/tables\/example\/\d{8}-\d{6}(?:-\d+)?\.deleted\.json)$/.exec(dropped[0]);
      assert.ok(line, dropped[0]);
      assert.deepEqual(ids(path.join(campaignDir, line[1])), ['t-first', 't-last', 't-ghost']);
      const gm = await r.gm();
      const orphan = gm.snapshot.problems.find((p) => p.kind === 'orphan')!;
      assert.equal(orphan.file, 'tables/example.json');
      assert.deepEqual(orphan.issues.map((i) => i.path), ['/tokens/1']);
      assert.equal(gm.snapshot.table.tokens.some((t) => t.id === 't-last'), false);
    } finally {
      await r.done();
    }
    assert.deepEqual(ids(tableFile), ['t-first', 't-last']);
    // with a place free in the folder the character loads at the next start, and its figurine is seen again
    fs.rmSync(path.join(campaignDir, 'characters', `${first}.json`));
    const again = await room({ dir: root });
    try {
      assert.equal(again.t.table.report()[0], 'Кампания: 500 персонажей, 0 способностей, 1 фигурка на сцене; файлов с ошибками: 0');
      assert.ok(dropLines(again.t).some((l) => l.includes(`: t-first (characters/${first}.json);`)), again.t.log.join('\n'));
      const gm = await again.gm();
      assert.deepEqual(gm.snapshot.table.tokens.map((t) => t.id), ['t-last']);
      assert.ok(gm.snapshot.table.chars.some((c) => c.id === last));
      assert.deepEqual(gm.snapshot.problems, []);
    } finally {
      await again.done();
    }
    assert.deepEqual(ids(tableFile), ['t-last']);
  });

  test('F14: closing writes what waits, positions and switches included; the next start reads them', async () => {
    const root = scratch('session-f14');
    writeCampaign(path.join(root, 'campaign'), campaign());
    const r = await room({ dir: root });
    const gm = await r.gm();
    const mio = await r.player('Мио');
    mio.emit('token:move', { id: 't-rin', p: [7, 0, 7], ry: 1.5, final: false });
    await mio.sync();
    gm.emit('settings', { camLock: true, lockSheets: true });
    gm.emit('reveal', { id: 'door', title: 'Дверь', level: 'ground', object: { kind: 'box' }, view: { place: 'hall' } }, true, null);
    await gm.sync();
    await r.done();
    const table = readJson(path.join(root, 'campaign', 'tables', 'example.json')) as { tokens: Array<{ id: string; p: number[]; ry: number }> };
    assert.deepEqual(table.tokens.find((t) => t.id === 't-rin'), { id: 't-rin', char: 'rin', p: [7, 0, 7], ry: 1.5, hidden: false, label: null, vitals: null });
    const state = readJson(path.join(root, 'state', 'example.json'));
    assert.equal(state.v, 2);
    assert.deepEqual(state.settings, { camLock: true, lockSheets: true, grid: true });
    const again = await room({ dir: root });
    try {
      const g = await again.gm();
      assert.equal(g.snapshot.settings.lockSheets, true);
      assert.deepEqual(g.snapshot.reveals.map((x) => x.id), ['door']);
      assert.deepEqual(g.snapshot.table.tokens.find((t) => t.id === 't-rin')?.p, [7, 0, 7]);
    } finally {
      await again.done();
    }
  });

  test('an empty campaign folder starts: nothing is wrong and the table is empty', async () => {
    const r = await room({ files: null });
    try {
      assert.equal(r.t.table.report()[0], 'Кампания: 0 персонажей, 0 способностей, 0 фигурок на сцене; файлов с ошибками: 0');
      const gm = await r.gm();
      assert.deepEqual(gm.snapshot.table.chars, []);
      assert.deepEqual(gm.snapshot.problems, []);
      assert.equal(gm.snapshot.table.campaign.title, 'Кампания');
      const { id } = await ask(gm, 'char:create', { kind: 'npc', name: 'Первый' });
      assert.ok(fs.existsSync(path.join(r.campaignDir, 'characters', `${id}.json`)));
      await ask(gm, 'campaign:patch', { title: 'Своя' });
      assert.equal(readJson(path.join(r.campaignDir, 'settings.json')).title, 'Своя');
    } finally {
      await r.done();
    }
  });

  test('F11: a portrait goes up with a ticket, is served at /media and lands on the sheet', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const body = pngBytes(64, 80);
      const tooBig = await mio.request('asset:ticket', { kind: 'image', bytes: 60_000_000 });
      assert.equal(!tooBig.ok && tooBig.code, 'limit');
      const t = await ask(mio, 'asset:ticket', { kind: 'image', bytes: body.length });
      const added = gm.next('asset:added');
      const res = await fetch(`${r.t.url}/upload`, { method: 'POST', headers: { 'X-Ticket': t.ticket, 'X-Asset-Name': encodeURIComponent('рин.png') }, body });
      assert.equal(res.status, 200);
      const up = (await res.json()) as { ok: true; asset: AssetMeta };
      assert.equal(up.ok, true);
      const [meta] = (await added) as [AssetMeta];
      assert.equal(meta.id, up.asset.id);
      await ask(mio, 'char:patch', { id: 'rin', set: { portrait: up.asset.id } });
      const media = await fetch(`${r.t.url}/media/${up.asset.id}`);
      assert.equal(media.status, 200);
      assert.equal(media.headers.get('content-type'), 'image/png');
      const list = await ask(gm, 'asset:list', {});
      assert.deepEqual(list.items.map((m) => m.id), [up.asset.id]);
      assert.deepEqual(await mio.request('asset:list', {}), { ok: false, code: 'forbidden' });
    } finally {
      await r.done();
    }
  });

  test('problems and notices reach only the GM', async () => {
    const r = await room({ pollMs: 25 });
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const listed = gm.next('problems', 5_000);
      fs.writeFileSync(path.join(r.campaignDir, 'characters', 'Rin (1).json'), '{}');
      const [list] = (await listed) as [FileProblem[]];
      assert.deepEqual(list.map((p) => [p.file, p.kind]), [['characters/Rin (1).json', 'name']]);
      const told = gm.next('notice', 5_000);
      fs.writeFileSync(path.join(r.campaignDir, 'characters', 'strazh.json'), '{ "kind": "npc", "name": "Страж" }');
      await told;
      await mio.sync();
      assert.equal(mio.all('problems').length, 0);
      assert.equal(mio.all('notice').length, 0);
      const fresh = await r.player('Катя');
      assert.deepEqual(fresh.snapshot.problems, []);
    } finally {
      await r.done();
    }
  });
});

// ── The scene relay ──────────────────────────────────────────────────────────

describe('the scene relay', () => {
  const door = (to: string[] | null): [RevealPayload, boolean, string[] | null] => [
    { id: 'door', title: 'Дверь', level: 'ground', object: { kind: 'box' }, view: { place: 'hall' } }, true, to,
  ];

  test('a reveal carries its title in both languages; a title of another shape is refused', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const both = { ru: 'Дверь', en: 'Door' };
      gm.emit('reveal', { ...door(null)[0], id: 'hatch', titles: both }, true, null);
      gm.emit('reveal', { ...door(null)[0], id: 'odd', titles: { ru: 'Дверь', en: 7 } } as never, true, null);
      await gm.sync();
      await mio.sync();
      assert.deepEqual(mio.all('reveal').map(([p]) => [(p as RevealPayload).id, (p as RevealPayload).titles]), [['hatch', both]]);
    } finally {
      await r.done();
    }
  });

  test('reveals go to their audience by name key; a new audience re-targets; hide and hideAll take them back', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const katya = await r.player('Катя');
      gm.emit('reveal', ...door(['мио']));
      await gm.sync();
      await mio.sync();
      await katya.sync();
      assert.deepEqual(mio.all('reveal'), [[{ id: 'door', title: 'Дверь', level: 'ground', object: { kind: 'box' }, view: { place: 'hall' } }, true, true]]);
      assert.equal(katya.all('reveal').length, 0);
      assert.deepEqual((gm.all('reveal')[0][0] as RevealPayload).to, ['мио']);
      gm.emit('reveal', ...door(['Катя']));
      await gm.sync();
      await mio.sync();
      await katya.sync();
      assert.deepEqual(mio.all('hide'), [['door']]);
      assert.equal(katya.all('reveal').length, 1);
      gm.emit('reveal', ...door(null));
      await gm.sync();
      await mio.sync();
      await katya.sync();
      assert.equal(katya.all('reveal').length, 1);
      assert.equal(mio.all('reveal').at(-1)![2], false);
      const late = await r.player('Юки');
      assert.deepEqual(late.snapshot.reveals.map((x) => [x.id, 'to' in x]), [['door', false]]);
      gm.emit('hide', 'door');
      await gm.sync();
      await katya.sync();
      assert.deepEqual(katya.all('hide'), [['door']]);
      assert.deepEqual(gm.all('hide'), [['door']]);
      gm.emit('prop', { id: 'grate', title: 'Решётка', level: 'ground', height: 1, object: { kind: 'box' }, keys: [[0, 0], [1000, 1]] });
      gm.emit('propKeys', '__proto__', [[0, 1]]);
      gm.emit('propKeys', 'grate', [[0, 1], [500, 0]]);
      gm.emit('reveal', ...door(null));
      gm.emit('hideAll');
      await gm.sync();
      await katya.sync();
      assert.equal(({} as { keys?: unknown }).keys, undefined);
      assert.deepEqual(katya.all('propKeys'), [['grate', [[0, 1], [500, 0]]]]);
      assert.deepEqual(katya.all('propGone'), [['grate']]);
      assert.deepEqual(katya.all('hide').length, 2);
      assert.deepEqual((await r.player('Ник')).snapshot.props, []);
    } finally {
      await r.done();
    }
  });

  test('marks, the camera, scene actions, switches, the roster and the clock', async () => {
    const clock = fakeClock();
    const r = await room({ clock });
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const watcher = await r.player('');
      // a player marks without any switch of the GM: the switch «метки игроков» is gone (spec «Инструменты»)
      mio.emit('mark', { p: [0, 0, 1] });
      await mio.sync();
      assert.deepEqual(mio.all('mark').map(([m]) => [(m as Mark).p[0], (m as Mark).name]), [[0, 'Мио']]);
      clock.advance(400);
      gm.emit('settings', { marks: true, lockSheets: true, bogus: 1 });
      await gm.sync();
      await watcher.sync();
      assert.deepEqual(watcher.all('settings').at(-1), [{ camLock: false, lockSheets: true, grid: true }]);
      // the switch «Игроки» and its permission out of turn are gone: an old page's keys are ignored
      gm.emit('settings', { camLock: true, permit: ['Мио'], players: 'stop' });
      await gm.sync();
      await watcher.sync();
      assert.deepEqual(watcher.all('settings').at(-1), [{ camLock: true, lockSheets: true, grid: true }]);
      gm.emit('settings', { light: 'night' });
      await gm.sync();
      await watcher.sync();
      assert.deepEqual(watcher.all('settings').at(-1), [{ camLock: true, lockSheets: true, grid: true, light: 'night' }]);
      gm.emit('settings', { light: 'scene' });
      await gm.sync();
      mio.emit('settings', { light: 'day' });
      await mio.sync();
      await watcher.sync();
      assert.deepEqual(watcher.all('settings').at(-1), [{ camLock: true, lockSheets: true, grid: true, light: 'scene' }]);
      // a player's own switches go nowhere
      const told = watcher.all('settings').length;
      mio.emit('settings', { camLock: false });
      await mio.sync();
      await gm.sync();
      await watcher.sync();
      assert.equal(watcher.all('settings').length, told);
      assert.deepEqual(gm.all('settings').at(-1), [{ camLock: true, lockSheets: true, grid: true, light: 'scene' }]);
      mio.emit('mark', { p: [1, 0, 1], look: true });
      mio.emit('mark', { p: [2, 0, 2] });
      await mio.sync();
      clock.advance(400);
      mio.emit('mark', { p: [3, 0, 3] });
      watcher.emit('mark', { p: [4, 0, 4] });
      gm.emit('mark', { p: [5, 0, 5], look: true });
      await mio.sync();
      await gm.sync();
      await watcher.sync();
      const marks = watcher.all('mark').map(([m]) => m as Mark).sort((a, b) => a.p[0] - b.p[0]);
      assert.deepEqual(marks.map((m) => [m.p[0], m.name, m.gm, m.look]), [[0, 'Мио', false, false], [1, 'Мио', false, false], [3, 'Мио', false, false], [5, '', true, true]]);
      gm.emit('look', { position: [0, 10, 10], target: [0, 0, 0] });
      gm.emit('anim', 'bell');
      await gm.sync();
      await mio.sync();
      assert.deepEqual(mio.all('look'), [[{ position: [0, 10, 10], target: [0, 0, 0] }]]);
      assert.equal(gm.all('look').length, 0);
      assert.deepEqual(mio.all('anim'), [[{ name: 'bell', at: clock.now() + 600 }]]);
      const roster = gm.all('roster').at(-1)![0] as RosterEntry[];
      assert.deepEqual(roster, [{ name: 'Мио', screens: 1 }]);
      assert.equal(await watcher.socket.timeout(2_000).emitWithAck('time'), clock.now());
    } finally {
      await r.done();
    }
  });

  test('an old state file is read: what was shown comes back, the doll and the props are gone, missing switches are off', async () => {
    const root = scratch('session-state');
    writeCampaign(path.join(root, 'campaign'), campaign());
    fs.mkdirSync(path.join(root, 'state'), { recursive: true });
    fs.writeFileSync(path.join(root, 'state', 'example.json'), JSON.stringify({
      reveals: { door: { id: 'door', title: 'Дверь', level: 'ground', object: { kind: 'box' }, view: { place: 'hall' }, to: ['Мио'] } },
      props: { grate: { id: 'grate' } },
      tokens: { Мио: { name: 'Мио', p: [1, 0, 1], at: 1 } },
      settings: { camLock: true, marks: false },
    }));
    const r = await room({ dir: root });
    try {
      const gm = await r.gm();
      assert.deepEqual(gm.snapshot.settings, { camLock: true, lockSheets: false, grid: true });
      assert.deepEqual(gm.snapshot.reveals.map((x) => [x.id, x.to]), [['door', ['Мио']]]);
      assert.deepEqual(gm.snapshot.props, []);
      const mio = await r.player('Мио');
      assert.deepEqual(mio.snapshot.reveals.map((x) => x.id), ['door']);
      assert.deepEqual((await r.player('Катя')).snapshot.reveals, []);
    } finally {
      await r.done();
    }
  });

  test('an unreadable state file with no copy starts clean, and its bytes are kept in backups', async () => {
    const root = scratch('session-state-broken');
    writeCampaign(path.join(root, 'campaign'), campaign());
    fs.mkdirSync(path.join(root, 'state'), { recursive: true });
    fs.writeFileSync(path.join(root, 'state', 'example.json'), '{ "reveals": [');
    const r = await room({ dir: root });
    try {
      const gm = await r.gm();
      assert.deepEqual(gm.snapshot.reveals, []);
      const kept = path.join(root, 'campaign', 'backups', 'state', 'example');
      assert.ok(fs.readdirSync(kept).some((n) => n.endsWith('.corrupt.json')));
    } finally {
      await r.done();
    }
  });

  test('a state file broken after a good start comes back from its copy: what was shown is shown again', async () => {
    const root = scratch('session-state-copy');
    writeCampaign(path.join(root, 'campaign'), campaign());
    fs.mkdirSync(path.join(root, 'state'), { recursive: true });
    const file = path.join(root, 'state', 'example.json');
    fs.writeFileSync(file, JSON.stringify({
      reveals: { door: { id: 'door', title: 'Дверь', level: 'ground', object: { kind: 'box' }, view: { place: 'hall' }, to: ['Мио'] } },
      settings: { camLock: true },
    }));
    // an evening that started well keeps the state it started from
    const first = await room({ dir: root });
    await first.done();
    fs.writeFileSync(file, '{ "reveals": [');
    const r = await room({ dir: root });
    try {
      const gm = await r.gm();
      assert.deepEqual(gm.snapshot.reveals.map((x) => x.id), ['door']);
      assert.equal(gm.snapshot.settings.camLock, true);
    } finally {
      await r.done();
    }
  });
});

describe('the campaign folder', () => {
  test('an objects file read with an object left out: the GM sees a warning naming the kept copy, the bytes are in backups', async () => {
    const files = campaign();
    const text = `${JSON.stringify({ v: SCHEMA.objects, scene: 'example', objects: [{ id: 'bad' }] })}\n`;
    const r = await room({ files: { ...files, files: { 'objects/example.json': text } } });
    const gm = await r.gm();
    const snap = gm.snapshot;
    const p = snap.problems.find((x) => x.file === 'objects/example.json');
    assert.ok(p, JSON.stringify(snap.problems));
    assert.deepEqual([p.kind, p.level], ['schema', 'warn']);
    assert.ok(p.issues.some((i) => i.msg.includes('.lenient.json')));
    const folder = path.join(r.campaignDir, 'backups', 'objects', 'example');
    const kept = fs.readdirSync(folder).filter((n) => n.endsWith('.lenient.json'));
    assert.equal(kept.length, 1);
    assert.equal(fs.readFileSync(path.join(folder, kept[0]), 'utf8'), text);
    await r.done();
  });

  test('a table file with one figurine that does not read: the others stand, the GM is told which one and where the bytes are', async () => {
    const files = campaign();
    const tokens = [...files.table!.tokens.map((t) => ({ ...t })), { id: 't-bad', char: 'rin' }];
    const text = `${JSON.stringify({ v: SCHEMA.tables, scene: 'example', tokens })}\n`;
    const r = await room({ files: { ...files, table: undefined, files: { 'tables/example.json': text } } });
    const gm = await r.gm();
    assert.deepEqual(gm.snapshot.table.tokens.map((t) => t.id).sort(), ['t-curse', 't-rin']);
    const p = gm.snapshot.problems.find((x) => x.file === 'tables/example.json');
    assert.ok(p, JSON.stringify(gm.snapshot.problems));
    assert.equal(p.level, 'warn');
    assert.ok(p.issues.some((i) => i.path === '/tokens/2'));
    await r.done();
  });

  test('a request sent again under the same rid after a timeout is answered as the first was and changes nothing twice', async () => {
    const r = await room();
    const mio = await r.player('Мио');
    const entry = { id: 'd-rid', session: 1, date: '2026-12-04', title: '', text: '', quick: [], vis: 'me' };
    assert.equal((await mio.request('char:patch', { id: 'rin', set: { ops: [{ op: 'add', list: 'diary', item: entry }] } })).ok, true);
    const line = { id: 'rin', set: { ops: [{ op: 'quick', id: 'd-rid', text: 'одна строка' }] }, rid: 'r-1' };
    // the second copy leaves while the first is still waiting for its answer, as a retry after a lost answer does
    const [first, again] = await Promise.all([mio.request('char:patch', line), mio.request('char:patch', line)]);
    assert.equal(first.ok, true);
    assert.deepEqual(again, first, 'the repeat gets the answer of the first');
    const late = await mio.request('char:patch', line);
    assert.deepEqual(late, first, 'a repeat after the answer too');
    const next = (await mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 4 } } })) as { ok: true; rev: number };
    assert.equal(next.rev, (first as { ok: true; rev: number }).rev + 1, 'the quick line was written once');
    await r.done();
  });

  test('a request that waits for the disk holds nobody else: the next request of another screen is answered first', async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    let hold = true;
    const r = await room({ probe: { disk: () => (hold ? held : Promise.resolve()) } });
    const mio = await r.player('Мио');
    const gm = await r.gm();
    let patched = false;
    const patch = mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 5 } } }).then((a) => {
      patched = true;
      return a;
    });
    await mio.sync();
    const said = await gm.request('say', { to: 'all', text: 'пока пишется' });
    assert.equal(said.ok, true);
    assert.equal(patched, false, 'the answer of the patch waits for its write');
    hold = false;
    release();
    assert.equal((await patch).ok, true);
    await r.done();
  });

  test('a server that closes (a change of scene) answers the requests it took before the sockets go', async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    const r = await room({ probe: { disk: () => held } });
    const mio = await r.player('Мио');
    // the patch is applied and waits for its write when the close begins: its answer must not be lost, or the page
    // sends it again under the same rid to the next process, which does not know that rid
    const patch = mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 5 } }, rid: 'r-close' });
    await mio.sync();
    const closing = r.t.close();
    setTimeout(release, 50);
    assert.equal((await patch).ok, true);
    await closing;
    await r.done();
  });

  test('a close that stops waiting for its last writes keeps the campaign lock until they are done', async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    const r = await room({ probe: { closing: () => held, closeMs: 100 } });
    const lock = path.join(r.campaignDir, '.runtime', 'server.lock');
    // the deadline of `close` keeps no process awake; a real write would, and Node 22 ends a test nothing keeps awake
    const awake = setInterval(() => {}, 1_000);
    await r.t.close();
    clearInterval(awake);
    assert.equal(fs.existsSync(lock), true, 'a write still on its way holds the folder');
    release();
    await new Promise((done) => setTimeout(done, 50));
    assert.equal(fs.existsSync(lock), false);
    await r.done();
  });

  test('a close that stops waiting still says where the recorded session stands, so the next scene goes on with it', async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    const r = await room({ probe: { closing: () => held, closeMs: 100 } });
    const play = r.t.table.playSession;
    assert.equal((await play.control({ role: 'gm' }, { action: 'start', rev: play.status().rev })).ok, true);
    assert.equal(play.leave('harbour', 'Гавань'), true);
    const awake = setInterval(() => {}, 1_000);
    await r.t.close();
    clearInterval(awake);
    assert.notEqual(play.carried(), null);
    release();
    await new Promise((done) => setTimeout(done, 50));
    await r.done();
  });

  test('a process that ends without closing the table leaves the session to go on; a table closed in order does not', async () => {
    const r = await room();
    const play = r.t.table.playSession;
    assert.equal((await play.control({ role: 'gm' }, { action: 'start', rev: play.status().rev })).ok, true);
    const file = play.file()!;
    r.t.table.closeSync();
    assert.ok(!fs.readFileSync(file, 'utf8').includes('"kind":"end"'));
    await r.done();

    const clock = fakeClock(Date.now() + 10 * 60_000);
    const back = await room({ dir: path.dirname(r.campaignDir), clock });
    const news = async (c: TestClient) => {
      await c.sync();
      return c.all('notice').filter(([n]) => /Запись сессии продолжена после перерыва в 10 мин/.test((n as Notice).text)).length;
    };
    assert.equal(back.t.table.playSession.status().active, true);
    clock.advance(20 * 60_000);
    assert.equal(await news(await back.player('Мио')), 0);
    assert.equal(await news(await back.gm()), 1, 'the first page of the GM hears it, however late');
    assert.equal(await news(await back.gm()), 1, 'and one beside it');
    clock.advance(2 * 60_000);
    assert.equal(await news(await back.gm()), 0, 'not a page that connects again later');
    await back.done();

    const next = await room({ clock, carry: { session: '2026-01-01-1', file: 'x', part: 1, n: 1, scene: 'before', news: 'Запись сессии продолжена после перерыва в 10 мин' } });
    assert.equal(await news(await next.gm()), 1, 'a scene changed at once: its server says it again');
    await next.done();
  });

  test('characters made under one name after another run into a pace of all the players; the GM has none', async () => {
    const r = await room({ clock: fakeClock() });
    try {
      const gm = await r.gm();
      await ask(gm, 'campaign:patch', { policy: { playerCreate: true } });
      let made = 0;
      for (let i = 0; i <= MAKES.burst; i++) {
        const p = await r.player(`Гость ${i}`);
        const got = await p.request('char:create', { kind: 'pc', name: `Герой ${i}` });
        if (got.ok) made++;
        else assert.equal(got.code, 'rate');
        p.close();
      }
      assert.equal(made, MAKES.burst);
      await ask(gm, 'char:create', { kind: 'npc', name: 'Стражник' });
    } finally {
      await r.done();
    }
  });

  test('a request that comes once the close has begun is neither run nor answered, so the next process runs it once', async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    const r = await room({ probe: { disk: () => held } });
    const mio = await r.player('Мио');
    const first = mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 5 } }, rid: 'r-first' });
    await mio.sync();
    const closing = r.t.close();
    // taken now, it would be written by the close while its answer is lost with the sockets: the page would send it
    // again to the next process, which does not know its rid
    const late = mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 3 } }, rid: 'r-late' }, 1_000).then((a) => a, () => 'no answer');
    await mio.sync();
    release();
    assert.equal((await first).ok, true);
    assert.equal(await late, 'no answer');
    await closing;
    const file = readJson(path.join(r.campaignDir, 'characters', 'rin.json'));
    assert.equal((file.vitals as { hp: number }).hp, 5);
    await r.done();
  });

  test('a running table holds campaign/.runtime/server.lock with its process and scene; closing lets it go', async () => {
    const r = await room();
    const lock = path.join(r.campaignDir, '.runtime', 'server.lock');
    const held = JSON.parse(fs.readFileSync(lock, 'utf8'));
    assert.equal(held.pid, process.pid);
    assert.equal(held.scene, 'example');
    await r.done();
    assert.equal(fs.existsSync(lock), false);
  });
});
