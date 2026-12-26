// The order of turns for a player who lost an enemy from sight: one he met stays in it as he last saw it, with no word of
// what became of it since; one he never saw, or the GM hid, is not told of. Under the fog of war of a 3D scene and past
// the walls, in the dark and on another floor of a flat map. What must not leak is looked for in all his page ever got.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { defaultSettings } from '../shared/model.ts';
import type { Vec3 } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Delta, FogStatus } from '../shared/protocol.ts';
import { encodeSight } from '../shared/sight/file.ts';
import { buildSolids } from '../shared/sight/solids.ts';
import type { TurnView } from '../shared/view.ts';
import { twoRooms } from './fog-testkit.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient, TestTable } from './testkit.ts';
import type { WallMap } from './walls.ts';

after(removeScratch);

const chars = () => [
  makeChar('ilya', { kind: 'pc', owner: 'Мио', name: 'Илья' }), makeChar('rin', { kind: 'pc', owner: 'Катя', name: 'Рин' }),
  makeChar('guard', { kind: 'npc', name: 'Страж' }), makeChar('lurker', { kind: 'npc', name: 'Засада' }),
];
const player = (t: TestTable, name: string) => connectClient(t.url, { name, protocol: PROTOCOL });
const master = (t: TestTable) => connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });

async function ok(c: TestClient, event: Parameters<TestClient['request']>[0], req: unknown) {
  const r = await c.request(event, req);
  assert.equal(r.ok, true, `${event}: ${JSON.stringify(r)}`);
}
const go = (c: TestClient, id: string, p: Vec3, final = true) => ok(c, 'token:move', { id, p, ry: 0, final });

/** The order as the page holds it: figurine by figurine, the name of one out of sight after it. */
async function order(gm: TestClient, c: TestClient) {
  await gm.sync();
  await c.sync();
  let turn: TurnView | undefined = c.snapshot.table.turn;
  for (const [d] of c.all('delta') as Array<[Delta]>) if (d.turn) turn = d.turn;
  const q = turn?.queue;
  return { at: q?.at ?? null, list: (q?.list ?? []).map((s) => (s.known ? `${s.token} ${s.known.name}` : s.token)), known: q?.list.flatMap((s) => s.known ?? []) ?? [], raw: q };
}
const heard = (c: TestClient) => JSON.stringify(c.events);

/** The order of turns with everybody in it, the guard first. */
async function begin(gm: TestClient) {
  await ok(gm, 'turn:set', { op: { kind: 'queue', on: true } });
  await ok(gm, 'turn:set', { op: { kind: 'join', tokens: ['t-ilya', 't-rin', 't-guard', 't-lurker'] } });
  for (const [token, init] of [['t-guard', 20], ['t-ilya', 15], ['t-lurker', 10], ['t-rin', 5]] as const) await ok(gm, 'turn:set', { op: { kind: 'init', token, init } });
}
/** Everything that may become of a figurine out of sight. */
async function befall(gm: TestClient) {
  await ok(gm, 'char:patch', { id: 'guard', set: { name: 'Король', look: { ...makeChar('x').look, color: '#123456' } } });
  await ok(gm, 'token:patch', { id: 't-guard', label: 'Мертвец' });
  await ok(gm, 'token:patch', { id: 't-guard', vitals: { hp: 0, hpMax: 10 } });
}
const NEWS = /Король|Мертвец|#123456/;

