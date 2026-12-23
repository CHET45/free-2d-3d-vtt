// Lasting effects on the server: a real cast of a block with `lasts` leaves an effect on its figurine, kept in the
// table file and replayed to a late joiner; it lasts its rounds of the table and «Следующий раунд» counts them (the round
// tick, as conditions), «Назад» brings it back; the GM, or the owner of the bearer or the caster, takes one off early; a
// hidden figurine's effect, and one of a cast only the GM saw, never reach a player.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { prepareCast } from '../shared/fx/cast.ts';
import type { FxSpec } from '../shared/fx/types.ts';
import { nameKey } from '../shared/ids.ts';
import type { Issue } from '../shared/issue.ts';
import { LIMITS } from '../shared/limits.ts';
import { DEFAULT_SWITCHES } from '../shared/model.ts';
import type { TokenEffect } from '../shared/model.ts';
import type { Delta, Snapshot } from '../shared/protocol.ts';
import { printTable } from '../shared/stable-json.ts';
import { parseTableFile } from '../shared/validate.ts';
import { castShown, effectsFor, viewOf, viewToken } from '../shared/view.ts';
import { lastingDefense } from '../shared/lasting.ts';
import type { Actor } from '../shared/view.ts';
import { createFanout } from './fanout.ts';
import { castResolve, charPatch, tokenPatch, turnSet } from './ops.ts';
import type { OpEnv, OpResult } from './ops.ts';
import type { SocketData, TableSocket } from './session.ts';
import { makeAbility, makeChar, makeToken, testHooks } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';

const NOW = Date.UTC(2026, 10, 18, 21, 0, 0);
const GM: Actor = { role: 'gm' };
const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });
const MIO = player('Мио');
const KATYA = player('Катя');

function opEnv(now = NOW): OpEnv {
  let n = 0;
  return { now: () => now, newId: () => `eff${String(++n).padStart(9, '0')}`, random: () => 0.25, hooks: testHooks({ cast: prepareCast }) };
}

const REACTION_FX = {
  blocks: [
    { type: 'burst', on: 'caster.feet', dur: 0.5, shape: 'ring', note: 'GM only' },
    { type: 'code', effect: 'contour', at: 0.2, dur: 6, sfx: 'charge', lasts: { defense: 'ce' }, params: { width: 0.8 }, note: 'GM only' },
  ],
} as unknown as FxSpec;
const WARD_FX = { palette: { glow: '#33ccff' }, blocks: [{ type: 'code', effect: 'contour', lasts: { until: 'gm' }, params: { on: 'target', color: '$glow' } }] } as unknown as FxSpec;

/** Rin (Mio's) knows the reaction; Kei is Katya's and knows it too; the guard stands in the open; the shade hides. */
function table(): World {
  return memoryWorld({
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['reaction', 'ward'] }),
      makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй', abilities: ['reaction'] }),
      makeChar('guard', { kind: 'npc', unique: true, name: 'Страж' }),
      makeChar('shade', { kind: 'npc', unique: true, name: 'Тень' }),
    ],
    tokens: [
      makeToken('t-rin', 'rin', { p: [0, 0, 0] }),
      makeToken('t-kei', 'kei', { p: [0, 0, 3] }),
      makeToken('t-guard', 'guard', { p: [3, 0, 0] }),
      makeToken('t-shade', 'shade', { p: [-3, 0, 0], hidden: true }),
    ],
    abilities: [
      makeAbility('reaction', { name: 'Реакция: защита', target: { kind: 'self' }, range: null, fx: REACTION_FX }),
      makeAbility('ward', { name: 'Оберег', target: { kind: 'token' }, range: null, fx: WARD_FX }),
    ],
    settings: { ...DEFAULT_SWITCHES },
  });
}

