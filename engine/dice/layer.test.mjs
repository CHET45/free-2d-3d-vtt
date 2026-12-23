// The dice layer on the roller's page: each throw lands by its own ROLL_MAX − 0.5 s, shows its number only when its
// own dice rest, reports its own landing once, and overlapping throws play side by side; the layer ticks only while
// dice roll. The three.js view is a stand-in that records its calls.

import { dom, text } from '../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { createDiceLayer, LANES, stripBox } = await import('./layer.ts');
const { readFace, shapeOf } = await import('./shapes.ts');

const MAX = 4000;
const T0 = 10_000;
const CAP = T0 + MAX - 500;

const d20 = (faces, kept = faces.map(() => true)) => ({ kind: 'dice', sign: 1, sides: 20, faces, kept, keep: null, value: 0 });
const d6 = (faces) => ({ kind: 'dice', sign: 1, sides: 6, faces, kept: faces.map(() => true), keep: null, value: 0 });

function roll(over = {}) {
  return {
    id: 'r1', t0: T0, until: T0 + MAX, by: 'Мио', role: 'player', formula: '2d20kh1+3', label: 'Атлетика', vis: 'all', from: null,
    parts: [{ ...d20([14, 6], [true, false]), keep: { mode: 'high', n: 1 }, value: 14 }, { kind: 'const', sign: 1, value: 3 }],
    total: 17,
    ...over,
  };
}

/** A stand-in view: groups of dice with their last poses. */
function fakeView(log) {
  const groups = new Map();
  let next = 1;
  let lost = false;
  const view = {
    canvas: document.createElement('canvas'),
    groups,
    resize: (w, h) => (log.sizes?.push([w, h]), { halfX: 15, halfZ: 4 }),
    add(dice, look, quality, scale, at) {
      const id = next++;
      groups.set(id, { dice, look, quality, scale, at, poses: new Map(), settled: null });
      log.adds.push(id);
      return id;
    },
    pose(id, i, p, q) {
      groups.get(id)?.poses.set(i, { p: [...p], q: [...q] });
    },
    settle(id, kept) {
      const g = groups.get(id);
      if (g) g.settled = kept;
    },
    remove(id) {
      groups.delete(id);
      log.removed.push(id);
    },
    render() {
      log.renders++;
    },
    lost: () => lost,
    lose() {
      lost = true;
    },
    dispose() {
      log.disposed++;
    },
  };
  return view;
}

function setup({ quality = 'high', readout, room } = {}) {
  dom.reset();
  const host = document.createElement('div');
  document.body.appendChild(host);
  let now = T0 + 50;
  const frames = new Set();
  let framesAdded = 0;
  const timers = new Map();
  let nextTimer = 1;
  const log = { adds: [], removed: [], renders: 0, disposed: 0, sizes: [] };
  const views = [];
  const layer = createDiceLayer({
    host,
    now: () => now,
    addFrame(hooks) {
      frames.add(hooks);
      framesAdded++;
      return () => frames.delete(hooks);
    },
    quality: () => quality,
    look: () => ({ body: '#123456', digits: '#ffffff', material: 'metal' }),
    view: () => {
      const v = fakeView(log);
      views.push(v);
      return v;
    },
    maxMs: MAX,
    readout,
    ...(room ? { room } : {}),
    timers: {
      set(fn, ms) {
        const id = nextTimer++;
        timers.set(id, { fn, at: now + ms });
        return id;
      },
      clear(id) {
        timers.delete(id);
      },
    },
  });
  const landed = [];
  layer.onLanded((ev) => landed.push({ id: ev.id, at: now }));
  const runTimers = () => {
    for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
      if (t.at <= now && timers.has(id)) {
        timers.delete(id);
        t.fn();
      }
    }
  };
  const step = (to, { frames: withFrames = true } = {}) => {
    while (now < to) {
      now = Math.min(to, now + 16);
      if (withFrames) for (const f of [...frames]) f.tick(1 / 60, now);
      runTimers();
    }
  };
  return {
    host, layer, log, landed, frames, timers, step, views,
    get framesAdded() { return framesAdded; },
    get now() { return now; },
    set now(v) { now = v; },
    view: () => views[views.length - 1],
    chips: () => [...host.querySelectorAll('.dice-readout')],
    chip: (id) => [...host.querySelectorAll('.dice-readout')].find((c) => c.dataset.roll === id) ?? null,
    tray: () => host.querySelector('.dice-tray'),
  };
}

