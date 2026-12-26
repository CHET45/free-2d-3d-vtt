// The turn given by hand to a figurine a player does not see: his page keeps the turn it showed before the leap. By the
// order alone it would go back to the last one he sees above the hidden one, which may be himself.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { PROTOCOL } from '../shared/protocol.ts';
import type { TurnOp, UndoHead } from '../shared/protocol.ts';
import type { TableFile } from '../shared/model.ts';
import { viewTurn } from '../shared/view.ts';
import type { KnownFigure, TurnView, WorldRead } from '../shared/view.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

/** The order by initiative: Рин of the player, the hidden goblin, the ogre, the second hidden goblin. */
const ORDER = ['t-rin', 't-h1', 't-ogre', 't-h2'];

async function table(name: string, order: readonly string[] = ORDER) {
  const campaignDir = path.join(scratch(name), 'campaign');
  const CHAR: Record<string, string> = { 't-rin': 'rin', 't-grom': 'grom', 't-ogre': 'ogre' };
  writeCampaign(campaignDir, {
    chars: [
      makeChar('rin', { kind: 'pc', owner: 'Мио', name: 'Рин' }), makeChar('grom', { kind: 'pc', owner: 'Аня', name: 'Гром' }),
      makeChar('goblin', { name: 'Гоблин' }), makeChar('ogre', { name: 'Огр' }),
    ],
    table: { scene: 'example', tokens: order.map((id, i) => makeToken(id, CHAR[id] ?? 'goblin', { p: [2 + i, 0, 2], hidden: id.startsWith('t-h') })) },
  });
  const open = async () => {
    const t = await startTable({ campaignDir });
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    const mio = await connectClient(t.url, { name: 'Мио', protocol: PROTOCOL });
    const ask = async (event: Parameters<TestClient['request']>[0], req: unknown) => {
      const r = await gm.request(event, req);
      assert.equal(r.ok, true, `${event}: ${JSON.stringify(r)}`);
    };
    /** Every order the page was told since it came, and whose turn each said. */
    const told = (c: TestClient): TurnView[] => [c.snapshot.table.turn, ...c.all('delta').map(([d]) => (d as { turn?: TurnView }).turn)].filter((x) => x !== undefined);
    return {
      t, gm, mio, ask,
      set: (op: TurnOp) => ask('turn:set', { op }),
      undo: async () => {
        await gm.sync();
        const [head] = gm.all('undo').at(-1) as [UndoHead];
        assert.ok(head.back);
        await ask('undo:step', { n: head.back.n });
      },
      at: (token: string) => ask('turn:set', { op: { kind: 'at', token } }),
      news: async () => {
        await mio.sync();
        return told(mio).length;
      },
      whose: async (c = mio) => {
        await c.sync();
        return told(c).at(-1)?.queue?.at ?? null;
      },
      file: () => JSON.parse(fs.readFileSync(path.join(campaignDir, 'tables', 'example.json'), 'utf8')) as TableFile,
    };
  };
  const r = await open();
  await r.set({ kind: 'queue', on: true });
  await r.set({ kind: 'join', tokens: [...order] });
  for (const [i, token] of order.entries()) await r.set({ kind: 'init', token, init: 20 - i });
  return { ...r, open };
}

