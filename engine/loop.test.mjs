// engine/loop.test.mjs
// Render on demand: the page draws a frame only when something asks for one. An idle scene draws nothing; the
// scene's ambient loops are decorative and run only while decorative animation is on.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SLOW_HZ, STRIKES, createLoop } from './loop.ts';

function bench({ decor = false, tickers = 2, tickerShadows = false } = {}) {
  const calls = [];
  const s = { decor, camera: false, playing: false, input: false, walls: false, draws: 0, shadows: 0, scene: 0, moving: 0, order: [] };
  const loop = createLoop({
    camera: () => s.camera,
    actions: () => s.playing,
    input: () => s.input,
    tickers: Array.from({ length: tickers }, (_, i) => (t, dt) => calls.push([i, t, dt])),
    decor: () => s.decor,
    tickerShadows,
    prepare: () => {
      s.order.push('prepare');
      return { width: 800, height: 600, walls: s.walls };
    },
    render: (scene, moving) => {
      s.order.push('render');
      s.draws++;
      if (scene || moving) s.shadows++;
      if (scene) s.scene++;
      if (moving) s.moving++;
    },
  });
  /** Runs `n` frames at 60 a second, returns how many were drawn. */
  const run = (n) => {
    const before = s.draws;
    for (let i = 0; i < n; i++) loop.frame(1 / 60, i * 16.7);
    return s.draws - before;
  };
  /** Runs `n` frames, returns how many shadow passes were rendered. */
  const passes = (n) => {
    const before = s.shadows;
    run(n);
    return s.shadows - before;
  };
  return { loop, s, calls, run, passes };
}

test('an idle scene with decorative animation off draws no frame after the first', () => {
  const b = bench({ decor: false });
  assert.equal(b.run(1), 1, 'the first frame is drawn');
  assert.equal(b.run(600), 0, 'ten seconds idle: 0 frames a second');
});

test('with decorative animation off the ambient loops stand in their rest pose and are not run', () => {
  const b = bench({ decor: false });
  b.run(300);
  assert.deepEqual(b.calls, [[0, 0, 0], [1, 0, 0]], 'each loop once, at t = 0');
});

test('with decorative animation on the ambient loops run on their own time and every frame is drawn', () => {
  const b = bench({ decor: true, tickers: 1 });
  assert.equal(b.run(60), 60);
  assert.equal(b.calls.length, 60);
  assert.ok(Math.abs(b.calls.at(-1)[1] - 1) < 1e-9, 'one second of running time');
});

test('turning decorative animation off puts the loops back to rest, draws once, then nothing', () => {
  const b = bench({ decor: true, tickers: 1 });
  b.run(30);
  b.calls.length = 0;
  b.s.decor = false;
  assert.equal(b.run(1), 1);
  assert.deepEqual(b.calls, [[0, 0, 0]]);
  assert.equal(b.run(300), 0);
  b.s.decor = true;
  b.run(1);
  assert.ok(b.calls.at(-1)[1] < 0.02, 'running time starts over');
});

test('a scene without ambient loops never draws for them', () => {
  const b = bench({ decor: true, tickers: 0 });
  b.run(1);
  assert.equal(b.run(300), 0);
});

test('a frame hook draws only the frames it asks for; a removed hook asks for nothing', () => {
  const b = bench();
  b.run(1);
  let busy = 3;
  const off = b.loop.addFrame({ tick: () => busy-- > 0 });
  // adding a hook asks for one frame
  assert.equal(b.run(10), 3);
  busy = 100;
  off();
  assert.equal(b.run(1), 1, 'removing it asks for one frame');
  assert.equal(b.run(10), 0);
});

test('markDirty asks for exactly one frame; a place hook that asks again gets one more', () => {
  const b = bench();
  b.run(1);
  b.loop.markDirty();
  assert.equal(b.run(10), 1);
  let again = 1;
  b.loop.addFrame({ place: () => again-- > 0 && b.loop.markDirty() });
  assert.equal(b.run(10), 2);
});

