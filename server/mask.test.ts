// The GM's fog drawn by hand on the server (2D plan v2, section 4, «Фишки под туманом — честная часть»): somebody else's
// figurine whose centre the fog closes reaches no player — not in a snapshot, a delta, a move or a drag frame, a cast of it
// or at it, a journal line, a lasting effect, the card of its NPC, a replay through a player's eyes; its owner keeps it;
// the GM sees all; the mask itself goes to everyone, in the snapshot and as its changes, and lives in its own file.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { prepareCast } from '../shared/fx/cast.ts';
import type { FxSpec } from '../shared/fx/types.ts';
import { nameKey } from '../shared/ids.ts';
import type { MaskAction, MaskChange, MaskOp, SceneMask } from '../shared/mask.ts';
import { DEFAULT_SWITCHES } from '../shared/model.ts';
import type { Token, Vec3 } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Delta, Snapshot, TokenMove } from '../shared/protocol.ts';
import { printMask, printTable } from '../shared/stable-json.ts';
import { actTargetShown, ANY_PLAYER, knowsChar, objectFogged, objectLevelIn, tokenFlagged, tokenHidden, viewOf } from '../shared/view.ts';
import type { Actor, ObjectPublic } from '../shared/view.ts';
import { castFor, createLiveCasts } from './casts.ts';
import type { LiveCast } from './casts.ts';
import { maskLines } from './chronicle-diff.ts';
import { createFanout } from './fanout.ts';
import { castEntries, journalView } from './journal.ts';
import { maskSet } from './mask-ops.ts';
import { objectSet } from './object-ops.ts';
import { crate, LOOK, objectEnv, piece } from './objects-testkit.ts';
import { castResolve, tokenMove, tokenPatch, tokenRemove } from './ops.ts';
import type { OpEnv, OpResult } from './ops.ts';
import type { SocketData, TableSocket } from './session.ts';
import { connectClient, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, scratch, startTable, testHooks, writeCampaign } from './testkit.ts';
import { memoryWorld, openWorld } from './world.ts';
import type { World } from './world.ts';

after(removeScratch);

const NOW = Date.UTC(2026, 11, 10, 20, 0, 0);
const GM: Actor = { role: 'gm' };
const player = (name: string): Actor => ({ role: 'player', name, key: nameKey(name) });
const MIO = player('Мио');
const KATYA = player('Катя');
const WATCHER: Actor = { role: 'spectator' };

/** The fog of the tests: a closed square from 15 to 25 m on both axes. */
const FOG: MaskAction = { kind: 'poly', mode: 'close', points: [[15, 15], [25, 15], [25, 25], [15, 25]] };
const FOGGED: SceneMask = { base: 'open', actions: [FOG] };
const IN_FOG: Vec3 = [20, 0, 20];

const WARD_FX = { blocks: [{ type: 'code', effect: 'contour', lasts: { until: 'gm' }, params: { on: 'target' } }] } as unknown as FxSpec;
const GUARD_FX = { blocks: [{ type: 'code', effect: 'contour', lasts: { until: 'gm' }, params: { width: 0.8 } }] } as unknown as FxSpec;

function opEnv(now = NOW): OpEnv {
  let n = 0;
  return { now: () => now, newId: () => `msk${String(++n).padStart(9, '0')}`, random: () => 0.25, hooks: testHooks({ cast: prepareCast }) };
}

/** Rin is Mio's, Kei is Katya's, the guard an NPC in the open, the shade an NPC standing in the fog (when there is one). */
function table(mask?: SceneMask): World {
  return memoryWorld({
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['ward', 'dash', 'blast'] }),
      makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй', abilities: ['ward', 'guard-up', 'dash', 'veil-dash'] }),
      makeChar('guard', { kind: 'npc', unique: true, name: 'Страж' }),
      makeChar('shade', { kind: 'npc', unique: true, name: 'Тень' }),
    ],
    tokens: [
      makeToken('t-rin', 'rin', { p: [0, 0, 0] }),
      makeToken('t-kei', 'kei', { p: [0, 0, 3] }),
      makeToken('t-guard', 'guard', { p: [3, 0, 0] }),
      makeToken('t-shade', 'shade', { p: IN_FOG }),
    ],
    abilities: [
      makeAbility('ward', { name: 'Оберег', target: { kind: 'token' }, range: null, fx: WARD_FX }),
      makeAbility('guard-up', { name: 'Стойка', target: { kind: 'self' }, range: null, fx: GUARD_FX }),
      makeAbility('dash', { name: 'Рывок', target: { kind: 'point', relocate: 'caster' }, range: null }),
      makeAbility('veil', { name: 'Завеса', target: { kind: 'self' }, range: null, leaves: { look: LOOK, rounds: 3 } }),
      makeAbility('veil-dash', { name: 'Прыжок в завесу', target: { kind: 'point', relocate: 'caster' }, range: null, leaves: { look: LOOK, rounds: 3 } }),
      makeAbility('blast', { name: 'Взрыв', target: { kind: 'point', area: { shape: 'circle', radius: 5 } }, range: null }),
    ],
    settings: { ...DEFAULT_SWITCHES },
    clock: () => NOW,
    ...(mask ? { mask } : {}),
  });
}

function ok<T>(r: OpResult<T>): T {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.data;
}

interface Probe { socket: TableSocket; got: Array<{ event: string; args: unknown[]; volatile: boolean }> }

function probe(actor: Actor): Probe {
  const got: Probe['got'] = [];
  const record = (volatile: boolean) => (event: string, ...args: unknown[]) => {
    got.push({ event, args: JSON.parse(JSON.stringify(args)) as unknown[], volatile });
    return true;
  };
  const data: SocketData = { actor, since: 0, heard: 0, buckets: {} as SocketData['buckets'], drops: [], lastMark: 0, seen: new Map() };
  return { got, socket: { data, emit: record(false), volatile: { emit: record(true) } } as unknown as TableSocket };
}

