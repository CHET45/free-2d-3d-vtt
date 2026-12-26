// What a press, a drag, a tap, a click and a hover do to the figurines, driven through fakes: a flat floor
// seen from straight above at 100 px per metre, so a screen point (x, y) lies over the world point (x / 100, 0, y / 100).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createPointer } from './pointer.ts';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

function world() {
  const tokens = new Map();
  const log = [];
  const w = {
    tokens,
    log,
    time: 1000,
    selected: null,
    mode: null,
    /** False: the pointer is over the sky. */
    floor: true,
    hand: null,
    hover: null,
    measure: null,
    hints: [],
    timers: [],
    /** Lets the time pass with the hand at rest. */
    wait(ms) {
      w.time += ms;
      const due = w.timers.filter((x) => x.at <= w.time);
      w.timers = w.timers.filter((x) => x.at > w.time);
      for (const x of due) x.fn();
    },
    add(id, x, z, over = {}) {
      const t = {
        name: id, hidden: false, own: false, canMove: true, blocked: null, problem: null,
        p: new THREE.Vector3(x, 0, z), ry: 0,
        feetOnScreen() { return [this.p.x * 100, this.p.z * 100]; },
        ...over,
      };
      tokens.set(id, t);
      return t;
    },
    /** What the layer told the table since the last look, as short lines. */
    take() {
      return log.splice(0, log.length);
    },
  };
  const round = (v) => Math.round(v * 1000) / 1000;
  w.pointer = createPointer({
    now: () => w.time,
    later(fn, ms) {
      const timer = { fn, at: w.time + ms };
      w.timers.push(timer);
      return () => void (w.timers = w.timers.filter((x) => x !== timer));
    },
    pick(x, y) {
      for (const [id, t] of tokens) {
        const [fx, fy] = t.feetOnScreen();
        if (Math.hypot(x - fx, y - fy) <= 20) return id;
      }
      return null;
    },
    door: () => (w.door ? () => log.push('door') : null),
    // a wall at x = w.wall: the barrier stops a spot past it just before it; `w.slid`: the camera slid that far along x
    ground: (x, y) => (w.floor ? new THREE.Vector3((w.wall === undefined ? x / 100 : Math.min(x / 100, w.wall - 0.1)) + (w.slid ?? 0), 0, y / 100) : null),
    onScreen: (p) => [p.x * 100, p.z * 100],
    // the camera looks up the screen (−z) unless a test turns it
    ahead: () => w.ahead ?? [0, -1],
    led: (p) => log.push(`led ${round(p.x)},${round(p.z)}`),
    token: (id) => tokens.get(id) ?? null,
    selected: () => w.selected,
    put(id, p, ry) {
      tokens.get(id).p.copy(p);
      tokens.get(id).ry = ry;
    },
    back(id, p, ry) {
      tokens.get(id).p.copy(p);
      tokens.get(id).ry = ry;
      log.push(`back ${id}`);
    },
    setHand(id, how) {
      w.hand = id === null ? null : `${id}:${how}`;
    },
    setHover(id) {
      w.hover = id;
    },
    measure(m) {
      w.measure = m && { id: m.id, from: [round(m.from.x), round(m.from.z)], to: [round(m.to.x), round(m.to.z)], over: m.over };
    },
    enterMode(mode) {
      const prev = w.mode;
      w.mode = mode;
      prev?.exit?.('replaced');
    },
    leaveMode(id) {
      if (w.mode?.id !== id) return;
      const prev = w.mode;
      w.mode = null;
      prev.exit?.('leave');
    },
    hint: (text) => w.hints.push(text),
    out: {
      onSelect: (id) => log.push(`select ${id}`),
      onGrab: (id) => log.push(`grab ${id}`),
      onMove: (id, p, ry, final) => log.push(`${final ? 'final' : 'move'} ${id} ${round(p[0])},${round(p[2])} ry ${round(ry)}`),
      onBack: (id, p, ry) => log.push(`goes back ${id} ${round(p[0])},${round(p[2])} ry ${round(ry)}`),
      onRelease: (id) => log.push(`release ${id}`),
    },
  });
  return w;
}

const at = (x, y, over = {}) => ({ id: 1, x, y, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...over });

