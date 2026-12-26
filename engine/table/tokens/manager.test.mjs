// The figurines of one page as a whole, driven through a host of fakes: a camera 10 m up and 20 m back looking at
// the origin, a flat floor at y = 0, a canvas of 1600 x 900 px in the corner of the page, and DOM nodes that only
// remember what is written into them.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { endFacing, placeOnPath } from '../../../shared/path.ts';
import { createTokenManager } from './manager.ts';

// ── A page without a browser ─────────────────────────────────────────────────

function fakeElement(tag) {
  const el = {
    tagName: tag.toUpperCase(),
    className: '',
    dataset: {},
    hidden: false,
    textContent: '',
    children: [],
    parentNode: null,
    offsetWidth: 90,
    offsetHeight: 24,
    style: {
      setProperty(name, value) {
        this[name] = value;
      },
    },
    classList: {
      contains: (c) => el.className.split(/\s+/).includes(c),
      add: (...names) => {
        const now = el.className.split(/\s+/).filter(Boolean);
        el.className = [...now, ...names.filter((c) => !now.includes(c))].join(' ');
      },
      remove: (...names) => {
        el.className = el.className.split(/\s+/).filter((c) => c && !names.includes(c)).join(' ');
      },
    },
    append(...nodes) {
      for (const n of nodes) el.appendChild(n);
    },
    appendChild(n) {
      n.remove();
      n.parentNode = el;
      el.children.push(n);
      return n;
    },
    prepend(...nodes) {
      for (const n of [...nodes].reverse()) {
        n.remove();
        n.parentNode = el;
        el.children.unshift(n);
      }
    },
    replaceChildren(...nodes) {
      for (const c of el.children) c.parentNode = null;
      el.children = [];
      el.append(...nodes);
    },
    remove() {
      if (!el.parentNode) return;
      el.parentNode.children = el.parentNode.children.filter((c) => c !== el);
      el.parentNode = null;
    },
    removeAttribute(name) {
      delete el[name];
    },
    addEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 900 }),
  };
  return el;
}

globalThis.document ??= { createElement: fakeElement };

const W = 1600;
const H = 900;

function camera() {
  const c = new THREE.PerspectiveCamera(40, W / H, 0.1, 500);
  c.position.set(0, 10, 20);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  return c;
}

const LOOK = { kind: 'figure', color: '#3366cc', scale: 1, figure: null, image: null, model: null, standee: null, modelYaw: 0 };

function display(id, x, z, over = {}) {
  return {
    id, char: `c-${id}`, name: id, monogram: id, subtitle: '', look: LOOK, portrait: null, p: [x, 0, z], ry: 0,
    hidden: false, pc: true, hp: null, own: false, canMove: false, blocked: null, ...over,
  };
}

/** `page`: labels the label layer already holds when the figurines come; `host`: members added to the host. */
function stage(over = {}, page = [], host = {}) {
  const cam = camera();
  const scene = new THREE.Scene();
  const layer = fakeElement('div');
  layer.append(...page);
  const log = [];
  const w = {
    scene, camera: cam, layer, log,
    /** Things at or above this height are on a hidden level. */
    hiddenAbove: Infinity,
    flags: { quality: true, labels: true },
    mode: null,
    hints: [],
    dirty: 0,
    /** What the manager told the table since the last look. */
    take: () => log.splice(0, log.length),
  };
  const ray = new THREE.Raycaster();
  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  w.host = {
    scene,
    camera: cam,
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }), clientWidth: W, clientHeight: H },
    labelLayer: layer,
    lighting: 'day',
    device: { coarse: false, weak: false },
    anisotropy: 1,
    assetUrl: (id) => `/media/${id}`,
    pickGround(x, y) {
      ray.setFromCamera(new THREE.Vector2(x / W * 2 - 1, -(y / H) * 2 + 1), cam);
      return ray.ray.intersectPlane(floor, new THREE.Vector3());
    },
    shownAt: (y) => y < w.hiddenAbove,
    flags: () => w.flags,
    enterMode(mode) {
      const before = w.mode;
      w.mode = mode;
      before?.exit?.('replaced');
    },
    leaveMode(id) {
      if (w.mode?.id !== id) return;
      const before = w.mode;
      w.mode = null;
      before.exit?.('leave');
    },
    hint: (text) => w.hints.push(text),
    markDirty: () => (w.dirty += 1),
  };
  Object.assign(w.host, host);
  const round = (v) => Math.round(v * 100) / 100;
  w.manager = createTokenManager(w.host, {
    onSelect: (id) => log.push(`select ${id}`),
    onGrab: (id) => log.push(`grab ${id}`),
    onMove: (id, p, ry, final) => log.push(`${final ? 'final' : 'move'} ${id} ${round(p[0])},${round(p[2])}`),
    onBack: (id, p) => log.push(`goes back ${id} ${Math.round(p[0] * 100) / 100},${Math.round(p[2] * 100) / 100}`),
    onRelease: (id) => log.push(`release ${id}`),
    onProblem: (id, text) => log.push(`problem ${id} ${text}`),
    ...over,
  });
  /** One frame of the app: the step, and the placing of a frame that is drawn. */
  w.frame = () => {
    const drawn = w.manager.step(1 / 60);
    w.manager.place(W, H);
    return drawn;
  };
  /** Frames until nothing asks for one; how many that took. */
  w.settle = () => {
    for (let i = 1; i <= 600; i++) if (!w.frame()) return i;
    throw new Error('the layer never came to rest');
  };
  return w;
}

/** Client coordinates of a world point. */
function screen(c, x, y, z) {
  const v = new THREE.Vector3(x, y, z).project(c);
  return [(v.x * 0.5 + 0.5) * W, (-v.y * 0.5 + 0.5) * H];
}

const at = ([x, y], over = {}) => ({ id: 1, x, y, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...over });
const root = (w, id) => w.scene.getObjectByName(`token-${id}`);
const body = (w, id) => root(w, id).getObjectByName('token-body');
const plateBox = (w) => w.layer.children.find((n) => n.className === 'tk-plates');
const plates = (w) => plateBox(w)?.children ?? [];
const plateOf = (w, name) => plates(w).find((n) => n.children[0].children[2].textContent === name);
const readout = (w) => w.layer.children.find((n) => n.className.includes('tk-measure'));
const rings = (w) => w.scene.getObjectByName('token-rings');
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

/** Figurines of one character in rows of twenty, a metre apart. */
const crowd = (n) => Array.from({ length: n }, (_, i) => display(`t${i}`, (i % 20) - 10, -Math.floor(i / 20), { char: 'crowd', monogram: 'Толпа' }));
/** Which ceiling a warning about a heavy scene is about. */
const CAUSES = { calls: /вызовов отрисовки на кадр$/, triangles: / треугольников × /, textures: /: картинки фигурок занимают / };
const causeOf = (text) => Object.keys(CAUSES).find((cause) => CAUSES[cause].test(text)) ?? text;
const callsWarning = (calls) => `problem null Сцена тяжёлая: ${calls.toLocaleString('ru-RU')} вызовов отрисовки на кадр`;

// ── The set ──────────────────────────────────────────────────────────────────

