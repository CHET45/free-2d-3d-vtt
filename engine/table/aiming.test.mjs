// Aiming between the hotbar click and the cast: the four kinds with a mouse and on a touch screen, the amber state,
// every way it ends, and the shapes that fade after a cast. The host and the figurines are stand-ins.

import { dom } from './ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';

const { createAiming } = await import('./aiming.ts');

const FT = 0.3048;
const ACCENT = 0xc8644a;
const AMBER = 0xffb84d;

let clock = 0;
performance.now = () => clock;

function fig(id, p, r = 0.4) {
  return { id, visible: true, height: 1.7, radius: r, kind: 'pawn', facing: () => 0, feet: (out) => out.set(p[0], p[1], p[2]), pose: () => ({}) };
}

function setup({ figures = [fig('me', [0, 0, 0]), fig('foe', [3, 0, 0]), fig('far', [30, 0, 0])], ground = (x, y) => new THREE.Vector3(x, 0, y), pickThing, walls, keys, caster, shownAt = () => true } = {}) {
  const log = [];
  const marks = [];
  const hints = [];
  let handlers = null;
  const byId = new Map(figures.map((f) => [f.id, f]));
  const actors = {
    handle: (id) => byId.get(id) ?? null,
    handles: () => [...byId.values()],
    // the stand-in screen: a figurine is under the pointer when x is its id's index * 100
    pick: (x, _y, filter) => {
      const f = [...byId.values()][Math.round(x / 100)];
      return f && x % 100 === 0 && (!filter || filter(f)) ? f.id : null;
    },
    mark: (group, ids, color) => marks.push([group, [...ids], color]),
  };
  const labels = dom.document.createElement('div');
  const host = {
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    labelLayer: labels,
    actors,
    markDirty: () => {},
    shownAt,
    pickGround: (x, y) => ground(x, y),
    groundBelow: (p) => new THREE.Vector3(p.x, 0.25, p.z),
    capture(h) {
      handlers = h;
      log.push('capture');
      return () => log.push('release');
    },
    hint: (t) => hints.push(t),
  };
  const prims = { paint: () => {} };
  const aiming = createAiming(host, prims, { ...(pickThing ? { pickThing } : {}), ...(walls ? { walls } : {}), ...(keys ? { keys } : {}), ...(caster ? { caster } : {}) });
  return { aiming, log, marks, hints, labels, byId, handlers: () => handlers, remove: (id) => byId.delete(id) };
}

const card = (target, range = null, id = 'zap') => ({ id, name: 'Удар', icon: { glyph: '✦', color: '#ff0000' }, range, target });

function begin(aiming, c) {
  const results = [];
  aiming.begin(c, 'me', (r) => results.push(r));
  return results;
}

test('kind self without an area casts at once and never takes the pointer', () => {
  const { aiming, log } = setup();
  const results = begin(aiming, card({ kind: 'self' }));
  assert.deepEqual(results, [{ aim: { token: null, point: null, targets: [], dest: null }, over: null, distance: 0 }]);
  assert.deepEqual(log, []);
  assert.equal(aiming.active(), null);
});

test('the Core under the pointer in a figurine hand is an object target, not its larger holder', () => {
  const { aiming, handlers } = setup({ pickThing: (x) => x === 100 ? { id: 'core', p: [3, 1, 0], r: 0.16, cursed: true, held: true } : null });
  const results = begin(aiming, card({ kind: 'token', objects: 'cursed' }, 30));
  handlers().click(100, 0, false);
  assert.equal(results[0].aim.object, 'core');
  assert.equal(results[0].aim.token, null);
});

test('kind token: hover highlights the figurine, a mouse click on it casts', () => {
  const { aiming, log, marks, handlers } = setup();
  let changes = 0;
  aiming.onChange(() => changes++);
  const results = begin(aiming, card({ kind: 'token' }, 30));
  assert.deepEqual(log, ['capture']);
  assert.deepEqual(aiming.active(), { ability: 'zap', caster: 'me', ready: false, hint: 'Выберите фигурку', touch: false });
  assert.ok(changes >= 1);

  handlers().move(100, 0, false);
  assert.equal(aiming.tick(), true);
  assert.equal(aiming.active().ready, true);
  assert.equal(aiming.active().hint, 'Щелчок или Enter — применить');
  assert.deepEqual(marks.at(-1), ['aim', ['foe'], ACCENT]);

  handlers().click(100, 0, false);
  assert.deepEqual(results.map(({ distance, ...r }) => r), [{ aim: { token: 'foe', point: null, targets: [], dest: null }, over: null }]);
  assert.ok(Math.abs(results[0].distance - 3 / 0.3048) < 1e-9, 'the distance in feet goes with the aim (3 m to the foe)');
  assert.deepEqual(log, ['capture', 'release']);
  assert.deepEqual(marks.at(-1), ['aim', [], undefined]);
  assert.equal(aiming.active(), null);
});