test('the camera, a scene action and input each draw while they last', () => {
  const b = bench();
  b.run(1);
  for (const k of ['camera', 'playing', 'input']) {
    b.s[k] = true;
    assert.equal(b.run(5), 5, k);
    b.s[k] = false;
    assert.equal(b.run(5), 0, k);
  }
});

test('place hooks run on drawn frames only, between prepare and render, with the size', () => {
  const b = bench();
  const sizes = [];
  b.loop.addFrame({ place: (w, h) => { sizes.push([w, h]); b.s.order.push('place'); } });
  b.s.order.length = 0;
  b.run(5);
  assert.deepEqual(b.s.order, ['prepare', 'place', 'render']);
  assert.deepEqual(sizes, [[800, 600]]);
});

test('a hook added or removed during a frame does not change the frame that is running', () => {
  const b = bench();
  b.run(1);
  const seen = [];
  let offB = null;
  b.loop.addFrame({
    tick: () => {
      seen.push('a');
      offB?.();
      return false;
    },
  });
  offB = b.loop.addFrame({ tick: () => seen.push('b') && false });
  b.run(1);
  assert.deepEqual(seen, ['a'], 'b was removed before its turn: a removed hook is not called');
});

// ── The cached shadow map ─────────────────────────────────────────────────────

test('the first frame renders the shadow pass; a camera orbit reuses it on every frame', () => {
  const b = bench();
  assert.equal(b.passes(1), 1);
  b.s.camera = true;
  assert.equal(b.run(240), 240, 'every frame of the orbit is drawn');
  assert.equal(b.s.shadows, 1, 'and none of them renders shadows again');
});

test('a drag renders the pass while it moves; redraw() draws over the cached map; markDirty and markShadows render one pass', () => {
  const b = bench();
  b.run(1);
  b.s.input = true;
  assert.equal(b.passes(10), 10, 'the shadow of a dragged figurine follows it');
  b.s.input = false;
  b.loop.redraw();
  assert.equal(b.run(1), 1);
  assert.equal(b.passes(1), 0);
  b.loop.markDirty();
  assert.equal(b.passes(5), 1);
  b.loop.markShadows();
  assert.equal(b.passes(5), 1);
});

test('a hook moving something renders a pass on every frame it moves, then none; a hook with shadows: false never does', () => {
  const b = bench();
  b.run(1);
  let moving = 30;
  b.loop.addFrame({ tick: () => moving-- > 0 });
  assert.equal(b.passes(100), 30);
  let ruler = 30;
  b.loop.addFrame({ tick: () => ruler-- > 0, shadows: false });
  assert.equal(b.run(100), 30);
  assert.equal(b.passes(100), 0);
});

test('a scene action renders the pass while it plays', () => {
  const b = bench();
  b.run(1);
  b.s.playing = true;
  assert.equal(b.passes(20), 20);
  b.s.playing = false;
  assert.equal(b.passes(20), 0);
});

test('a wall the cutaway flips while the camera moves renders one pass', () => {
  const b = bench();
  b.run(1);
  b.s.camera = true;
  b.s.walls = true;
  assert.equal(b.passes(1), 1);
  b.s.walls = false;
  assert.equal(b.passes(60), 0);
});

test('ambient loops that move no caster draw every frame over the cached shadow map', () => {
  const b = bench({ decor: true });
  b.run(1);
  assert.equal(b.passes(600), 0);
  assert.equal(b.s.draws, 601, 'every frame drawn while they run');
});

test('ambient loops that move a caster render the pass on every frame they run', () => {
  const b = bench({ decor: true, tickerShadows: true });
  b.run(1);
  assert.equal(b.passes(600), 600);
});

test('the rest pose renders one pass only when the loops move a caster', () => {
  const casters = bench({ decor: true, tickerShadows: true });
  casters.run(30);
  casters.s.decor = false;
  assert.equal(casters.passes(1), 1);
  assert.equal(casters.passes(300), 0);
  const lamps = bench({ decor: true });
  lamps.run(30);
  lamps.s.decor = false;
  assert.equal(lamps.run(1), 1, 'drawn once in the rest pose');
  assert.equal(lamps.s.shadows, 1, 'over the cached map: only the first frame rendered it');
});

