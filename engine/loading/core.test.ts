// engine/loading/core.test.ts
// When the loading screen may go: gates, tracked loads, the warm-up hook, calm frames, the ceilings.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CALM_MIN_FRAMES, CALM_WINDOW_MS, FLAT_PACE, GATE_MS, GRACE_MS, MAX_MS, SETTLE_MAX_MS, createLoadingCore } from './core.ts';
import type { Pace } from './core.ts';
import { listenLoads, trackLoad, trackPicture } from './track.ts';

/** Frames of 16 ms that cover the calm window. */
const CALM_FRAMES = Math.ceil(CALM_WINDOW_MS / 16) + 2;

function page({ visible = true, pace }: { visible?: boolean; pace?: Pace } = {}) {
  let t = 0;
  let busy = false;
  const core = createLoadingCore({ now: () => t, visible: () => visible, busy: () => busy, ...(pace ? { pace } : {}) });
  return {
    core,
    advance(ms: number) {
      t += ms;
    },
    /** n frames of `ms` each. */
    frames(n: number, ms = 16) {
      for (let i = 0; i < n; i++) {
        t += ms;
        core.frame(t);
      }
    },
    setBusy(v: boolean) {
      busy = v;
    },
  };
}

const flush = () => new Promise((r) => setImmediate(r));

test('waits for every gate, then for the loads, then for calm frames', async () => {
  const p = page();
  const build = p.core.hold('build');
  const table = p.core.hold('table');
  assert.equal(p.core.state().stage, 'build');
  build();
  assert.equal(p.core.state().stage, 'table');
  let finish!: () => void;
  p.core.track(new Promise<void>((r) => (finish = r)));
  table();
  assert.equal(p.core.state().stage, 'assets');
  p.frames(100);
  assert.equal(p.core.state().done, false);
  finish();
  await flush();
  p.frames(Math.ceil(GRACE_MS / 16) + 1);
  assert.equal(p.core.state().stage, 'graphics');
  p.frames(Math.ceil(GRACE_MS / 16) + 1);
  assert.equal(p.core.state().stage, 'settle');
  p.frames(CALM_FRAMES + 2);
  const s = p.core.state();
  assert.equal(s.done, true);
  assert.equal(s.progress, 1);
});

test('runs the warm-up hook once and waits for what it returns', async () => {
  const p = page();
  const open = p.core.hold('build');
  let runs = 0;
  let finish!: () => void;
  p.core.onLoaded(() => {
    runs++;
    return new Promise<void>((r) => (finish = r));
  });
  open();
  p.frames(40);
  assert.equal(runs, 1);
  assert.equal(p.core.state().stage, 'graphics');
  p.frames(200);
  assert.equal(p.core.state().done, false);
  finish();
  await flush();
  p.frames(Math.ceil(GRACE_MS / 16) + CALM_FRAMES + 4);
  assert.equal(p.core.state().done, true);
  assert.equal(runs, 1);
});

test('a spike keeps the world unsettled until it leaves the window', () => {
  const p = page();
  p.core.hold('build')();
  p.frames(40);
  assert.equal(p.core.state().stage, 'settle');
  p.frames(CALM_FRAMES - 10);
  p.frames(1, 400);
  p.frames(10);
  assert.equal(p.core.state().done, false);
  p.frames(CALM_FRAMES);
  assert.equal(p.core.state().done, true);
});

test('evenly slow frames settle too (a weak machine, software rendering)', () => {
  const p = page();
  p.core.hold('build')();
  p.frames(5, 190);
  assert.equal(p.core.state().stage, 'settle');
  p.frames(Math.ceil(CALM_WINDOW_MS / 190) + 3, 190);
  assert.equal(p.core.state().done, true);
});

test('the settling stage ends after its ceiling, spikes or busy', () => {
  const p = page();
  p.setBusy(true);
  p.core.hold('build')();
  p.frames(40);
  assert.equal(p.core.state().stage, 'settle');
  // a spike every fourth frame: never calm
  let spent = 0;
  for (let i = 0; spent < SETTLE_MAX_MS - 400; i++) {
    const ms = i % 4 === 3 ? 300 : 20;
    p.frames(1, ms);
    spent += ms;
  }
  assert.equal(p.core.state().done, false);
  p.frames(2, 300);
  assert.equal(p.core.state().done, true);
});

test('waits while something is busy (the graphics probe)', () => {
  const p = page();
  p.setBusy(true);
  p.core.hold('build')();
  p.frames(200);
  assert.equal(p.core.state().done, false);
  p.setBusy(false);
  p.frames(1);
  assert.equal(p.core.state().done, true);
});

test('a hidden page settles without frames', () => {
  const p = page({ visible: false });
  p.core.hold('build')();
  for (let i = 0; i < 5; i++) {
    p.advance(GRACE_MS + 1);
    p.core.state();
  }
  assert.equal(p.core.state().done, true);
});

test('a gate held too long and the whole wait have ceilings', () => {
  const p = page({ visible: false });
  p.core.hold('build')();
  p.core.hold('table');
  p.advance(GATE_MS - 1);
  assert.equal(p.core.state().stage, 'table');
  p.advance(2);
  for (let i = 0; i < 5; i++) {
    p.advance(GRACE_MS + 1);
    p.core.state();
  }
  assert.equal(p.core.state().done, true);

  const q = page();
  q.core.hold('build');
  q.advance(MAX_MS);
  assert.equal(q.core.state().done, true);
});