test('a mouse click on nothing asks for a figurine and keeps aiming', () => {
  const { aiming, hints, handlers } = setup();
  const results = begin(aiming, card({ kind: 'token' }));
  handlers().click(150, 0, false);
  assert.deepEqual(results, []);
  assert.deepEqual(hints, ['Выберите фигурку']);
  assert.notEqual(aiming.active(), null);
});

test('on a touch screen a tap only aims; confirm casts at the last tap', () => {
  const { aiming, handlers } = setup();
  const results = begin(aiming, card({ kind: 'point' }));
  aiming.confirm();
  assert.deepEqual(results, [], 'confirm does nothing before a target is set');
  handlers().click(2, 1, true);
  assert.deepEqual(results, []);
  assert.equal(aiming.active().ready, true);
  assert.equal(aiming.active().hint, 'Нажмите «Применить»');
  handlers().click(4, 1, true);
  aiming.confirm();
  assert.deepEqual(results[0].aim.point, [4, 0, 1]);
});

test('Enter confirms a ready aim', () => {
  const { aiming, handlers } = setup();
  const results = begin(aiming, card({ kind: 'self', area: { shape: 'circle', radius: 15 } }));
  assert.equal(aiming.active().ready, true);
  handlers().confirm();
  assert.deepEqual(results[0].aim.targets, ['foe']);
});

test('beside the range the read-out never argues with it: no more feet than the range while it reaches, more past it', () => {
  const said = (m, range) => {
    const { aiming, labels, handlers } = setup({ figures: [fig('me', [0, 0, 0]), fig('foe', [m, 0, 0])] });
    begin(aiming, card({ kind: 'token' }, range));
    handlers().move(100, 0, false);
    aiming.tick();
    return labels.children[0].children.map((n) => n.textContent).join(' | ');
  };
  assert.equal(said(36.5, 120), '36 м (120 фт)', '119,8 exact feet');
  assert.equal(said(37.5, 120), '37,5 м (125 фт) | вне дальности на 1,5 м (5 фт)');
});

test('beyond the range everything turns amber, the read-out says by how much, and a click does not cast', () => {
  const { aiming, marks, labels, hints, handlers } = setup();
  const results = begin(aiming, card({ kind: 'token' }, 10));
  handlers().move(200, 0, false);
  aiming.tick();
  assert.deepEqual(marks.at(-1), ['aim', ['far'], AMBER]);
  const label = labels.children[0];
  assert.match(label.textContent, /вне дальности на/);
  assert.ok(label.className.includes('far'));
  assert.equal(aiming.active().ready, false);
  assert.match(aiming.active().hint, /Вне дальности/);
  handlers().click(200, 0, false);
  handlers().confirm();
  assert.deepEqual(results, []);
  assert.match(hints.at(-1), /Вне дальности/);
  // within the range it casts as before
  handlers().click(100, 0, false);
  assert.equal(results.length, 1);
  assert.equal(results[0].over, null);
});

test('an area set over the caster himself says so; around himself, or past him, it does not', () => {
  const area = { shape: 'circle', radius: 10 };
  const says = (target, x, caster) => {
    const { aiming, handlers, labels } = setup({ caster });
    begin(aiming, card(target));
    handlers().move(x, 1, false);
    aiming.tick();
    const said = /\S+ тоже в области/.exec(labels.textContent)?.[0] ?? null;
    aiming.dispose();
    return said;
  };
  assert.match(says({ kind: 'point', area }, 2), /вы тоже в области$/);
  assert.match(says({ kind: 'point', area }, 2, () => 'Гром'), /Гром тоже в области$/, 'the game master reads whose area it is');
  assert.equal(says({ kind: 'point', area }, 20), null);
  assert.equal(says({ kind: 'self', area }, 2), null);
});

test('a relocating cast lands on the floor below the solved spot', () => {
  const { aiming, handlers } = setup();
  const results = begin(aiming, card({ kind: 'point', relocate: 'caster' }));
  handlers().click(5, 2, false);
  assert.deepEqual(results[0].aim.dest, [5, 0.25, 2]);
});