test('adding or removing a frame hook renders one pass: what it draws, or leaves behind, may cast', () => {
  const b = bench();
  b.run(1);
  const off = b.loop.addFrame({ shadows: false });
  assert.equal(b.passes(10), 1);
  off();
  assert.equal(b.passes(10), 1);
});

test('without the cache every drawn frame renders the pass, as before', () => {
  const b = bench();
  b.run(1);
  b.loop.setShadowCache(false);
  b.s.camera = true;
  assert.equal(b.passes(50), 50);
  b.loop.setShadowCache(true);
  b.run(1);
  assert.equal(b.passes(50), 0);
});

test('an idle page renders neither frames nor shadow passes', () => {
  const b = bench();
  b.run(1);
  assert.equal(b.passes(600), 0);
  assert.equal(b.run(600), 0);
});

test('a hook can say per frame whether its tick moved a caster', () => {
  const b = bench();
  b.run(1);
  let casts = false;
  b.loop.addFrame({ tick: () => true, shadows: () => casts });
  b.run(1);
  assert.equal(b.passes(10), 0, 'busy, nothing that casts moved');
  casts = true;
  assert.equal(b.passes(10), 10);
});

// ── Loops by distance (map parts, L6) ─────────────────────────────────────────

/** Loops with a mode each (`tickerMode`), the second with a light version; `view` reports a change of the parts. */
function placed(modes, { shadows = [], decor = true } = {}) {
  const calls = [];
  const s = { decor, modes: [...modes], view: false, draws: 0, shadows: 0 };
  const loop = createLoop({
    camera: () => false,
    actions: () => false,
    input: () => false,
    view: () => s.view,
    tickers: modes.map((_, i) => ({
      run: (t, dt) => calls.push([i, 'run', t, dt]),
      lite: i === 1 ? (t, dt) => calls.push([i, 'lite', t, dt]) : undefined,
      shadows: shadows[i] === true,
    })),
    tickerMode: (i) => s.modes[i],
    decor: () => s.decor,
    prepare: () => ({ width: 800, height: 600 }),
    render: (scene, moving) => {
      s.draws++;
      if (scene || moving) s.shadows++;
    },
  });
  const run = (n) => {
    const before = s.draws;
    for (let i = 0; i < n; i++) loop.frame(1 / 60, i * 16.7);
    return s.draws - before;
  };
  const passes = (n) => {
    const before = s.shadows;
    run(n);
    return s.shadows - before;
  };
  return { loop, s, calls, run, passes };
}

test('a loop that rests stands in its rest pose once while its neighbour keeps running', () => {
  const b = placed(['run', 'rest']);
  b.run(30);
  const second = b.calls.filter((c) => c[0] === 1);
  assert.deepEqual(second, [[1, 'run', 0, 0]], 'once, at t = 0');
  assert.equal(b.calls.filter((c) => c[0] === 0).length, 30);
});

test('when every loop rests the page stops drawing for them', () => {
  const b = placed(['run', 'run']);
  b.run(10);
  b.s.modes = ['rest', 'rest'];
  assert.equal(b.run(1), 1, 'the rest pose is drawn');
  assert.equal(b.run(600), 0, 'then nothing: far loops cost no frame');
  b.s.modes = ['run', 'rest'];
  assert.equal(b.run(60), 60);
  assert.ok(b.calls.at(-1)[2] < 1.01, 'running time started over while all rested');
});

test(`a slow loop steps ${SLOW_HZ} times a second with its light version, or itself without one, and draws only then`, () => {
  const b = placed(['slow', 'slow']);
  b.run(1);
  b.calls.length = 0;
  const drawn = b.run(60);
  const lite = b.calls.filter((c) => c[0] === 1);
  const own = b.calls.filter((c) => c[0] === 0);
  assert.ok(lite.length >= SLOW_HZ - 1 && lite.length <= SLOW_HZ, `${lite.length} steps`);
  assert.ok(lite.every((c) => c[1] === 'lite'));
  assert.ok(own.length === lite.length && own.every((c) => c[1] === 'run'), 'no light version: its own, slowly');
  assert.ok(lite.every((c) => Math.abs(c[3] - 1 / SLOW_HZ) < 0.02), 'dt covers the frames between steps');
  assert.equal(drawn, lite.length, 'a frame only when a loop stepped');
});