test('a token stands at once with its base and plate; its visual is made by the next step', () => {
  const w = stage();
  w.manager.upsert(display('a', 2, -1, { ry: 0.5 }));
  const r = root(w, 'a');
  assert.equal(r.parent.name, 'tokens');
  assert.equal(r.parent.parent, w.scene);
  assert.deepEqual(r.position.toArray(), [2, 0, -1]);
  assert.ok(r.getObjectByName('token-base'));
  assert.equal(plates(w).length, 1);
  assert.equal(body(w, 'a').children.length, 0);
  assert.equal(w.manager.step(1 / 60), true);
  assert.equal(body(w, 'a').children.length, 1);
  assert.equal(w.manager.stats().tokens, 1);
  const h = w.manager.handle('a');
  assert.equal(h.id, 'a');
  assert.equal(h.char, 'c-a');
  assert.equal(h.facing(), 0.5);
  assert.equal(h.visible, true);
  assert.deepEqual(w.manager.handles().map((x) => x.id), ['a']);
  assert.equal(w.manager.handle('nobody'), null);
});

test('after a move an equal display puts the figurine back where it says: a snapshot of an earlier moment', () => {
  const w = stage();
  const feet = () => w.manager.handle('a').feet(new THREE.Vector3(), false).toArray();
  w.manager.upsert(display('a', 0, 0));
  w.settle();
  w.manager.move('a', [3, 0, 0], 1);
  w.settle();
  w.manager.sync([display('a', 0, 0)]);
  w.settle();
  assert.deepEqual(feet(), [0, 0, 0]);
  assert.equal(w.manager.handle('a').facing(), 0);
  w.manager.sync([display('a', 0, 0)]);
  assert.equal(w.frame(), false, 'and then it rests');
});

test('sync keeps the objects of tokens that stay, adds the new ones and takes the rest away', () => {
  const w = stage();
  w.manager.sync([display('a', 0, 0), display('b', 2, 0)]);
  w.settle();
  const a = root(w, 'a');
  const b = root(w, 'b');
  const handleB = w.manager.handle('b');
  w.manager.sync([display('a', 0, 0, { name: 'Ведьма' }), display('c', 4, 0)]);
  assert.equal(root(w, 'a'), a);
  assert.equal(b.parent, null);
  assert.equal(handleB.alive, false);
  assert.ok(root(w, 'c'));
  assert.equal(plates(w).length, 2);
  assert.equal(plateOf(w, 'Ведьма').className, 'tk-plate');
  assert.deepEqual(w.manager.handles().map((x) => x.id).sort(), ['a', 'c']);
});

test('nothing changed, nothing drawn: a layer at rest asks for no frame', () => {
  const w = stage();
  w.manager.upsert(display('a', 0, 0));
  w.settle();
  assert.equal(w.frame(), false);
  w.manager.upsert(display('a', 0, 0));
  w.manager.sync([display('a', 0, 0)]);
  assert.equal(w.frame(), false);
  w.manager.upsert(display('a', 0, 0, { subtitle: 'ученик' }));
  assert.equal(w.frame(), true);
});

test('a moved token glides there; a snap puts it there at once; a removed one goes', () => {
  const w = stage();
  w.manager.upsert(display('a', 0, 0));
  w.settle();
  const feet = new THREE.Vector3();
  w.manager.move('a', [3, 0, 0], 1);
  assert.equal(w.frame(), true);
  const x = w.manager.handle('a').feet(feet, false).x;
  assert.ok(x > 0 && x < 3, String(x));
  const frames = w.settle();
  assert.ok(frames > 5, String(frames));
  assert.deepEqual(w.manager.handle('a').feet(feet, false).toArray(), [3, 0, 0]);
  assert.equal(w.manager.handle('a').facing(), 1);

  w.manager.move('a', [5, 0, 1], -1, { snap: true });
  assert.deepEqual(w.manager.handle('a').feet(feet, false).toArray(), [5, 0, 1]);
  assert.equal(w.manager.handle('a').facing(), -1);
  w.settle();

  // an update of the whole display moves it too
  w.manager.upsert(display('a', 6, 1));
  w.settle();
  assert.deepEqual(w.manager.handle('a').feet(feet, false).toArray(), [6, 0, 1]);

  const r = root(w, 'a');
  w.manager.remove('a');
  assert.equal(r.parent, null);
  assert.equal(plates(w).length, 0);
  assert.equal(w.manager.stats().tokens, 0);
  // a token nobody knows is no error
  w.manager.move('a', [0, 0, 0], 0);
  w.manager.remove('a');
});

// ── Dragging ─────────────────────────────────────────────────────────────────

/** An own token at the origin, pressed at its feet and dragged 2 m to the right. */
function dragging() {
  const w = stage();
  w.manager.upsert(display('a', 0, 0, { own: true, canMove: true }));
  w.settle();
  const gesture = w.manager.layer.down(at(screen(w.camera, 0, 0, 0)));
  assert.ok(gesture, 'the press takes the drag');
  gesture.move(at(screen(w.camera, 2, 0, 0)));
  return { w, gesture };
}

test('a drag: the grab on the first move, the token follows the floor, the final move on the drop', () => {
  const { w, gesture } = dragging();
  assert.deepEqual(w.take(), ['grab a', 'move a 2,0']);
  assert.equal(w.manager.inHand(), 'a');
  near(w.manager.handle('a').feet(new THREE.Vector3(), false).x, 2, 1e-3);
  gesture.move(at(screen(w.camera, 3, 0, 0)));
  // the next position waits for its 120 ms; the drop goes out at once
  gesture.end(at(screen(w.camera, 3, 0, 0)), 'drop');
  assert.deepEqual(w.take(), ['final a 3,0']);
  assert.equal(w.manager.inHand(), null);
});

test('a drag keeps the spot of the figure it was taken by', () => {
  const w = stage();
  w.manager.upsert(display('a', 0, 0, { own: true, canMove: true }));
  w.settle();
  // taken by the chest: the floor under the pointer is behind the figure, the figure is not put there
  const gesture = w.manager.layer.down(at(screen(w.camera, 0, 0.9, 0)));
  gesture.move(at(screen(w.camera, 0, 0.9, 2)));
  const feet = w.manager.handle('a').feet(new THREE.Vector3(), false);
  near(feet.x, 0, 0.01);
  assert.ok(Math.abs(feet.z - 2) < 0.2, String(feet.z));
});

test('the token in hand ignores where the table says it is', () => {
  const { w } = dragging();
  w.manager.move('a', [-5, 0, -5], 2, { snap: true });
  w.manager.upsert(display('a', -5, -5, { own: true, canMove: true }));
  w.frame();
  near(w.manager.handle('a').feet(new THREE.Vector3(), false).x, 2, 1e-3);
});

test('a token taken away while in hand ends the drag without a word', () => {
  const { w, gesture } = dragging();
  w.take();
  w.manager.remove('a');
  assert.equal(w.manager.inHand(), null);
  gesture.move(at(screen(w.camera, 4, 0, 0)));
  gesture.end(at(screen(w.camera, 4, 0, 0)), 'drop');
  assert.deepEqual(w.take(), []);
});

test('a token that may no longer be moved goes back by the cancel rule', () => {
  const { w, gesture } = dragging();
  w.take();
  w.manager.upsert(display('a', 0, 0, { own: true, canMove: false, blocked: 'Ведущий заморозил фигурки' }));
  // a position went out, so other screens hold it: the table brings it back to the start
  assert.deepEqual(w.take(), ['goes back a 0,0']);
  assert.equal(w.manager.inHand(), null);
  gesture.end(at(screen(w.camera, 2, 0, 0)), 'drop');
  assert.deepEqual(w.take(), []);
  w.settle();
  assert.deepEqual(w.manager.handle('a').feet(new THREE.Vector3(), false).toArray(), [0, 0, 0]);
  // a press on it now only says why
  assert.equal(w.manager.layer.down(at(screen(w.camera, 0, 0.9, 0))), null);
  assert.deepEqual(w.hints, ['Ведущий заморозил фигурки']);
});

