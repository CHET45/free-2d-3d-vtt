import { PROTOCOL } from '../shared/protocol.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import type { CastPlan, SchemaHooks } from '../shared/hooks.ts';
import { nameKey } from '../shared/ids.ts';
import { LIMITS } from '../shared/limits.ts';
import { DEFAULT_SWITCHES } from '../shared/model.ts';
import type { Ability, Vec3 } from '../shared/model.ts';
import type { CastEvent, CastRequest, TokenMove } from '../shared/protocol.ts';
import type { Actor } from '../shared/view.ts';
import { createLiveCasts } from './casts.ts';
import { castEntries } from './journal.ts';
import type { LiveCast } from './casts.ts';
import { createFanout } from './fanout.ts';
import { castResolve } from './ops.ts';
import type { OpEnv, OpResult } from './ops.ts';
import type { SocketData, TableSocket } from './session.ts';
import {
  connectClient, fakeCast, fakeClock, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, sampleFx, scratch, startTable, testHooks, writeCampaign,
} from './testkit.ts';
import type { TestClient } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';

after(removeScratch);

const NOW = Date.UTC(2026, 10, 13, 21, 0, 0);
const GM: Actor = { role: 'gm' };
const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });
const MIO = player('Мио');
const KATYA = player('Катя');

function opEnv(hooks: SchemaHooks = testHooks()): OpEnv {
  let n = 0;
  return { now: () => NOW, newId: () => `cast${String(++n).padStart(8, '0')}`, random: () => 0.5, hooks };
}

/** Rin (Mio's) knows the strike and the dash; Kei is Katya's; the shade hides; the curse stands in the open. */
function table(): World {
  return memoryWorld({
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['strike', 'dash'] }),
      makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй' }),
      makeChar('shade', { kind: 'npc', unique: true, name: 'Тень' }),
      makeChar('curse', { kind: 'npc', unique: true, name: 'Проклятие', look: { ...makeChar('x').look, scale: 2 } }),
    ],
    tokens: [
      makeToken('t-rin', 'rin', { p: [0, 0, 0] }),
      makeToken('t-kei', 'kei', { p: [0, 0, 4] }),
      makeToken('t-shade', 'shade', { p: [4, 0, 0], hidden: true }),
      makeToken('t-curse', 'curse', { p: [-4, 0, 0], label: 'Большое проклятие' }),
    ],
    abilities: [
      makeAbility('strike'),
      makeAbility('dash', { target: { kind: 'point', relocate: 'caster' } }),
      makeAbility('secret-move', { name: 'Тайный приём', status: 'approved' }),
    ],
    settings: { ...DEFAULT_SWITCHES },
  });
}

const aimAt = (token: string | null, extra: Partial<{ point: Vec3 | null; targets: string[]; dest: Vec3 | null }> = {}) => ({
  token, point: extra.point ?? null, targets: extra.targets ?? [], dest: extra.dest ?? null,
});

function ok<T>(r: OpResult<T>): T {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.data;
}

const code = <T>(r: OpResult<T>) => (r.ok ? 'ok' : r.code);

describe('whom an ability takes', () => {
  test('nobody, only when it does a thing of its own and rolls nothing: one on oneself may heal, and a roll is for somebody', () => {
    const cases: Array<[string, Partial<Ability>, true | undefined]> = [
      ['a dash', { target: { kind: 'point', relocate: 'caster' } }, true],
      ['a dash with a blow', { target: { kind: 'point', relocate: 'caster' }, roll: { damage: '2d6' } }, undefined],
      ['the end of an effect', { target: { kind: 'self' }, does: { kind: 'end', of: 'strike' } }, true],
      ['on oneself, by its words alone', { target: { kind: 'self' } }, undefined],
      ['a point, by its words alone', { target: { kind: 'point' } }, undefined],
      ['an area that moves its caster', { target: { kind: 'point', relocate: 'caster', area: { shape: 'circle', radius: 10 } } }, undefined],
      ['a figurine', { target: { kind: 'token' }, does: { kind: 'end', of: 'strike' } }, undefined],
    ];
    for (const [what, set, alone] of cases) {
      const w = table();
      w.putAbility(makeAbility('strike', set));
      const aim = aimAt(set.target?.kind === 'token' ? 't-kei' : null, { point: set.target?.kind === 'point' ? [1, 0, 1] : null, dest: set.target?.kind === 'point' && set.target.relocate ? [1, 0, 1] : null });
      const done: { cast: LiveCast } = ok(castResolve(w, GM, { ability: 'strike', caster: 't-rin', aim }, opEnv(), 0));
      assert.equal(done.cast.alone, alone, what);
    }
  });
});