function ok<T>(r: OpResult<T>): T {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.data;
}
const code = <T>(r: OpResult<T>) => (r.ok ? 'ok' : r.code);
const SELF_AIM = { token: null, point: null, targets: [], dest: null };
const AT = (token: string) => ({ token, point: null, targets: [], dest: null });
const effects = (w: World, id: string): TokenEffect[] => w.token(id)!.effects ?? [];
const next = (w: World, env: OpEnv) => ok(turnSet(w, GM, { kind: 'next' }, env));
const back = (w: World, env: OpEnv) => ok(turnSet(w, GM, { kind: 'back' }, env));
const DANCE_FX = { blocks: [{ type: 'code', effect: 'dance', dur: 3, lasts: { turns: 2, defense: 2 }, params: { tempo: 2 } }] } as unknown as FxSpec;

describe('a cast leaves a lasting effect', () => {
  test('a real cast leaves one on the caster: the block as it played, from the moment its block started; a preview leaves none', () => {
    const w = table();
    const { cast } = ok(castResolve(w, MIO, { ability: 'reaction', caster: 't-rin', aim: SELF_AIM }, opEnv(), 0));
    const list = effects(w, 't-rin');
    assert.equal(list.length, 1);
    const e = list[0];
    assert.deepEqual(e.block, { type: 'code', effect: 'contour', dur: 6, params: { width: 0.8 } }, 'no lasts, at, sfx or note');
    assert.equal(e.t0, cast.gm.at + 200);
    assert.equal(e.name, 'Реакция: защита');
    assert.equal(e.ability, 'reaction');
    assert.equal(e.by, 't-rin');
    assert.equal(e.color, '#7a5cff');
    assert.equal(e.defense, 'ce');
    assert.deepEqual(e.ends, { left: 1, of: 1 }, 'the round of the cast');
    assert.equal(e.round, 1);
    assert.equal(e.hidden, undefined);
    assert.ok(Number.isInteger(e.seed) && e.seed >= 0);

    const w2 = table();
    ok(castResolve(w2, GM, { ability: 'reaction', caster: 't-rin', aim: SELF_AIM, dry: true }, opEnv(), 0));
    assert.deepEqual(effects(w2, 't-rin'), [], 'a preview leaves nothing');
  });

  test('a block on the target lasts on the picked figurine, with the palette it reads; casting again replaces it; at most four', () => {
    const w = table();
    ok(castResolve(w, MIO, { ability: 'ward', caster: 't-rin', aim: AT('t-kei') }, opEnv(), 0));
    assert.deepEqual(effects(w, 't-rin'), []);
    const [e] = effects(w, 't-kei');
    assert.deepEqual(e.palette, { glow: '#33ccff' });
    assert.equal(e.ends, null);
    ok(castResolve(w, MIO, { ability: 'ward', caster: 't-rin', aim: AT('t-kei') }, opEnv(NOW + 5_000), 0));
    assert.equal(effects(w, 't-kei').length, 1, 'the same ability again replaces its effect');
    assert.notEqual(effects(w, 't-kei')[0].t0, e.t0, 'the new cast starts it again');
    for (let i = 0; i < 6; i++) w.putAbility?.(makeAbility(`ward${i}`, { target: { kind: 'token' }, range: null, fx: WARD_FX }));
    for (let i = 0; i < 6; i++) if (w.ability(`ward${i}`)) ok(castResolve(w, GM, { ability: `ward${i}`, caster: 't-guard', aim: AT('t-kei') }, opEnv(NOW + i), 0));
    if (w.ability('ward0')) assert.equal(effects(w, 't-kei').length, LIMITS.tokenEffects);
  });
});

