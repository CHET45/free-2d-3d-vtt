// The table camera rig itself, driven in Node over a stub element: OrbitControls, the floor lift, flights, the cache of
// the floor and the bounds. Floor model: a hall at 0 everywhere and a gallery top at 3.2 over x > 2.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { setupCamera } from './camera.ts';
import { FLOOR_CLEARANCE, MAX_POLAR_DEG, PROBE_GAP, REFLOOR_NEAR } from './camera-limits.ts';
import { DETAIL_DISTANCE, NEAR_SURFACE } from './camera-aim.ts';

const noop = () => {};
/** Listeners by type, capture ones first as at the target; `fire` hands them a plain event object. */
function listeners() {
  const by = new Map();
  return {
    addEventListener(type, fn, opt) {
      const list = by.get(type) ?? [];
      const capture = opt === true || opt?.capture === true;
      list.push({ fn, capture });
      list.sort((a, b) => Number(b.capture) - Number(a.capture));
      by.set(type, list);
    },
    removeEventListener(type, fn) {
      by.set(type, (by.get(type) ?? []).filter((l) => l.fn !== fn));
    },
    fire(type, init) {
      let stopped = false;
      const e = {
        type, timeStamp: 0, deltaMode: 0, deltaX: 0, deltaY: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false,
        button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', ...init,
        preventDefault: noop, stopPropagation: noop, stopImmediatePropagation: () => (stopped = true),
      };
      if (e.pageX === undefined) e.pageX = e.clientX;
      if (e.pageY === undefined) e.pageY = e.clientY;
      for (const l of [...(by.get(type) ?? [])]) {
        if (stopped) break;
        l.fn(e);
      }
    },
  };
}
function stubElement() {
  const doc = listeners();
  return {
    ...listeners(), style: {}, ownerDocument: doc, getRootNode: () => doc, doc,
    clientWidth: 800, clientHeight: 600, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    setPointerCapture: noop, releasePointerCapture: noop,
  };
}

/** A rig over the stub floor; `world` changes the floor, `probes` counts the raycasts. */
function stage(view = { position: [0, 6, 9], target: [0, 0.8, 1.3] }, bounds = [[-60, -1, -60], [60, 15, 60]]) {
  const world = { gallery: true, galleryY: 3.2, platform: null, probes: 0 };
  const box = new THREE.Box3(new THREE.Vector3(...bounds[0]), new THREE.Vector3(...bounds[1]));
  const rig = setupCamera(stubElement(), { position: new THREE.Vector3(...view.position), target: new THREE.Vector3(...view.target) }, box);
  rig.resize(800, 600);
  rig.setFloor((x, z, fromY) => {
    world.probes++;
    const tops = [0];
    if (world.gallery && x > 2) tops.push(world.galleryY);
    if (world.platform !== null) tops.push(world.platform);
    const under = tops.filter((y) => y <= fromY);
    return under.length ? Math.max(...under) : null;
  }, 20);
  const settle = (n = 400) => {
    let moving = 0;
    for (let i = 0; i < n; i++) if (rig.update(1 / 60)) moving = i + 1;
    return moving;
  };
  settle();
  return { rig, world, settle };
}

const polarOf = (rig) => {
  const off = rig.camera.position.clone().sub(rig.controls.target);
  return THREE.MathUtils.radToDeg(Math.acos(off.y / off.length()));
};
const pitchOf = (rig) => THREE.MathUtils.radToDeg(Math.asin(rig.camera.getWorldDirection(new THREE.Vector3()).y));
const orbitTo = (s, deg) => {
  s.rig.controls.rotateUp(-THREE.MathUtils.degToRad(deg - polarOf(s.rig)));
  s.settle();
};
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const v3 = (...xyz) => new THREE.Vector3(...xyz);

test('the polar limit of the controls is the one of camera-limits', () => {
  const { rig } = stage();
  assert.ok(near(THREE.MathUtils.radToDeg(rig.controls.maxPolarAngle), MAX_POLAR_DEG));
});

test('orbiting down to the limit keeps the camera at the clearance and turns the view up; back up the target returns', () => {
  const s = stage();
  orbitTo(s, MAX_POLAR_DEG);
  assert.ok(near(s.rig.camera.position.y, FLOOR_CLEARANCE, 1e-3), `camera ${s.rig.camera.position.y}`);
  assert.ok(near(pitchOf(s.rig), MAX_POLAR_DEG - 90, 0.2), `pitch ${pitchOf(s.rig)}`);
  assert.ok(s.rig.controls.target.y > 5, 'the target rose with the camera');
  orbitTo(s, 50);
  assert.ok(near(s.rig.controls.target.y, 0.8), `target back at ${s.rig.controls.target.y}`);
});