const tokenIds = (a: Actor, w: World) => viewOf(w, a).tokens.map((t) => t.id).sort();
const charIds = (a: Actor, w: World) => viewOf(w, a).chars.map((c) => c.id).sort();
const deltas = (p: Probe) => p.got.filter((e) => e.event === 'delta').map((e) => e.args[0] as Delta);
/** Whether anything the probe was sent holds a point inside the fog square of the tests (x and z from 15 to 25 m). */
function fogIn(p: Probe): boolean {
  const inside = (v: unknown): boolean => {
    if (Array.isArray(v)) {
      if (v.length === 3 && v.every((x) => typeof x === 'number') && v[0] >= 15 && v[0] <= 25 && v[2] >= 15 && v[2] <= 25) return true;
      return v.some(inside);
    }
    return v !== null && typeof v === 'object' && Object.values(v).some(inside);
  };
  return p.got.some((e) => inside(e.args));
}
const moves = (p: Probe) => p.got.filter((e) => e.event === 'token:move').map((e) => e.args[0] as TokenMove);

describe('who gets a figurine under the fog drawn by hand', () => {
  test('a snapshot: somebody else\'s figurine under it is no player\'s, nor the card of its NPC; its owner keeps his own; the GM sees all', () => {
    const w = table(FOGGED);
    assert.deepEqual(tokenIds(GM, w), ['t-guard', 't-kei', 't-rin', 't-shade']);
    assert.deepEqual(tokenIds(MIO, w), ['t-guard', 't-kei', 't-rin']);
    assert.deepEqual(tokenIds(WATCHER, w), ['t-guard', 't-kei', 't-rin']);
    assert.equal(charIds(MIO, w).includes('shade'), false, 'the NPC under the fog is not named to a player');
    assert.equal(charIds(GM, w).includes('shade'), true);
    w.putToken({ ...w.token('t-kei')!, p: IN_FOG }, { positionOnly: true });
    assert.deepEqual(tokenIds(KATYA, w), ['t-guard', 't-kei', 't-rin'], 'Katya keeps Kei in the fog');
    assert.deepEqual(tokenIds(MIO, w), ['t-guard', 't-rin']);
    assert.equal(charIds(MIO, w).includes('kei'), true, 'a PC\'s card is public, as always');
    assert.equal(knowsChar(w, MIO, 'shade'), false, 'a roll of the shade does not name it to a player');
    assert.equal(knowsChar(w, GM, 'shade'), true);
  });

  test('an empty mask, or an open base without actions, hides nothing: the table as before', () => {
    const w = table();
    assert.deepEqual(tokenIds(MIO, w), ['t-guard', 't-kei', 't-rin', 't-shade']);
    assert.equal(w.masked([20, 0, 20]), false);
  });

  test('what a figurine under the fog carries is hidden with it', () => {
    const w = table(FOGGED);
    const thing = { id: 'cup', body: { kind: 'figure' }, carrier: { kind: 'token', id: 't-shade', offset: [0, 1, 0], ry: 0 }, hidden: false, gone: false } as never;
    assert.equal(objectLevelIn(w, MIO, thing), null);
    assert.notEqual(objectLevelIn(w, GM, thing), null);
  });
});

describe('mask:set', () => {
  test('the GM alone; the change touches every figurine and is counted; a player is refused', () => {
    const w = table();
    assert.equal(maskSet(w, MIO, { kind: 'undo' }).ok, false);
    const r = ok(maskSet(w, GM, { kind: 'add', action: FOG }));
    assert.deepEqual(r.change, { rev: 1, op: { kind: 'add', action: FOG } });
    assert.equal(r.actions, 1);
    assert.equal(r.points, 4);
    const none = maskSet(w, GM, { kind: 'fill', base: 'open' });
    assert.ok(none.ok && none.data.change !== null, 'opening all clears the list');
    const again = ok(maskSet(w, GM, { kind: 'undo' }));
    assert.equal(again.change, null, 'nothing to undo');
    assert.equal(w.maskRev, 2);
  });

  test('closing a place takes its figurines from the players at once and opening it gives them back, as «Спрятать» does', () => {
    const w = table();
    const fan = createFanout(w, () => probes.map((p) => p.socket));
    const probes = [probe(GM), probe(MIO), probe(KATYA)];
    const [gm, mio, katya] = probes;
    for (const p of probes) fan.attach(p.socket, p.socket.data.actor);
    const closed = maskSet(w, GM, { kind: 'add', action: FOG });
    assert.ok(closed.ok);
    fan.sync(closed.touched);
    assert.deepEqual(deltas(gm), [], 'the GM sees all, before and after');
    const [d] = deltas(mio);
    assert.deepEqual(d.gone?.tokens, ['t-shade']);
    assert.deepEqual(d.gone?.chars, ['shade']);
    assert.deepEqual(deltas(katya)[0].gone?.tokens, ['t-shade']);
    const opened = maskSet(w, GM, { kind: 'undo' });
    assert.ok(opened.ok);
    fan.sync(opened.touched);
    const back = deltas(mio)[1];
    assert.deepEqual(back.tokens?.map((t) => t.id), ['t-shade']);
    assert.deepEqual(back.tokens?.[0].p, IN_FOG);
    assert.deepEqual(back.chars?.map((c) => c.id), ['shade']);
  });
});