/** The values the last poses of a group show, die by die. */
function shown(group) {
  return group.dice.map((d, i) => readFace(shapeOf(d.kind), group.poses.get(i).q));
}

test('without its readout the strip lands the same and shows no number of its own (the label of the page tells it, C2)', () => {
  const s = setup({ readout: false });
  s.layer.throw(roll());
  while (!s.landed.length) s.step(s.now + 16);
  assert.equal(s.layer.throws()[0].phase, 'landed');
  assert.equal(s.chips().length, 0);
  assert.equal(s.host.querySelector('.dice-readouts'), null);
});

test('clear cancels unfinished throws and timers without reporting a landing, and the same layer can roll again', () => {
  const s = setup();
  s.layer.throw(roll({ id: 'old' }));
  assert.ok(s.frames.size > 0 && s.timers.size > 0);
  s.layer.clear();
  assert.deepEqual(s.layer.throws(), []);
  assert.equal(s.frames.size, 0);
  assert.equal(s.timers.size, 0);
  assert.equal(s.tray().hidden, true);
  s.step(T0 + MAX * 2);
  assert.deepEqual(s.landed, []);
  s.layer.throw(roll({ id: 'new', t0: s.now }));
  s.step(s.now + MAX * 2);
  assert.deepEqual(s.landed.map((e) => e.id), ['new']);
});

test('nothing ticks and no view is made before a throw', () => {
  const s = setup();
  assert.equal(s.frames.size, 0);
  assert.equal(s.views.length, 0);
  assert.deepEqual(s.layer.throws(), []);
});

test('a throw on time rolls, lands once at rest with the server faces up, then shows its number', () => {
  const s = setup();
  s.layer.throw(roll());
  assert.equal(s.frames.size, 1, 'one ticker while the dice roll');
  const [g] = [...s.view().groups.values()];
  assert.deepEqual(g.dice.map((d) => d.value), [14, 6]);
  assert.equal(g.look.material, 'metal');
  assert.equal(s.layer.throws()[0].phase, 'rolling');
  while (!s.landed.length) {
    assert.equal(s.chips().length, 0, 'the number is hidden while rolling');
    assert.ok(s.now <= CAP, 'never past the cap');
    s.step(s.now + 16);
  }
  assert.ok(s.landed[0].at <= CAP, `landed at t0 + ${s.landed[0].at - T0} ms`);
  assert.deepEqual(s.landed.map((l) => l.id), ['r1']);
  assert.equal(s.frames.size, 0, 'no ticker once the dice rest');
  assert.equal(s.layer.throws()[0].phase, 'landed');
  assert.match(text(s.chip('r1')), /Атлетика\s*17/);
  assert.deepEqual(shown(g), [14, 6], 'the faces that came up are the server faces');
  assert.deepEqual(g.settled, [true, false], 'the dropped die is marked');
  s.step(s.now + 500);
  assert.equal(s.landed.length, 1, 'it lands once');
});

test('after landing the last throw fades out with the strip and leaves nothing running', () => {
  const s = setup();
  s.layer.throw(roll());
  while (!s.landed.length) s.step(s.now + 16);
  s.step(s.now + 2500);
  assert.equal(s.tray().classList.contains('dice-fade'), false, 'held at rest');
  s.step(s.now + 200);
  assert.ok(s.tray().classList.contains('dice-fade'), 'fading');
  s.step(s.now + 1000);
  assert.equal(s.tray().hidden, true);
  assert.equal(s.view().groups.size, 0);
  assert.equal(s.chips().length, 0);
  assert.deepEqual(s.layer.throws(), []);
  assert.equal(s.frames.size, 0);
  assert.equal(s.timers.size, 0);
});

test('a throw that arrives late plays faster and still lands by the cap; one that arrives very late is at rest at once', () => {
  const s = setup();
  s.now = T0 + 2_600;
  s.layer.throw(roll());
  s.step(CAP);
  assert.deepEqual(s.landed.map((l) => l.id), ['r1']);

  const t = setup();
  t.now = CAP + 100;
  t.layer.throw(roll({ id: 'r2' }));
  assert.deepEqual(t.landed.map((l) => l.id), ['r2'], 'landed at once');
  assert.equal(t.frames.size, 0);
  assert.match(text(t.chip('r2')), /17/);
});