test('a pan from a handler while lifted is orbited unlifted: the target still comes back', () => {
  const s = stage();
  orbitTo(s, 150);
  s.rig.controls.pan(0, 0); // runs update() from inside the controls
  s.rig.controls.pan(40, 0);
  s.settle();
  orbitTo(s, 50);
  assert.ok(near(s.rig.controls.target.y, 0.8, 1e-4), `target ${s.rig.controls.target.y}`);
});

test('an idle camera moves no frame and looks for no floor, lifted or not', () => {
  const s = stage();
  orbitTo(s, 150);
  s.world.probes = 0;
  assert.equal(s.settle(60), 0);
  orbitTo(s, 50);
  s.world.probes = 0;
  assert.equal(s.settle(60), 0);
  assert.equal(s.world.probes, 0);
});

test('a tweened flight from above the gallery to a pose under it lands on its pose', () => {
  const s = stage({ position: [8, 9, 6], target: [8, 3.2, 0] });
  assert.ok(s.rig.camera.position.y > 3.7, 'starts above the gallery');
  s.rig.flyTo({ position: v3(8, 1.5, 4), target: v3(8, 1.2, 0) });
  s.settle();
  assert.deepEqual(s.rig.camera.position.toArray().map((n) => +n.toFixed(6)), [8, 1.5, 4]);
  assert.deepEqual(s.rig.controls.target.toArray().map((n) => +n.toFixed(6)), [8, 1.2, 0]);
});

test('the same flight lands from the hall side, and an instant one lands too', () => {
  const s = stage({ position: [-6, 1, 6], target: [-6, 0.8, 0] });
  s.rig.flyTo({ position: v3(8, 1.5, 4), target: v3(8, 1.2, 0) });
  s.settle();
  assert.ok(near(s.rig.camera.position.y, 1.5) && near(s.rig.controls.target.y, 1.2));
  const t = stage({ position: [8, 9, 6], target: [8, 3.2, 0] });
  t.rig.flyTo({ position: v3(8, 1.5, 4), target: v3(8, 1.2, 0) }, true);
  t.settle();
  assert.ok(near(t.rig.camera.position.y, 1.5) && near(t.rig.controls.target.y, 1.2));
});

test('a flight from a looking-up pose under the floor clearance lands on its pose', () => {
  const s = stage();
  orbitTo(s, 150);
  s.rig.flyTo({ position: v3(3, 9, 12), target: v3(3, 0, 2) });
  s.settle();
  assert.ok(s.rig.camera.position.distanceTo(v3(3, 9, 12)) < 1e-6);
  assert.ok(s.rig.controls.target.distanceTo(v3(3, 0, 2)) < 1e-6);
});

test('the gallery hidden under a camera riding on it: refloor lets the camera down without a move', () => {
  const s = stage({ position: [8, 6, 1], target: [8, 3.5, 3] });
  orbitTo(s, 120);
  assert.ok(near(s.rig.camera.position.y, 3.2 + FLOOR_CLEARANCE, 1e-3), `rides at ${s.rig.camera.position.y}`);
  s.world.gallery = false;
  s.rig.refloor();
  s.settle();
  const orbitY = 3.5 + 3.2016 * Math.cos(THREE.MathUtils.degToRad(120));
  assert.ok(s.rig.camera.position.y < 3, `down to its own orbit: ${s.rig.camera.position.y} (orbit ${orbitY.toFixed(2)})`);
  assert.equal(s.settle(60), 0, 'and then idle');
});

test('a platform rising under a parked camera lifts it: the moving scene calls refloor every frame', () => {
  const s = stage();
  orbitTo(s, 150);
  s.world.probes = 0;
  let inside = 0;
  for (let i = 0; i <= 120; i++) {
    s.world.platform = -1 + i / 60; // 1 m/s, from under the floor to 1 m
    s.rig.refloor();
    s.rig.update(1 / 60);
    if (s.rig.camera.position.y < s.world.platform + FLOOR_CLEARANCE - 0.3) inside++;
  }
  s.settle();
  assert.ok(near(s.rig.camera.position.y, 1 + FLOOR_CLEARANCE, 1e-3), `camera ${s.rig.camera.position.y}`);
  assert.equal(inside, 0, 'never more than a recheck behind the platform');
  assert.ok(s.world.probes <= 16, `rechecks are spaced: ${s.world.probes} looks in 2 s`);
});

test('refloor under a gallery does not throw the camera on top of it', () => {
  const s = stage({ position: [8, 4, 6], target: [8, 1.2, 0] });
  s.rig.flyTo({ position: v3(8, 2.5, 4), target: v3(8, 1.2, 0) }, true);
  s.settle();
  s.rig.refloor();
  s.settle();
  assert.ok(near(s.rig.camera.position.y, 2.5), `camera ${s.rig.camera.position.y}`);
});