test('cancelDrag returns a drag to its start; with no drag it leaves Escape to others', () => {
  const { w } = dragging();
  w.take();
  assert.equal(w.manager.cancelDrag(), true);
  assert.deepEqual(w.take(), ['goes back a 0,0']);
  assert.equal(w.manager.cancelDrag(), false);
});

test('a tap on the selected token takes it in hand; a click on the floor puts it there', () => {
  const w = stage();
  w.manager.upsert(display('a', 0, 0, { own: true, canMove: true }));
  w.manager.setSelected('a');
  w.settle();
  w.manager.layer.down(at(screen(w.camera, 0, 0.9, 0))).end(at(screen(w.camera, 0, 0.9, 0)), 'tap');
  assert.equal(w.mode?.id, 'move-token');
  assert.equal(w.manager.inHand(), 'a');
  w.mode.click(at(screen(w.camera, 0, 0, 3)));
  assert.deepEqual(w.take(), ['grab a', 'final a 0,3']);
  assert.equal(w.mode, null);
  assert.equal(w.manager.inHand(), null);
  near(w.manager.handle('a').feet(new THREE.Vector3(), false).z, 3, 1e-3);
});

test('the read-out of a move stays over the figure and goes with the next click', () => {
  const { w, gesture } = dragging();
  gesture.end(at(screen(w.camera, 2, 0, 0)), 'drop');
  w.frame();
  const label = readout(w);
  assert.equal(label.classList.contains('hidden'), false);
  assert.match(label.children[0].textContent, /^2 м \(7 фт\)$/);
  // the table repeats where the token now stands: the read-out stays
  w.manager.move('a', [2, 0, 0], w.manager.handle('a').facing());
  w.frame();
  assert.equal(label.classList.contains('hidden'), false);
  w.manager.layer.click(at([10, 10]));
  w.frame();
  assert.equal(label.classList.contains('hidden'), true);
});

test('the read-out is drawn in the colour of the token, with dark letters on a light one', () => {
  for (const [color, ink] of [['#3366cc', '#fff'], ['#ffd166', '#1d2224'], ['#c8644a', '#fff']]) {
    const w = stage();
    w.manager.upsert(display('a', 0, 0, { own: true, canMove: true, look: { ...LOOK, color } }));
    w.settle();
    w.manager.layer.down(at(screen(w.camera, 0, 0, 0))).move(at(screen(w.camera, 2, 0, 0)));
    w.frame();
    assert.equal(readout(w).style['--tk'], color);
    assert.equal(readout(w).style['--tk-ink'], ink, color);
  }
});

test('the read-out goes with its token when the token is no longer drawn', () => {
  const { w, gesture } = dragging();
  gesture.end(at(screen(w.camera, 2, 0, 0)), 'drop');
  w.frame();
  w.manager.setEnabled(false);
  w.frame();
  assert.equal(readout(w).classList.contains('hidden'), true);
});

test('the read-out goes when somebody else moves the token', () => {
  const { w, gesture } = dragging();
  gesture.end(at(screen(w.camera, 2, 0, 0)), 'drop');
  w.frame();
  w.manager.move('a', [-3, 0, 0], 0);
  w.frame();
  assert.equal(readout(w).classList.contains('hidden'), true);
});

test('the read-out goes when a snapshot puts the token elsewhere, and stays when it repeats the spot', () => {
  const { w, gesture } = dragging();
  gesture.end(at(screen(w.camera, 2, 0, 0)), 'drop');
  w.frame();
  const here = w.manager.handle('a').feet(new THREE.Vector3(), false).toArray();
  w.manager.sync([display('a', 0, 0, { own: true, canMove: true, p: here, ry: w.manager.handle('a').facing(), subtitle: 'x' })]);
  w.frame();
  assert.equal(readout(w).classList.contains('hidden'), false);
  w.manager.sync([display('a', -3, 0, { own: true, canMove: true })]);
  w.frame();
  assert.equal(readout(w).classList.contains('hidden'), true);
});

// ── Clicks, hover, selection ─────────────────────────────────────────────────

test('a click on a token selects it; on nothing it drops the selection and passes the click on', () => {
  const w = stage();
  w.manager.upsert(display('a', 0, 0));
  w.settle();
  assert.equal(w.manager.layer.click(at(screen(w.camera, 0, 1, 0))), true);
  assert.deepEqual(w.take(), ['select a']);
  w.manager.setSelected('a');
  assert.equal(w.manager.selected(), 'a');
  assert.equal(w.manager.layer.click(at([10, 10])), false);
  assert.deepEqual(w.take(), ['select null']);
  // the selection lives in the store: only setSelected changes it here
  assert.equal(w.manager.selected(), 'a');
});

test('the selection: a ring in the colour of the look, a full plate; Escape asks the table to drop it', () => {
  const w = stage();
  w.manager.upsert(display('a', 0, 0));
  w.settle();
  const [, selectedRing] = rings(w).children;
  assert.equal(selectedRing.visible, false);
  assert.equal(plateOf(w, 'a').dataset.level, 'name');
  w.manager.setSelected('a');
  assert.equal(w.frame(), true);
  assert.equal(selectedRing.visible, true);
  near(selectedRing.position.x, 0);
  assert.equal(plateOf(w, 'a').dataset.level, 'full');
  assert.equal(w.manager.clearSelection(), true);
  assert.deepEqual(w.take(), ['select null']);
  w.manager.setSelected(null);
  w.frame();
  assert.equal(selectedRing.visible, false);
  assert.equal(w.manager.clearSelection(), false);
  assert.deepEqual(w.take(), []);
});

test('hover: a ring, a full plate and a tooltip; the pointer leaving the canvas clears them', () => {
  const w = stage();
  w.manager.upsert(display('a', 0, 0));
  w.settle();
  const [hoverRing] = rings(w).children;
  const hover = w.manager.layer.hover(at(screen(w.camera, 0, 1, 0), { buttons: 0 }));
  assert.deepEqual(hover, { tip: 'a', cursor: 'pointer' });
  w.frame();
  assert.equal(hoverRing.visible, true);
  assert.equal(plateOf(w, 'a').dataset.level, 'full');
  w.manager.pointerLeft();
  assert.equal(w.frame(), true);
  assert.equal(hoverRing.visible, false);
  assert.equal(w.manager.layer.hover(at([10, 10], { buttons: 0 })), null);
});

test('pick: the token under a point, front-most first, and only those the filter lets through', () => {
  const w = stage();
  w.manager.sync([display('a', 0, 0), display('b', 3, 0)]);
  w.settle();
  assert.equal(w.manager.pick(...screen(w.camera, 0, 1, 0)), 'a');
  assert.equal(w.manager.pick(...screen(w.camera, 3, 1, 0)), 'b');
  assert.equal(w.manager.pick(10, 10), null);
  assert.equal(w.manager.pick(...screen(w.camera, 0, 1, 0), (h) => h.id !== 'a'), null);
});

// ── High over the floor of a flat map ────────────────────────────────────────

const HIGH = 15 * 0.3048;

