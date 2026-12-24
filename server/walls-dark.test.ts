// Darkness on a flat map (`placeLamps` of server/walls.ts, the rule of shared/dark.ts): the range of the map and of a
// sheet, the lamps of the map and the things that burn, in a hand and behind a wall, a door, the floors, the time of
// day; and that a map without darkness is told as before.
//
// The map: 40 × 10 m, a corridor along the top (z 0 to 6) and a closed room under it (z 6 to 10), a wall across the
// corridor at x = 30 with a door in it.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { insidePolygon } from '../shared/mask.ts';
import type { MapWall } from '../shared/map2d.ts';
import { defaultSettings } from '../shared/model.ts';
import type { Id, ObjectLight, SceneObject, SceneTime, Vec3 } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { WallsView } from '../shared/protocol.ts';
import { printTable } from '../shared/stable-json.ts';
import type { Actor } from '../shared/view.ts';
import { record } from './objects-testkit.ts';
import { openBackups } from './store/backups.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import { openWalls } from './walls.ts';
import type { WallMap, Walls } from './walls.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';

after(removeScratch);

const MIO: Actor = { role: 'player', name: 'Мио', key: 'мио' };
const KATYA: Actor = { role: 'player', name: 'Катя', key: 'катя' };
const GM: Actor = { role: 'gm' };

const WALLS: MapWall[] = [
  { a: [0, 6], b: [40, 6] }, { a: [30, 0], b: [30, 2] }, { a: [30, 2], b: [30, 4], door: 'mid' }, { a: [30, 4], b: [30, 6] },
];
const DARK: WallMap = { walls: WALLS, w: 40, h: 10, sight: 4 };

const torch = (id: Id, p: Vec3, over: Partial<SceneObject> = {}, light: Partial<ObjectLight> = {}): SceneObject => {
  const o = record(id, { p });
  return { ...o, traits: { ...o.traits, light: { r: 5, tone: 'fire', on: true, ...light } }, ...over };
};
const inHand = (token: string): SceneObject['carrier'] => ({ kind: 'token', id: token, offset: [0, 0, 0], ry: 0 });

interface Rig {
  w: World;
  walls: Walls;
  light(at: SceneTime): boolean;
  /** Puts a figurine and lets the eyes follow; false: nobody sees otherwise. */
  move(id: Id, p: Vec3, inHand?: ReadonlySet<Id>): boolean;
  things(list: SceneObject[]): boolean;
  sees(a: Actor, id: Id): boolean;
}
/** Rin of Mio at the west end of the corridor, Kei of Katya 7 m from her, the shade 20 m away. */
async function rig(name: string, map: WallMap = DARK, objects: SceneObject[] = [], time?: SceneTime): Promise<Rig> {
  const root = scratch(name);
  const w = memoryWorld({
    chars: [makeChar('rin', { kind: 'pc', owner: 'Мио', name: 'Рин' }), makeChar('kei', { kind: 'pc', owner: 'Катя', name: 'Кэй' }), makeChar('shade', { kind: 'npc', owner: null, name: 'Тень' })],
    tokens: [makeToken('t-rin', 'rin', { p: [1, 0, 3] }), makeToken('t-kei', 'kei', { p: [8, 0, 3] }), makeToken('t-shade', 'shade', { p: [21, 0, 3] })],
    campaign: defaultSettings(),
  });
  w.setEnv({ ...w.env, objects }, []);
  let at = time;
  const walls = await openWalls({
    scene: 'cave', world: w, light: () => at, fog: { rev: () => 0, closed: () => false }, onNotice: () => {},
    env: { campaignDir: root, tmpDir: path.join(root, 'tmp'), backups: openBackups(path.join(root, 'backups'), Date.now), clock: Date.now, nextRev: () => 1, log: () => {}, pollMs: 0 },
  });
  walls.setMap(map);
  walls.follow(new Set());
  const follow = (hand: ReadonlySet<Id> = new Set()): boolean => walls.follow(hand);
  return {
    w, walls,
    light(next) {
      at = next;
      return follow();
    },
    move(id, p, hand) {
      w.putToken({ ...w.token(id)!, p });
      return follow(hand);
    },
    things(list) {
      w.setEnv({ ...w.env, objects: list }, list.map((x) => x.id));
      return follow();
    },
    sees: (a, id) => !walls.unseen(a, (w.token(id) ?? w.object(id))!.p, `${w.token(id) ? 't' : 'o'}:${id}`),
  };
}
const inSight = (v: Pick<WallsView, 'areas'> | null, x: number, z: number): boolean => v!.areas.some((a) => insidePolygon(a, x, z));
const explored = (v: Pick<WallsView, 'seen'>, x: number, z: number): boolean => {
  const i = Math.floor(z * 4) * v.seen.cols + Math.floor(x * 4);
  return (Buffer.from(v.seen.bits, 'base64')[i >> 3] & (1 << (i & 7))) !== 0;
};