describe('it lasts its rounds of the table', () => {
  test('a reaction lasts the round of the cast: «Следующий раунд» takes it off, «Назад» brings it back, an endless one stays', () => {
    const w = table();
    const env = opEnv();
    ok(castResolve(w, MIO, { ability: 'reaction', caster: 't-rin', aim: SELF_AIM }, env, 0));
    ok(castResolve(w, MIO, { ability: 'ward', caster: 't-rin', aim: AT('t-kei') }, env, 0));
    assert.deepEqual(effects(w, 't-rin')[0].ends, { left: 1, of: 1 });
    next(w, env);
    assert.deepEqual(effects(w, 't-rin'), []);
    assert.equal('effects' in w.token('t-rin')!, false);
    assert.equal(effects(w, 't-kei').length, 1, 'until it is taken off');
    back(w, env);
    assert.deepEqual(effects(w, 't-rin')[0].ends, { left: 1, of: 1 }, '«Назад» past that round brings it back');
    next(w, env);
    next(w, env);
    assert.deepEqual(effects(w, 't-rin'), []);
    assert.equal(effects(w, 't-kei').length, 1);
  });

  test('back past the beginning of a thing and forward again costs it no round', () => {
    const w = table();
    w.putAbility?.(makeAbility('dance', { name: 'Молитвенная песнь', target: { kind: 'self' }, range: null, fx: DANCE_FX }));
    w.putChar({ ...w.char('rin')!, abilities: ['reaction', 'dance'] });
    const env = opEnv();
    for (let i = 0; i < 4; i++) next(w, env);
    ok(castResolve(w, MIO, { ability: 'dance', caster: 't-rin', aim: SELF_AIM }, env, 0));
    ok(charPatch(w, GM, { id: 'rin', set: { ops: [{ op: 'condition', id: 'prone', set: { rounds: 2 } }] } }, env));
    const left = () => [effects(w, 't-rin')[0]?.ends?.left, w.char('rin')!.conditions[0]?.rounds?.left];
    const start = left();
    assert.deepEqual(start, [2, 2]);
    for (let i = 0; i < 3; i++) back(w, env);
    assert.deepEqual(left(), start, 'never more than its whole length');
    for (let i = 0; i < 3; i++) next(w, env);
    assert.deepEqual(left(), start, 'the round it began in again');
    next(w, env);
    assert.deepEqual(left(), [1, 1]);
    next(w, env);
    assert.deepEqual(left(), [undefined, undefined]);
  });

  test('the dance lasts two rounds (1/2, 2/2, gone); «Продлить» counts on from where it is; «Остановить» ends it', () => {
    const w = table();
    w.putAbility?.(makeAbility('dance', { name: 'Молитвенная песнь', target: { kind: 'self' }, range: null, fx: DANCE_FX }));
    w.putAbility?.(makeAbility('dance-more', { target: { kind: 'self' }, range: null, does: { kind: 'extend', of: 'dance', turns: 2 } }));
    w.putAbility?.(makeAbility('dance-stop', { target: { kind: 'self' }, range: null, does: { kind: 'end', of: 'dance' } }));
    w.putChar({ ...w.char('rin')!, abilities: ['dance', 'dance-more', 'dance-stop'] });
    const env = opEnv();
    ok(castResolve(w, MIO, { ability: 'dance', caster: 't-rin', aim: SELF_AIM }, env, 0));
    assert.deepEqual(effects(w, 't-rin')[0].ends, { left: 2, of: 2 });
    next(w, env);
    assert.deepEqual(effects(w, 't-rin')[0].ends, { left: 1, of: 2 });
    ok(castResolve(w, MIO, { ability: 'dance-more', caster: 't-rin', aim: SELF_AIM }, env, 0));
    assert.deepEqual(effects(w, 't-rin')[0].ends, { left: 2, of: 3 }, 'the round it lasted stays counted: 2/3');
    next(w, env);
    next(w, env);
    assert.deepEqual(effects(w, 't-rin'), []);
    back(w, env);
    ok(castResolve(w, MIO, { ability: 'dance-stop', caster: 't-rin', aim: SELF_AIM }, env, 0));
    assert.deepEqual(effects(w, 't-rin'), []);
  });
});