test('one that stands high is drawn that high with its mark, and a line falls to the spot of its floor under it', () => {
  const w = stage({ plateMode: 'hover' });
  w.manager.upsert(display('a', 1, 0, { high: 15 }));
  w.settle();
  const h = w.manager.handle('a');
  near(root(w, 'a').position.y, HIGH);
  near(h.feet(new THREE.Vector3()).y, HIGH);
  near(h.anchor('top', new THREE.Vector3(), false).y, HIGH + h.height);
  near(h.feet(new THREE.Vector3(), false).y, 0);
  near(h.lift(), HIGH);
  const drop = root(w, 'a').getObjectByName('token-drop');
  assert.equal(drop.visible, true);
  near(drop.children[0].scale.y, HIGH);
  assert.equal(plateOf(w, 'a').dataset.level, 'mark', 'the mark stays when the plates are off');
  assert.equal(plateOf(w, 'a').children[0].children[5].textContent, '↑15');
  // it is picked where it is seen, not over the spot of its floor
  assert.equal(w.manager.pick(...screen(w.camera, 1, HIGH + 1, 0)), 'a');
  assert.equal(w.manager.pick(...screen(w.camera, 1, 1, 0)), null);
  // put down it glides to the floor, and the mark goes at once
  w.manager.upsert(display('a', 1, 0));
  w.frame();
  assert.ok(root(w, 'a').position.y > 0.5 && root(w, 'a').position.y < HIGH);
  w.settle();
  near(root(w, 'a').position.y, 0);
  assert.equal(drop.visible, false);
  assert.equal(plateOf(w, 'a').children[0].children[5].hidden, true);
  assert.equal(plateOf(w, 'a').dataset.level, 'off');
});

test('a drag of one that stands high keeps the height: the table is told of spots of the floor', () => {
  const w = stage();
  w.manager.upsert(display('a', 0, 0, { own: true, canMove: true, high: 15 }));
  w.settle();
  const gesture = w.manager.layer.down(at(screen(w.camera, 0, HIGH + 0.9, 0)));
  assert.ok(gesture, 'taken in the air');
  const [x0, y0] = screen(w.camera, 0, HIGH + 0.9, 0);
  const [gx, gy] = screen(w.camera, 0, 0, 0);
  const [tx, ty] = screen(w.camera, 3, 0, 1);
  gesture.move(at([x0 + tx - gx, y0 + ty - gy]));
  w.frame();
  const h = w.manager.handle('a');
  near(h.feet(new THREE.Vector3()).x, 3, 1e-3);
  near(h.feet(new THREE.Vector3()).y, HIGH, 1e-6);
  near(h.feet(new THREE.Vector3(), false).y, 0, 1e-6);
  gesture.end(at([x0 + tx - gx, y0 + ty - gy]), 'drop');
  assert.equal(w.take().at(-1), 'final a 3,1');
  w.settle();
  near(root(w, 'a').position.y, HIGH);
});

test('one that stands high belongs to the floor it is of', () => {
  const w = stage();
  w.manager.sync([display('a', 0, 0, { high: 15 }), display('b', 3, 0)]);
  w.settle();
  w.hiddenAbove = 3;
  w.manager.refreshVisibility();
  assert.equal(w.manager.handle('a').visible, true);
});

// ── What is drawn ────────────────────────────────────────────────────────────

test('a token on a hidden level is neither drawn nor picked, and its drag ends; it keeps its selection', () => {
  const w = stage();
  w.manager.sync([display('a', 0, 0, { own: true, canMove: true }), display('b', 0, -6, { p: [0, 4, -6] })]);
  w.manager.setSelected('b');
  w.settle();
  const gesture = w.manager.layer.down(at(screen(w.camera, 0, 0, 0)));
  gesture.move(at(screen(w.camera, 2, 0, 0)));
  w.take();
  w.hiddenAbove = -1;
  w.manager.refreshVisibility();
  assert.deepEqual(w.take(), ['goes back a 0,0']);
  assert.equal(root(w, 'a').visible, false);
  assert.equal(w.manager.handle('a').visible, false);
  assert.equal(w.manager.pick(...screen(w.camera, 0, 1, 0)), null);
  // it glides back to its start unseen, and its anchors keep answering
  w.settle();
  assert.deepEqual(w.manager.handle('a').feet(new THREE.Vector3()).toArray(), [0, 0, 0]);
  assert.equal(plateOf(w, 'a').dataset.level, 'off');
  assert.equal(rings(w).children[1].visible, false);
  assert.equal(w.manager.selected(), 'b');

  w.hiddenAbove = 2;
  w.manager.refreshVisibility();
  assert.equal(root(w, 'a').visible, true);
  assert.equal(root(w, 'b').visible, false);
  w.frame();
  assert.equal(rings(w).children[1].visible, false);
});

test('a figurine on the top steps of a stair stays shown while the level the stair climbs to is hidden', () => {
  // the steps reach 2.8, the floor over them at 3 is hidden: only what is shown carries a figurine
  const w = stage({}, [], { footing: (p) => Math.abs(p.y - 2.8) < 0.3 && p.x === 0 });
  w.hiddenAbove = 2;
  w.manager.sync([display('stair', 0, 0, { p: [0, 2.8, 0] }), display('gallery', 5, 0, { p: [5, 3, 0] })]);
  assert.equal(root(w, 'stair').visible, true);
  assert.equal(root(w, 'gallery').visible, false);
});

test('a figurine off a floor is drawn with the floor it hangs over, not with the height of its feet', () => {
  // a hall floor at 0 and, over z < -5, a gallery floor at 3; the level from 2 up is hidden
  const groundBelow = (p) => new THREE.Vector3(p.x, p.z < -5 && p.y >= 3 ? 3 : 0, p.z);
  const w = stage({}, [], { groundBelow });
  w.hiddenAbove = 2;
  w.manager.sync([
    display('wall', 5, 0, { p: [5, 4, 0], up: [-1, 0, 0] }),
    display('ceiling', 0, -8, { p: [0, 2.9, -8], up: [0, -1, 0] }),
    display('gallery', 5, -8, { p: [5, 4.5, -8], up: [-1, 0, 0] }),
    display('high', 0, 0, { p: [0, 4, 0] }),
  ]);
  w.settle();
  assert.equal(root(w, 'wall').visible, true, 'high on a hall wall: drawn with the hall');
  assert.equal(root(w, 'ceiling').visible, true, 'under the gallery: drawn with the hall below');
  assert.equal(root(w, 'gallery').visible, false, 'on a wall over the gallery floor: hidden with the gallery');
  assert.equal(root(w, 'high').visible, false, 'a floor figurine still goes by its feet');

  // a move from the hall wall up over the gallery hides it; back over the hall shows it again
  w.manager.move('wall', [5, 4.5, -8], 0, { snap: true, up: [-1, 0, 0] });
  assert.equal(root(w, 'wall').visible, false);
  w.manager.move('wall', [5, 4, 0], 0, { snap: true, up: [-1, 0, 0] });
  assert.equal(root(w, 'wall').visible, true);
  // off the wall onto the high floor: its feet decide again
  w.manager.move('wall', [0, 4, 0], 0, { snap: true });
  assert.equal(root(w, 'wall').visible, false);

  w.hiddenAbove = Infinity;
  w.manager.refreshVisibility();
  for (const id of ['wall', 'ceiling', 'gallery', 'high']) assert.equal(root(w, id).visible, true, id);
});