/** Presses on a token of the viewer at (2, 2) and returns the gesture. */
function pressOwn(w = world()) {
  w.add('rin', 2, 2, { own: true });
  const gesture = w.pointer.layer.down(at(200, 200));
  assert.ok(gesture);
  return { w, gesture };
}

// ── down ─────────────────────────────────────────────────────────────────────

test('a press takes the drag of an own figurine at once, and of another only when it is selected', () => {
  const w = world();
  w.add('rin', 2, 2, { own: true });
  w.add('npc', 5, 2);
  assert.ok(w.pointer.layer.down(at(200, 200)));
  // the GM orbits with the same button: a figurine that is not selected stays put
  assert.equal(w.pointer.layer.down(at(500, 200)), null);
  w.selected = 'npc';
  assert.ok(w.pointer.layer.down(at(500, 200)));
  // nothing was said to the table by a press alone
  assert.deepEqual(w.take(), []);
  assert.equal(w.pointer.inHand(), null);
});

test('a press on nothing, with Alt, or on a figurine the viewer may not move leaves the camera its drag', () => {
  const w = world();
  w.add('rin', 2, 2, { own: true });
  w.add('other', 5, 2, { canMove: false });
  assert.equal(w.pointer.layer.down(at(900, 900)), null);
  assert.equal(w.pointer.layer.down(at(200, 200, { alt: true })), null);
  w.selected = 'other';
  assert.equal(w.pointer.layer.down(at(500, 200)), null);
  assert.deepEqual(w.hints, []);
});

test('a press on an own figurine that is blocked says why and takes nothing', () => {
  const w = world();
  w.add('rin', 2, 2, { own: true, canMove: false, blocked: 'Ведущий заморозил фигурки' });
  assert.equal(w.pointer.layer.down(at(200, 200)), null);
  assert.deepEqual(w.hints, ['Ведущий заморозил фигурки']);
  assert.deepEqual(w.take(), []);
});

// ── drag ─────────────────────────────────────────────────────────────────────

test('drag: the grab is told on the first move, the figurine follows the floor under the pointer', () => {
  const { w, gesture } = pressOwn();
  gesture.move(at(300, 200));
  assert.deepEqual(w.take(), ['grab rin', 'move rin 3,2 ry 1.571']);
  assert.equal(w.hand, 'rin:drag');
  assert.equal(w.pointer.inHand(), 'rin');
  assert.deepEqual(w.tokens.get('rin').p.toArray(), [3, 0, 2]);
  assert.deepEqual(w.measure, { id: 'rin', from: [2, 2], to: [3, 2], over: 'figure' });
});

test('drag: the figurine keeps the spot under the pointer it was grabbed by', () => {
  const w = world();
  w.add('rin', 2, 2, { own: true });
  // grabbed 12 px right of and 9 px below its feet
  const gesture = w.pointer.layer.down(at(212, 209));
  gesture.move(at(312, 259));
  near(w.tokens.get('rin').p.x, 3);
  near(w.tokens.get('rin').p.z, 2.5);
});

test('drag: positions go out at most every 120 ms, the last one always and at once', () => {
  const { w, gesture } = pressOwn();
  gesture.move(at(300, 200));
  w.time += 50;
  gesture.move(at(320, 200));
  w.time += 50;
  gesture.move(at(340, 200));
  assert.deepEqual(w.take(), ['grab rin', 'move rin 3,2 ry 1.571']);
  w.time += 20;
  gesture.move(at(360, 200));
  assert.deepEqual(w.take(), ['move rin 3.6,2 ry 1.571']);
  w.time += 10;
  gesture.move(at(400, 200));
  gesture.end(at(400, 200), 'drop');
  assert.deepEqual(w.take(), ['final rin 4,2 ry 1.571']);
  assert.equal(w.hand, null);
  assert.equal(w.pointer.inHand(), null);
  // the distance stays to be read after the figurine is put down
  assert.deepEqual(w.measure, { id: 'rin', from: [2, 2], to: [4, 2], over: 'figure' });
});