describe('the dark on a flat map', () => {
  test('an enemy by a torch is seen from afar, one in the dark is not, and what is told ends with the light', async () => {
    const { walls, sees, things } = await rig('dark-torch');
    assert.equal(sees(MIO, 't-shade'), false);
    assert.equal(things([torch('fire', [23, 0, 3])]), true);
    assert.equal(sees(MIO, 't-shade'), true);
    assert.equal(sees(MIO, 'fire'), true);
    assert.equal(sees(MIO, 't-kei'), false, 'between them it is dark');
    const v = walls.view(MIO)!;
    assert.ok(inSight(v, 21, 3) && explored(v, 21, 3) && !inSight(v, 12, 3) && !explored(v, 12, 3));
    assert.ok(!inSight(v, 23, 7), 'the light goes through no wall');
    assert.equal(v.fade!.length, v.areas.length);
    assert.ok(v.fade!.every((runs) => runs.length > 0), 'each ends with the light somewhere');
    assert.doesNotMatch(JSON.stringify(v), /fire|lamp|"r"/, 'nor a word of what burns');
    // put out, and what was seen by its light stays known
    assert.equal(things([torch('fire', [23, 0, 3], {}, { on: false })]), true);
    assert.equal(sees(MIO, 't-shade'), false);
    assert.ok(explored(walls.view(MIO)!, 21, 3) && !inSight(walls.view(MIO)!, 21, 3));
    assert.equal(things([torch('fire', [23, 0, 3], {}, { on: false })]), false, 'and nothing is told twice');
  });

  test('a lamp behind a wall shows nothing; through a door it shines while the door is open', async () => {
    const { walls, sees, move } = await rig('dark-door', { ...DARK, lamps: [{ floor: null, at: [23, 8], r: 5 }, { floor: null, at: [32, 3], r: 6 }] });
    move('t-shade', [23, 0, 5.5]);
    assert.equal(sees(MIO, 't-shade'), false, 'the lamp of the room under the corridor');
    move('t-shade', [28, 0, 3]);
    assert.equal(sees(MIO, 't-shade'), false);
    assert.equal(walls.view(MIO)!.doors.length, 0);
    walls.setDoor('mid', true);
    walls.follow(new Set());
    assert.equal(sees(MIO, 't-shade'), true, 'the light falls through the doorway');
    assert.ok(inSight(walls.view(MIO)!, 32, 3), 'and the lamp itself is in sight');
    assert.deepEqual(walls.view(MIO)!.doors.map((d) => d.id), ['mid'], 'a door that is lit is seen from afar');
    walls.setDoor('mid', false);
    walls.follow(new Set());
    assert.equal(sees(MIO, 't-shade'), false);
  });

  test('a torch in a hand: its bearer sees by it, the others see him wherever he goes', async () => {
    const { walls, sees, move, things, w } = await rig('dark-hand', DARK, []);
    move('t-shade', [1, 0, 5]);
    move('t-kei', [7, 0, 3]);
    assert.equal(sees(MIO, 't-kei'), false);
    things([torch('fire', [0, 0, 0], { carrier: inHand('t-kei') }, { r: 7 })]);
    assert.ok(sees(MIO, 't-kei') && sees(KATYA, 't-rin'));
    // the bearer goes off: what he lights goes with him
    move('t-kei', [18, 0, 3]);
    assert.ok(sees(MIO, 't-kei') && !sees(KATYA, 't-rin'));
    assert.ok(inSight(walls.view(MIO)!, 14, 3) && !inSight(walls.view(MIO)!, 8, 3));
    // his way was lit by his own torch
    for (let x = 7; x <= 18; x++) assert.ok(explored(walls.view(KATYA)!, x, 1), `${x} m`);
    // a hidden figurine lights nothing
    w.putToken({ ...w.token('t-kei')!, hidden: true });
    walls.follow(new Set());
    assert.ok(!inSight(walls.view(MIO)!, 14, 3));
  });

  test('while a hand drags the bearer the light stays, and he is seen all the way', async () => {
    const { walls, sees, move, things } = await rig('dark-drag');
    things([torch('fire', [0, 0, 0], { carrier: inHand('t-shade') })]);
    assert.ok(sees(MIO, 't-shade'));
    const before = JSON.stringify(walls.view(MIO));
    assert.equal(move('t-shade', [12, 0, 3], new Set(['t-shade'])), false, 'nothing changes for anybody');
    assert.equal(JSON.stringify(walls.view(MIO)), before);
    assert.ok(sees(MIO, 't-shade'), 'the bearer is lit where the hand has him');
    assert.equal(move('t-shade', [12, 0, 3]), true);
    assert.ok(inSight(walls.view(MIO)!, 14, 3) && !inSight(walls.view(MIO)!, 21, 3));
  });

  test('night sight of the sheet: that character sees farther, and no less than the place lets everybody', async () => {
    const { walls, sees, w } = await rig('dark-sheet');
    assert.equal(sees(MIO, 't-kei'), false);
    w.putChar({ ...w.char('rin')!, nightSight: 60 });
    assert.equal(walls.follow(new Set()), true);
    assert.ok(sees(MIO, 't-kei') && !sees(MIO, 't-shade') && !sees(KATYA, 't-rin'));
    w.putChar({ ...w.char('rin')!, nightSight: 5 });
    walls.follow(new Set());
    assert.ok(inSight(walls.view(MIO)!, 4.5, 3), 'four metres are everybody’s');
  });

  test('dark at night alone: by day the map is as without the darkness, and what was seen by day is remembered', async () => {
    const open: WallMap = { walls: [], w: 40, h: 10, sight: 4, dark: 'night', lamps: [{ floor: null, at: [23, 3], r: 4 }] };
    const { walls, sees, light } = await rig('dark-night', open, [], 'day');
    assert.deepEqual([walls.active(), walls.view(MIO), sees(MIO, 't-shade')], [false, null, true]);
    assert.equal(light('dusk'), false, 'at dusk one still sees');
    assert.equal(light('night'), true);
    assert.ok(walls.active() && !sees(MIO, 't-kei') && sees(MIO, 't-shade'));
    assert.ok(explored(walls.view(MIO)!, 35, 8) && !inSight(walls.view(MIO)!, 35, 8));
    assert.equal(light('day'), true);
    assert.deepEqual([walls.active(), walls.view(MIO), sees(MIO, 't-kei')], [false, null, true]);
    assert.ok(walls.keeps());
  });

  test('a lamp belongs to its floor', async () => {
    const floors = [{ id: 'up', y: 3, walls: [] as MapWall[] }];
    const { walls, sees, move } = await rig('dark-floors', { ...DARK, floors, lamps: [{ floor: 'up', at: [21, 3], r: 5 }] });
    assert.equal(sees(MIO, 't-shade'), false, 'a lamp upstairs lights nothing down here');
    move('t-rin', [1, 3, 3]);
    assert.equal(sees(MIO, 't-shade'), false, 'he stands downstairs');
    move('t-shade', [21, 3, 3]);
    assert.ok(sees(MIO, 't-shade'));
    const v = walls.view(MIO)!;
    assert.deepEqual([v.areas.length, v.fade], [0, []]);
    assert.ok(inSight(v.floors![0], 21, 3) && v.floors![0].fade!.length === v.floors![0].areas.length);
    // a thing burns on the floor it lies on
    const other = await rig('dark-floors-thing', { ...DARK, floors }, [torch('fire', [21, 3, 3])]);
    assert.equal(other.sees(MIO, 't-shade'), false);
  });

  test('a map without the darkness is told as before, whatever burns on it', async () => {
    const lit = await rig('dark-none', { walls: WALLS, w: 40, h: 10, lamps: [{ floor: null, at: [20, 3], r: 5 }] }, [torch('fire', [10, 0, 3])], 'night');
    const plain = await rig('dark-none-plain', { walls: WALLS, w: 40, h: 10 });
    assert.deepEqual(lit.walls.view(MIO), plain.walls.view(MIO));
    assert.equal('fade' in plain.walls.view(MIO)!, false);
    assert.equal(lit.walls.view(GM)!.areas.length, 2);
  });
});

