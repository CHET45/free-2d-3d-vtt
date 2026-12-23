import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TargetSpec } from '../ability.ts';
import { inArea, pointInArea } from '../fx/geometry.ts';
import type { ResolvedArea } from '../fx/geometry.ts';
import type { Issue } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import type { Ability, Vec2, Vec3, ZoneArea, ZoneLeave } from '../model.ts';
import type { CastEvent } from '../protocol.ts';
import { mulberry32 } from '../rng.ts';
import { FT } from '../units.ts';
import { objectBody } from '../validate.ts';
import { areaFromCast, areaOutline, inZone, zoneFromCast } from './zones.ts';
import { legacyOf } from './v1-kit.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

describe('areaOutline', () => {
  test('a circle becomes 32 points on its rim, or as many as asked', () => {
    const ring = areaOutline({ shape: 'circle', r: 2 });
    assert.equal(ring.length, 32);
    for (const [x, z] of ring) near(Math.hypot(x, z), 2);
    assert.equal(areaOutline({ shape: 'circle', r: 2 }, 8).length, 8);
  });
  test('a rectangle is centred, its length along the front', () => {
    const ring = areaOutline({ shape: 'rect', len: 4, w: 2 });
    assert.deepEqual(ring.map(([x, z]) => [x + 0, z + 0]).sort(), [[-1, -2], [-1, 2], [1, -2], [1, 2]].sort());
  });
  test('a cone starts at its apex and opens along the front', () => {
    const ring = areaOutline({ shape: 'cone', len: 5, half: 0.5 });
    assert.deepEqual(ring[0], [0, 0]);
    assert.ok(ring.length >= 4);
    for (const [x, z] of ring.slice(1)) {
      near(Math.hypot(x, z), 5);
      assert.ok(Math.abs(Math.atan2(x, z)) <= 0.5 + 1e-9);
    }
    near(Math.atan2(ring[1][0], ring[1][1]), -0.5);
    near(Math.atan2(ring[ring.length - 1][0], ring[ring.length - 1][1]), 0.5);
  });
  test('a line runs from the origin along the front', () => {
    const ring = areaOutline({ shape: 'line', len: 6, w: 1 });
    assert.deepEqual(ring.map(([x, z]) => [x + 0, z + 0]).sort(), [[-0.5, 0], [-0.5, 6], [0.5, 0], [0.5, 6]].sort());
  });
  test('a polygon is a copy of its points', () => {
    const pts: Vec2[] = [[0, 0], [2, 0], [0, 2]];
    const ring = areaOutline({ shape: 'poly', pts });
    assert.deepEqual(ring, pts);
    assert.notEqual(ring, pts);
    assert.notEqual(ring[0], pts[0]);
  });
});

const RESOLVED: ResolvedArea[] = [
  { shape: 'circle', c: [1, 2, 3], r: 4 },
  { shape: 'cone', apex: [1, 2, 3], dir: [0.6, 0.8], len: 9, half: 0.4 },
  { shape: 'line', from: [1, 2, 3], dir: [0, -1], len: 18, w: 1.5 },
  { shape: 'rect', c: [1, 2, 3], dir: [Math.SQRT1_2, Math.SQRT1_2], len: 6, w: 3 },
];

describe('areaFromCast', () => {
  test('a circle keeps its centre', () => {
    const z = areaFromCast(RESOLVED[0]);
    assert.deepEqual(z, { p: [1, 2, 3], ry: 0, area: { shape: 'circle', r: 4 } });
  });
  test('a cone keeps its apex and faces along its direction', () => {
    const z = areaFromCast({ shape: 'cone', apex: [1, 0, 2], dir: [1, 0], len: 9, half: 0.4 });
    assert.deepEqual(z.p, [1, 0, 2]);
    near(z.ry, Math.PI / 2);
    assert.deepEqual(z.area, { shape: 'cone', len: 9, half: 0.4 });
  });
  test('a line keeps its start', () => {
    const z = areaFromCast({ shape: 'line', from: [4, 1, 0], dir: [0, -1], len: 18, w: 1.5 });
    assert.deepEqual(z.p, [4, 1, 0]);
    near(Math.abs(z.ry), Math.PI);
    assert.deepEqual(z.area, { shape: 'line', len: 18, w: 1.5 });
  });
  test('a rectangle keeps its centre', () => {
    const z = areaFromCast(RESOLVED[3]);
    assert.deepEqual(z.p, [1, 2, 3]);
    near(z.ry, Math.PI / 4);
    assert.deepEqual(z.area, { shape: 'rect', len: 6, w: 3 });
  });
  test('the answer shares no array with the input', () => {
    const r = RESOLVED[0];
    assert.notEqual(areaFromCast(r).p, r.shape === 'circle' ? r.c : null);
  });
});