test('the GM page draws hidden tokens and the hit points of NPCs', () => {
  const w = stage();
  const hp = { cur: 5, max: 10, temp: 0 };
  w.manager.sync([
    display('ghost', 0, 0, { hidden: true, pc: false, hp }),
    display('npc', 3, 0, { pc: false, hp }),
    display('pc', -3, 0, { hp }),
  ]);
  w.settle();
  const hpOf = (name) => plateOf(w, name).children[2];
  assert.equal(root(w, 'ghost').visible, true);
  assert.equal(plateOf(w, 'ghost').children[0].children[3].hidden, false);
  assert.equal(hpOf('npc').hidden, false);
  assert.equal(hpOf('pc').hidden, false);
});

test('what stands by a figurine asks whether its name may: not while an effect took the plate, nor through a floor over it', () => {
  let under = false;
  const w = stage({}, [], { veiled: () => under });
  w.manager.sync([display('a', 0, 0)]);
  w.settle();
  assert.equal(w.manager.named('a'), true);
  assert.equal(w.manager.named('gone'), false);
  w.manager.step(1 / 60);
  w.manager.handle('a').pose().hideChrome();
  w.manager.place(W, H);
  assert.equal(w.manager.named('a'), false);
  w.frame();
  assert.equal(w.manager.named('a'), true);
  under = true;
  assert.equal(w.manager.named('a'), false);
});

test('setEnabled(false) hides every token and plate and stops picking', () => {
  const w = stage();
  w.manager.sync([display('a', 0, 0), display('b', 3, 0)]);
  w.settle();
  w.manager.setEnabled(false);
  assert.equal(root(w, 'a').visible, false);
  assert.equal(root(w, 'b').visible, false);
  assert.equal(w.manager.pick(...screen(w.camera, 0, 1, 0)), null);
  w.frame();
  assert.ok(plates(w).every((p) => p.dataset.level === 'off'));
  w.manager.setEnabled(true);
  assert.equal(root(w, 'a').visible, true);
});

test('plates: the name, the hit points, the badge of a hidden token, the chip of a portrait beside a figure', () => {
  const w = stage();
  w.manager.upsert(display('a', 0, 0, { name: 'Страж 2', hidden: true, hp: { cur: 23, max: 31, temp: 5 }, portrait: '0123456789abcdef0123.png' }));
  w.settle();
  const plate = plateOf(w, 'Страж 2');
  const [row, , hpBar] = plate.children;
  assert.equal(row.children[0].src, '/media/0123456789abcdef0123.png');
  assert.equal(row.children[0].hidden, false);
  assert.equal(row.children[3].hidden, false);
  assert.equal(hpBar.hidden, false);
  assert.equal(hpBar.children[2].textContent, '23 / 31 +5');
  assert.equal(plate.style['--tk'], '#3366cc');
  w.manager.upsert(display('a', 0, 0, { name: 'Страж 2', hp: null, portrait: null }));
  assert.equal(row.children[0].hidden, true);
  assert.equal(row.children[3].hidden, true);
  assert.equal(hpBar.hidden, true);
});

test('plates: a small eye on the GM\'s screen where the players see the numbers', () => {
  const w = stage();
  const eye = (over) => {
    w.manager.upsert(display('foe', 0, 0, { pc: false, hp: { cur: 9, max: 40, temp: 0 }, ...over }));
    w.settle();
    return !plateOf(w, 'foe').children[0].children[6].hidden;
  };
  assert.deepEqual([eye({}), eye({ hpShown: true }), eye({})], [false, true, false]);
});

test('plates: a player reads the step of an enemy as a word and a bar, and the numbers the GM opened', () => {
  const w = stage();
  const foe = (over) => {
    w.manager.upsert(display('foe', 0, 0, { pc: false, ...over }));
    w.settle();
    const plate = plateOf(w, 'foe');
    const hp = plate.children[2];
    return { hp, shown: [hp.hidden, 'told' in plate.dataset, hp.children[2].textContent, hp.dataset.hp, hp.children[0].style.width, 'down' in plate.dataset] };
  };
  assert.deepEqual(foe({}).shown.slice(0, 2), [true, false], 'told nothing: as it was');
  assert.deepEqual(foe({ wounds: 'whole' }).shown, [false, true, 'цел', 'ok', '100%', false]);
  assert.deepEqual(foe({ wounds: 'hurt' }).shown, [false, true, 'ранен', 'low', '60%', false]);
  assert.deepEqual(foe({ wounds: 'low' }).shown, [false, true, 'еле стоит', 'crit', '20%', false]);
  assert.deepEqual(foe({ hp: { cur: 9, max: 40, temp: 0 }, openHp: true }).shown, [false, true, '9 / 40', 'crit', '22.5%', false]);
  assert.equal(plateOf(w, 'foe').dataset.told, 'hp');
  assert.deepEqual(foe({ hp: { cur: 9, max: 40, temp: 0 } }).shown.slice(0, 2), [false, false], 'the GM reads them by a hover, as before');
  assert.deepEqual(foe({}).shown.slice(0, 2), [true, false]);
});

test('plates keep their depth order in a box of their own, under every other label of the page', () => {
  const place = Object.assign(fakeElement('button'), { className: 'label' });
  const ruler = Object.assign(fakeElement('div'), { className: 'ruler-label hidden' });
  const w = stage({}, [place, ruler]);
  w.manager.sync([display('a', 0, 0, { own: true, canMove: true }), display('b', 3, -2)]);
  w.settle();
  const gesture = w.manager.layer.down(at(screen(w.camera, 0, 0, 0)));
  gesture.move(at(screen(w.camera, 2, 0, 0)));
  gesture.end(at(screen(w.camera, 2, 0, 0)), 'drop');
  w.frame();
  assert.equal(readout(w).classList.contains('hidden'), false);
  // the box comes first, so the place labels, the ruler's read-out and the read-out of the move lie over the plates
  const box = plateBox(w);
  assert.deepEqual(w.layer.children, [box, place, ruler, readout(w)]);
  assert.deepEqual(box.children.map((n) => n.className), ['tk-plate', 'tk-plate']);
  // the nearer figurine's plate lies on top of the farther one
  const [front, back] = ['a', 'b'].map((name) => Number(plateOf(w, name).style.zIndex));
  assert.ok(front > back && back > 0, `${front} ${back}`);
  // the box is a stacking context: that order stays inside it, under every panel of the HUD
  const rule = /\.tk-plates\s*\{([^}]*)\}/.exec(readFileSync(new URL('./tokens.css', import.meta.url), 'utf8'))?.[1] ?? '';
  for (const declaration of ['position: absolute', 'inset: 0', 'z-index: 0', 'pointer-events: none']) assert.ok(rule.includes(declaration), declaration);
});

test('a token whose card has not arrived is a grey pawn with the plate «…»', () => {
  const w = stage();
  w.manager.upsert(display('a', 0, 0, { name: '…', monogram: '', look: null }));
  w.settle();
  assert.equal(w.manager.handle('a').kind, 'pawn');
  assert.equal(plateOf(w, '…').style['--tk'], '#8a8f98');
  near(w.manager.handle('a').radius, 0.3);
});