test('turning decorative animation off rests every loop whatever its distance', () => {
  const b = placed(['run', 'slow']);
  b.run(10);
  b.calls.length = 0;
  b.s.decor = false;
  b.run(60);
  assert.deepEqual(b.calls, [[0, 'run', 0, 0], [1, 'run', 0, 0]]);
});

test('only running or stepping loops that move a caster render the shadow pass; a caster put to rest renders one', () => {
  const b = placed(['run', 'run'], { shadows: [false, true] });
  b.run(1);
  assert.equal(b.passes(30), 30, 'the casting loop runs');
  b.s.modes = ['run', 'rest'];
  assert.equal(b.passes(1), 1, 'its rest pose');
  assert.equal(b.passes(30), 0, 'the other one moves no caster');
  b.s.modes = ['run', 'slow'];
  const p = b.passes(60);
  assert.ok(p >= SLOW_HZ - 1 && p <= SLOW_HZ, `a pass per slow step (${p})`);
});

test('a change of the parts of the view draws the next frame over both shadow maps: they hold every part', () => {
  const b = placed([], {});
  b.run(1);
  assert.equal(b.run(10), 0);
  b.s.view = true;
  assert.equal(b.run(1), 1);
  assert.equal(b.passes(1), 0);
  b.s.view = false;
  assert.equal(b.run(10), 0);
});

// ── Loops that say what they changed, loops with no place (P1 of the audit of 4 December) ──────

/** One loop per entry of `ret`: what its call returns (a function of the call's running time). */
function saying(rets, { modes, shadows = false } = {}) {
  const calls = [];
  const s = { camera: false, modes: modes ? [...modes] : null, draws: 0, shadows: 0 };
  const loop = createLoop({
    camera: () => s.camera,
    actions: () => false,
    input: () => false,
    tickers: rets.map((ret, i) => ({ run: (t, dt) => (calls.push([i, t, dt]), ret(t)), shadows })),
    tickerMode: s.modes ? (i) => s.modes[i] : undefined,
    decor: () => true,
    prepare: () => ({ width: 800, height: 600 }),
    render: (scene, moving) => {
      s.draws++;
      if (scene || moving) s.shadows++;
    },
  });
  const run = (n) => {
    const before = s.draws;
    for (let i = 0; i < n; i++) loop.frame(1 / 60, i * 16.7);
    return s.draws - before;
  };
  const passes = (n) => {
    const before = s.shadows;
    run(n);
    return s.shadows - before;
  };
  return { loop, s, calls, run, passes };
}

test('a loop that returns false changed nothing: it keeps its time but asks for no frame', () => {
  const b = saying([() => false]);
  b.run(1);
  b.calls.length = 0;
  assert.equal(b.run(120), 0, 'two seconds, no frame');
  assert.equal(b.calls.length, 120, 'called every frame all the same');
  assert.ok(Math.abs(b.calls.at(-1)[1] - (121 / 60)) < 1e-6, 'its running time goes on');
});

test('a loop draws exactly the frames it says it changed; true and undefined both count', () => {
  // a beacon that changes once a second: one frame a second
  let last = -1;
  const b = saying([(t) => {
    const step = Math.floor(t);
    if (step === last) return false;
    last = step;
    return true;
  }, () => undefined]);
  b.run(1);
  assert.equal(b.run(60), 60, 'a loop returning nothing still draws every frame');
  const c = saying([(t) => {
    const step = Math.floor(t);
    if (step === last) return false;
    last = step;
    return true;
  }]);
  last = -1;
  c.run(1);
  const drawn = c.run(180);
  assert.ok(drawn >= 2 && drawn <= 3, `three seconds, about three frames (${drawn})`);
});

test('a casting loop that changed nothing renders no shadow pass', () => {
  const b = saying([() => false], { shadows: true });
  b.run(1);
  assert.equal(b.passes(60), 0);
  const c = saying([() => true], { shadows: true });
  c.run(1);
  assert.equal(c.passes(30), 30);
});