test('far out and looking up, the lifted target stays inside the bounds and the view keeps its direction', () => {
  const s = stage({ position: [0, 40, 45], target: [0, 0.8, 1.3] });
  orbitTo(s, MAX_POLAR_DEG);
  const pitch = pitchOf(s.rig);
  assert.ok(s.rig.controls.target.y <= 15 + 1e-6, `target ${s.rig.controls.target.y}`);
  assert.ok(near(s.rig.camera.position.y, FLOOR_CLEARANCE, 1e-3));
  assert.ok(near(pitch, MAX_POLAR_DEG - 90, 0.2), `pitch ${pitch}`);
  const toTarget = s.rig.controls.target.clone().sub(s.rig.camera.position).normalize();
  assert.ok(toTarget.dot(s.rig.camera.getWorldDirection(new THREE.Vector3())) > 1 - 1e-9, 'the target is on the view line');
  orbitTo(s, 50);
  assert.ok(near(s.rig.controls.target.y, 0.8, 1e-4), 'and comes back');
});

test('a pose written from outside is taken as it is: the lift is reset and found again for the new pose', () => {
  const s = stage();
  orbitTo(s, 150);
  s.rig.camera.position.set(4, 5, 9);
  s.rig.controls.target.set(4, 1, 2);
  s.settle();
  assert.ok(s.rig.camera.position.distanceTo(v3(4, 5, 9)) < 1e-6, 'above the floor: kept');
  assert.ok(s.rig.controls.target.distanceTo(v3(4, 1, 2)) < 1e-6);
  s.rig.camera.position.set(-4, -2, 6);
  s.rig.controls.target.set(-4, 1, 2);
  s.settle();
  assert.ok(near(s.rig.camera.position.y, FLOOR_CLEARANCE, 1e-3), `under the floor: lifted to ${s.rig.camera.position.y}`);
});

test('looksUpUnder reads the actual eye and the view', () => {
  const s = stage();
  assert.equal(s.rig.looksUpUnder(3.2), false);
  orbitTo(s, 150);
  assert.equal(s.rig.looksUpUnder(3.2), true);
  assert.equal(s.rig.looksUpUnder(3.2, 70), false);
  assert.equal(s.rig.looksUpUnder(0.3), false);
});

test('a level shown while the camera sits just above its floor lifts the camera there, at any height above the hall', () => {
  const s = stage({ position: [8, 3.4, 4], target: [8, 3.4, 0] });
  s.world.gallery = false;
  s.rig.flyTo({ position: v3(8, 3.4, 4), target: v3(8, 3.4, 0) }, true);
  s.settle();
  assert.ok(near(s.rig.camera.position.y, 3.4), `no gallery: free at ${s.rig.camera.position.y}`);
  s.world.gallery = true;
  s.rig.refloor();
  s.settle();
  assert.ok(near(s.rig.camera.position.y, 3.2 + FLOOR_CLEARANCE, 1e-3), `gallery shown: ${s.rig.camera.position.y}`);
});

test('a moving object asks for a look only near the floor: a camera high above it looks for nothing', () => {
  const s = stage({ position: [-6, 9, 6], target: [-6, 0.8, 0] });
  s.world.probes = 0;
  for (let i = 0; i < 60; i++) {
    s.rig.refloor(REFLOOR_NEAR);
    s.rig.update(1 / 60);
  }
  assert.equal(s.world.probes, 0);
});

test('dollying straight up out from under the gallery and back down: the camera stops on the gallery', () => {
  const s = stage({ position: [8, 2.6, 0.01], target: [8, 0.2, 0] });
  assert.ok(s.rig.camera.position.y < 3, `starts under the gallery: ${s.rig.camera.position.y}`);
  for (let i = 0; i < 40; i++) {
    s.rig.controls.dollyIn(1.05);
    s.rig.update(1 / 60);
  }
  s.settle();
  assert.ok(s.rig.camera.position.y > 6, `out above it: ${s.rig.camera.position.y}`);
  for (let i = 0; i < 60; i++) {
    s.rig.controls.dollyIn(1 / 1.05);
    s.rig.update(1 / 60);
  }
  s.settle();
  assert.ok(Math.abs(s.rig.camera.position.x - 8) < 0.05, 'still over the gallery');
  assert.ok(near(s.rig.camera.position.y, 3.2 + FLOOR_CLEARANCE, 1e-3), `held on the gallery: ${s.rig.camera.position.y}`);
});

// a second at 60 frames, looks spaced by PROBE_GAP: at most this many
const SPACED = Math.ceil(1 / PROBE_GAP) + 1;

test('orbiting while an object glides every frame: the looks stay spaced, high above the floor and near it', () => {
  for (const [y, label] of [[9, 'high'], [2, 'near']]) {
    const s = stage({ position: [0, y, 8], target: [0, 0.8, 0] });
    s.world.probes = 0;
    for (let i = 0; i < 60; i++) {
      s.rig.controls.rotateLeft(0.05);
      s.rig.refloor(REFLOOR_NEAR);
      s.rig.update(1 / 60);
    }
    assert.ok(s.world.probes >= 2 && s.world.probes <= SPACED, `${label}: ${s.world.probes} looks in 60 moving frames`);
  }
});