test('marks: thin rings under the marked tokens that are drawn; an empty list clears the group', () => {
  const w = stage();
  w.manager.sync([display('a', 0, 0), display('b', 3, 0), display('c', -3, 0)]);
  w.settle();
  const shown = () => rings(w).children.slice(2).filter((m) => m.visible);
  w.manager.mark('aim', ['a', 'b', 'nobody'], 0xffaa00);
  assert.equal(w.frame(), true);
  assert.equal(shown().length, 2);
  assert.equal(shown()[0].material.color.getHex(), 0xffaa00);
  assert.deepEqual(shown().map((m) => Math.round(m.position.x)).sort(), [0, 3]);
  w.manager.mark('aim', new Set(['c']));
  w.frame();
  assert.deepEqual(shown().map((m) => Math.round(m.position.x)), [-3]);
  assert.equal(shown()[0].material.color.getHex(), 0xffaa00);
  w.manager.mark('aim', []);
  w.frame();
  assert.equal(shown().length, 0);
});

// ── Poses ────────────────────────────────────────────────────────────────────

test('a pose lasts one frame: after the last posed frame the layer asks for one more to put the figure back', () => {
  const w = stage();
  w.manager.upsert(display('a', 0, 0));
  w.manager.setSelected('a');
  w.settle();
  const offset = root(w, 'a').getObjectByName('token-offset');
  assert.equal(w.manager.step(1 / 60), false);
  w.manager.handle('a').pose().move(0, 0, 1);
  w.manager.handle('a').pose().carry(2, 0, 0);
  w.manager.place(W, H);
  assert.equal(offset.position.z, 1);
  assert.equal(root(w, 'a').position.x, 2);
  // the rings go with a carry, and so does the plate
  near(rings(w).children[1].position.x, 2);

  assert.equal(w.manager.step(1 / 60), true);
  w.manager.place(W, H);
  assert.equal(offset.position.z, 0);
  assert.equal(root(w, 'a').position.x, 0);
  assert.equal(w.manager.step(1 / 60), false);
});

test('one an effect has made invisible is not found by the pointer, but by who leads it', () => {
  const w = stage();
  const pickAfter = (opacity) => {
    w.manager.step(1 / 60);
    for (const h of w.manager.handles()) h.pose().fade(opacity);
    w.manager.place(W, H);
    return [w.manager.pick(...screen(w.camera, 0, 1, 0)), w.manager.pick(...screen(w.camera, 3, 1, 0)), w.manager.pick(...screen(w.camera, -3, 1, 0))];
  };
  w.manager.sync([display('foe', 0, 0), display('mine', 3, 0, { own: true, canMove: true }), display('led', -3, 0, { canMove: true })]);
  w.settle();
  assert.deepEqual(pickAfter(0), [null, 'mine', 'led']);
  assert.deepEqual(pickAfter(0.5), ['foe', 'mine', 'led'], 'pale is not invisible');
});

test('a pose written before the frame opened is lost', () => {
  const w = stage();
  w.manager.upsert(display('a', 0, 0));
  w.settle();
  w.manager.handle('a').pose().move(0, 0, 1);
  w.frame();
  assert.equal(root(w, 'a').getObjectByName('token-offset').position.z, 0);
});

// ── Ghosts, switches, the end ────────────────────────────────────────────────

test('ghost: a figure on a translucent base that the caller places and disposes, and that nobody picks', () => {
  const w = stage();
  const ghost = w.manager.ghost({ ...LOOK, color: '#ff8800', scale: 2 });
  assert.equal(ghost.object.parent, null);
  w.scene.add(ghost.object);
  const base = ghost.object.getObjectByName('token-base');
  assert.equal(base.material.transparent, true);
  near(base.scale.x, 2);
  assert.equal(base.material.color.getHexString(), 'ff8800');
  ghost.object.position.set(0, 0, 0);
  w.frame();
  assert.equal(w.manager.pick(...screen(w.camera, 0, 1, 0)), null);
  assert.deepEqual(w.manager.handles(), []);
  ghost.dispose();
  assert.equal(ghost.object.parent, null);
  ghost.dispose();
});

test('setQuality reaches the visual environment of the layer', () => {
  const w = stage();
  assert.equal(w.manager.env.quality, true);
  w.manager.setQuality(false);
  assert.equal(w.manager.env.quality, false);
  assert.equal(w.manager.env.lighting, 'day');
  w.manager.place(1024, 768);
  assert.deepEqual(w.manager.env.viewport.toArray(), [1024, 768]);
});

test('the plate mode and the place labels decide how much of a plate is shown', () => {
  const w = stage({ plateMode: 'hover' });
  w.manager.upsert(display('a', 0, 0));
  w.settle();
  assert.equal(plateOf(w, 'a').dataset.level, 'off');
  w.manager.setPlateMode('all');
  w.frame();
  assert.equal(plateOf(w, 'a').dataset.level, 'name');
  w.flags = { quality: true, labels: false };
  w.frame();
  assert.equal(plateOf(w, 'a').dataset.level, 'dot');
});

test('stats count what is drawn; a heavy scene is reported once for each cause, without a token', () => {
  const w = stage();
  w.manager.sync(crowd(10));
  w.settle();
  const s = w.manager.stats();
  assert.equal(s.tokens, 10);
  // the base disc is one call; the body at least one more
  assert.ok(s.drawCalls >= 20, String(s.drawCalls));
  assert.ok(s.triangles > 10 * 130);
  assert.deepEqual(w.take(), []);
  // a token that is not drawn costs no call
  w.hiddenAbove = -1;
  w.manager.refreshVisibility();
  assert.equal(w.manager.stats().drawCalls, 0);
  w.hiddenAbove = Infinity;
  w.manager.refreshVisibility();

  w.manager.sync(crowd(260));
  w.settle();
  const calls = w.manager.stats().drawCalls;
  assert.ok(calls > 500, String(calls));
  // the draw calls cross their ceiling whatever kind of figure is drawn; the triangles depend on the figure
  const first = w.take();
  for (const text of first) assert.match(text, /^problem null Сцена тяжёлая: /);
  assert.deepEqual(first.filter((text) => causeOf(text) === 'calls'), [callsWarning(calls)]);
  // a crowd that goes and comes back bigger says nothing that was said before
  w.manager.sync(crowd(10));
  w.manager.sync(crowd(280));
  w.settle();
  assert.ok(w.manager.stats().drawCalls > calls);
  const told = new Set(first.map(causeOf));
  const second = w.take();
  for (const text of second) assert.match(text, /^problem null Сцена тяжёлая: /);
  assert.deepEqual(second.filter((text) => told.has(causeOf(text))), []);
});

test('a heavy scene is judged once the snapshot is filled, however few visuals a frame has time for', (t) => {
  // every visual takes longer than the budget of a frame, as on a busy machine: one visual per frame
  let clock = 0;
  t.mock.method(performance, 'now', () => (clock += 10));
  const w = stage();
  w.manager.sync(crowd(260));
  assert.ok(w.settle() > 260);
  const calls = w.manager.stats().drawCalls;
  assert.deepEqual(w.take().filter((text) => causeOf(text) === 'calls'), [callsWarning(calls)]);
});

test('a crowd that comes into view is judged as it does: a level shown, the switch of the layer turned on', () => {
  for (const reveal of ['level', 'switch']) {
    const w = stage();
    if (reveal === 'level') w.hiddenAbove = -1;
    else w.manager.setEnabled(false);
    w.manager.sync(crowd(260));
    w.settle();
    assert.deepEqual(w.take(), [], `${reveal}: what is not drawn weighs nothing`);
    if (reveal === 'level') {
      w.hiddenAbove = Infinity;
      w.manager.refreshVisibility();
    } else w.manager.setEnabled(true);
    w.settle();
    const calls = w.manager.stats().drawCalls;
    assert.ok(calls > 500, String(calls));
    assert.deepEqual(w.take().filter((text) => causeOf(text) === 'calls'), [callsWarning(calls)], reveal);
  }
});