describe('moves under the fog', () => {
  test('a figurine that walks into the fog goes from the other players before its move is sent, and comes back where it comes out', () => {
    const w = table(FOGGED);
    const probes = [probe(GM), probe(MIO), probe(KATYA)];
    const [gm, mio, katya] = probes;
    const fan = createFanout(w, () => probes.map((p) => p.socket));
    for (const p of probes) fan.attach(p.socket, p.socket.data.actor);
    const env = opEnv();
    const into = ok(tokenMove(w, KATYA, { id: 't-kei', p: [18, 0, 18], final: true }, env));
    fan.moved(into.token, true, katya.socket);
    assert.deepEqual(deltas(mio)[0].gone?.tokens, ['t-kei']);
    assert.deepEqual(moves(mio), [], 'no move of it to where it hides');
    assert.deepEqual(moves(gm).map((m) => m.p), [[18, 0, 18]]);
    assert.deepEqual(deltas(katya), [], 'its owner keeps it');
    // a drag frame inside the fog reaches no other player either
    const frame = ok(tokenMove(w, KATYA, { id: 't-kei', p: [19, 0, 19], final: false }, env));
    fan.moved(frame.token, false, katya.socket);
    assert.equal(mio.got.some((e) => e.volatile), false);
    const out = ok(tokenMove(w, KATYA, { id: 't-kei', p: [10, 0, 10], final: true }, env));
    fan.moved(out.token, true, katya.socket);
    const back = deltas(mio).at(-1)!;
    assert.deepEqual(back.tokens?.map((t) => [t.id, t.p]), [['t-kei', [10, 0, 10]]]);
  });

  test('the GM\'s drag of an NPC into the fog: players see its frames up to the edge, none inside', () => {
    const w = table(FOGGED);
    const probes = [probe(GM), probe(MIO)];
    const [gm, mio] = probes;
    const fan = createFanout(w, () => probes.map((p) => p.socket));
    for (const p of probes) fan.attach(p.socket, p.socket.data.actor);
    const env = opEnv();
    for (const p of [[10, 0, 0], [14, 0, 16], [16, 0, 16], [17, 0, 17]] as Vec3[]) {
      fan.moved(ok(tokenMove(w, GM, { id: 't-guard', p, final: false }, env)).token, false, gm.socket);
    }
    const seen = mio.got.filter((e) => e.event === 'token:move').map((e) => (e.args[0] as TokenMove).p);
    assert.deepEqual(seen, [[10, 0, 0], [14, 0, 16]]);
    assert.deepEqual(deltas(mio).at(-1)?.gone?.tokens, ['t-guard']);
  });
});