describe('a dance that counts its rounds', () => {
  const COUNTING_FX = {
    blocks: [{ type: 'code', effect: 'dance', dur: 3, lasts: { until: 'gm', defense: 2, count: 'Молитва', stages: ['Защита +2', 'Защита врагов −2'] } }],
  } as unknown as FxSpec;

  test('it has no end, keeps its short name and stages through the table file, and names them only to a viewer who may name it', () => {
    const w = table();
    w.putAbility?.(makeAbility('dance', { name: 'Молитвенная песнь', target: { kind: 'self' }, range: null, fx: COUNTING_FX }));
    w.putChar({ ...w.char('rin')!, abilities: ['dance'] });
    const env = opEnv();
    ok(castResolve(w, MIO, { ability: 'dance', caster: 't-rin', aim: SELF_AIM }, env, 0));
    const [e] = effects(w, 't-rin');
    assert.equal(e.ends, null);
    assert.equal(e.count, 'Молитва');
    assert.deepEqual(e.stages, ['Защита +2', 'Защита врагов −2']);
    for (let i = 0; i < 12; i++) next(w, env);
    assert.equal(effects(w, 't-rin').length, 1, 'it never ends by itself');
    const back = parseTableFile(JSON.parse(printTable({ scene: 'x', tokens: [...w.tokens()] })), 'x');
    assert.ok(back.ok);
    if (back.ok) assert.deepEqual(back.value.tokens.find((t) => t.id === 't-rin')!.effects, effects(w, 't-rin'));
    const [named] = effectsFor([e], false, () => true);
    assert.deepEqual([named.count, named.stages], ['Молитва', ['Защита +2', 'Защита врагов −2']]);
    const [unnamed] = effectsFor([e], false, () => false);
    assert.deepEqual([unnamed.name, unnamed.count, unnamed.stages], [null, undefined, undefined]);
  });
});

describe('taken off early', () => {
  test('the owner of the bearer and of the caster may, another player may not, nor with anything else in the patch', () => {
    const w = table();
    ok(castResolve(w, MIO, { ability: 'ward', caster: 't-rin', aim: AT('t-guard') }, opEnv(), 0));
    const ward = effects(w, 't-guard')[0].id;
    assert.equal(code(tokenPatch(w, KATYA, { id: 't-guard', dropEffect: ward }, opEnv())), 'forbidden');
    assert.equal(code(tokenPatch(w, MIO, { id: 't-guard', dropEffect: ward, label: 'x' }, opEnv())), 'forbidden');
    ok(tokenPatch(w, MIO, { id: 't-guard', dropEffect: ward }, opEnv()));
    assert.deepEqual(effects(w, 't-guard'), [], 'Rin cast it');
    ok(castResolve(w, MIO, { ability: 'ward', caster: 't-rin', aim: AT('t-kei') }, opEnv(), 0));
    ok(tokenPatch(w, KATYA, { id: 't-kei', dropEffect: effects(w, 't-kei')[0].id }, opEnv()));
    assert.deepEqual(effects(w, 't-kei'), [], 'Kei bears it');
  });

  test('the GM: dropEffect takes one off; one already gone changes nothing', () => {
    const w = table();
    ok(castResolve(w, MIO, { ability: 'reaction', caster: 't-rin', aim: SELF_AIM }, opEnv(), 0));
    const id = effects(w, 't-rin')[0].id;
    const before = w.rev('token', 't-rin', 'public');
    ok(tokenPatch(w, GM, { id: 't-rin', dropEffect: id }, opEnv()));
    assert.equal('effects' in w.token('t-rin')!, false);
    assert.ok(w.rev('token', 't-rin', 'public') > before, 'every viewer is told');
    ok(tokenPatch(w, GM, { id: 't-rin', dropEffect: id }, opEnv()));
  });
});

