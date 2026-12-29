// The fight by rounds over real sockets: one round counter for the table, «Следующий раунд» and
// «Назад» of the GM reach every screen, a table file of the old fight by turns reads as its round, players act freely.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { PROTOCOL } from '../shared/protocol.ts';
import { turnPair } from '../engine/table/state/turn.ts';
import type { Delta, Requests } from '../shared/protocol.ts';
import { printTable } from '../shared/stable-json.ts';
import type { Character, Token } from '../shared/model.ts';
import type { TurnView } from '../shared/view.ts';
import {
  connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign,
} from './testkit.ts';
import type { ClientAuth, FakeClock, TestClient, TestTable } from './testkit.ts';

after(removeScratch);

function chars(): Character[] {
  return [
    makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }),
    makeChar('aoi', { kind: 'pc', unique: true, owner: 'Катя', name: 'Ада' }),
  ];
}

function tokens(): Token[] {
  return [makeToken('t-rin', 'rin', { p: [0, 0, 0] }), makeToken('t-aoi', 'aoi', { p: [0, 0, 4] })];
}

interface Room {
  t: TestTable;
  root: string;
  clock: FakeClock;
  gm(): Promise<TestClient>;
  player(name: string): Promise<TestClient>;
  done(): Promise<void>;
}

/** `turn`: what the table file holds as `turn` before the server starts; `state`: the relay's state file. */
async function room(o: { dir?: string; turn?: unknown; state?: unknown } = {}): Promise<Room> {
  const root = o.dir ?? scratch('turn-session');
  const campaignDir = path.join(root, 'campaign');
  if (o.dir === undefined) {
    const table = JSON.parse(printTable({ scene: 'example', tokens: tokens() })) as Record<string, unknown>;
    if (o.turn !== undefined) table.turn = o.turn;
    writeCampaign(campaignDir, { chars: chars(), files: { 'tables/example.json': JSON.stringify(table) } });
  }
  if (o.state !== undefined) {
    fs.mkdirSync(path.join(root, 'state'), { recursive: true });
    fs.writeFileSync(path.join(root, 'state', 'example.json'), JSON.stringify(o.state));
  }
  const clock = fakeClock();
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now });
  const clients: TestClient[] = [];
  const join = async (auth: ClientAuth, opts?: { cookie?: string }) => {
    const c = await connectClient(t.url, auth, opts);
    clients.push(c);
    return c;
  };
  return {
    t, root, clock,
    gm: () => join({ role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }),
    player: (name) => join({ role: 'player', name, protocol: PROTOCOL }),
    async done() {
      for (const c of clients) c.close();
      await t.close();
    },
  };
}

async function send<E extends keyof Requests>(r: Room, c: TestClient, event: E | string, req: unknown): Promise<string> {
  r.clock.advance(2_000);
  const ack = await c.request(event as E, req);
  return ack.ok ? 'ok' : ack.code;
}

const deltas = (c: TestClient): Delta[] => c.events.filter((e) => e.event === 'delta').map((e) => e.args[0] as Delta);

/** The round as the socket holds it: the snapshot, then every delta that carried it. */
function held(c: TestClient): TurnView | null {
  let view: TurnView | null = c.snapshot.table.turn ?? null;
  for (const d of deltas(c)) if (d.turn !== undefined) view = d.turn;
  return view;
}