describe('casts, the journal and lasting effects under the fog', () => {
  const still = { token: null, point: null, targets: [], dest: null };
  const at = (token: string) => ({ token, point: null, targets: [], dest: null });
  const record = (cast: LiveCast) => {
    const { gm, players, own } = castEntries(cast, (id) => id);
    const h = { id: cast.gm.id, at: NOW };
    const line = (c: typeof gm) => ({ ...h, kind: 'cast' as const, cast: c });
    const lines = own === undefined ? undefined : Object.fromEntries(Object.entries(own).map(([k, c]) => [k, line(c)]));
    return { kind: 'cast' as const, n: 1, gm: line(gm), players: players ? line(players) : null, ...(lines ? { own: lines } : {}) };
  };
  const reads = (cast: LiveCast, a: Actor) => journalView(record(cast), { actor: a, service: false, knows: () => true }) !== null;
  /** Four screens on one table: the GM, Mio, Katya and a watcher. */
  const screens = (w: World) => {
    const probes = [probe(GM), probe(MIO), probe(KATYA), probe(WATCHER)];
    const fan = createFanout(w, () => probes.map((p) => p.socket));
    for (const p of probes) fan.attach(p.socket, p.socket.data.actor);
    return { fan, gm: probes[0], mio: probes[1], katya: probes[2], watcher: probes[3] };
  };
  const casts = (p: Probe) => p.got.filter((e) => e.event === 'cast').length;

  test('an NPC under the fog casts for the GM alone, yet what it leaves is not hidden: it shows with it, unnamed, when the fog opens', () => {
    const w = table(FOGGED);
    const { fan, mio, katya } = screens(w);
    const { cast } = ok(castResolve(w, GM, { ability: 'guard-up', caster: 't-shade', aim: still }, opEnv(), 0));
    assert.equal(cast.gm.gm?.audience, 'all', 'the GM did not hide it: nothing it leaves is hidden for good');
    assert.equal(cast.players, null);
    assert.deepEqual(cast.own, {}, 'no player owns a figurine of it');
    fan.cast(cast, null);
    assert.deepEqual([casts(mio), casts(katya)], [0, 0]);
    assert.equal(reads(cast, MIO), false);
    assert.equal(fogIn(mio), false);
    assert.notEqual(w.token('t-shade')!.effects?.[0].hidden, true);
    ok(maskSet(w, GM, { kind: 'fill', base: 'open' }));
    const shade = viewOf(w, MIO).tokens.find((t) => t.id === 't-shade');
    assert.equal(shade?.effects?.length, 1, 'the fog opened: the shade comes back with its effect');
    assert.deepEqual([shade?.effects?.[0].name, shade?.effects?.[0].by], [null, ''], 'a cast he never got: «скрытая особенность»');
  });

  test('a player\'s own figurine under the fog casts for its owner and the GM; the others never hear of it; he takes its effect off', () => {
    const w = table(FOGGED);
    w.putToken({ ...w.token('t-kei')!, p: IN_FOG }, { positionOnly: true });
    const { fan, gm, mio, katya, watcher } = screens(w);
    const { cast } = ok(castResolve(w, KATYA, { ability: 'guard-up', caster: 't-kei', aim: still }, opEnv(), 0));
    assert.equal(cast.gm.gm?.audience, 'all');
    assert.equal(cast.players, null);
    assert.deepEqual(Object.keys(cast.own ?? {}), [nameKey('Катя')]);
    assert.deepEqual(castFor(cast, KATYA)?.caster.p, IN_FOG, 'his whole copy');
    assert.deepEqual([castFor(cast, MIO), castFor(cast, WATCHER)], [null, null]);
    assert.equal(castFor(cast, GM), cast.gm);
    fan.cast(cast, null);
    assert.deepEqual([casts(gm), casts(katya), casts(mio), casts(watcher)], [1, 1, 0, 0]);
    fan.castStop([cast], false);
    const stops = (p: Probe) => p.got.filter((e) => e.event === 'cast:stop').length;
    assert.deepEqual([stops(gm), stops(katya), stops(mio), stops(watcher)], [1, 1, 0, 0]);
    const live = createLiveCasts();
    live.add(cast);
    assert.deepEqual([live.list(KATYA, NOW).length, live.list(MIO, NOW).length, live.list(GM, NOW).length], [1, 0, 1], 'a late joiner as well');
    assert.deepEqual([reads(cast, KATYA), reads(cast, MIO), reads(cast, WATCHER), reads(cast, GM)], [true, false, false, true], 'and the journal');
    assert.equal(fogIn(mio) || fogIn(watcher), false);
    const effect = w.token('t-kei')!.effects?.[0];
    assert.ok(effect && effect.hidden !== true);
    assert.deepEqual(effect.to, [nameKey('Катя')]);
    assert.equal(viewOf(w, KATYA).tokens.find((t) => t.id === 't-kei')?.effects?.[0].name, 'Стойка', 'its owner reads it by name');
    assert.ok(tokenPatch(w, KATYA, { id: 't-kei', dropEffect: effect.id }, opEnv()).ok, 'his own effect is his to take off');
  });

  test('the owner may pick his own figurine under the fog; nobody else\'s', () => {
    const w = table(FOGGED);
    w.putToken({ ...w.token('t-kei')!, p: IN_FOG }, { positionOnly: true });
    const { cast } = ok(castResolve(w, KATYA, { ability: 'ward', caster: 't-kei', aim: at('t-kei') }, opEnv(), 0));
    const mine = castFor(cast, KATYA);
    assert.equal(mine?.picked, true, 'his copy shows what he picked');
    assert.deepEqual(mine?.targets.map((t) => t.token), ['t-kei']);
    assert.equal(castResolve(w, MIO, { ability: 'ward', caster: 't-rin', aim: at('t-kei') }, opEnv(), 0).ok, false);
    assert.equal(castResolve(w, MIO, { ability: 'ward', caster: 't-rin', aim: at('t-shade') }, opEnv(), 0).ok, false);
  });

  test('a visible guard\'s cast at the shade under the fog: no players\' copy at all, no point of the fog to any player', () => {
    const w = table(FOGGED);
    const { fan, mio, katya, watcher } = screens(w);
    const { cast } = ok(castResolve(w, GM, { ability: 'ward', caster: 't-guard', aim: at('t-shade') }, opEnv(), 0));
    assert.equal(cast.gm.gm?.audience, 'all');
    assert.deepEqual(cast.gm.point, IN_FOG, 'the GM\'s copy aims where the shade stands');
    assert.equal(cast.players, null);
    assert.deepEqual(cast.own, {});
    fan.cast(cast, null);
    assert.deepEqual([casts(mio), casts(katya), casts(watcher)], [0, 0, 0]);
    assert.equal(fogIn(mio) || fogIn(katya) || fogIn(watcher), false);
    assert.equal(reads(cast, MIO), false);
    assert.notEqual(w.token('t-shade')!.effects?.[0].hidden, true, 'its effect follows the shade, not hidden for good');
  });

  test('the GM\'s cast at a player\'s figurine under the fog goes to that player whole, to nobody else', () => {
    const w = table(FOGGED);
    w.putToken({ ...w.token('t-kei')!, p: IN_FOG }, { positionOnly: true });
    const { cast } = ok(castResolve(w, GM, { ability: 'ward', caster: 't-guard', aim: at('t-kei') }, opEnv(), 0));
    assert.deepEqual(Object.keys(cast.own ?? {}), [nameKey('Катя')]);
    assert.equal(castFor(cast, KATYA)?.picked, true);
    assert.equal(castFor(cast, MIO), null);
  });

  test('a figurine the GM hid still casts for him alone and leaves what is hidden for good, as before', () => {
    const w = table(FOGGED);
    w.putToken({ ...w.token('t-guard')!, hidden: true });
    const { cast } = ok(castResolve(w, GM, { ability: 'guard-up', caster: 't-guard', aim: still }, opEnv(), 0));
    assert.equal(cast.gm.gm?.audience, 'gm');
    assert.equal(cast.players, null);
    assert.equal(cast.own, undefined);
    assert.equal(w.token('t-guard')!.effects?.[0].hidden, true);
  });

  test('the same casts in the open reach everyone, as before', () => {
    const w = table();
    const { cast } = ok(castResolve(w, GM, { ability: 'ward', caster: 't-guard', aim: at('t-shade') }, opEnv(), 0));
    assert.equal(cast.gm.gm?.audience, 'all');
    assert.notEqual(cast.players, null);
    assert.equal(cast.own, undefined);
    const fogged = table(FOGGED);
    const open = ok(castResolve(fogged, GM, { ability: 'ward', caster: 't-guard', aim: at('t-rin') }, opEnv(), 0));
    assert.notEqual(open.cast.players, null, 'a cast that touches no fog on a scene with fog');
  });

  test('a cast that moves its caster into the fog: nothing to the players; its owner gets it whole', () => {
    const w = table(FOGGED);
    const { fan, gm, mio, katya } = screens(w);
    const npc = ok(castResolve(w, GM, { ability: 'dash', caster: 't-guard', aim: { token: null, point: IN_FOG, targets: [], dest: IN_FOG } }, opEnv(), 0));
    assert.deepEqual(npc.cast.gm.move?.to, IN_FOG);
    assert.equal(npc.cast.players, null);
    assert.deepEqual(npc.cast.own, {});
    fan.cast(npc.cast, npc.moved);
    assert.deepEqual(deltas(mio).at(-1)?.gone?.tokens, ['t-guard']);
    assert.deepEqual([casts(mio), moves(mio).length], [0, 0]);
    assert.equal(casts(gm), 1);
    const own = ok(castResolve(w, KATYA, { ability: 'dash', caster: 't-kei', aim: { token: null, point: [18, 0, 18], targets: [], dest: [18, 0, 18] } }, opEnv(), 0));
    const whole = castFor(own.cast, KATYA);
    assert.deepEqual([whole?.move?.to, whole?.point], [[18, 0, 18], [18, 0, 18]], 'its owner\'s copy is whole');
    fan.cast(own.cast, own.moved);
    assert.equal(casts(katya), 1);
    assert.equal(fogIn(mio), false, 'no point of the fog reaches another player');
    const open = ok(castResolve(w, GM, { ability: 'dash', caster: 't-rin', aim: { token: null, point: [5, 0, 5], targets: [], dest: [5, 0, 5] } }, opEnv(), 0));
    assert.deepEqual(open.cast.players?.move?.to, [5, 0, 5], 'a move in the open, as before');
  });

  test('a cast aimed into the fog goes to no player that owns nothing in it', () => {
    const w = table(FOGGED);
    const { cast } = ok(castResolve(w, GM, { ability: 'blast', caster: 't-guard', aim: { token: null, point: IN_FOG, targets: [], dest: null } }, opEnv(), 0));
    assert.equal(cast.players, null);
    assert.deepEqual(cast.own, {});
    const mine = ok(castResolve(w, MIO, { ability: 'blast', caster: 't-rin', aim: { token: null, point: IN_FOG, targets: [], dest: null } }, opEnv(), 0));
    assert.deepEqual(Object.keys(mine.cast.own ?? {}), [nameKey('Мио')], 'his own aim he gets back');
  });

  test('one question for all of them: hidden from this viewer, and from any player for what all players share', () => {
    const w = table(FOGGED);
    const shade = w.token('t-shade')!;
    assert.equal(tokenHidden(w, GM, shade), false);
    assert.equal(tokenHidden(w, MIO, shade), true);
    assert.equal(tokenHidden(w, ANY_PLAYER, shade), true);
    assert.equal(tokenFlagged(w, ANY_PLAYER, shade), false, 'the fog is not the GM\'s hiding');
    const kei: Token = { ...w.token('t-kei')!, p: IN_FOG };
    assert.equal(tokenHidden(w, KATYA, kei), false, 'the owner');
    assert.equal(tokenHidden(w, ANY_PLAYER, kei), true);
  });
});