test('the server showing the roll first snaps its dice to rest', () => {
  const s = setup();
  s.layer.throw(roll());
  s.step(s.now + 300);
  s.layer.reveal('other');
  assert.equal(s.landed.length, 0);
  s.layer.reveal('r1');
  assert.deepEqual(s.landed.map((l) => l.id), ['r1']);
  assert.equal(s.frames.size, 0);
  assert.deepEqual(shown([...s.view().groups.values()][0]), [14, 6]);
});

test('two overlapping throws (an attack, then its damage) each land on their own schedule with their own faces', () => {
  const s = setup();
  s.layer.throw(roll({ id: 'atk', label: 'Атака', parts: [d20([18])], total: 23 }));
  s.step(s.now + 300);
  s.layer.throw(roll({ id: 'dmg', t0: T0 + 300, label: 'Урон', parts: [d6([4, 2])], total: 9 }));
  assert.equal(s.landed.length, 0, 'the second throw does not land the first');
  assert.equal(s.chips().length, 0, 'no number before any dice rest');
  assert.equal(s.frames.size, 1, 'one ticker for both');
  const [atk, dmg] = s.layer.throws();
  assert.notEqual(atk.lane, dmg.lane, 'side by side, each in its own lane');
  const groups = [...s.view().groups.values()];
  assert.notDeepEqual(groups[0].at, groups[1].at);

  // run to the first landing: only the attack has landed and only its number shows
  while (!s.landed.length) s.step(s.now + 16);
  assert.deepEqual(s.landed.map((l) => l.id), ['atk']);
  assert.ok(s.landed[0].at <= CAP);
  assert.match(text(s.chip('atk')), /Атака\s*23/);
  assert.equal(s.chip('dmg'), null, 'the damage number waits for its own dice');
  assert.deepEqual(shown(groups[0]), [18]);

  while (s.landed.length < 2) {
    assert.equal(s.chip('dmg'), null);
    s.step(s.now + 16);
  }
  assert.deepEqual(s.landed.map((l) => l.id), ['atk', 'dmg']);
  assert.ok(s.landed[1].at <= T0 + 300 + MAX - 500, 'the damage lands by its own cap');
  assert.match(text(s.chip('dmg')), /Урон\s*9/);
  assert.deepEqual(shown(groups[1]), [4, 2]);
  assert.equal(s.frames.size, 0);
  s.step(s.now + 6000);
  assert.equal(s.landed.length, 2, 'each landing is reported exactly once');
  assert.deepEqual(s.layer.throws(), []);
});

test('the budget: with every lane rolling, a new throw snaps the oldest to rest with its own faces up', () => {
  const s = setup();
  const ids = ['a', 'b', 'c'];
  ids.forEach((id, k) => {
    s.layer.throw(roll({ id, t0: s.now, parts: [d20([k + 5])], total: k + 5 }));
    s.step(s.now + 60);
  });
  assert.equal(LANES, 3);
  assert.equal(new Set(s.layer.throws().map((t) => t.lane)).size, 3);
  assert.equal(s.landed.length, 0);
  const snapAt = s.now;
  s.layer.throw(roll({ id: 'd', t0: s.now, parts: [d6(Array.from({ length: 6 }, () => 3))], total: 18 }));
  assert.deepEqual(s.landed, [{ id: 'a', at: snapAt }], 'the oldest landed at that moment');
  assert.match(text(s.chip('a')), /5/, 'its number shows, its dice at rest');
  const groups = [...s.view().groups.values()];
  assert.deepEqual(shown(groups[0]), [5]);
  assert.deepEqual(s.layer.throws().map((t) => [t.id, t.phase]), [['a', 'landed'], ['b', 'rolling'], ['c', 'rolling'], ['d', 'rolling']]);
  // the new throw takes the lane of the snapped one and its dice keep clear of the dice resting there
  const lanes = Object.fromEntries(s.layer.throws().map((t) => [t.id, t.lane]));
  assert.equal(lanes.d, lanes.a);
  s.step(T0 + 2 * MAX);
  assert.deepEqual(s.landed.map((l) => l.id).sort(), ['a', 'b', 'c', 'd']);
  const d = groups[3];
  assert.deepEqual(shown(d), [3, 3, 3, 3, 3, 3]);
  const a = groups[0];
  for (const pd of d.poses.values()) {
    const dist = Math.hypot(pd.p[0] * d.scale - a.poses.get(0).p[0] * a.scale, pd.p[2] * d.scale - a.poses.get(0).p[2] * a.scale);
    assert.ok(dist > 1, `a new die rests on the snapped one (${dist.toFixed(2)})`);
  }
});

