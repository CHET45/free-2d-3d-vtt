// Over real sockets: a thing put into the hand of a player's figurine by somebody else is told to that player alone, with
// the figurine that gave it only when his page holds it.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { PROTOCOL } from '../shared/protocol.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

const TORCH = {
  body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'ball', r: 0.15, at: [0, 0.15, 0], color: '#66ccff' }] } },
  name: 'Факел', p: [2, 0, 2], traits: { portable: {}, control: { who: 'party', may: ['move', 'carry'] } },
};

test('who got a thing hears of it and from whom; nobody else does, nor who took it himself', async () => {
  const root = scratch('given');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, {
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }), makeChar('leya', { kind: 'pc', unique: true, owner: 'Аня', name: 'Лея' }),
      makeChar('shade', { kind: 'npc', unique: true, name: 'Тень' }),
    ],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin'), makeToken('t-leya', 'leya', { p: [1, 0, 0] }), makeToken('t-shade', 'shade', { p: [4, 0, 0], hidden: true })] },
  });
  const t = await startTable({ campaignDir, stateDir: path.join(root, 'state') });
  const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  const [mio, anya, watcher] = await Promise.all(['Мио', 'Аня', 'Кто-то'].map((name) => connectClient(t.url, { role: 'player', name, protocol: PROTOCOL })));
  try {
    const set = async (c: TestClient, op: unknown) => {
      const ack = await c.request('object:set', { op });
      assert.ok(ack.ok, JSON.stringify(ack));
      await Promise.all([mio, anya, watcher].map((p) => p.sync()));
      return ack as unknown as { ids: string[] };
    };
    const heard = (c: TestClient) => c.all('object:given').map((a) => a[0]);
    const [id] = (await set(gm, { kind: 'add', items: [TORCH] })).ids;
    await set(anya, { kind: 'give', id, to: 't-leya' });
    assert.deepEqual([mio, anya, watcher, gm].map(heard), [[], [], [], []], 'she took it herself');
    await set(anya, { kind: 'give', id, to: 't-rin' });
    assert.deepEqual(heard(mio), [{ id, to: 't-rin', from: 't-leya' }]);
    await set(gm, { kind: 'give', id, to: 't-leya' });
    assert.deepEqual(heard(anya), [{ id, to: 't-leya' }], 'the game master gives without a name, though it was in a hand');
    await set(gm, { kind: 'give', id, to: 't-shade' });
    await set(gm, { kind: 'give', id, to: 't-rin' });
    assert.deepEqual(heard(mio).slice(1), [{ id, to: 't-rin' }], 'and never tells of a hidden hand');
    assert.deepEqual([heard(watcher), heard(gm)], [[], []]);
  } finally {
    for (const c of [gm, mio, anya, watcher]) c.close();
    await t.close();
  }
});