describe('inZone', () => {
  test('equals inArea of stage C on 200 seeded points for the four shared shapes', () => {
    const rnd = mulberry32(5);
    for (const a of RESOLVED) {
      const z = areaFromCast(a);
      let hits = 0;
      for (let i = 0; i < 200; i++) {
        // Half the points fall anywhere around the origin, half near the shape, where the edges are.
        const base = i % 2 === 0 ? [1, 2, 3] : pointInArea(a, rnd);
        const spread = i % 2 === 0 ? 20 : 4;
        const point: Vec3 = [base[0] + (rnd() - 0.5) * spread, base[1] + (rnd() - 0.5) * 8, base[2] + (rnd() - 0.5) * spread];
        const r = rnd() * 0.8;
        const want = inArea(a, point, r);
        if (want) hits++;
        assert.equal(inZone(z.area, z.p, z.ry, 1, point, r), want, `${a.shape} at ${point.join(', ')} r ${r}`);
      }
      assert.ok(hits > 3 && hits < 197, `${a.shape}: ${hits} of 200 inside`);
    }
  });

  test('a scale grows the area about its origin', () => {
    const area: ZoneArea = { shape: 'line', len: 3, w: 1 };
    assert.equal(inZone(area, [0, 0, 0], 0, 1, [0, 0, 5], 0), false);
    assert.equal(inZone(area, [0, 0, 0], 0, 2, [0, 0, 5], 0), true);
    assert.equal(inZone({ shape: 'circle', r: 1 }, [0, 0, 0], 0, 3, [2.5, 0, 0], 0), true);
  });

  test('is right for a concave polygon, turned, scaled, within its level', () => {
    const area: ZoneArea = { shape: 'poly', pts: [[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]] };
    const p: Vec3 = [10, 0, 10];
    assert.equal(inZone(area, p, 0, 1, [12, 0, 10.5], 0), true);
    assert.equal(inZone(area, p, 0, 1, [12, 0, 12], 0), false);
    assert.equal(inZone(area, p, 0, 1, [12, 0, 12], 0.9), false);
    assert.equal(inZone(area, p, 0, 1, [12, 0, 12], 1.01), true);
    assert.equal(inZone(area, p, 0, 1, [10.5, 3, 12], 0), true);
    assert.equal(inZone(area, p, 0, 1, [10.5, 3.1, 12], 0), false);
    assert.equal(inZone(area, p, 0, 1, [10.5, -3.1, 12], 0), false);
    assert.equal(inZone(area, p, Math.PI / 2, 2, [10 + 2 * 2, 0, 10 - 2 * 0.5], 0), true);
    assert.equal(inZone(area, p, Math.PI / 2, 2, [10 + 2 * 2, 0, 10 - 2 * 2], 0), false);
  });
});

const LOOK = { body: 'haze', pattern: 'flames', fill: 0.5, edge: 0.8, motion: 'drift' } as const;

function ability(target: TargetSpec): Pick<Ability, 'id' | 'name' | 'icon' | 'target'> {
  return { id: 'flame', name: 'Пламя', icon: { glyph: '🔥', color: '#FF6600' }, target };
}

function cast(over: Partial<CastEvent> = {}): CastEvent {
  return {
    id: 'c-1', at: 100_000, dur: 4, seed: 1, by: 'Мио', name: 'Пламя', icon: { glyph: '🔥', color: '#FF6600' },
    kind: 'point', area: { shape: 'circle', radius: 10 },
    caster: { token: 't-rin', p: [0, 0, 0], ry: 0, h: 1.7, r: 0.3 },
    targets: [], picked: false, point: [3, 0, 4], face: Math.PI / 2, move: null, committed: true,
    fx: { blocks: [] } as unknown as CastEvent['fx'],
    ...over,
  };
}

