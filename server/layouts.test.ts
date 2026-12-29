// «Прежняя расстановка»: the figurines and things of a copy go back on the table of a running server, for every page.

import assert from 'node:assert/strict';
import { readFileSync, utimesSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Snapshot } from '../shared/protocol.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { printTable } from '../shared/stable-json.ts';
import { stretch } from './map-fit.ts';
import { crate } from './objects-testkit.ts';
import { openBackups } from './store/backups.ts';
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

test('a return while the table is played: every request is answered, and no page or file is left with half of it', async () => {
  const root = scratch('layouts-busy');
  const dir = path.join(root, 'campaign');
  const clock = fakeClock();
  const rin = makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [] } });
  writeCampaign(dir, { chars: [rin], table: { scene: 'example', tokens: [makeToken('t-rin', 'rin', { p: [0, 0, 0] })] } });
  const t = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), clock: clock.now });
  const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
  const file = (folder: string) => {
    try {
      return JSON.parse(readFileSync(path.join(dir, folder, 'example.json'), 'utf8'));
    } catch {
      return null;
    }
  };
  const written = async (what: string, ok: () => boolean) => {
    for (let i = 0; i < 200; i++) {
      if (ok()) return;
      await sleep(25);
    }
    assert.fail(`never written: ${what}`);
  };
  /** What a page that comes now reads, and what lies on the disk. */
  const everywhere = async () => {
    const later = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    const s = later.snapshot.table;
    later.close();
    const seen = { x: s.tokens.map((k) => k.p[0]), things: (s.env?.objects ?? []).map((o) => ('name' in o ? String(o.name) : o.id)).sort() };
    await written(JSON.stringify(seen), () => file('tables')?.tokens[0].p[0] === seen.x[0]
      && JSON.stringify((file('objects')?.objects ?? []).map((o: { name: string }) => o.name).sort()) === JSON.stringify(seen.things));
    return seen;
  };
  try {
    // two arrangements that differ in both files: at 3 with one crate, at 6 with two
    const stood: number[] = [];
    for (const [x, name] of [[3, 'Первый'], [6, 'Второй'], [9, 'Третий']] as const) {
      clock.advance(20 * MIN);
      assert.ok((await gm.request('token:move', { id: 't-rin', p: [x, 0, 0], final: true })).ok);
      assert.ok((await gm.request('object:set', { op: { kind: 'add', items: [crate(name, { p: [x, 0, 2], solid: false })] } })).ok);
      await everywhere();
      stood.push(x);
    }
    const list = await t.table.layouts.list();
    const [two, one] = [list.find((v) => v.things === 2), list.find((v) => v.things === 1)];
    assert.ok(two && one, JSON.stringify(list));

    // a figurine is dragged, a thing put, a sheet changed, all while the copies are read and written
    clock.advance(20 * MIN);
    const back = t.table.layouts.restore(two.at);
    const busy = Array.from({ length: 12 }, (_, i) => [
      mio.request('token:move', { id: 't-rin', p: [20 + i, 0, 0], final: true }),
      gm.request('object:set', { op: { kind: 'add', items: [crate(`Новый ${i}`, { p: [i, 0, 8], solid: false })] } }),
      gm.request('char:patch', { id: 'rin', set: { vitals: { hp: 9 - (i % 3) } } }),
    ]).flat();
    assert.equal(await back, true);
    // refused only as sent to the table before the return
    for (const r of await Promise.all(busy)) assert.ok(r.ok || r.code === 'stale', JSON.stringify(r));
    const after = await everywhere();
    assert.equal(after.x.length, 1);
    assert.ok(after.x[0] === 6 || after.x[0] >= 20, `one place, of the return or of a move after it: ${after.x}`);
    assert.deepEqual(after.things.filter((n) => !n.startsWith('Новый')), ['Второй', 'Первый'], 'the things of that moment, none of the later');
    assert.equal(new Set(after.things).size, after.things.length);

    // two returns at once, as of a GM with two pages: one after another, the last stands whole
    clock.advance(20 * MIN);
    const both = await Promise.all([t.table.layouts.restore(two.at), t.table.layouts.restore(one.at)]);
    assert.equal(both[1], true);
    assert.deepEqual(await everywhere(), { x: [3], things: ['Первый'] });
    // and it goes on, once the page has the table that came back: a move from the one before it is refused
    await mio.sync();
    const on = await mio.request('token:move', { id: 't-rin', p: [4, 0, 0], final: true });
    assert.ok(on.ok, JSON.stringify(on));
    assert.deepEqual((await everywhere()).x, [4]);
    assert.ok((await t.table.layouts.list()).length > 0);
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
    await t.table.fitMap(stretch(2, 1));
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

test('a last state the server could not write when it stopped is among the versions, by its moment', async () => {
  const root = scratch('layouts-unsaved');
  const dir = path.join(root, 'campaign');
  const clock = fakeClock();
  const rin = makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио' });
  const placed = (x: number) => ({ scene: 'example', tokens: [makeToken('t-rin', 'rin', { p: [x, 0, 0] })] });
  const at = Math.floor((clock.now() - 20 * MIN) / 1000) * 1000;
  openBackups(path.join(dir, 'backups'), () => at).keepSync('tables', 'example', Buffer.from(printTable(placed(5))), 'pending');
  writeCampaign(dir, { chars: [rin], table: placed(1) });
  const old = new Date(at - MIN);
  utimesSync(path.join(dir, 'tables', 'example.json'), old, old);
  const t = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), clock: clock.now });
  const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  try {
    const p = gm.snapshot.problems.find((x) => x.file === 'tables/example.json');
    assert.match(p?.issues[0].msg ?? '', /несохранённые правки/);
    assert.ok((await t.table.layouts.list()).some((v) => v.at === at));
    assert.equal(await t.table.layouts.restore(at), true);
    await gm.sync();
    const now = gm.all('snapshot').at(-1)![0] as Snapshot;
    assert.equal(now.table.tokens.find((k) => k.id === 't-rin')?.p[0], 5);
  } finally {
    gm.close();
    await t.close();
  }
});