test('a flight while an object glides every frame: the looks stay spaced and the flight still lands', () => {
  const s = stage({ position: [8, 9, 6], target: [8, 3.2, 0] });
  s.world.probes = 0;
  s.rig.flyTo({ position: v3(-8, 1.5, 4), target: v3(-8, 1.2, 0) });
  let frames = 0;
  for (; frames < 120; frames++) {
    s.rig.refloor(REFLOOR_NEAR);
    if (!s.rig.update(1 / 60)) break;
  }
  assert.ok(s.world.probes <= Math.ceil((frames / 60) / PROBE_GAP) + 2, `${s.world.probes} looks in ${frames} flight frames`);
  assert.ok(s.rig.camera.position.distanceTo(v3(-8, 1.5, 4)) < 1e-6, 'landed');
});

test('a level shown or hidden is looked at once, at any height, idle or moving', () => {
  const s = stage({ position: [-6, 9, 6], target: [-6, 0.8, 0] });
  s.world.probes = 0;
  s.rig.refloor();
  s.rig.refloor();
  s.settle(60);
  assert.equal(s.world.probes, 1, 'idle: one look for two calls');
  s.world.probes = 0;
  s.rig.refloor();
  for (let i = 0; i < 6; i++) {
    s.rig.controls.rotateLeft(0.001); // too little to look for a move
    s.rig.update(1 / 60);
  }
  assert.equal(s.world.probes, 1, 'moving: still one look');
});

// ── Looking at what is under the pointer ─────────────────────────────────────────────────────────────────────────────
// A hall floor at 0 and a sign on the wall at z = -5: its face (x -1..1, y 1..2) looks along +z. The target of the views
// below lies far behind the sign, where OrbitControls alone would turn and pan about the wrong point.

/** A rig over a real floor and sign: `pick` meets them, `clock` is the rig's milliseconds, `el` takes events. */
function lookStage(view = { position: [0.5, 1.6, 2], target: [0, 0.8, -30] }) {
  const el = stubElement();
  const clock = { now: 1000 };
  const box = new THREE.Box3(v3(-60, -1, -60), v3(60, 15, 60));
  const rig = setupCamera(el, { position: v3(...view.position), target: v3(...view.target) }, box, { now: () => clock.now });
  rig.resize(800, 600);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2));
  const sign = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 0.1));
  sign.position.set(0, 1.5, -5);
  const world = new THREE.Group().add(floor, sign);
  world.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster();
  const seen = { rays: 0 };
  rig.setFloor((x, z, fromY) => (fromY >= 0 ? 0 : null), 2);
  rig.setPick((ray) => {
    seen.rays++;
    raycaster.set(ray.origin, ray.direction);
    return raycaster.intersectObject(world, true)[0]?.point.clone() ?? null;
  });
  const settle = (n = 400) => {
    let moving = 0;
    for (let i = 0; i < n; i++) {
      clock.now += 1000 / 60;
      if (rig.update(1 / 60)) moving = i + 1;
    }
    return moving;
  };
  settle();
  /** The world point under a screen point now, found by the test itself (not counted as a look of the rig). */
  const hitAt = (x, y) => {
    const r = rig.rayAt(x, y);
    raycaster.set(r.origin, r.direction);
    return raycaster.intersectObject(world, true)[0]?.point.clone() ?? null;
  };
  return { rig, el, clock, seen, settle, hitAt, world, raycaster };
}

/** Client pixels of a world point on the 800 × 600 stub. */
function screenOf(rig, p) {
  rig.camera.updateMatrixWorld();
  const n = p.clone().project(rig.camera);
  return [(n.x + 1) * 400, (1 - n.y) * 300];
}
const pxNear = (a, b, eps = 0.75) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= eps;
const fmt = (a) => `(${a.map((n) => n.toFixed(2)).join(', ')})`;

/** A mouse drag with `button` from `at` by `by` pixels in `steps` moves, a frame after each. */
function drag(s, at, by, { button = 0, steps = 10, shiftKey = false } = {}) {
  const [x, y] = at;
  s.el.fire('pointerdown', { button, shiftKey, clientX: x, clientY: y });
  for (let i = 1; i <= steps; i++) {
    s.el.doc.fire('pointermove', { button, clientX: x + (by[0] * i) / steps, clientY: y + (by[1] * i) / steps });
    s.settle(1);
  }
  s.el.doc.fire('pointerup', { button, clientX: x + by[0], clientY: y + by[1] });
  s.settle();
}

const SIGN = v3(0.4, 1.4, -4.95);

