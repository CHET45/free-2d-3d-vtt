// «Попросить бросок» over real sockets: who is asked, whose answers come together, and that nobody else hears of it.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { AskedRoll, Requests, RollAsk, RollEvent, Snapshot } from '../shared/protocol.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, manualTimers, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

const PLAYERS = ['Мио', 'Катя', 'Юки'];
const NOTE = 'под полом шуршит';
const PERCEPTION: Requests['roll:ask']['req'] = { to: PLAYERS, what: { kind: 'row', row: 'skill.perception' }, note: NOTE, vis: 'all' };
const roll = (o: Partial<Requests['roll']['req']> = {}): Requests['roll']['req'] =>
  ({ formula: '1d20+3', label: 'Восприятие', vis: 'all', from: { kind: 'skill', ref: 'perception' }, ...o });

async function room() {
  const root = scratch('roll-asks');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, {
    chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' })],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin')] },
  });
  const timers = manualTimers();
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), timers });
  const all: TestClient[] = [];
  const join = async (name: string): Promise<TestClient> => {
    const c = await connectClient(t.url, { role: 'player', name, protocol: PROTOCOL });
    all.push(c);
    return c;
  };
  const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  all.push(gm);
  const [mio, katya, yuki, other] = [await join('Мио'), await join('Катя'), await join('Юки'), await join('Лишний')];
  return {
    t, gm, mio, katya, yuki, other, join, timers,
    sync: () => Promise.all(all.map((c) => c.sync().catch(() => {}))),
    async ask(o: Partial<Requests['roll:ask']['req']> = {}): Promise<string> {
      const r = await gm.request('roll:ask', { ...PERCEPTION, ...o });
      assert.ok(r.ok, JSON.stringify(r));
      return r.id;
    },
    async done() {
      for (const c of all) c.close();
      await t.close();
    },
  };
}
type Room = Awaited<ReturnType<typeof room>>;
const inRoom = (fn: (r: Room) => Promise<void>) => async () => {
  const r = await room();
  try {
    await fn(r);
  } finally {
    await r.done();
  }
};

const last = <T>(c: TestClient, event: string): T | undefined => c.all(event).at(-1)?.[0] as T | undefined;
const asks = (r: Room): RollAsk[] => last<RollAsk[]>(r.gm, 'asks') ?? [];
const asked = (c: TestClient): AskedRoll[] => last<AskedRoll[]>(c, 'asked') ?? [];
const snap = (c: TestClient): Snapshot => last<Snapshot>(c, 'snapshot')!;
const totals = (x: RollAsk) => x.answers.map((a) => [a.name, a.roll === undefined ? 'waits' : a.roll === null ? 'rolls' : a.roll.total]);