test('dispose takes every object off the scene and every node off the page', () => {
  const w = stage();
  w.manager.sync([display('a', 0, 0), display('b', 3, 0)]);
  w.settle();
  const handle = w.manager.handle('a');
  w.manager.dispose();
  assert.equal(w.scene.getObjectByName('tokens'), undefined);
  assert.deepEqual(w.layer.children, []);
  assert.equal(handle.alive, false);
});

// ── Moves with a path ────────────────────────────────────────────────────────

/** 4 m along +X on the floor, 3 m up a wall facing -X, 2 m along the ceiling: 9 m from 10 s to 13 s of the server clock. */
const OVER = {
  t0: 10_000,
  dur: 3_000,
  segs: [
    { kind: 'run', points: [[0, 0, 0], [4, 0, 0]], up: [0, 1, 0] },
    { kind: 'climb', points: [[4, 0, 0], [4, 3, 0]], up: [-1, 0, 0] },
    { kind: 'ceiling', points: [[4, 3, 0], [2, 3, 0]], up: [0, -1, 0] },
  ],
};
const END = { p: [2, 3, 0], ry: endFacing(OVER.segs, 0), up: [0, -1, 0] };
/** A page whose server clock the test sets. */
function clocked(start = 0, host = {}) {
  const w = stage({}, [], { ...host, now: () => w.now });
  w.now = start;
  return w;
}
const upOf = (w, id) => w.manager.handle(id).up(new THREE.Vector3()).toArray();

test('a figurine plays its path on the server clock: where the path has it at each moment, tilted to the normal', () => {
  const w = clocked(9_000);
  w.manager.sync([display('c', 0, 0)]);
  w.settle();
  w.manager.move('c', END.p, END.ry, { up: END.up, path: OVER });
  for (const t of [9_500, 10_000, 10_800, 11_500, 11_900, 12_200, 12_999]) {
    w.now = t;
    assert.equal(w.frame(), true, `${t}: a frame while it runs`);
    const at = placeOnPath(OVER, t, END.ry, END);
    root(w, 'c').position.toArray().forEach((v, i) => near(v, at.p[i], 1e-9));
    upOf(w, 'c').forEach((v, i) => near(v, at.up[i], 1e-6));
    near(w.manager.handle('c').facing(), at.ry, 1e-9);
  }
  w.now = 13_000;
  w.frame();
  assert.deepEqual(root(w, 'c').position.toArray(), END.p, 'at the end, the stored end');
  near(w.manager.handle('c').facing(), END.ry);
  upOf(w, 'c').forEach((v, i) => near(v, END.up[i], 1e-9));
  assert.equal(w.settle(), 1, 'nothing asks for a frame once it is over');
});

test('two pages at different frame rates draw the same place at the same server moment', () => {
  const a = clocked(9_990);
  const b = clocked(9_990);
  for (const w of [a, b]) {
    w.manager.sync([display('c', 0, 0)]);
    w.manager.move('c', END.p, END.ry, { up: END.up, path: OVER });
  }
  // one page draws sixty frames a second, the other seven
  for (let t = 10_000; t <= 13_000; t += 1000 / 60) {
    a.now = t;
    a.frame();
    if (Math.floor(t / 143) !== Math.floor((t - 1000 / 60) / 143)) {
      b.now = t;
      b.frame();
      assert.deepEqual(root(b, 'c').position.toArray(), root(a, 'c').position.toArray(), `${t}`);
      assert.deepEqual(upOf(b, 'c'), upOf(a, 'c'));
    }
  }
});

test('a page that loads mid-way draws the figurine where it is now and plays the rest; one that loads after the end shows the end', () => {
  const mid = clocked(11_500);
  mid.manager.sync([display('c', 0, 0, { p: END.p, ry: END.ry, up: END.up, path: OVER })]);
  mid.frame();
  root(mid, 'c').position.toArray().forEach((v, i) => near(v, placeOnPath(OVER, 11_500).p[i], 1e-9));
  mid.now = 13_100;
  mid.frame();
  assert.deepEqual(root(mid, 'c').position.toArray(), END.p);

  const late = clocked(20_000);
  late.manager.sync([display('c', 0, 0, { p: END.p, ry: END.ry, up: END.up, path: OVER })]);
  assert.deepEqual(root(late, 'c').position.toArray(), END.p, 'at once, with no animation');
  upOf(late, 'c').forEach((v, i) => near(v, END.up[i], 1e-9));
  late.frame();
  assert.equal(late.settle(), 1);
});

test('an edit of the figurine mid-way does not stop its path; the same path again does not start it over', () => {
  const w = clocked(10_000);
  w.manager.sync([display('c', 0, 0)]);
  w.manager.move('c', END.p, END.ry, { up: END.up, path: OVER });
  w.now = 11_000;
  w.frame();
  w.manager.upsert(display('c', 0, 0, { p: END.p, ry: END.ry, up: END.up, path: structuredClone(OVER), name: 'Проклятие у стены' }));
  w.manager.move('c', END.p, END.ry, { up: END.up, path: structuredClone(OVER) });
  w.now = 11_500;
  w.frame();
  root(w, 'c').position.toArray().forEach((v, i) => near(v, placeOnPath(OVER, 11_500).p[i], 1e-9));
});

test('a move without a path after one is drawn at once, with no glide: the GM’s cancel puts it back', () => {
  const w = clocked(10_000);
  w.manager.sync([display('c', 0, 0)]);
  w.manager.move('c', END.p, END.ry, { up: END.up, path: OVER });
  w.now = 11_000;
  w.frame();
  w.manager.move('c', [0, 0, 0], 0, {});
  w.frame();
  assert.deepEqual(root(w, 'c').position.toArray(), [0, 0, 0], 'mid-way');
  w.now = 14_000;
  assert.equal(w.settle(), 1);
  w.manager.move('c', END.p, END.ry, { up: END.up, path: { ...OVER, t0: 14_000 } });
  w.now = 17_500;
  w.frame();
  assert.deepEqual(root(w, 'c').position.toArray(), END.p);
  w.manager.move('c', [0, 0, 0], 0, {});
  w.frame();
  assert.deepEqual(root(w, 'c').position.toArray(), [0, 0, 0], 'after the end');
  // a plain move after that one glides again
  w.manager.move('c', [1, 0, 0], 0, {});
  w.frame();
  assert.ok(root(w, 'c').position.x < 1);
});

test('no visible snap at the end: a facing the request turned and a slope stored as a floor are reached on the way', () => {
  const w = clocked(10_000);
  w.manager.sync([display('c', 0, 0)]);
  const slope = { t0: 10_000, dur: 2_000, segs: [{ kind: 'run', points: [[0, 0, 0], [0, 0, 4]], up: [0, 0.8, 0.6] }] };
  w.manager.move('c', [0, 0, 4], 2.5, { path: slope });
  w.now = 11_999;
  w.frame();
  const before = { up: upOf(w, 'c'), ry: w.manager.handle('c').facing() };
  w.now = 12_000;
  w.frame();
  upOf(w, 'c').forEach((v, i) => near(v, before.up[i], 1e-3));
  near(w.manager.handle('c').facing(), before.ry, 1e-2);
  assert.deepEqual(upOf(w, 'c'), [0, 1, 0]);
  near(w.manager.handle('c').facing(), 2.5);
});

