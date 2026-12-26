// A cast that brings a companion onto the scene and takes it back (`does` summon and dismiss): Илья shows Осипа next to
// himself and lets him go, through castResolve with the hooks the server really runs. The figurine is a plain token of
// the companion's own character, marked with who called it and the server moment it shows from.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { HOOKS } from '../shared/schema.ts';
import { nameKey } from '../shared/ids.ts';
import { parseTableFile } from '../shared/validate.ts';
import { printTable } from '../shared/stable-json.ts';
import type { Ability, Id, Vec3 } from '../shared/model.ts';
import { viewToken } from '../shared/view.ts';
import type { Actor } from '../shared/view.ts';
import { emptyObjects } from './objects.ts';
import { castResolve, tokenRemove } from './ops.ts';
import type { OpEnv, OpResult } from './ops.ts';
import { makeAbility, makeChar, makeToken } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';

const NOW = Date.UTC(2026, 11, 5, 20, 0, 0);
const GM: Actor = { role: 'gm' };
const ILYA: Actor = { role: 'player', name: 'Ваня', key: nameKey('Ваня') };
const KATE: Actor = { role: 'player', name: 'Катя', key: nameKey('Катя') };

function env(): OpEnv {
  let n = 0;
  return { now: () => NOW, newId: () => `summ${String(++n).padStart(8, '0')}`, random: () => 0.5, hooks: HOOKS };
}

const ABILITIES: Ability[] = [
  makeAbility('show', { range: 10, target: { kind: 'point' }, does: { kind: 'summon', char: 'osip', at: 0.4 } }),
  makeAbility('show-here', { range: null, target: { kind: 'self' }, does: { kind: 'summon', char: 'osip' } }),
  makeAbility('hide', { range: null, target: { kind: 'self' }, does: { kind: 'dismiss', char: 'osip' } }),
  makeAbility('steal', { range: null, target: { kind: 'self' }, does: { kind: 'summon', char: 'kei' } }),
  makeAbility('banish', { range: null, target: { kind: 'self' }, does: { kind: 'dismiss', char: 'kei' } }),
  makeAbility('swarm', { range: null, target: { kind: 'self' }, does: { kind: 'summon', char: 'rat' } }),
];

function world(tokens = [makeToken('t-ilya', 'ilya', { p: [2, 0, 3], ry: 0 })]): World {
  return memoryWorld({
    chars: [
      makeChar('ilya', { kind: 'pc', unique: true, owner: 'Ваня', name: 'Илья', abilities: ABILITIES.map((a) => a.id) }),
      makeChar('osip', { kind: 'pc', unique: true, owner: 'Ваня', name: 'Осип', abilities: ['hide'] }),
      makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй' }),
      makeChar('rat', { kind: 'npc', unique: false, owner: 'Ваня', name: 'Крыса' }),
    ],
    tokens,
    abilities: ABILITIES,
    env: emptyObjects('example'),
    turn: null,
  });
}

const aim = (point: Vec3 | null = null) => ({ token: null, point, targets: [], dest: null });

function ok<T>(r: OpResult<T>): T {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.data;
}
const near = (a: readonly number[], b: readonly number[]) => a.every((v, i) => Math.abs(v - b[i]) < 1e-3);
const osips = (w: World) => [...w.tokensOf('osip')];

