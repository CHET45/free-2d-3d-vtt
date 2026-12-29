// The screen for a television without a page: when its view moves and where to, how it comes back.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { frameFlat, keepsFlat, wholeMap } from '../../../engine2d/tv-frame.ts';
import { toScreen } from '../../../engine2d/view.ts';
import type { Vec3 } from '../../../shared/model.ts';
import { createFollow, leadFloor, LONGEST_MS, POINTED_MS, REST_MS, type Followed } from './follow.ts';
import { runTvLink, WAIT_MS, type TvState } from './link.ts';
import { framePose, keepsPose, tvSide } from './pose.ts';

/** A clock of its own: `run` goes on by so many milliseconds. */
function clock() {
  let now = 0;
  let waits: Array<{ at: number; fn: () => void }> = [];
  return {
    now: () => now,
    later(fn: () => void, ms: number) {
      const w = { at: now + ms, fn };
      waits.push(w);
      return () => { waits = waits.filter((x) => x !== w); };
    },
    run(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = waits.filter((w) => w.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        waits = waits.filter((x) => x !== next);
        now = Math.max(now, next.at);
        next.fn();
      }
      now = end;
    },
  };
}

const TV = { w: 1920, h: 1080 };
const MAP = { w: 60, h: 40 };

test('no words of the screen are smaller than those that read from three metres', () => {
  const css = fs.readFileSync(path.join(import.meta.dirname, 'tv.css'), 'utf8');
  const sizes = [...css.matchAll(/([^{}]+)\{[^}]*font-size: ([\d.]+)vh/g)].map(([, who, vh]) => ({ who: who.trim().split('\n').at(-1)!, vh: Number(vh) }));
  assert.ok(sizes.length > 15);
  // 2.3 % of the height: 16 mm of a screen of 55 inches, whose capitals take a fifth of a degree from three metres
  assert.deepEqual(sizes.filter((x) => x.vh < 2.3), []);
});

describe('the view of a flat map', () => {
  test('holds everybody, never farther out than the map and never close on one', () => {
    const spread: Array<[number, number]> = [[25, 25], [50, 32], [42, 50]];
    const v = frameFlat(spread, TV, { w: 100, h: 80 });
    for (const [x, z] of spread) {
      const [px, py] = toScreen(v, TV, x, z);
      assert.ok(px > 0.15 * TV.w && px < 0.85 * TV.w && py > 0.15 * TV.h && py < 0.85 * TV.h, `${px} ${py}`);
    }
    const edge = frameFlat([[2, 20]], TV, MAP);
    assert.ok(Math.abs(toScreen(edge, TV, 0, 20)[0]) < 1e-6, 'the map fills the screen by its edge');
    assert.equal(keepsFlat(edge, [[2, 20]], TV, MAP), true);
    assert.deepEqual(frameFlat([[0, 0], [60, 40]], TV, MAP), wholeMap(TV, MAP));
    assert.equal(frameFlat([[20, 20]], TV, MAP).scale, TV.h / 15);
  });
  test('stays while they walk inside it, moves when one leaves the middle or they have gathered', () => {
    const v = frameFlat([[20, 20], [26, 20]], TV, MAP);
    assert.equal(keepsFlat(v, [[21.5, 20], [27, 21.5]], TV, MAP), true);
    assert.equal(keepsFlat(v, [[20, 20], [36, 20]], TV, MAP), false);
    assert.equal(keepsFlat(wholeMap(TV, MAP), [[29, 20], [31, 20]], TV, MAP), false);
  });
});