test('a turn goes about the point under the pointer: it stays where it was on the screen, at the same distance', () => {
  const s = lookStage();
  const at = screenOf(s.rig, SIGN);
  const dist = s.rig.camera.position.distanceTo(SIGN);
  const before = s.rig.camera.position.clone();
  drag(s, at, [120, 40]);
  assert.ok(s.rig.camera.position.distanceTo(before) > 1, 'the camera went round');
  assert.ok(pxNear(screenOf(s.rig, SIGN), at), `the point stayed: ${fmt(at)} → ${fmt(screenOf(s.rig, SIGN))}`);
  assert.ok(near(s.rig.camera.position.distanceTo(SIGN), dist, 1e-3), 'at its distance');
  assert.equal(s.seen.rays, 1, 'one look for the gesture');
});

test('a pan holds the grabbed point under the pointer, near and far', () => {
  // high enough that the pan does not bring the camera down to the floor clearance, which would lift it off the point
  for (const z of [-4.3, 2, 20]) {
    const s = lookStage({ position: [0.5, 3, z], target: [0, 0.8, -30] });
    const at = screenOf(s.rig, SIGN);
    drag(s, at, [80, -40], { button: 2 });
    const now = screenOf(s.rig, SIGN);
    assert.ok(pxNear(now, [at[0] + 80, at[1] - 40]), `from ${(z + 4.95).toFixed(2)} m: ${fmt(at)} → ${fmt(now)}`);
    assert.equal(s.seen.rays, 1);
  }
  // Shift + left button pans the same way
  const s = lookStage();
  const at = screenOf(s.rig, SIGN);
  drag(s, at, [-50, 30], { shiftKey: true });
  assert.ok(pxNear(screenOf(s.rig, SIGN), [at[0] - 50, at[1] + 30]));
});

/** Wheel notches over a point, `gap` ms apart. */
function wheel(s, at, notches, { deltaY = -100, gap = 16, ...more } = {}) {
  for (let i = 0; i < notches; i++) {
    s.clock.now += gap;
    s.el.fire('wheel', { clientX: at[0], clientY: at[1], deltaY, timeStamp: s.clock.now, ...more });
    s.rig.update(gap / 1000);
  }
  s.settle();
}

test('the wheel zooms towards the point under the pointer with no stop, down to 0.4 m of the surface, and back out', () => {
  const s = lookStage({ position: [0.5, 1.6, 12], target: [0, 0.8, -30] });
  const at = screenOf(s.rig, SIGN);
  wheel(s, at, 200);
  const d = s.rig.camera.position.distanceTo(SIGN);
  assert.ok(near(d, NEAR_SURFACE, 1e-6), `${d.toFixed(3)} m from the sign`);
  assert.ok(pxNear(screenOf(s.rig, SIGN), at), `the point stayed: ${fmt(screenOf(s.rig, SIGN))}`);
  assert.equal(s.seen.rays, 1, 'one look for the burst');
  s.clock.now += 1000;
  wheel(s, at, 40, { deltaY: 100 });
  assert.ok(s.rig.camera.position.distanceTo(SIGN) > 2, `out again: ${s.rig.camera.position.distanceTo(SIGN)}`);
  assert.ok(pxNear(screenOf(s.rig, SIGN), at), 'the point still stays');
});

test('a new zoom burst looks again; a pointer wandering inside a burst slides the point without a look', () => {
  const s = lookStage({ position: [0.5, 1.6, 12], target: [0, 0.8, -30] });
  const at = screenOf(s.rig, SIGN);
  const notch = (x) => {
    s.clock.now += 16;
    s.el.fire('wheel', { clientX: x, clientY: at[1], deltaY: -100, timeStamp: s.clock.now });
  };
  for (let i = 0; i < 3; i++) notch(at[0]);
  assert.equal(s.seen.rays, 1);
  for (let i = 1; i <= 8; i++) notch(at[0] + 3 * i);
  assert.equal(s.seen.rays, 1, 'slid, not looked');
  // still in the burst but its last look is old enough: a pointer that moves looks again
  for (let i = 1; i <= 20; i++) notch(at[0] + 24 + 3 * i);
  assert.equal(s.seen.rays, 2, 'one more look in a long burst');
  s.settle(30); // half a second: the burst is over
  wheel(s, at, 1);
  assert.equal(s.seen.rays, 3, 'a new burst looks again');
});

test('the old stop is gone: a scripted zoom with no pointer still goes in past 2.2 m from the target', () => {
  const s = lookStage({ position: [0, 6, 0], target: [0, 2, -1] });
  const before = s.rig.camera.position.distanceTo(s.rig.controls.target);
  s.rig.controls.dollyOut(1 / 0.5); // towards the target
  s.settle();
  assert.ok(s.rig.camera.position.distanceTo(s.rig.controls.target) < Math.min(before, 2.2), 'nearer than 2.2 m');
});

test('a click (a press and a release with no move) looks for nothing', () => {
  const s = lookStage();
  const at = screenOf(s.rig, SIGN);
  for (const button of [0, 2]) {
    s.el.fire('pointerdown', { button, clientX: at[0], clientY: at[1] });
    s.el.doc.fire('pointerup', { button, clientX: at[0], clientY: at[1] });
  }
  s.settle();
  assert.equal(s.seen.rays, 0);
});