describe('a summon brings the companion onto the scene', () => {
  test('at the aimed point, facing as the caster, marked with its caller and the moment it shows from', () => {
    const w = world();
    const r = ok(castResolve(w, ILYA, { ability: 'show', caster: 't-ilya', aim: aim([4, 0, 5]) }, env(), 0));
    const [t] = osips(w);
    assert.ok(t, 'a figurine of Осип stands on the scene');
    assert.ok(near(t.p, [4, 0, 5]), `at ${t.p}`);
    assert.equal(t.hidden, false);
    assert.equal(t.vitals, null);
    assert.deepEqual(t.summon, { by: 't-ilya', since: r.cast.gm.at + 400 });
    assert.ok(r.cast.players !== null);
  });

  test('a cast on oneself puts it five feet to the right of the caster', () => {
    const w = world([makeToken('t-ilya', 'ilya', { p: [0, 0, 0], ry: 0 })]);
    ok(castResolve(w, ILYA, { ability: 'show-here', caster: 't-ilya', aim: aim() }, env(), 0));
    const [t] = osips(w);
    // facing +Z, the right hand is −X
    assert.ok(near(t.p, [-1.524, 0, 0]), `at ${t.p}`);
    assert.equal(t.ry, 0);
  });

  test('a figurine already out is called back to the new place instead of a second one', () => {
    const w = world([makeToken('t-ilya', 'ilya', { p: [0, 0, 0] }), makeToken('t-osip', 'osip', { p: [20, 0, 20], path: { t0: 1, dur: 1, segs: [] } })]);
    ok(castResolve(w, ILYA, { ability: 'show', caster: 't-ilya', aim: aim([1, 0, 1]) }, env(), 0));
    const list = osips(w);
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 't-osip');
    assert.ok(near(list[0].p, [1, 0, 1]));
    assert.equal(list[0].path, undefined);
    assert.equal(list[0].summon?.by, 't-ilya');
  });

  test('a figurine the GM hid stays as it is, and a visible one comes out beside it', () => {
    const w = world([makeToken('t-ilya', 'ilya'), makeToken('t-shade', 'osip', { p: [9, 0, 9], hidden: true })]);
    ok(castResolve(w, ILYA, { ability: 'show', caster: 't-ilya', aim: aim([1, 0, 1]) }, env(), 0));
    const shade = w.token('t-shade')!;
    assert.ok(near(shade.p, [9, 0, 9]) && shade.hidden && shade.summon === undefined);
    assert.equal(osips(w).filter((t) => !t.hidden).length, 1);
  });

  test('the numbers opened at the one that leaves stay open at the one the GM keeps hidden', () => {
    const w = world([makeToken('t-ilya', 'ilya'), makeToken('t-osip', 'osip', { openHp: true }), makeToken('t-shade', 'osip', { hidden: true })]);
    ok(castResolve(w, ILYA, { ability: 'hide', caster: 't-ilya', aim: aim() }, env(), 0));
    assert.equal(w.token('t-osip'), undefined);
    assert.equal(w.token('t-shade')?.openHp, true);
  });

  test('a hidden caster calls a hidden companion: the GM alone saw the cast', () => {
    const w = world([makeToken('t-ilya', 'ilya', { hidden: true })]);
    ok(castResolve(w, GM, { ability: 'show', caster: 't-ilya', aim: aim([1, 0, 1]) }, env(), 0));
    assert.equal(osips(w)[0].hidden, true);
  });

  test('never a character of another owner, nor a template: the cast plays and nothing comes out', () => {
    const w = world();
    ok(castResolve(w, ILYA, { ability: 'steal', caster: 't-ilya', aim: aim() }, env(), 0));
    ok(castResolve(w, ILYA, { ability: 'swarm', caster: 't-ilya', aim: aim() }, env(), 0));
    assert.equal([...w.tokensOf('kei')].length, 0);
    assert.equal([...w.tokensOf('rat')].length, 0);
  });

  test('the mark is kept by the table file and shown to every viewer', () => {
    const w = world();
    ok(castResolve(w, ILYA, { ability: 'show', caster: 't-ilya', aim: aim([4, 0, 5]) }, env(), 0));
    const [t] = osips(w);
    const file = parseTableFile(JSON.parse(printTable({ scene: 'example', tokens: [...w.tokens()], turn: null })), 'example');
    assert.ok(file.ok);
    assert.deepEqual(file.value.tokens.find((x) => x.id === t.id)?.summon, t.summon);
    assert.deepEqual(viewToken(t, 1, 'public').summon, t.summon);
  });
});

describe('a dismissal takes the companion off the scene', () => {
  test('from the caller or from the companion itself; a figurine the GM hid stays', () => {
    const w = world([makeToken('t-ilya', 'ilya'), makeToken('t-osip', 'osip', { p: [3, 0, 0] }), makeToken('t-shade', 'osip', { hidden: true })]);
    const r = ok(castResolve(w, ILYA, { ability: 'hide', caster: 't-ilya', aim: aim() }, env(), 0));
    assert.equal(w.token('t-osip'), undefined);
    assert.ok(w.token('t-shade'));
    assert.ok(r.cast.players !== null);
    ok(castResolve(w, ILYA, { ability: 'show', caster: 't-ilya', aim: aim([1, 0, 1]) }, env(), 0));
    const out = osips(w).find((t) => !t.hidden)!;
    ok(castResolve(w, ILYA, { ability: 'hide', caster: out.id, aim: aim() }, env(), 0));
    assert.equal(w.token(out.id), undefined);
  });

  test('never a figurine of another owner', () => {
    const w = world([makeToken('t-ilya', 'ilya'), makeToken('t-kei', 'kei')]);
    ok(castResolve(w, ILYA, { ability: 'banish', caster: 't-ilya', aim: aim() }, env(), 0));
    assert.ok(w.token('t-kei'));
  });

  test('a player who does not own the caller may not cast it', () => {
    const w = world();
    const r = castResolve(w, KATE, { ability: 'show', caster: 't-ilya', aim: aim([1, 0, 1]) }, env(), 0);
    assert.equal(r.ok, false);
    assert.equal(osips(w).length, 0);
  });

  test('the owner may still take the figurine off by hand', () => {
    const w = world();
    ok(castResolve(w, ILYA, { ability: 'show', caster: 't-ilya', aim: aim([1, 0, 1]) }, env(), 0));
    const id: Id = osips(w)[0].id;
    ok(tokenRemove(w, ILYA, [id]));
    assert.equal(osips(w).length, 0);
  });
});