test(`a lazy loop (no place) steps ${SLOW_HZ} times a second alone, and on every frame drawn for something else`, () => {
  const b = saying([() => true], { modes: ['lazy'] });
  b.run(1);
  b.calls.length = 0;
  const alone = b.run(60);
  assert.ok(alone >= SLOW_HZ - 1 && alone <= SLOW_HZ, `alone: ${alone} frames a second`);
  assert.equal(b.calls.length, alone, 'called only on its steps');
  assert.ok(b.calls.every((c) => Math.abs(c[2] - 1 / SLOW_HZ) < 0.02), 'dt covers the frames between steps');
  b.calls.length = 0;
  b.s.camera = true;
  assert.equal(b.run(30), 30);
  assert.equal(b.calls.length, 30, 'the camera moves: it runs with every frame');
  assert.ok(b.calls.slice(1).every((c) => Math.abs(c[2] - 1 / 60) < 1e-6), "dt of one frame, after the first call");
});

test('a lazy loop that changed nothing asks for no frame either', () => {
  const b = saying([() => false], { modes: ['lazy'] });
  b.run(1);
  assert.equal(b.run(120), 0);
});

// ── Two shadow maps: the scene's and the moving one (P2 of the audit of 4 December) ──────────────

/** Runs `n` frames of a bench, returns the scene passes and the moving passes rendered. */
const split = (b, n) => {
  const [scene, moving] = [b.s.scene, b.s.moving];
  b.run(n);
  return [b.s.scene - scene, b.s.moving - moving];
};

test('the first frame renders both maps', () => {
  const b = bench();
  assert.deepEqual(split(b, 1), [1, 1]);
});

test('figurines, table objects and effects move only the moving map: a hook, a drag, markShadows', () => {
  const b = bench();
  b.run(1);
  let moving = 20;
  b.loop.addFrame({ tick: () => moving-- > 0, shadows: true });
  b.run(1);
  assert.deepEqual(split(b, 30), [0, 19], 'a hook that moves a caster, frame by frame');
  b.s.input = true;
  assert.deepEqual(split(b, 10), [0, 10], 'a drag');
  b.s.input = false;
  b.loop.markShadows();
  assert.deepEqual(split(b, 5), [0, 1], 'markShadows: one pass of the moving map');
});

test('the scene moves only the scene map: a scene action, a wall flipped, a casting loop and its rest pose; markDirty both', () => {
  const b = bench({ decor: true, tickerShadows: true });
  b.run(1);
  assert.deepEqual(split(b, 10), [10, 0], 'a loop that moves a caster of the scene');
  b.s.decor = false;
  assert.deepEqual(split(b, 10), [1, 0], 'its rest pose');
  b.loop.markDirty();
  assert.deepEqual(split(b, 5), [1, 1]);
  b.s.playing = true;
  assert.deepEqual(split(b, 5), [5, 0], 'a door of the scene swings');
  b.s.playing = false;
  b.s.camera = true;
  b.s.walls = true;
  assert.deepEqual(split(b, 1), [1, 0], 'the cutaway flipped a wall');
  b.s.walls = false;
  assert.deepEqual(split(b, 30), [0, 0], 'the camera alone reuses both');
});

test('without the cache every drawn frame renders both maps', () => {
  const b = bench();
  b.run(1);
  b.loop.setShadowCache(false);
  b.s.camera = true;
  assert.deepEqual(split(b, 20), [20, 20]);
});

test(`slow loops step together: loops that came into the slow band on different frames still draw ${SLOW_HZ} frames a second`, () => {
  const b = saying(Array.from({ length: 6 }, () => () => true), { modes: Array.from({ length: 6 }, () => 'slow') });
  b.run(1);
  // the camera pulled back: each loop's place put it in the slow band on a frame of its own
  for (let i = 0; i < 6; i++) {
    b.s.modes[i] = 'rest';
  }
  b.run(2);
  for (let i = 0; i < 6; i++) {
    b.s.modes[i] = 'slow';
    b.run(1);
  }
  const drawn = b.run(120);
  assert.ok(drawn <= 2 * SLOW_HZ + 1, `two seconds: ${drawn} frames`);
});

