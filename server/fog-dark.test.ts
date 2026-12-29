// Darkness under the fog of war of a 3D scene (shared/dark.ts, `placeLamps` of server/fog.ts): the range of a character,
// the lamps that burn, in a hand and behind a wall, put out and carried off, the time of day, a door; and that without
// the darkness nothing is any different.
//
// The scene: a hall 40 × 6 m, a closed store room behind its long wall (z 6.2 to 10), and at the far end of the hall a
// wall at x 30 with a door in it.

import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { after, test } from 'node:test';
import { defaultSettings } from '../shared/model.ts';
import type { Darkness, Mech, ObjectLight, SceneObject, SceneTime, Vec3 } from '../shared/model.ts';
import type { SightFrame, SightLamp } from '../shared/sight/file.ts';
import { withState } from '../shared/objects/mech.ts';
import { occludersOf, splittersOf } from '../shared/sight/occluders.ts';
import { createSight } from '../shared/sight/sight.ts';
import { sceneKit } from '../shared/sight/testkit.ts';
import type { Actor } from '../shared/view.ts';
import { hasBit } from './fog-cells.ts';
import { openFog } from './fog.ts';
import type { Fog } from './fog.ts';
import { record } from './objects-testkit.ts';
import { emptyTouched } from './ops.ts';
import type { Touched } from './ops.ts';
import type { Occluders, SightScene } from './sight.ts';
import { fakeClock, makeChar, makeToken, removeScratch, scratch } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';

after(removeScratch);

const MIO: Actor = { role: 'player', name: 'Мио', key: 'мио' };
const KATYA: Actor = { role: 'player', name: 'Катя', key: 'катя' };

const DOOR: Mech = { kind: 'door', hinge: [0, -0.5], angle: 1.5 };
const FRAMES: SightFrame[] = [
  { key: 'door', origin: [30, 0, 3], min: [-0.1, 0, -0.5], max: [0.1, 2.2, 0.5], mech: DOOR },
  { key: 'table', origin: [20, 0, 5], min: [-0.5, 0, -0.5], max: [0.5, 0.8, 0.5] },
];
const TRIS = (() => {
  const k = sceneKit();
  k.box([0, -0.2, 0], [40, 0, 10], 0.5);
  k.box([-0.2, 0, 0], [0, 3, 10]);
  k.box([40, 0, 0], [40.2, 3, 10]);
  k.box([0, 0, -0.2], [40, 3, 0]);
  k.box([0, 0, 10], [40, 3, 10.2]);
  k.box([0, 0, 6], [40, 3, 6.2]);
  k.box([29.9, 0, 0], [30.1, 3, 2.5]);
  k.box([29.9, 0, 3.5], [30.1, 3, 6]);
  k.box([29.9, 2.2, 2.5], [30.1, 3, 3.5]);
  return k.triangles();
})();

const TORCH: ObjectLight = { r: 6, tone: 'fire', on: true };
/** A torch: a stick 0.4 m high. */
const torch = (id: string, over: Partial<SceneObject> = {}, light: ObjectLight = TORCH): SceneObject => {
  const o = record(id, { body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.1, 0.4, 0.1], at: [0, 0, 0], color: '#808080' }] } } });
  return { ...o, traits: { ...o.traits, light }, ...over };
};
const inHand = (token: string): SceneObject['carrier'] => ({ kind: 'token', id: token, offset: [0, 0, 0], ry: 0 });
const doorIn = (v: string) => record('door', { body: { kind: 'piece' }, mech: DOOR, state: { v, from: v, since: 0 } });

interface Rig { w: World; fog: Fog; clock: ReturnType<typeof fakeClock>; refresh(): void }