test('by hand to a hidden one above: the player keeps the ogre, hears nothing, and the walk goes on from there', async () => {
  const r = await table('jump-back');
  try {
    for (const token of ['t-rin', 't-h1', 't-ogre']) await r.at(token);
    assert.equal(await r.whose(), 't-ogre');
    const heard = await r.news();
    await r.at('t-h1');
    assert.equal(await r.whose(r.gm), 't-h1');
    assert.equal(await r.whose(), 't-ogre', 'not Рин, whose turn it is not');
    await r.at('t-h2');
    await r.at('t-h1');
    await r.set({ kind: 'pass' });
    assert.equal(await r.whose(r.gm), 't-ogre');
    assert.equal(await r.news(), heard, 'no word of any of it');
    await r.at('t-rin');
    assert.equal(await r.whose(), 't-rin', 'one he sees is told as ever');
    await r.set({ kind: 'pass' });
    assert.equal(await r.whose(), 't-rin');
    assert.doesNotMatch(JSON.stringify(r.mio.events), /t-h[12]|jump|seen"/);
  } finally {
    await r.t.close();
  }
});

test('by hand past those he sees: none of them is told to have gone; from the collecting of initiative nobody goes', async () => {
  const r = await table('jump-on');
  try {
    await r.at('t-h2');
    assert.equal(await r.whose(), null);
    await r.set({ kind: 'back' });
    await r.set({ kind: 'back' });
    assert.equal(await r.whose(r.gm), 't-h1');
    assert.equal(await r.whose(), 't-ogre', '«Назад» over the place of the leap keeps what he saw too');
    await r.at('t-rin');
    await r.at('t-h2');
    assert.equal(await r.whose(), 't-rin');
  } finally {
    await r.t.close();
  }
});

test('the next round, «Назад» out of it, taking the step back, a restart', async () => {
  const r = await table('jump-round', ['t-grom', ...ORDER]);
  let s: Awaited<ReturnType<typeof r.open>> | null = null;
  try {
    await r.at('t-ogre');
    await r.at('t-h1');
    await r.set({ kind: 'next' });
    assert.equal(await r.whose(), 't-grom');
    await r.set({ kind: 'back' });
    assert.deepEqual([await r.whose(r.gm), await r.whose()], ['t-h1', 't-ogre'], 'the round was cut at a leap');
    await r.t.close();
    assert.equal(r.file().turn?.queue?.at, 't-h1');
    s = await r.open();
    assert.deepEqual([await s.whose(s.gm), await s.whose()], ['t-h1', 't-ogre']);
    await s.at('t-rin');
    await s.at('t-h2');
    await s.undo();
    assert.deepEqual([await s.whose(s.gm), await s.whose()], ['t-rin', 't-rin']);
    await s.set({ kind: 'pass' });
    await s.set({ kind: 'pass' });
    assert.equal(await s.whose(), 't-ogre', 'by the order again');
  } finally {
    await (s ?? r).t.close();
  }
});

test('the one he saw before the leap is hidden, or gone from the table: nobody goes, never the one before him', async () => {
  for (const how of ['hide', 'remove', 'leave'] as const) {
    const r = await table(`jump-${how}`);
    try {
      await r.at('t-ogre');
      await r.at('t-h1');
      if (how === 'hide') await r.ask('token:patch', { id: 't-ogre', hidden: true });
      else if (how === 'remove') await r.ask('token:remove', { ids: ['t-ogre'] });
      else await r.set({ kind: 'leave', token: 't-ogre' });
      assert.equal(await r.whose(), null, how);
      assert.equal(await r.whose(r.gm), 't-h1');
      await r.set({ kind: 'pass' });
      assert.equal(await r.whose(), null, how);
      await r.at('t-rin');
      assert.equal(await r.whose(), 't-rin', how);
    } finally {
      await r.t.close();
    }
  }
});

test('the hidden one the turn was given to is removed or shown', async () => {
  const r = await table('jump-target', ['t-rin', 't-h1', 't-h3', 't-ogre', 't-h2']);
  try {
    await r.at('t-ogre');
    await r.at('t-h1');
    await r.ask('token:remove', { ids: ['t-h1'] });
    assert.deepEqual([await r.whose(r.gm), await r.whose()], ['t-h3', 't-ogre']);
    await r.ask('token:patch', { id: 't-h3', hidden: false });
    assert.equal(await r.whose(), 't-h3');
  } finally {
    await r.t.close();
  }
});

test('the one before the leap is out of sight: met, he keeps the turn as he is remembered; never met, it stays with the one before him', () => {
  const chars = new Map([makeChar('rin', { kind: 'pc', owner: 'Мио', name: 'Рин' }), makeChar('ogre', { name: 'Огр' }), makeChar('goblin', { name: 'Гоблин' })].map((c) => [c.id, c]));
  const tokens = new Map([makeToken('t-rin', 'rin'), makeToken('t-h1', 'goblin', { hidden: true }), makeToken('t-ogre', 'ogre')].map((t) => [t.id, t]));
  const seen = (met: boolean) => {
    const w = {
      turn: { round: 1, queue: { at: 't-h1', list: ['t-rin', 't-h1', 't-ogre'].map((token) => ({ token, init: null })), jump: { to: 't-h1', seen: ['t-rin', 't-ogre'] } } },
      char: (id: string) => chars.get(id), token: (id: string) => tokens.get(id), tokensOf: (id: string) => [...tokens.values()].filter((t) => t.char === id),
      unseen: (_a: unknown, _p: unknown, key?: string) => key === 't:t-ogre',
      known: (_a: unknown, id: string) => (met && id === 't-ogre' ? ({ name: 'Огр' } as KnownFigure) : null),
    } as unknown as WorldRead;
    return viewTurn(w, { role: 'player', name: 'Мио', key: 'мио' });
  };
  assert.deepEqual([seen(true).queue?.at, seen(true).queue?.list.length], ['t-ogre', 2]);
  assert.deepEqual([seen(false).queue?.at, seen(false).queue?.list.length], ['t-rin', 1], 'nothing says there is somebody else');
});

test('initiative changed on the turn of a hidden one: the player is told nobody\'s turn who did not go', async () => {
  const order = ['t-rin', 't-ogre', 't-h1', 't-h2'];
  const r = await table('jump-init', order);
  try {
    // Рин goes, then by hand the first hidden one, and «Следующий» to the second: the ogre had no turn
    await r.at('t-rin');
    await r.at('t-h1');
    await r.set({ kind: 'pass' });
    assert.equal(r.file().turn?.queue?.at, 't-h2');
    assert.equal(await r.whose(), 't-rin');
    await r.set({ kind: 'init', token: 't-h1', init: 30 });
    assert.equal(await r.whose(), 't-rin');
    // the ogre moved above the one whose turn it is, and one more joins on top
    await r.set({ kind: 'init', token: 't-h2', init: 1 });
    await r.set({ kind: 'init', token: 't-ogre', init: 25 });
    assert.equal(await r.whose(), 't-rin');
    // he is over there with his number, and «Следующий» ends the round as the list says
    await r.set({ kind: 'pass' });
    assert.equal(r.file().turn?.round, 2);
  } finally {
    await r.t.close();
  }
});

test('initiative changed on the turn of a hidden one the walk came to: the ogre put above it is not taken to have gone', async () => {
  const r = await table('walk-init', ['t-rin', 't-h1', 't-ogre', 't-h2']);
  try {
    await r.at('t-rin');
    await r.set({ kind: 'pass' });
    assert.equal(await r.whose(), 't-rin');
    await r.set({ kind: 'init', token: 't-ogre', init: 19.5 });
    assert.equal(await r.whose(), 't-rin');
    // and one who has gone, put below, is not forgotten
    await r.set({ kind: 'init', token: 't-rin', init: 2 });
    assert.equal(await r.whose(), 't-rin');
  } finally {
    await r.t.close();
  }
});