test(`lazy loops step together: fifteen of them alone still draw ${SLOW_HZ} frames a second`, () => {
  const b = saying(Array.from({ length: 15 }, () => () => true), { modes: Array.from({ length: 15 }, () => 'lazy') });
  b.run(1);
  // one of them stood aside for a while (its mode came from its place): it joins the others' steps
  b.s.modes[3] = 'rest';
  b.run(5);
  b.s.modes[3] = 'lazy';
  const drawn = b.run(120);
  assert.ok(drawn <= 2 * SLOW_HZ + 1, `two seconds: ${drawn} frames`);
});

// ── A call that throws ────────────────────────────────────────────────────────

/** Loops given as functions; `heard`: what the loop told of its errors. */
function faulty(tickers, over = {}) {
  const s = { decor: true, draws: 0, heard: [], modes: tickers.map(() => 'run') };
  const loop = createLoop({
    camera: () => false,
    actions: () => false,
    input: () => false,
    tickers,
    tickerMode: (i) => s.modes[i],
    decor: () => s.decor,
    prepare: () => ({ width: 800, height: 600 }),
    render: () => s.draws++,
    failed: (what, err, stopped) => s.heard.push([what, err.message, stopped]),
    ...over,
  });
  const run = (n) => {
    const before = s.draws;
    for (let i = 0; i < n; i++) loop.frame(1 / 60, i * 16.7);
    return s.draws - before;
  };
  return { loop, s, run };
}
const boom = () => {
  throw new Error('boom');
};

test('a loop that throws is stopped at once and told of once; the frame is drawn and its neighbours run on', () => {
  let bad = 0;
  let good = 0;
  const b = faulty([() => (bad++, boom()), () => void good++]);
  assert.equal(b.run(10), 10);
  assert.deepEqual([bad, good], [1, 10]);
  assert.deepEqual(b.s.heard, [['ambient loop 1', 'boom', true]]);
  b.s.decor = false;
  b.run(1);
  assert.equal(bad, 1, 'not even for its rest pose');
  assert.equal(b.run(10), 0, 'and it asks for no frame');
});

test('a loop alone that throws, in any mode, leaves an idle page, not a standing one', () => {
  for (const mode of ['run', 'slow', 'lazy', 'rest']) {
    let calls = 0;
    const b = faulty([() => (calls++, boom())]);
    b.s.modes = [mode];
    b.run(60);
    assert.equal(calls, 1, mode);
    assert.equal(b.run(60), 0, mode);
    b.loop.redraw();
    assert.equal(b.run(5), 1, mode);
  }
});

test(`a frame hook is stopped after ${STRIKES} errors in a row, its tick and its place apart; the other hooks run on`, () => {
  const b = faulty([]);
  const n = { tick: 0, place: 0, good: 0, placed: 0 };
  b.loop.addFrame({ tick: () => (n.tick++, boom()), place: () => n.placed++ });
  b.loop.addFrame({ tick: () => (n.good++, true), place: () => (n.place++, boom()) });
  assert.equal(b.run(10), 10);
  assert.deepEqual(n, { tick: STRIKES, place: STRIKES, good: 10, placed: 10 });
  assert.deepEqual(b.s.heard.map(([what, , stopped]) => [what, stopped]).filter(([, stopped]) => stopped), [['frame hook (tick)', true], ['frame hook (place)', true]]);
  assert.equal(b.s.heard.length, 2 * STRIKES);
});

test('one bad frame of a hook costs nothing: it is called again and its errors are counted anew', () => {
  const b = faulty([]);
  let calls = 0;
  b.loop.addFrame({ tick: () => (++calls % 3 === 0 ? boom() : true) });
  assert.equal(b.run(30), 30);
  assert.equal(calls, 30);
  assert.ok(b.s.heard.every(([, , stopped]) => !stopped));
});

test('an error in the input is told of and never stops it', () => {
  let calls = 0;
  const b = faulty([], { input: () => (++calls <= 20 ? boom() : true) });
  b.run(20);
  assert.equal(b.run(5), 5, 'a drag moves the page again');
  assert.deepEqual(b.s.heard[0], ['input', 'boom', false]);
});