describe('kept and replayed', () => {
  test('the table file keeps the effects; one a hand broke is dropped with a warning, the others load', () => {
    const w = table();
    ok(castResolve(w, MIO, { ability: 'reaction', caster: 't-rin', aim: SELF_AIM }, opEnv(), 0));
    ok(castResolve(w, MIO, { ability: 'ward', caster: 't-rin', aim: AT('t-kei') }, opEnv(), 0));
    const text = printTable({ scene: 'x', tokens: [...w.tokens()] });
    const back = parseTableFile(JSON.parse(text), 'x');
    assert.ok(back.ok, JSON.stringify(back));
    if (!back.ok) return;
    assert.deepEqual(back.value.tokens.find((t) => t.id === 't-rin')!.effects, effects(w, 't-rin'));
    assert.deepEqual(back.value.tokens.find((t) => t.id === 't-kei')!.effects, effects(w, 't-kei'));
    const raw = JSON.parse(text) as { tokens: Array<{ id: string; effects?: unknown[] }> };
    const rin = raw.tokens.find((t) => t.id === 't-rin')!;
    rin.effects = [...rin.effects!, { id: 'broken', block: { type: 'flash' }, color: 'red' }];
    const broken = parseTableFile(raw, 'x');
    assert.ok(broken.ok);
    if (!broken.ok) return;
    assert.equal(broken.value.tokens.find((t) => t.id === 't-rin')!.effects!.length, 1);
    assert.ok(broken.warnings.some((i: Issue) => i.path.includes('effects')), JSON.stringify(broken.warnings));
  });

  test('a late joiner gets the effect in the snapshot, its source named to every player the cast reached by name', () => {
    const w = table();
    ok(castResolve(w, MIO, { ability: 'ward', caster: 't-rin', aim: AT('t-kei') }, opEnv(), 0));
    const of = (a: Actor) => viewOf(w, a).tokens.find((t) => t.id === 't-kei')!.effects!;
    assert.equal(of(GM)[0].name, 'Оберег');
    assert.equal(of(GM)[0].ability, 'ward');
    assert.equal(of(MIO)[0].name, 'Оберег', 'Rin knows the ward');
    assert.equal(of(KATYA)[0].name, 'Оберег', 'the cast and its journal line reached Kei by name, so her Защита names it too');
    for (const a of [MIO, KATYA]) assert.equal(of(a)[0].ability, undefined, "the id of an ability is the GM's");
    assert.deepEqual(of(KATYA)[0].block, of(GM)[0].block);
  });

  test('a view that is not told who looks names no source: a frozen copy of the fog, or any other public projection', () => {
    const w = table();
    ok(castResolve(w, MIO, { ability: 'ward', caster: 't-rin', aim: AT('t-kei') }, opEnv(), 0));
    const kei = w.token('t-kei')!;
    assert.equal(viewToken(kei, 0, 'public').effects![0].name, null, '«скрытая особенность» unless a viewer is named');
    assert.equal(effectsFor(kei.effects, false)[0].name, null);
    assert.equal(effectsFor(kei.effects, true)[0].name, 'Оберег', 'the GM always reads it');
    assert.equal(castShown(MIO, kei.effects![0]), true);
    assert.equal(castShown(MIO, { ...kei.effects![0], hidden: true }), false, 'a cast only the GM saw reached no player');
    assert.equal(castShown(GM, { ...kei.effects![0], hidden: true }), true);
  });
});

describe('«Назад» never doubles an effect (fix round 1, I1)', () => {
  test('the reaction ends with its round, she casts again, «Назад»: one effect, Защита 15', () => {
    const w = table();
    const env = opEnv();
    ok(castResolve(w, GM, { ability: 'reaction', caster: 't-rin', aim: SELF_AIM }, env, 0));
    next(w, env);
    assert.deepEqual(effects(w, 't-rin'), []);
    ok(castResolve(w, MIO, { ability: 'reaction', caster: 't-rin', aim: SELF_AIM }, env, 0));
    const recast = effects(w, 't-rin')[0].id;
    back(w, env);
    const list = effects(w, 't-rin');
    assert.equal(list.length, 1, 'the newer cast holds the place the returning one would take');
    assert.equal(list[0].id, recast);
    // Илья-like numbers: Защита 12 = 10 + Ловкость 2, the stat of cursed energy +3
    const shown = viewOf(w, MIO).tokens.find((t) => t.id === 't-rin')!.effects!;
    const base = { value: 12, parts: [{ label: 'База', n: 10, base: true as const }, { label: 'Ловкость', n: 2 }], override: null };
    assert.equal(lastingDefense(base, shown, [0, 2, 0, 0, 3, 0], 4).value, 15);
  });
});

// ── what each screen is sent ─────────────────────────────────────────────────

interface Probe { socket: TableSocket; got: Array<{ event: string; args: unknown[] }> }

function probe(actor: Actor): Probe {
  const got: Probe['got'] = [];
  const record = (event: string, ...args: unknown[]) => {
    got.push({ event, args: JSON.parse(JSON.stringify(args)) as unknown[] });
    return true;
  };
  const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
  return { got, socket: { data, emit: record, volatile: { emit: record } } as unknown as TableSocket };
}