describe('rights by assignment', () => {
  test('a player casts an ability their character lists with their own figurine, draft or not', () => {
    const w = table();
    const { cast } = ok(castResolve(w, MIO, { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei') }, opEnv(), 0));
    assert.equal(cast.gm.by, 'Мио');
    assert.equal(cast.gm.name, 'Способность strike');
    assert.equal(cast.gm.gm?.ability, 'strike');
    assert.equal(cast.gm.gm?.audience, 'all');
    assert.ok(cast.players);
  });

  test('every refusal a player gets reads the same', () => {
    const w = table();
    const cases: CastRequest[] = [
      { ability: 'secret-move', caster: 't-rin', aim: aimAt('t-kei') },
      { ability: 'strike', caster: 't-kei', aim: aimAt('t-rin') },
      { ability: 'strike', caster: 't-shade', aim: aimAt('t-rin') },
      { ability: 'nothing', caster: 't-rin', aim: aimAt('t-kei') },
      { ability: 'strike', caster: 'nowhere', aim: aimAt('t-kei') },
      { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei'), dry: true },
      { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei'), dry: false },
      { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei'), fx: sampleFx() },
    ];
    for (const req of cases) assert.deepEqual(castResolve(w, MIO, req, opEnv(), 0), { ok: false, code: 'not-found' }, JSON.stringify(req));
  });

  test('the GM casts anything with any figurine, a hidden one included', () => {
    const w = table();
    const { cast } = ok(castResolve(w, GM, { ability: 'secret-move', caster: 't-shade', aim: aimAt('t-rin') }, opEnv(), 0));
    assert.equal(cast.gm.by, '');
    assert.equal(cast.gm.gm?.audience, 'gm');
    assert.equal(cast.players, null);
  });

  test('a figurine whose character is not loaded casts nothing', () => {
    const w = memoryWorld({ tokens: [makeToken('t-lost', 'lost')], abilities: [makeAbility('strike')] });
    assert.equal(code(castResolve(w, GM, { ability: 'strike', caster: 't-lost', aim: aimAt(null) }, opEnv(), 0)), 'not-found');
  });
});

describe('what the hook gets and what the server does with the plan', () => {
  test('the hook sees every figurine of the scene with height, base radius and the name players use', () => {
    const w = table();
    let seen: ReturnType<Parameters<SchemaHooks['cast']>[0]['token']>[] = [];
    let inputBy = '?';
    const hooks = testHooks({
      cast: (input, p, out) => {
        seen = ['t-rin', 't-shade', 't-curse', 'nowhere'].map((id) => input.token(id));
        inputBy = input.by;
        assert.equal(input.now, NOW);
        assert.equal(input.id, 'cast00000001');
        assert.equal(input.seed, 0x80000000);
        return fakeCast(input, p, out);
      },
    });
    ok(castResolve(w, MIO, { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei') }, opEnv(hooks), 0));
    assert.equal(inputBy, 'Мио');
    assert.deepEqual(seen[0], { id: 't-rin', p: [0, 0, 0], ry: 0, h: 1.7, r: 0.3, hidden: false, name: 'Рин' });
    assert.equal(seen[1], null, 'a figurine hidden from the player does not exist for his cast');
    assert.equal(seen[2]?.name, 'Большое проклятие');
    assert.equal(seen[2]?.h, 3.4);
    assert.equal(seen[2]?.r, 0.6);
    assert.equal(seen[3], null);
    ok(castResolve(w, GM, { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei') }, opEnv(hooks), 0));
    assert.equal(seen.at(1)?.hidden, true, 'the GM\'s sees it, hidden');
  });

  test('the height over the floor is a flat map\'s: one kept from there changes nothing in a scene of code', () => {
    for (const flat of [true, false]) {
      const w = table();
      w.putToken({ ...w.token('t-kei')!, height: 30 });
      let lift: number | undefined;
      const hooks = testHooks({ cast: (input, p, out) => { lift = input.token('t-kei')?.lift; return fakeCast(input, p, out); } });
      castResolve(w, GM, { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei') }, { ...opEnv(hooks), flat }, 0);
      assert.equal(lift, flat ? 30 * 0.3048 : undefined);
    }
  });

  test('the GM\'s unsaved fx is checked by the fx hook first and then played', () => {
    const w = table();
    const fx = sampleFx() as unknown as { blocks: Array<Record<string, unknown>> };
    fx.blocks[0].dur = 0.1;
    const { cast } = ok(castResolve(w, GM, { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei'), fx: fx as unknown as Ability['fx'] }, opEnv(), 0));
    assert.deepEqual(cast.gm.fx, fx);
    const refusing = testHooks({ fx: (_raw, _a, p, out) => (out.push({ path: `${p}/blocks/0/dur`, code: 'range', msg: 'too short', level: 'error' }), null) });
    const r = castResolve(w, GM, { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei'), fx: fx as unknown as Ability['fx'] }, opEnv(refusing), 0);
    assert.equal(code(r), 'bad-input');
    assert.equal(!r.ok && r.issues?.[0].path, '/fx/blocks/0/dur');
  });

  test('a plan the hook refuses, or a hook that throws, is bad input', () => {
    const w = table();
    const r = castResolve(w, MIO, { ability: 'strike', caster: 't-rin', aim: aimAt('nowhere') }, opEnv(), 0);
    assert.equal(code(r), 'bad-input');
    assert.equal(!r.ok && r.issues?.[0].path, '/aim/token');
    const throwing = testHooks({ cast: () => { throw new Error('boom'); } });
    const t = castResolve(w, MIO, { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei') }, opEnv(throwing), 0);
    assert.equal(!t.ok && t.issues?.[0].code, 'hook');
    const silent = testHooks({ cast: () => null });
    assert.equal(code(castResolve(table(), GM, { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei') }, opEnv(silent), 0)), 'bad-input');
  });

  test('the plugged-in hooks plan the cast', async () => {
    const { HOOKS } = await import('../shared/schema.ts');
    const w = table();
    w.putAbility({ ...w.ability('strike')!, range: 30 });
    const { cast } = ok(castResolve(w, GM, { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei') }, opEnv(HOOKS), 0));
    assert.equal(cast.gm.committed, true);
  });

  test('an aim past the range is refused with range for everyone; the GM dry preview still plays', async () => {
    const { HOOKS } = await import('../shared/schema.ts');
    const w = table();
    // Kei stands 4 m (13 ft) from Rin, the strike reaches 5 ft
    const before = w.token('t-rin')!.ry;
    assert.equal(code(castResolve(w, MIO, { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei') }, opEnv(HOOKS), 0)), 'range');
    assert.equal(code(castResolve(w, GM, { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei') }, opEnv(HOOKS), 0)), 'range');
    assert.equal(w.token('t-rin')!.ry, before);
    const { cast } = ok(castResolve(w, GM, { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei'), dry: true }, opEnv(HOOKS), 0));
    assert.ok((cast.gm.gm?.over ?? 0) > 7);
  });

  test('a ninth running cast is refused', () => {
    const w = table();
    assert.equal(code(castResolve(w, GM, { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei') }, opEnv(), LIMITS.liveCasts)), 'limit');
    assert.equal(code(castResolve(w, GM, { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei') }, opEnv(), LIMITS.liveCasts - 1)), 'ok');
  });
});

describe('audience and commit', () => {
  test('the caster turns to the aim and the table stores it; the event carries what was stored', () => {
    const w = table();
    const before = w.rev('token', 't-rin', 'public');
    const { cast, moved } = ok(castResolve(w, MIO, { ability: 'strike', caster: 't-rin', aim: aimAt('t-curse') }, opEnv(), 0));
    const ry = w.token('t-rin')!.ry;
    assert.equal(ry, -1.571);
    assert.equal(cast.gm.face, ry);
    assert.equal(cast.gm.committed, true);
    assert.deepEqual(moved?.p, [0, 0, 0]);
    // a commit is a move, and a move takes no revision
    assert.equal(w.rev('token', 't-rin', 'public'), before);
  });

  test('a relocating cast moves the caster; the GM moves it too', () => {
    const w = table();
    ok(castResolve(w, MIO, { ability: 'dash', caster: 't-rin', aim: aimAt(null, { point: [3, 0, 3], dest: [3.0004, 0, 3] }) }, opEnv(), 0));
    assert.deepEqual(w.token('t-rin')!.p, [3, 0, 3]);
    ok(castResolve(w, GM, { ability: 'dash', caster: 't-rin', aim: aimAt(null, { point: [5, 0, 5], dest: [5, 0, 5] }) }, opEnv(), 0));
    assert.deepEqual(w.token('t-rin')!.p, [5, 0, 5]);
  });

  test('a dry preview commits nothing', () => {
    const w = table();
    const { cast, moved } = ok(castResolve(w, GM, { ability: 'dash', caster: 't-rin', aim: aimAt(null, { point: [3, 0, 3], dest: [3, 0, 3] }), dry: true }, opEnv(), 0));
    assert.equal(cast.gm.committed, false);
    assert.equal(moved, null);
    assert.deepEqual(w.token('t-rin')!.p, [0, 0, 0]);
  });

  test('a commit outside the world is refused like a move', () => {
    const w = table();
    const r = castResolve(w, GM, { ability: 'dash', caster: 't-rin', aim: aimAt(null, { point: [3, 0, 3], dest: [5000, 0, 0] }) }, opEnv(), 0);
    assert.equal(code(r), 'bad-input');
    assert.deepEqual(w.token('t-rin')!.p, [0, 0, 0]);
  });

  test('the audience follows the plan, and a hidden caster always makes it GM only', () => {
    const w = table();
    const picked = ok(castResolve(w, GM, { ability: 'strike', caster: 't-rin', aim: aimAt('t-shade') }, opEnv(), 0));
    assert.equal(picked.cast.gm.gm?.audience, 'gm');
    const always: SchemaHooks = testHooks({
      cast: (input, p, out) => {
        const plan = fakeCast(input, p, out) as CastPlan;
        return { ...plan, audience: 'all' };
      },
    });
    const hidden = ok(castResolve(w, GM, { ability: 'strike', caster: 't-shade', aim: aimAt('t-rin') }, opEnv(always), 0));
    assert.equal(hidden.cast.gm.gm?.audience, 'gm');
    assert.equal(hidden.cast.players, null);
  });

  test('hidden area figurines stay in the GM part; the players\' copy has no GM part and no ability id', () => {
    const w = table();
    const { cast } = ok(castResolve(w, GM, { ability: 'secret-move', caster: 't-rin', aim: aimAt('t-kei', { targets: ['t-shade', 't-curse'] }) }, opEnv(), 0));
    assert.deepEqual(cast.gm.targets.map((t) => t.token), ['t-kei', 't-curse']);
    assert.deepEqual(cast.gm.gm?.hidden.map((t) => t.token), ['t-shade']);
    const players = cast.players!;
    assert.equal('gm' in players, false);
    assert.equal(JSON.stringify(players).includes('secret-move'), false);
    assert.equal(JSON.stringify(players).includes('t-shade'), false);
    assert.equal(cast.until, cast.gm.at + cast.gm.dur * 1000 + 1000);
    assert.equal(cast.gm.at, NOW + LIMITS.castLeadMs);
  });
});

describe('the save an ability asks for', () => {
  const cast = (over: Parameters<typeof makeChar>[1], roll?: object) => {
    const w = table();
    w.putChar({ ...w.char('rin')!, stats: [10, 10, 10, 10, 16, 10], ...over });
    w.putAbility(makeAbility('strike', { target: { kind: 'self' }, ...(roll ? { roll } : {}) }));
    return ok(castResolve(w, MIO, { ability: 'strike', caster: 't-rin', aim: aimAt(null) }, opEnv(), 0)).cast;
  };
  const roll = { damage: '8d6', save: { stat: 1, half: true } };

  test('is kept with the cast as the card and the caster\'s sheet have it now, and no copy of the cast tells it', () => {
    const c = cast({ ceAbility: 4 }, roll);
    assert.deepEqual(c.save, { stat: 1, half: true, dc: 8 + 2 + 3 });
    assert.ok(!('save' in (c.gm.gm ?? {})));
    assert.doesNotMatch(JSON.stringify([c.players, c.own ?? null, castEntries(c, String).players]), /"(save|dc|half)"/);
    assert.deepEqual(cast({ overrides: { ceDc: 17 } }, roll).save, { stat: 1, half: true, dc: 17 });
  });

  test('has no DC when the sheet names none, and is absent when the ability asks none', () => {
    assert.deepEqual(cast({}, roll).save, { stat: 1, half: true });
    assert.equal(cast({ ceAbility: 4 }, { damage: '1d10' }).save, undefined);
  });
});

test('a player casts the ability of an item while he holds it or wears it, and only of one he is shown', () => {
  const w = table();
  const c = w.char('rin')!;
  const wand = { id: 'wand', name: 'Жезл', qty: 1, where: 'bag' as const, worn: false, note: '', bonuses: [], attack: null, ability: 'secret-move', counter: null, by: '' };
  w.putAbility(makeAbility('secret-move', { target: { kind: 'self' } }));
  const cast = (over: object) => {
    w.putChar({ ...c, records: { ...c.records, inventory: { vis: {}, items: [{ ...wand, ...over }] } } });
    return code(castResolve(w, MIO, { ability: 'secret-move', caster: 't-rin', aim: aimAt(null) }, opEnv(), 0));
  };
  assert.equal(cast({}), 'not-found', 'in the bag');
  assert.equal(cast({ where: 'hands' }), 'ok');
  assert.equal(cast({ where: 'body', worn: true }), 'ok');
  assert.equal(cast({ where: 'hands', by: 'катя' }), 'not-found', 'an item somebody else kept to herself');
});

test('a cast knows that its dice heal, for the window of the GM', () => {
  const w = table();
  w.putAbility(makeAbility('strike', { target: { kind: 'self' }, roll: { damage: '2d8+3', heals: true } }));
  const { cast } = ok(castResolve(w, MIO, { ability: 'strike', caster: 't-rin', aim: aimAt(null) }, opEnv(), 0));
  assert.equal(cast.deals, 'heal');
  const { gm, players } = castEntries(cast, String);
  assert.deepEqual([gm.gm?.onSelf, gm.gm?.ability, gm.targets], [true, 'strike', []], 'on whom it is, though it names nobody');
  assert.doesNotMatch(JSON.stringify(players), /onSelf|"strike"/);
  w.putAbility(makeAbility('strike', { target: { kind: 'self', area: { shape: 'circle', radius: 10 } }, roll: { damage: '2d8+3', heals: true } }));
  assert.equal(ok(castResolve(w, MIO, { ability: 'strike', caster: 't-rin', aim: aimAt(null) }, opEnv(), 0)).cast.onSelf, undefined, 'an area takes whom it covers');
});

describe('who stands in the area of a player\'s cast out of his sight', () => {
  /** A ball of 20 ft (6.1 m): it covers the curse, Kei and the hidden shade. */
  function ball(): World {
    const w = table();
    w.putAbility(makeAbility('strike', { range: 100, target: { kind: 'point', area: { shape: 'circle', radius: 20 } } }));
    return w;
  }
  const aim = (targets: string[]) => aimAt(null, { point: [0, 0, 1], targets });
  const nameOf = (id: string) => ({ 't-shade': 'Тень', 't-kei': 'Кэй', 't-rin': 'Рин' })[id] ?? id;

  test('the GM alone is told, in his line of the journal; the cast itself, the players and the effects learn nothing', async () => {
    const { HOOKS } = await import('../shared/schema.ts');
    const { cast } = ok(castResolve(ball(), MIO, { ability: 'strike', caster: 't-rin', aim: aim(['t-kei']) }, opEnv(HOOKS), 0));
    assert.deepEqual(cast.also, ['t-shade'], 'the curse, which the player sees and did not name, is no news');
    assert.deepEqual(cast.gm.gm?.hidden, []);
    const lines = castEntries(cast, nameOf);
    assert.deepEqual(lines.gm.gm?.also, [{ token: 't-shade', name: 'Тень' }]);
    assert.equal(JSON.stringify([cast.gm, cast.players, cast.own ?? null, lines.players]).includes('shade'), false);
  });

  test('out of the area nobody is named; the GM aims for himself', async () => {
    const { HOOKS } = await import('../shared/schema.ts');
    const w = ball();
    w.putToken({ ...w.token('t-shade')!, p: [30, 0, 0] });
    assert.equal(ok(castResolve(w, MIO, { ability: 'strike', caster: 't-rin', aim: aim([]) }, opEnv(HOOKS), 0)).cast.also, undefined);
    assert.equal(ok(castResolve(ball(), GM, { ability: 'strike', caster: 't-rin', aim: aim([]) }, opEnv(HOOKS), 0)).cast.also, undefined);
  });

  test('the caster in the area of his own ball: the GM reads it, whoever cast; not in an area around himself, not when it carries him', async () => {
    const { HOOKS } = await import('../shared/schema.ts');
    const area = { shape: 'circle', radius: 20 } as const;
    const self = (by: Actor, target: Ability['target'], point: Vec3 | null) => {
      const w = ball();
      w.putAbility(makeAbility('strike', { range: 100, target }));
      const { cast } = ok(castResolve(w, by, { ability: 'strike', caster: 't-rin', aim: aimAt(null, { point, targets: [], ...(target.relocate ? { dest: point } : {}) }) }, opEnv(HOOKS), 0));
      const lines = castEntries(cast, nameOf);
      assert.equal(lines.players?.gm, undefined);
      return lines.gm.gm?.self;
    };
    for (const by of [MIO, GM]) {
      assert.equal(self(by, { kind: 'point', area }, [0, 0, 1]), true);
      assert.equal(self(by, { kind: 'point', area }, [20, 0, 0]), undefined);
      assert.equal(self(by, { kind: 'self', area }, null), undefined);
      assert.equal(self(by, { kind: 'point', area, relocate: 'caster' }, [0, 0, 1]), undefined);
    }
  });
});

describe('who is told', () => {
  function sockets(w: World) {
    const make = (actor: Actor) => {
      const got: Array<{ event: string; args: unknown[] }> = [];
      const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
      const emit = (event: string, ...args: unknown[]) => (got.push({ event, args: JSON.parse(JSON.stringify(args)) as unknown[] }), true);
      return { got, socket: { data, emit, volatile: { emit } } as unknown as TableSocket };
    };
    const gm = make(GM);
    const mio = make(MIO);
    const katya = make(KATYA);
    const watcher = make({ role: 'spectator' });
    const all = [gm, mio, katya, watcher];
    const fan = createFanout(w, () => all.map((s) => s.socket));
    for (const s of all) fan.attach(s.socket, s.socket.data.actor);
    return { fan, gm, mio, katya, watcher };
  }

  test('a cast for everyone: the GM gets its GM part, everyone else the copy without it', () => {
    const w = table();
    const s = sockets(w);
    const { cast, moved } = ok(castResolve(w, MIO, { ability: 'strike', caster: 't-rin', aim: aimAt('t-kei') }, opEnv(), 0));
    s.fan.cast(cast, moved);
    assert.ok((s.gm.got[0].args[0] as CastEvent).gm);
    for (const p of [s.mio, s.katya, s.watcher]) {
      assert.deepEqual(p.got.map((e) => e.event), ['cast']);
      assert.equal('gm' in (p.got[0].args[0] as CastEvent), false);
    }
  });

  test('a GM-only cast reaches GM screens; holders of a turned caster get the place as a final move', () => {
    const w = table();
    const s = sockets(w);
    const { cast, moved } = ok(castResolve(w, GM, { ability: 'strike', caster: 't-rin', aim: aimAt('t-shade') }, opEnv(), 0));
    s.fan.cast(cast, moved);
    assert.deepEqual(s.gm.got.map((e) => e.event), ['cast']);
    for (const p of [s.mio, s.katya, s.watcher]) {
      assert.deepEqual(p.got.map((e) => e.event), ['token:move']);
      const m = p.got[0].args[0] as TokenMove;
      assert.deepEqual(m, { id: 't-rin', p: [0, 0, 0], ry: w.token('t-rin')!.ry, final: true });
    }
  });

  test('a GM-only cast by a hidden caster tells players nothing at all', () => {
    const w = table();
    const s = sockets(w);
    const { cast, moved } = ok(castResolve(w, GM, { ability: 'strike', caster: 't-shade', aim: aimAt('t-rin') }, opEnv(), 0));
    s.fan.cast(cast, moved);
    for (const p of [s.mio, s.katya, s.watcher]) assert.equal(p.got.length, 0);
  });
});

describe('the live list', () => {
  const ev = (id: string, at: number): CastEvent => ({ id, at, dur: 1 } as CastEvent);
  const live = (id: string, players: boolean): LiveCast => ({ gm: ev(id, NOW), players: players ? ev(id, NOW) : null, until: NOW + 2000 });

  test('each viewer gets its version until the cast is over', () => {
    const casts = createLiveCasts();
    casts.add(live('a', true));
    casts.add(live('b', false));
    assert.deepEqual(casts.list(GM, NOW).map((e) => e.id), ['a', 'b']);
    assert.deepEqual(casts.list(MIO, NOW).map((e) => e.id), ['a']);
    assert.equal(casts.running(NOW + 1999), 2);
    assert.equal(casts.running(NOW + 2000), 0);
    assert.deepEqual(casts.list(GM, NOW + 2000), []);
  });

  test('stop forgets one or all and says what it removed', () => {
    const casts = createLiveCasts();
    casts.add(live('a', true));
    casts.add(live('b', false));
    casts.add(live('c', true));
    assert.deepEqual(casts.stop('b').map((c) => c.gm.id), ['b']);
    assert.deepEqual(casts.stop('zzz'), []);
    assert.deepEqual(casts.stop(null).map((c) => c.gm.id), ['a', 'c']);
    assert.equal(casts.running(NOW), 0);
  });
});

describe('a cast over the wire', () => {
  test('ack, the cast for each screen, a late joiner part-way, expiry, stop, and the cast bucket', async () => {
    const campaignDir = path.join(scratch('cast-wire'), 'campaign');
    writeCampaign(campaignDir, {
      chars: [
        makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['strike'] }),
        makeChar('shade', { kind: 'npc', unique: true, name: 'Тень' }),
      ],
      abilities: [makeAbility('strike')],
      table: { scene: 'example', tokens: [makeToken('t-rin', 'rin'), makeToken('t-shade', 'shade', { hidden: true, p: [3, 0, 0] })] },
    });
    const clock = fakeClock(NOW);
    const t = await startTable({ campaignDir, clock: clock.now });
    const clients: TestClient[] = [];
    try {
      const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
      const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
      const katya = await connectClient(t.url, { role: 'player', name: 'Катя', protocol: PROTOCOL });
      clients.push(gm, mio, katya);
      const ack = await mio.request('cast', { ability: 'strike', caster: 't-rin', aim: aimAt('t-rin') });
      assert.equal(ack.ok, true);
      assert.ok(ack.ok && ack.at === NOW + LIMITS.castLeadMs && ack.audience === 'all');
      await gm.sync();
      await katya.sync();
      const [forGm] = gm.all('cast')[0] as [CastEvent];
      const [forKatya] = katya.all('cast')[0] as [CastEvent];
      assert.equal(forGm.gm?.ability, 'strike');
      assert.equal('gm' in forKatya, false);
      assert.equal(mio.all('cast').length, 1);

      const late = await connectClient(t.url, { role: 'player', name: 'Юки', protocol: PROTOCOL });
      clients.push(late);
      assert.deepEqual(late.snapshot.casts.map((c) => c.id), [forGm.id]);
      assert.equal('gm' in late.snapshot.casts[0], false);

      const hidden = await gm.request('cast', { ability: 'strike', caster: 't-shade', aim: aimAt('t-rin') });
      assert.ok(hidden.ok && hidden.audience === 'gm');
      await katya.sync();
      assert.equal(katya.all('cast').length, 1);
      const gmLate = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
      clients.push(gmLate);
      assert.equal(gmLate.snapshot.casts.length, 2);
      assert.equal((await connectClient(t.url, { role: 'player', name: 'Ник', protocol: PROTOCOL }).then((c) => (clients.push(c), c))).snapshot.casts.length, 1);

      const stopped = await gm.request('cast:stop', { id: hidden.ok ? hidden.id : '' });
      assert.equal(stopped.ok, true);
      await katya.sync();
      await gm.sync();
      assert.equal(katya.all('cast:stop').length, 0);
      assert.equal(gm.all('cast:stop').length, 1);

      clock.advance(LIMITS.castLeadMs + 2001);
      const after = await connectClient(t.url, { role: 'player', name: 'Ира', protocol: PROTOCOL });
      clients.push(after);
      assert.deepEqual(after.snapshot.casts, []);

      const answers = [];
      for (let i = 0; i < 6; i++) answers.push(await mio.request('cast', { ability: 'strike', caster: 't-rin', aim: aimAt('t-rin') }));
      assert.deepEqual(answers.map((a) => (a.ok ? 'ok' : a.code)), ['ok', 'ok', 'ok', 'ok', 'rate', 'rate']);
    } finally {
      for (const c of clients) c.close();
      await t.close();
    }
  });
});