test('two fingers: the pinch zooms about the point under their centre, which stays put, with one look', () => {
  const s = lookStage({ position: [0.5, 1.6, 6], target: [0, 0.8, -30] });
  const at = screenOf(s.rig, SIGN);
  const d0 = s.rig.camera.position.distanceTo(SIGN);
  const touch = (type, id, x, y, target = s.el) => target.fire(type, { pointerType: 'touch', pointerId: id, clientX: x, clientY: y });
  touch('pointerdown', 1, at[0] - 40, at[1]);
  touch('pointerdown', 2, at[0] + 40, at[1]);
  const looks = s.seen.rays;
  for (let i = 1; i <= 10; i++) {
    touch('pointermove', 1, at[0] - 40 - 6 * i, at[1], s.el.doc);
    touch('pointermove', 2, at[0] + 40 + 6 * i, at[1], s.el.doc);
    s.settle(1);
  }
  touch('pointerup', 1, at[0] - 100, at[1], s.el.doc);
  touch('pointerup', 2, at[0] + 100, at[1], s.el.doc);
  s.settle();
  assert.ok(s.rig.camera.position.distanceTo(SIGN) < d0 * 0.7, 'zoomed in');
  assert.ok(pxNear(screenOf(s.rig, SIGN), at, 1.5), `the point stayed: ${fmt(at)} → ${fmt(screenOf(s.rig, SIGN))}`);
  assert.equal(looks, 0, 'no look while the fingers only rest');
  assert.equal(s.seen.rays, 1, 'one look when they started to move, none after');
});

test('touchpad: Shift + two fingers turn about the point under the pointer, two fingers pan holding it', () => {
  const s = lookStage();
  const at = screenOf(s.rig, SIGN);
  // the camera rises as it turns: down at the floor clearance it would be lifted off the point
  wheel(s, at, 20, { deltaX: 6, deltaY: -4, shiftKey: true });
  assert.ok(pxNear(screenOf(s.rig, SIGN), at), `turned about it: ${fmt(screenOf(s.rig, SIGN))}`);
  assert.equal(s.seen.rays, 1);
  const mid = screenOf(s.rig, SIGN);
  s.settle(30);
  wheel(s, mid, 10, { deltaX: 4, deltaY: 2 });
  assert.ok(pxNear(screenOf(s.rig, SIGN), [mid[0] - 40, mid[1] - 20]), `panned by the swipe: ${fmt(screenOf(s.rig, SIGN))}`);
  assert.equal(s.seen.rays, 2);
});

test('a flight to a detail ends 2 m from it looking at it; then the overview flight lands where sent', () => {
  const s = lookStage({ position: [3, 8, 20], target: [0, 0.8, -30] });
  const overview = { position: s.rig.camera.position.clone(), target: s.rig.controls.target.clone() };
  assert.ok(s.rig.detail(s.rig.rayAt(...screenOf(s.rig, SIGN))));
  s.settle();
  assert.ok(near(s.rig.camera.position.distanceTo(SIGN), DETAIL_DISTANCE, 1e-3), `${s.rig.camera.position.distanceTo(SIGN)}`);
  assert.ok(s.rig.controls.target.distanceTo(SIGN) < 1e-3, 'looking at it');
  assert.ok(pxNear(screenOf(s.rig, SIGN), [400, 300]), 'in the middle of the screen');
  assert.equal(s.rig.detail(s.rig.rayAt(400, 5)), false, 'nothing under the pointer: no flight');
  s.rig.flyTo(overview);
  s.settle();
  assert.ok(s.rig.camera.position.distanceTo(overview.position) < 1e-6 && s.rig.controls.target.distanceTo(overview.target) < 1e-6);
});

test('after the gestures an idle camera draws no frame and looks for nothing', () => {
  const s = lookStage();
  const at = screenOf(s.rig, SIGN);
  drag(s, at, [60, 0]);
  wheel(s, screenOf(s.rig, SIGN), 5);
  drag(s, screenOf(s.rig, SIGN), [20, 20], { button: 2 });
  const looks = s.seen.rays;
  assert.equal(s.settle(120), 0);
  assert.equal(s.seen.rays, looks);
  assert.equal(s.rig.aims().rays, looks, 'the rig counts its looks');
});

test('locked, the camera neither looks nor moves nor flies to a detail', () => {
  const s = lookStage();
  s.rig.setLocked(true);
  const before = s.rig.camera.position.clone();
  const at = screenOf(s.rig, SIGN);
  drag(s, at, [80, 0]);
  wheel(s, at, 5);
  assert.equal(s.rig.detail(s.rig.rayAt(...at)), false);
  s.settle();
  assert.equal(s.seen.rays, 0);
  assert.ok(s.rig.camera.position.distanceTo(before) < 1e-9);
});

