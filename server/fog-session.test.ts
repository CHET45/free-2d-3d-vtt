// The fog over real sockets: the GM's switch (never sent to a player), its status, «глазами» through the worker
// thread, a player's move that opens a room, «Сбросить туман», GM-only requests, and the memory file after a restart.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { defaultSettings } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Delta, FileProblem, FogEyes, FogStatus } from '../shared/protocol.ts';
import { encodeSight, stampBuild } from '../shared/sight/file.ts';
import { buildSolids } from '../shared/sight/solids.ts';
import { decodeFog } from './fog-store.ts';
import { twoRooms } from './fog-testkit.ts';
import { levelFit } from './map-fit.ts';
import { connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

function campaign() {
  const root = scratch('fog-session');
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, {
    settings: defaultSettings(),
    chars: [makeChar('ilya', { kind: 'pc', owner: 'Мио', name: 'Илья' }), makeChar('shade', { kind: 'npc', name: 'Тень' })],
    table: { scene: 'example', tokens: [makeToken('t-ilya', 'ilya', { p: [1, 0, 1] }), makeToken('t-shade', 'shade', { p: [6, 0, 4.5] })] },
    files: { 'sight/example.bin': encodeSight({ mesh: buildSolids([twoRooms()]).mesh, origin: [0, 0, 0], frames: [] }) },
  });
  return { root, campaignDir, stateDir: path.join(root, 'state') };
}

/** The first event of this name, among those after the first `from` received, whose payload passes `ok`. */
async function until<T>(c: TestClient, event: string, ok: (v: T) => boolean, ms = 15_000, from = 0): Promise<T> {
  const end = Date.now() + ms;
  // every pass reads the list, not what next() gives: of two events that arrive together next() sees only the first
  for (let seen = from; ;) {
    const got = c.all(event) as Array<[T]>;
    for (; seen < got.length; seen++) if (ok(got[seen][0])) return got[seen][0];
    const left = end - Date.now();
    if (left <= 0) assert.fail(`no ${event} as wanted`);
    await c.next(event, left);
  }
}