/** Ilya (Мио) at the west end of the hall, Akira (Катя) 6 m from him, the shade 20 m away; without a thing that burns. */
async function rig(o: { dark?: Darkness; light?: SceneTime; objects?: SceneObject[]; lamps?: SightLamp[]; night?: boolean; door?: string } = {}): Promise<Rig> {
  const clock = fakeClock();
  const w = memoryWorld({
    chars: [
      makeChar('ilya', { kind: 'pc', owner: 'Мио', name: 'Илья' }), makeChar('akira', { kind: 'pc', owner: 'Катя', name: 'Акира' }),
      makeChar('shade', { kind: 'npc', owner: null, name: 'Тень' }),
    ],
    tokens: [makeToken('t-ilya', 'ilya', { p: [1, 0, 3] }), makeToken('t-akira', 'akira', { p: [7, 0, 5] }), makeToken('t-shade', 'shade', { p: [21, 0, 3] })],
    campaign: { ...defaultSettings(), fog: true, ...(o.dark === undefined ? {} : { dark: o.dark }) },
    clock: () => clock.now(),
  });
  if (o.light !== undefined) w.setSettings({ ...w.settings, light: o.light });
  w.setEnv({ ...w.env, objects: [doorIn(o.door ?? 'open'), ...(o.objects ?? [])] }, ['door']);
  const scene: SightScene = {
    hash: 'hall', triangles: TRIS, frames: new Map(FRAMES.map((f) => [f.key, f])),
    geometry: {
      mesh: { vertices: new Float32Array(0), indices: new Uint32Array(0), solids: new Uint32Array(0) } as never, origin: [0, 0, 0], frames: FRAMES,
      ...(o.lamps === undefined ? {} : { lamps: o.lamps }), ...(o.night ? { night: true as const } : {}),
    },
  };
  let occ: Occluders = { rev: 0, boxes: [], splitters: [] };
  const refresh = () => {
    const src = { origin: [0, 0, 0] as Vec3, frames: scene.frames };
    occ = { rev: occ.rev + 1, boxes: occludersOf(w.objects(), src), splitters: splittersOf(w.objects(), src) };
  };
  refresh();
  const dir = scratch('fog-dark');
  fs.mkdirSync(path.join(dir, 'tmp'), { recursive: true });
  const fog = openFog({
    world: w, sight: { current: () => scene, held: () => scene, occluders: () => occ, onChange: () => () => {} }, file: path.join(dir, 'fog', 'example.bin'), tmpDir: path.join(dir, 'tmp'),
    log: () => {}, notice: () => {}, clock: () => clock.now(), thread: false, saveMs: 20, tickMs: 5,
  });
  await fog.settled();
  return { w, fog, clock, refresh };
}

const NIGHT: Darkness = { when: 'night', range: 9 };
const dark = (over: Parameters<typeof rig>[0] = {}) => rig({ dark: NIGHT, light: 'night', ...over });

async function moveTo(r: Rig, id: string, p: Vec3, final = true): Promise<void> {
  r.w.putToken({ ...r.w.token(id)!, p }, { positionOnly: true, final });
  r.fog.move(id, final, r.clock.now());
  await r.fog.settled();
}
async function put(r: Rig, ...objects: SceneObject[]): Promise<ReturnType<Fog['update']>> {
  const ids = new Set(objects.map((x) => x.id));
  r.w.setEnv({ ...r.w.env, objects: [...r.w.env.objects.filter((x) => !ids.has(x.id)), ...objects] }, [...ids]);
  r.refresh();
  const t: Touched = { ...emptyTouched(), objects: ids };
  const told = r.fog.update(t, r.clock.now());
  await r.fog.settled();
  return told;
}

const SPLIT = splittersOf([doorIn('open')], { origin: [0, 0, 0], frames: new Map(FRAMES.map((f) => [f.key, f])) });
const cells = createSight(TRIS, { splitters: SPLIT });
const floorAt = (x: number, z: number): number => {
  const id = cells.cellOf([x, 0, z], [0, 1, 0]);
  assert.ok(id >= 0, `a cell at ${x}, ${z}`);
  return id;
};
const seesFloor = (r: Rig, x: number, z: number, who = MIO) => r.fog.cells(who)!.visible.includes(floorAt(x, z));
const knowsFloor = (r: Rig, x: number, z: number, who = MIO) => hasBit(r.fog.cells(who)!.explored, floorAt(x, z));
/** Everything the fog says to one player, to be compared. */
const told = (r: Rig, who = MIO) => {
  const c = r.fog.cells(who)!;
  return {
    cells: [...c.visible], explored: [...c.explored],
    keys: ['t:t-ilya', 't:t-akira', 't:t-shade', 'o:lamp'].map((k) => r.fog.verdict(who, k)), point: r.fog.seesPoint(who, [21, 0, 3]),
  };
};

