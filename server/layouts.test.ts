// «Прежняя расстановка»: the figurines and things of a copy go back on the table of a running server, for every page.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Snapshot } from '../shared/protocol.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { crate } from './objects-testkit.ts';
import { connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';

after(removeScratch);

const MIN = 60_000;

test('an earlier arrangement comes back for everybody, and what it replaced can come back too', async () => {
  const root = scratch('layouts');
  const dir = path.join(root, 'campaign');
  const clock = fakeClock();
  const rin = makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [] } });
  writeCampaign(dir, { chars: [rin], table: { scene: 'example', tokens: [makeToken('t-rin', 'rin', { p: [0, 0, 0] })] } });
  const t = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), clock: clock.now });
  const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
  try {
    const move = async (x: number) => assert.ok((await gm.request('token:move', { id: 't-rin', p: [x, 0, 0], final: true })).ok);
    // a move is written a little later than it is answered, and only a write makes a copy
    const onDisk = async (x: number) => {
      const file = path.join(dir, 'tables', 'example.json');
      for (let i = 0; i < 200; i++) {
        if (JSON.parse(readFileSync(file, 'utf8')).tokens[0].p[0] === x) return;
        await sleep(25);
      }
      assert.fail(`the move to ${x} was never written`);
    };
    const at = async () => {
      await mio.sync();
      const s = mio.all('snapshot').at(-1)![0] as Snapshot;
      return { x: s.table.tokens.find((k) => k.id === 't-rin')?.p[0], things: s.table.env?.objects.length ?? 0 };
    };
    const added = await gm.request('object:set', { op: { kind: 'add', items: [crate('Ящик', { p: [2, 0, 2], solid: false })] } });
    assert.ok(added.ok);
    for (const x of [3, 6]) {
      clock.advance(20 * MIN);
      await move(x);
      await onDisk(x);
    }
    clock.advance(20 * MIN);
    assert.ok((await gm.request('object:set', { op: { kind: 'remove', ids: [added.ids[0]] } })).ok);
    assert.ok((await gm.request('char:patch', { id: 'rin', set: { vitals: { hp: 4 } } })).ok);

    const list = await t.table.layouts.list();
    assert.ok(list.length >= 2, JSON.stringify(list));
    assert.deepEqual(list.map((v) => v.at), [...list.map((v) => v.at)].sort((a, b) => b - a), 'newest first');
    assert.equal(await t.table.layouts.restore(1), false, 'no such moment');
    const oldest = list.filter((v) => v.things === 1).at(-1);
    assert.ok(oldest);
    clock.advance(20 * MIN);
    assert.equal(await t.table.layouts.restore(oldest.at), true);
    assert.ok(!(await t.table.layouts.list()).some((v) => v.at === oldest.at), 'what stands on the table is not offered');
    const back = await at();
    assert.equal(back.things, 1);
    assert.ok(back.x! < 6, String(back.x));
    const hp = (mio.all('snapshot').at(-1)![0] as Snapshot).table.chars.find((c) => c.id === 'rin');
    assert.equal(hp && 'vitals' in hp && hp.vitals?.hp, 4, 'the sheet of a player stays as it is');

    clock.advance(MIN * 2);
    const undone = (await t.table.layouts.list())[0];
    assert.deepEqual([undone.figurines, undone.things], [1, 0], 'what stood there is the newest of the list');
    assert.equal(await t.table.layouts.restore(undone.at), true);
    assert.deepEqual(await at(), { x: 6, things: 0 });
  } finally {
    gm.close();
    mio.close();
    await t.close();
  }
});

test('after the map got another size, only what stood on it since is offered, and the start of the session goes along', async () => {
  const root = scratch('layouts-fit');
  const dir = path.join(root, 'campaign');
  const clock = fakeClock();
  writeCampaign(dir, { chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио' })], table: { scene: 'example', tokens: [makeToken('t-rin', 'rin', { p: [1, 0, 1] })] } });
  const t = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), clock: clock.now });
  const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  try {
    const x = async () => {
      await gm.sync();
      return (gm.all('snapshot').at(-1)![0] as Snapshot).table.tokens[0].p[0];
    };
    const started = await gm.request('session:control', { action: 'start', rev: t.table.playSession.status().rev });
    assert.ok(started.ok, JSON.stringify(started));
    for (const to of [2, 3, 4]) {
      clock.advance(20 * MIN);
      assert.ok((await gm.request('token:move', { id: 't-rin', p: [to, 0, 1], final: true })).ok);
      await t.table.layouts.list();
      await sleep(400);
    }
    assert.ok((await t.table.layouts.list()).length > 0);
    clock.advance(20 * MIN);
    await t.table.fitMap(2, 1);
    assert.deepEqual(await t.table.layouts.list(), [], 'the earlier ones stand by the old size');
    clock.advance(20 * MIN);
    assert.ok((await gm.request('token:move', { id: 't-rin', p: [1, 0, 1], final: true })).ok);
    const [fit] = await t.table.layouts.list();
    assert.equal(await t.table.layouts.restore(fit.at), true);
    assert.equal(await x(), 8, 'the table as it was carried along');
    const reset = await gm.request('session:control', { action: 'reset', rev: t.table.playSession.status().rev });
    assert.ok(reset.ok, JSON.stringify(reset));
    assert.equal(await x(), 2, 'the start of the session, on the new map');
  } finally {
    gm.close();
    await t.close();
  }
});
