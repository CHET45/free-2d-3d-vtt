// A rig figurine on the server: the GM sets a token's lasting states and its current act, the start is stamped on the
// server clock, players may not, the file keeps them, and a hidden figurine's states and acts never reach a player.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { normalizeLook } from '../shared/figure.ts';
import { nameKey } from '../shared/ids.ts';
import { DEFAULT_SWITCHES } from '../shared/model.ts';
import type { SceneObject, Token } from '../shared/model.ts';
import type { Delta } from '../shared/protocol.ts';
import { printTable } from '../shared/stable-json.ts';
import { actTargetShown, viewOf } from '../shared/view.ts';
import type { Actor, WorldRead } from '../shared/view.ts';
import { createFanout } from './fanout.ts';
import { charCreate, charPatch, tokenPatch } from './ops.ts';
import type { OpEnv, OpResult } from './ops.ts';
import type { SocketData, TableSocket } from './session.ts';
import { makeChar, makeToken, testHooks } from './testkit.ts';
import { memoryWorld } from './world.ts';
import type { World } from './world.ts';

const GM: Actor = { role: 'gm' };
const MIO: Actor = { role: 'player', name: 'Мио', key: nameKey('Мио') };
const SPECTATOR: Actor = { role: 'spectator' };
const NOW = Date.UTC(2026, 10, 18, 20, 0, 0);

function opEnv(now = NOW): OpEnv {
  let n = 0;
  return { now: () => now, newId: () => `gen${String(++n).padStart(9, '0')}`, random: () => 0.5, hooks: testHooks() };
}

/** Rin is Mio's; the curse is the GM's template, shown; the boss is hidden. */
function table(): World {
  return memoryWorld({
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }),
      makeChar('curse', { kind: 'npc', unique: false, name: 'Проклятие', vitals: { hp: 28, hpMax: 28, hpTemp: 0, counters: [] } }),
      makeChar('boss', { kind: 'npc', unique: true, name: 'Босс' }),
    ],
    tokens: [
      makeToken('t-rin', 'rin', { p: [1, 0, 1] }),
      makeToken('t-curse', 'curse', { p: [0, 0, 0], vitals: { hp: 28, hpMax: 28, hpTemp: 0, counters: [] } }),
      makeToken('t-boss', 'boss', { p: [5, 0, 5], hidden: true }),
    ],
    settings: { ...DEFAULT_SWITCHES },
  });
}

function ok<T>(r: OpResult<T>): T {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.data;
}
const code = <T>(r: OpResult<T>) => (r.ok ? 'ok' : r.code);