test('without the darkness, with it off, or set for the night by day everything is as it was before', async () => {
  const lamp = torch('lamp', { p: [25, 0, 3] });
  const walk = async (o: Parameters<typeof rig>[0]) => {
    const r = await rig({ objects: [lamp], ...o });
    const out = [told(r), r.fog.status().dark];
    await moveTo(r, 't-ilya', [12, 0, 3]);
    out.push(told(r), told(r, KATYA));
    await r.fog.close();
    return out;
  };
  const before = await walk({});
  assert.deepEqual(await walk({ dark: { when: 'never', range: 9 }, light: 'night' }), before);
  assert.deepEqual(await walk({ dark: NIGHT }), before);
  assert.deepEqual(await walk({ dark: NIGHT, light: 'dusk' }), before);
  assert.deepEqual(await walk({ light: 'night' }), before);
});

test('in the dark a character sees within his range: figurines, surfaces and spots', async () => {
  const r = await dark();
  assert.equal(r.fog.status().dark, true);
  assert.equal(r.fog.verdict(MIO, 't:t-akira'), 'live', '6 m away');
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'none', '20 m away in a clear line');
  assert.equal(r.fog.seesPoint(MIO, [5, 0, 3]), true);
  assert.equal(r.fog.seesPoint(MIO, [21, 0, 3]), false, 'no cast is shown there either');
  assert.equal(seesFloor(r, 6, 3), true);
  assert.equal(seesFloor(r, 15, 3), false);
  assert.equal(knowsFloor(r, 15, 3), false, 'nor explored');
  await moveTo(r, 't-ilya', [13, 0, 3]);
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live');
  assert.equal(seesFloor(r, 1, 3), false);
  assert.equal(knowsFloor(r, 1, 3), true, 'the dark forgets nothing');
  assert.equal(knowsFloor(r, 6, 3), true, 'and what lay by the way is seen from the way');
  await r.fog.close();
});

test('night sight of the sheet: that character sees farther than the place lets the others', async () => {
  const r = await dark();
  r.w.putChar({ ...r.w.char('ilya')!, nightSight: 80 });
  r.fog.update({ ...emptyTouched(), chars: new Set(['ilya']) }, r.clock.now());
  await r.fog.settled();
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live');
  assert.ok(seesFloor(r, 23, 3) && !seesFloor(r, 28, 3));
  assert.ok(!seesFloor(r, 23, 3, KATYA), 'it is his alone');
  await r.fog.close();
});

test('a lamp shows from afar what stands in its light, and put out it shows nothing', async () => {
  const r = await dark({ objects: [torch('lamp', { p: [23, 0, 3] })] });
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live', 'he stands by the lamp');
  assert.equal(r.fog.verdict(MIO, 'o:lamp'), 'live', 'and so does the lamp itself');
  assert.equal(seesFloor(r, 21, 3), true);
  assert.equal(seesFloor(r, 13, 3), false, 'between the two it is dark');
  assert.equal(r.fog.seesPoint(MIO, [21, 0, 3]), true);
  // the shade steps out of the light: he is lost, and where he stood is seen empty
  await moveTo(r, 't-shade', [13, 0, 3]);
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'none');
  await moveTo(r, 't-shade', [21, 0, 3]);
  const out = await put(r, torch('lamp', { p: [23, 0, 3] }, { ...TORCH, on: false }));
  assert.ok(out.tokens.has('t-shade'), 'told to the pages with the change');
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'ghost');
  assert.equal(r.fog.verdict(MIO, 'o:lamp'), 'ghost');
  assert.equal(seesFloor(r, 21, 3), false);
  assert.equal(knowsFloor(r, 21, 3), true, 'what it lit stays in the memory');
  await put(r, torch('lamp', { p: [23, 0, 3] }));
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live');
  // hidden by the GM, or gone, it lights nothing
  await put(r, torch('lamp', { p: [23, 0, 3], hidden: true }));
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'ghost');
  await r.fog.close();
});