test('a turn about a point on the floor keeps the camera above the floor', () => {
  const s = lookStage({ position: [0, 3, 4], target: [0, 0, -30] });
  drag(s, screenOf(s.rig, v3(0, 0, 0)), [0, -500]);
  assert.ok(s.rig.camera.position.y >= FLOOR_CLEARANCE - 1e-3, `camera at ${s.rig.camera.position.y}`);
});

// ── Fix round 1: gestures that start far away in «Общий план» ─────────────────────────────────────────────────────────
// The example's overview and bounds (y −1..15): the far ground near the top of the screen lies beyond where the screen
// centre meets the ground, so a target moved to its depth on the centre line would sink under the bounds.
const OVERVIEW = { position: [10, 17, 21], target: [0, 1, 0.5] };
const TOP = [400, 40];
const dirOf = (rig) => rig.camera.getWorldDirection(new THREE.Vector3());
const degBetween = (a, b) => THREE.MathUtils.radToDeg(a.angleTo(b));

test('from the overview, a turn started near the top of the screen goes about the far point from its first step', () => {
  const s = lookStage(OVERVIEW);
  const P = s.hitAt(...TOP);
  assert.ok(P && P.distanceTo(s.rig.camera.position) > 40, 'a far ground point under the pointer');
  s.el.fire('pointerdown', { button: 0, clientX: TOP[0], clientY: TOP[1] });
  s.el.doc.fire('pointermove', { button: 0, clientX: TOP[0] + 1, clientY: TOP[1] });
  s.settle(1);
  assert.ok(pxNear(screenOf(s.rig, P), TOP, 1), `first step: ${fmt(screenOf(s.rig, P))}`);
  for (let i = 2; i <= 10; i++) {
    s.el.doc.fire('pointermove', { button: 0, clientX: TOP[0] + 12 * i, clientY: TOP[1] + 3 * i });
    s.settle(1);
  }
  s.el.doc.fire('pointerup', { button: 0, clientX: TOP[0] + 120, clientY: TOP[1] + 30 });
  s.settle();
  assert.ok(pxNear(screenOf(s.rig, P), TOP, 1), `after the drag: ${fmt(screenOf(s.rig, P))}`);
  const t = s.rig.controls.target;
  assert.ok(t.y >= -1 - 1e-6 && t.y <= 15 + 1e-6, `the target stays in the bounds: ${t.y}`);
});

test('from the overview, a pan started near the top of the screen keeps the far point under the pointer', () => {
  const s = lookStage(OVERVIEW);
  const P = s.hitAt(...TOP);
  drag(s, TOP, [80, 30], { button: 2 });
  assert.ok(pxNear(screenOf(s.rig, P), [TOP[0] + 80, TOP[1] + 30], 1), `${fmt(screenOf(s.rig, P))}`);
  assert.equal(s.seen.rays, 1);
});

test('from the overview, a wheel notch near the top of the screen keeps the far point where it is', () => {
  const s = lookStage(OVERVIEW);
  const P = s.hitAt(...TOP);
  const before = dirOf(s.rig);
  wheel(s, TOP, 1);
  assert.ok(pxNear(screenOf(s.rig, P), TOP, 1), `one notch: ${fmt(screenOf(s.rig, P))}`);
  assert.ok(degBetween(before, dirOf(s.rig)) < 0.05, 'the view did not turn');
  wheel(s, TOP, 10);
  assert.ok(pxNear(screenOf(s.rig, P), TOP, 1), `ten notches: ${fmt(screenOf(s.rig, P))}`);
});

test('from the overview, a click with 1 px of jitter near the top of the screen does not jump the view', () => {
  const s = lookStage(OVERVIEW);
  const before = dirOf(s.rig);
  s.el.fire('pointerdown', { button: 0, clientX: TOP[0], clientY: TOP[1] });
  s.el.doc.fire('pointermove', { button: 0, clientX: TOP[0] + 1, clientY: TOP[1] });
  s.el.doc.fire('pointerup', { button: 0, clientX: TOP[0] + 1, clientY: TOP[1] });
  s.settle();
  // a 1 px turn is about 0.4°; the jump was 6–13°
  assert.ok(degBetween(before, dirOf(s.rig)) < 0.6, `turned ${degBetween(before, dirOf(s.rig)).toFixed(2)}°`);
  assert.equal(s.seen.rays, 1, 'a click that moved costs one look (input-core still calls it a click)');
});

test('zooming into empty sky keeps going burst after burst, and a pan afterwards still moves', () => {
  const s = lookStage({ position: [0, 2, 0], target: [0, 9, -10] });
  assert.equal(s.hitAt(400, 300), null, 'nothing under the pointer');
  let last = s.rig.camera.position.clone();
  for (let burst = 0; burst < 15; burst++) {
    s.clock.now += 400;
    wheel(s, [400, 300], 3);
    const moved = s.rig.camera.position.distanceTo(last);
    assert.ok(moved > 0.1, `burst ${burst}: moved ${moved.toFixed(3)} m`);
    last = s.rig.camera.position.clone();
  }
  assert.ok(s.rig.camera.position.distanceTo(s.rig.controls.target) > 1, 'the target did not collapse onto the camera');
  s.clock.now += 400;
  drag(s, [400, 300], [100, 0], { button: 2 });
  assert.ok(s.rig.camera.position.distanceTo(last) > 0.2, 'a pan still moves the camera');
});

