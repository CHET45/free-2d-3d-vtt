// «Пауза стола» over real sockets: what a player may not do till the GM goes on, what stays free, a figurine in hand,
// a restart and the move to another scene.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Requests, TokenMove } from '../shared/protocol.ts';
import { printTable } from '../shared/stable-json.ts';
import { HELD_BY_PAUSE, REQUEST_SPEC } from './request-spec.ts';
import { connectClient, fakeClock, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient, TestTable } from './testkit.ts';

after(removeScratch);

async function room(root = scratch('pause')) {
  const campaignDir = path.join(root, 'campaign');
  if (!fs.existsSync(campaignDir)) {
    writeCampaign(campaignDir, {
      chars: [
        makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['strike'] }),
        makeChar('oni', { name: 'Они', abilities: ['strike'] }),
      ],
      abilities: [makeAbility('strike')],
      files: { 'tables/example.json': printTable({ scene: 'example', tokens: [makeToken('t-rin', 'rin'), makeToken('t-oni', 'oni', { p: [0, 0, 4] })] }) },
    });
  }
  const clock = fakeClock();
  const t: TestTable = await startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now });
  const clients: TestClient[] = [];
  const join = async (c: Promise<TestClient>) => {
    clients.push(await c);
    return clients.at(-1)!;
  };
  return {
    t, root, clock,
    gm: () => join(connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE })),
    player: (name: string) => join(connectClient(t.url, { role: 'player', name, protocol: PROTOCOL })),
    async ask<E extends keyof Requests>(c: TestClient, event: E, req: unknown): Promise<string> {
      clock.advance(2_000);
      const ack = await c.request(event, req as Requests[E]['req']);
      return ack.ok ? 'ok' : ack.code;
    },
    async pause(gm: TestClient, on: boolean) {
      gm.emit('settings', { paused: on });
      await gm.sync();
    },
    async done() {
      for (const c of clients) c.close();
      await t.close();
    },
  };
}
const spot = (c: TestClient) => (c.all('token:move').map(([m]) => m as TokenMove).at(-1))?.p;

