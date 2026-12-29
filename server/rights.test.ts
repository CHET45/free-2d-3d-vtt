// Every request of the protocol from somebody not entitled to it: a screen without a name, a player with somebody else's
// ids, any player on a paused table. A request added to the protocol without a line here fails tsc and the first test.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { MapWall } from '../shared/map2d.ts';
import { defaultSettings } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { ObjectOp, PlayersOp, Requests, TurnOp } from '../shared/protocol.ts';
import { createReaders } from '../shared/validate.ts';
import { newPlayerKey } from '../shared/validate/players.ts';
import { crate } from './objects-testkit.ts';
import { HELD_BY_PAUSE, LEGACY, REQUEST_SPEC } from './request-spec.ts';
import {
  connectClient, fakeClock, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, scratch, startTable, testHooks, writeCampaign,
} from './testkit.ts';
import type { TestClient, TestTable } from './testkit.ts';

after(removeScratch);

type Event = keyof Requests;
/** What Мио, who owns Рин alone, is answered; `gm`: the gate lets the GM alone through. */
type Answer = 'gm' | 'forbidden' | 'not-found' | 'taken' | 'waiting' | 'ok';

const SOUND = `${'a'.repeat(20)}.mp3`;
const IMAGE = `${'a'.repeat(20)}.png`;
const BUILD = '0123456789abcdef';
const P: [number, number, number] = [6, 0, 6];