test('a lane whose throw rests is reused while that throw is still shown; older resting throws there leave', () => {
  const s = setup();
  s.layer.throw(roll({ id: 'a', parts: [d20([7])], total: 7 }));
  s.step(CAP);
  assert.equal(s.landed.length, 1);
  s.layer.throw(roll({ id: 'b', t0: s.now, parts: [d20([8])], total: 8 }));
  const [a, b] = s.layer.throws();
  assert.equal(a.phase, 'landed');
  assert.notEqual(a.lane, b.lane, 'an empty lane comes before a resting one');
  s.layer.throw(roll({ id: 'c', t0: s.now, parts: [d20([9])], total: 9 }));
  s.layer.throw(roll({ id: 'e', t0: s.now, parts: [d20([10])], total: 10 }));
  // a's lane was the only one not rolling: e shares it with a, and a stays until its hold ends
  const lanes = Object.fromEntries(s.layer.throws().map((t) => [t.id, t.lane]));
  assert.equal(lanes.e, lanes.a);
  assert.equal(s.landed.length, 1, 'no throw was cut short');
  assert.ok(s.chip('a'));
});

test('a throw that ends its hold leaves alone while others stay; a throw during the fade takes the strip back', () => {
  const s = setup();
  s.layer.throw(roll({ id: 'a', parts: [d20([3])], total: 3 }));
  s.step(s.now + 1500);
  s.layer.throw(roll({ id: 'b', t0: s.now, parts: [d20([4])], total: 4 }));
  while (!s.landed.length) s.step(s.now + 16);
  assert.equal(s.landed[0].id, 'a');
  s.step(s.landed[0].at + 2650);
  assert.equal(s.landed.length, 2, 'b rests too');
  // a's hold has ended, b still rests: only a's dice and number went
  assert.deepEqual(s.layer.throws().map((t) => t.id), ['b']);
  assert.equal(s.chip('a'), null);
  assert.ok(s.chip('b'));
  assert.equal(s.tray().classList.contains('dice-fade'), false);
  // b fades as the last one; a new throw in the middle of the fade drops b at once and shows the strip again
  while (!s.tray().classList.contains('dice-fade')) s.step(s.now + 16);
  s.layer.throw(roll({ id: 'c', t0: s.now, parts: [d20([5])], total: 5 }));
  assert.deepEqual(s.layer.throws().map((t) => t.id), ['c']);
  assert.equal(s.tray().hidden, false);
  assert.equal(s.tray().classList.contains('dice-fade'), false);
});

test('a page whose frames stopped (a hidden tab) still lands each throw on time by its own timer', () => {
  const s = setup();
  s.layer.throw(roll({ id: 'a' }));
  s.step(s.now + 400, { frames: false });
  const t0b = s.now;
  s.layer.throw(roll({ id: 'b', t0: t0b }));
  s.step(t0b + MAX, { frames: false });
  assert.deepEqual(s.landed.map((l) => l.id), ['a', 'b']);
  assert.ok(s.landed[0].at <= CAP);
  assert.ok(s.landed[1].at <= t0b + MAX - 500);
});

test('a roll without dice lands at once and shows nothing on the table', () => {
  const s = setup();
  s.layer.throw(roll({ id: 'c', parts: [{ kind: 'const', sign: 1, value: 4 }], total: 4 }));
  assert.deepEqual(s.landed.map((l) => l.id), ['c']);
  assert.equal(s.frames.size, 0);
  assert.equal(s.view().groups.size, 0);
});

test('the low preset is passed to the view and the simulation', () => {
  const s = setup({ quality: 'low' });
  s.layer.throw(roll());
  assert.equal([...s.view().groups.values()][0].quality, 'low');
});