describe('the camera of a 3D scene', () => {
  const lens = { fov: 40 * Math.PI / 180, aspect: 16 / 9 };
  const side = tvSide({ position: [10, 3, 40], target: [0, 1, 0] });
  test('looks down enough for the walls, from the side of the first view', () => {
    assert.ok(Math.asin(side[1]) >= 42 * Math.PI / 180 - 1e-9);
    assert.ok(side[2] > 0 && Math.abs(side[0] / side[2] - 10 / 40) < 1e-9);
  });
  test('holds everybody and stays while they stand well in it', () => {
    const party: Vec3[] = [[0, 0, 0], [12, 0, 3], [4, 3, -9]];
    const p = framePose(party, side, lens);
    assert.equal(keepsPose(p, party, side, lens), true);
    assert.equal(keepsPose(p, [...party, [40, 0, 0]], side, lens), false);
    assert.equal(keepsPose(p, [[1, 0, 0], [11, 0, 2], [4, 3, -8]], side, lens), true, 'a step moves nothing');
    const far = framePose([[-40, 0, 0], [40, 0, 0]], side, lens);
    assert.equal(keepsPose(far, [[0, 0, 0], [1, 0, 0]], side, lens), false);
  });
});

function follower() {
  const c = clock();
  const did: string[] = [];
  let party: Followed[] = [];
  let turn: Followed | null = null;
  let foes: Followed[] = [];
  let locked = false;
  const f = createFollow({
    camera: {
      floorOf: (y) => Math.round(y / 3),
      frame: (pts, floor, cut) => did.push(`${cut ? 'cut' : 'glide'} ${floor}: ${pts.map((p) => p[0]).join()}`),
      whole: (cut) => did.push(`whole${cut ? ' cut' : ''}`),
      stop: () => did.push('stop'),
    },
    party: () => party, turn: () => turn, foes: () => foes, locked: () => locked, now: c.now, later: c.later,
  });
  return {
    c, f,
    put(...at: Array<[number, number?]>) { party = at.map(([x, y = 0], i) => ({ id: `t${i}`, p: [x, y, 0] })); },
    say(x: number | null) { turn = x === null ? null : { id: 'foe', p: [x, 0, 0] }; },
    meet(...at: number[]) { foes = at.map((x, i) => ({ id: `f${i}`, p: [x, 0, 0] })); },
    lock(on: boolean) { locked = on; },
    /** What it did since the last look. */
    did: () => did.splice(0),
  };
}

describe('when the view moves', () => {
  test('at once the first time, then after the steps have ended, and not for a step of anybody else', () => {
    const r = follower();
    r.put([1], [2]);
    r.f.changed();
    assert.deepEqual(r.did(), ['cut 0: 1,2']);
    r.f.changed();
    r.c.run(10_000);
    assert.deepEqual(r.did(), [], 'nobody of the party moved');
    for (const x of [3, 4, 5]) {
      r.put([x], [2]);
      r.f.changed();
      r.c.run(REST_MS - 100);
    }
    assert.deepEqual(r.did(), []);
    r.c.run(100);
    assert.deepEqual(r.did(), ['glide 0: 5,2']);
  });
  test('a long walk is followed on the way', () => {
    const r = follower();
    r.put([0]);
    r.f.changed();
    r.did();
    for (let ms = 0; ms < LONGEST_MS + 200; ms += 200) {
      r.put([ms]);
      r.f.changed();
      r.c.run(200);
    }
    assert.equal(r.did().length, 1);
  });
  test('in a fight those who stand against the party near it are in the picture before their turn, one far away is not', () => {
    const r = follower();
    r.put([1], [2]);
    r.f.changed();
    r.meet(9, 40);
    r.f.changed();
    r.c.run(REST_MS);
    r.meet(10, 40);
    r.f.changed();
    r.c.run(REST_MS);
    r.meet();
    r.f.changed();
    r.c.run(REST_MS);
    assert.deepEqual(r.did(), ['cut 0: 1,2', 'glide 0: 1,2,9', 'glide 0: 1,2,10', 'glide 0: 1,2']);
    r.put();
    r.meet(9);
    r.f.changed();
    r.c.run(REST_MS);
    assert.deepEqual(r.did(), ['whole'], 'nobody of the party is here');
  });
  test('the floor most are on is shown; whose turn it is stands in the picture; nobody left: the whole scene', () => {
    const r = follower();
    r.put([1], [2, 3], [3, 3]);
    r.f.changed();
    r.say(9);
    r.f.changed();
    r.c.run(REST_MS);
    r.put([1], [3]);
    r.f.changed();
    r.c.run(REST_MS);
    r.put();
    r.f.changed();
    r.c.run(REST_MS);
    assert.deepEqual(r.did(), ['cut 1: 2,3', 'glide 1: 2,3', 'glide 0: 1,3,9', 'whole']);
    assert.equal(leadFloor([0, 1], 0), 0);
    assert.equal(leadFloor([0, 1], null), 1);
  });
  test('where the GM points it stays, then the next step takes it back; held cameras stay as long as they are held', () => {
    const r = follower();
    r.put([1]);
    r.f.changed();
    r.f.pointed();
    r.put([2]);
    r.f.changed();
    r.c.run(POINTED_MS + 1);
    assert.deepEqual(r.did(), ['cut 0: 1', 'stop']);
    r.put([3]);
    r.f.changed();
    r.c.run(REST_MS);
    assert.deepEqual(r.did(), ['glide 0: 3']);
    r.lock(true);
    r.put([4]);
    r.f.changed();
    r.c.run(60_000);
    r.lock(false);
    r.f.changed();
    r.c.run(REST_MS);
    assert.deepEqual(r.did(), []);
    r.put([5]);
    r.f.changed();
    r.c.run(REST_MS);
    assert.deepEqual(r.did(), ['glide 0: 5']);
    r.f.pointed();
    r.f.back();
    assert.deepEqual(r.did(), ['stop', 'glide 0: 5'], 'a link that was lost begins with the party again');
  });
});