describe('a roll the GM asks for', () => {
  test('three asked, three answers in one list, each number only once its dice landed', inRoom(async (r) => {
    const id = await r.ask();
    await r.sync();
    for (const c of [r.mio, r.katya, r.yuki]) assert.deepEqual(asked(c), [{ id, what: PERCEPTION.what, note: NOTE, vis: 'all' }]);
    assert.deepEqual(asks(r).map(totals), [[['Мио', 'waits'], ['Катя', 'waits'], ['Юки', 'waits']]]);

    const first = await r.mio.request('roll', roll({ ask: id, char: 'rin' }));
    assert.ok(first.ok);
    await r.sync();
    assert.deepEqual(asked(r.mio), [], 'answered: the request is gone from the screen');
    assert.deepEqual(totals(asks(r)[0])[0], ['Мио', 'rolls'], 'no number before the dice landed');
    await r.mio.request('roll:landed', { id: first.id });
    for (const c of [r.katya, r.yuki]) assert.ok((await c.request('roll', roll({ ask: id }))).ok);
    r.timers.fire();
    await r.sync();
    const shown = r.gm.all('roll').map((a) => a[0] as RollEvent);
    assert.equal(shown.length, 3);
    assert.deepEqual(asks(r).map(totals), [shown.map((e) => [e.by, e.total])]);
    assert.equal(asks(r)[0].answers[0].roll?.char?.name, 'Рин');
  }));

  test('a player not asked gets no trace in any message: hidden answers, a closing, a guess at the id, a new snapshot', inRoom(async (r) => {
    const from = r.other.events.length;
    const id = await r.ask({ vis: 'gm' });
    const ack = await r.mio.request('roll', roll({ ask: id, char: 'rin' }));
    assert.ok(ack.ok);
    r.timers.fire();
    // asked but not of what the other answered
    const guess = await r.other.request('roll', roll({ ask: id }));
    const nothing = await r.other.request('roll', roll({ ask: 'nosuchask' }));
    assert.deepEqual(guess, nothing, 'the refusal says as little as for a request that never was');
    assert.deepEqual(nothing, { ok: false, code: 'not-found' });
    assert.equal((await r.other.request('roll:unask', { id })).ok, false);
    await r.gm.request('roll:unask', { id });
    await r.sync();
    assert.deepEqual(r.other.events.slice(from).filter((e) => e.event !== 'roster' && e.event !== 'time'), []);

    const second = await r.ask({ vis: 'gm' });
    const late = await r.join('Лишний');
    const watcher = await r.join('');
    for (const c of [r.other, late, watcher]) {
      const heard = JSON.stringify(c.events);
      for (const word of [id, second, NOTE, 'perception', 'asked', 'asks', 'Восприятие']) assert.ok(!heard.includes(word), word);
    }
    // those asked do not learn of each other either
    const katya = JSON.stringify([snap(await r.join('Катя')).asked, r.katya.all('asked')]);
    assert.ok(katya.includes(NOTE));
    for (const name of ['Мио', 'Юки', 'answers']) assert.ok(!katya.includes(name), name);
  }));

  test('answer twice gives one result, from two screens too', inRoom(async (r) => {
    const id = await r.ask({ to: ['Мио'] });
    const phone = await r.join('мио');
    assert.deepEqual(snap(phone).asked?.map((x) => x.id), [id]);
    const [a, b] = await Promise.all([r.mio.request('roll', roll({ ask: id })), phone.request('roll', roll({ ask: id }))]);
    assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
    assert.equal((await r.mio.request('roll', roll({ ask: id }))).ok, false);
    r.timers.fire();
    await r.sync();
    assert.equal(r.gm.all('roll').length, 1);
    assert.deepEqual(asked(phone), []);
    const [answer] = asks(r)[0].answers;
    assert.equal(answer.roll?.total, (r.gm.all('roll')[0][0] as RollEvent).total);
  }));

  test('a refused roll leaves the request open', inRoom(async (r) => {
    const id = await r.ask({ to: ['Катя'] });
    assert.equal((await r.katya.request('roll', roll({ ask: id, char: 'nobody' }))).ok, false);
    assert.ok((await r.katya.request('roll', roll({ ask: id }))).ok);
  }));

  test('reconnect brings it back, to the GM with the answers; a closed or answered one stays away', inRoom(async (r) => {
    const id = await r.ask({ to: ['Мио', 'Катя', 'Кто дома'] });
    r.mio.close();
    r.katya.close();
    const mio = await r.join('Мио');
    assert.deepEqual(snap(mio).asked, [{ id, what: PERCEPTION.what, note: NOTE, vis: 'all' }]);
    // one who was not on the line when the GM asked
    assert.deepEqual(snap(await r.join('Кто дома')).asked?.map((x) => x.id), [id]);
    assert.ok((await mio.request('roll', roll({ ask: id }))).ok);
    r.timers.fire();
    assert.equal(snap(await r.join('Мио')).asked, undefined);
    const gm = await connectClient(r.t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    try {
      assert.deepEqual(snap(gm).asks?.[0].answers.map((x) => [x.name, x.roll === undefined]), [['Мио', false], ['Катя', true], ['Кто дома', true]]);
    } finally {
      gm.close();
    }
    await r.gm.request('roll:unask', { id });
    assert.equal(snap(await r.join('Катя')).asked, undefined);
  }));

  test('a hidden request keeps the answer from the others, an open one follows the roller\'s own choice; the asked formula stands', inRoom(async (r) => {
    const vis = async (ask: 'all' | 'gm', own: 'all' | 'gm' | 'me') => {
      const id = await r.ask({ to: ['Мио'], vis: ask, what: { kind: 'formula', formula: '2d6+1' } });
      assert.ok((await r.mio.request('roll', roll({ ask: id, vis: own, formula: '1d20+90' }))).ok);
      const thrown = last<RollEvent>(r.mio, 'roll:throw')!;
      assert.equal(thrown.formula, '2d6+1');
      return thrown.vis;
    };
    assert.deepEqual([await vis('all', 'all'), await vis('all', 'gm'), await vis('all', 'me'), await vis('gm', 'all')], ['all', 'gm', 'gm', 'gm']);
  }));

  test('a player with another name takes his requests along; one who comes under an asked name gets its own', inRoom(async (r) => {
    const id = await r.ask({ to: ['Катя', 'Новая'] });
    assert.ok((await r.katya.request('rename', { to: 'Катерина', carry: true })).ok);
    await r.sync();
    assert.deepEqual(asked(r.katya).map((x) => x.id), [id]);
    assert.deepEqual(asks(r)[0].answers.map((x) => x.name).sort(), ['Катерина', 'Новая']);
    assert.ok((await r.other.request('rename', { to: 'Новая', carry: true })).ok);
    await r.sync();
    assert.deepEqual(asked(r.other).map((x) => x.id), [id]);
  }));

  test('the list is bounded: an answered request makes room, else the GM is told to close one', inRoom(async (r) => {
    const first = await r.ask({ to: ['Мио'] });
    for (let i = 1; i < LIMITS.rollAsks; i++) await r.ask({ to: ['Катя'] });
    const over = await r.gm.request('roll:ask', PERCEPTION);
    assert.ok(!over.ok && over.code === 'limit');
    assert.ok((await r.mio.request('roll', roll({ ask: first }))).ok);
    r.timers.fire();
    await r.ask({ to: ['Катя'] });
    await r.sync();
    assert.equal(asks(r).length, LIMITS.rollAsks);
    assert.ok(!asks(r).some((x) => x.id === first));
  }));

  test('only the GM asks', inRoom(async (r) => {
    assert.equal((await r.mio.request('roll:ask', PERCEPTION)).ok, false);
    await r.sync();
    assert.deepEqual(r.gm.all('asks'), []);
  }));
});