/** `thing`, `line`: a thing of Катя's character and a line she drew. */
const asks = (thing: string, line: string): { [E in Event]: [Requests[E]['req'], Answer] } => ({
  'session:control': [{ action: 'stop', rev: 0 }, 'gm'],
  // the name of another browser: the GM is asked
  'rename': [{ to: 'Катя', carry: true }, 'waiting'],
  // of a page that does not wait at the door: nothing
  'door:watch': [{}, 'ok'],
  'players:set': [{ op: { kind: 'remove', name: 'Катя' } }, 'gm'],
  'tv:set': [{ op: { kind: 'new' } }, 'gm'],
  'tv:connect': [{ code: '0000' }, 'gm'],
  'player:admit': [{ id: 'k-1', ok: true }, 'gm'],
  'char:create': [{ kind: 'npc', name: 'Чужой' }, 'forbidden'],
  'char:patch': [{ id: 'kei', set: { vitals: { hp: 1 } } }, 'forbidden'],
  'item:give': [{ from: 'kei', item: 'rope', to: 'rin', qty: 1 }, 'not-found'],
  'item:back': [{ id: 'j-1' }, 'gm'],
  'char:claim': [{ id: 'kei' }, 'taken'],
  'char:release': [{ id: 'kei' }, 'forbidden'],
  'char:delete': [{ id: 'kei' }, 'gm'],
  'char:removed': [{}, 'gm'],
  'char:restore': [{ id: 'kei', copy: '20261225-101010.deleted.json' }, 'gm'],
  'token:add': [{ char: 'kei', at: [P] }, 'forbidden'],
  'token:move': [{ id: 't-kei', p: P, ry: 0, final: true }, 'forbidden'],
  'token:patch': [{ id: 't-pet', vitals: { hp: 1 } }, 'forbidden'],
  'token:remove': [{ ids: ['t-kei'] }, 'forbidden'],
  'stairs:go': [{ place: 'steps', token: 't-kei' }, 'forbidden'],
  // nobody came along: nothing is put
  'party:land': [{ to: [{ char: 'kei', p: P }] }, 'ok'],
  'encounter:save': [{ name: 'Засада', tokens: ['t-kei'] }, 'gm'],
  'encounter:set': [{ id: 'ambush', gone: true }, 'gm'],
  'encounter:place': [{ figures: [{ char: 'kei', p: P, ry: 0, label: null }] }, 'gm'],
  'ability:new': [{ name: 'Моя', from: null }, 'gm'],
  'ability:save': [{ id: 'spark', base: 0, ops: [{ path: '/name', value: 'x' }] }, 'gm'],
  'ability:block': [{ id: 'spark', base: 0, op: { kind: 'remove', at: 0 } }, 'gm'],
  'ability:delete': [{ id: 'spark' }, 'gm'],
  'ability:status': [{ id: 'spark', base: 0, status: 'approved' }, 'gm'],
  'ability:remark': [{ id: 'spark', op: { kind: 'add', text: 'x' } }, 'gm'],
  // a picture he may send; a sound is the GM's
  'asset:ticket': [{ kind: 'sound', bytes: 10 }, 'forbidden'],
  'asset:list': [{}, 'gm'],
  'cast': [{ ability: 'spark', caster: 't-kei', aim: { token: null, point: P, targets: [], dest: null } }, 'not-found'],
  'cast:stop': [{ id: null }, 'gm'],
  'cast:saves': [{ id: 'c-1', tokens: ['t-kei'] }, 'gm'],
  'campaign:patch': [{ title: 'Моя' }, 'gm'],
  'file:resolve': [{ file: 'characters/kei.json', action: 'overwrite' }, 'gm'],
  'turn:set': [{ op: { kind: 'next' } }, 'forbidden'],
  'object:set': [{ op: { kind: 'remove', ids: [thing] } }, 'forbidden'],
  'object:lib': [{ op: { kind: 'list' } }, 'gm'],
  'construct': [{ caster: 't-kei', item: 'made-knife', at: P, noCheck: true }, 'not-found'],
  // the catalog of an ability he does not have
  'construct:list': [{ list: 'none' }, 'forbidden'],
  'make': [{ caster: 't-kei', ability: 'spark', item: 'chair' }, 'not-found'],
  'stash:take': [{ caster: 't-kei', ability: 'spark', item: 'chair' }, 'not-found'],
  'roll': [{ formula: '1d20', label: '', vis: 'all', char: 'kei' }, 'forbidden'],
  // says nothing of a roll he does not know, and changes nothing
  'roll:landed': [{ id: 'r-1' }, 'ok'],
  'roll:ask': [{ to: ['Катя'], what: { kind: 'formula', formula: '1d20' }, note: '', vis: 'all' }, 'gm'],
  'roll:unask': [{ id: 'q-1' }, 'gm'],
  'chronicle:places': [{ places: [] }, 'gm'],
  // to a player by name the GM alone writes
  'say': [{ text: 'шёпот', to: 'gm', names: ['Катя'] }, 'forbidden'],
  'picture:show': [{ asset: IMAGE, title: '', to: null }, 'gm'],
  'picture:hide': [{}, 'gm'],
  'picture:forget': [{ id: 'p-1' }, 'gm'],
  'picture:deck': [{ deck: [] }, 'gm'],
  'journal:service': [{ on: true }, 'gm'],
  // the GM's helper may, and he is none (helper.test.ts)
  'sound:play': [{ channel: 'music', asset: SOUND }, 'forbidden'],
  'sound:set': [{ channel: 'music', volume: 0 }, 'forbidden'],
  'sound:stop': [{ channel: 'music' }, 'forbidden'],
  'sound:list': [{ items: [{ asset: SOUND, ms: 60_000 }], shuffle: false }, 'gm'],
  'sound:next': [{ index: 0 }, 'gm'],
  'sound:mark': [{ asset: SOUND, on: true }, 'gm'],
  'sight:check': [{ hash: BUILD, build: BUILD }, 'gm'],
  'sight:put': [{ data: new Uint8Array(4), build: BUILD }, 'gm'],
  'sight:get': [{}, 'gm'],
  'sight:drop': [{ build: BUILD, why: 'empty' }, 'gm'],
  'sight:frames': [{ data: new Uint8Array(4), build: BUILD }, 'gm'],
  'fog:eyes': [{ char: 'kei' }, 'gm'],
  'fog:dir': [{}, 'gm'],
  'fog:reset': [{ char: null }, 'gm'],
  'fog:crossed': [{ token: 't-kei', back: true }, 'gm'],
  'mask:set': [{ op: { kind: 'undo' } }, 'gm'],
  'door:set': [{ id: 'cell', open: true }, 'forbidden'],
  'walls:forget': [{}, 'gm'],
  'walls:as': [{ name: 'Катя' }, 'gm'],
  'floor:show': [{ id: 'up', on: true }, 'gm'],
  // of a floor he does not know: nothing
  'walls:parts': [{ floor: 'up' }, 'ok'],
  'sketch:draw': [{ color: 0, points: [[1, 1], [2, 2]] }, 'forbidden'],
  // the lines of others stay: nothing is erased
  'sketch:erase': [{ ids: [line] }, 'ok'],
  'sketch:clear': [{}, 'ok'],
  'undo:step': [{ n: 'u-1' }, 'gm'],
});

