// Timed motion of scene objects on the server: the operation `move`, its journal, who may move, what each viewer is sent,
// and the platform of the Core chase going between its three stops on three pages and a late one over real sockets.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { LIMITS } from '../shared/limits.ts';
import type { ObjectStop, Pose } from '../shared/model.ts';
import type { Delta, ObjectInit, ObjectOp } from '../shared/protocol.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { printTable } from '../shared/stable-json.ts';
import { poseAt } from '../shared/objects/motion.ts';
import { viewEnv } from '../shared/view.ts';
import type { Actor, ObjectView } from '../shared/view.ts';
import { objectSet } from './object-ops.ts';
import { crate, GM, objectEnv, objectWorld, piece, player, SPECTATOR } from './objects-testkit.ts';
import type { OpResult } from './ops.ts';
import { connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

const MIO = player('Мио');
/** The platform's stops as the scene file gives them: built at the south one, the others 8 and 16 feet north. */
const STOPS: ObjectStop[] = [
  { id: 'north', label: 'Север', p: [0, 0, -4.877], ry: 0 },
  { id: 'middle', label: 'Середина', p: [0, 0, -2.438], ry: 0 },
  { id: 'south', label: 'Юг', p: [0, 0, 0], ry: 0 },
];
const PLATFORM = (): ObjectInit => piece('platform', { name: 'Платформа', stops: STOPS });

function ok<T>(r: OpResult<T>): T {
  if (!r.ok) assert.fail(`expected success, got ${JSON.stringify(r)}`);
  return r.data;
}
const code = <T>(r: OpResult<T>) => (r.ok ? 'ok' : r.code);

function setup() {
  const clock = fakeClock();
  const e = objectEnv(clock);
  const w = objectWorld();
  const set = (op: ObjectOp, a: Actor = GM) => objectSet(w, a, op, e);
  const add = (...items: ObjectInit[]) => ok(set({ kind: 'add', items })).ids;
  const obj = (id: string) => w.env.objects.find((o) => o.id === id)!;
  return { clock, w, set, add, obj };
}

describe('the operation move', () => {
  test('to a stop: one journal step stamped with the lead of a cast, the end pose in the record; undo and redo move it', () => {
    const { clock, w, set, add, obj } = setup();
    add(PLATFORM());
    const t0 = clock.now();
    ok(set({ kind: 'move', id: 'platform', stop: 'north' }));
    const m = obj('platform').motion!;
    assert.deepEqual([obj('platform').p, m.t0, m.curve, m.from.p], [STOPS[0].p, t0 + LIMITS.castLeadMs, 'ease', [0, 0, 0]]);
    assert.equal(w.env.undo.at(-1)?.label, '«Платформа»: Север');
    const seq = w.env.seq;
    ok(set({ kind: 'move', id: 'platform', stop: 'north' }));
    assert.equal(w.env.seq, seq, 'going where it goes already changes nothing');
    clock.advance(10_000);
    ok(set({ kind: 'move', id: 'platform', stop: 'middle', ms: 4000, curve: 'linear' }));
    assert.deepEqual([obj('platform').motion?.dur, obj('platform').motion?.curve], [4000, 'linear']);
    clock.advance(1000);
    ok(set({ kind: 'undo', seq: w.env.seq }));
    assert.deepEqual(obj('platform').p, STOPS[0].p, 'undo moves it back');
    const back = obj('platform').motion!;
    assert.equal(back.t0, clock.now() + LIMITS.castLeadMs);
    assert.equal(back.dur, 4000);
    ok(set({ kind: 'redo', seq: w.env.seq }));
    assert.deepEqual(obj('platform').p, STOPS[1].p);
  });

  test('to a pose along an arc; refusals: players and spectators, no object, no stops, no such stop, a destroyed object', () => {
    const { w, set, add, obj } = setup();
    add(PLATFORM());
    const [box] = add(crate('Ядро', { p: [2, 0, 2] }));
    const steps = w.env.undo.length;
    for (const a of [MIO, SPECTATOR]) assert.equal(code(set({ kind: 'move', id: 'platform', stop: 'north' }, a)), 'forbidden');
    assert.deepEqual(obj('platform').p, [0, 0, 0]);
    assert.equal(w.env.undo.length, steps);
    assert.equal(code(set({ kind: 'move', id: 'nobody', stop: 'north' })), 'not-found');
    assert.equal(code(set({ kind: 'move', id: box, stop: 'north' })), 'bad-input');
    assert.equal(code(set({ kind: 'move', id: 'platform', stop: 'west' })), 'bad-input');
    const to: Pose = { p: [8, 0, 2], ry: 0 };
    ok(set({ kind: 'move', id: box, to, curve: 'arc', apex: 3, ms: 1200 }));
    assert.deepEqual(obj(box).motion, { from: { p: [2, 0, 2], ry: 0 }, to, t0: obj(box).motion!.t0, dur: 1200, curve: 'arc', apex: 3 });
    assert.equal(w.env.undo.at(-1)?.label, 'перемещение «Ядро»');
    ok(set({ kind: 'break', id: box, wreck: { colors: [], pieces: [] } }));
    const r = set({ kind: 'move', id: box, to: { p: [0, 0, 0], ry: 0 } });
    assert.ok(!r.ok && r.code === 'bad-input' && /почините/.test(r.msg ?? ''));
  });

  test('a hidden object\'s move reaches no player: their revision stays and their view has nothing of it', () => {
    const { clock, w, set, add, obj } = setup();
    const [hid] = add(crate('Тайник', { hidden: true, stops: STOPS }));
    const rev = w.objectRev(hid, 'public');
    const gm = w.objectRev(hid, 'gm');
    ok(set({ kind: 'move', id: hid, stop: 'north' }));
    assert.equal(w.objectRev(hid, 'public'), rev);
    assert.equal(w.objectRev(hid, 'gm'), gm + 1);
    for (const a of [MIO, SPECTATOR]) assert.ok(!JSON.stringify(viewEnv(w, a) ?? {}).includes(hid));
    // shown while it moves (past the lead of its start): the player gets the end, not the way it went unseen
    clock.advance(LIMITS.castLeadMs + 100);
    ok(set({ kind: 'patch', id: hid, set: { hidden: false } }));
    const seen = viewEnv(w, MIO)?.objects.find((o) => o.id === hid);
    assert.ok(seen?.view === 'public');
    assert.equal(seen.motion, undefined);
    assert.deepEqual(seen.p, obj(hid).p);
    // a move after it is shown is the players' too
    ok(set({ kind: 'move', id: hid, stop: 'south' }));
    const moved = viewEnv(w, MIO)?.objects.find((o) => o.id === hid);
    assert.ok(moved?.view === 'public');
    assert.deepEqual(moved.motion, obj(hid).motion);
  });
});

// ── Over real sockets ────────────────────────────────────────────────────────

describe('motion over real sockets', () => {
  test('the platform goes between its three stops identically on three pages; a late page gets the end; undo moves it back', async () => {
    const root = scratch('object-motion');
    const campaignDir = path.join(root, 'campaign');
    writeCampaign(campaignDir, {
      chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' })],
      files: { 'tables/example.json': printTable({ scene: 'example', tokens: [makeToken('t-rin', 'rin', { p: [0, 0, 0] })] }) },
    });
    const clock = fakeClock();
    const t = await startTable({ campaignDir, stateDir: path.join(root, 'state'), clock: clock.now });
    const clients: TestClient[] = [];
    const join = async (c: Promise<TestClient>) => {
      const client = await c;
      clients.push(client);
      return client;
    };
    try {
      const gm = await join(connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }));
      const mio = await join(connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL }));
      const watcher = await join(connectClient(t.url, { role: 'player', name: '', protocol: PROTOCOL }));
      const send = async (op: ObjectOp) => {
        clock.advance(2000);
        const ack = await gm.request('object:set', { op });
        if (!ack.ok) assert.fail(JSON.stringify(ack));
        for (const c of clients) await c.sync();
      };
      const platformOf = (c: TestClient): ObjectView | undefined => {
        let found: ObjectView | undefined = c.snapshot.table.env?.objects.find((o) => o.id === 'platform');
        for (const e of c.events) {
          if (e.event !== 'delta') continue;
          const d = e.args[0] as Delta;
          found = d.objects?.find((o) => o.id === 'platform') ?? (d.gone?.objects?.includes('platform') ? undefined : found);
        }
        return found;
      };
      /** The pose a page draws at the server moment `at`, from what it holds. */
      const poseOn = (c: TestClient, at: number): Pose => {
        const v = platformOf(c);
        if (v === undefined || v.view === 'absent') return { p: [0, 0, 0], ry: 0 };
        return poseAt(v, at);
      };
      const gap = (a: Pose, b: Pose) => Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]);
      /** Samples the move through its whole length on every page; the largest gap between two pages, metres. */
      const spread = (pages: TestClient[]) => {
        const v = platformOf(gm);
        assert.ok(v?.view === 'gm' && v.motion !== undefined);
        let worst = 0;
        for (let k = -0.1; k <= 1.1; k += 0.05) {
          const at = v.motion.t0 + k * v.motion.dur;
          const poses = pages.map((c) => poseOn(c, at));
          for (const p of poses) worst = Math.max(worst, gap(p, poses[0]));
        }
        return worst;
      };

      await send({ kind: 'add', items: [PLATFORM()] });
      const refused = await mio.request('object:set', { op: { kind: 'move', id: 'platform', stop: 'north' } });
      assert.deepEqual(refused, { ok: false, code: 'forbidden' });

      for (const stop of ['north', 'middle', 'south', 'middle']) {
        // each move starts from a stop: the one before is over
        clock.advance(20_000);
        await send({ kind: 'move', id: 'platform', stop });
        assert.ok(spread([gm, mio, watcher]) < 0.01, `to ${stop}: the pages agree within a centimetre`);
        const v = platformOf(gm);
        assert.ok(v?.view === 'gm' && v.motion !== undefined);
        const end = STOPS.find((s) => s.id === stop)!;
        for (const c of [gm, mio, watcher]) assert.ok(gap(poseOn(c, v.motion.t0 + v.motion.dur), end) < 1e-9, `${stop}: ends at the stop`);
        // the middle of the way lies between the stops on every page
        const mid = poseOn(mio, v.motion.t0 + v.motion.dur / 2);
        assert.ok(gap(mid, end) > 0.5, 'halfway it is still on its way');
      }

      clock.advance(60_000);
      const late = await join(connectClient(t.url, { role: 'player', name: 'Катя', protocol: PROTOCOL }));
      assert.ok(gap(poseOn(late, clock.now()), STOPS[1]) < 1e-9, 'a late page draws the end at once');

      await send({ kind: 'undo', seq: newestSeq(gm) ?? 0 });
      for (const c of [gm, mio, watcher, late]) {
        const v = platformOf(c);
        assert.ok(v !== undefined && v.view !== 'absent' && v.motion !== undefined);
        assert.deepEqual(v.p, STOPS[2].p, 'undo sends it back to the south stop');
        assert.ok(v.motion.t0 > clock.now(), 'and plays the way back from the stamped moment');
      }
      assert.ok(spread([gm, mio, watcher, late]) < 0.01, 'the way back agrees on every page');
    } finally {
      for (const c of clients) c.close();
      await t.close();
    }
  });
});

/** The seq of the newest step the GM's page holds. */
function newestSeq(gm: TestClient): number | null {
  let seq: number | null = gm.snapshot.table.env?.undo?.seq ?? null;
  for (const e of gm.events) {
    if (e.event !== 'delta') continue;
    const env = (e.args[0] as Delta).env;
    if (env !== undefined) seq = env.undo?.seq ?? null;
  }
  return seq;
}