test('a view whose context was lost is replaced on the next throw, with the dice still on the table', () => {
  const s = setup();
  s.layer.throw(roll({ id: 'a', parts: [d20([12])], total: 12 }));
  s.step(s.now + 300);
  s.view().lose();
  s.layer.throw(roll({ id: 'b', t0: s.now, parts: [d20([2])], total: 2 }));
  assert.equal(s.views.length, 2);
  assert.equal(s.log.disposed, 1, 'the lost view is freed');
  assert.equal(s.views[0].canvas.parentNode, null, 'its canvas leaves the strip');
  assert.equal(s.view().groups.size, 2, 'both throws are on the new view');
  const [a, b] = [...s.view().groups.values()];
  while (s.landed.length < 2) s.step(s.now + 16);
  assert.deepEqual(s.landed.map((l) => l.id), ['a', 'b']);
  assert.deepEqual(shown(a), [12]);
  assert.deepEqual(shown(b), [2]);
});

test('dispose frees the view and takes the strip away', () => {
  const s = setup();
  s.layer.throw(roll());
  s.layer.dispose();
  assert.equal(s.log.disposed, 1);
  assert.equal(s.tray(), null);
  assert.equal(s.frames.size, 0);
  assert.equal(s.timers.size, 0);
});

test('the game scene gets no ticker of its own outside a throw: one hook per stretch of rolling', () => {
  const s = setup();
  s.layer.throw(roll({ id: 'a' }));
  s.step(s.now + 100);
  s.layer.throw(roll({ id: 'b', t0: s.now }));
  s.step(T0 + 2 * MAX);
  assert.equal(s.framesAdded, 1);
  assert.equal(s.frames.size, 0);
});

// ── acceptance of 5fcb5bf: the strip stays inside the visible free stage ──

test('the strip stands inside the free stage: left of an open dock, within the screen, as near the panel as it can', () => {
  // the sheet open at 1300: the dock takes 450 from the right and the panel stands at 427; the strip was −73..927
  assert.deepEqual(stripBox({ stage: 1300, dock: 450, centre: 427 }), { centre: 425, width: 818 });
  // nothing docked: as wide as before, over the panel
  assert.deepEqual(stripBox({ stage: 1920, dock: 0, centre: 960 }), { centre: 960, width: 1000 });
  assert.deepEqual(stripBox({ stage: 600, dock: 0, centre: 300 }), { centre: 300, width: 568 });
  // a panel far to one side never takes the strip off the screen
  assert.deepEqual(stripBox({ stage: 1300, dock: 0, centre: 100 }), { centre: 516, width: 1000 });
  assert.deepEqual(stripBox({ stage: 2000, dock: 610, centre: 1900 }), { centre: 874, width: 1000 });
  // a stage narrower than its margins: no width, never negative
  assert.equal(stripBox({ stage: 20, dock: 0, centre: 10 }).width, 0);
});

test('a dock that leaves less than three usable lanes: the strip takes the whole visible stage', () => {
  // a phone of 375 with the sheet at its least (320 + 10): 45 px free; the strip goes over the whole screen
  assert.deepEqual(stripBox({ stage: 375, dock: 330, centre: 20 }), { centre: 187.5, width: 343 });
  // 270 free leaves 238 between the margins, under the floor of 240: the whole stage
  assert.deepEqual(stripBox({ stage: 600, dock: 330, centre: 135 }), { centre: 300, width: 568 });
  // 272 free leaves exactly 240: the free stage
  assert.deepEqual(stripBox({ stage: 602, dock: 330, centre: 136 }), { centre: 136, width: 240 });
});

test('on a phone-width stage with the dock open a throw sizes the strip and its view alike, never to a stand-in width', () => {
  const s = setup({ room: () => ({ stage: 375, dock: 330, centre: 20 }) });
  s.layer.throw(roll());
  assert.equal(s.tray().style.left, '187.5px');
  assert.equal(s.tray().style.width, '343px');
  assert.equal(s.log.sizes.at(-1)[0], 343);
});

test('a throw places the strip in the free stage and the lanes divide that width', () => {
  const s = setup({ room: () => ({ stage: 1300, dock: 450, centre: 427 }) });
  s.layer.throw(roll());
  assert.equal(s.tray().style.left, '425px');
  assert.equal(s.tray().style.width, '818px');
  // the view is sized to the strip as placed, so its lanes split those 818 px
  assert.equal(s.log.sizes.at(-1)[0], 818);
});

test('the dice draw in their own canvas and move nothing of the scene: their ticker never asks for a scene shadow pass', () => {
  const s = setup();
  s.layer.throw(roll());
  const [hook] = [...s.frames];
  assert.equal(hook.shadows, false);
});