/** The kinds of the requests that take one of many, asked by the same Мио; a new kind without a line here fails tsc. */
type Kinds<Op extends { kind: string }> = { [K in Op['kind']]: [Extract<Op, { kind: K }>, Answer] };
const objectOps = (thing: string): Kinds<ObjectOp> => ({
  add: [{ kind: 'add', items: [crate('Моё')] }, 'forbidden'],
  patch: [{ kind: 'patch', id: thing, set: { name: 'Моё' } }, 'forbidden'],
  remove: [{ kind: 'remove', ids: [thing] }, 'forbidden'],
  break: [{ kind: 'break', id: thing, wreck: { colors: [], pieces: [] } }, 'forbidden'],
  mend: [{ kind: 'mend', id: thing }, 'forbidden'],
  sweep: [{ kind: 'sweep', ids: null }, 'forbidden'],
  restore: [{ kind: 'restore', ids: [thing] }, 'forbidden'],
  reset: [{ kind: 'reset', scope: 'all' }, 'forbidden'],
  undo: [{ kind: 'undo', seq: 1 }, 'forbidden'],
  redo: [{ kind: 'redo', seq: 1 }, 'forbidden'],
  rest: [{ kind: 'rest', items: [{ id: thing, pieces: [{ i: 0, p: P, q: [0, 0, 0, 1] }] }] }, 'forbidden'],
  block: [{ kind: 'block', on: false }, 'forbidden'],
  handsOff: [{ kind: 'handsOff', on: false }, 'forbidden'],
  state: [{ kind: 'state', id: thing, to: 'open' }, 'forbidden'],
  move: [{ kind: 'move', id: thing, to: { p: P, ry: 0 } }, 'forbidden'],
  carry: [{ kind: 'carry', id: thing, by: { kind: 'token', id: 't-rin' } }, 'forbidden'],
  give: [{ kind: 'give', id: thing, to: 't-rin' }, 'forbidden'],
  place: [{ kind: 'place', id: thing, at: P }, 'forbidden'],
  recall: [{ kind: 'recall', id: thing, at: P }, 'forbidden'],
  throw: [{ kind: 'throw', id: thing, at: P }, 'forbidden'],
});
const TURN_OPS: Kinds<TurnOp> = {
  next: [{ kind: 'next' }, 'forbidden'],
  back: [{ kind: 'back' }, 'forbidden'],
  queue: [{ kind: 'queue', on: true }, 'forbidden'],
  pass: [{ kind: 'pass' }, 'forbidden'],
  done: [{ kind: 'done', round: 1, at: 't-kei' }, 'forbidden'],
  end: [{ kind: 'end' }, 'forbidden'],
  at: [{ kind: 'at', token: 't-rin' }, 'forbidden'],
  join: [{ kind: 'join', tokens: ['t-rin'] }, 'forbidden'],
  leave: [{ kind: 'leave', token: 't-kei' }, 'forbidden'],
  init: [{ kind: 'init', token: 't-rin', init: 30 }, 'forbidden'],
  roll: [{ kind: 'roll' }, 'forbidden'],
};
const PLAYERS_OPS: Kinds<PlayersOp> = {
  add: [{ kind: 'add', name: 'Мио' }, 'gm'],
  rekey: [{ kind: 'rekey', name: 'Катя' }, 'gm'],
  remove: [{ kind: 'remove', name: 'Катя' }, 'gm'],
  helps: [{ kind: 'helps', name: 'Мио', helps: ['turns', 'music'] }, 'gm'],
};