describe('the GM sets states and acts', () => {
  test('states replace the list; [] clears it; the act is stamped on the server clock and the same act again restarts', () => {
    const w = table();
    ok(tokenPatch(w, GM, { id: 't-curse', states: [{ id: 'carry', n: 1 }, { id: 'held' }] }, opEnv()));
    assert.deepEqual(w.token('t-curse')!.states, [{ id: 'carry', n: 1 }, { id: 'held' }]);
    ok(tokenPatch(w, GM, { id: 't-curse', act: { id: 'strike', target: { token: 't-rin' } } }, opEnv()));
    assert.deepEqual(w.token('t-curse')!.act, { id: 'strike', t0: NOW, target: { token: 't-rin' } });
    // the states stay when only the act changes
    assert.equal(w.token('t-curse')!.states?.length, 2);
    ok(tokenPatch(w, GM, { id: 't-curse', act: { id: 'strike', target: { token: 't-rin' } } }, opEnv(NOW + 2_000)));
    assert.equal(w.token('t-curse')!.act?.t0, NOW + 2_000);
    ok(tokenPatch(w, GM, { id: 't-curse', act: null, states: [] }, opEnv()));
    assert.equal('act' in w.token('t-curse')!, false);
    assert.equal('states' in w.token('t-curse')!, false);
  });

  test('each change bumps the revision every viewer holds, so it goes out as a delta', () => {
    const w = table();
    const before = w.rev('token', 't-curse', 'public');
    ok(tokenPatch(w, GM, { id: 't-curse', states: [{ id: 'stunned' }] }, opEnv()));
    const mid = w.rev('token', 't-curse', 'public');
    assert.ok(mid > before);
    ok(tokenPatch(w, GM, { id: 't-curse', act: { id: 'goo' } }, opEnv()));
    assert.ok(w.rev('token', 't-curse', 'public') > mid);
  });

  test('a player may not set states or acts, not even on an own figurine', () => {
    const w = table();
    assert.equal(code(tokenPatch(w, MIO, { id: 't-rin', states: [{ id: 'held' }] }, opEnv())), 'forbidden');
    assert.equal(code(tokenPatch(w, MIO, { id: 't-rin', act: { id: 'strike' } }, opEnv())), 'forbidden');
    assert.equal(code(tokenPatch(w, MIO, { id: 't-rin', act: null }, opEnv())), 'forbidden');
    assert.equal('states' in w.token('t-rin')!, false);
  });

  test('an act aimed at a figurine or an object that is not there is refused', () => {
    const w = table();
    assert.equal(code(tokenPatch(w, GM, { id: 't-curse', act: { id: 'strike', target: { token: 'nobody' } } }, opEnv())), 'bad-input');
    assert.equal(code(tokenPatch(w, GM, { id: 't-curse', act: { id: 'strike', target: { object: 'nothing' } } }, opEnv())), 'bad-input');
    assert.equal('act' in w.token('t-curse')!, false);
    ok(tokenPatch(w, GM, { id: 't-curse', act: { id: 'strike', target: { p: [1, 1.2, 1] } } }, opEnv()));
  });

  test('a plain figurine carries states and an act like a rig does', () => {
    const w = table();
    ok(tokenPatch(w, GM, { id: 't-rin', states: [{ id: 'prone' }], act: { id: 'wave' } }, opEnv()));
    assert.deepEqual(w.token('t-rin')!.states, [{ id: 'prone' }]);
  });

  test('the table file keeps states and the act; a late joiner gets them in the snapshot', () => {
    const w = table();
    ok(tokenPatch(w, GM, { id: 't-curse', states: [{ id: 'smash', n: 3 }], act: { id: 'banish' } }, opEnv()));
    const text = printTable({ scene: 'x', tokens: [...w.tokens()] });
    assert.ok(text.includes('"states"') && text.includes('"banish"'), text);
    const snap = viewOf(w, MIO).tokens.find((t) => t.id === 't-curse')!;
    assert.deepEqual(snap.states, [{ id: 'smash', n: 3 }]);
    assert.deepEqual(snap.act, { id: 'banish', t0: NOW });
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

describe('who learns of states and acts', () => {
  test('a hidden figurine\'s states and acts reach the GM only; a shown one reaches everyone who holds it', () => {
    const w = table();
    const gm = probe(GM);
    const mio = probe(MIO);
    const spec = probe(SPECTATOR);
    const all = [gm, mio, spec];
    const fan = createFanout(w, () => all.map((p) => p.socket));
    for (const p of all) fan.attach(p.socket, p.socket.data.actor);
    const run = (r: OpResult<unknown>) => {
      if (!r.ok) assert.fail(JSON.stringify(r));
      fan.sync(r.touched);
    };
    run(tokenPatch(w, GM, { id: 't-boss', states: [{ id: 'held' }], act: { id: 'strike', target: { token: 't-rin' } } }, opEnv()));
    for (const p of [mio, spec]) {
      const text = JSON.stringify(p.got);
      assert.equal(text.includes('t-boss') || text.includes('"held"') || text.includes('"strike"'), false, text);
    }
    assert.ok(JSON.stringify(gm.got).includes('"strike"'));
    run(tokenPatch(w, GM, { id: 't-curse', act: { id: 'strike', target: { token: 't-rin' } } }, opEnv()));
    for (const p of all) {
      const deltas = p.got.filter((e) => e.event === 'delta').map((e) => e.args[0] as Delta);
      const curse = deltas.flatMap((d) => d.tokens ?? []).find((t) => t.id === 't-curse');
      assert.deepEqual(curse?.act, { id: 'strike', t0: NOW, target: { token: 't-rin' } });
    }
  });

  test('an act aimed at a hidden figurine reaches players without its target, and with it once the target is shown', () => {
    const w = table();
    const gm = probe(GM);
    const mio = probe(MIO);
    const fan = createFanout(w, () => [gm.socket, mio.socket]);
    for (const p of [gm, mio]) fan.attach(p.socket, p.socket.data.actor);
    const run = (r: OpResult<unknown>) => {
      if (!r.ok) assert.fail(JSON.stringify(r));
      fan.sync(r.touched);
    };
    run(tokenPatch(w, GM, { id: 't-curse', act: { id: 'strike', target: { token: 't-boss' } } }, opEnv()));
    const last = (p: Probe) => p.got.filter((e) => e.event === 'delta').map((e) => e.args[0] as Delta).flatMap((d) => d.tokens ?? []).filter((t) => t.id === 't-curse').at(-1);
    assert.deepEqual(last(mio)?.act, { id: 'strike', t0: NOW });
    assert.equal(JSON.stringify(mio.got).includes('t-boss'), false);
    assert.deepEqual(last(gm)?.act?.target, { token: 't-boss' });
    assert.deepEqual(viewOf(w, MIO).tokens.find((t) => t.id === 't-curse')?.act, { id: 'strike', t0: NOW });
    // the boss is shown: the curse's act is sent again, now with its target
    mio.got.length = 0;
    run(tokenPatch(w, GM, { id: 't-boss', hidden: false }, opEnv()));
    assert.deepEqual(last(mio)?.act, { id: 'strike', t0: NOW, target: { token: 't-boss' } });
  });

  test('actTargetShown: a point always; an object only while it is shown to the viewer', () => {
    const shown = { id: 'o1', hidden: false } as SceneObject;
    const hidden = { id: 'o2', hidden: true } as SceneObject;
    const objects = new Map([[shown.id, shown], [hidden.id, hidden]]);
    const w = { token: () => undefined as Token | undefined, object: (id: string) => objects.get(id) } as unknown as WorldRead;
    assert.equal(actTargetShown(w, MIO, { id: 'goo', t0: 1, target: { p: [0, 0, 0] } }), true);
    assert.equal(actTargetShown(w, MIO, { id: 'goo', t0: 1, target: { object: 'o1' } }), true);
    assert.equal(actTargetShown(w, MIO, { id: 'goo', t0: 1, target: { object: 'o2' } }), false);
    assert.equal(actTargetShown(w, GM, { id: 'goo', t0: 1, target: { object: 'o2' } }), true);
    assert.equal(actTargetShown(w, MIO, undefined), true);
  });
});

describe('a rig is the GM\'s to give', () => {
  const rigLook = (rig: string, over: Record<string, unknown> = {}) => normalizeLook({ kind: 'rig', rig, color: '#335577', ...over });
  test('a player may not make an own character a rig, by a patch or at creation', () => {
    const w = table();
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { look: rigLook('curse') } }, opEnv())), 'forbidden');
    // a rig named beside another kind is refused too: it would come back with one click
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { look: normalizeLook({ kind: 'standee', rig: 'curse' }) } }, opEnv())), 'forbidden');
    assert.equal(w.char('rin')!.look.kind, 'standee');
    assert.equal(code(charCreate(w, MIO, { kind: 'pc', name: 'Двойник', init: { look: rigLook('curse') } }, opEnv())), 'forbidden');
  });
  test('a rig the GM gave survives the owner\'s other edits of the look; another rig does not pass', () => {
    const w = table();
    ok(charPatch(w, GM, { id: 'rin', set: { look: rigLook('puppet') } }, opEnv()));
    ok(charPatch(w, MIO, { id: 'rin', set: { look: rigLook('puppet', { color: '#aa0000' }) } }, opEnv()));
    assert.equal(w.char('rin')!.look.color, '#aa0000');
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { look: rigLook('curse') } }, opEnv())), 'forbidden');
    // the owner may leave the rig for another kind
    ok(charPatch(w, MIO, { id: 'rin', set: { look: normalizeLook({ kind: 'standee', rig: 'puppet' }) } }, opEnv()));
    // but not come back to it alone: the look is no longer that rig
    assert.equal(code(charPatch(w, MIO, { id: 'rin', set: { look: rigLook('puppet') } }, opEnv())), 'forbidden');
  });
});

