import { PROTOCOL } from '../shared/protocol.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import type { RollEvent, RollSaid, RollVis } from '../shared/protocol.ts';
import {
  connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, manualTimers, removeScratch, scratch, startTable, writeCampaign,
} from './testkit.ts';
import type { FakeClock, ManualTimers, TestClient, TestTable } from './testkit.ts';

after(removeScratch);

// Over real sockets: the GM, Мио and Катя. Who receives a roll and when, and that nothing else travels.

interface Room {
  t: TestTable;
  clock: FakeClock;
  timers: ManualTimers;
  gm: TestClient;
  p1: TestClient;
  p2: TestClient;
  done(): Promise<void>;
}

async function room(): Promise<Room> {
  const root = scratch('roll-session');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, {
    chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' })],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin')] },
  });
  const clock = fakeClock();
  const timers = manualTimers();
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now, timers });
  const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  const p1 = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
  const p2 = await connectClient(t.url, { role: 'player', name: 'Катя', protocol: PROTOCOL });
  // what follows a snapshot (the fog of the scene) arrives before anything is counted
  for (const c of [gm, p1, p2]) await c.sync();
  return {
    t, clock, timers, gm, p1, p2,
    async done() {
      for (const c of [gm, p1, p2]) c.close();
      await t.close();
    },
  };
}

const ROLL_EVENTS = new Set(['roll', 'roll:throw']);
/** Every event after `from` that is not the roster or a clock reply. */
const since = (c: TestClient, from: number) => c.events.slice(from).filter((e) => e.event !== 'roster').map((e) => e.event);
const rolls = (c: TestClient, event: string) => c.all(event).map((a) => a[0] as RollEvent);

async function syncAll(r: Room): Promise<void> {
  await Promise.all([r.gm.sync(), r.p1.sync(), r.p2.sync()]);
}

const CASES: Array<{ roller: 'gm' | 'p1'; vis: RollVis; reach: Array<'gm' | 'p1' | 'p2'> }> = [
  { roller: 'p1', vis: 'all', reach: ['gm', 'p1', 'p2'] },
  { roller: 'p1', vis: 'gm', reach: ['gm', 'p1'] },
  { roller: 'p1', vis: 'me', reach: ['p1'] },
  { roller: 'gm', vis: 'all', reach: ['gm', 'p1', 'p2'] },
  { roller: 'gm', vis: 'gm', reach: ['gm'] },
  { roller: 'gm', vis: 'me', reach: ['gm'] },
];