test('drag: the facing follows the path, and a step shorter than 0.3 m does not turn it', () => {
  const { w, gesture } = pressOwn();
  const rin = w.tokens.get('rin');
  rin.ry = 0.7;
  gesture.move(at(220, 200));
  // 0.2 m from the start: too short to say where it is heading
  assert.equal(rin.ry, 0.7);
  gesture.move(at(240, 200));
  near(rin.ry, Math.PI / 2);
  // 0.1 m down from the point where it last turned: still heading +X
  gesture.move(at(240, 210));
  near(rin.ry, Math.PI / 2);
  gesture.move(at(240, 260));
  near(rin.ry, 0);
  gesture.move(at(240, 100));
  near(Math.abs(rin.ry), Math.PI);
});

test('drag: the spot the hand rests on goes out when the wait is over, without another move', () => {
  const { w, gesture } = pressOwn();
  gesture.move(at(300, 200));
  w.wait(50);
  gesture.move(at(400, 200));
  w.wait(20);
  gesture.move(at(500, 200));
  assert.deepEqual(w.take(), ['grab rin', 'move rin 3,2 ry 1.571']);
  w.wait(60);
  assert.deepEqual(w.take(), ['move rin 5,2 ry 1.571'], 'others see it a step behind for as long as the hand rests');
  w.wait(1000);
  assert.deepEqual(w.take(), [], 'and only once');
  gesture.move(at(600, 200));
  w.wait(50);
  gesture.move(at(700, 200));
  w.take();
  gesture.end(at(700, 200), 'drop');
  w.wait(1000);
  assert.deepEqual(w.take(), ['final rin 7,2 ry 1.571'], 'nothing after the final one');
});

test('drag: with no floor under the pointer the figurine stays at the last valid point', () => {
  const { w, gesture } = pressOwn();
  gesture.move(at(300, 200));
  w.take();
  w.floor = false;
  w.time += 500;
  gesture.move(at(900, 900));
  assert.deepEqual(w.tokens.get('rin').p.toArray(), [3, 0, 2]);
  assert.deepEqual(w.take(), []);
  gesture.end(at(900, 900), 'drop');
  assert.deepEqual(w.take(), ['final rin 3,2 ry 1.571']);
});

test('drag: a figurine that never found a floor is released, not moved', () => {
  const { w, gesture } = pressOwn();
  w.floor = false;
  gesture.move(at(300, 200));
  assert.deepEqual(w.take(), ['grab rin']);
  assert.equal(w.pointer.inHand(), 'rin');
  gesture.end(at(300, 200), 'drop');
  assert.deepEqual(w.take(), ['release rin']);
  assert.equal(w.measure, null);
  assert.equal(w.hand, null);
});

// ── the cancel rule ──────────────────────────────────────────────────────────

test('cancel after positions went out: back to the start, and one final move there', () => {
  const { w, gesture } = pressOwn();
  w.tokens.get('rin').ry = 0.4;
  gesture.move(at(300, 200));
  w.time += 200;
  gesture.move(at(400, 300));
  w.take();
  gesture.end(at(400, 300), 'cancel');
  assert.deepEqual(w.take(), ['back rin', 'goes back rin 2,2 ry 0.4']);
  assert.deepEqual(w.tokens.get('rin').p.toArray(), [2, 0, 2]);
  assert.equal(w.measure, null);
  assert.equal(w.hand, null);
  assert.equal(w.pointer.inHand(), null);
});

test('cancel before any position went out: a release, and nothing was ever sent', () => {
  const { w, gesture } = pressOwn();
  w.floor = false;
  gesture.move(at(300, 200));
  gesture.end(at(300, 200), 'cancel');
  assert.deepEqual(w.take(), ['grab rin', 'release rin']);
});

test('cancel of a press that never moved ends silently', () => {
  const { w, gesture } = pressOwn();
  gesture.end(at(200, 200), 'cancel');
  assert.deepEqual(w.take(), []);
  assert.equal(w.hand, null);
});