test('direction: the shape turns with the pointer and the raw point is sent', () => {
  const { aiming, handlers } = setup();
  const results = begin(aiming, card({ kind: 'direction', area: { shape: 'line', length: 30, width: 5 } }));
  assert.equal(aiming.active().hint, 'Укажите направление');
  handlers().click(0, 7, false);
  assert.deepEqual(results[0].aim.point, [0, 0, 7]);
});

test('cancel, Escape and a new aim each end the aim with null', () => {
  const s = setup();
  const first = begin(s.aiming, card({ kind: 'token' }));
  s.aiming.cancel();
  assert.deepEqual(first, [null]);
  assert.deepEqual(s.log, ['capture', 'release']);

  const second = begin(s.aiming, card({ kind: 'point' }));
  s.handlers().cancel();
  assert.deepEqual(second, [null]);
  assert.equal(s.aiming.active(), null);

  const third = begin(s.aiming, card({ kind: 'point' }, null, 'one'));
  const fourth = begin(s.aiming, card({ kind: 'point' }, null, 'two'));
  assert.deepEqual(third, [null]);
  assert.deepEqual(fourth, []);
  assert.equal(s.aiming.active().ability, 'two');
});

test('the aim ends when the caster leaves this screen', () => {
  const s = setup();
  const results = begin(s.aiming, card({ kind: 'point' }));
  s.remove('me');
  s.aiming.tick();
  assert.deepEqual(results, [null]);
  assert.equal(s.aiming.active(), null);
});

test('after a cast the shapes fade for 400 ms, then idle costs nothing', () => {
  const s = setup();
  clock = 1000;
  begin(s.aiming, card({ kind: 'point' }, 30));
  s.handlers().click(3, 0, false);
  clock = 1200;
  assert.equal(s.aiming.tick(), true);
  clock = 1500;
  assert.equal(s.aiming.tick(), true);
  assert.equal(s.aiming.tick(), false);
});

test('dispose ends a running aim and removes what it added', () => {
  const s = setup();
  const results = begin(s.aiming, card({ kind: 'token' }));
  s.handlers().move(100, 0, false);
  s.aiming.tick();
  s.aiming.dispose();
  assert.deepEqual(results, [null]);
  assert.equal(s.labels.children.length, 0);
});

test('an ability that may aim at a thing: a thing that holds cursed energy is aimed at by its id, a plain one is not', () => {
  // the stand-in screen: at x 50 lies the Core, at x 60 a plain box
  const pickThing = (x) => (x === 50 ? { id: 'core', p: [2, 0, 0], r: 0.3, cursed: true } : x === 60 ? { id: 'box', p: [2, 0, 1], r: 0.3, cursed: false } : null);
  const { aiming, handlers } = setup({ pickThing });
  const results = begin(aiming, card({ kind: 'token', objects: 'cursed' }, 30));
  assert.match(aiming.active().hint, /заряженный предмет/);
  handlers().click(60, 0, false);
  assert.deepEqual(results, []);
  handlers().click(50, 0, false);
  assert.deepEqual(results[0].aim, { token: null, point: null, targets: [], dest: null, object: 'core' });
  // a figurine under the pointer goes before a thing
  const again = begin(aiming, card({ kind: 'token', objects: 'any' }, 30));
  handlers().click(100, 0, false);
  assert.equal(again[0].aim.token, 'foe');
  assert.equal(again[0].aim.object, undefined);
});

test('the cover of a target behind a wall is written over it; the cast still goes, and the words go with the aim', () => {
  // a wall across x = 2.5 up to 1.2 m, half a metre before «foe»
  const wall = { clear: (a, b) => (a[0] - 2.5) * (b[0] - 2.5) > 0 || a[1] + ((b[1] - a[1]) * (2.5 - a[0])) / (b[0] - a[0]) >= 1.2 };
  let on = true;
  const { aiming, labels, handlers } = setup({ walls: () => (on ? wall : null) });
  const results = begin(aiming, card({ kind: 'token' }, 30));
  handlers().move(100, 0, false);
  aiming.tick();
  const words = () => [...labels.querySelectorAll('.aim-cover')].map((el) => el.textContent);
  assert.deepEqual(words(), ['укрытие ½ · +2 к Защите']);
  // the hint turned off: nothing is written
  on = false;
  handlers().move(100, 0, false);
  aiming.tick();
  assert.deepEqual(words(), []);
  on = true;
  handlers().move(100, 0, false);
  aiming.tick();
  handlers().click(100, 0, false);
  assert.equal(results[0].aim.token, 'foe', 'a hint never stops the cast');
  assert.deepEqual(words(), []);
});