describe('who learns of a lasting effect', () => {
  test('GM, P1, P2: a hidden figurine\'s effect and one of a cast only the GM saw reach the GM alone; a shown one reaches all', () => {
    const w = table();
    const gm = probe(GM);
    const mio = probe(MIO);
    const katya = probe(KATYA);
    const all = [gm, mio, katya];
    const fan = createFanout(w, () => all.map((p) => p.socket));
    const snaps = all.map((p) => fan.attach(p.socket, p.socket.data.actor));
    const run = <T>(r: OpResult<T>): T => {
      if (!r.ok) assert.fail(JSON.stringify(r));
      fan.sync(r.touched);
      return r.data;
    };
    // the shade, hidden, braces itself
    w.putChar({ ...w.char('shade')!, abilities: ['reaction', 'ward'] });
    run(castResolve(w, GM, { ability: 'reaction', caster: 't-shade', aim: SELF_AIM }, opEnv(), 0));
    // and wards Kei, who is shown: the cast was the GM's alone, so is what it left
    run(castResolve(w, GM, { ability: 'ward', caster: 't-shade', aim: AT('t-kei') }, opEnv(), 0));
    assert.equal(effects(w, 't-kei')[0].hidden, true);
    for (const p of [mio, katya]) {
      const text = JSON.stringify(p.got);
      assert.equal(text.includes('contour') || text.includes('t-shade') || text.includes('Оберег'), false, text);
      assert.equal(viewOf(w, p.socket.data.actor).tokens.find((t) => t.id === 't-kei')!.effects, undefined);
    }
    assert.ok(JSON.stringify(gm.got).includes('contour'));
    // Rin's own reaction reaches every screen as a delta, and every late joiner in the snapshot
    run(castResolve(w, MIO, { ability: 'reaction', caster: 't-rin', aim: SELF_AIM }, opEnv(), 0));
    for (const p of all) {
      const deltas = p.got.filter((e) => e.event === 'delta').map((e) => e.args[0] as Delta);
      const rin = deltas.flatMap((d) => d.tokens ?? []).filter((t) => t.id === 't-rin').at(-1);
      assert.equal(rin?.effects?.length, 1, p.socket.data.actor.role);
      assert.equal(rin?.effects?.[0].block.effect, 'contour');
    }
    assert.equal(snaps.length, 3);
    // the GM takes it off: every screen is told
    for (const p of all) p.got.length = 0;
    run(tokenPatch(w, GM, { id: 't-rin', dropEffect: effects(w, 't-rin')[0].id }, opEnv()));
    for (const p of all) {
      const rin = p.got.filter((e) => e.event === 'delta').map((e) => e.args[0] as Delta).flatMap((d) => d.tokens ?? []).find((t) => t.id === 't-rin');
      assert.ok(rin, p.socket.data.actor.role);
      assert.equal(rin.effects, undefined);
    }
  });

  test('a player given the ability later is sent its name', () => {
    const w = table();
    const katya = probe(KATYA);
    const fan = createFanout(w, () => [katya.socket]);
    fan.attach(katya.socket, KATYA);
    const run = <T>(r: OpResult<T>): T => {
      if (!r.ok) assert.fail(JSON.stringify(r));
      fan.sync(r.touched);
      return r.data;
    };
    run(castResolve(w, MIO, { ability: 'ward', caster: 't-rin', aim: AT('t-kei') }, opEnv(), 0));
    w.putChar({ ...w.char('kei')!, abilities: ['reaction', 'ward'] });
    fan.sync({ chars: new Set(['kei']), tokens: new Set(), abilities: new Set(), access: true, campaign: false, settings: false });
    const kei = katya.got.filter((e) => e.event === 'delta').map((e) => e.args[0] as Delta).flatMap((d) => d.tokens ?? []).filter((t) => t.id === 't-kei').at(-1);
    assert.equal(kei?.effects?.[0].name, 'Оберег');
    void ({} as Snapshot);
  });
});