describe('things and zones under the fog', () => {
  const objEnv = () => ({ ...opEnv(), ...objectEnv({ now: () => NOW }) });

  test('a zone an NPC under the fog leaves, or a dash leaves where it lands, is no player\'s while the fog closes its centre', () => {
    const w = table(FOGGED);
    const probes = [probe(GM), probe(MIO)];
    const mio = probes[1];
    const fan = createFanout(w, () => probes.map((p) => p.socket));
    for (const p of probes) fan.attach(p.socket, p.socket.data.actor);
    const self = castResolve(w, GM, { ability: 'veil', caster: 't-shade', aim: { token: null, point: null, targets: [], dest: null } }, objEnv(), 0);
    assert.ok(self.ok);
    fan.sync(self.touched);
    const zone = [...w.objects()].at(-1)!;
    assert.equal(zone.body.kind, 'zone');
    assert.equal(zone.hidden, false, 'not hidden for good');
    assert.equal(objectLevelIn(w, MIO, zone), null);
    assert.notEqual(objectLevelIn(w, GM, zone), null);
    const leap = castResolve(w, GM, { ability: 'veil-dash', caster: 't-guard', aim: { token: null, point: [18, 0, 18], targets: [], dest: [18, 0, 18] } }, objEnv(), 0);
    assert.ok(leap.ok);
    fan.sync(leap.touched);
    const landed = [...w.objects()].at(-1)!;
    assert.notEqual(landed.id, zone.id);
    assert.equal(objectLevelIn(w, MIO, landed), null);
    assert.equal(mio.got.some((e) => e.event === 'delta' && JSON.stringify(e.args).includes('"objects"')), false, 'no zone reached the player');
    assert.equal(fogIn(mio), false);
    // the fog opens: both come to him by the path figurines take
    const opened = maskSet(w, GM, { kind: 'fill', base: 'open' });
    assert.ok(opened.ok);
    fan.sync(opened.touched);
    const back = deltas(mio).at(-1)?.objects?.map((o) => o.id).sort();
    assert.deepEqual(back, [landed.id, zone.id].sort());
  });

  test('a thing under the fog: hidden, out of a player\'s reach; in its owner\'s hand at the edge it stays his', () => {
    const w = table(FOGGED);
    const env = objEnv();
    const [cup] = ok(objectSet(w, GM, { kind: 'add', items: [crate('Чаша', { p: IN_FOG })] }, env)).ids;
    const [box] = ok(objectSet(w, GM, { kind: 'add', items: [crate('Ящик', { p: [1, 0, 1] })] }, env)).ids;
    assert.equal(objectLevelIn(w, MIO, w.object(cup)!), null);
    assert.notEqual(objectLevelIn(w, MIO, w.object(box)!), null);
    const r = objectSet(w, MIO, { kind: 'give', id: cup, to: 't-rin' }, env);
    assert.equal(!r.ok && r.code, 'not-found', 'a thing he does not see does not exist for him');
    // Katya's figurine in the fog holds the box: hers, though the box's centre is in the fog as well
    w.putToken({ ...w.token('t-kei')!, p: IN_FOG }, { positionOnly: true });
    ok(objectSet(w, GM, { kind: 'give', id: box, to: 't-kei' }, env));
    const held = w.object(box)!;
    assert.equal(held.carrier?.id, 't-kei');
    assert.notEqual(objectLevelIn(w, KATYA, held), null, 'in its owner\'s hand');
    assert.equal(objectLevelIn(w, MIO, held), null, 'hidden with the figurine that holds it');
  });

  test('a scene piece is never judged by the fog: its place is an offset, the scene is public', () => {
    const w = table({ base: 'closed', actions: [] });
    const env = objEnv();
    ok(objectSet(w, GM, { kind: 'add', items: [piece('wall-1', { name: 'Стена', hp: 4, hpMax: 10 })] }, env));
    const wall = w.object('wall-1')!;
    assert.deepEqual(wall.p, [0, 0, 0]);
    assert.equal(w.masked(wall.p), true, 'the whole scene is closed');
    assert.equal(objectFogged(w, MIO, wall), false);
    assert.equal(objectLevelIn(w, MIO, wall), 'public', 'the changed piece still reaches the player');
  });

  test('a zone a cast in the fog left outside it: a plain name to those the cast did not reach, no origin, no control', () => {
    const w = table(FOGGED);
    w.putToken({ ...w.token('t-kei')!, p: IN_FOG }, { positionOnly: true });
    const r = castResolve(w, KATYA, { ability: 'veil-dash', caster: 't-kei', aim: { token: null, point: [6, 0, 6], targets: [], dest: [6, 0, 6] } }, objEnv(), 0);
    assert.ok(r.ok);
    assert.deepEqual(Object.keys(r.data.cast.own ?? {}), [nameKey('Катя')]);
    const zone = [...w.objects()].at(-1)!;
    assert.deepEqual(zone.traits.origin?.to, [nameKey('Катя')]);
    const seen = (a: Actor) => viewOf(w, a).env?.objects.find((o) => o.id === zone.id) as (ObjectPublic & { traits?: Record<string, unknown> }) | undefined;
    const mio = seen(MIO);
    assert.equal(mio?.name, 'Зона', 'Mio never got the cast');
    assert.equal(mio?.traits?.origin, undefined);
    assert.equal(mio?.traits?.control, undefined);
    assert.equal(JSON.stringify(mio).includes('Прыжок'), false);
    const katya = seen(KATYA);
    assert.equal(katya?.name, 'Прыжок в завесу', 'Katya, whose cast it was, reads it');
    assert.notEqual(katya?.traits?.control, undefined, 'and may take it off');
    // the same through the fanout
    const probes = [probe(MIO)];
    const fan = createFanout(w, () => probes.map((p) => p.socket));
    fan.attach(probes[0].socket, MIO);
    fan.sync({ chars: new Set(), tokens: new Set(), abilities: new Set(), access: false, campaign: false, settings: false, objects: new Set([zone.id]) });
    const npc = castResolve(w, GM, { ability: 'veil-dash', caster: 't-shade', aim: { token: null, point: [8, 0, 8], targets: [], dest: [8, 0, 8] } }, objEnv(), 0);
    assert.ok(npc.ok);
    fan.sync(npc.touched);
    const sent = deltas(probes[0]).flatMap((d) => d.objects ?? []) as Array<ObjectPublic & { traits?: Record<string, unknown> }>;
    assert.ok(sent.length > 0);
    assert.equal(sent.every((o) => o.name === 'Зона' && o.traits?.origin === undefined && o.traits?.control === undefined), true);
  });

  test('a visible figurine aiming its act at a thing under the fog: the player gets the act without its target', () => {
    const w = table(FOGGED);
    const [cup] = ok(objectSet(w, GM, { kind: 'add', items: [crate('Чаша', { p: IN_FOG })] }, objEnv())).ids;
    const act = { id: 'reach', t0: NOW, target: { object: cup } };
    assert.equal(actTargetShown(w, MIO, act), false);
    assert.equal(actTargetShown(w, GM, act), true);
    ok(maskSet(w, GM, { kind: 'fill', base: 'open' }));
    assert.equal(actTargetShown(w, MIO, act), true);
  });

  test('a thing that moves out of the fog on its own: the player gets it at its place, not the move from where it stood', () => {
    const w = table(FOGGED);
    const env = objEnv();
    const [cup] = ok(objectSet(w, GM, { kind: 'add', items: [crate('Чаша', { p: IN_FOG })] }, env)).ids;
    ok(objectSet(w, GM, { kind: 'move', id: cup, to: { p: [5, 0, 5], ry: 0 }, ms: 4000 }, env));
    assert.notEqual(w.object(cup)!.motion, undefined);
    const mine = viewOf(w, MIO).env?.objects.find((o) => o.id === cup) as ObjectPublic | undefined;
    assert.ok(mine, 'it stands outside the fog now');
    assert.equal(mine.motion, undefined, 'no move out of the fog');
    assert.equal(JSON.stringify(mine).includes('[20,0,20]'), false);
    const gm = viewOf(w, GM).env?.objects.find((o) => o.id === cup) as { motion?: unknown } | undefined;
    assert.notEqual(gm?.motion, undefined, 'the GM sees it go');
  });
});