test('a middle-button drag zooms along the ray under the press even with no pick', () => {
  const s = lookStage();
  const at = [560, 420];
  const P = s.hitAt(...at);
  s.rig.setPick(null);
  s.el.fire('pointerdown', { button: 1, clientX: at[0], clientY: at[1] });
  for (let i = 1; i <= 10; i++) {
    s.el.doc.fire('pointermove', { button: 1, clientX: at[0], clientY: at[1] - 4 * i });
    s.settle(1);
  }
  s.el.doc.fire('pointerup', { button: 1, clientX: at[0], clientY: at[1] - 40 });
  s.settle();
  assert.ok(pxNear(screenOf(s.rig, P), at, 1), `${fmt(screenOf(s.rig, P))}`);
});

test('from the overview, a long pan or turn that carries the target out of the bounds still keeps the point and the view', () => {
  for (const [label, by, button] of [['pan up', [0, -250], 2], ['pan down', [0, 400], 2], ['turn', [-350, 120], 0]]) {
    const s = lookStage(OVERVIEW);
    const P = s.hitAt(...TOP);
    drag(s, TOP, by, { button, steps: 25 });
    const want = button === 2 ? [TOP[0] + by[0], TOP[1] + by[1]] : TOP;
    assert.ok(pxNear(screenOf(s.rig, P), want, 1), `${label}: ${fmt(screenOf(s.rig, P))} instead of ${fmt(want)}`);
    const t = s.rig.controls.target;
    assert.ok(t.y >= -1 - 1e-6 && t.y <= 15 + 1e-6, `${label}: target at ${t.y.toFixed(2)}`);
  }
});

test('a nudge at once stands where a gliding one ends, and nothing coasts on after it', () => {
  const [glide, once] = [stage(), stage()];
  const from = once.rig.camera.position.clone();
  glide.rig.nudge(120, -40);
  glide.settle();
  // the end of an earlier gesture is still coasting: it is dropped
  once.rig.nudge(300, 0);
  once.rig.nudge(120, -40, true);
  const there = once.rig.camera.position.clone();
  assert.ok(there.distanceTo(glide.rig.camera.position) < 1e-3, `${there.toArray()} / ${glide.rig.camera.position.toArray()}`);
  assert.ok(there.distanceTo(from) > 0.5);
  once.settle();
  assert.ok(once.rig.camera.position.distanceTo(there) < 1e-9, 'it stays');
  // the keys glide as before
  once.rig.nudge(120, 0);
  assert.ok(once.rig.camera.position.distanceTo(there) < 1e-9);
  assert.ok(once.settle() > 10);
});

test('nudged at once again and again past the edge of the scene, the camera stops there and the view never turns, nor in the frame after', () => {
  const { rig, settle } = stage();
  const dir = rig.camera.getWorldDirection(v3());
  let last = -Infinity;
  for (let i = 0; i < 400; i++) {
    rig.nudge(70, 0, true);
    const there = rig.camera.position.clone();
    rig.update(1 / 10);
    assert.ok(rig.camera.position.distanceTo(there) < 1e-6, `step ${i}: the next frame moved it`);
    assert.ok(rig.camera.getWorldDirection(v3()).distanceTo(dir) < 1e-6, `step ${i}: the view turned`);
    last = there.x;
  }
  assert.ok(last > 55 && last < 62, `it stands at the edge: ${last}`);
  settle();
  assert.ok(near(rig.camera.position.x, last));
});

test('the arrow keys past the edge of the scene: the view stops there without a turn, goes on along the edge and comes back', () => {
  const { rig, settle } = stage();
  const dir = rig.camera.getWorldDirection(v3());
  const press = (dx, dy, n) => {
    for (let i = 0; i < n; i++) {
      rig.nudge(dx, dy);
      for (let k = 0; k < 6; k++) {
        rig.update(1 / 60);
        assert.ok(rig.camera.getWorldDirection(v3()).distanceTo(dir) < 1e-6, `press ${i}: the view turned`);
      }
    }
  };
  press(120, 0, 200);
  settle();
  const { x, z } = rig.camera.position;
  assert.ok(x > 55 && x < 62, `it stands at the edge: ${x}`);
  press(120, 60, 5);
  settle();
  assert.ok(rig.camera.position.z > z + 1, 'along the edge');
  press(-120, 0, 5);
  settle();
  assert.ok(rig.camera.position.x < x - 3, 'the presses past the edge are not made up for');
});