describe('the order of turns under the fog of war of a 3D scene', () => {
  const WEST: Vec3 = [1, 0, 1], DOORWAY: Vec3 = [5, 0, 2.5], EAST: Vec3 = [6, 0, 4.5];
  async function table() {
    const campaignDir = path.join(scratch('known-fog'), 'campaign');
    writeCampaign(campaignDir, {
      settings: { ...defaultSettings(), fog: true }, chars: chars(),
      table: { scene: 'example', tokens: [
        makeToken('t-ilya', 'ilya', { p: WEST }), makeToken('t-rin', 'rin', { p: [9, 0, 1] }), makeToken('t-guard', 'guard', { p: EAST, label: 'Страж 2' }), makeToken('t-lurker', 'lurker', { p: [8, 0, 4], hidden: true }),
      ] },
      files: { 'sight/example.bin': encodeSight({ mesh: buildSolids([twoRooms()]).mesh, origin: [0, 0, 0], frames: [] }) },
    });
    const start = async () => {
      const t = await startTable({ campaignDir });
      const gm = await master(t);
      while (!(gm.all('fog:status') as Array<[FogStatus]>).some(([s]) => s.geometry)) await wait(10);
      return { t, gm, mio: await player(t, 'Мио') };
    };
    return start;
  }

  test('a met enemy stays in it as last seen; nothing of a stranger, of a hidden one, of what came after', async () => {
    const start = await table();
    let { t, gm, mio } = await start();
    try {
      await begin(gm);
      await ok(gm, 'turn:set', { op: { kind: 'pass' } });
      assert.deepEqual(await order(gm, mio), { at: null, list: ['t-ilya'], known: [], raw: { at: null, list: [{ token: 't-ilya', init: 15 }] } }, 'the guard goes, and the player hears of nobody');
      assert.doesNotMatch(heard(mio), /guard|Страж|lurker|Засада|t-rin/);

      await go(mio, 't-ilya', DOORWAY);
      assert.deepEqual((await order(gm, mio)).list, ['t-guard', 't-ilya', 't-rin'], 'in sight: as ever');
      await go(mio, 't-ilya', WEST);
      const lost = await order(gm, mio);
      assert.deepEqual([lost.at, lost.list], ['t-guard', ['t-guard Страж 2', 't-ilya', 't-rin Рин']]);
      assert.deepEqual(Object.keys(lost.raw!.list[0]).sort(), ['known', 'token'], 'neither a number nor a place');
      assert.deepEqual(Object.keys(lost.known[0]).sort(), ['look', 'n', 'name', 'portrait']);
      assert.deepEqual(lost.known.map((k) => k.n), [2, undefined].slice(0, lost.known.length), 'the number that is in the name');

      await befall(gm);
      await go(gm, 't-guard', [7, 0, 0.6]);
      assert.deepEqual((await order(gm, mio)).known, lost.known);
      const late = await player(t, 'Мио');
      assert.deepEqual((await order(gm, late)).known, lost.known, 'a page opened anew is told the same');
      assert.doesNotMatch(heard(mio) + heard(late), NEWS);
      late.close();
      const wall = await player(t, '');
      assert.deepEqual((await order(gm, wall)).list, [], 'a screen without a character met nobody');
      assert.doesNotMatch(heard(wall), /t-guard|Страж/);
      wall.close();

      // the GM hides it: not told of, though met; shown again out of sight, it is what he remembers
      await ok(gm, 'token:patch', { id: 't-guard', hidden: true });
      assert.deepEqual((await order(gm, mio)).list, ['t-ilya', 't-rin Рин']);
      await ok(gm, 'token:patch', { id: 't-guard', hidden: false });
      assert.deepEqual((await order(gm, mio)).known, lost.known);
      assert.doesNotMatch(heard(mio), /lurker|Засада/);
      assert.doesNotMatch(heard(mio), NEWS);

      // seen again: its new name; led off while its old place is in sight, so that no trace of it is left
      await go(mio, 't-ilya', DOORWAY);
      await go(mio, 't-ilya', [8, 0, 2.5]);
      await go(mio, 't-ilya', [8, 0, 1]);
      assert.deepEqual((await order(gm, mio)).list, ['t-guard', 't-ilya', 't-rin']);
      await go(gm, 't-guard', [1, 0, 0.6]);
      assert.deepEqual((await order(gm, mio)).list, ['t-guard Мертвец', 't-ilya', 't-rin']);
    } finally {
      gm.close();
      mio.close();
      await t.close();
    }
    // the memory lives over a restart, the trace or none
    ({ t, gm, mio } = await start());
    try {
      assert.deepEqual((await order(gm, mio)).list, ['t-guard Мертвец', 't-ilya', 't-rin']);
      await ok(gm, 'fog:reset', { char: 'ilya' });
      assert.deepEqual((await order(gm, mio)).list, ['t-ilya', 't-rin'], 'forgotten with the fog');
      assert.equal((await order(mio, gm)).list.length, 4, 'the GM’s own order is whole');
    } finally {
      gm.close();
      mio.close();
      await t.close();
    }
  });
});

