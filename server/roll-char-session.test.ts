import { PROTOCOL } from '../shared/protocol.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import type { JournalEntry, RollEvent, RollVis } from '../shared/protocol.ts';
import {
  connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, manualTimers, removeScratch, scratch, startTable, writeCampaign,
} from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

// A roll for a character (C2, the controller's ruling): over real sockets the GM, Мио (owner of Рин) and Катя. The name
// travels with the roll; who gets it and when stays the visibility's (D2's journalView), live and in a later history.

async function room() {
  const root = scratch('roll-char-session');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, {
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }),
      makeChar('skarna', { name: 'Скарна' }),
      makeChar('boss', { name: 'Тайный Скарна' }),
      makeChar('guard', { name: 'Стражник' }),
      makeChar('private-npc', { name: 'Скрытые броски', privateRolls: true }),
    ],
    table: {
      scene: 'example',
      tokens: [makeToken('t-rin', 'rin'), makeToken('t-boss', 'boss', { hidden: true }), makeToken('t-guard', 'guard')],
    },
  });
  const timers = manualTimers();
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: fakeClock().now, timers });
  const join = () => Promise.all([
    connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }),
    connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL }),
    connectClient(t.url, { role: 'player', name: 'Катя', protocol: PROTOCOL }),
  ]);
  const [gm, p1, p2] = await join();
  const opened: TestClient[] = [gm, p1, p2];
  // what follows a snapshot (the fog of the scene) arrives before anything is counted
  for (const c of opened) await c.sync();
  return {
    t, timers, gm, p1, p2,
    /** Three more screens of the same people, connected now: their snapshots carry the history. */
    async later() {
      const more = await join();
      opened.push(...more);
      return { gm: more[0], p1: more[1], p2: more[2] };
    },
    async done() {
      for (const c of opened) c.close();
      await t.close();
    },
  };
}

const rollsOf = (c: TestClient) => c.all('roll').map((a) => a[0] as RollEvent);
const historyRolls = (c: TestClient) =>
  (c.snapshot.journal as JournalEntry[]).filter((l): l is Extract<JournalEntry, { kind: 'roll' }> => l.kind === 'roll').map((l) => l.roll);

const CASES: Array<{ roller: 'gm' | 'p1'; char: string; vis: RollVis; reach: Array<'gm' | 'p1' | 'p2'> }> = [
  { roller: 'p1', char: 'rin', vis: 'all', reach: ['gm', 'p1', 'p2'] },
  { roller: 'p1', char: 'rin', vis: 'gm', reach: ['gm', 'p1'] },
  { roller: 'p1', char: 'rin', vis: 'me', reach: ['p1'] },
  { roller: 'gm', char: 'guard', vis: 'all', reach: ['gm', 'p1', 'p2'] },
  { roller: 'gm', char: 'private-npc', vis: 'all', reach: ['gm'] },
  { roller: 'gm', char: 'skarna', vis: 'gm', reach: ['gm'] },
  { roller: 'gm', char: 'rin', vis: 'me', reach: ['gm'] },
];