describe('the table on pause', () => {
  test('a player waits with his figurine, casts and doors; rolls, the sheet and the log stay free', async () => {
    const r = await room();
    try {
      const gm = await r.gm(), mio = await r.player('Мио');
      await r.pause(gm, true);
      await mio.sync();
      assert.equal((mio.all('settings').at(-1)![0] as { paused?: boolean }).paused, true);
      r.clock.advance(2_000);
      const refused = await mio.request('token:move', { id: 't-rin', p: [3, 0, 0], ry: 0, final: true });
      assert.deepEqual(refused, { ok: false, code: 'paused', msg: 'Стол на паузе: ходить, применять способности и открывать двери пока нельзя' });
      // the page that moved it puts it back
      assert.deepEqual(spot(mio), [0, 0, 0]);
      const aim = { point: null, targets: ['t-oni'], facing: null };
      for (const [event, req] of [
        ['token:remove', { ids: ['t-rin'] }], ['token:add', { char: 'rin', at: [[1, 0, 1]] }], ['cast', { ability: 'strike', caster: 't-rin', aim }],
        ['door:set', { id: 'd1', open: true }], ['stairs:go', { token: 't-rin', place: 'up' }], ['turn:set', { op: { kind: 'done', round: 1, at: 't-rin' } }],
        ['object:set', { op: { kind: 'remove', ids: ['x1'] } }], ['token:patch', { id: 't-rin', height: 30 }],
      ] as const) assert.equal(await r.ask(mio, event, req), 'paused', event);
      assert.equal(await r.ask(mio, 'char:patch', { id: 'rin', set: { vitals: { hp: 5 } } }), 'ok');
      assert.equal(await r.ask(mio, 'roll', { formula: 'd20', label: '', vis: 'all' }), 'ok');
      assert.equal(await r.ask(mio, 'say', { text: 'Ждём', to: 'all' }), 'ok');
      // the GM plays on
      assert.equal(await r.ask(gm, 'token:move', { id: 't-rin', p: [2, 0, 0], ry: 0, final: true }), 'ok');
      await r.pause(gm, false);
      assert.equal(await r.ask(mio, 'token:move', { id: 't-rin', p: [3, 0, 0], ry: 0, final: true }), 'ok');
    } finally {
      await r.done();
    }
  });

  test('a figurine in a player\'s hand goes back where it was taken, one in the GM\'s stays in it', async () => {
    const r = await room();
    try {
      const gm = await r.gm(), mio = await r.player('Мио'), other = await r.player('Катя');
      mio.emit('token:move', { id: 't-rin', p: [2, 0, 0], ry: 0, final: false });
      await mio.sync();
      gm.emit('token:move', { id: 't-oni', p: [1, 0, 4], ry: 0, final: false });
      await gm.sync();
      await other.sync();
      assert.deepEqual(other.all('token:move').map(([m]) => (m as TokenMove).p[0]).sort(), [1, 2]);
      await r.pause(gm, true);
      for (const c of [gm, mio, other]) {
        await c.sync();
        assert.deepEqual([(c.all('token:move').at(-1)![0] as TokenMove).id, spot(c)], ['t-rin', [0, 0, 0]]);
      }
      // a frame that was on its way moves nothing
      mio.emit('token:move', { id: 't-rin', p: [4, 0, 0], ry: 0, final: false });
      await mio.sync();
      const late = await r.player('Катя');
      assert.deepEqual(Object.fromEntries(late.snapshot.table.tokens.map((t) => [t.id, t.p[0]])), { 't-oni': 1, 't-rin': 0 });
    } finally {
      await r.done();
    }
  });

  test('a figurine led by a player whose character is given to another goes back where it was taken', async () => {
    const r = await room();
    try {
      const gm = await r.gm(), mio = await r.player('Мио');
      mio.emit('token:move', { id: 't-rin', p: [2, 0, 0], ry: 0, final: false });
      await mio.sync();
      assert.equal(await r.ask(gm, 'char:patch', { id: 'rin', set: { subtitle: 'Устала' } }), 'ok');
      await gm.sync();
      assert.deepEqual(spot(gm), [2, 0, 0], 'another change of the sheet takes nothing out of a hand');
      assert.equal(await r.ask(gm, 'char:patch', { id: 'rin', set: { owner: 'Катя' } }), 'ok');
      await gm.sync();
      assert.deepEqual(spot(gm), [0, 0, 0]);
    } finally {
      await r.done();
    }
  });

  test('it outlives a restart, and ends when the table moves to another scene', async () => {
    const r = await room();
    await r.pause(await r.gm(), true);
    await r.done();
    const again = await room(r.root);
    assert.equal((await again.player('Мио')).snapshot.settings.paused, true);
    again.t.table.leaving('Другая сцена');
    await again.done();
    const later = await room(r.root);
    try {
      assert.notEqual((await later.player('Мио')).snapshot.settings.paused, true);
    } finally {
      await later.done();
    }
  });

  test('a return to the start of the session keeps the pause as it is', async () => {
    const r = await room();
    try {
      const gm = await r.gm();
      assert.equal(await r.ask(gm, 'session:control', { action: 'start', rev: gm.snapshot.playSession!.rev }), 'ok');
      await r.pause(gm, true);
      const rev = (gm.all('session:state').at(-1)![0] as { rev: number }).rev;
      assert.equal(await r.ask(gm, 'session:control', { action: 'reset', rev }), 'ok');
      assert.equal((await r.player('Мио')).snapshot.settings.paused, true);
    } finally {
      await r.done();
    }
  });

  test('nothing only the GM may ask is on the list', () => {
    for (const event of HELD_BY_PAUSE) assert.ok(REQUEST_SPEC[event].roles.includes('player'), event);
  });
});