describe('the order of turns on a flat map', () => {
  /** 20 × 10 m cut in two at x = 10 with a door in the middle; Ilya left of it, the others right. */
  const MAP: WallMap = { walls: [{ a: [10, 0], b: [10, 4] }, { a: [10, 4], b: [10, 6], door: 'mid' }, { a: [10, 6], b: [10, 10] }], w: 20, h: 10 };
  function campaign(name: string) {
    const campaignDir = path.join(scratch(name), 'campaign');
    writeCampaign(campaignDir, { chars: chars(), table: { scene: 'example', tokens: [
      makeToken('t-ilya', 'ilya', { p: [5, 0, 5] }), makeToken('t-rin', 'rin', { p: [15, 0, 1] }), makeToken('t-guard', 'guard', { p: [15, 0, 5], label: 'Страж 2' }), makeToken('t-lurker', 'lurker', { p: [16, 0, 5], hidden: true }),
    ] } });
    return { campaignDir, start: async (map: WallMap) => {
      const t = await startTable({ campaignDir, sceneKind: '2d', chronicle: false, map });
      return { t, gm: await master(t), mio: await player(t, 'Мио') };
    } };
  }

  test('past the walls: met through an open door, remembered behind a closed one', async () => {
    const { campaignDir, start } = campaign('known-walls');
    let { t, gm, mio } = await start(MAP);
    const door = (open: boolean) => ok(gm, 'door:set', { id: 'mid', open });
    try {
      await begin(gm);
      await ok(gm, 'turn:set', { op: { kind: 'pass' } });
      assert.deepEqual((await order(gm, mio)).list, ['t-ilya']);
      assert.doesNotMatch(heard(mio), /guard|Страж|lurker|Засада/);

      await door(true);
      assert.deepEqual((await order(gm, mio)).list, ['t-guard', 't-ilya'], 'Рин stands aside of the doorway');
      await door(false);
      const lost = await order(gm, mio);
      assert.deepEqual([lost.at, lost.list], ['t-guard', ['t-guard Страж 2', 't-ilya']]);
      assert.deepEqual(Object.keys(lost.raw!.list[0]).sort(), ['known', 'token']);
      assert.deepEqual(Object.keys(lost.known[0]).sort(), ['look', 'n', 'name', 'portrait']);
      assert.deepEqual(lost.known.map((k) => k.n), [2, undefined].slice(0, lost.known.length), 'the number that is in the name');

      await befall(gm);
      await go(gm, 't-guard', [18, 0, 9]);
      assert.deepEqual((await order(gm, mio)).known, lost.known);
      const late = await player(t, 'Мио');
      assert.deepEqual((await order(gm, late)).known, lost.known);
      assert.doesNotMatch(heard(mio) + heard(late), NEWS);
      assert.doesNotMatch(heard(mio) + heard(late), /lurker|Засада|t-rin/);
      late.close();
      // fallen out of his sight it gets its turn as before; the lurker nobody met is stepped over between Илья and Рин
      const pass = async () => {
        await ok(gm, 'turn:set', { op: { kind: 'pass' } });
        return (await order(gm, mio)).at;
      };
      await ok(gm, 'token:patch', { id: 't-lurker', vitals: { hp: 0, hpMax: 10 } });
      assert.deepEqual([await pass(), await pass(), await pass()], ['t-ilya', 't-ilya', 't-guard']);
      await ok(gm, 'token:patch', { id: 't-guard', hidden: true });
      assert.deepEqual((await order(gm, mio)).list, ['t-ilya']);
      await ok(gm, 'token:patch', { id: 't-guard', hidden: false });
      assert.deepEqual((await order(gm, mio)).known, lost.known);
    } finally {
      gm.close();
      mio.close();
      await t.close();
    }
    const file = JSON.parse(fs.readFileSync(path.join(campaignDir, 'walls', 'example.json'), 'utf8')) as { met: Record<string, Record<string, { name: string }>> };
    assert.deepEqual([Object.keys(file.met.ilya), file.met.ilya['t-guard'].name], [['t-guard'], 'Страж 2']);

    ({ t, gm, mio } = await start(MAP));
    const katya = await player(t, 'Катя');
    try {
      const kept = await order(gm, mio);
      assert.deepEqual([kept.list, kept.known[0].n], [['t-guard Страж 2', 't-ilya'], 2], 'over a restart');
      // the character goes to another player with whom it met; what she saw later herself is newer
      assert.deepEqual((await order(gm, katya)).list, ['t-guard', 't-rin']);
      await ok(gm, 'char:patch', { id: 'ilya', set: { owner: 'Катя' } });
      assert.deepEqual((await order(gm, mio)).list, []);
      await ok(gm, 'char:patch', { id: 'ilya', set: { owner: 'Мио' } });
      assert.deepEqual((await order(gm, mio)).list, ['t-guard Страж 2', 't-ilya']);
      await ok(gm, 'walls:forget', {});
      assert.deepEqual((await order(gm, mio)).list, ['t-ilya']);
      assert.deepEqual((await order(gm, katya)).list, ['t-guard', 't-rin'], 'what is seen now stays');
      await ok(gm, 'token:remove', { ids: ['t-guard'] });
      assert.deepEqual((await order(gm, katya)).list, ['t-rin'], 'off the table, out of the order');
    } finally {
      for (const c of [gm, mio, katya]) c.close();
      await t.close();
    }
    const after = JSON.parse(fs.readFileSync(path.join(campaignDir, 'walls', 'example.json'), 'utf8')) as { met?: unknown };
    assert.equal(JSON.stringify(after.met ?? {}).includes('t-guard'), false, 'and out of the memory');
  });

  test('in the dark, met in passing in the hand of the GM; under the fog drawn by hand', async () => {
    const { t, gm, mio } = await campaign('known-dark').start({ walls: [], w: 20, h: 10, sight: 4 });
    try {
      await begin(gm);
      for (const x of [12, 8, 12]) await go(gm, 't-guard', [x, 0, 5], false);
      await go(gm, 't-guard', [15, 0, 5]);
      const lost = await order(gm, mio);
      assert.deepEqual(lost.list, ['t-guard Страж 2', 't-ilya']);
      await befall(gm);
      // comes near under the fog the GM drew: he does not see it, and is told nothing new
      await ok(gm, 'mask:set', { op: { kind: 'add', action: { kind: 'poly', mode: 'close', points: [[6, 4], [9, 4], [9, 6], [6, 6]] } } });
      await go(gm, 't-guard', [7, 0, 5]);
      assert.deepEqual((await order(gm, mio)).known, lost.known);
      assert.doesNotMatch(heard(mio), NEWS);
      await ok(gm, 'mask:set', { op: { kind: 'undo' } });
      assert.deepEqual((await order(gm, mio)).list, ['t-guard', 't-ilya']);
      await go(gm, 't-guard', [15, 0, 5]);
      assert.deepEqual((await order(gm, mio)).list, ['t-guard Мертвец', 't-ilya']);
    } finally {
      gm.close();
      mio.close();
      await t.close();
    }
  });

  test('on floors open to the sight: one gone up is remembered, one up there from the start is not told of', async () => {
    const { t, gm, mio } = await campaign('known-floors').start({ walls: [], w: 20, h: 10, floors: [{ id: 'up', y: 3, walls: [], view: { name: 'Чердак', image: 'x', picture: { w: 2, h: 1 }, places: [] } }] });
    try {
      await ok(gm, 'token:patch', { id: 't-lurker', hidden: false });
      await go(gm, 't-guard', [15, 3, 5]);
      await begin(gm);
      assert.deepEqual((await order(gm, mio)).list, ['t-guard Страж 2', 't-ilya', 't-lurker', 't-rin']);
      const again = await campaign('known-floors-up');
      const file = path.join(again.campaignDir, 'tables', 'example.json');
      const table = JSON.parse(fs.readFileSync(file, 'utf8')) as { tokens: Array<{ id: string; p: Vec3 }> };
      table.tokens.find((x) => x.id === 't-guard')!.p = [15, 3, 5];
      fs.writeFileSync(file, JSON.stringify(table));
      const up = await again.start({ walls: [], w: 20, h: 10, floors: [{ id: 'up', y: 3, walls: [] }] });
      await begin(up.gm);
      assert.deepEqual((await order(up.gm, up.mio)).list, ['t-ilya', 't-rin']);
      assert.doesNotMatch(heard(up.mio), /guard|Страж|lurker/);
      up.gm.close();
      up.mio.close();
      await up.t.close();
    } finally {
      gm.close();
      mio.close();
      await t.close();
    }
  });
});