test('a pause for the player stops every ceiling', () => {
  const p = page({ visible: false });
  p.core.hold('build')();
  p.core.pause(true);
  const table = p.core.hold('table');
  p.advance(MAX_MS * 3);
  assert.equal(p.core.state().done, false);
  p.core.pause(false);
  assert.equal(p.core.state().stage, 'table');
  table();
  for (let i = 0; i < 5; i++) {
    p.advance(GRACE_MS + 1);
    p.core.state();
  }
  assert.equal(p.core.state().done, true);
});

test('a pause for the files of the scene says so and stops the ceilings too', () => {
  const p = page();
  p.core.hold('build');
  p.core.pause(true, 'assets');
  p.advance(MAX_MS * 3);
  assert.deepEqual([p.core.state().stage, p.core.state().done], ['assets', false]);
  p.core.pause(false);
  assert.equal(p.core.state().stage, 'build');
});

test('while the scene is put together the screen says that, not that files are on their way, and no ceiling counts', () => {
  const p = page();
  p.core.hold('build');
  p.core.pause(true, 'build');
  p.advance(MAX_MS * 3);
  const { stage, done, loaded, total } = p.core.state();
  assert.deepEqual([stage, done, loaded, total], ['build', false, 0, 0]);
});

test('the bar never goes back and stays short of full until done', async () => {
  const p = page();
  const open = p.core.hold('build');
  const seen: number[] = [p.core.state().progress];
  open();
  const loads = [0, 1, 2].map(() => {
    let r!: () => void;
    p.core.track(new Promise<void>((res) => (r = res)));
    return r;
  });
  seen.push(p.core.state().progress);
  loads[0]();
  await flush();
  seen.push(p.core.state().progress);
  // more loads show up: the share drops, the bar holds
  for (let i = 0; i < 5; i++) p.core.track(new Promise<void>(() => {}));
  seen.push(p.core.state().progress);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1], `${seen}`);
  assert.ok(seen.at(-1)! < 1);
});

test('while the scene waits for its files, each finished one moves the bar past a quarter, and it never goes back', async () => {
  const p = page();
  p.core.hold('build');
  p.core.pause(true, 'assets');
  const ends = Array.from({ length: 4 }, () => {
    let r!: () => void;
    p.core.track(new Promise<void>((res) => (r = res)));
    return r;
  });
  const seen = [p.core.state().progress];
  for (const end of ends) {
    end();
    await flush();
    seen.push(p.core.state().progress);
  }
  assert.deepEqual(seen.map((x) => Math.round(x * 1000) / 1000), [0, 0.125, 0.25, 0.375, 0.5]);
  p.core.pause(false);
  assert.equal(p.core.state().progress, 0.5);
});

test('a failed load counts as finished', async () => {
  const p = page();
  p.core.track(Promise.reject(new Error('404')));
  p.core.hold('build')();
  await flush();
  p.frames(Math.ceil((2 * GRACE_MS) / 16) + CALM_FRAMES + 4);
  assert.equal(p.core.state().done, true);
});

test('a flat map opens sooner, and not before a frame could ask for what it needs', async () => {
  const p = page({ pace: FLAT_PACE });
  const table = p.core.hold('table');
  p.frames(5);
  table();
  // a slow phone: the pause is long over, and no frame was drawn with the table
  p.advance(5 * FLAT_PACE.graceMs);
  assert.equal(p.core.state().stage, 'table');
  p.advance(5 * FLAT_PACE.graceMs);
  assert.notEqual(p.core.state().stage, 'graphics');
  // the first frame asks for a portrait
  let came!: () => void;
  p.core.track(new Promise<void>((r) => (came = r)));
  p.frames(200);
  assert.equal(p.core.state().done, false);
  came();
  await flush();
  p.frames(Math.ceil((2 * FLAT_PACE.graceMs + FLAT_PACE.calmMs) / 16) + 6);
  assert.equal(p.core.state().done, true);
  // the frames of a slow page count, not the time alone
  const slow = page({ pace: FLAT_PACE });
  slow.core.hold('build')();
  slow.frames(2 * FLAT_PACE.graceFrames + CALM_MIN_FRAMES - 1, 200);
  assert.equal(slow.core.state().done, false);
  slow.frames(4, 200);
  assert.equal(slow.core.state().done, true);
});

test('a picture something stands in for holds the screen while other loads still end, and not for good', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const tick = async (ms: number) => {
    for (; ms > 0; ms -= 500) {
      now += 500;
      t.mock.timers.tick(500);
      await flush();
    }
  };
  const loads: Array<Promise<unknown>> = [];
  const stop = listenLoads((l) => void loads.push(l));
  const over: boolean[] = [];
  const picture = () => {
    const img = new EventTarget();
    trackPicture(img as HTMLImageElement);
    const at = loads.length - 1;
    over[at] = false;
    void loads[at].then(() => (over[at] = true));
    return img;
  };
  const [came, broke, second] = [picture(), picture(), picture()];
  picture();
  let map!: () => void;
  void trackLoad(new Promise<void>((done) => (map = done)));
  came.dispatchEvent(new Event('load'));
  broke.dispatchEvent(new Event('error'));
  await flush();
  assert.deepEqual(over, [true, true, false, false]);
  // the map itself takes half a minute: the link is slow, not dead
  await tick(30_000);
  assert.deepEqual(over, [true, true, false, false]);
  map();
  await tick(12_000);
  second.dispatchEvent(new Event('load'));
  await tick(12_000);
  assert.deepEqual(over, [true, true, true, false]);
  await tick(4_000);
  assert.deepEqual(over, [true, true, true, true]);
  stop();
  trackPicture(new EventTarget() as HTMLImageElement);
  assert.equal(loads.length, 5, 'with the screen gone nothing is counted');
});