test('over the wire: the night falls, a torch is lit, and a player never hears of the lamps', async () => {
  const root = scratch('dark-wire');
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, {
    chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }), makeChar('shade', { kind: 'npc', unique: true, name: 'Тень' })],
    files: { 'tables/example.json': printTable({ scene: 'example', tokens: [makeToken('t-rin', 'rin', { p: [1, 0, 3] }), makeToken('t-shade', 'shade', { p: [21, 0, 3] })] }) },
  });
  const t = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), chronicle: false, map: { walls: [], w: 40, h: 10, sight: 4, dark: 'night', lamps: [{ floor: null, at: [35, 3], r: 3 }] } });
  try {
    const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
    const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
    assert.deepEqual(mio.snapshot.table.tokens.map((x) => x.id).sort(), ['t-rin', 't-shade']);
    assert.equal('walls' in mio.snapshot, false);

    const [fell, lost] = [mio.next('walls'), mio.next('delta')];
    gm.socket.emit('settings', { light: 'night' });
    const night = (await fell)[0] as WallsView;
    assert.equal(night.areas.length, 2, 'round the figurine and by the lamp far off');
    assert.match(JSON.stringify((await lost)[0]), /t-shade/);

    const lit = mio.next('walls');
    const made = await gm.request('object:set', { op: { kind: 'add', items: [{
      body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.1, 0.4, 0.1], at: [0, 0, 0], color: '#808080' }] } },
      name: 'Факел', p: [20, 0, 3], traits: { light: { r: 5, tone: 'fire', on: true } },
    }] } });
    assert.ok(made.ok, JSON.stringify(made));
    assert.ok(inSight((await lit)[0] as WallsView, 21, 3));
    const again = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
    assert.deepEqual(again.snapshot.table.tokens.map((x) => x.id).sort(), ['t-rin', 't-shade'], 'the shade stands by the torch');
    for (const c of [gm, mio, again]) c.close();
  } finally {
    await t.close();
  }
});