test('a torch in a hand is seen from afar with its bearer, goes with him and lights the way he walks', async () => {
  const r = await dark({ objects: [torch('lamp', { carrier: inHand('t-shade') })] });
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live', 'the one who carries it');
  assert.equal(r.fog.verdict(MIO, 'o:lamp'), 'live');
  assert.equal(seesFloor(r, 23, 3), true, 'and the floor round him');
  await moveTo(r, 't-shade', [28, 0, 3]);
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live');
  assert.equal(seesFloor(r, 26, 3), true);
  assert.equal(seesFloor(r, 19, 3), false);
  await put(r, torch('lamp', { carrier: inHand('t-shade') }, { ...TORCH, on: false }));
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'ghost');
  // a hidden bearer shows nothing of himself, not by his light either
  await put(r, torch('lamp', { carrier: inHand('t-shade') }));
  r.w.putToken({ ...r.w.token('t-shade')!, hidden: true });
  r.fog.update({ ...emptyTouched(), tokens: new Set(['t-shade']) }, r.clock.now());
  await r.fog.settled();
  assert.equal(seesFloor(r, 26, 3), false);

  // in the hand of the character himself it is his range, on the way too
  await put(r, torch('lamp', { carrier: inHand('t-ilya') }, { ...TORCH, r: 14 }));
  assert.equal(seesFloor(r, 12, 3), true);
  assert.equal(r.fog.verdict(KATYA, 't:t-ilya'), 'live');
  assert.equal(seesFloor(r, 12, 3, KATYA), true, 'his light is hers as well');
  await r.fog.close();
});

test('a light moves when its bearer has arrived, not while he is dragged: a drag looks into no dark room', async () => {
  const r = await dark({ objects: [torch('lamp', { carrier: inHand('t-ilya') })] });
  await moveTo(r, 't-ilya', [21, 0, 4], false);
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'none');
  assert.equal(seesFloor(r, 21, 3), false);
  // something else changes meanwhile
  r.fog.update({ ...emptyTouched(), tokens: new Set(['t-akira']) }, r.clock.now());
  await r.fog.settled();
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'none');
  assert.equal(seesFloor(r, 21, 3), false);
  await moveTo(r, 't-ilya', [21, 0, 4]);
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live');
  await r.fog.close();
});

test('light does not pass through a wall, nor through a closed door', async () => {
  // the lamp burns in the store room, a step from the wall behind which the shade stands
  const r = await dark({ objects: [torch('lamp', { p: [21, 0, 7] })] });
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'none');
  assert.equal(seesFloor(r, 21, 5.5), false);
  assert.equal(r.fog.seesPoint(MIO, [21, 1, 5.5]), false);
  // past the door at x 30 it shines through while the door is open
  await moveTo(r, 't-shade', [28, 0, 3]);
  await put(r, torch('lamp', { p: [32, 0, 3] }));
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live');
  assert.equal(seesFloor(r, 28, 3), true);
  await put(r, withState(doorIn('open'), { v: 'closed', from: 'open', since: r.clock.now() }));
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'ghost');
  assert.equal(seesFloor(r, 28, 3), false);
  await put(r, doorIn('open'));
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live');
  assert.equal(seesFloor(r, 28, 3), true, 'the light of the lamp is counted anew, not kept with the door closed');
  await r.fog.close();
});