describe('the fog over the sockets', () => {
  test('the GM switches it on; players are told nothing; «глазами» follows a move; reset; memory on disk', async () => {
    const c = campaign();
    const t = await startTable({ ...c });
    let gm: TestClient | null = null, mio: TestClient | null = null;
    try {
      gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
      mio = await connectClient(t.url, { name: 'Мио', protocol: PROTOCOL });
      const status0 = (await until<FogStatus>(gm, 'fog:status', () => true));
      assert.equal(status0.on, false);
      assert.equal(status0.cells, 'off');
      assert.equal('fog' in mio.snapshot.table.campaign, false);

      // only the GM may look or switch
      assert.equal((await mio.request('fog:eyes', { char: 'ilya' })).ok, false);
      assert.equal((await mio.request('campaign:patch', { fog: true })).ok, false);

      const playerDelta = mio.next('delta');
      assert.deepEqual(await gm.request('campaign:patch', { fog: true }), { ok: true });
      const [d] = (await playerDelta) as [Delta];
      assert.deepEqual(d.campaign, mio.snapshot.table.campaign, 'a player gets the campaign as before, no fog in it');
      const ready = await until<FogStatus>(gm, 'fog:status', (s) => s.on && s.cells === 'ready');
      assert.ok(ready.count > 100);
      assert.deepEqual(ready.chars.map((x) => x.id), ['ilya']);
      assert.match(fs.readFileSync(path.join(c.campaignDir, 'settings.json'), 'utf8'), /"fog": true/);
      assert.equal(mio.all('fog:status').length, 0);

      assert.deepEqual(await gm.request('fog:eyes', { char: 'ilya' }), { ok: true });
      const first = await until<FogEyes>(gm, 'fog:eyes', (e) => e.char === 'ilya' && e.cellsId !== '' && e.visible.byteLength > 0);
      assert.ok(first.live.includes('t:t-ilya'));
      assert.ok(!first.live.includes('t:t-shade'));
      const dir = await gm.request('fog:dir', {});
      assert.ok(dir.ok && dir.count === ready.count && dir.centres.byteLength === dir.count * 12);

      // Ilya's player walks him to the doorway: the shade is seen
      await mio.request('token:move', { id: 't-ilya', p: [5, 0, 2.5], ry: 0, final: true });
      const seen = await until<FogEyes>(gm, 'fog:eyes', (e) => e.live.includes('t:t-shade'));
      assert.ok(seen.met.includes('t-shade'));
      await mio.request('token:move', { id: 't-ilya', p: [1, 0, 1], ry: 0, final: true });
      const ghost = await until<FogEyes>(gm, 'fog:eyes', (e) => e.ghosts.some((g) => g.key === 't:t-shade'));
      assert.ok(!ghost.live.includes('t:t-shade'));
      assert.equal(mio.all('fog:eyes').length, 0);

      // «Сбросить туман»: only what the server sends after it counts
      const before = gm.all('fog:eyes').length;
      assert.deepEqual(await gm.request('fog:reset', { char: 'ilya' }), { ok: true });
      const fresh = await until<FogEyes>(gm, 'fog:eyes', (e) => e.ghosts.length === 0 && !e.met.includes('t-shade')
        && new Uint8Array(e.explored as ArrayBuffer).some((b) => b !== 0), 15_000, before);
      assert.ok(fresh.live.includes('t:t-ilya'));
      assert.equal((await gm.request('fog:reset', { char: 'nobody' })).ok, false);
      // the NPC through its own eyes, while watched
      assert.deepEqual(await gm.request('fog:eyes', { char: 'shade' }), { ok: true });
      const npc = await until<FogEyes>(gm, 'fog:eyes', (e) => e.char === 'shade');
      assert.ok(npc.live.includes('t:t-shade'));
    } finally {
      gm?.close();
      mio?.close();
      await t.close();
    }
    const file = path.join(c.campaignDir, 'fog', 'example.bin');
    const memory = decodeFog(new Uint8Array(fs.readFileSync(file)));
    assert.ok(memory.chars.some((x) => x.id === 'ilya' && x.explored.length > 0));
    assert.ok(t.log.some((l) => /Туман войны, клеток обзора: \d+/.test(l)), t.log.join('\n'));

    // after a restart the fog is still on and Ilya's explored space is back
    const t2 = await startTable({ ...c });
    try {
      const gm2 = await connectClient(t2.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
      await until<FogStatus>(gm2, 'fog:status', (s) => s.on && s.cells === 'ready');
      await gm2.request('fog:eyes', { char: 'ilya' });
      const back = await until<FogEyes>(gm2, 'fog:eyes', (e) => e.cellsId !== '' && e.visible.byteLength > 0);
      const bits = new Uint8Array(back.explored as ArrayBuffer);
      let n = 0;
      for (const b of bits) for (let k = 0; k < 8; k++) if (b & (1 << k)) n++;
      assert.ok(n >= memory.chars.find((x) => x.id === 'ilya')!.explored.length);
      // off again: the settings file loses the member
      assert.deepEqual(await gm2.request('campaign:patch', { fog: false }), { ok: true });
      await until<FogStatus>(gm2, 'fog:status', (s) => !s.on);
      assert.doesNotMatch(fs.readFileSync(path.join(c.campaignDir, 'settings.json'), 'utf8'), /fog/);
      gm2.close();
    } finally {
      await t2.close();
    }
  });

  test('a memory that cannot be written stands among the files of the GM until it is written', async () => {
    const clock = fakeClock();
    const c = campaign();
    const t = await startTable({ ...c, clock: clock.now });
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    try {
      assert.ok((await gm.request('campaign:patch', { fog: true })).ok);
      await t.table.fog.settled();
      await t.table.fog.flush();
      // a folder in the place of the file takes no writes
      const at = path.join(c.campaignDir, 'fog', 'example.bin');
      fs.rmSync(at);
      fs.mkdirSync(at);
      const failing = () => (gm.all('problems').at(-1)?.[0] as FileProblem[] | undefined)?.find((p) => p.file === 'fog/example.bin');
      t.table.fog.flushSync();
      clock.advance(11_000);
      await t.table.fog.flush();
      await gm.sync();
      assert.equal(failing()?.pending, true);
      fs.rmdirSync(at);
      await t.table.fog.flush();
      await gm.sync();
      assert.equal(failing(), undefined);
      assert.ok(fs.statSync(at).isFile());
    } finally {
      gm.close();
      await t.close();
    }
  });

  test('a level of another size begins its fog anew, with the fog on and off', async () => {
    const c = campaign();
    const file = path.join(c.campaignDir, 'fog', 'example.bin');
    const explored = (): number => decodeFog(new Uint8Array(fs.readFileSync(file))).chars.reduce((n, x) => n + x.explored.length + x.met.length, 0);
    const box = { min: [0, 0, 0] as [number, number, number], max: [10, 3, 10] as [number, number, number] };
    const twice = levelFit({ scale: 1, turn: 0, box, doors: [] }, { scale: 2, turn: 0, box, doors: [] })!;
    const sight = path.join(c.campaignDir, 'sight', 'example.bin');
    fs.writeFileSync(sight, stampBuild(new Uint8Array(fs.readFileSync(sight)), '1111111111111111'));
    let served = '1111111111111111';
    const t = await startTable({ ...c, sightBuild: async () => served });
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    try {
      assert.ok((await gm.request('campaign:patch', { fog: true })).ok);
      await t.table.fog.settled();
      await t.table.fog.flush();
      assert.ok(explored() > 100);
      // the level as it is now is another build: what the table holds of the old one shows nothing
      served = 'ffffffffffffffff';
      await t.table.fitMap(twice);
      assert.equal(t.table.sight.current(), null);
      assert.equal(explored(), 0);

      served = '1111111111111111';
      await t.table.sight.look();
      await t.table.fog.settled();
      await t.table.fog.flush();
      assert.ok((await gm.request('campaign:patch', { fog: false })).ok);
      await t.table.fog.flush();
      assert.ok(explored() > 0);
      await t.table.fitMap(twice);
      assert.equal(explored(), 0);
    } finally {
      gm.close();
      await t.close();
    }
  });

  test('a level keeps its size while the fog cannot forget: what was explored in the old one opens nothing in the new', async () => {
    const c = campaign();
    const at = path.join(c.campaignDir, 'fog', 'example.bin');
    const box = { min: [0, 0, 0] as [number, number, number], max: [10, 3, 10] as [number, number, number] };
    const twice = levelFit({ scale: 1, turn: 0, box, doors: [] }, { scale: 2, turn: 0, box, doors: [] })!;
    const t = await startTable(c);
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    try {
      assert.ok((await gm.request('campaign:patch', { fog: true })).ok);
      await t.table.fog.settled();
      await t.table.fog.flush();
      const places = (): unknown => {
        t.table.flushSync();
        return JSON.parse(fs.readFileSync(path.join(c.campaignDir, 'tables', 'example.json'), 'utf8')).tokens.map((x: { p: unknown }) => x.p);
      };
      for (const fog of [true, false]) {
        assert.ok((await gm.request('campaign:patch', { fog })).ok);
        // no write is on its way: one that ends between the two lines below puts the file back
        await t.table.fog.settled();
        await t.table.fog.flush();
        // a folder in the place of the file takes no writes
        fs.rmSync(at, { recursive: true, force: true });
        fs.mkdirSync(at);
        await assert.rejects(t.table.fitMap(twice), /память тумана/);
        fs.rmdirSync(at);
        assert.deepEqual(places(), [[1, 0, 1], [6, 0, 4.5]], `fog ${fog}: nobody has moved`);
        await t.table.fog.flush();
      }
      await t.table.fitMap(twice);
      assert.deepEqual(places(), [[2, 0, 2], [12, 0, 9]]);
    } finally {
      gm.close();
      await t.close();
    }
  });
});