describe('the way of a move through the fog', () => {
  const OUT = { segs: [{ kind: 'run' as const, points: [[20, 0, 20], [10, 0, 10], [5, 0, 5]] as Vec3[], up: [0, 1, 0] as Vec3 }] };

  test('a figurine that walks out of the fog: the GM and its owner get the way, the others see it come at its end', () => {
    const w = table(FOGGED);
    w.putToken({ ...w.token('t-kei')!, p: IN_FOG }, { positionOnly: true });
    const probes = [probe(GM), probe(MIO), probe(KATYA)];
    const [gm, mio, katya] = probes;
    const fan = createFanout(w, () => probes.map((p) => p.socket));
    for (const p of probes) fan.attach(p.socket, p.socket.data.actor);
    const shade = ok(tokenMove(w, GM, { id: 't-shade', p: [5, 0, 5], final: true, path: OUT }, opEnv()));
    fan.moved(shade.token, true, gm.socket);
    const came = deltas(mio).at(-1)?.tokens?.find((t) => t.id === 't-shade');
    assert.ok(came, 'the shade comes to the players');
    assert.equal(came.path, undefined, 'without the way it came');
    assert.ok(moves(mio).length > 0 && moves(mio).every((m) => m.path === undefined));
    assert.equal(JSON.stringify(mio.got).includes('[20,0,20]'), false);
    assert.equal(viewOf(w, MIO).tokens.find((t) => t.id === 't-shade')?.path, undefined, 'nor in a snapshot');
    assert.notEqual(viewOf(w, GM).tokens.find((t) => t.id === 't-shade')?.path, undefined);
    const kei = ok(tokenMove(w, GM, { id: 't-kei', p: [5, 0, 5], final: true, path: OUT }, opEnv()));
    fan.moved(kei.token, true, gm.socket);
    assert.notEqual(moves(katya).at(-1)?.path, undefined, 'the owner gets the way of his own');
    assert.equal(moves(mio).at(-1)?.path, undefined);
  });

  test('a way in the open goes to everyone, as before', () => {
    const w = table(FOGGED);
    const probes = [probe(GM), probe(MIO)];
    const [gm, mio] = probes;
    const fan = createFanout(w, () => probes.map((p) => p.socket));
    for (const p of probes) fan.attach(p.socket, p.socket.data.actor);
    const path = { segs: [{ kind: 'run' as const, points: [[3, 0, 0], [6, 0, 0]] as Vec3[], up: [0, 1, 0] as Vec3 }] };
    fan.moved(ok(tokenMove(w, GM, { id: 't-guard', p: [6, 0, 0], final: true, path }, opEnv())).token, true, gm.socket);
    assert.notEqual(moves(mio).at(-1)?.path, undefined);
  });
});