test('cancelDrag: Escape returns a drag to its start and makes the rest of the gesture inert', () => {
  const { w, gesture } = pressOwn();
  // a press that has not moved is no drag: Escape goes on to whoever is next
  assert.equal(w.pointer.cancelDrag(), false);
  gesture.move(at(300, 200));
  w.take();
  assert.equal(w.pointer.cancelDrag(), true);
  assert.deepEqual(w.take(), ['back rin', 'goes back rin 2,2 ry 0']);
  assert.equal(w.pointer.inHand(), null);
  w.time += 500;
  gesture.move(at(500, 500));
  gesture.end(at(500, 500), 'drop');
  assert.deepEqual(w.take(), []);
  assert.deepEqual(w.tokens.get('rin').p.toArray(), [2, 0, 2]);
  assert.equal(w.pointer.cancelDrag(), false);
});

// ── tap, carry ───────────────────────────────────────────────────────────────

test('a tap on a figurine that is not selected selects it', () => {
  const { w, gesture } = pressOwn();
  gesture.end(at(201, 200), 'tap');
  assert.deepEqual(w.take(), ['select rin']);
  assert.equal(w.mode, null);
  assert.equal(w.pointer.inHand(), null);
});

test('a tap on the selected figurine takes it in hand: the carry mode', () => {
  const { w, gesture } = pressOwn();
  w.selected = 'rin';
  gesture.end(at(200, 200), 'tap');
  assert.deepEqual(w.take(), ['grab rin']);
  assert.equal(w.mode?.id, 'move-token');
  assert.equal(w.mode.cursor, 'crosshair');
  assert.equal(w.hand, 'rin:carry');
  assert.equal(w.pointer.inHand(), 'rin');
});

/** A figurine of the viewer at (2, 2), selected and taken in hand. */
function carrying() {
  const { w, gesture } = pressOwn();
  w.selected = 'rin';
  gesture.end(at(200, 200), 'tap');
  w.take();
  return w;
}

test('carry: a click on the floor puts the figurine there, facing its travel, with one final move', () => {
  const w = carrying();
  w.tokens.get('rin').ry = 1;
  assert.equal(w.mode.click(at(200, 500)), true);
  assert.deepEqual(w.take(), ['final rin 2,5 ry 0']);
  assert.deepEqual(w.tokens.get('rin').p.toArray(), [2, 0, 5]);
  assert.equal(w.mode, null);
  assert.equal(w.hand, null);
  assert.equal(w.pointer.inHand(), null);
  // how far it went stays to be read
  assert.deepEqual(w.measure, { id: 'rin', from: [2, 2], to: [2, 5], over: 'figure' });
});

test('carry: a placement closer than 0.3 m keeps the facing', () => {
  const w = carrying();
  w.tokens.get('rin').ry = 1;
  // 25 px away is off the figurine in this fake and under the facing step
  w.mode.click(at(225, 200));
  assert.deepEqual(w.take(), ['final rin 2.25,2 ry 1']);
});

test('carry: a click on the figurine itself puts it back', () => {
  const w = carrying();
  assert.equal(w.mode.click(at(205, 200)), true);
  assert.deepEqual(w.take(), ['release rin']);
  assert.equal(w.mode, null);
  assert.equal(w.hand, null);
  assert.equal(w.measure, null);
  assert.deepEqual(w.tokens.get('rin').p.toArray(), [2, 0, 2]);
});

test('carry: Escape, or another tool taking over, puts it back', () => {
  for (const why of ['cancel', 'replaced']) {
    const w = carrying();
    const mode = w.mode;
    w.mode = null;
    mode.exit(why);
    assert.deepEqual(w.take(), ['release rin'], why);
    assert.equal(w.hand, null);
    assert.equal(w.pointer.inHand(), null);
  }
});

test('carry: a click where there is no floor says so and keeps the figurine in hand', () => {
  const w = carrying();
  w.floor = false;
  assert.equal(w.mode.click(at(900, 900)), true);
  assert.equal(w.hints.length, 1);
  assert.match(w.hints[0], /не поставить/);
  assert.deepEqual(w.take(), []);
  assert.equal(w.mode?.id, 'move-token');
  assert.equal(w.pointer.inHand(), 'rin');
});

test('carry: the hover previews the distance to the spot under the pointer', () => {
  const w = carrying();
  const hover = w.mode.hover(at(600, 200));
  assert.equal(hover.cursor, 'crosshair');
  assert.match(hover.tip, /Esc/);
  assert.deepEqual(w.measure, { id: 'rin', from: [2, 2], to: [6, 2], over: 'spot' });
  // over the figurine itself, or over the sky, there is nothing to preview
  w.mode.hover(at(200, 200));
  assert.equal(w.measure, null);
  w.mode.hover(at(600, 200));
  w.floor = false;
  w.mode.hover(at(900, 900));
  assert.equal(w.measure, null);
  assert.deepEqual(w.take(), []);
});

