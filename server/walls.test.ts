// The walls of a 2D map over the wire: a player gets the figurines and the part of the map his characters see, never
// what stands behind a wall — not in a snapshot, a delta, a move or a cast —, and never the walls themselves.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { FloorsView, MapWall } from '../shared/map2d.ts';
import type { Ability, Vec3 } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { CastEvent, Delta, Snapshot, TokenMove, UndoHead, WallsView } from '../shared/protocol.ts';
import { printPlayers, printTable } from '../shared/stable-json.ts';
import { newPlayerKey } from '../shared/validate.ts';
import { connectClient, fakeClock, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestTable } from './testkit.ts';
import { floorShift, stretch } from './map-fit.ts';
import type { WallMap } from './walls.ts';

after(removeScratch);

/** 20 × 10 m cut in two at x = 10 with a door in the middle, and a door of the GM's own in the far corner. */
const WALLS: MapWall[] = [
  { a: [10, 0], b: [10, 4] }, { a: [10, 4], b: [10, 6], door: 'mid' }, { a: [10, 6], b: [10, 10] },
  { a: [0, 1], b: [1, 1], door: 'cell', gm: true },
];
const MAP: WallMap = { walls: WALLS, w: 20, h: 10 };

/** Rin of Mio stands left of the door, Kei of Katya and the shade, an NPC, right of it. */
async function open(name: string, map: WallMap | undefined, more: { files?: Record<string, string>; abilities?: Ability[]; clock?: () => number } = {}): Promise<{ t: TestTable; dir: string }> {
  const root = scratch(name);
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, {
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['blast', ...(more.abilities ?? []).map((a) => a.id)] }), makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй' }),
      makeChar('shade', { kind: 'npc', unique: true, name: 'Тень', abilities: ['blast'] }),
    ],
    abilities: [makeAbility('blast', { name: 'Взрыв', target: { kind: 'point', area: { shape: 'circle', radius: 5 } }, range: null }), ...(more.abilities ?? [])],
    files: {
      'tables/example.json': printTable({ scene: 'example', tokens: [
        makeToken('t-rin', 'rin', { p: [5, 0, 5] }), makeToken('t-kei', 'kei', { p: [15, 0, 2] }), makeToken('t-shade', 'shade', { p: [15, 0, 5] }),
      ] }),
      ...more.files,
    },
  });
  return { dir, t: await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), chronicle: false, sceneKind: '2d', map, clock: more.clock }) };
}
const join = (t: TestTable, name: string) => connectClient(t.url, { role: 'player', name, protocol: PROTOCOL });
const joinGm = (t: TestTable) => connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
const ids = (s: Snapshot): string[] => s.table.tokens.map((x) => x.id).sort();
/** Whether the bit of a cell of a quarter of a metre is on. */
const saw = (v: WallsView, x: number, z: number): boolean => {
  const i = Math.floor(z * 4) * v.seen.cols + Math.floor(x * 4);
  return (Buffer.from(v.seen.bits, 'base64')[i >> 3] & (1 << (i & 7))) !== 0;
};