describe('a figurine carried by what the GM reveals (no fog)', () => {
  test('the GM shows the carrier: the player gets both figurines and both NPC cards', () => {
    const w = memoryWorld({
      chars: [makeChar('mount', { kind: 'npc', unique: true, name: 'Конь' }), makeChar('rider', { kind: 'npc', unique: true, name: 'Всадник' })],
      tokens: [
        makeToken('t-mount', 'mount', { p: [5, 0, 5], hidden: true }),
        makeToken('t-rider', 'rider', { p: [5, 1, 5], carrier: { kind: 'token', id: 't-mount', offset: [0, 1, 0], ry: 0 } }),
      ],
      settings: { ...DEFAULT_SWITCHES },
      clock: () => NOW,
    });
    const probes = [probe(GM), probe(MIO)];
    const [, mio] = probes;
    const fan = createFanout(w, () => probes.map((p) => p.socket));
    for (const p of probes) fan.attach(p.socket, p.socket.data.actor);
    assert.deepEqual(tokenIds(MIO, w), []);
    const r = tokenPatch(w, GM, { id: 't-mount', hidden: false }, opEnv());
    assert.ok(r.ok);
    fan.sync(r.touched);
    const d = deltas(mio).at(-1)!;
    assert.deepEqual(d.tokens?.map((t) => t.id).sort(), ['t-mount', 't-rider']);
    assert.deepEqual(d.chars?.map((c) => c.id).sort(), ['mount', 'rider'], 'the rider\'s card with its figurine');
  });
});

describe('the event mask and its opId', () => {
  test('only to screens that got a snapshot; the GM\'s opId comes back in the change', () => {
    const w = table();
    const probes = [probe(GM), probe(MIO), probe(KATYA)];
    const [gm, mio, katya] = probes;
    const fan = createFanout(w, () => probes.map((p) => p.socket));
    fan.attach(gm.socket, GM);
    fan.attach(mio.socket, MIO);
    const r = ok(maskSet(w, GM, { kind: 'add', action: FOG }, 'stroke-7'));
    assert.deepEqual(r.change, { rev: 1, op: { kind: 'add', action: FOG }, opId: 'stroke-7' });
    fan.mask(r.change!);
    const told = (p: Probe) => p.got.filter((e) => e.event === 'mask').length;
    assert.deepEqual([told(gm), told(mio), told(katya)], [1, 1, 0], 'a socket without its snapshot gets it there');
    fan.detach(mio.socket);
    fan.mask(ok(maskSet(w, GM, { kind: 'undo' })).change!);
    assert.equal(told(mio), 1);
    assert.equal(ok(maskSet(w, GM, { kind: 'add', action: FOG })).change?.opId, undefined, 'none given, none sent');
  });
});

