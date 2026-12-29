// The fog over real sockets: the GM's switch (never sent to a player), its status, «глазами» through the worker
// thread, a player's move that opens a room, «Сбросить туман», GM-only requests, and the memory file after a restart.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { defaultSettings } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Delta, FileProblem, FogEyes, FogStatus, PlaySessionStatus } from '../shared/protocol.ts';
import { decodeIds } from '../shared/sight/codec.ts';
import { encodeSight, stampBuild } from '../shared/sight/file.ts';
import { buildSolids } from '../shared/sight/solids.ts';
import { sceneKit } from '../shared/sight/testkit.ts';
import { cellsIdOf } from './fog.ts';
import { decodeFog, encodeFog, packDeflated } from './fog-store.ts';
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

  test('«Вернуть к началу» brings back what was explored and seen then; from a start without it only what was seen since goes', async () => {
    const c = campaign();
    const t = await startTable({ ...c });
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    const mio = await connectClient(t.url, { name: 'Мио', protocol: PROTOCOL });
    const walk = (p: [number, number, number]) => mio.request('token:move', { id: 't-ilya', p, ry: 0, final: true });
    /** What Ilya knows once the cells have answered for where he stands. */
    const knows = async () => {
      await t.table.fog.settled();
      const e = t.table.fog.eyes('ilya')!;
      return { explored: [...new Uint8Array(e.explored)], met: e.met, live: e.live, ghosts: e.ghosts.map((g) => g.key) };
    };
    const control = async (action: 'start' | 'reset') => {
      assert.equal((await gm.request('session:control', { action, rev: t.table.playSession.status().rev })).ok, true);
      // a step he makes before the new state has come to him is of the old one, and refused
      await mio.sync();
    };
    const onPage = async () => {
      const page = await connectClient(t.url, { name: 'Мио', protocol: PROTOCOL });
      page.close();
      return page.snapshot.table.tokens.map((x) => x.id).sort();
    };
    try {
      await gm.request('campaign:patch', { fog: true });
      await until<FogStatus>(gm, 'fog:status', (s) => s.on && s.cells === 'ready');
      // before the session he looks into the other room and walks back
      await walk([4, 0, 2.5]);
      await walk([1, 0, 1]);
      const was = await knows();
      const page = await onPage();
      await control('start');
      assert.equal(t.table.playSession.status().fogStays, undefined);

      const later = async () => {
        await walk([5, 0, 2.5]);
        await gm.request('token:move', { id: 't-shade', p: [9, 0, 0.5], ry: 0, final: true });
        const r = await gm.request('token:add', { char: 'shade', at: [[8, 0, 4.8]] });
        const rat = r.ok ? r.ids[0] : '';
        await walk([1, 0, 1]);
        const now = await knows();
        assert.ok(now.ghosts.includes(`t:${rat}`));
        assert.ok(now.explored.some((b, i) => b !== was.explored[i]));
        return { rat, now };
      };
      const first = await later();
      await control('reset');
      assert.deepEqual(await knows(), was);
      // the copy beside the one of the table has what that return took
      const dir = path.join(c.campaignDir, '.runtime', 'play-sessions');
      const copy = decodeFog(new Uint8Array(fs.readFileSync(path.join(dir, fs.readdirSync(dir).find((x) => x.endsWith('.fog.bin'))!))));
      assert.ok(copy.chars.find((x) => x.id === 'ilya')!.ghosts.some((g) => g.key === `t:${first.rat}`));
      assert.deepEqual(await onPage(), page);

      // the start as an earlier version kept it: without the memory of the fog
      await control('start');
      const { rat, now } = await later();
      fs.rmSync(path.join(dir, fs.readdirSync(dir).find((x) => x.startsWith('example.fog-'))!));
      await control('reset');
      const after = await knows();
      assert.deepEqual(after.explored, now.explored, 'where he has been stays');
      assert.deepEqual(after.ghosts, []);
      assert.ok(!(await onPage()).includes(rat));
    } finally {
      gm.close();
      mio.close();
      await t.close();
    }
  });

  test('a server that falls right after a return, or in the middle of it, leaves nobody knowing what has not been', async () => {
    const c = campaign();
    const t = await startTable({ ...c });
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    const mio = await connectClient(t.url, { name: 'Мио', protocol: PROTOCOL });
    const walk = (p: [number, number, number]) => mio.request('token:move', { id: 't-ilya', p, ry: 0, final: true });
    const control = async (action: 'start' | 'reset') => {
      assert.equal((await gm.request('session:control', { action, rev: t.table.playSession.status().rev })).ok, true);
      await mio.sync();
    };
    const known = (x: typeof t.table) => {
      const e = x.fog.eyes('ilya')!;
      return { explored: [...new Uint8Array(e.explored)], ghosts: e.ghosts.map((g) => g.key) };
    };
    /** The folder as the server leaves it that falls now. */
    const falls: string[] = [];
    const fall = () => {
      falls.push(path.join(c.root, `fall-${falls.length}`));
      fs.cpSync(c.campaignDir, path.join(falls.at(-1)!, 'campaign'), { recursive: true });
      // the lock names the server that lives on in this test
      fs.rmSync(path.join(falls.at(-1)!, 'campaign', '.runtime', 'server.lock'), { force: true });
    };
    const state = path.join(c.campaignDir, '.runtime', 'play-sessions', 'example.json');
    try {
      await gm.request('campaign:patch', { fog: true });
      await until<FogStatus>(gm, 'fog:status', (s) => s.on && s.cells === 'ready');
      await t.table.fog.settled();
      const was = known(t.table);
      await control('start');
      const r = await gm.request('token:add', { char: 'shade', at: [[8, 0, 4.8]] });
      const rat = r.ok ? r.ids[0] : '';
      const play = async () => {
        await walk([5, 0, 2.5]);
        await walk([1, 0, 1]);
        await t.table.fog.settled();
      };
      await play();
      assert.ok(known(t.table).ghosts.includes(`t:${rat}`));
      await control('reset');
      fall();
      await new Promise((done) => setTimeout(done, 60));
      fall();
      await new Promise((done) => setTimeout(done, 440));
      fall();
      // the disk takes the table and not the fog: a folder stands in the place of its file
      await play();
      await t.table.fog.flush();
      const marked = () => JSON.parse(fs.readFileSync(state, 'utf8')).returning;
      const bin = (dir: string) => path.join(dir, 'fog', 'example.bin');
      const free = (dir: string) => {
        fs.rmdirSync(bin(dir));
        fs.renameSync(`${bin(dir)}.old`, bin(dir));
      };
      fs.renameSync(bin(c.campaignDir), `${bin(c.campaignDir)}.old`);
      fs.mkdirSync(bin(c.campaignDir));
      const refused = await gm.request('session:control', { action: 'reset', rev: t.table.playSession.status().rev });
      assert.match(refused.ok ? '' : refused.msg ?? '', /записано на диск не всё/);
      // a move sent before his page knows of the return is of the session that is gone, and is refused
      await mio.sync();
      assert.deepEqual(known(t.table), was);
      assert.equal(marked(), true);
      // the game goes on while the disk refuses, first without a session and then with a new one
      const scene = path.join(c.campaignDir, 'tables', 'example.json');
      /** The figurine goes there, the character has seen it and the step is on the disk. */
      const goes = async (p: [number, number, number]) => {
        const before = known(t.table);
        assert.equal((await walk(p)).ok, true);
        const there = () => JSON.stringify(JSON.parse(fs.readFileSync(scene, 'utf8'))).includes(`"p":${JSON.stringify(p)}`);
        for (const end = performance.now() + 15_000; performance.now() < end && !(there() && !isDeepStrictEqual(known(t.table), before));) await new Promise((done) => setTimeout(done, 20));
        assert.ok(there(), 'the step is on the disk');
        assert.notDeepEqual(known(t.table), before);
        await t.table.fog.settled();
      };
      await goes([5, 0, 2.5]);
      fall();
      await control('start');
      const anew = known(t.table);
      assert.notDeepEqual(anew, was);
      await goes([8, 0, 3]);
      fall();
      for (const root of falls.slice(-2)) free(path.join(root, 'campaign'));
      free(c.campaignDir);
      for (const until = performance.now() + 15_000; marked() !== undefined && performance.now() < until;) await new Promise((done) => setTimeout(done, 50));
      assert.equal(marked(), undefined, 'the mark goes once the disk has it');
      const [played, begun] = falls.slice(-2);
      const starts = [
        ...falls.slice(0, -2).map((root) => ({ root, told: false, knew: was, at: [1, 0, 1] })),
        // it starts with no GM there, then he comes, and once more after he has heard it
        { root: played, told: true, knew: was, at: [5, 0, 2.5] },
        { root: played, told: false, knew: was, at: [5, 0, 2.5] },
        { root: begun, told: true, knew: anew, at: [8, 0, 3] },
      ];
      const alone = await startTable({ campaignDir: path.join(played, 'campaign'), stateDir: path.join(played, 'state') });
      await alone.table.fog.settled();
      await alone.close();
      for (const [i, { root, told, knew, at }] of starts.entries()) {
        const t2 = await startTable({ campaignDir: path.join(root, 'campaign'), stateDir: path.join(root, 'state') });
        const gm2 = await connectClient(t2.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
        try {
          await until<FogStatus>(gm2, 'fog:status', (s) => s.on && s.cells === 'ready');
          await t2.table.fog.settled();
          // and what is seen from where the figurine stands now
          const explored = [...knew.explored];
          for (const cell of decodeIds(new Uint8Array(t2.table.fog.eyes('ilya')!.visible))) explored[cell >> 3] |= 1 << (cell & 7);
          assert.deepEqual(known(t2.table), { ...knew, explored }, `the start ${i}`);
          await gm2.sync();
          const said = (gm2.all('notice') as Array<[{ text: string }]>).map(([n]) => n.text).filter((x) => x.includes('«Вернуть к началу»'));
          assert.equal(said.length, told ? 1 : 0, `the start ${i}: ${said.join()}`);
          // what was played after the return stays, and nothing advises to return it away
          for (const x of said) assert.match(x, /Сам возврат был закончен.*Проверьте фигурки, хиты и журнал\.$/);
          assert.deepEqual(gm2.snapshot.table.tokens.find((x) => x.id === 't-ilya')?.p, at);
        } finally {
          gm2.close();
          await t2.close();
        }
      }
    } finally {
      gm.close();
      mio.close();
      await t.close();
    }
  });

  test('the GM hears that a return would leave the fog as it is as soon as he switches it on', async () => {
    const c = campaign();
    const t = await startTable({ ...c });
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    try {
      assert.equal((await gm.request('session:control', { action: 'start', rev: t.table.playSession.status().rev })).ok, true);
      const box = { min: [0, 0, 0] as [number, number, number], max: [10, 3, 10] as [number, number, number] };
      // with the fog off too the start goes with what it would open with
      const dir = path.join(c.campaignDir, '.runtime', 'play-sessions');
      const name = fs.readdirSync(dir).find((x) => x.startsWith('example.fog-'))!;
      assert.deepEqual(decodeFog(new Uint8Array(fs.readFileSync(path.join(dir, name)))).chars, []);
      await t.table.fitMap(levelFit({ scale: 1, turn: 0, box, doors: [] }, { scale: 2, turn: 0, box, doors: [] })!);
      const from = gm.all('session:state').length;
      await gm.request('campaign:patch', { fog: true });
      assert.equal((await until<PlaySessionStatus>(gm, 'session:state', () => true, 15_000, from)).fogStays, true);
    } finally {
      gm.close();
      await t.close();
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

  test('after an update that makes the walls otherwise the characters have been where they had been', async () => {
    const c = campaign();
    /** Low walls of blocks in both rooms; as an older version had them each face was a piece of its own. */
    const kit = sceneKit();
    for (const x of [2, 7]) for (let i = 0; i < 8; i++) kit.box([x, 0, i * 0.5], [x + 0.2, 0.8, i * 0.5 + 0.5]);
    const blocks = kit.triangles();
    const faces = Array.from({ length: blocks.length / 9 }, (_, i) => blocks.slice(i * 9, i * 9 + 9));
    const bytes = (parts: Float32Array[], build: string): Uint8Array =>
      stampBuild(encodeSight({ mesh: buildSolids([twoRooms(), ...parts]).mesh, origin: [0, 0, 0], frames: [] }), build);
    const [before, now] = ['1111111111111111', '2222222222222222'];
    fs.writeFileSync(path.join(c.campaignDir, 'sight', 'example.bin'), bytes(faces, before));
    const carried = async (build: string, put?: Uint8Array): Promise<{ kept: number; dropped: number }> => {
      const t = await startTable({ ...c, sightBuild: async () => build });
      const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
      try {
        await gm.request('campaign:patch', { fog: true });
        if (put !== undefined) {
          assert.equal(t.table.sight.current(), null);
          assert.equal((await gm.request('sight:put', { data: put, build })).ok, true);
        }
        await until<FogStatus>(gm, 'fog:status', (s) => s.on && s.cells === 'ready');
        await t.table.fog.settled();
        const said = (re: RegExp): number => Number(t.log.map((l) => re.exec(l)?.[1]).filter((n) => n !== undefined).at(-1) ?? 0);
        return { kept: said(/перенесено, клеток: (\d+)/), dropped: said(/заново, (\d+) разведанных/) };
      } finally {
        gm.close();
        await t.close();
      }
    };
    await carried(before);
    const { kept, dropped } = await carried(now, bytes([blocks], now));
    assert.ok(kept > 100 && dropped <= kept / 100, `${kept} kept, ${dropped} dropped`);
  });

  test('what 0.2.0 kept of the explored space is taken as its rules had it', async () => {
    // the first ids did not name the rules
    assert.equal(cellsIdOf('abc', [], 1), createHash('sha1').update('abc|0.5|[]').digest('hex').slice(0, 16));
    const c = campaign();
    // low walls: a voxel holds both their sides, and by the keys alone it would be lost
    const kit = sceneKit();
    for (const x of [2, 7]) kit.box([x, 0, 0], [x + 0.2, 0.8, 4]);
    fs.writeFileSync(path.join(c.campaignDir, 'sight', 'example.bin'), encodeSight({ mesh: buildSolids([twoRooms(), kit.triangles()]).mesh, origin: [0, 0, 0], frames: [] }));
    const run = async (): Promise<string[]> => {
      const t = await startTable({ ...c });
      const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
      try {
        await gm.request('campaign:patch', { fog: true });
        await until<FogStatus>(gm, 'fog:status', (s) => s.on && s.cells === 'ready');
        await t.table.fog.settled();
        hash = t.table.sight.current()!.hash;
        return t.log.filter((l) => l.startsWith('Туман войны'));
      } finally {
        gm.close();
        await t.close();
      }
    };
    let hash = '';
    await run();
    const file = path.join(c.campaignDir, 'fog', 'example.bin');
    const was = decodeFog(new Uint8Array(fs.readFileSync(file)));
    const explored = was.chars.reduce((n, x) => n + x.explored.length, 0);
    assert.ok(explored > 100);
    fs.writeFileSync(file, encodeFog({ ...was, cellsId: cellsIdOf(hash, [], 1), chars: was.chars.map((x) => ({ ...x, explored: packDeflated(x.explored) })) }));
    const said = await run();
    assert.ok(said.some((l) => l.endsWith(`клеток: ${explored}`)), said.join('\n'));
    assert.ok(!said.some((l) => l.includes('не перенесены')), said.join('\n'));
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