describe('the link comes back by itself', () => {
  function linked(up = true) {
    const c = clock();
    const on = new Map<string, Array<(v?: never) => void>>();
    const shown: TvState[] = [];
    let dials = 0;
    let loads = 0;
    const link = runTvLink({
      on: ((e: string, fn: (v?: never) => void) => on.set(e, [...on.get(e) ?? [], fn])) as never,
      connect: () => { dials++; },
    }, { later: (fn, ms) => void c.later(fn, ms), show: (s) => shown.push(s), answers: () => Promise.resolve(up), reload: () => { loads++; } });
    return {
      c, link, shown, up(v: boolean) { up = v; }, dials: () => dials, loads: () => loads,
      hear: (e: string, v?: unknown) => { for (const fn of on.get(e) ?? []) fn(v as never); },
    };
  }
  test('after the server closed it, a full table and a link that is no longer good', () => {
    const r = linked();
    r.hear('connect');
    r.hear('disconnect', 'transport close');
    r.c.run(60_000);
    assert.equal(r.dials(), 0, 'the library dials by itself');
    r.hear('disconnect', 'io server disconnect');
    r.c.run(WAIT_MS.cut);
    assert.equal(r.dials(), 1);
    r.hear('connect_error', { message: 'busy' });
    r.c.run(WAIT_MS.full);
    assert.equal(r.dials(), 2);
    r.hear('connect');
    r.hear('bye', 'tv');
    r.hear('disconnect', 'io server disconnect');
    r.c.run(WAIT_MS.key - 1);
    assert.equal(r.dials(), 2);
    r.c.run(1);
    assert.equal(r.dials(), 3);
    r.hear('connect_error', { message: 'key' });
    r.hear('connect_error', { message: 'xhr poll error' });
    assert.deepEqual(r.shown, ['on', 'lost', 'lost', 'full', 'on', 'key', 'key', 'lost']);
  });
  test('a server of another version: the page loads anew once it answers, one time', async () => {
    const r = linked(false);
    r.hear('connect_error', { message: 'protocol' });
    r.link.stale();
    r.c.run(WAIT_MS.old);
    await new Promise((done) => setImmediate(done));
    assert.equal(r.loads(), 0);
    r.up(true);
    r.c.run(WAIT_MS.old);
    await new Promise((done) => setImmediate(done));
    assert.equal(r.loads(), 1);
    assert.deepEqual(r.shown, ['old']);
  });
});