describe('the fight by rounds over real sockets', () => {
  test('every snapshot holds round 1; «Следующий раунд» and «Назад» reach everybody and the table file', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      for (const c of [gm, mio]) assert.deepEqual(c.snapshot.table.turn, { round: 1 });
      assert.equal(await send(r, gm, 'turn:set', { op: { kind: 'next' } }), 'ok');
      assert.equal(await send(r, gm, 'turn:set', { op: { kind: 'next' } }), 'ok');
      await gm.sync();
      await mio.sync();
      for (const c of [gm, mio]) assert.deepEqual(held(c), { round: 3 });
      assert.equal(await send(r, gm, 'turn:set', { op: { kind: 'back' } }), 'ok');
      await mio.sync();
      assert.deepEqual(held(mio), { round: 2 });
      const file = JSON.parse(fs.readFileSync(path.join(r.root, 'campaign', 'tables', 'example.json'), 'utf8')) as { turn?: unknown };
      assert.deepEqual(file.turn, { round: 2 });
    } finally {
      await r.done();
    }
  });

  test('a player moves the counter never; the requests of the old fight by turns are gone', async () => {
    const r = await room();
    try {
      const mio = await r.player('Мио');
      assert.equal(await send(r, mio, 'turn:set', { op: { kind: 'next' } }), 'forbidden');
      assert.notEqual(await send(r, mio, 'turn:next', { seq: 0 }), 'ok');
      assert.notEqual(await send(r, mio, 'turn:init', { entry: 'e1', value: 10 }), 'ok');
      const gm = await r.gm();
      assert.notEqual(await send(r, gm, 'turn:set', { op: { kind: 'start', entries: [['t-rin']] } }), 'ok');
    } finally {
      await r.done();
    }
  });

  test('a table file of the old fight by turns, with a state file under «Стоп», reads as its round and players act freely', async () => {
    const old = {
      round: 4, seq: 9, active: 'e-aoi', undo: [],
      order: [{ id: 'e-rin', tokens: ['t-rin'], env: null, init: 12 }, { id: 'e-aoi', tokens: ['t-aoi'], env: null, init: 3 }],
    };
    const r = await room({ turn: old, state: { v: 2, reveals: [], settings: { camLock: false, marks: true, lockSheets: false, freeze: false, players: 'stop' } } });
    try {
      const mio = await r.player('Мио');
      assert.deepEqual(mio.snapshot.table.turn, { round: 4 });
      // out of the old turn and under the old «Стоп»: players act freely now
      assert.equal(await send(r, mio, 'token:move', { id: 't-rin', p: [1, 0, 0], final: true }), 'ok');
      assert.equal(await send(r, mio, 'token:move', { id: 't-aoi', p: [1, 0, 0], final: true }), 'forbidden');
    } finally {
      await r.done();
    }
  });

  test('a restart on the same folders keeps the round', async () => {
    const first = await room();
    try {
      const gm = await first.gm();
      assert.equal(await send(first, gm, 'turn:set', { op: { kind: 'next' } }), 'ok');
      await gm.sync();
    } finally {
      await first.done();
    }
    const second = await room({ dir: first.root });
    try {
      assert.deepEqual((await second.gm()).snapshot.table.turn, { round: 2 });
    } finally {
      await second.done();
    }
  });
});