describe('the GM\'s warning on a scene the 3D pages draw', () => {
  test('a fog that closes something on a 3D scene is a warning for its file; on a 2D scene, or an open one, none', async () => {
    const root = scratch('mask-3d');
    const dir = path.join(root, 'campaign');
    writeCampaign(dir, { files: { 'masks/example.json': printMask({ scene: 'example', base: 'open', actions: [FOG] }) } });
    const open = (sceneKind: '2d' | '3d') => openWorld({
      campaignDir: dir, scene: 'example', hooks: testHooks(), settings: { ...DEFAULT_SWITCHES }, assets: () => undefined, clock: () => NOW, pollMs: 0, log: () => {}, sceneKind,
    });
    const three = await open('3d');
    try {
      const warn = three.problems().find((p) => p.file === 'masks/example.json');
      assert.equal(warn?.level, 'warn');
      assert.match(warn?.issues[0].msg ?? '', /3D-страница его не рисует/);
      let told = 0;
      three.onProblems(() => told++);
      ok(maskSet(three.world, GM, { kind: 'fill', base: 'open' }));
      assert.equal(three.problems().some((p) => p.file === 'masks/example.json'), false, 'opened: the warning goes');
      assert.equal(told, 1);
    } finally {
      await three.close();
    }
    const two = await open('2d');
    try {
      assert.equal(two.problems().some((p) => p.file === 'masks/example.json'), false);
    } finally {
      await two.close();
    }
  });
});

describe('the chronicle', () => {
  test('a recording starts with the fog as lines after its snapshot; none on a scene without one', () => {
    assert.deepEqual(maskLines({ base: 'open', actions: [] }), []);
    assert.deepEqual(maskLines({ base: 'closed', actions: [FOG] }).map((l) => (l as { op: MaskOp }).op.kind), ['fill', 'add']);
  });
});

describe('over the wire', () => {
  test('the mask in every snapshot, its changes to every screen, its own file; a figurine under it never reaches a player', async () => {
    const root = scratch('mask-wire');
    const dir = path.join(root, 'campaign');
    writeCampaign(dir, {
      chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио' }), makeChar('shade', { kind: 'npc', unique: true, name: 'Тень' })],
      files: { 'tables/example.json': printTable({ scene: 'example', tokens: [makeToken('t-rin', 'rin'), makeToken('t-shade', 'shade', { p: IN_FOG })] }) },
    });
    const t = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), chronicle: false });
    try {
      const gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
      const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
      assert.deepEqual(mio.snapshot.mask, { rev: 0, base: 'open', actions: [] });
      assert.deepEqual(mio.snapshot.table.tokens.map((x) => x.id).sort(), ['t-rin', 't-shade']);
      const refused = await mio.request('mask:set', { op: { kind: 'fill', base: 'closed' } });
      assert.equal(refused.ok, false);
      const told = mio.next('mask');
      const gone = mio.next('delta');
      const long = await gm.request('mask:set', { op: { kind: 'add', action: FOG }, opId: 'x'.repeat(65) });
      assert.equal(long.ok, false, 'an opId past LIMITS.maskOpId is refused');
      const r = await gm.request('mask:set', { op: { kind: 'add', action: FOG }, opId: 'gm-stroke-1' });
      assert.deepEqual(r, { ok: true, rev: 1, changed: true, actions: 1, points: 4 });
      assert.deepEqual((await told)[0] as MaskChange, { rev: 1, op: { kind: 'add', action: FOG }, opId: 'gm-stroke-1' });
      assert.deepEqual(((await gone)[0] as Delta).gone?.tokens, ['t-shade']);
      const file = JSON.parse(fs.readFileSync(path.join(dir, 'masks', 'example.json'), 'utf8')) as Record<string, unknown>;
      assert.deepEqual(file, { v: 1, scene: 'example', base: 'open', actions: [FOG] });
      const late = await connectClient(t.url, { role: 'player', name: 'Катя', protocol: PROTOCOL });
      const snap: Snapshot = late.snapshot;
      assert.deepEqual(snap.mask, { rev: 1, base: 'open', actions: [FOG] });
      assert.deepEqual(snap.table.tokens.map((x) => x.id), ['t-rin']);
      assert.equal(snap.table.chars.some((c) => c.id === 'shade'), false);
      for (const c of [gm, mio, late]) c.close();
    } finally {
      await t.close();
    }
  });
});

test('a thing that remembers who held it names to a player only the figurines he gets, and says it anew as they come and go', () => {
  const w = table({ base: 'open', actions: [] });
  const [core] = ok(objectSet(w, GM, { kind: 'add', items: [crate('Ядро', { memo: { marks: 1, past: ['t-guard', 't-kei'] } })] }, objectEnv({ now: () => NOW }))).ids;
  const probes = [probe(MIO), probe(GM)];
  const fan = createFanout(w, () => probes.map((p) => p.socket));
  for (const p of probes) fan.attach(p.socket, p.socket.data.actor);
  const pastOf = (o: unknown) => (o as { traits?: { 'jjk.memo'?: { past: unknown } } } | undefined)?.traits?.['jjk.memo']?.past;
  const past = (a: Actor) => pastOf(viewOf(w, a).env?.objects.find((o) => o.id === core));
  const sent = () => pastOf(deltas(probes[0]).at(-1)?.objects?.find((o) => o.id === core));
  const hide = (hidden: boolean) => {
    const r = tokenPatch(w, GM, { id: 't-guard', hidden }, opEnv());
    assert.ok(r.ok);
    fan.sync(r.touched);
  };
  assert.deepEqual(past(MIO), ['t-guard', 't-kei']);
  hide(true);
  assert.deepEqual(past(MIO), [null, 't-kei']);
  assert.deepEqual(sent(), [null, 't-kei']);
  assert.deepEqual(past(GM), ['t-guard', 't-kei']);
  assert.ok(!JSON.stringify(viewOf(w, MIO)).includes('t-guard'));
  hide(false);
  assert.deepEqual(sent(), ['t-guard', 't-kei']);
  // taken off the table: the GM's page still has its id, the button of the marks sends the memory back whole
  const gone = tokenRemove(w, GM, ['t-guard']);
  assert.ok(gone.ok);
  fan.sync(gone.touched);
  assert.deepEqual(sent(), [null, 't-kei']);
  assert.deepEqual([past(GM), past(MIO)], [['t-guard', 't-kei'], [null, 't-kei']]);
});