test('carry: another figurine under the click does not stop the placement', () => {
  const w = carrying();
  w.add('npc', 6, 2);
  w.mode.click(at(600, 200));
  assert.deepEqual(w.take(), ['final rin 6,2 ry 1.571']);
});

// ── the token changes under the hand ─────────────────────────────────────────

test('drop: a figurine that is gone ends its drag without a word', () => {
  const { w, gesture } = pressOwn();
  gesture.move(at(300, 200));
  w.take();
  w.pointer.drop('rin');
  assert.equal(w.pointer.inHand(), null);
  assert.equal(w.hand, null);
  assert.equal(w.measure, null);
  w.time += 500;
  gesture.move(at(400, 200));
  gesture.end(at(400, 200), 'drop');
  assert.deepEqual(w.take(), []);
});

test('drop: a figurine that is gone ends its carry without a word', () => {
  const w = carrying();
  w.mode.hover(at(600, 200));
  w.pointer.drop('rin');
  assert.equal(w.mode, null);
  assert.equal(w.pointer.inHand(), null);
  assert.equal(w.hand, null);
  assert.equal(w.measure, null);
  assert.deepEqual(w.take(), []);
});

test('drop of another figurine changes nothing', () => {
  const { w, gesture } = pressOwn();
  gesture.move(at(300, 200));
  w.take();
  w.pointer.drop('npc');
  assert.equal(w.pointer.inHand(), 'rin');
  const carry = carrying();
  carry.pointer.drop('npc');
  assert.equal(carry.mode?.id, 'move-token');
});

test('cancel: a figurine that may no longer be moved goes back by the cancel rule', () => {
  const { w, gesture } = pressOwn();
  gesture.move(at(300, 200));
  w.take();
  w.pointer.cancel('rin');
  assert.deepEqual(w.take(), ['back rin', 'goes back rin 2,2 ry 0']);
  assert.equal(w.pointer.inHand(), null);
  gesture.end(at(300, 200), 'drop');
  assert.deepEqual(w.take(), []);

  const carry = carrying();
  carry.pointer.cancel('rin');
  assert.deepEqual(carry.take(), ['release rin']);
  assert.equal(carry.mode, null);
  // and it is not this figurine's business when another one is in hand
  const other = carrying();
  other.pointer.cancel('npc');
  assert.equal(other.mode?.id, 'move-token');
});

test('a figurine frozen or removed between the press and the first move is not grabbed', () => {
  const frozen = pressOwn();
  frozen.w.tokens.get('rin').canMove = false;
  frozen.gesture.move(at(300, 200));
  frozen.gesture.end(at(300, 200), 'drop');
  assert.deepEqual(frozen.w.take(), []);
  assert.deepEqual(frozen.w.tokens.get('rin').p.toArray(), [2, 0, 2]);

  const gone = pressOwn();
  gone.w.tokens.delete('rin');
  gone.gesture.move(at(300, 200));
  gone.gesture.end(at(300, 200), 'tap');
  assert.deepEqual(gone.w.take(), []);
  assert.equal(gone.w.mode, null);
});

test('a tap on a selected figurine that may no longer be moved does not take it in hand', () => {
  const { w, gesture } = pressOwn();
  w.selected = 'rin';
  w.tokens.get('rin').canMove = false;
  gesture.end(at(200, 200), 'tap');
  assert.equal(w.mode, null);
  assert.deepEqual(w.take(), ['select rin']);
});

// ── click ────────────────────────────────────────────────────────────────────

test('click: on a figurine selects it and is used; on nothing drops the selection and is passed on', () => {
  const w = world();
  w.add('npc', 5, 2, { canMove: false });
  assert.equal(w.pointer.layer.click(at(500, 200)), true);
  assert.deepEqual(w.take(), ['select npc']);
  w.selected = 'npc';
  // the place under the pointer still gets this click
  assert.equal(w.pointer.layer.click(at(900, 900)), false);
  assert.deepEqual(w.take(), ['select null']);
  w.selected = null;
  assert.equal(w.pointer.layer.click(at(900, 900)), false);
  assert.deepEqual(w.take(), []);
});

