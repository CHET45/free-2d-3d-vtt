// What a cast changes on the table besides its animation, through castResolve with the hooks the
// server really runs: a swap changes places of the caster and a figurine or a thing that holds cursed energy as one undoable step, a
// cast charges a thing, a choice spends cursed energy and grows the zone it leaves, a cast steps a rig state up, and
// lasting effects are extended or ended.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { HOOKS } from '../shared/schema.ts';
import { nameKey } from '../shared/ids.ts';
import { parseObjectsFile } from '../shared/validate.ts';
import { printObjects } from '../shared/stable-json.ts';
import type { Ability, Character, Id, ObjectsFile, Vec3 } from '../shared/model.ts';
import type { Actor } from '../shared/view.ts';
import { emptyObjects } from './objects.ts';
import { crate, LOOK, record } from './objects-testkit.ts';
import { objectSet } from './object-ops.ts';
import { castResolve, tokenPatch } from './ops.ts';
import type { OpEnv, OpResult } from './ops.ts';
import { makeAbility, makeChar, makeToken } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';
import { legacyOf } from '../shared/objects/v1-kit.ts';

const NOW = Date.UTC(2026, 10, 18, 20, 0, 0);
const GM: Actor = { role: 'gm' };
const MIO: Actor = { role: 'player', name: 'Мио', key: nameKey('Мио') };

function env(): OpEnv {
  let n = 0;
  return { now: () => NOW, newId: () => `does${String(++n).padStart(8, '0')}`, random: () => 0.5, hooks: HOOKS };
}

const CONTOUR = { blocks: [{ type: 'code', effect: 'contour', lasts: {} }] } as unknown as Ability['fx'];
const DANCE = { blocks: [{ type: 'code', effect: 'dance', lasts: { turns: 2, defense: 2 } }] } as unknown as Ability['fx'];

const ABILITIES: Ability[] = [
  makeAbility('swap-clap', { range: 60, target: { kind: 'token', objects: 'cursed' }, does: { kind: 'swap', at: 0.2 } }),
  makeAbility('imbue', { range: 60, target: { kind: 'token', objects: 'any' }, does: { kind: 'charge' } }),
  makeAbility('dome', {
    range: null,
    target: { kind: 'self', area: { shape: 'circle', radius: 5 } },
    choice: { kind: 'energy', counter: 'ce', min: 1, max: 'ce', area: 10, height: 10 },
    leaves: { look: { ...LOOK, body: 'dome' }, height: 10 },
  }),
  makeAbility('smash', { name: 'Рвётся к вратам: натиск', range: null, target: { kind: 'self' }, does: { kind: 'state', state: 'smash', n: 'up', max: 3 } }),
  makeAbility('smash-stop', { name: 'Рвётся к вратам: прекратить', range: null, target: { kind: 'self' }, does: { kind: 'state', state: 'smash', clear: true } }),
  makeAbility('dance', { range: null, target: { kind: 'self' }, fx: CONTOUR }),
  makeAbility('song', { range: null, target: { kind: 'self' }, fx: DANCE }),
  makeAbility('dance-more', { range: null, target: { kind: 'self' }, does: { kind: 'extend', of: 'dance' } }),
  makeAbility('dance-stop', { range: null, target: { kind: 'self' }, does: { kind: 'end', of: 'dance' } }),
];

function world(objects: ObjectsFile['objects'] = []): World {
  return memoryWorld({
    chars: [
      makeChar('rin', {
        kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ABILITIES.map((a) => a.id), stats: [10, 10, 10, 10, 10, 16], ceAbility: 5,
        vitals: { hp: 10, hpMax: 10, hpTemp: 0, counters: [{ id: 'ce', name: 'Проклятая энергия', cur: 3, max: 3, reset: 'long', pinned: true }] },
      }),
      makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй' }),
    ],
    tokens: [makeToken('t-rin', 'rin', { p: [0, 0, 0] }), makeToken('t-kei', 'kei', { p: [0, 0, 4] })],
    abilities: ABILITIES,
    env: { ...emptyObjects('example'), objects },
    turn: null,
  });
}

const aim = (o: { token?: Id | null; object?: Id } = {}) => ({ token: o.token ?? null, point: null, targets: [], dest: null, ...(o.object ? { object: o.object } : {}) });