test('the time of day and the switch are followed at once; the scene’s own night holds until the GM chooses', async () => {
  const r = await rig({ dark: NIGHT });
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live');
  const at = async (light: SceneTime) => {
    r.w.setSettings({ ...r.w.settings, light });
    const t = r.fog.update({ ...emptyTouched(), settings: true }, r.clock.now());
    await r.fog.settled();
    return t;
  };
  assert.ok((await at('night')).tokens.has('t-shade'));
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'ghost');
  assert.equal(seesFloor(r, 21, 3), false);
  assert.equal(knowsFloor(r, 21, 3), true);
  await at('dusk');
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live');
  assert.equal(seesFloor(r, 21, 3), true);
  await at('day');
  r.w.setCampaign({ ...r.w.campaign, dark: { when: 'always', range: 9 } });
  r.fog.update({ ...emptyTouched(), campaign: true }, r.clock.now());
  await r.fog.settled();
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'ghost');
  r.w.setCampaign({ ...r.w.campaign, dark: { when: 'always', range: 25 } });
  r.fog.update({ ...emptyTouched(), campaign: true }, r.clock.now());
  await r.fog.settled();
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live', 'a longer range');
  assert.equal(seesFloor(r, 21, 3), true);
  await r.fog.close();

  const own = await rig({ dark: NIGHT, night: true });
  assert.equal(own.fog.verdict(MIO, 't:t-shade'), 'none');
  await own.fog.close();
});

test('the lamps a scene declares: one on the wall burns always, one on a thing goes with the thing', async () => {
  const r = await dark({ lamps: [{ at: [35, 2, 3], r: 4 }, { at: [20, 1, 5], r: 4, key: 'table' }] });
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'live', 'by the candle on the table as it was built');
  assert.equal(seesFloor(r, 34, 3), true, 'through the open door');
  const piece = record('table', { body: { kind: 'piece' } });
  // the GM moves the table 8 m to the west and turns it
  await put(r, { ...piece, p: [-8, 0, 0], ry: 1 });
  assert.equal(r.fog.verdict(MIO, 't:t-shade'), 'ghost');
  assert.equal(seesFloor(r, 12, 3.5), true);
  await put(r, { ...piece, gone: true });
  assert.equal(seesFloor(r, 12, 3.5), false);
  assert.equal(seesFloor(r, 34, 3), true);
  await r.fog.close();
});

test('the GM sees through the eyes of a character what his player gets; the way a hand led a figurine does not ask the dark', async () => {
  const r = await dark({ objects: [torch('lamp', { p: [23, 0, 3] })] });
  r.fog.watch('ilya', true);
  await r.fog.settled();
  const eyes = r.fog.eyes('ilya')!;
  assert.deepEqual(eyes.live, ['o:lamp', 't:t-akira', 't:t-ilya', 't:t-shade', ...eyes.live.filter((k) => k === 'o:table' || k === 'o:door')].sort());
  assert.deepEqual(r.fog.sides(MIO), r.fog.sides({ role: 'gm' }, 'ilya'));
  assert.equal(r.fog.walked([1, 0, 3], [], [28, 0, 3]), true);
  assert.equal(r.fog.walked([1, 0, 3], [], [21, 0, 8]), false);
  await r.fog.close();
});

test('a torch carried along a path is followed by the ticker', async () => {
  const r = await dark({ objects: [torch('lamp', { carrier: inHand('t-shade') })] });
  const t0 = r.clock.now();
  const segs = [{ kind: 'run' as const, points: [[21, 0, 3], [12, 0, 3]] as Vec3[], up: [0, 1, 0] as Vec3 }];
  r.w.putToken({ ...r.w.token('t-shade')!, p: [12, 0, 3], path: { t0, dur: 4000, segs } }, { positionOnly: true, final: true });
  r.fog.move('t-shade', true, t0);
  await r.fog.settled();
  assert.equal(seesFloor(r, 24, 3), true);
  r.clock.advance(5000);
  const end = Date.now() + 2000;
  while (seesFloor(r, 24, 3) && Date.now() < end) await new Promise((res) => setTimeout(res, 10));
  await r.fog.settled();
  assert.equal(seesFloor(r, 24, 3), false);
  assert.equal(seesFloor(r, 14, 3), true);
  await r.fog.close();
});
