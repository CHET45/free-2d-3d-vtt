// Over real sockets: a throw out of a hidden figurine's hand reaches the players when it lands, by one delivery timer
// of the flight (as a roll holds its result back), and never before.

import { PROTOCOL } from '../shared/protocol.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import type { Delta } from '../shared/protocol.ts';
import { applyDelta, heldFrom } from './objects-testkit.ts';
import { connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, manualTimers, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

const CORE = {
  body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'ball', r: 0.15, at: [0, 0.15, 0], color: '#66ccff' }] } },
  name: 'Ядро',
  p: [2, 0, 2],
};

function held(c: TestClient) {
  let h = heldFrom(c.snapshot);
  for (const d of c.events.filter((e) => e.event === 'delta').map((e) => e.args[0] as Delta)) h = applyDelta(h, d);
  return h;
}

test('a throw out of the hidden shade\'s hand: Мио gets the Core when it lands, by the delivery timer of the flight', async () => {
  const root = scratch('throw-session');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, {
    chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }), makeChar('shade', { kind: 'npc', unique: true, name: 'Тень' })],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin'), makeToken('t-shade', 'shade', { p: [4, 0, 0], hidden: true })] },
  });
  const clock = fakeClock();
  const timers = manualTimers();
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now, timers });
  const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  const p1 = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
  try {
    const set = async (op: unknown) => {
      clock.advance(1_000);
      const ack = await gm.request('object:set', { op });
      assert.ok(ack.ok, JSON.stringify(ack));
      return ack as unknown as { ids: string[] };
    };
    const [id] = (await set({ kind: 'add', items: [CORE] })).ids;
    await set({ kind: 'give', id, to: 't-shade' });
    const before = timers.pending().length;
    await set({ kind: 'throw', id, at: [0, 0, 6], ms: 5_000 });
    await p1.sync();
    assert.equal(held(p1).objects.some((o) => o.id === id), false, 'nothing before it lands');
    assert.equal(timers.pending().length, before + 1, 'one delivery timer for the flight');
    assert.ok(timers.pending().at(-1)!.ms >= LIMITS.castLeadMs + 5_000 - 1_000, 'set for the landing');
    clock.advance(LIMITS.castLeadMs + 5_000);
    timers.fire();
    await p1.sync();
    const v = held(p1).objects.find((o) => o.id === id);
    assert.ok(v && v.view === 'public', 'landed: Мио has it');
    assert.deepEqual(v.p, [0, 0, 6]);
    assert.equal(v.motion, undefined);
  } finally {
    gm.close();
    p1.close();
    await t.close();
  }
});