describe('a roll for a character over real sockets', () => {
  for (const { roller, char, vis, reach } of CASES) {
    test(`${roller} rolls Атлетика for ${char} «${vis}»: the name reaches ${reach.join(', ')}, live and in the history`, async () => {
      const r = await room();
      try {
        const all = { gm: r.gm, p1: r.p1, p2: r.p2 };
        const ack = await all[roller].request('roll', { formula: '1d20+3', label: 'Атлетика', vis, from: { kind: 'skill', ref: 'athletics' }, char });
        assert.equal(ack.ok, true, JSON.stringify(ack));
        await all[roller].request('roll:landed', { id: ack.ok ? ack.id : '' });
        await Promise.all(Object.values(all).map((c) => c.sync()));
        const name = ({ rin: 'Рин', skarna: 'Скарна', guard: 'Стражник', 'private-npc': 'Скрытые броски' } as Record<string, string>)[char];
        for (const [k, c] of Object.entries(all)) {
          const got = rollsOf(c);
          if (reach.includes(k as 'gm')) {
            assert.equal(got.length, 1, k);
            assert.deepEqual(got[0].char, { id: char, name }, k);
            assert.equal(got[0].label, 'Атлетика');
          } else assert.deepEqual(got, [], k);
        }
        // a screen that connects later gets the line in its history by the same rule, a GM's «только я» too
        const late = await r.later();
        for (const [k, c] of Object.entries(late)) {
          const lines = historyRolls(c);
          if (reach.includes(k as 'gm')) assert.deepEqual(lines.map((x) => x.char), [{ id: char, name }], `late ${k}`);
          else assert.deepEqual(lines, [], `late ${k}`);
        }
        assert.deepEqual(historyRolls(r.gm), []);
      } finally {
        await r.done();
      }
    });
  }

  test('Катя may not roll for Рин; nobody rolls for a character that is not there; nothing travels', async () => {
    const r = await room();
    try {
      const before = [r.gm, r.p1, r.p2].map((c) => c.events.length);
      const refused = await r.p2.request('roll', { formula: '1d20', label: '', vis: 'all', char: 'rin' });
      assert.equal(!refused.ok && refused.code, 'forbidden');
      const missing = await r.gm.request('roll', { formula: '1d20', label: '', vis: 'all', char: 'nobody' });
      assert.equal(!missing.ok && missing.code, 'not-found');
      const bad = await r.p1.request('roll', { formula: '1d20', label: '', vis: 'all', char: '' });
      assert.equal(!bad.ok && bad.code, 'bad-input');
      r.timers.fire();
      await Promise.all([r.gm.sync(), r.p1.sync(), r.p2.sync()]);
      [r.gm, r.p1, r.p2].forEach((c, i) => {
        assert.deepEqual(c.events.slice(before[i]).filter((e) => e.event.startsWith('roll')), []);
      });
    } finally {
      await r.done();
    }
  });

  test('a GM roll «Все» for an NPC a player may not know: the number reaches everyone, the name and id only the GM, live and in the history', async () => {
    const r = await room();
    try {
      for (const char of ['boss', 'skarna']) {
        const ack = await r.gm.request('roll', { formula: '1d20+2', label: 'Скрытность', vis: 'all', from: { kind: 'skill', ref: 'stealth' }, char });
        assert.equal(ack.ok, true);
        await r.gm.request('roll:landed', { id: ack.ok ? ack.id : '' });
      }
      await Promise.all([r.gm.sync(), r.p1.sync(), r.p2.sync()]);
      assert.deepEqual(rollsOf(r.gm).map((e) => e.char?.name), ['Тайный Скарна', 'Скарна']);
      const late = await r.later();
      for (const [k, c] of Object.entries({ p1: r.p1, p2: r.p2, lateP1: late.p1, lateP2: late.p2 })) {
        const got = k.startsWith('late') ? historyRolls(c) : rollsOf(c);
        assert.equal(got.length, 2, k);
        for (const e of got) {
          assert.equal(e.char, null, `${k} got the name of an NPC it may not know`);
          assert.equal(e.label, 'Скрытность');
          assert.equal(e.role, 'gm');
          assert.ok(Number.isInteger(e.total));
        }
        assert.equal(JSON.stringify(got).includes('Скарна'), false, k);
      }
      assert.deepEqual(historyRolls(late.gm).map((e) => e.char?.name), ['Тайный Скарна', 'Скарна']);
    } finally {
      await r.done();
    }
  });

  test('an NPC with a visible figurine is known to players: its name comes with the roll; the name of a PC reaches everyone', async () => {
    const r = await room();
    try {
      const a = await r.gm.request('roll', { formula: '1d20', label: 'Внимание', vis: 'all', char: 'guard' });
      await r.gm.request('roll:landed', { id: a.ok ? a.id : '' });
      const b = await r.gm.request('roll', { formula: '1d20', label: 'Внимание', vis: 'all', char: 'rin' });
      await r.gm.request('roll:landed', { id: b.ok ? b.id : '' });
      await r.p2.sync();
      assert.deepEqual(rollsOf(r.p2).map((e) => e.char), [{ id: 'guard', name: 'Стражник' }, { id: 'rin', name: 'Рин' }]);
    } finally {
      await r.done();
    }
  });

  test('a free roll carries no character', async () => {
    const r = await room();
    try {
      const ack = await r.p1.request('roll', { formula: '1d6', label: 'd6', vis: 'all' });
      assert.equal(ack.ok, true);
      r.timers.fire();
      await r.p2.sync();
      assert.equal(rollsOf(r.p2)[0].char, null);
    } finally {
      await r.done();
    }
  });
});
