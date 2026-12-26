import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TargetSpec } from '../ability.ts';
import type { CastInput, CastToken } from '../hooks.ts';
import type { Issue } from '../issue.ts';
import { LIMITS } from '../limits.ts';
import type { Ability, Vec3 } from '../model.ts';
import type { AimData, CastRequest } from '../protocol.ts';
import { FT } from '../units.ts';
import { checkAim, prepareCast } from './cast.ts';
import { compileFx } from './compile.ts';
import type { FxSpec } from './types.ts';

const near = (a: number | null | undefined, b: number, eps = 1e-9) => assert.ok(typeof a === 'number' && Math.abs(a - b) <= eps, `${a} is not ${b}`);
const target = (json: string) => JSON.parse(json) as TargetSpec;
const fx = (json: string) => JSON.parse(json) as FxSpec;

const FX = fx(`{"blocks":[
  {"type":"projectile","id":"shot","to":"targets","dur":0.4,"note":"secret: the GM only","sfx":"whoosh"},
  {"type":"banner","at":"shot.hit","sub":"{caster}: {name}"},
  {"type":"text","at":"shot.hit","on":"target"}
]}`);

function ability(o: Partial<Ability> = {}): Ability {
  return {
    id: 'cursed-bolt', name: 'Проклятый заряд', icon: { glyph: '弾', color: '#5a6cff' }, description: '', source: null, gmNotes: '',
    cost: '', range: 60, target: target('{"kind":"token","area":{"shape":"circle","radius":10}}'), fx: FX, status: 'draft', remarks: [], ...o,
  };
}

const TOKENS: CastToken[] = [
  { id: 'caster', p: [0, 0, 0], ry: 0, h: 1.7, r: 0.3, hidden: false, name: 'Рин' },
  { id: 'picked', p: [0, 0, 6], ry: 1, h: 1.7, r: 0.3, hidden: false, name: 'Кэй' },
  { id: 'near', p: [0.5, 0, 6.5], ry: 0, h: 1.7, r: 0.3, hidden: false, name: 'Ближний' },
  { id: 'far', p: [2, 0, 8], ry: 0, h: 1.7, r: 0.3, hidden: false, name: 'Дальний' },
  { id: 'shade', p: [-1, 0, 6], ry: 0, h: 1.7, r: 0.3, hidden: true, name: 'Тень' },
  { id: 'veiled', p: [0, 0, 3], ry: 0, h: 1.7, r: 0.3, hidden: true, name: 'Скрытый' },
];

function input(req: Omit<Partial<CastRequest>, 'aim'> & { aim?: Partial<AimData> } = {}, o: Partial<CastInput> = {}): CastInput {
  const aim: AimData = { token: 'picked', point: null, targets: ['far', 'near', 'shade'], dest: null, ...req.aim };
  return {
    ability: ability(),
    request: { ability: 'cursed-bolt', caster: 'caster', ...req, aim },
    gm: false,
    by: 'Мио',
    token: (id) => TOKENS.find((t) => t.id === id) ?? null,
    now: 1_000_000,
    id: 'cast0001',
    seed: 42,
    ...o,
  };
}

function plan(i: CastInput) {
  const out: Issue[] = [];
  const p = prepareCast(i, '/aim', out);
  return { p, out };
}