const OPTS = { hidden: false, id: 'z-1', char: 'rin' };

describe('zoneFromCast', () => {
  test('with every default', () => {
    const leaves: ZoneLeave = { look: { ...LOOK } };
    const z = zoneFromCast(leaves, ability({ kind: 'point', area: { shape: 'circle', radius: 10 } }), cast(), OPTS);
    assert.ok(z);
    // in the old shape; a cast's zone is its caster's to dismiss
    assert.deepEqual(legacyOf(z), {
      id: 'z-1',
      body: { kind: 'zone', area: { shape: 'circle', r: 3.048 }, h: 0.914, look: LOOK, color: '#ff6600' },
      tpl: null, base: null, name: 'Пламя', note: '', gmNotes: '',
      p: [3, 0, 4], ry: 0, s: 1, hidden: false, gone: false, solid: false, walk: false,
      hp: 0, hpMax: 0, tough: 0, shatter: false, aura: null, wreck: null, rounds: null,
      by: 'Мио', ability: 'flame', cast: { id: 'c-1', token: 't-rin', char: 'rin' }, since: 102_000,
      traits: { control: { who: ['rin'], may: ['dismiss'] } },
    });
    assert.notEqual(z.body.kind === 'zone' && z.body.look, leaves.look);
    const short = zoneFromCast(leaves, ability({ kind: 'point', area: { shape: 'circle', radius: 10 } }), cast({ dur: 10 }), OPTS);
    assert.equal(short?.since, 103_000);
  });

  test('with every member given', () => {
    const leaves: ZoneLeave = { look: { ...LOOK, body: 'wall' }, name: 'Стена огня', color: '#00aa00', height: 10, radius: 20, solid: true, rounds: 3, after: 0.5 };
    const z = zoneFromCast(leaves, ability({ kind: 'direction', area: { shape: 'line', length: 30, width: 5 } }), cast({ kind: 'direction' }), OPTS);
    assert.ok(z && z.body.kind === 'zone');
    assert.equal(z.name, 'Стена огня');
    assert.equal(z.body.color, '#00aa00');
    assert.equal(z.body.h, 3.048);
    assert.deepEqual(z.body.area, { shape: 'line', len: 9.144, w: 1.524 });
    assert.equal(z.body.look.body, 'wall');
    assert.deepEqual(z.p, [0, 0, 0]);
    near(z.ry, Math.round(Math.atan2(3, 4) * 1000) / 1000);
    assert.equal(z.solid, true);
    assert.deepEqual(legacyOf(z).rounds, { left: 3, of: 3 });
    assert.equal(z.since, 100_500);
  });

  test('for an ability without an area: a circle of radius at the aimed point', () => {
    const plain = zoneFromCast({ look: { ...LOOK } }, ability({ kind: 'token' }), cast({ area: null }), OPTS);
    assert.ok(plain && plain.body.kind === 'zone');
    assert.deepEqual(plain.body.area, { shape: 'circle', r: 1.524 });
    assert.deepEqual(plain.p, [3, 0, 4]);
    const wide = zoneFromCast({ look: { ...LOOK }, radius: 20 }, ability({ kind: 'point', area: null }), cast({ area: null }), OPTS);
    assert.ok(wide && wide.body.kind === 'zone');
    assert.deepEqual(wide.body.area, { shape: 'circle', r: 6.096 });
  });

  test('for a hidden audience', () => {
    const t: TargetSpec = { kind: 'point', area: { shape: 'circle', radius: 10 } };
    assert.equal(zoneFromCast({ look: { ...LOOK } }, ability(t), cast(), { ...OPTS, hidden: true })?.hidden, true);
    const gm = cast({ by: '', gm: { ability: 'flame', audience: 'gm', over: null, hidden: [] } });
    assert.equal(zoneFromCast({ look: { ...LOOK } }, ability(t), gm, OPTS)?.hidden, true);
    const all = cast({ gm: { ability: 'flame', audience: 'all', over: null, hidden: [] } });
    assert.equal(zoneFromCast({ look: { ...LOOK } }, ability(t), all, OPTS)?.hidden, false);
  });

  test('cast is filled from the event, the character as given', () => {
    const t: TargetSpec = { kind: 'self', area: { shape: 'circle', radius: 15 } };
    const z = zoneFromCast({ look: { ...LOOK } }, ability(t), cast({ id: 'c-9', caster: { token: 't-9', p: [5, 1, 5], ry: 0, h: 1, r: 0.3 } }), { ...OPTS, char: null });
    assert.ok(z);
    assert.deepEqual(legacyOf(z).cast, { id: 'c-9', token: 't-9', char: null });
    assert.deepEqual(z.p, [5, 1, 5]);
    assert.equal(legacyOf(z).by, 'Мио');
  });

  test('a long name is cut to LIMITS.objName', () => {
    const z = zoneFromCast({ look: { ...LOOK }, name: 'Я'.repeat(100) }, ability({ kind: 'token' }), cast(), OPTS);
    assert.equal(z?.name.length, LIMITS.objName);
  });

  test('a line of 300 ft, a circle of 120 ft, a cone of 180° and a height of 65 ft each leave a zone objectBody accepts', () => {
    const cases: Array<[TargetSpec, ZoneLeave]> = [
      [{ kind: 'direction', area: { shape: 'line', length: 300, width: 60 } }, { look: { ...LOOK } }],
      [{ kind: 'point', area: { shape: 'circle', radius: 120 } }, { look: { ...LOOK } }],
      [{ kind: 'direction', area: { shape: 'cone', length: 120, angle: 180 } }, { look: { ...LOOK } }],
      [{ kind: 'direction', area: { shape: 'rect', length: 120, width: 120 } }, { look: { ...LOOK } }],
      [{ kind: 'token' }, { look: { ...LOOK }, height: 65, radius: 196 }],
      [{ kind: 'token' }, { look: { ...LOOK }, height: 100, radius: 0.1 }],
    ];
    for (const [t, leaves] of cases) {
      const z = zoneFromCast(leaves, ability(t), cast({ point: [80, 0, 0], face: null }), OPTS);
      assert.ok(z);
      const out: Issue[] = [];
      const body = objectBody(structuredClone(z.body), '/body', out, {});
      assert.deepEqual(out, [], JSON.stringify(z.body));
      assert.deepEqual(body, z.body);
    }
    const line = zoneFromCast({ look: { ...LOOK } }, ability(cases[0][0]), cast({ point: [80, 0, 0] }), OPTS);
    assert.ok(line && line.body.kind === 'zone' && line.body.area.shape === 'line');
    assert.equal(line.body.area.len, LIMITS.zoneSize[1]);
    assert.deepEqual(line.p, [0, 0, 0]);
    near(line.ry, Math.round((Math.PI / 2) * 1000) / 1000);
    const tall = zoneFromCast({ look: { ...LOOK }, height: 65 }, ability({ kind: 'token' }), cast(), OPTS);
    assert.ok(tall && tall.body.kind === 'zone');
    assert.equal(tall.body.h, 19.812);
    const taller = zoneFromCast({ look: { ...LOOK }, height: 100 }, ability({ kind: 'token' }), cast(), OPTS);
    assert.ok(taller && taller.body.kind === 'zone');
    assert.equal(taller.body.h, LIMITS.zoneHeight[1]);
  });

  test('every number of the record is stored as a reader stores it', () => {
    const z = zoneFromCast({ look: { ...LOOK } }, ability({ kind: 'direction', area: { shape: 'cone', length: 17, angle: 53 } }), cast({ point: [1.23456, 0.1, 7.654321] }), OPTS);
    assert.ok(z && z.body.kind === 'zone' && z.body.area.shape === 'cone');
    const mm = (n: number) => Math.round(n * 1000) / 1000;
    assert.equal(z.body.area.len, mm(17 * FT));
    assert.equal(z.body.area.half, mm((53 * Math.PI) / 360));
    assert.equal(z.ry, mm(z.ry));
    assert.ok(z.ry > -Math.PI && z.ry <= Math.PI);
    for (const n of z.p) assert.equal(n, mm(n));
  });
});