describe('rolls over real sockets', () => {
  for (const { roller, vis, reach } of CASES) {
    for (const end of ['landed', 'deadline'] as const) {
      test(`${roller} rolls «${vis}»: shown at ${end} to ${reach.join(', ')}, nothing to anybody before`, async () => {
        const r = await room();
        try {
          const all = { gm: r.gm, p1: r.p1, p2: r.p2 };
          const marks = Object.fromEntries(Object.entries(all).map(([k, c]) => [k, c.events.length])) as Record<keyof typeof all, number>;
          const by = all[roller];
          const ack = await by.request('roll', { formula: '1d20+3', label: 'Проверка', vis });
          assert.equal(ack.ok, true, JSON.stringify(ack));
          if (!ack.ok) return;
          assert.equal(ack.until, ack.t0 + LIMITS.rollMaxMs);
          await syncAll(r);
          for (const [k, c] of Object.entries(all)) {
            assert.deepEqual(since(c, marks[k as keyof typeof all]), k === roller ? ['roll:throw'] : [], `${k} before the end`);
          }
          const [thrown] = rolls(by, 'roll:throw');
          assert.equal(thrown.id, ack.id);
          const face = (thrown.parts[0] as { faces: number[] }).faces[0];
          assert.ok(face >= 1 && face <= 20);
          assert.equal(thrown.total, face + 3);

          if (end === 'landed') assert.deepEqual(await by.request('roll:landed', { id: ack.id }), { ok: true });
          else r.timers.fire();
          await syncAll(r);
          for (const [k, c] of Object.entries(all)) {
            const expected = reach.includes(k as 'gm') ? [thrown] : [];
            assert.deepEqual(rolls(c, 'roll'), expected, `${k} after the end`);
            // a roll changes nothing else: no delta, no other event
            assert.deepEqual(since(c, marks[k as keyof typeof all]).filter((e) => !ROLL_EVENTS.has(e)), [], `${k} got more`);
          }
        } finally {
          await r.done();
        }
      });
    }
  }

  test('the server hooks hear the roll at once and at the reveal', async () => {
    const r = await room();
    try {
      const rolled: RollEvent[] = [];
      const shown: RollEvent[] = [];
      r.t.table.onRoll((x) => rolled.push(x));
      r.t.table.onRollShown((x) => shown.push(x));
      const ack = await r.p1.request('roll', { formula: '2d20kl1', label: '', vis: 'gm', from: { kind: 'save', ref: 'dex' } });
      assert.equal(ack.ok, true);
      assert.equal(rolled.length, 1);
      assert.equal(rolled[0].vis, 'gm');
      assert.deepEqual(rolled[0].from, { kind: 'save', ref: 'dex' });
      assert.equal(shown.length, 0);
      r.timers.fire();
      assert.deepEqual(shown, rolled);
    } finally {
      await r.done();
    }
  });

  test('a landing from another screen shows nothing; a bad formula is bad input; a watcher may not roll', async () => {
    const r = await room();
    try {
      const ack = await r.p1.request('roll', { formula: 'd6', label: '', vis: 'all' });
      assert.equal(ack.ok, true);
      if (!ack.ok) return;
      // answered as a roll there is none of, so that a secret one is not told of by a refusal
      assert.deepEqual(await r.p2.request('roll:landed', { id: ack.id }), { ok: true });
      assert.deepEqual(await r.gm.request('roll:landed', { id: ack.id }), { ok: true });
      assert.deepEqual(await r.p2.request('roll:landed', { id: 'none' }), { ok: true });
      await syncAll(r);
      for (const c of [r.gm, r.p1, r.p2]) assert.deepEqual(rolls(c, 'roll'), []);
      assert.deepEqual(await r.p1.request('roll:landed', { id: ack.id }), { ok: true });
      await syncAll(r);
      for (const c of [r.gm, r.p1, r.p2]) assert.equal(rolls(c, 'roll').length, 1);
      const bad = await r.p1.request('roll', { formula: '1d7', label: '', vis: 'all' });
      assert.equal(!bad.ok && bad.code, 'bad-input');
      const watcher = await connectClient(r.t.url, { role: 'player', name: '', protocol: PROTOCOL });
      try {
        const refused = await watcher.request('roll', { formula: 'd6', label: '', vis: 'all' });
        assert.equal(!refused.ok && refused.code, 'forbidden');
      } finally {
        watcher.close();
      }
    } finally {
      await r.done();
    }
  });

  test('a roller who disconnects shows nothing early: the roll waits for the deadline', async () => {
    const r = await room();
    try {
      const ack = await r.p1.request('roll', { formula: 'd8', label: '', vis: 'gm' });
      assert.equal(ack.ok, true);
      // the GM hears the roster change once the server has handled the disconnect
      const roster = r.gm.next('roster');
      r.p1.close();
      await roster;
      await Promise.all([r.gm.sync(), r.p2.sync()]);
      assert.deepEqual(rolls(r.gm, 'roll'), []);
      assert.deepEqual(rolls(r.p2, 'roll'), []);
      r.timers.fire();
      const [roll] = (await r.gm.next('roll')) as [RollEvent];
      assert.equal(ack.ok && roll.id, ack.ok && ack.id);
      await r.p2.sync();
      assert.deepEqual(rolls(r.p2, 'roll'), []);
    } finally {
      await r.done();
    }
  });
});

test('what a roll is called comes to the others in parts, and a making is not a page\'s to say', async () => {
  const r = await room();
  try {
    const said: RollSaid = { kind: 'cast', of: 'Огненный снаряд', part: 'hit' };
    const ack = await r.p1.request('roll', { formula: '1d20', label: 'Fire Bolt: to hit', said, vis: 'all' });
    assert.ok(ack.ok);
    await r.p1.request('roll:landed', { id: ack.id });
    await r.p2.sync();
    assert.deepEqual((r.p2.all('roll')[0][0] as RollEvent).said, said);
    const crit: RollSaid = { kind: 'damage', of: 'Молот', crit: true, hit: ack.id };
    const hard = await r.p1.request('roll', { formula: '2d6+2', label: 'Молот, урон', said: crit, vis: 'all' });
    assert.ok(hard.ok);
    await r.p1.request('roll:landed', { id: hard.id });
    await r.p2.sync();
    assert.deepEqual((r.p2.all('roll')[1][0] as RollEvent).said, crit);
    const bad = await r.p1.request('roll', { formula: '1d20', label: '', said: { kind: 'make', thing: 'Меч', dc: 1 }, vis: 'all' } as never);
    assert.equal(bad.ok, false);
  } finally {
    await r.done();
  }
});