describe('walls on the table', () => {
  test('a map without walls: everybody sees everybody, nothing of walls is sent and no file is made', async () => {
    const { t, dir } = await open('walls-none', { walls: [], w: 20, h: 10 });
    try {
      const mio = await join(t, 'Мио');
      assert.deepEqual(ids(mio.snapshot), ['t-kei', 't-rin', 't-shade']);
      assert.equal('walls' in mio.snapshot, false);
      const gm = await joinGm(t);
      const res = await gm.request('door:set', { id: 'mid', open: true });
      assert.equal(!res.ok && res.code, 'not-found');
      mio.close();
      gm.close();
    } finally {
      await t.close();
    }
    assert.equal(fs.existsSync(path.join(dir, 'walls')), false);
  });

  test('in the dark a player gets what is near his character, and more as it walks; light brings the rest back', async () => {
    const { t, dir } = await open('walls-dark', { walls: [], w: 20, h: 10, sight: 4 });
    try {
      const [gm, mio, katya] = [await joinGm(t), await join(t, 'Мио'), await join(t, 'Катя')];
      assert.deepEqual([ids(gm.snapshot).length, ids(mio.snapshot), ids(katya.snapshot)], [3, ['t-rin'], ['t-kei', 't-shade']]);
      const view = mio.snapshot.walls!;
      assert.ok(saw(view, 2, 5) && !saw(view, 12, 5));
      assert.equal(JSON.stringify(mio.snapshot).includes('shade'), false, 'not a word of who stands in the dark');

      // a long walk leaves no dark gaps behind, and at its end the shade comes out of the dark
      const [walked, met] = [mio.next('walls'), mio.next('delta')];
      await mio.request('token:move', { id: 't-rin', p: [15, 0, 8], ry: 0, final: true });
      const after = (await walked)[0] as WallsView;
      for (let x = 5; x <= 15; x++) assert.ok(saw(after, x, 5 + (x - 5) * 0.3), `${x} m`);
      assert.match(JSON.stringify((await met)[0]), /t-shade/);

      const lit = mio.next('walls');
      t.table.mapRead({ walls: [], w: 20, h: 10 });
      assert.equal((await lit)[0], null, 'no dark, no walls: the map is whole');
      for (const c of [gm, mio, katya]) c.close();
    } finally {
      await t.close();
    }
    assert.ok(fs.existsSync(path.join(dir, 'walls', 'example.json')));
  });

  test('a large figurine is told of when a part of it shows from round a corner, and not a word of one that is all behind it', async () => {
    const { t } = await open('walls-large', { walls: [{ a: [10, 0], b: [10, 6] }], w: 20, h: 10, step: 1.5 });
    try {
      const [gm, mio] = [await joinGm(t), await join(t, 'Мио')];
      assert.deepEqual(ids(mio.snapshot), ['t-rin']);
      const { look } = gm.snapshot.table.chars.find((c) => c.id === 'shade')!;
      const told = () => JSON.stringify([...mio.events, mio.snapshot]).includes('shade');
      const go = async (p: [number, number, number]) => {
        assert.ok((await gm.request('token:move', { id: 't-shade', p, ry: 0, final: true })).ok);
        await mio.sync();
      };
      assert.ok((await gm.request('char:patch', { id: 'shade', set: { look: { ...look, scale: 3 } } })).ok);
      await go([12.2, 0, 4]);
      await go([10.5, 0, 2]);
      assert.equal(told(), false, 'all of it behind the wall, or its side through the wall');
      assert.ok((await gm.request('char:patch', { id: 'shade', set: { look: { ...look, scale: 1 } } })).ok);
      await go([12.2, 0, 5.5]);
      assert.equal(told(), false, 'one cell there is hidden');

      // it grows where it stands: a side of it shows now
      const met = mio.next('delta');
      assert.ok((await gm.request('char:patch', { id: 'shade', set: { look: { ...look, scale: 3 } } })).ok);
      assert.match(JSON.stringify((await met)[0]), /t-shade/);
      const late = await join(t, 'Мио');
      assert.deepEqual(ids(late.snapshot), ['t-rin', 't-shade']);
      const gone = mio.next('delta');
      await gm.request('char:patch', { id: 'shade', set: { look: { ...look, scale: 1 } } });
      assert.deepEqual(((await gone)[0] as Delta).gone?.tokens, ['t-shade'], 'and is gone when it shrinks');
      for (const c of [gm, mio, late]) c.close();
    } finally {
      await t.close();
    }
  });

  test('an aura goes with its figurine: none of one behind a wall or hidden, and the GM’s own one to nobody', async () => {
    const { t } = await open('walls-aura', MAP);
    try {
      const [gm, mio, katya] = [await joinGm(t), await join(t, 'Мио'), await join(t, 'Катя')];
      const put = async (id: string, aura: { r: number; color: string; gm?: true } | null) => assert.ok((await gm.request('token:patch', { id, aura })).ok);
      const told = (c: typeof mio, color: string) => JSON.stringify(c.events).includes(color);
      await put('t-shade', { r: 10, color: '#aa1111' });
      await gm.request('token:patch', { id: 't-kei', hidden: true });
      await put('t-kei', { r: 10, color: '#bb2222' });
      await put('t-rin', { r: 10, color: '#cc3333', gm: true });
      for (const c of [gm, mio, katya]) await c.sync();
      assert.deepEqual(['#aa1111', '#bb2222', '#cc3333'].map((x) => [told(gm, x), told(mio, x)]), [[true, false], [true, false], [true, false]]);
      const late = await join(t, 'Мио');
      assert.equal(/#aa1111|#bb2222|#cc3333|"aura"/.test(JSON.stringify(late.snapshot)), false, 'nor in the table as it is');

      const met = mio.next('delta');
      await gm.request('door:set', { id: 'mid', open: true });
      assert.match(JSON.stringify((await met)[0]), /#aa1111/, 'seen with its figurine through the open door');
      const gone = mio.next('delta');
      await put('t-shade', null);
      assert.equal(JSON.stringify((await gone)[0]).includes('"aura"'), false);
      const r = await katya.request('token:patch', { id: 't-kei', aura: { r: 5, color: '#dd4444' } });
      assert.equal(r.ok, false, 'a player sets none');
      for (const c of [gm, mio, katya, late]) c.close();
    } finally {
      await t.close();
    }
  });

  test('a figurine standing high sees and is seen through the same walls; its height goes to those who see it alone', async () => {
    const { t } = await open('walls-height', MAP);
    try {
      const [gm, mio, katya] = [await joinGm(t), await join(t, 'Мио'), await join(t, 'Катя')];
      const before = mio.snapshot.walls!;
      assert.ok((await gm.request('token:patch', { id: 't-shade', height: 1000 })).ok);
      assert.ok((await mio.request('token:patch', { id: 't-rin', height: 60 })).ok, 'his own, as he moves it');
      for (const bad of [1001, -5, 2.5]) assert.equal((await mio.request('token:patch', { id: 't-rin', height: bad })).ok, false, `${bad} feet`);
      assert.equal((await katya.request('token:patch', { id: 't-rin', height: 10 })).ok, false, 'not another player’s');
      for (const c of [gm, mio, katya]) await c.sync();
      assert.equal(JSON.stringify(mio.events).includes('t-shade'), false, 'high over the wall it is still behind it');
      const late = await join(t, 'Мио');
      assert.deepEqual(ids(late.snapshot), ['t-rin']);
      assert.equal(late.snapshot.table.tokens[0].height, 60);
      assert.deepEqual(late.snapshot.walls?.seen, before.seen, 'what he sees is the same from 60 feet up');
      assert.equal(katya.snapshot.table.tokens.find((x) => x.id === 't-shade')?.height, undefined);
      assert.ok(katya.all('delta').some((d) => JSON.stringify(d).includes('"height":1000')), 'who sees it sees how high');

      const met = mio.next('delta');
      await gm.request('door:set', { id: 'mid', open: true });
      assert.match(JSON.stringify((await met)[0]), /"t-shade".*"height":1000/, 'through the open door, with its height');
      const down = mio.next('delta');
      assert.ok((await gm.request('token:patch', { id: 't-shade', height: 0 })).ok);
      assert.equal(JSON.stringify((await down)[0]).includes('"height"'), false, '0: on the floor, no height at all');
      for (const c of [gm, mio, katya, late]) c.close();
    } finally {
      await t.close();
    }
  });

  test('on a dark map a stranger does not pick where to stand', async () => {
    const { t } = await open('walls-dark-door', { walls: [], w: 20, h: 10, sight: 4 });
    try {
      const [gm, mio] = [await joinGm(t), await join(t, 'Мио')];
      await gm.request('token:remove', { ids: ['t-rin'] });
      const r = await mio.request('token:add', { char: 'rin', at: [[15, 0, 8]] });
      assert.equal(!r.ok && r.code, 'entry');
      for (const c of [gm, mio]) c.close();
    } finally {
      await t.close();
    }
  });

  test('a page that raises the map gets the walls its viewer knows, no more, and a secret door as the wall it is in', async () => {
    const far: MapWall = { a: [15, 0], b: [15, 10] };
    const secret = WALLS.map((w) => (w.door === 'mid' ? { ...w, gm: true, secret: true } as MapWall : w));
    const plain = WALLS.map((w): MapWall => (w.door === 'mid' ? { a: w.a, b: w.b } : w));
    const parts = async (name: string, walls: MapWall[]) => {
      const { t } = await open(name, { ...MAP, walls: [...walls, far] });
      try {
        const [mio, gm] = [await join(t, 'Мио'), await joinGm(t)];
        const got = [await mio.request('walls:parts', {}), await gm.request('walls:parts', {})];
        // the door opened: the wall has a way through, and what is behind it is seen
        if (walls === secret) {
          const seen = mio.next('walls');
          await gm.request('door:set', { id: 'mid', open: true });
          await seen;
          got.push(await mio.request('walls:parts', {}));
        }
        mio.close();
        gm.close();
        return got;
      } finally {
        await t.close();
      }
    };
    const [hidden, all, opened] = await parts('walls-parts-secret', secret);
    const [bare] = await parts('walls-parts-plain', plain);
    assert.deepEqual(hidden, bare, 'nothing tells a secret door from a wall');
    assert.deepEqual(hidden, { ok: true, walls: [10, 0, 10, 10], low: [], doors: [0, 1, 1, 1] }, 'and the wall behind is not told');
    assert.deepEqual(all, { ok: true, walls: [10, 0, 10, 10, 15, 0, 15, 10], low: [], doors: [0, 1, 1, 1] });
    assert.ok(opened.ok && opened.doors.length === 8 && opened.doors.slice(0, 4).join() === '10,4,10,6');
    const behind = opened.ok ? opened.walls.slice(8) : [];
    assert.ok(behind.length === 4 && behind[0] === 15 && behind[1] > 0 && behind[3] < 10, `of the wall behind, what is seen through the door: ${behind.join()}`);
  });

  test('a secret door is a wall for the players until the GM opens it', async () => {
    const { t } = await open('walls-secret', { ...MAP, walls: WALLS.map((w) => (w.door === 'mid' ? { ...w, gm: true, secret: true } : w)) });
    try {
      const gm = await joinGm(t);
      const mio = await join(t, 'Мио');
      assert.deepEqual(gm.snapshot.walls?.doors.map((d) => [d.id, d.secret ?? false]), [['mid', true], ['cell', false]]);
      assert.deepEqual(mio.snapshot.walls!.doors.map((d) => d.id), ['cell']);
      assert.equal(JSON.stringify(mio.snapshot.walls).includes('secret'), false);
      const ask = { id: 'mid', open: true };
      const [secret, none] = [await mio.request('door:set', ask), await mio.request('door:set', { ...ask, id: 'nowhere' })];
      assert.deepEqual(secret, none, 'the answer does not tell it from a door that is not there');

      const seen = mio.next('walls');
      await gm.request('door:set', ask);
      const after = (await seen)[0] as WallsView;
      assert.deepEqual(after.doors.find((d) => d.id === 'mid'), { id: 'mid', a: [10, 4], b: [10, 6], open: true, gm: true });
      assert.ok(saw(after, 16, 5));
      const shut = mio.next('walls');
      await gm.request('door:set', { ...ask, open: false });
      assert.deepEqual(((await shut)[0] as WallsView).doors.map((d) => d.id), ['cell'], 'closed again, it is a wall again');
      mio.close();
      gm.close();
    } finally {
      await t.close();
    }
  });

  test('each player gets the side of his character; an opened door shows the other one, a closed one hides it again', async () => {
    const { t, dir } = await open('walls-door', MAP);
    try {
      const gm = await joinGm(t);
      const mio = await join(t, 'Мио');
      const katya = await join(t, 'Катя');
      const watcher = await join(t, '');
      assert.deepEqual(ids(gm.snapshot), ['t-kei', 't-rin', 't-shade']);
      assert.deepEqual(ids(mio.snapshot), ['t-rin']);
      assert.deepEqual(ids(katya.snapshot), ['t-kei', 't-shade']);
      assert.deepEqual(ids(watcher.snapshot), [], 'nobody looks for a watcher');
      assert.equal(mio.snapshot.table.chars.some((c) => c.id === 'shade'), false, 'nor is the NPC named');
      const view = mio.snapshot.walls!;
      assert.equal(view.areas.length, 1);
      assert.ok(view.areas[0].every(([x]) => x <= 10.001));
      assert.ok(saw(view, 2, 5) && !saw(view, 12, 5));
      assert.deepEqual(view.doors.map((d) => [d.id, d.open, d.gm ?? false]), [['mid', false, false], ['cell', false, true]]);
      assert.equal(JSON.stringify(mio.snapshot).includes('"a":[10,0]'), false, 'the walls themselves are not told');
      assert.equal(gm.snapshot.walls?.areas.length, 2);

      // the shade moves behind the wall: not a word of it to Mio
      const heard = () => [...mio.all('token:move'), ...mio.all('delta')];
      const told = katya.next('token:move');
      assert.equal((await gm.request('token:move', { id: 't-shade', p: [16, 0, 5], ry: 0, final: true })).ok, true);
      assert.equal(((await told)[0] as TokenMove).id, 't-shade');
      assert.deepEqual(heard(), []);

      const seen = mio.next('walls');
      const came = mio.next('delta');
      assert.deepEqual(await gm.request('door:set', { id: 'mid', open: true }), { ok: true });
      const after = (await seen)[0] as WallsView;
      assert.equal(after.doors.find((d) => d.id === 'mid')?.open, true);
      assert.ok(saw(after, 16, 5));
      assert.deepEqual(((await came)[0] as Delta).tokens?.map((x) => x.id), ['t-shade'], 'Kei stands aside of the doorway');

      const gone = mio.next('delta');
      const shut = mio.next('walls');
      await gm.request('door:set', { id: 'mid', open: false });
      assert.deepEqual(((await gone)[0] as Delta).gone?.tokens, ['t-shade']);
      const closed = (await shut)[0] as WallsView;
      assert.ok(closed.areas[0].every(([x]) => x <= 10.001));
      assert.ok(saw(closed, 16, 5), 'what was seen is remembered');
      // forgotten on the GM's word, but what is seen now
      const forgot = mio.next('walls');
      assert.equal((await mio.request('walls:forget', {})).ok, false);
      assert.deepEqual(await gm.request('walls:forget', {}), { ok: true });
      const bare = (await forgot)[0] as WallsView;
      assert.ok(saw(bare, 2, 5) && !saw(bare, 16, 5));
      // «Глазами игрока»: the GM asks for the view of one, by his name; the doors stay his own
      const asMio = gm.next('walls');
      assert.equal((await mio.request('walls:as', { name: 'Катя' })).ok, false, 'no player looks with the eyes of another');
      assert.deepEqual(await gm.request('walls:as', { name: ' МИО' }), { ok: true });
      const hers = (await asMio)[0] as WallsView;
      assert.deepEqual([hers.areas, hers.seen], [bare.areas, bare.seen]);
      const whole = gm.next('walls');
      await gm.request('walls:as', { name: null });
      assert.ok(((await whole)[0] as WallsView).areas.length > hers.areas.length);
      for (const c of [gm, mio, katya, watcher]) c.close();
    } finally {
      await t.close();
    }
    const file = JSON.parse(fs.readFileSync(path.join(dir, 'walls', 'example.json'), 'utf8')) as { open: string[]; seen: Record<string, string> };
    assert.deepEqual(file.open, []);
    assert.deepEqual(Object.keys(file.seen), ['kei', 'rin'], 'an NPC remembers nothing');
  });

  test('a player opens a door he stands by, not one across the room, not the GM\'s, not one he does not see', async () => {
    const { t } = await open('walls-reach', MAP);
    try {
      const gm = await joinGm(t);
      const mio = await join(t, 'Мио');
      const far = await mio.request('door:set', { id: 'mid', open: true });
      assert.equal(!far.ok && far.code, 'range');
      const own = await mio.request('door:set', { id: 'cell', open: true });
      assert.equal(!own.ok && own.code, 'forbidden');
      const katya = await join(t, 'Катя');
      const blind = await katya.request('door:set', { id: 'cell', open: true });
      assert.equal(!blind.ok && blind.code, 'not-found');
      await mio.request('token:move', { id: 't-rin', p: [8, 0, 5], ry: 0, final: true });
      assert.deepEqual(await mio.request('door:set', { id: 'mid', open: true }), { ok: true });
      for (const c of [gm, mio, katya]) c.close();
    } finally {
      await t.close();
    }
  });

  test('a door under the fog drawn by hand is no door for a player, till the GM opens the fog', async () => {
    const { t } = await open('walls-foggy', MAP);
    try {
      const [gm, mio] = [await joinGm(t), await join(t, 'Мио')];
      await gm.request('token:move', { id: 't-rin', p: [8, 0, 5], ry: 0, final: true });
      // what the move showed him has come before the fog is drawn
      await mio.sync();
      const fogged = mio.next('walls');
      await gm.request('mask:set', { op: { kind: 'add', action: { kind: 'poly', mode: 'close', points: [[9, 3], [11, 3], [11, 7], [9, 7]] } } });
      assert.deepEqual(((await fogged)[0] as WallsView).doors.map((d) => d.id), ['cell']);
      const no = await mio.request('door:set', { id: 'mid', open: true });
      assert.equal(!no.ok && no.code, 'not-found');
      const clear = mio.next('walls');
      await gm.request('mask:set', { op: { kind: 'undo' } });
      assert.deepEqual(((await clear)[0] as WallsView).doors.map((d) => d.id), ['mid', 'cell']);
      assert.equal((await mio.request('door:set', { id: 'mid', open: true })).ok, true);
      for (const c of [gm, mio]) c.close();
    } finally {
      await t.close();
    }
  });

  test('what a character saw goes to another player with it, its figurine on the map or not', async () => {
    const { t } = await open('walls-heir', MAP);
    try {
      const [gm, mio, katya] = [await joinGm(t), await join(t, 'Мио'), await join(t, 'Катя')];
      await gm.request('token:remove', { ids: ['t-rin'] });
      const [lost, got] = [mio.next('walls'), katya.next('walls')];
      const r = await gm.request('char:patch', { id: 'rin', set: { owner: 'Катя' } });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(saw((await lost)[0] as WallsView, 2, 5), false);
      const now = (await got)[0] as WallsView;
      assert.ok(saw(now, 2, 5) && saw(now, 16, 2));
      for (const c of [gm, mio, katya]) c.close();
    } finally {
      await t.close();
    }
  });

  test('«back to the start» shuts the doors and hides what was seen since', async () => {
    const { t } = await open('walls-reset', MAP);
    try {
      const [gm, mio] = [await joinGm(t), await join(t, 'Мио')];
      const act = async (action: 'start' | 'reset') => assert.equal((await gm.request('session:control', { action, rev: t.table.playSession.status().rev })).ok, true);
      await act('start');
      await gm.request('door:set', { id: 'mid', open: true });
      await gm.request('token:move', { id: 't-rin', p: [15, 0, 5], ry: 0, final: true });
      const back = mio.next('snapshot');
      await act('reset');
      const walls = ((await back)[0] as Snapshot).walls!;
      assert.equal(walls.doors.find((d) => d.id === 'mid')?.open, false);
      assert.ok(saw(walls, 2, 5) && !saw(walls, 16, 5));
      for (const c of [gm, mio]) c.close();
    } finally {
      await t.close();
    }
  });

  test('a wall stops a player\'s figurine and a closed door too; the GM goes anywhere', async () => {
    const { t } = await open('walls-hold', MAP);
    try {
      const [gm, mio, katya] = [await joinGm(t), await join(t, 'Мио'), await join(t, 'Катя')];
      const at = async (): Promise<number[]> => ((await joinGm(t)).snapshot.table.tokens.find((x) => x.id === 't-rin')!.p);
      const go = async (c: typeof gm, x: number, z: number) => c.request('token:move', { id: 't-rin', p: [x, 0, z], ry: 0, final: true });
      // dragged across and let go there
      mio.socket.emit('token:move', { id: 't-rin', p: [7, 0, 5], ry: 0, final: false });
      mio.socket.emit('token:move', { id: 't-rin', p: [15, 0, 5], ry: 0, final: false });
      const no = await go(mio, 15, 5);
      assert.ok(gm.all('token:move').every(([m]) => (m as TokenMove).p[0] <= 7), 'nobody saw it past the wall');
      assert.equal(!no.ok && no.code, 'wall');
      assert.deepEqual(await at(), [5, 0, 5]);
      assert.deepEqual((mio.all('token:move').at(-1) as [TokenMove])[0].p, [5, 0, 5], 'his own screen puts it back');
      assert.deepEqual(mio.all('walls'), [], 'and nothing past the wall was shown');
      // onto the wall itself is no way round it
      assert.equal((await go(mio, 10, 2)).ok, false);
      const way = await mio.request('token:move', { id: 't-rin', p: [15, 0, 5], final: true, path: { segs: [{ kind: 'run', points: [[5, 0, 5], [8, 0, 5], [15, 0, 5]], up: [0, 1, 0] }] } } as never);
      assert.equal(!way.ok && way.code, 'wall');
      assert.equal((await go(mio, 8, 5)).ok, true);
      await gm.request('door:set', { id: 'mid', open: true });
      assert.equal((await go(mio, 15, 1)).ok, false, 'not slantwise past the doorway');
      assert.equal((await go(mio, 12, 5)).ok, true);
      assert.equal((await go(mio, 12, 1)).ok, true);
      assert.equal((await go(gm, 5, 1)).ok, true);
      assert.equal((await go(katya, 5, 2)).ok, false);
      // a page gone in the middle of a drag leaves nothing on the other side
      mio.socket.emit('token:move', { id: 't-rin', p: [6, 0, 1], ry: 0, final: false });
      mio.socket.emit('token:move', { id: 't-rin', p: [15, 0, 2], ry: 0, final: false });
      await sleep(80);
      mio.close();
      await sleep(120);
      assert.deepEqual(await at(), [6, 0, 1]);
      for (const c of [gm, katya]) c.close();
    } finally {
      await t.close();
    }
  });

  test('a hand leads the figurine through the door and round the corner in one go; the eye follows the way it went', async () => {
    // behind the door a screen: the way on is round its end
    const { t } = await open('walls-round', { ...MAP, walls: [...WALLS, { a: [13, 4], b: [13, 10] }] });
    try {
      const [gm, mio, katya] = [await joinGm(t), await join(t, 'Мио'), await join(t, 'Катя')];
      await gm.request('door:set', { id: 'mid', open: true });
      const frame = (x: number, z: number) => mio.socket.emit('token:move', { id: 't-rin', p: [x, 0, z], ry: 0, final: false });
      const end = (x: number, z: number) => mio.request('token:move', { id: 't-rin', p: [x, 0, z], ry: 0, final: true });
      // the frames between lost: only the two ends are known, and a wall stands there
      assert.equal((await end(15, 8)).ok, false);
      for (const [x, z] of [[8, 5], [11, 5], [15, 9], [12, 3], [15, 3]]) frame(x, z);
      await sleep(80);
      assert.ok(gm.all('token:move').every(([m]) => (m as TokenMove).p[2] !== 9), 'the frame past the screen was dropped');
      frame(15, 7);
      const casts = gm.next('cast');
      frame(5, 9);
      assert.equal((await mio.request('cast', { caster: 't-rin', ability: 'blast', aim: { point: [15, 0, 2] } })).ok, true);
      assert.deepEqual(((await casts)[0] as CastEvent).caster.p.slice(0, 3), [15, 0, 7], 'a cast goes from where the walls let the figurine');
      const seen = mio.next('walls');
      assert.equal((await end(15, 8)).ok, true);
      const view = (await seen)[0] as WallsView;
      assert.ok(saw(view, 12, 8) && saw(view, 19, 8), 'both sides of the screen, from the way');
      assert.equal(saw(view, 1, 0.5), saw(mio.snapshot.walls!, 1, 0.5));
      for (const c of [gm, mio, katya]) c.close();
    } finally {
      await t.close();
    }
  });

  test('an entry put on the map, or taken off it, reaches the player who waits outside', async () => {
    const { t } = await open('walls-entry', MAP);
    try {
      const [gm, mio] = [await joinGm(t), await join(t, 'Мио')];
      const without = mio.next('walls');
      await gm.request('token:remove', { ids: ['t-rin'] });
      assert.equal(((await without)[0] as WallsView).enter, undefined);
      const come = mio.next('walls');
      t.table.mapRead({ ...MAP, entry: [2, 5] });
      assert.equal(((await come)[0] as WallsView).enter, true);
      const gone = mio.next('walls');
      t.table.mapRead(MAP);
      assert.equal(((await gone)[0] as WallsView).enter, undefined);
      // the same map read again says nothing to anybody
      const before = mio.all('walls').length;
      t.table.mapRead({ ...MAP });
      await sleep(60);
      assert.equal(mio.all('walls').length, before);
      for (const c of [gm, mio]) c.close();
    } finally {
      await t.close();
    }
  });

  test('an ability takes a figurine past a wall only where its player sees: an open door, a fence, never an unseen room', async () => {
    const leap = makeAbility('leap', { target: { kind: 'point', relocate: 'caster' }, range: null });
    const call = makeAbility('call', { target: { kind: 'point' }, range: null, does: { kind: 'summon', char: 'rin-dog' } });
    const dog = makeChar('rin-dog', { kind: 'pc', unique: true, owner: 'Мио', name: 'Пёс' });
    const clock = fakeClock();
    const { t } = await open('walls-leap', MAP, { clock: clock.now, abilities: [leap, call], files: { 'characters/rin-dog.json': JSON.stringify(dog) } });
    try {
      const [gm, mio] = [await joinGm(t), await join(t, 'Мио')];
      const cast = (c: typeof gm, ability: string, point: Vec3) =>
        c.request('cast', { ability, caster: 't-rin', aim: { token: null, point, targets: [], dest: ability === 'leap' ? point : null } });
      // one screen casts a few times a second
      const code = async (r: ReturnType<typeof cast>) => { const x = await r; clock.advance(350); return x.ok ? 'ok' : x.code; };
      assert.equal(await code(cast(mio, 'leap', [15, 0, 5])), 'wall');
      assert.equal(await code(cast(mio, 'call', [15, 0, 5])), 'wall');
      assert.deepEqual([gm.all('cast'), mio.all('cast'), mio.all('walls')], [[], [], []], 'a refused one plays nowhere and shows nothing');
      assert.equal(ids((await joinGm(t)).snapshot).length, 3);
      assert.equal(await code(cast(mio, 'call', [6, 0, 6])), 'ok');
      assert.equal(await code(cast(mio, 'leap', [8, 0, 5])), 'ok');
      await gm.request('door:set', { id: 'mid', open: true });
      assert.equal(await code(cast(mio, 'leap', [15, 0, 1])), 'wall', 'beside the door it is still hidden');
      assert.equal(await code(cast(mio, 'leap', [15, 0, 5])), 'ok');
      await gm.request('door:set', { id: 'mid', open: false });
      assert.equal(await code(cast(gm, 'leap', [5, 0, 5])), 'ok', 'the GM goes through walls');
    } finally {
      await t.close();
    }
  });

  test('a low wall stops the figurine and not the sight; walls that let through stop the sight alone', async () => {
    const low = await open('walls-low', { ...MAP, walls: [{ a: [10, 0], b: [10, 10], low: true }] });
    try {
      const mio = await join(low.t, 'Мио');
      assert.equal('walls' in mio.snapshot, false, 'a fence alone hides nothing');
      assert.deepEqual(ids(mio.snapshot), ['t-kei', 't-rin', 't-shade']);
      const no = await mio.request('token:move', { id: 't-rin', p: [15, 0, 6], ry: 0, final: true });
      assert.equal(!no.ok && no.code, 'wall');
      mio.close();
    } finally {
      await low.t.close();
    }
    const pass = await open('walls-pass', { ...MAP, pass: true });
    try {
      const mio = await join(pass.t, 'Мио');
      assert.deepEqual(ids(mio.snapshot), ['t-rin']);
      assert.equal((await mio.request('token:move', { id: 't-rin', p: [15, 0, 6], ry: 0, final: true })).ok, true);
      mio.close();
    } finally {
      await pass.t.close();
    }
  });

  test('a player puts his figurine down by the entry; without one the GM does', async () => {
    const put = async (name: string, map: WallMap) => {
      const { t } = await open(name, map);
      try {
        const [gm, mio] = [await joinGm(t), await join(t, 'Мио')];
        await gm.request('token:remove', { ids: ['t-rin'] });
        const late = await join(t, 'Мио');
        assert.equal(late.snapshot.walls?.enter, name === 'entry-spot' || name === 'entry-taken' ? true : undefined, 'the page is told whether he may');
        late.close();
        const r = await mio.request('token:add', { char: 'rin', at: [[15, 0, 8]] });
        const now = (await joinGm(t)).snapshot.table.tokens.find((x) => x.char === 'rin');
        for (const c of [gm, mio]) c.close();
        return r.ok ? now?.p : r.code;
      } finally {
        await t.close();
      }
    };
    assert.equal(await put('entry-none', MAP), 'entry');
    assert.deepEqual(await put('entry-open', { walls: [], w: 20, h: 10 }), [15, 0, 8]);
    assert.deepEqual(await put('entry-spot', { ...MAP, entry: [2, 5] }), [2, 0, 5]);
    // Kei stands there: the next cell, on this side of the wall
    assert.deepEqual(await put('entry-taken', { ...MAP, entry: [15, 2], step: 1 }), [14, 0, 2]);
    assert.deepEqual(await put('entry-flat', { walls: [], w: 20, h: 10, entry: [3, 3] }), [3, 0, 3]);
  });

  test('while the map changes its size nobody looks round on a map half changed', async () => {
    const { t } = await open('walls-size', MAP);
    try {
      const mio = await join(t, 'Мио');
      const big: WallMap = { w: 40, h: 20, walls: WALLS.map((d) => ({ ...d, a: [d.a[0] * 2, d.a[1] * 2], b: [d.b[0] * 2, d.b[1] * 2] })) };
      const seen = mio.next('walls');
      await t.table.resizing(async () => {
        // a page asked for the map in between, then the table is moved: at neither moment does Rin stand past the wall
        t.table.mapRead(big);
        await mio.request('token:move', { id: 't-rin', p: [5, 0, 6], ry: 0, final: true });
        await t.table.fitMap(stretch(2, 2));
        assert.deepEqual(mio.all('walls'), []);
      });
      const view = (await seen)[0] as WallsView;
      assert.ok(view.areas[0].every(([x]) => x <= 20.001));
      assert.ok(saw(view, 4, 10) && !saw(view, 30, 10));
      mio.close();
    } finally {
      await t.close();
    }
  });

  test('a figurine in the hand shows nothing on its way: the look goes with it when it is put down', async () => {
    const { t } = await open('walls-drag', { ...MAP, pass: true });
    try {
      const mio = await join(t, 'Мио');
      for (const x of [9, 12, 15]) mio.socket.emit('token:move', { id: 't-rin', p: [x, 0, 6], ry: 0, final: false });
      await sleep(150);
      assert.deepEqual(mio.all('walls'), []);
      assert.deepEqual(mio.all('delta').flatMap(([d]) => (d as Delta).tokens ?? []), []);
      const seen = mio.next('walls');
      const came = mio.next('delta');
      assert.equal((await mio.request('token:move', { id: 't-rin', p: [14, 0, 6], ry: 0, final: true })).ok, true);
      const view = (await seen)[0] as WallsView;
      assert.ok(view.areas[0].every(([x]) => x >= 9.999));
      assert.deepEqual(((await came)[0] as Delta).tokens?.map((x) => x.id).sort(), ['t-kei', 't-shade']);
      mio.close();
    } finally {
      await t.close();
    }
  });

  test('a cast behind the wall reaches the players who see it, and no other', async () => {
    const { t } = await open('walls-cast', MAP);
    try {
      const gm = await joinGm(t);
      const mio = await join(t, 'Мио');
      const katya = await join(t, 'Катя');
      const seen = katya.next('cast');
      const res = await gm.request('cast', { caster: 't-shade', ability: 'blast', aim: { point: [16, 0, 4] } });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.equal(((await seen)[0] as CastEvent).caster.token, 't-shade');
      await sleep(80);
      assert.deepEqual(mio.all('cast'), []);
      // his own he always hears
      const own = mio.next('cast');
      assert.equal((await mio.request('cast', { caster: 't-rin', ability: 'blast', aim: { point: [4, 0, 4] } })).ok, true);
      await own;
      for (const c of [gm, mio, katya]) c.close();
    } finally {
      await t.close();
    }
  });

  test('walls drawn, taken away and read back: the table follows, and the memory of a scene lives over a restart', async () => {
    const { t, dir } = await open('walls-map', { walls: [], w: 20, h: 10 });
    let kept: string;
    try {
      const mio = await join(t, 'Мио');
      const first = mio.next('walls');
      const gone = mio.next('delta');
      t.table.mapRead(MAP);
      assert.equal(((await first)[0] as WallsView).areas.length, 1);
      assert.deepEqual(((await gone)[0] as Delta).gone?.tokens?.sort(), ['t-kei', 't-shade']);
      const last = mio.next('walls');
      const back = mio.next('delta');
      t.table.mapRead({ walls: [], w: 20, h: 10 });
      assert.equal((await last)[0], null);
      assert.deepEqual(((await back)[0] as Delta).tokens?.map((x) => x.id).sort(), ['t-kei', 't-shade']);
      t.table.mapRead(MAP);
      const gm = await joinGm(t);
      await gm.request('door:set', { id: 'mid', open: true });
      mio.close();
      gm.close();
    } finally {
      await t.close();
      kept = fs.readFileSync(path.join(dir, 'walls', 'example.json'), 'utf8');
    }
    const again = await open('walls-again', MAP, { files: { 'walls/example.json': kept } });
    try {
      const mio = await join(again.t, 'Мио');
      assert.equal(mio.snapshot.walls?.doors.find((d) => d.id === 'mid')?.open, true);
      assert.ok(saw(mio.snapshot.walls!, 16, 5));
      mio.close();
    } finally {
      await again.t.close();
    }
  });

  test('a floor above: nobody below hears of it, sees who is there or gets there by himself', async () => {
    const view = { name: 'Чердак', image: '/scene/picture/up.png?v=1', picture: { w: 2, h: 1 }, places: [{ id: 'chest', name: 'Сундук', note: '', at: [2, 2] as [number, number] }, { id: 'trap', name: 'Капкан', note: '', at: [3, 3] as [number, number], gm: true as const }] };
    const floors = [{ id: 'up', y: 3, walls: [{ a: [8, 0], b: [8, 10] }, { a: [2, 0], b: [2, 1], door: 'hatch' }] as MapWall[], view }];
    const { t, dir } = await open('walls-floors', { ...MAP, ground: 'Зал', floors });
    try {
      const [gm, mio, katya] = [await joinGm(t), await join(t, 'Мио'), await join(t, 'Катя')];
      assert.deepEqual(gm.snapshot.floors?.floors.map((f) => [f.id, f.name, f.places.length]), [['up', 'Чердак', 2]]);
      assert.equal(gm.snapshot.floors?.ground, 'Зал');
      assert.doesNotMatch(JSON.stringify([mio.snapshot, katya.snapshot]), /Чердак|up\.png|Зал|hatch|"floors"/);
      assert.deepEqual(await mio.request('walls:parts', { floor: 'up' }), { ok: true, walls: [], low: [], doors: [] });
      assert.deepEqual(ids(katya.snapshot), ['t-kei', 't-shade']);

      // the shade goes up: Katya, who stood by it, loses it from sight and learns no more
      const lost = katya.next('delta');
      await gm.request('token:move', { id: 't-shade', p: [15, 3, 5], ry: 0, final: true });
      assert.deepEqual(((await lost)[0] as Delta).gone?.tokens, ['t-shade']);
      // a player cannot send himself up, nor find by the answers that there is anything up there
      assert.equal((await mio.request('token:move', { id: 't-rin', p: [5, 3, 5], ry: 0, final: true })).ok, true);
      assert.deepEqual((await joinGm(t)).snapshot.table.tokens.find((x) => x.id === 't-rin')?.p, [5, 0, 5]);

      // a mark up there says nothing to those below; one below is heard by all
      gm.emit('mark', { p: [15, 3, 5] });
      await sleep(400);
      gm.emit('mark', { p: [15, 0, 5] });
      await sleep(100);
      assert.deepEqual(mio.all('mark').map(([m]) => (m as { p: number[] }).p[1]), [0]);

      // Rin is brought up: first the floor, then who stands there past no wall
      const [told, saw2] = [mio.next('floors'), mio.next('walls')];
      await gm.request('token:move', { id: 't-rin', p: [15, 3, 2], ry: 0, final: true });
      const known = (await told)[0] as FloorsView;
      assert.deepEqual(known.floors.map((f) => [f.id, f.y, f.image, f.places.map((p) => p.id)]), [['up', 3, view.image, ['chest']]]);
      assert.equal('shown' in known, false);
      const now = (await saw2)[0] as WallsView;
      assert.deepEqual(now.areas, []);
      assert.equal(now.floors?.[0].areas.length, 1);
      assert.deepEqual(now.doors, [], 'the hatch is behind the wall, the doors below are out of sight');
      const parts = await mio.request('walls:parts', { floor: 'up' });
      assert.ok(parts.ok && parts.walls.length > 0);
      assert.equal('floors' in (await join(t, 'Катя')).snapshot, false);

      // the way up is remembered over a restart of the page, and forgotten with the rest once nobody is there
      assert.equal((await join(t, 'Мио')).snapshot.floors?.floors.length, 1);
      await gm.request('token:move', { id: 't-rin', p: [5, 0, 5], ry: 0, final: true });
      const gone = mio.next('floors');
      await gm.request('walls:forget', {});
      assert.equal((await gone)[0], null);

      // the GM shows it to everybody
      const shownTo = katya.next('floors');
      assert.equal((await katya.request('floor:show', { id: 'up', on: true })).ok, false);
      await gm.request('floor:show', { id: 'up', on: true });
      assert.equal(((await shownTo)[0] as FloorsView).floors[0].name, 'Чердак');
      assert.deepEqual((await joinGm(t)).snapshot.floors?.shown, ['up']);
    } finally {
      await t.close();
    }
    const kept = JSON.parse(fs.readFileSync(path.join(dir, 'walls', 'example.json'), 'utf8'));
    assert.deepEqual(kept.shown, ['up']);
  });

  test('the helper of the GM hears no more of a floor above than any player: not its name, not that there is one', async () => {
    const view = { name: 'Чердак', image: '/scene/picture/up.png?v=1', picture: { w: 2, h: 1 }, places: [{ id: 'chest', name: 'Сундук', note: '', at: [2, 2] as [number, number] }] };
    const key = newPlayerKey();
    const { t } = await open('walls-helper', { ...MAP, ground: 'Зал', floors: [{ id: 'up', y: 3, walls: [{ a: [8, 0], b: [8, 10] }], view }] }, {
      files: { 'players.json': printPlayers({ players: [{ name: 'Мио', key, helps: ['music', 'turns'] }] }) },
    });
    try {
      const gm = await joinGm(t);
      const mio = await connectClient(t.url, { role: 'player', name: '', key, protocol: PROTOCOL });
      assert.equal(mio.snapshot.help?.turns, true);
      assert.deepEqual(await mio.request('floor:show', { id: 'up', on: true }), { ok: false, code: 'forbidden' });
      assert.deepEqual(await mio.request('walls:parts', { floor: 'up' }), { ok: true, walls: [], low: [], doors: [] });
      // one goes up there in the order of turns: nothing of the place comes with the turn
      for (const op of [{ kind: 'queue', on: true }, { kind: 'join', tokens: ['t-rin', 't-shade'] }, { kind: 'at', token: 't-rin' }] as const) assert.ok((await gm.request('turn:set', { op })).ok);
      await gm.request('token:move', { id: 't-shade', p: [15, 3, 5], ry: 0, final: true });
      assert.ok((await mio.request('turn:set', { op: { kind: 'pass' } })).ok);
      await mio.sync();
      assert.doesNotMatch(JSON.stringify([mio.snapshot, mio.events]), /Чердак|up\.png|Зал|Сундук|"floors"|t-shade/);
    } finally {
      await t.close();
    }
  });

  test('by the stairs a figurine goes up and back: a player from nearby on his own feet, told only which way they lead', async () => {
    const stairs = [
      { id: 'steps', floor: null, at: [5, 8] as [number, number], to: { floor: 'up', at: [5, 8] as [number, number] } },
      { id: 'steps-up', floor: 'up', at: [5, 8] as [number, number], to: { floor: null, at: [5, 8] as [number, number] } },
      { id: 'hidden', floor: null, at: [4, 5] as [number, number], to: { floor: 'up', at: [5, 8] as [number, number] }, gm: true as const },
      { id: 'behind', floor: null, at: [11, 5] as [number, number], to: { floor: 'up', at: [15, 8] as [number, number] } },
    ];
    const places = [{ id: 'steps-up', name: 'Вниз', note: '', at: stairs[1].at, to: stairs[1].to }];
    const view = { name: 'Чердак', image: '/up', picture: { w: 2, h: 1 }, places };
    const { t } = await open('walls-stairs', { ...MAP, step: 1, stairs, floors: [{ id: 'up', y: 3, walls: [{ a: [0, 7.4], b: [20, 7.4] }], view }] });
    try {
      const [gm, mio] = [await joinGm(t), await join(t, 'Мио')];
      const go = (place: string, token = 't-rin') => mio.request('stairs:go', { place, token });
      const code = (r: { ok: boolean }) => (r.ok ? 'ok' : (r as unknown as { code: string }).code);
      await gm.request('token:move', { id: 't-rin', p: [5, 0, 4], ry: 0, final: true });
      assert.equal(code(await go('steps')), 'range', 'four metres off');
      await gm.request('token:move', { id: 't-rin', p: [9, 0, 5], ry: 0, final: true });
      assert.deepEqual(await go('behind'), await go('nowhere'), 'the wall is between: nothing tells of what nobody saw');
      await gm.request('token:move', { id: 't-rin', p: [5, 0, 6], ry: 1, final: true });
      // the GM's own stairs, those of a floor not heard of and none at all answer alike
      assert.deepEqual([await go('hidden'), await go('steps-up')], [await go('nowhere'), await go('nowhere')]);
      assert.equal(code(await go('steps', 't-kei')), 'not-found');

      // somebody stands at the head of the stairs: she comes out beside him
      await gm.request('token:move', { id: 't-kei', p: [5.5, 3, 8.5], ry: 0, final: true });
      await gm.request('token:move', { id: 't-shade', p: [4.5, 3, 7.5], ry: 0, final: true });
      const told = mio.next('floors');
      const moved = mio.next('token:move');
      const up = await go('steps');
      assert.ok(up.ok);
      assert.equal(up.p[1], 3);
      assert.ok([[5.5, 8.5], [4.5, 7.5]].every(([x, z]) => Math.max(Math.abs(up.p[0] - x), Math.abs(up.p[2] - z)) >= 1) && up.p[2] > 8, 'nor in the wall');
      const known = (await told)[0] as FloorsView;
      assert.deepEqual(known.floors[0].places, [{ id: 'steps-up', name: 'Вниз', note: '', at: [5, 8], stairs: 'down' }]);
      assert.deepEqual(((await moved)[0] as TokenMove).p, up.p);
      assert.equal(mio.all('delta').some(([d]) => (d as Delta).gone?.tokens?.includes('t-rin')), false, 'she never leaves her own screen');

      // and down again; the GM takes anybody from anywhere
      assert.deepEqual([code(await go('steps-up')), code(await go('steps-up'))], ['ok', 'range']);
      const far = await gm.request('stairs:go', { place: 'behind', token: 't-kei' });
      assert.ok(far.ok && far.p[1] === 3 && far.p[0] > 13);

      // walls that let figurines through still hide the stairs behind them
      t.table.mapRead({ ...MAP, pass: true, step: 1, stairs, floors: [{ id: 'up', y: 3, walls: [], view }] });
      await gm.request('token:move', { id: 't-rin', p: [9, 0, 5], ry: 0, final: true });
      assert.deepEqual(await go('behind'), await go('nowhere'));

      // what a floor holds is told anew when the map is read with another place on it
      const again = mio.next('floors');
      t.table.mapRead({ ...MAP, step: 1, stairs, floors: [{ id: 'up', y: 3, walls: [], view: { ...view, places: [...places, { id: 'chest', name: 'Сундук', note: '', at: [1, 1] }] } }] });
      assert.equal(((await again)[0] as FloorsView).floors[0].places.length, 2);
    } finally {
      await t.close();
    }
  });

  test('by the stairs a figurine comes onto the floor: its height is gone, and one press of the GM gives back both', async () => {
    const stairs = [{ id: 'steps', floor: null, at: [5, 8] as [number, number], to: { floor: 'up', at: [5, 8] as [number, number] } }];
    const view = { name: 'Чердак', image: '/up', picture: { w: 2, h: 1 }, places: [] };
    const { t } = await open('walls-stairs-height', { ...MAP, step: 1, stairs, floors: [{ id: 'up', y: 3, walls: [], view }] });
    try {
      const [gm, mio] = [await joinGm(t), await join(t, 'Мио')];
      const seen = async () => (await join(t, 'Мио')).snapshot.table.tokens.find((x) => x.id === 't-rin');
      await gm.request('token:move', { id: 't-rin', p: [5, 0, 7], ry: 0, final: true });
      assert.ok((await gm.request('token:patch', { id: 't-rin', height: 30 })).ok);
      assert.equal((await seen())?.height, 30);
      const told = [gm, mio].map((c) => c.next('delta'));
      const up = await gm.request('stairs:go', { place: 'steps', token: 't-rin' });
      assert.ok(up.ok);
      for (const [d] of await Promise.all(told)) {
        const token = (d as Delta).tokens?.find((x) => x.id === 't-rin');
        assert.deepEqual([token?.p[1], token !== undefined && 'height' in token], [3, false], 'the open pages are told');
      }
      assert.deepEqual([(await seen())?.p[1], (await seen())?.height], [3, undefined]);
      const top = (gm.all('undo').at(-1)?.[0] as UndoHead).back;
      assert.ok(top);
      const back = await gm.request('undo:step', { n: top.n });
      assert.ok(back.ok && back.done);
      const now = await seen();
      assert.deepEqual([now?.p, now?.height], [[5, 0, 7], 30]);
      // a figurine on the floor gets no change of its own: a move is all there is
      await gm.request('token:patch', { id: 't-rin', height: 0 });
      const deltas = mio.all('delta').length;
      assert.ok((await gm.request('stairs:go', { place: 'steps', token: 't-rin' })).ok);
      assert.equal(mio.all('delta').slice(deltas).some(([d]) => (d as Delta).tokens?.some((x) => x.id === 't-rin')), false);
    } finally {
      await t.close();
    }
  });

  test('the heights a player names answer alike, whether a floor hides there or not', async () => {
    const tried = async (name: string, floors: WallMap['floors']): Promise<unknown[]> => {
      const clock = fakeClock();
      const { t } = await open(name, { ...MAP, floors }, { clock: clock.now });
      const out: unknown[] = [];
      try {
        const [gm, mio] = [await joinGm(t), await join(t, 'Мио')];
        for (const y of [1, 2.6, 3, 3.4, 4.6, 9]) {
          out.push(await mio.request('token:move', { id: 't-rin', p: [4, y, 5], ry: 0, final: true }));
          const cast = gm.next('cast');
          const { cast: _, id: _i, at: _a, ...said } = await mio.request('cast', { ability: 'blast', caster: 't-rin', aim: { token: null, point: [6, y, 5], targets: [], dest: null } }) as Record<string, unknown>;
          out.push(said, ((await cast)[0] as CastEvent).point);
          // a mark waits in the lane of the requests, which the answer of `sync` goes round
          const marked = mio.next('mark');
          mio.emit('mark', { p: [4, y, 4] });
          await marked;
          clock.advance(400);
        }
        out.push(mio.all('mark').map(([m]) => (m as { p: number[] }).p), gm.all('token:move').map(([m]) => (m as TokenMove).p));
      } finally {
        await t.close();
      }
      return out;
    };
    const plain = await tried('walls-heights-none', undefined);
    assert.deepEqual((plain.at(-2) as number[][]).map((p) => p[1]), [1, 0, 0, 0, 0, 0]);
    assert.deepEqual(await tried('walls-heights', [{ id: 'up', y: 3, walls: [] }, { id: 'top', y: 6, walls: [] }]), plain);
  });

  test('the fog drawn by hand lies on the lowest floor; a floor set higher takes what stands on it along, one taken off is forgotten', async () => {
    const at = (y: number): WallMap => ({ ...MAP, floors: [{ id: 'up', y, walls: [] }] });
    const { t, dir } = await open('walls-floors-lift', at(3));
    try {
      const gm = await joinGm(t);
      await gm.request('token:move', { id: 't-rin', p: [15, 3, 5], ry: 0, final: true });
      await gm.request('token:move', { id: 't-kei', p: [14, 3, 5], ry: 0, final: true });
      await gm.request('sketch:draw', { color: 0, points: [[14, 4, 3], [15, 4, 3]] });
      await gm.request('mask:set', { op: { kind: 'fill', base: 'closed' } });
      const seen = async () => (await join(t, 'Мио')).snapshot;
      assert.deepEqual(ids(await seen()), ['t-kei', 't-rin'], 'the fog below does not hide Kei up here');

      assert.equal(t.table.floorTaken('up'), true);
      const lift = floorShift([{ id: 'up', y: 3 }], [{ id: 'low', y: 2.5 }, { id: 'up', y: 5 }]);
      await t.table.resizing(async () => {
        await t.table.fitMap(stretch(1, 1, lift));
        t.table.mapRead({ ...MAP, floors: [{ id: 'low', y: 2.5, walls: [] }, { id: 'up', y: 5, walls: [] }] });
      });
      const now = await seen();
      assert.deepEqual(now.table.tokens.map((x) => x.p[1]), [5, 5]);
      assert.equal(now.sketch?.[0].parts[0][0][2], 5);
      assert.deepEqual([t.table.floorTaken('up'), t.table.floorTaken('low')], [true, false]);

      await t.table.resizing(async () => {
        await t.table.fitMap(stretch(1, 1, floorShift([{ id: 'low', y: 2.5 }, { id: 'up', y: 5 }], [])));
        t.table.mapRead(MAP);
      });
      assert.deepEqual((await joinGm(t)).snapshot.table.tokens.map((x) => x.p[1]), [0, 0, 0]);
    } finally {
      await t.close();
    }
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'walls', 'example.json'), 'utf8')).floors, undefined);
  });

  test('floors without a wall: what stands above shows once the floor is known; a line lies on the floor it was drawn on', async () => {
    const { t } = await open('walls-floors-open', { walls: [], w: 20, h: 10, entry: [1, 1], floors: [{ id: 'up', y: 3, walls: [], view: { name: 'Чердак', image: 'whole', small: 'less', picture: { w: 2, h: 1 }, places: [] } }] });
    try {
      const [gm, mio] = [await joinGm(t), await join(t, 'Мио')];
      assert.equal('walls' in mio.snapshot, false);
      const gone = mio.next('delta');
      await gm.request('token:move', { id: 't-shade', p: [15, 3, 5], ry: 0, final: true });
      assert.deepEqual(((await gone)[0] as Delta).gone?.tokens, ['t-shade']);
      await gm.request('sketch:draw', { color: 0, points: [[1, 1, 3], [2, 2, 3]] });
      await gm.request('sketch:draw', { color: 0, points: [[1, 1], [2, 2]] });
      const parts = async () => (await join(t, 'Мио')).snapshot.sketch?.map((l) => l.parts[0][0]);
      assert.deepEqual(await parts(), [[1, 1]]);
      const back = mio.next('delta');
      const told = mio.next('floors');
      assert.doesNotMatch(JSON.stringify(mio.snapshot), /whole|less/);
      await gm.request('floor:show', { id: 'up', on: true });
      // the player hears of the smaller copy alone, and no sooner than of the floor
      const pictures = (f: FloorsView | undefined) => f?.floors.map(({ image, small }) => [image, small]);
      assert.deepEqual(pictures((await told)[0] as FloorsView), [['less', undefined]]);
      assert.deepEqual(pictures((await joinGm(t)).snapshot.floors), [['whole', 'less']]);
      assert.match(JSON.stringify((await back)[0]), /t-shade/);
      assert.deepEqual(await parts(), [[1, 1, 3], [1, 1]]);
      // a player who puts his figurine down does so by the entry, on the lowest floor
      await gm.request('token:remove', { ids: ['t-rin'] });
      const put = await mio.request('token:add', { char: 'rin', at: [[10, 3, 5]] });
      assert.ok(put.ok, JSON.stringify(put));
      assert.equal((await joinGm(t)).snapshot.table.tokens.find((x) => x.char === 'rin')?.p[1], 0);
    } finally {
      await t.close();
    }
  });
});