function ok<T>(r: OpResult<T>): T {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.data;
}
const near = (a: readonly number[], b: readonly number[]) => a.every((v, i) => Math.abs(v - b[i]) < 1e-3);
const undo = (w: World) => ok(objectSet(w, GM, { kind: 'undo', seq: w.env.seq }, env()));

describe('a swap changes places', () => {
  test('with a figurine: both blink at the cast moment, one step of the journal puts both back', () => {
    const w = world();
    const { cast } = ok(castResolve(w, MIO, { ability: 'swap-clap', caster: 't-rin', aim: aim({ token: 't-kei' }) }, env(), 0));
    const rin = w.token('t-rin')!;
    const kei = w.token('t-kei')!;
    assert.ok(near(rin.p, [0, 0, 4]) && near(kei.p, [0, 0, 0]));
    // each stays where it stood until the swap's moment of the animation, then blinks
    assert.equal(rin.path?.t0, cast.gm.at + 200);
    assert.equal(kei.path?.t0, cast.gm.at + 200);
    assert.match(w.env.undo.at(-1)!.label, /Рин ↔ Кэй/);
    undo(w);
    assert.ok(near(w.token('t-rin')!.p, [0, 0, 0]) && near(w.token('t-kei')!.p, [0, 0, 4]));
  });

  test('with a thing that holds cursed energy: it lies where the caster stood, the caster stands where it was; undo gives both back', () => {
    const core = record('core', { body: crate('x').body, p: [3, 0, 0] as Vec3, name: 'Ядро', cursed: true });
    const w = world([core]);
    ok(castResolve(w, GM, { ability: 'swap-clap', caster: 't-rin', aim: aim({ object: 'core' }) }, env(), 0));
    const rin = w.token('t-rin')!;
    assert.ok(Math.abs(rin.p[0] - 3) < 1e-3 && Math.abs(rin.p[2]) < 1e-3, `rin at ${rin.p}`);
    const moved = w.object('core')!;
    assert.ok(Math.abs(moved.p[0]) < 1e-3 && Math.abs(moved.p[2]) < 1e-3, `core at ${moved.p}`);
    assert.equal(moved.motion?.dur, 100);
    const reload = parseObjectsFile(JSON.parse(printObjects(w.env)), w.env.scene);
    assert.ok(reload.ok);
    assert.equal(reload.warnings.length, 0, 'a swap must retain its motion after saving and reloading');
    undo(w);
    assert.ok(near(w.token('t-rin')!.p, [0, 0, 0]));
    assert.ok(near(w.object('core')!.p, [3, 0, 0]));
  });

  test('a thing that remembers its holders holds cursed energy by definition; a plain one is refused', () => {
    const w = world([
      record('plain', { p: [2, 0, 0] as Vec3 }),
      record('memo', { p: [-2, 0, 0] as Vec3, memo: { marks: 0, past: [] } }),
    ]);
    const plain = castResolve(w, GM, { ability: 'swap-clap', caster: 't-rin', aim: aim({ object: 'plain' }) }, env(), 0);
    assert.ok(!plain.ok && plain.code === 'bad-input' && plain.issues?.[0].path === '/aim/object');
    ok(castResolve(w, GM, { ability: 'swap-clap', caster: 't-rin', aim: aim({ object: 'memo' }) }, env(), 0));
    assert.ok(Math.abs(w.token('t-rin')!.p[0] + 2) < 1e-3);
  });

  test("a thing in a hidden figurine's hand is no aim of a player: no swap brings him there", () => {
    const w = world([record('memo', { p: [-2, 0, 0] as Vec3, memo: { marks: 0, past: [] } })]);
    ok(objectSet(w, GM, { kind: 'give', id: 'memo', to: 't-kei' }, env()));
    w.putToken({ ...w.token('t-kei')!, hidden: true });
    const at = (object: Id) => castResolve(w, MIO, { ability: 'swap-clap', caster: 't-rin', aim: aim({ object }) }, env(), 0);
    const r = at('memo');
    const none = at('none');
    assert.ok(!r.ok && !none.ok);
    assert.deepEqual(JSON.stringify(r).replaceAll('memo', 'none'), JSON.stringify(none));
    assert.ok(near(w.token('t-rin')!.p, [0, 0, 0]));
    assert.equal(w.object('memo')?.carrier?.id, 't-kei');
  });

  test('a thing out of range is refused like a figurine', () => {
    const w = world([record('far', { p: [30, 0, 0] as Vec3, cursed: true })]);
    const r = castResolve(w, MIO, { ability: 'swap-clap', caster: 't-rin', aim: aim({ object: 'far' }) }, env(), 0);
    assert.ok(!r.ok && r.code === 'range');
  });
});