test('the distance left after a move goes with the next click or tap', () => {
  const { w, gesture } = pressOwn();
  gesture.move(at(300, 200));
  gesture.end(at(300, 200), 'drop');
  assert.ok(w.measure);
  w.pointer.layer.click(at(900, 900));
  assert.equal(w.measure, null);

  const again = w.pointer.layer.down(at(300, 200));
  again.move(at(400, 200));
  again.end(at(400, 200), 'drop');
  assert.ok(w.measure);
  w.pointer.layer.down(at(400, 200)).end(at(400, 200), 'tap');
  assert.equal(w.measure, null);
});

// ── hover ────────────────────────────────────────────────────────────────────

test('hover: what the tooltip says and what the cursor promises', () => {
  const w = world();
  w.add('Ведьма', 2, 2, { own: true });
  w.add('Страж', 5, 2);
  w.add('Чужой', 8, 2, { canMove: false });
  const hover = (x) => w.pointer.layer.hover(at(x, 200, { buttons: 0 }));

  assert.deepEqual(hover(200), { tip: 'Ведьма — перетащите или щёлкните', cursor: 'grab' });
  assert.equal(w.hover, 'Ведьма');
  // the GM may move it, but only once it is selected
  assert.deepEqual(hover(500), { tip: 'Страж — щёлкните, чтобы выбрать', cursor: 'pointer' });
  w.selected = 'Страж';
  assert.deepEqual(hover(500), { tip: 'Страж — щёлкните ещё раз, чтобы взять в руку', cursor: 'grab' });
  assert.deepEqual(hover(800), { tip: 'Чужой', cursor: 'pointer' });
  assert.equal(w.hover, 'Чужой');
  // off every figurine the next layer answers
  assert.equal(hover(1200), null);
  assert.equal(w.hover, null);
});

test('hover: a hidden figurine, a blocked one and one whose look failed say so', () => {
  const w = world();
  w.add('Тень', 2, 2, { hidden: true });
  w.add('Ведьма', 5, 2, { own: true, canMove: false, blocked: 'Ведущий заморозил фигурки' });
  w.add('Маг', 8, 2, { own: true, problem: 'Картинка не загрузилась' });
  const tip = (x) => w.pointer.layer.hover(at(x, 200, { buttons: 0 })).tip;
  assert.equal(tip(200), 'Тень · скрыт — щёлкните, чтобы выбрать');
  assert.equal(tip(500), 'Ведьма — Ведущий заморозил фигурки');
  assert.equal(tip(800), 'Маг — перетащите или щёлкните · Картинка не загрузилась');
});

test('a door beside the figurine takes the click, the tap and the hover; a drag takes the figurine', () => {
  const w = world();
  w.door = true;
  w.add('rin', 2, 2, { own: true });
  assert.equal(w.pointer.layer.click(at(210, 200)), true);
  assert.deepEqual(w.take(), ['door']);
  assert.equal(w.pointer.layer.hover(at(210, 200, { buttons: 0 })), null, 'the things say what it is');
  assert.equal(w.hover, null);
  // the press on one's own figurine is a drag that has not moved yet: let go at once, it is the click
  w.pointer.layer.down(at(210, 200)).end(at(210, 200), 'tap');
  assert.deepEqual(w.take(), ['door']);
  const drag = w.pointer.layer.down(at(210, 200));
  drag.move(at(400, 300));
  assert.equal(w.hand, 'rin:drag');
  drag.end(at(400, 300), 'drop');
  assert.ok(!w.take().includes('door'));
  w.door = false;
  w.pointer.layer.click(at(400, 300));
  assert.deepEqual(w.take(), ['select rin']);
});