test('with reduced motion a path shows its end at once', () => {
  const w = clocked(10_000, { device: { coarse: false, weak: false, reducedMotion: true } });
  w.manager.sync([display('c', 0, 0)]);
  w.manager.move('c', END.p, END.ry, { up: END.up, path: OVER });
  w.frame();
  assert.deepEqual(root(w, 'c').position.toArray(), END.p);
  assert.equal(w.settle(), 1);
});

test('a figurine off a floor on its path goes with the floor below it as it goes', () => {
  // the hall floor at 0; the level from 2 up is hidden; the ceiling at 3 hangs over the hall
  const groundBelow = (p) => new THREE.Vector3(p.x, 0, p.z);
  const w = clocked(10_000, { groundBelow });
  w.hiddenAbove = 2;
  w.manager.sync([display('c', 0, 0)]);
  w.manager.move('c', END.p, END.ry, { up: END.up, path: OVER });
  for (const t of [10_500, 12_000, 12_800]) {
    w.now = t;
    w.frame();
    assert.equal(root(w, 'c').visible, true, `${t}`);
  }
});

test('one that has fallen lies, low and dim, and stands up again', () => {
  const w = stage();
  const hp = (cur) => ({ hp: { cur, max: 10, temp: 0 } });
  w.manager.sync([display('a', 0, 0, { ...hp(3), down: undefined })]);
  w.frame();
  w.frame();
  const lean = () => root(w, 'a').getObjectByName('token-lean').rotation;
  const tall = w.manager.handle('a').height;
  assert.ok(Math.abs(lean().x) < 1 && Math.abs(lean().z) < 0.01);
  w.manager.upsert(display('a', 0, 0, { ...hp(0), down: true }));
  w.frame();
  near(Math.max(Math.abs(lean().x), Math.abs(lean().z)), Math.PI / 2, 0.01);
  assert.ok(w.manager.handle('a').height < tall, 'what floats over it comes down with it');
  w.manager.upsert(display('a', 0, 0, hp(3)));
  w.frame();
  assert.ok(Math.abs(lean().x) < 1 && Math.abs(lean().z) < 0.01);
  assert.equal(w.manager.handle('a').height, tall);
});

// ── Summoned figurines ───────────────────────────────────────────────────────

const bodyOf = (w, id) => root(w, id).getObjectByName('token-body');

test('a summoned figurine manifests on the server clock: nothing before its moment, rising and growing, whole after', () => {
  const w = clocked(9_700);
  w.manager.sync([display('ilya', 0, 0), display('osip', 1.5, 0, { summon: { by: 'ilya', since: 10_000 } })]);
  w.frame();
  w.frame();
  assert.equal(bodyOf(w, 'osip').visible, false, 'not before its moment');
  assert.equal(root(w, 'osip').getObjectByName('token-base').visible, false);
  w.now = 10_300;
  assert.equal(w.frame(), true);
  const body = bodyOf(w, 'osip');
  assert.equal(body.visible, true);
  assert.ok(body.scale.y < 1 && body.scale.y > 0.1, `scale ${body.scale.y}`);
  assert.ok(root(w, 'osip').getObjectByName('token-offset').position.y < 0, 'still climbing out of the floor');
  assert.equal(bodyOf(w, 'ilya').scale.y, 1, 'the caller is not touched');
  w.now = 11_500;
  w.frame();
  w.frame();
  assert.equal(bodyOf(w, 'osip').scale.y, 1);
  assert.equal(root(w, 'osip').getObjectByName('token-base').visible, true);
  assert.equal(w.settle(), 1, 'nothing asks for a frame once it is whole');
});

test('a page that comes after the manifestation sees the figurine whole at once', () => {
  const w = clocked(60_000);
  w.manager.sync([display('osip', 0, 0, { summon: { by: 'ilya', since: 10_000 } })]);
  w.frame();
  assert.equal(bodyOf(w, 'osip').scale.y, 1);
  assert.equal(bodyOf(w, 'osip').visible, true);
});

test('a summoned figurine taken off goes into its caller, then goes; one put by hand goes at once', () => {
  const w = clocked(20_000);
  w.manager.sync([
    display('ilya', 0, 0), display('osip', 3, 0, { summon: { by: 'ilya', since: 1_000 } }), display('rat', -3, 0),
  ]);
  w.settle();
  const rat = root(w, 'rat');
  w.manager.remove('rat');
  assert.equal(rat.parent, null);
  const osip = root(w, 'osip');
  w.manager.remove('osip');
  assert.equal(w.manager.handle('osip'), null, 'gone for everyone who asks');
  assert.equal(plates(w).length, 1, 'its plate goes at once');
  assert.ok(osip.parent, 'still drawn');
  w.now = 20_700;
  assert.equal(w.frame(), true);
  const pulled = osip.getObjectByName('token-offset').position.x;
  assert.ok(pulled < -0.5, `pulled towards the caller: ${pulled}`);
  assert.ok(osip.getObjectByName('token-body').scale.x < 0.6);
  w.now = 21_001;
  w.frame();
  assert.equal(osip.parent, null, 'let go once the return is over');
  assert.ok(w.settle() <= 2);
});

test('with reduced motion a summoned figurine neither manifests nor lingers', () => {
  const w = clocked(10_100, { device: { coarse: false, weak: false, reducedMotion: true } });
  w.manager.sync([display('osip', 0, 0, { summon: { by: 'ilya', since: 10_000 } })]);
  w.frame();
  assert.equal(bodyOf(w, 'osip').scale.y, 1);
  const osip = root(w, 'osip');
  w.manager.remove('osip');
  assert.equal(osip.parent, null);
});

test('from above the plate stands past the top of its figurine, not on it: a card leans back, a figure has its far rim', (t) => {
  const make = document.createElement;
  t.after(() => { document.createElement = make; });
  // a card is painted: a canvas that takes every call and draws nothing
  const pen = new Proxy({}, { get: (o, k) => o[k] ?? (k === 'measureText' ? () => ({ width: 10 }) : () => pen), set: (o, k, v) => { o[k] = v; return true; } });
  document.createElement = (tag) => Object.assign(make(tag), tag === 'canvas' ? { getContext: () => pen } : {});
  const w = stage();
  const look = { ...LOOK, kind: 'standee', standee: null };
  w.manager.upsert(display('card', 0, 0, { look }));
  w.manager.upsert(display('doll', 3, 0));
  w.settle();
  assert.equal(w.manager.isCard('card'), true);
  assert.equal(w.manager.isCard('doll'), false);
  const bottom = (name) => Number(/translate\([^,]+, ([-\d.]+)px/.exec(plateOf(w, name).style.transform)[1]);
  const topIs = (name) => {
    const box = new THREE.Box3().setFromObject(body(w, name));
    const ys = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) ys.push(screen(w.camera, x, y, z)[1]);
    return [Math.min(...ys), Math.max(...ys)];
  };
  for (const [y, z] of [[24, 4], [60, 12]]) {
    w.camera.position.set(0, y, z);
    w.camera.lookAt(0, 0, 0);
    w.camera.updateMatrixWorld();
    w.frame();
    w.scene.updateMatrixWorld(true);
    for (const name of ['card', 'doll']) {
      const [top, low] = topIs(name);
      assert.ok(bottom(name) < top + (low - top) * 0.25, `${name} from ${y}: the plate ends at ${bottom(name)}, the figurine is ${top}..${low}`);
    }
  }
});