test('a cast charges a thing with cursed energy, one undoable step', () => {
  const w = world([record('box', { p: [2, 0, 0] as Vec3 })]);
  ok(castResolve(w, MIO, { ability: 'imbue', caster: 't-rin', aim: aim({ object: 'box' }) }, env(), 0));
  assert.equal(legacyOf(w.object('box')!).cursed, true);
  undo(w);
  assert.equal(legacyOf(w.object('box')!).cursed, undefined);
});

describe('a choice of cursed energy', () => {
  test('spends the points and grows the dome it leaves; more than the modifier or the counter is refused', () => {
    const w = world();
    ok(castResolve(w, MIO, { ability: 'dome', caster: 't-rin', aim: aim(), spend: 2 }, env(), 0));
    assert.equal(w.char('rin')!.vitals.counters[0].cur, 1);
    const zone = [...w.objects()].find((o) => o.body.kind === 'zone')!;
    assert.ok(zone.body.kind === 'zone' && zone.body.area.shape === 'circle');
    if (zone.body.kind === 'zone' && zone.body.area.shape === 'circle') assert.ok(Math.abs(zone.body.area.r - 25 * 0.3048) < 0.01);
    if (zone.body.kind === 'zone') assert.ok(Math.abs(zone.body.h - 30 * 0.3048) < 0.01);
    assert.equal(legacyOf(zone).rounds, null);
    const over = castResolve(w, MIO, { ability: 'dome', caster: 't-rin', aim: aim(), spend: 4 }, env(), 0);
    assert.ok(!over.ok && over.code === 'counter');
    const poor = castResolve(w, MIO, { ability: 'dome', caster: 't-rin', aim: aim(), spend: 3 }, env(), 0);
    assert.ok(!poor.ok && poor.code === 'counter');
    assert.equal(poor.msg, 'Не хватает: «Проклятая энергия» 1, нужно 3. Счётчик меняют на листе персонажа, в «Ресурсах»');
    assert.equal(w.char('rin')!.vitals.counters[0].cur, 1);
  });

  test('a sheet without the counter is told its name; a counter added by hand under that name pays', () => {
    const w = world();
    const counters = (list: Character['vitals']['counters']) => {
      const c = w.char('rin')!;
      w.putChar({ ...c, vitals: { ...c.vitals, counters: list } });
    };
    const cast = () => castResolve(w, MIO, { ability: 'dome', caster: 't-rin', aim: aim() }, env(), 0);
    counters([]);
    const none = cast();
    assert.ok(!none.ok && none.code === 'counter');
    assert.match(none.msg ?? '', /нет счётчика «Проклятая энергия».*«\+ счётчик»/);
    counters([{ id: 'x7k2m9', name: 'Проклятая энергия', cur: 2, max: null, reset: 'none', pinned: true }]);
    ok(cast());
    assert.equal(w.char('rin')!.vitals.counters[0].cur, 1);
  });

  test('without spend it takes the least; a spend on an ability without a choice is refused', () => {
    const w = world();
    ok(castResolve(w, MIO, { ability: 'dome', caster: 't-rin', aim: aim() }, env(), 0));
    assert.equal(w.char('rin')!.vitals.counters[0].cur, 2);
    const extra = castResolve(w, MIO, { ability: 'smash', caster: 't-rin', aim: aim(), spend: 1 }, env(), 0);
    assert.ok(!extra.ok && extra.code === 'bad-input');
  });
});

test('a cast steps a rig state of the caster up, at most its max', () => {
  const w = world();
  const levels: Array<number | undefined> = [];
  for (let i = 0; i < 4; i++) {
    ok(castResolve(w, GM, { ability: 'smash', caster: 't-rin', aim: aim() }, env(), 0));
    levels.push(w.token('t-rin')!.states?.find((s) => s.id === 'smash')?.n);
  }
  assert.deepEqual(levels, [1, 2, 3, 3]);
});