const press = (code, more = {}) => ({ code, key: code, shift: false, repeat: false, ...more });
const keysWith = (shown = []) => ({ things: () => [], name: (id) => id.toUpperCase(), up: () => [0, -1], floor: (p) => [p[0], 0.5, p[2]], show: (p, id) => shown.push([p, id]) });

test('without a mouse: Tab goes round the figurines seen and in range, Enter casts; one not drawn is neither reached nor counted', () => {
  const hidden = { ...fig('ghost', [1, 0, 0]), visible: false };
  const shown = [];
  const { aiming, marks, hints, handlers } = setup({ figures: [fig('me', [0, 0, 0]), hidden, fig('foe', [3, 0, 0]), fig('pal', [0, 0, 5]), fig('far', [30, 0, 0])], keys: keysWith(shown) });
  const results = begin(aiming, card({ kind: 'token' }, 30));
  handlers().confirm();
  assert.deepEqual(hints, ['Выберите фигурку']);
  assert.equal(handlers().key(press('Tab')), true);
  assert.equal(hints.at(-1), 'FOE · 3 м (10 фт) · 1 из 3');
  assert.deepEqual(marks.at(-1), ['aim', ['foe'], ACCENT]);
  assert.deepEqual(shown, [[[3, 0, 0], 'foe']], 'what is aimed at is kept on the screen');
  handlers().key(press('Tab'));
  handlers().confirm();
  assert.equal(results[0].aim.token, 'pal');
});

test('without a mouse: a target that is hidden after it was chosen is let go', () => {
  const foe = fig('foe', [3, 0, 0]);
  const { aiming, marks, handlers } = setup({ figures: [fig('me', [0, 0, 0]), foe], keys: keysWith() });
  const results = begin(aiming, card({ kind: 'token' }, 30));
  handlers().key(press('Tab'));
  foe.visible = false;
  assert.equal(aiming.tick(), true);
  assert.deepEqual(marks.at(-1), ['aim', [], undefined]);
  handlers().confirm();
  assert.deepEqual(results, []);
});

test('without a mouse: a point on a level that is hidden after it was chosen is no aim', () => {
  let shown = true;
  const { aiming, handlers } = setup({ keys: { ...keysWith(), floor: (p) => [p[0], shown ? 0.5 : -3, p[2]] }, shownAt: (y) => shown || y < 0 });
  const results = begin(aiming, card({ kind: 'point' }, 30));
  handlers().key(press('ArrowRight'));
  assert.equal(aiming.active().ready, true);
  assert.equal(aiming.tick(), false);
  shown = false;
  assert.equal(aiming.tick(), true);
  assert.equal(aiming.active().ready, false);
  handlers().confirm();
  assert.deepEqual(results, []);
});

test('without a mouse: the arrows lead the point along the floor by five feet, and the mouse takes it back when it moves', () => {
  const { aiming, handlers } = setup({ keys: keysWith() });
  const results = begin(aiming, card({ kind: 'point' }, 30));
  handlers().move(4, 4, false);
  aiming.tick();
  handlers().key(press('ArrowRight'));
  handlers().move(4, 4, false);
  aiming.confirm();
  assert.deepEqual(results[0].aim.point.map((v) => +v.toFixed(3)), [5.524, 0.5, 4]);
  const again = begin(aiming, card({ kind: 'point' }, 30));
  handlers().key(press('ArrowRight'));
  handlers().move(1, 1, false);
  handlers().move(2, 1, false);
  handlers().confirm();
  assert.deepEqual(again[0].aim.point, [2, 0, 1]);
});

test('without a mouse: an arrow turns a cone that way and it casts', () => {
  const { aiming, handlers } = setup({ keys: keysWith() });
  const results = begin(aiming, card({ kind: 'direction', area: { shape: 'cone', length: 15, angle: 53 } }));
  handlers().key(press('ArrowRight'));
  handlers().confirm();
  assert.deepEqual(results[0].aim.targets, ['foe']);
});

test('an aim without these keys leaves Tab and the arrows alone', () => {
  const { aiming, handlers } = setup();
  begin(aiming, card({ kind: 'token' }, 30));
  assert.equal(handlers().key(press('Tab')), false);
});