describe('the order of turns over real sockets', () => {
  /** Rin and Aoi of the players, a goblin everyone sees, an ambusher only the GM does. */
  async function fight(): Promise<Room> {
    const root = scratch('turn-queue');
    const table = { scene: 'example', tokens: [
      ...tokens(), makeToken('t-gob', 'gob', { p: [3, 0, 0] }), makeToken('t-ambush', 'ambush', { p: [6, 0, 0], hidden: true }),
    ] };
    writeCampaign(path.join(root, 'campaign'), {
      chars: [...chars(), makeChar('gob', { kind: 'npc', name: 'Гоблин' }), makeChar('ambush', { kind: 'npc', name: 'Засада' })], table,
    });
    return room({ dir: root });
  }
  const op = (r: Room, c: TestClient, o: unknown) => send(r, c, 'turn:set', { op: o });

  test('the GM switches it on; players get the figurines they see, their own number alone, and never learn of the hidden one', async () => {
    const r = await fight();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      assert.equal(await op(r, mio, { kind: 'queue', on: true }), 'forbidden');
      assert.equal(await op(r, gm, { kind: 'queue', on: true }), 'ok');
      await mio.sync();
      assert.deepEqual(held(mio)?.queue, { at: null, list: [{ token: 't-rin' }, { token: 't-aoi' }] }, 'the players\' figurines are in it at once');
      assert.equal(await op(r, gm, { kind: 'join', tokens: ['t-gob', 't-ambush', 'nobody'] }), 'ok');
      for (const [token, init] of [['t-ambush', 20], ['t-gob', 15], ['t-rin', 10], ['t-aoi', 5]] as const) assert.equal(await op(r, gm, { kind: 'init', token, init }), 'ok');
      await gm.sync();
      await mio.sync();
      assert.deepEqual(held(gm)?.queue?.list, [{ token: 't-ambush', init: 20 }, { token: 't-gob', init: 15 }, { token: 't-rin', init: 10 }, { token: 't-aoi', init: 5 }]);
      const seen = [{ token: 't-gob' }, { token: 't-rin', init: 10 }, { token: 't-aoi' }];
      assert.deepEqual(held(mio)?.queue, { at: null, list: seen });
      const turns: Array<[number, string | null, string | null]> = [];
      for (let i = 0; i < 6; i++) {
        assert.equal(await op(r, gm, { kind: 'pass' }), 'ok');
        await gm.sync();
        await mio.sync();
        turns.push([held(gm)!.round, held(gm)!.queue!.at, held(mio)!.queue!.at]);
      }
      assert.deepEqual(turns, [
        [1, 't-ambush', null], [1, 't-gob', 't-gob'], [1, 't-rin', 't-rin'], [1, 't-aoi', 't-aoi'],
        [2, 't-ambush', null], [2, 't-gob', 't-gob'],
      ]);
      assert.doesNotMatch(JSON.stringify(mio.events), /ambush|Засада/);
      // shown, it takes its place on the player's screen too
      assert.equal(await send(r, gm, 'token:patch', { id: 't-ambush', hidden: false }), 'ok');
      await mio.sync();
      assert.deepEqual(held(mio)?.queue?.list, [{ token: 't-ambush' }, ...seen]);
      // off the scene, out of the order, in the file as well
      assert.equal(await send(r, gm, 'token:remove', { ids: ['t-gob'] }), 'ok');
      await gm.sync();
      assert.deepEqual([held(gm)?.queue?.at, held(gm)?.queue?.list.length], ['t-rin', 3]);
      const file = JSON.parse(fs.readFileSync(path.join(r.root, 'campaign', 'tables', 'example.json'), 'utf8')) as { turn?: TurnView };
      assert.deepEqual(file.turn?.queue?.list.map((s) => s.token), ['t-ambush', 't-rin', 't-aoi']);
      assert.equal(await op(r, gm, { kind: 'queue', on: false }), 'ok');
      await mio.sync();
      assert.deepEqual(held(mio), { round: 2 });
    } finally {
      await r.done();
    }
  });

  test('one press begins the order with a group and rolls for it; a number that stands stays; a player reads no hidden one', async () => {
    const r = await fight();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const list = async () => { await gm.sync(); return held(gm)!.queue!.list; };
      const init = async (token: string) => (await list()).find((s) => s.token === token)?.init;
      assert.equal(await op(r, mio, { kind: 'join', tokens: ['t-rin'], roll: true }), 'forbidden');
      assert.equal(await op(r, gm, { kind: 'join', tokens: ['nobody'], roll: true }), 'ok');
      await gm.sync();
      assert.equal(held(gm)?.queue, undefined, 'nobody to begin it with');
      assert.equal(await op(r, gm, { kind: 'join', tokens: ['t-gob', 't-ambush'], roll: true }), 'ok');
      assert.deepEqual((await list()).map((s) => s.token).sort(), ['t-ambush', 't-aoi', 't-gob', 't-rin'], 'the players are in it, as in any order begun');
      for (const id of ['t-gob', 't-ambush']) assert.ok(Number.isInteger(await init(id)), id);
      for (const id of ['t-rin', 't-aoi']) assert.equal(await init(id), undefined, 'not of the group: he rolls himself');
      await mio.sync();
      assert.deepEqual(held(mio)!.queue!.list.map((s) => s.token).sort(), ['t-aoi', 't-gob', 't-rin']);
      assert.doesNotMatch(JSON.stringify(mio.events), /ambush|Засада/);
      assert.equal(await op(r, gm, { kind: 'init', token: 't-gob', init: 7.5 }), 'ok');
      assert.equal(await op(r, gm, { kind: 'join', tokens: ['t-gob', 't-rin'], roll: true }), 'ok');
      assert.equal(await init('t-gob'), 7.5);
      assert.equal(await init('t-rin'), undefined, 'chosen or not, a player rolls for himself');
      assert.equal(await op(r, gm, { kind: 'roll' }), 'ok');
      for (const id of ['t-rin', 't-aoi']) assert.ok(Number.isInteger(await init(id)), '«Бросить за остальных» rolls for whoever does not');
    } finally {
      await r.done();
    }
  });

  test('a ready character given to a player stands in the order as soon as it begins, one of the GM does not', async () => {
    for (const begin of [{ kind: 'queue', on: true }, { kind: 'join', tokens: ['t-ambush'], roll: true }]) {
      const r = await fight();
      try {
        const gm = await r.gm();
        assert.equal(await send(r, gm, 'char:patch', { id: 'gob', set: { owner: 'Катя' } }), 'ok');
        assert.equal(await op(r, gm, begin), 'ok');
        await gm.sync();
        const list = held(gm)!.queue!.list;
        assert.deepEqual(list.map((s) => s.token).filter((id) => id !== 't-ambush').sort(), ['t-aoi', 't-gob', 't-rin'], begin.kind);
        assert.equal(list.find((s) => s.token === 't-gob')?.init, undefined, 'her initiative is her own to roll');
        assert.equal(list.some((s) => s.token === 't-ambush'), begin.kind === 'join');
      } finally {
        await r.done();
      }
    }
  });

  test('nobody but the GM tells of a fall: not a spectator, nor a television, nor the owner of the figurine', async () => {
    const r = await fight();
    try {
      const gm = await r.gm();
      assert.ok((await gm.request('tv:set', { op: { kind: 'new' } })).ok);
      const { key } = gm.all('tv').at(-1)![0] as { key: string };
      const others = [await r.player('Мио'), await connectClient(r.t.url, { role: 'spectator', protocol: PROTOCOL }), await connectClient(r.t.url, { tv: true, key, protocol: PROTOCOL })];
      try {
        for (const id of ['t-gob', 't-rin']) {
          assert.equal(await send(r, gm, 'char:patch', { id: id.slice(2), set: { vitals: { hp: 0, hpMax: 10 } } }), 'ok');
          for (const c of others) assert.notEqual(await send(r, c, 'token:patch', { id, toldDown: true }), 'ok');
        }
        await gm.sync();
        assert.doesNotMatch(JSON.stringify(gm.events), /toldDown/);
      } finally {
        for (const c of others.slice(1)) c.close();
      }
    } finally {
      await r.done();
    }
  });

  test('a player passes his own turn to the next; the end of the fight reaches every screen and the journal', async () => {
    const r = await fight();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      await op(r, gm, { kind: 'queue', on: true });
      await op(r, gm, { kind: 'pass', round: 1, at: null });
      assert.equal(await op(r, mio, { kind: 'done', round: 1, at: 't-aoi' }), 'forbidden');
      assert.equal(await op(r, mio, { kind: 'done', round: 1, at: 't-rin' }), 'ok');
      assert.equal(await op(r, mio, { kind: 'done', round: 1, at: 't-rin' }), 'ok');
      await gm.sync();
      assert.equal(held(gm)?.queue?.at, 't-aoi', 'one turn for two presses');
      assert.equal(await op(r, gm, { kind: 'next' }), 'ok');
      await gm.sync();
      assert.equal(held(gm)?.round, 2);
      assert.equal(await op(r, mio, { kind: 'end' }), 'forbidden');
      assert.equal(await op(r, gm, { kind: 'end', conditions: true, zones: true }), 'ok');
      await mio.sync();
      assert.deepEqual(held(mio), { round: 1, over: true });
      assert.match(JSON.stringify(mio.events), /"kind":"round","phase":"stop","round":2/);
    } finally {
      await r.done();
    }
  });

  test('«Следующий ход» steps over a fallen opponent, never a character of a player, and tells a player of no hidden one', async () => {
    const r = await fight();
    const gmStore = { me: () => ({ role: 'gm' }), charOf: () => undefined, token: () => undefined, hpOf: () => null } as unknown as Parameters<typeof turnPair>[0];
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      await op(r, gm, { kind: 'queue', on: true });
      await op(r, gm, { kind: 'join', tokens: ['t-gob', 't-ambush'] });
      for (const [token, init] of [['t-rin', 20], ['t-ambush', 15], ['t-gob', 10], ['t-aoi', 5]] as const) await op(r, gm, { kind: 'init', token, init });
      const hp = (id: string, n: number) => send(r, gm, 'token:patch', { id, vitals: { hp: n, hpMax: 10 } });
      const both = async () => {
        await gm.sync();
        await mio.sync();
        return `${held(gm)!.round} ${held(gm)!.queue!.at} ${held(mio)!.queue!.at}`;
      };
      const pass = async () => {
        await gm.sync();
        const pair = turnPair(gmStore, held(gm)!.queue!);
        assert.equal(await op(r, gm, { kind: 'pass' }), 'ok');
        const now = await both();
        // the folded strip of his phone promised it; nobody goes before the first turn
        if (pair.length > 0) assert.equal(held(gm)!.queue!.at, pair.at(-1));
        return now;
      };
      assert.equal(await hp('t-gob', 0), 'ok');
      assert.equal(await send(r, gm, 'char:patch', { id: 'aoi', set: { vitals: { hp: 0, hpMax: 10 } } }), 'ok');
      // the table keeps the wounds back, as every table does at first: the skip would tell what Мио is not told
      assert.deepEqual([await pass(), await pass(), await pass(), await pass(), await pass()], ['1 t-rin t-rin', '1 t-ambush t-rin', '1 t-gob t-gob', '1 t-aoi t-aoi', '2 t-rin t-rin']);
      assert.doesNotMatch(JSON.stringify(mio.events), /"down"|"wounds"/);
      // the numbers of this one opened to everybody say it
      assert.equal(await send(r, gm, 'token:patch', { id: 't-gob', openHp: true }), 'ok');
      assert.deepEqual([await pass(), await pass(), await pass()], ['2 t-ambush t-rin', '2 t-aoi t-aoi', '3 t-rin t-rin']);
      assert.equal(await send(r, gm, 'token:patch', { id: 't-gob', openHp: false }), 'ok');
      await op(r, gm, { kind: 'at', token: 't-ambush' });
      assert.equal(await pass(), '3 t-gob t-gob');
      // so does the GM's word that this one fell
      assert.equal(await send(r, gm, 'token:patch', { id: 't-gob', toldDown: true }), 'ok');
      await op(r, gm, { kind: 'at', token: 't-ambush' });
      assert.equal(await pass(), '3 t-aoi t-aoi');
      assert.equal(await send(r, gm, 'token:patch', { id: 't-gob', toldDown: false }), 'ok');
      await op(r, gm, { kind: 'end' });
      // so does the word of the wounds, once the GM switched it on
      assert.equal(await send(r, gm, 'campaign:patch', { policy: { showWounds: true } }), 'ok');
      await op(r, gm, { kind: 'queue', on: true });
      await op(r, gm, { kind: 'join', tokens: ['t-gob', 't-ambush'] });
      for (const [token, init] of [['t-rin', 20], ['t-ambush', 15], ['t-gob', 10], ['t-aoi', 5]] as const) await op(r, gm, { kind: 'init', token, init });
      assert.deepEqual([await pass(), await pass(), await pass(), await pass()], ['1 t-rin t-rin', '1 t-ambush t-rin', '1 t-aoi t-aoi', '2 t-rin t-rin']);
      await op(r, gm, { kind: 'back' });
      assert.equal(await both(), '1 t-aoi t-aoi');
      assert.equal(await op(r, gm, { kind: 'at', token: 't-gob' }), 'ok');
      assert.equal(await both(), '1 t-gob t-gob', 'by hand it gets the turn');
      assert.equal(await hp('t-gob', 3), 'ok');
      await op(r, gm, { kind: 'at', token: 't-ambush' });
      assert.equal(await pass(), '1 t-gob t-gob', 'healed, it goes');

      // the hidden one falls: the turn that ends at the player's own press waits at it as before, the GM's steps over it
      assert.equal(await hp('t-ambush', 0), 'ok');
      assert.doesNotMatch(JSON.stringify(mio.events), /"token":"[^"]*","over"/, 'no player is told whom the turn passes over');
      await op(r, gm, { kind: 'at', token: 't-rin' });
      assert.equal(await op(r, mio, { kind: 'done', round: 1, at: 't-rin' }), 'ok');
      assert.equal(await both(), '1 t-ambush t-rin');
      assert.equal(await pass(), '1 t-gob t-gob');
      await op(r, gm, { kind: 'at', token: 't-rin' });
      assert.equal(await pass(), '1 t-gob t-gob');
      assert.doesNotMatch(JSON.stringify(mio.events), /ambush|Засада/);
    } finally {
      await r.done();
    }
  });

  test('of two figurines of one sheet the initiative goes to the one that rolled', async () => {
    const r = await fight();
    try {
      const gm = await r.gm();
      const added = await gm.request('token:add', { char: 'gob', at: [[4, 0, 0]], label: 'Гоблин 2' });
      assert.ok(added.ok);
      const second = added.ids[0];
      await op(r, gm, { kind: 'queue', on: true });
      const roll = async () => {
        r.clock.advance(2_000);
        const ack = await gm.request('roll', { formula: '1d20', label: '', vis: 'all', from: { kind: 'init', ref: '' }, char: 'gob', token: second });
        assert.ok(ack.ok && (await gm.request('roll:landed', { id: ack.id })).ok);
        await gm.sync();
        return (gm.all('roll:throw').at(-1)![0] as { total: number }).total;
      };
      const init = (id: string) => held(gm)?.queue?.list.find((s) => s.token === id)?.init;
      const total = await roll();
      await roll();
      assert.deepEqual([init(second), init('t-gob')], [total, undefined], 'the second roll of the same one goes to nobody');
    } finally {
      await r.done();
    }
  });

  test('initiative rolled from the sheet comes into the order when the dice are shown; the GM rolls for the rest', async () => {
    const r = await fight();
    try {
      const gm = await r.gm();
      const mio = await r.player('Мио');
      const roll = async (vis: 'all' | 'me' = 'all') => {
        const ack = await mio.request('roll', { formula: '1d20+2', label: 'Инициатива', vis, from: { kind: 'init', ref: '' }, char: 'rin' });
        assert.ok(ack.ok);
        const total = (mio.all('roll:throw').at(-1)![0] as { total: number }).total;
        await gm.sync();
        const before = held(gm)?.queue?.list.find((s) => s.token === 't-rin')?.init;
        r.clock.advance(2_000);
        assert.ok((await mio.request('roll:landed', { id: ack.id })).ok);
        await gm.sync();
        return { total, before, after: held(gm)?.queue?.list.find((s) => s.token === 't-rin')?.init };
      };
      assert.deepEqual((await roll()).after, undefined, 'without an order a roll is a roll');
      await op(r, gm, { kind: 'queue', on: true });
      await op(r, gm, { kind: 'leave', token: 't-rin' });
      assert.equal((await roll('me')).after, undefined, 'a roll only its player saw puts no number');
      const first = await roll();
      assert.equal(first.before, undefined, 'not before the dice stop');
      assert.equal(first.after, first.total, 'and the figurine joins by it');
      assert.equal((await roll()).after, first.total, 'a second roll changes nothing: the number is the GM\'s to change');
      await op(r, gm, { kind: 'roll' });
      await gm.sync();
      const list = held(gm)!.queue!.list;
      assert.equal(list.length, 2);
      assert.ok(list.every((s) => typeof s.init === 'number'));
      assert.equal(list.find((s) => s.token === 't-rin')!.init, first.total);
    } finally {
      await r.done();
    }
  });
});