test('a state a cast set is a lasting effect: the name of its chain and the round it began in, kept up the steps; «прекратить» clears it', () => {
  const w = world();
  w.setTurn({ round: 3 });
  ok(castResolve(w, GM, { ability: 'smash', caster: 't-rin', aim: aim() }, env(), 0));
  assert.deepEqual(w.token('t-rin')!.states, [{ id: 'smash', n: 1, name: 'Рвётся к вратам', round: 3 }]);
  w.setTurn({ round: 5 });
  ok(castResolve(w, GM, { ability: 'smash', caster: 't-rin', aim: aim() }, env(), 0));
  assert.deepEqual(w.token('t-rin')!.states, [{ id: 'smash', n: 2, name: 'Рвётся к вратам', round: 3 }]);
  // the GM's step of the number keeps the chip
  ok(tokenPatch(w, GM, { id: 't-rin', state: { id: 'smash', n: 4 } }, env()));
  assert.deepEqual(w.token('t-rin')!.states, [{ id: 'smash', n: 4, name: 'Рвётся к вратам', round: 3 }]);
  ok(castResolve(w, GM, { ability: 'smash-stop', caster: 't-rin', aim: aim() }, env(), 0));
  assert.equal(w.token('t-rin')!.states, undefined);
});

test('lasting effects of an ability: extended by two rounds counting the round now, ended by another cast', () => {
  const w = world();
  ok(castResolve(w, MIO, { ability: 'dance', caster: 't-rin', aim: aim() }, env(), 0));
  assert.deepEqual(w.token('t-rin')!.effects?.map((e) => e.ends), [{ left: 1, of: 1 }]);
  ok(castResolve(w, MIO, { ability: 'dance-more', caster: 't-rin', aim: aim() }, env(), 0));
  assert.deepEqual(w.token('t-rin')!.effects?.map((e) => e.ends), [{ left: 2, of: 2 }]);
  ok(castResolve(w, MIO, { ability: 'dance-stop', caster: 't-rin', aim: aim() }, env(), 0));
  assert.equal(w.token('t-rin')!.effects, undefined);
});

test('a dance that lasts two rounds: 2 of 2 at the cast, with its Защита and the round it began in', () => {
  const w = world();
  w.setTurn({ round: 4 });
  ok(castResolve(w, MIO, { ability: 'song', caster: 't-rin', aim: aim() }, env(), 0));
  const [e] = w.token('t-rin')!.effects ?? [];
  assert.equal(e.block.effect, 'dance');
  assert.deepEqual(e.ends, { left: 2, of: 2 });
  assert.equal(e.round, 4);
  assert.equal(e.defense, 2);
});

test('a barrier uses energy for diameter, height and hit points, and the CE modifier for its minutes', () => {
  const w = world();
  w.putAbility(makeAbility('barrier', {
    range: null, target: { kind: 'self', area: { shape: 'circle', radius: 5 } },
    choice: { kind: 'energy', counter: 'ce', min: 1, max: 'ce', area: 5, height: 10, hp: 10 },
    leaves: { look: { ...LOOK, body: 'dome' }, height: 10, minutes: 'ce', solid: true, note: 'Resistant inside, vulnerable outside; psychic immune.' },
  }));
  const c = w.char('rin')!;
  w.putChar({ ...c, abilities: [...c.abilities, 'barrier'] });
  ok(castResolve(w, MIO, { ability: 'barrier', caster: 't-rin', aim: aim(), spend: 2 }, env(), 0));
  const zone = w.env.objects.find(o => legacyOf(o).ability === 'barrier')!;
  assert.equal(zone.body.kind, 'zone');
  if (zone.body.kind !== 'zone') assert.fail('expected zone');
  assert.deepEqual(zone.body.area, { shape: 'circle', r: 4.572 });
  assert.equal(zone.body.h, 9.144);
  assert.equal(legacyOf(zone).hp, 20);
  assert.equal(legacyOf(zone).hpMax, 20);
  assert.equal(legacyOf(zone).shatter, true);
  assert.deepEqual(legacyOf(zone).rounds, { left: 30, of: 30 });
  assert.equal(zone.solid, true);
  assert.match(zone.note, /psychic immune/);
  assert.equal(w.char('rin')!.vitals.counters[0].cur, 1);
});