test('a finger gets the wider reach of a touch when it presses, clicks or taps in the carry', () => {
  const touches = [];
  const w = world();
  w.add('rin', 2, 2, { own: true });
  const pointer = createPointer({
    now: () => 0,
    pick: (_x, _y, touch) => (touches.push(touch), 'rin'),
    ground: () => null,
    token: (id) => w.tokens.get(id) ?? null,
    selected: () => 'rin',
    put() {},
    back() {},
    setHand() {},
    setHover() {},
    measure() {},
    enterMode: (mode) => (w.mode = mode),
    leaveMode() {},
    hint() {},
    out: { onSelect() {}, onGrab() {}, onMove() {}, onBack() {}, onRelease() {} },
  });
  const gesture = pointer.layer.down(at(200, 200, { mouse: false }));
  pointer.layer.click(at(200, 200, { mouse: false }));
  pointer.layer.down(at(200, 200));
  pointer.layer.hover(at(200, 200));
  gesture.end(at(200, 200, { mouse: false }), 'tap');
  w.mode.click(at(200, 200, { mouse: false }));
  assert.deepEqual(touches, [true, true, false, false, true]);
});

// ── the arrows ───────────────────────────────────────────────────────────────

const STEP = 5 * 0.3048;
/** What the arbiter does with an Escape the mode does not use: it ends the mode. */
const escape = (w) => {
  const m = w.mode;
  w.mode = null;
  m?.exit?.('cancel');
};
const key = (w, code) => w.mode?.key?.({ code, key: code, shift: false, repeat: false }) ?? false;

test('an arrow takes the selected figurine in hand as a carry; each moves it a step; Enter puts it with one final move', () => {
  const w = world();
  w.add('rin', 2, 2, { own: true });
  assert.equal(w.pointer.step(1, 0), false, 'nothing selected: the arrow belongs to the view');
  w.selected = 'rin';
  assert.equal(w.pointer.step(1, 0), true);
  assert.equal(w.mode?.id, 'move-token');
  assert.equal(w.hand, 'rin:carry');
  assert.deepEqual(w.take(), ['grab rin', 'move rin 3.524,2 ry 1.571', 'led 3.524,2'], 'the step goes out as one of a drag does');
  // the carry has the arrows now; up the screen is away from the camera
  assert.equal(key(w, 'ArrowUp'), true);
  assert.deepEqual(w.measure.to, [Math.round((2 + STEP) * 1000) / 1000, Math.round((2 - STEP) * 1000) / 1000]);
  assert.deepEqual(w.measure.from, [2, 2], 'measured from where it was taken');
  assert.deepEqual(w.tokens.get('rin').p.toArray().map((v) => Math.round(v * 1000) / 1000), [3.524, 0, 0.476], 'it goes with the keys');
  w.take();
  assert.equal(key(w, 'Enter'), true);
  const [line] = w.take();
  assert.match(line, /^final rin 3\.524,0\.476 /);
  assert.equal(w.mode, null);
  assert.equal(w.hand, null);
});

test('the arrows go along the grid line nearest to the view: a camera looking along +x turns them', () => {
  const w = world();
  w.add('rin', 2, 2, { own: true });
  w.selected = 'rin';
  w.ahead = [0.9, 0.3];
  w.pointer.step(0, -1);
  assert.deepEqual(w.measure.to, [Math.round((2 + STEP) * 1000) / 1000, 2]);
  key(w, 'ArrowRight');
  assert.deepEqual(w.measure.to, [Math.round((2 + STEP) * 1000) / 1000, Math.round((2 + STEP) * 1000) / 1000]);
});

test('a step into a wall is refused with a word, the spot stays; Escape brings the figurine back, for the others too', () => {
  const w = world();
  w.add('rin', 2, 2, { own: true });
  w.selected = 'rin';
  w.wall = 2 + STEP * 1.2;
  assert.equal(w.pointer.step(1, 0), true);
  const first = w.measure.to;
  assert.equal(key(w, 'ArrowRight'), true);
  assert.deepEqual(w.hints, ['Стрелки — шаг · Enter — поставить · Esc — отмена', 'Дальше не пройти']);
  assert.deepEqual(w.measure.to, first);
  w.take();
  // an unused Escape ends the mode: the carry puts nothing down
  escape(w);
  assert.deepEqual(w.take(), ['back rin', 'goes back rin 2,2 ry 0']);
  assert.deepEqual(w.tokens.get('rin').p.toArray(), [2, 0, 2]);
});