const ENERGY = { id: 'proklyataya-energiya', name: 'Проклятая энергия', cur: 7, max: 7, reset: 'long' as const, pinned: true };
const WALLS: MapWall[] = [{ a: [0, 1], b: [1, 1], door: 'cell', gm: true }];
const LIBRARY = path.join(import.meta.dirname, '..', 'fixtures', 'campaign', 'library');
/** What Катя, whose the characters, the thing and the line are, may ask: the refusals are about Мио, not about the requests. */
const OWNERS: readonly Event[] = ['char:patch', 'token:patch', 'token:move', 'cast', 'roll', 'object:set', 'construct', 'sketch:erase'];
const UP = { id: 'up', y: 3, walls: [{ a: [0, 5], b: [9, 5] }] as MapWall[], view: { name: 'Чердак', image: '/scene/picture/up.png', picture: { w: 40, h: 20 }, places: [] } };

describe('every request from somebody not entitled to it', () => {
  const clock = fakeClock();
  let t: TestTable, gm: TestClient, mio: TestClient, katya: TestClient, nobody: TestClient, others: TestClient[];
  let list: ReturnType<typeof asks>, thing: string;
  /** The whole table and the drawing as the GM would get them now. */
  const world = async () => {
    const g = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    g.close();
    return JSON.stringify([g.snapshot.table, g.snapshot.sketch]);
  };
  const ask = async (who: TestClient, event: Event, req: unknown) => {
    // the buckets of the gate are full again
    clock.advance(60_000);
    const r = await who.request(event, req);
    return r.ok ? 'ok' : r.code;
  };

  before(async () => {
    const root = scratch('rights');
    const campaignDir = path.join(root, 'campaign');
    writeCampaign(campaignDir, {
      settings: defaultSettings(),
      chars: [
        makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }),
        makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй', abilities: ['spark', 'construct'], vitals: { ...makeChar('kei').vitals, counters: [ENERGY] } }),
        makeChar('ten', { kind: 'pc', unique: true, owner: 'Тень', name: 'Тень' }),
        makeChar('pet', { kind: 'npc', unique: false, owner: 'Катя', name: 'Пёс' }),
      ],
      abilities: [makeAbility('spark', { range: 30, target: { kind: 'point' } }), makeAbility('construct', { range: 30, target: { kind: 'point' } })],
      files: { 'library/made-knife.json': fs.readFileSync(path.join(LIBRARY, 'made-knife.json')) },
      table: { scene: 'example', tokens: [makeToken('t-rin', 'rin', { p: [5, 0, 5] }), makeToken('t-kei', 'kei', { p: [6, 0, 5] }), makeToken('t-pet', 'pet', { p: [7, 0, 5], vitals: makeChar('pet').vitals })] },
    });
    t = await startTable({ campaignDir, clock: clock.now, chronicle: false, map: { walls: WALLS, w: 20, h: 10, floors: [UP] } });
    const join = (name: string) => connectClient(t.url, { role: 'player', name, device: newPlayerKey(), protocol: PROTOCOL });
    [gm, mio, katya, nobody] = [
      await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }), await join('Мио'), await join('Катя'), await join(''),
    ];
    // without a character, and with one that has no figurine
    others = [await join('Аня'), await join('Тень')];
    const made = await gm.request('object:set', { op: { kind: 'add', items: [crate('Ларец', { traits: { control: { who: ['kei'], may: ['move', 'dismiss'] } } })] } });
    const drawn = await katya.request('sketch:draw', { color: 0, points: [[1, 1], [2, 2]] });
    assert.ok(made.ok && drawn.ok);
    assert.ok((await gm.request('campaign:patch', { policy: { playerDraw: false } })).ok);
    thing = made.ids[0];
    list = asks(thing, drawn.id);
  });
  after(async () => {
    for (const c of [gm, mio, katya, nobody, ...others]) c?.close();
    await t?.close();
  });

  test('every request is in the list, well formed, and the GM alone may send what is marked so', () => {
    const readers = createReaders(testHooks());
    assert.deepEqual(Object.keys(list).sort(), Object.keys(REQUEST_SPEC).sort());
    for (const event of Object.keys(list) as Event[]) {
      const [req, answer] = list[event];
      assert.equal(readers[event](req).ok, true, event);
      assert.equal(answer === 'gm', !REQUEST_SPEC[event].roles.includes('player'), event);
      assert.ok(event === 'rename' || event === 'door:watch' || !(REQUEST_SPEC[event].roles as readonly string[]).includes('spectator'), `${event}: a screen without a name`);
    }
  });

  test('a player and a screen without a name are refused, and nothing of the table changes', async () => {
    const was = await world();
    const got: Record<string, string> = {};
    const want: Record<string, string> = {};
    const unlike: Array<Record<string, string>> = [{}, {}];
    for (const event of Object.keys(list) as Event[]) {
      const [req, answer] = list[event];
      want[event] = answer === 'gm' ? 'forbidden' : answer;
      got[event] = await ask(mio, event, req);
      for (const [i, c] of others.entries()) {
        const said = await ask(c, event, req);
        if (said !== want[event]) unlike[i][event] = said;
      }
      if (event === 'door:watch') assert.equal(await ask(nobody, event, req), 'ok', 'a screen without a name does not wait');
      else if (event !== 'rename') assert.equal(await ask(nobody, event, req), 'forbidden', `${event} without a name`);
    }
    assert.deepEqual(got, want);
    // with no figurine to see by, what stands on the table is not there for them; `token:remove` found nothing to remove
    const unseen = { 'door:set': 'not-found', 'object:set': 'not-found', 'stairs:go': 'not-found', 'token:move': 'not-found', 'token:patch': 'not-found', 'token:remove': 'ok' };
    assert.deepEqual(unlike, [unseen, unseen]);
    for (const event of Object.keys(LEGACY)) {
      if (LEGACY[event].roles.includes('player')) continue;
      assert.equal(await ask(mio, event as Event, { id: 'x' }), 'forbidden', event);
    }
    assert.equal(await world(), was);
    // what is answered «ok» says and does nothing
    clock.advance(60_000);
    assert.deepEqual(await mio.request('walls:parts', { floor: 'up' }), { ok: true, walls: [], low: [], doors: [] });
    const whole = await gm.request('walls:parts', { floor: 'up' });
    assert.ok(whole.ok && whole.walls.length > 0);
    assert.deepEqual(await mio.request('sketch:erase', list['sketch:erase'][0]), { ok: true, erased: 0 });
    assert.deepEqual(await mio.request('sketch:clear', {}), { ok: true, erased: 0 });
  });

  test('every kind of the requests that take one of many is refused the same', async () => {
    const was = await world();
    const readers = createReaders(testHooks());
    const got: Record<string, string> = {};
    const want: Record<string, string> = {};
    for (const [event, ops] of [['object:set', objectOps(thing)], ['turn:set', TURN_OPS], ['players:set', PLAYERS_OPS]] as const) {
      for (const [kind, [op, answer]] of Object.entries(ops)) {
        assert.equal(readers[event]({ op }).ok, true, `${event} ${kind}`);
        want[`${event} ${kind}`] = answer === 'gm' ? 'forbidden' : answer;
        got[`${event} ${kind}`] = await ask(mio, event, { op });
        assert.equal(await ask(nobody, event, { op }), 'forbidden', `${event} ${kind} without a name`);
      }
    }
    assert.deepEqual(got, want);
    assert.equal(await world(), was);
  });

  test('on a paused table a player is refused all that moves the game', async () => {
    gm.emit('settings', { paused: true });
    await gm.sync();
    for (const event of HELD_BY_PAUSE) assert.equal(await ask(mio, event, list[event][0]), 'paused', event);
    gm.emit('settings', { paused: false });
    await gm.sync();
  });

  test('the same requests from the one whose it is go through', async () => {
    const got: Record<string, string> = {};
    for (const event of OWNERS) got[event] = await ask(katya, event, list[event][0]);
    assert.deepEqual(got, Object.fromEntries(OWNERS.map((event) => [event, 'ok'])));
  });

  test('a request sent again under one mark is answered to its sender alone', async () => {
    const req = { ...list['construct'][0], rid: 'one-mark' };
    clock.advance(60_000);
    const first = await katya.request('construct', req);
    assert.ok(first.ok);
    for (const c of [mio, ...others]) assert.equal(await ask(c, 'construct', req), 'not-found');
    assert.deepEqual(await katya.request('construct', req), first);
  });
});