describe('one state at a time', () => {
  test('a state is set, renumbered in place, taken away; two quick changes both hold', () => {
    const w = table();
    ok(tokenPatch(w, GM, { id: 't-curse', state: { id: 'held' } }, opEnv()));
    // the second click before the echo of the first: it changes the server's list, it does not replace it
    ok(tokenPatch(w, GM, { id: 't-curse', state: { id: 'glow', n: 2 } }, opEnv()));
    assert.deepEqual(w.token('t-curse')!.states, [{ id: 'held' }, { id: 'glow', n: 2 }]);
    ok(tokenPatch(w, GM, { id: 't-curse', state: { id: 'held', n: 3 } }, opEnv()));
    assert.deepEqual(w.token('t-curse')!.states, [{ id: 'held', n: 3 }, { id: 'glow', n: 2 }]);
    ok(tokenPatch(w, GM, { id: 't-curse', state: { id: 'held', n: null } }, opEnv()));
    ok(tokenPatch(w, GM, { id: 't-curse', state: { id: 'glow', n: null } }, opEnv()));
    assert.equal('states' in w.token('t-curse')!, false);
    // taking away what is not there changes nothing
    ok(tokenPatch(w, GM, { id: 't-curse', state: { id: 'held', n: null } }, opEnv()));
  });
  test('a ninth state is refused; a player may not send one', () => {
    const w = table();
    ok(tokenPatch(w, GM, { id: 't-curse', states: Array.from({ length: 8 }, (_, i) => ({ id: `s${i}` })) }, opEnv()));
    assert.equal(code(tokenPatch(w, GM, { id: 't-curse', state: { id: 'one-more' } }, opEnv())), 'bad-input');
    ok(tokenPatch(w, GM, { id: 't-curse', state: { id: 's3', n: 1 } }, opEnv()));
    assert.equal(code(tokenPatch(w, MIO, { id: 't-rin', state: { id: 'held' } }, opEnv())), 'forbidden');
  });
});