test('the page lost the keys: a figurine the arrows moved goes back, one that waits for a click stays in hand', () => {
  const w = world();
  w.add('rin', 2, 2, { own: true });
  w.selected = 'rin';
  assert.equal(w.pointer.keysGone(), false);
  w.pointer.step(1, 0);
  w.take();
  assert.equal(w.pointer.keysGone(), true);
  assert.deepEqual([w.mode, w.hand, w.take()], [null, null, ['back rin', 'goes back rin 2,2 ry 0']]);
  w.pointer.layer.down(at(200, 200)).end(at(200, 200), 'tap');
  assert.equal(w.pointer.keysGone(), false);
  assert.equal(w.mode?.id, 'move-token');
});

test('the mouse that moves over the scene after the arrows takes the figurine on from where they led it', () => {
  const w = world();
  w.add('rin', 2, 2, { own: true });
  w.selected = 'rin';
  w.pointer.step(1, 0);
  w.mode.hover(at(700, 200));
  assert.deepEqual([w.measure.from, w.measure.to], [[2, 2], [7, 2]]);
  w.take();
  assert.equal(key(w, 'Enter'), true, 'Enter still leaves it where it stands');
  assert.match(w.take()[0], /^final rin 3\.524,2 /);
});

test('a held arrow steps no faster than the spots go out; separate presses all count', () => {
  const w = world();
  w.add('rin', 2, 2, { own: true });
  w.selected = 'rin';
  w.pointer.step(1, 0);
  const x = () => Math.round((w.tokens.get('rin').p.x - 2) / STEP);
  const held = () => w.mode.key({ code: 'ArrowRight', key: 'ArrowRight', shift: false, repeat: true });
  w.time += 30;
  assert.deepEqual([held(), x()], [true, 1]);
  w.time += 100;
  assert.deepEqual([held(), x()], [true, 2]);
  key(w, 'ArrowRight');
  assert.equal(x(), 3);
});

test('over no floor the step says so; a figurine of another is left to the view, an own one stopped by the pause says why', () => {
  const w = world();
  w.add('rin', 2, 2, { own: true });
  w.add('npc', 5, 2, { canMove: false });
  w.selected = 'rin';
  w.floor = false;
  assert.equal(w.pointer.step(1, 0), true);
  assert.deepEqual(w.hints.at(-1), 'Сюда фигурку не поставить');
  escape(w);
  w.selected = 'npc';
  assert.equal(w.pointer.step(1, 0), false);
  w.tokens.get('rin').canMove = false;
  w.tokens.get('rin').blocked = 'Стол на паузе';
  w.selected = 'rin';
  assert.equal(w.pointer.step(1, 0), true);
  assert.equal(w.hints.at(-1), 'Стол на паузе');
  assert.equal(w.mode, null);
});

test('Enter with no spot led yet (a carry taken by a tap) is not used', () => {
  const w = world();
  w.add('rin', 2, 2, { own: true });
  w.selected = 'rin';
  const g = w.pointer.layer.down(at(200, 200));
  g.end(at(200, 200), 'tap');
  assert.equal(w.mode?.id, 'move-token');
  assert.equal(w.pointer.place(), false);
});

test('a finger dragging a figurine is told where it is, a mouse is not; the view slid under it, the figurine goes on', () => {
  const { w, gesture } = pressOwn();
  assert.equal(w.pointer.finger(), null, 'nothing grabbed yet');
  gesture.move(at(300, 200, { mouse: false }));
  const { from, ...now } = w.pointer.finger();
  assert.deepEqual(now, { x: 300, y: 200 });
  assert.deepEqual(Object.keys(from), ['x', 'y'], 'where it pressed');
  assert.equal(w.pointer.finger().from, from, 'the same through the drag');
  w.take();
  w.time += 1000;
  w.slid = 1;
  w.pointer.again();
  assert.deepEqual(w.tokens.get('rin').p.toArray(), [4, 0, 2]);
  gesture.end(at(300, 200, { mouse: false }), 'drop');
  assert.equal(w.pointer.finger(), null);

  const mouse = pressOwn();
  mouse.gesture.move(at(300, 200));
  assert.equal(mouse.w.pointer.finger(), null);
});