describe('checkAim', () => {
  const TOKEN = target('{"kind":"token"}');
  const POINT = target('{"kind":"point","relocate":"caster"}');
  const DIRECTION = target('{"kind":"direction","area":{"shape":"cone","length":30,"angle":53}}');
  const SELF = target('{"kind":"self"}');
  test('kind token needs the picked id and no point', () => {
    assert.deepEqual(checkAim({ token: 'kei', point: null, targets: [], dest: null }, TOKEN), { token: 'kei', point: null, targets: [], dest: null });
    assert.equal(checkAim({ token: null, point: null, targets: [], dest: null }, TOKEN), null);
    assert.equal(checkAim({ token: 'kei', point: [0, 0, 0], targets: [], dest: null }, TOKEN), null);
    assert.equal(checkAim({ token: 'Kei!', point: null, targets: [], dest: null }, TOKEN), null);
  });
  test('kinds point and direction need a finite point within the world', () => {
    assert.ok(checkAim({ token: null, point: [1, 0, 2], targets: [], dest: [1, 0, 2] }, POINT));
    assert.equal(checkAim({ token: null, point: null, targets: [], dest: [1, 0, 2] }, POINT), null);
    assert.equal(checkAim({ token: null, point: [1, 0, NaN], targets: [], dest: [1, 0, 2] }, POINT), null);
    assert.equal(checkAim({ token: null, point: [LIMITS.world + 1, 0, 0], targets: [], dest: [1, 0, 2] }, POINT), null);
    assert.ok(checkAim({ token: null, point: [5, 0, 5], targets: ['a', 'b'], dest: null }, DIRECTION));
  });
  test('kind self aims at nothing', () => {
    assert.ok(checkAim({ token: null, point: null, targets: [], dest: null }, SELF));
    assert.equal(checkAim({ token: 'kei', point: null, targets: [], dest: null }, SELF), null);
  });
  test('dest exactly when the ability relocates', () => {
    assert.equal(checkAim({ token: null, point: [1, 0, 2], targets: [], dest: null }, POINT), null);
    assert.equal(checkAim({ token: 'kei', point: null, targets: [], dest: [0, 0, 0] }, TOKEN), null);
  });
  test('targets: distinct ids, at most LIMITS.castTargets', () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`);
    assert.ok(checkAim({ token: null, point: [0, 0, 0], targets: ids(LIMITS.castTargets), dest: null }, DIRECTION));
    assert.equal(checkAim({ token: null, point: [0, 0, 0], targets: ids(LIMITS.castTargets + 1), dest: null }, DIRECTION), null);
    assert.equal(checkAim({ token: null, point: [0, 0, 0], targets: ['a', 'a'], dest: null }, DIRECTION), null);
    assert.equal(checkAim({ token: null, point: [0, 0, 0], targets: 'a', dest: null }, DIRECTION), null);
  });
  test('only the four keys, and a fresh copy', () => {
    const aim = { token: null, point: [1, 0, 2] as Vec3, targets: [], dest: [1, 0, 2] as Vec3 };
    const copy = checkAim(aim, POINT);
    assert.ok(copy);
    assert.notEqual(copy.point, aim.point);
    assert.equal(checkAim({ ...aim, extra: 1 }, POINT), null);
    assert.equal(checkAim(5, POINT), null);
  });
});

describe('prepareCast', () => {
  test('a player\'s cast: the event, its audience and the turn to commit', () => {
    const { p, out } = plan(input());
    assert.deepEqual(out, []);
    assert.ok(p);
    const ev = p.event;
    assert.equal(ev.id, 'cast0001');
    assert.equal(ev.at, 1_000_000 + LIMITS.castLeadMs);
    assert.equal(ev.seed, 42);
    assert.equal(ev.by, 'Мио');
    assert.equal(ev.name, 'Проклятый заряд');
    assert.deepEqual(ev.icon, { glyph: '弾', color: '#5a6cff' });
    assert.equal(ev.kind, 'token');
    assert.deepEqual(ev.area, { shape: 'circle', radius: 10 });
    assert.deepEqual(ev.caster, { token: 'caster', p: [0, 0, 0], ry: 0, h: 1.7, r: 0.3 });
    assert.equal(ev.picked, true);
    assert.deepEqual(ev.point, [0, 0, 6]);
    near(ev.face, 0);
    assert.equal(ev.move, null);
    assert.equal(ev.committed, true);
    assert.equal(p.audience, 'all');
    assert.deepEqual(p.commit, { token: 'caster', p: null, ry: 0 });
    assert.equal(ev.gm?.ability, 'cursed-bolt');
    assert.equal(ev.gm?.audience, 'all');
  });

  test('targets: the picked one first, then the area by distance from its origin; a player\'s hidden ones are dropped', () => {
    const { p } = plan(input());
    assert.deepEqual(p?.event.targets.map((t) => t.token), ['picked', 'near', 'far']);
    assert.deepEqual(p?.event.gm?.hidden, []);
  });

  test('a GM\'s hidden area targets go to gm.hidden and do not change the length', () => {
    const { p } = plan(input({}, { gm: true, by: '' }));
    assert.deepEqual(p?.event.targets.map((t) => t.token), ['picked', 'near', 'far']);
    assert.deepEqual(p?.event.gm?.hidden.map((t) => t.token), ['shade']);
    assert.equal(p?.event.dur, plan(input()).p?.event.dur);
    assert.equal(p?.event.by, '');
  });

  test('the length is the compiled duration for the number of public targets', () => {
    const { p } = plan(input());
    const t = compileFx(p!.event.fx, { target: ability().target, main: '#5a6cff', targets: 3, seed: 42 });
    assert.equal(p?.event.dur, t.duration);
  });

  test('a hidden picked figurine: refused for a player, audience gm for a GM', () => {
    const hidden = plan(input({ aim: { token: 'veiled' } }));
    assert.equal(hidden.p, null);
    assert.ok(hidden.out.length > 0 && hidden.out.every((i) => i.level === 'error' && i.path.startsWith('/aim')));
    const gm = plan(input({ aim: { token: 'veiled' } }, { gm: true }));
    assert.equal(gm.p?.audience, 'gm');
    assert.equal(gm.p?.event.picked, false);
    assert.deepEqual(gm.p?.event.gm?.hidden.map((t) => t.token)[0], 'veiled');
  });

  test('a hidden caster makes the audience gm', () => {
    const { p } = plan(input({ caster: 'shade' }, { gm: true }));
    assert.equal(p?.audience, 'gm');
  });

  test('an unknown caster, an unknown picked figurine or an aim that does not fit is refused under the path', () => {
    for (const i of [input({ caster: 'nobody' }), input({ aim: { token: 'nobody' } }), input({ aim: { token: null, point: [0, 0, 1] } })]) {
      const { p, out } = plan(i);
      assert.equal(p, null);
      assert.ok(out.length > 0);
      for (const issue of out) assert.ok(issue.path.startsWith('/aim') && issue.level === 'error' && !/[а-яё]/i.test(issue.msg));
    }
  });

  test('at most LIMITS.castTargets public targets', () => {
    const many: CastToken[] = Array.from({ length: 20 }, (_, i) => ({ id: `m${i}`, p: [i * 0.01, 0, 6] as Vec3, ry: 0, h: 1.7, r: 0.3, hidden: false, name: '' }));
    const aimed = many.slice(0, 16).map((t) => t.id);
    const { p } = plan(input({ aim: { targets: aimed } }, { token: (id) => (id === 'caster' ? TOKENS[0] : id === 'picked' ? TOKENS[1] : many.find((t) => t.id === id) ?? null) }));
    assert.equal(p?.event.targets.length, LIMITS.castTargets);
    assert.equal(p?.event.targets[0].token, 'picked');
  });

  test('without an area the aimed targets are ignored', () => {
    const { p } = plan(input({}, { ability: ability({ target: target('{"kind":"token"}') }) }));
    assert.deepEqual(p?.event.targets.map((t) => t.token), ['picked']);
    assert.equal(p?.event.area, null);
  });

  test('kind self: the point is the caster, no facing, no commit', () => {
    const self = ability({ target: target('{"kind":"self"}'), range: null });
    const { p } = plan(input({ aim: { token: null, targets: [] } }, { ability: self }));
    assert.deepEqual(p?.event.point, [0, 0, 0]);
    assert.equal(p?.event.face, null);
    assert.equal(p?.commit, null);
    assert.deepEqual(p?.event.targets, []);
    assert.equal(p?.event.picked, false);
  });

  test('kind direction: the point is the far end and the caster turns to it', () => {
    const dir = ability({ target: target('{"kind":"direction","area":{"shape":"line","length":30,"width":5}}'), range: null });
    const { p } = plan(input({ aim: { token: null, point: [3, 0, 0], targets: [] } }, { ability: dir }));
    near(p?.event.point[0], 30 * FT);
    near(p?.event.face, Math.PI / 2);
    assert.equal(p?.event.gm?.over, null);
  });

  test('a relocating cast moves the caster to dest and commits it', () => {
    const step = ability({ target: target('{"kind":"point","relocate":"caster"}'), range: 30 });
    const { p } = plan(input({ aim: { token: null, point: [4, 0, 0], targets: [], dest: [4, 0, 0] } }, { ability: step }));
    assert.deepEqual(p?.event.move, { from: [0, 0, 0], to: [4, 0, 0] });
    assert.deepEqual(p?.commit, { token: 'caster', p: [4, 0, 0], ry: p?.event.face });
  });

  test('dry from a GM: committed false and no commit; from a player it is not honoured', () => {
    const gm = plan(input({ dry: true }, { gm: true }));
    assert.equal(gm.p?.event.committed, false);
    assert.equal(gm.p?.commit, null);
    const player = plan(input({ dry: true }));
    assert.equal(player.p?.event.committed, true);
  });

  test('{name} and {caster} are replaced and block notes are removed', () => {
    const { p } = plan(input());
    const blocks = p!.event.fx.blocks as unknown as Array<Record<string, unknown>>;
    assert.ok(blocks.every((b) => !('note' in b)));
    assert.equal(blocks[1].sub, 'Рин: Проклятый заряд');
    assert.equal(blocks[1].text, 'Проклятый заряд');
    assert.equal(blocks[2].text, 'Проклятый заряд');
    assert.ok(!JSON.stringify(p!.event).includes('secret'));
    assert.equal((ability().fx.blocks[0] as { note?: string }).note, 'secret: the GM only', 'the stored fx is untouched');
  });

  test('the range counts how high the caster and the figurine aimed at stand over their floor, a point of the ground none', () => {
    // 6 m apart on the map, the picked one 8 m up: 10 m through the air
    const lifted = (lifts: Record<string, number>) => (id: string): CastToken | null => {
      const t = TOKENS.find((x) => x.id === id);
      return t === undefined ? null : { ...t, ...(lifts[id] ? { lift: lifts[id] } : {}) };
    };
    const range = ability({ range: 8 / FT, target: target('{"kind":"token"}') });
    assert.equal(plan(input({ aim: { targets: [] } }, { ability: range })).p?.event.gm?.over, null);
    near(plan(input({ aim: { targets: [] } }, { ability: range, token: lifted({ picked: 8 }) })).p?.event.gm?.over ?? null, 10 / FT - 8 / FT, 1e-6);
    assert.equal(plan(input({ aim: { targets: [] } }, { ability: range, token: lifted({ picked: 8, caster: 8 }) })).p?.event.gm?.over, null, 'both as high');
    const ground = ability({ range: 8 / FT, target: target('{"kind":"point"}') });
    const atPoint = { token: null, point: [0, 0, 6] as Vec3, targets: [] };
    assert.equal(plan(input({ aim: atPoint }, { ability: ground })).p?.event.gm?.over, null);
    near(plan(input({ aim: atPoint }, { ability: ground, token: lifted({ caster: 8 }) })).p?.event.gm?.over ?? null, 10 / FT - 8 / FT, 1e-6);
    // whoever goes there himself keeps his height
    assert.equal(plan(input({ aim: { ...atPoint, dest: [0, 0, 6] as Vec3 } }, { ability: { ...ground, target: target('{"kind":"point","relocate":"caster"}') }, token: lifted({ caster: 8 }) })).p?.event.gm?.over, null);
  });

  test('over: feet beyond the range, null within half a foot of it', () => {
    const far = plan(input({ aim: { token: 'far', targets: [] } }, { ability: ability({ range: 20 }) }));
    near(far.p?.event.gm?.over ?? null, Math.hypot(2, 8) / FT - 20, 1e-6);
    assert.equal(far.p?.event.gm?.range, 20, 'and the range, for the line of the journal');
    const edge = plan(input({}, { ability: ability({ range: 6 / FT - 0.4 }) }));
    assert.equal(edge.p?.event.gm?.over, null);
    assert.ok(!('range' in (edge.p?.event.gm ?? {})));
    const none = plan(input({}, { ability: ability({ range: null }) }));
    assert.equal(none.p?.event.gm?.over, null);
  });

  test('pure: the same input gives the same plan', () => {
    assert.deepEqual(plan(input()).p, plan(input()).p);
  });
});

describe('what a player asks for and what the table believes', () => {
  const dash = ability({ range: 30, target: target('{"kind":"point","relocate":"caster"}'), fx: fx('{"blocks":[{"type":"dash"}]}') });
  const to = (dest: Vec3, o: Partial<CastInput> = {}) => plan(input({ aim: { token: null, point: [0, 0, 5], targets: [], dest } }, { ability: dash, ...o })).p?.commit?.p;
  test('the caster lands where the aim leads: the page tells the height of the floor, not another spot', () => {
    assert.deepEqual(to([0, 0, 5]), [0, 0, 5]);
    assert.deepEqual(to([0.2, -3, 5]), [0.2, -3, 5], 'the floor under the spot is lower');
    assert.deepEqual(to([40, 0, 40]), [0, 0, 5]);
    assert.deepEqual(to([0, 12, 5]), [0, 0, 5], 'nor onto the storey above');
    assert.deepEqual(to([40, 0, 40], { gm: true }), [40, 0, 40], 'the GM puts it where he likes');
  });
  test('a dash to a figurine ends beside it, whatever the request says', () => {
    const rush = ability({ range: 30, target: target('{"kind":"token","relocate":"caster"}'), fx: dash.fx });
    const p = plan(input({ aim: { targets: [], dest: [0, 0, 60] } }, { ability: rush })).p?.commit?.p;
    near(p?.[2], 5.4);
  });
  test('an area touches who stands in it: a far figurine named in the request is left out', () => {
    const small = ability({ target: target('{"kind":"token","area":{"shape":"circle","radius":5}}') });
    const names = (gm: boolean) => plan(input({ aim: { targets: ['near', 'away'] } }, {
      ability: small, gm, token: (id) => (id === 'away' ? { ...TOKENS[3], id, p: [30, 0, 30] } : TOKENS.find((t) => t.id === id) ?? null),
    })).p?.event.targets.map((t) => t.token);
    assert.deepEqual(names(false), ['picked', 'near']);
    assert.deepEqual(names(true), ['picked', 'near', 'away']);
  });
});
