// Placing an object on the real arbiter core, with a flat floor instead of a scene: the requests it sends, «Скрытно»,
// Q and E, Shift, Escape, and the press and pull that sizes a zone.

import { dom } from '../../table/ui/fake-html.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import * as THREE from 'three';
import { createInputCore } from '../../input-core.ts';

const { objectsHidden, placeHint, placeObject, refusalText, setObjectsHidden } = await import('./place.ts');
const { sizedArea, sizable } = await import('./zone-place.ts');

const ptr = (x, y, over = {}) => ({ id: 1, x, y, button: 0, buttons: 1, mouse: true, alt: false, shift: false, ctrl: false, t: 0, ...over });
const key = (code, over = {}) => ({ code, key: code, shift: false, repeat: false, ...over });

const CRATE = { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#a07a4a' }] } };
const LOOK = { body: 'flat', pattern: 'sigil', fill: 0.25, edge: 0.9, motion: 'spin' };
const CIRCLE = { kind: 'zone', area: { shape: 'circle', r: 1.5 }, h: 0, look: LOOK, color: '#c03030' };
const RECT = { kind: 'zone', area: { shape: 'rect', len: 4, w: 0.3 }, h: 3, look: { ...LOOK, body: 'wall' }, color: '#3060c0' };

/** A table whose floor is the plane y = 0 for x < 100 and nothing beyond; a screen point is a world point [x, 0, y]. */
function stage(o = {}) {
  const input = createInputCore();
  const hud = document.createElement('div');
  document.body.appendChild(hud);
  const app = { frames: [], hints: [], ghosts: [], sent: [], toasts: [], answer: o.answer ?? null, ids: 0 };
  const ctx = {
    input,
    scene: new THREE.Scene(),
    ui: { hud, labelLayer: hud, flashHint: (t) => app.hints.push(t) },
    markDirty() {}, markShadows() {}, redraw() {},
    pickGround: (x, y) => (x < 100 ? new THREE.Vector3(x, 0, y) : null),
    addFrame(hooks) {
      app.frames.push(hooks);
      return () => (app.frames = app.frames.filter((h) => h !== hooks));
    },
  };
  const store = {
    objects: () => o.objects ?? [],
    async objectSet(op) {
      app.sent.push(op);
      return app.answer ?? { ok: true, ids: [`o${++app.ids}`] };
    },
  };
  const layer = {
    ghost(body) {
      const object = new THREE.Group();
      const g = { body, object, disposed: false };
      app.ghosts.push(g);
      return { object, dispose: () => (g.disposed = true) };
    },
  };
  const table = { ctx, store, toast: (t) => app.toasts.push(t) };
  const click = (x, y, over = {}) => {
    input.down(ptr(x, y, over));
    input.up(ptr(x, y, { ...over, buttons: 0, t: 10 }));
  };
  const pull = (from, to, over = {}) => {
    input.down(ptr(from[0], from[1], over));
    input.move(ptr(to[0], to[1], over));
    input.frame();
    input.up(ptr(to[0], to[1], { ...over, buttons: 0, t: 10 }));
  };
  const hover = (x, y) => {
    input.move(ptr(x, y, { buttons: 0 }));
    input.frame();
    for (const h of app.frames) h.tick?.(0.016, 0);
  };
  return { input, app, ctx, hud, table, layer, click, pull, hover };
}

const added = (app) => app.sent.filter((op) => op.kind === 'add').map((op) => op.items[0]);
const live = (app) => app.ghosts.filter((g) => !g.disposed);

beforeEach(() => dom.reset());

test('an item is sent with its copied body and sheet, `tpl` set, where the click was', async () => {
  const s = stage();
  const init = { body: CRATE, tpl: 'crate', name: 'Ящик', note: 'Деревянный', hpMax: 15, hp: 15, tough: 2, solid: true, walk: false };
  const done = placeObject(s.table, s.layer, init);
  assert.equal(s.input.mode(), 'place-object');
  s.click(2, 3);
  assert.equal(await done, 'o1');
  assert.deepEqual(added(s.app), [{ ...init, p: [2, 0, 3], ry: 0, hidden: false }]);
  assert.equal(s.input.mode(), null);
  assert.deepEqual(s.app.toasts, ['Поставлено: Ящик']);
});

test('the instruction names the object and the keys; a zone that can be sized says how', () => {
  const s = stage();
  void placeObject(s.table, s.layer, { body: CRATE, name: 'Ящик' });
  assert.equal(s.app.hints[0], 'Ящик: щёлкните, куда поставить · Q и E — повернуть · Shift — ещё · Esc — отмена');
  assert.equal(placeHint('Лёд', true), 'Щёлкните центр зоны и потяните, чтобы задать размер · Esc — отмена');
});

test('«Скрытно» ticked on the device hides what is placed', async () => {
  setObjectsHidden(true);
  const s = stage();
  const done = placeObject(s.table, s.layer, { body: CRATE, name: 'Ящик' });
  s.click(1, 1);
  await done;
  assert.equal(added(s.app)[0].hidden, true);
});

test('a copy of a hidden object is sent hidden with the tick off on the device', async () => {
  setObjectsHidden(false);
  const s = stage();
  const done = placeObject(s.table, s.layer, { body: CRATE, name: 'Ящик', hidden: true });
  assert.equal(s.hud.querySelector('.objplace-hidden input').checked, true);
  s.click(1, 1);
  await done;
  assert.equal(added(s.app)[0].hidden, true);
  assert.equal(objectsHidden(), false, 'the device keeps its choice');
});

test('a copy of a hidden object is sent visible only after he unticked «Скрытно» for that placing', async () => {
  setObjectsHidden(false);
  const s = stage();
  const done = placeObject(s.table, s.layer, { body: CRATE, name: 'Ящик', hidden: true });
  const box = s.hud.querySelector('.objplace-hidden input');
  box.checked = false;
  box.dispatchEvent(new Event('change', { bubbles: true }));
  s.click(1, 1);
  await done;
  assert.equal(added(s.app)[0].hidden, false);
  assert.equal(objectsHidden(), false);
  // the next copy of the same hidden object starts hidden again
  const again = placeObject(s.table, s.layer, { body: CRATE, name: 'Ящик', hidden: true });
  s.click(2, 2);
  await again;
  assert.equal(added(s.app)[1].hidden, true);
});

test('an item whose file says hidden ticks «Скрытно» by itself, whatever the device remembers', async () => {
  setObjectsHidden(false);
  const s = stage();
  const done = placeObject(s.table, s.layer, { body: CIRCLE, tpl: 'trap-sigil', name: 'Печать-ловушка', hidden: true });
  s.click(4, 4);
  await done;
  assert.equal(added(s.app)[0].hidden, true);
});

test('unticking «Скрытно» while placing an ordinary item is remembered on the device', () => {
  setObjectsHidden(true);
  const s = stage();
  void placeObject(s.table, s.layer, { body: CRATE, name: 'Ящик' });
  const box = s.hud.querySelector('.objplace-hidden input');
  box.checked = false;
  box.dispatchEvent(new Event('change', { bubbles: true }));
  assert.equal(objectsHidden(), false);
});

test('Shift+click places another and keeps the mode; the last id placed is the answer', async () => {
  const s = stage();
  const done = placeObject(s.table, s.layer, { body: CRATE, name: 'Ящик' });
  s.click(1, 1, { shift: true });
  s.click(2, 2, { shift: true });
  assert.equal(s.input.mode(), 'place-object');
  s.click(3, 3);
  assert.equal(await done, 'o3');
  assert.deepEqual(added(s.app).map((i) => i.p), [[1, 0, 1], [2, 0, 2], [3, 0, 3]]);
});

test('Q and E turn the ghost by 45°, with Shift by 15°, and the object is sent turned', async () => {
  const s = stage();
  const done = placeObject(s.table, s.layer, { body: CRATE, name: 'Ящик' });
  const ghost = live(s.app)[0];
  assert.equal(s.input.key(key('KeyQ')), true);
  assert.ok(Math.abs(ghost.object.rotation.y - Math.PI / 4) < 1e-3);
  s.input.key(key('KeyE', { shift: true }));
  assert.ok(Math.abs(ghost.object.rotation.y - Math.PI / 6) < 1e-3);
  s.click(1, 1);
  await done;
  assert.equal(added(s.app)[0].ry, Math.round((Math.PI / 6) * 1000) / 1000);
});

test('the ghost follows the pointer on the ground and hides where there is none', () => {
  const s = stage();
  void placeObject(s.table, s.layer, { body: CRATE, name: 'Ящик' });
  const ghost = live(s.app)[0];
  assert.equal(ghost.object.parent, s.ctx.scene);
  s.hover(5, 6);
  assert.deepEqual(ghost.object.position.toArray(), [5, 0, 6]);
  assert.equal(ghost.object.visible, true);
  s.hover(150, 6);
  assert.equal(ghost.object.visible, false);
});

test('a click where there is no ground places nothing and says so', () => {
  const s = stage();
  void placeObject(s.table, s.layer, { body: CRATE, name: 'Ящик' });
  s.click(150, 0);
  assert.equal(s.app.sent.length, 0);
  assert.equal(s.app.hints.at(-1), 'Сюда объект не поставить — выберите ровное место');
  assert.equal(s.input.mode(), 'place-object');
});

test('Escape leaves nothing behind: no request, no ghost, no bar, no hint; the answer is null', async () => {
  const s = stage();
  const chip = document.createElement('div');
  chip.className = 'hint-chip show';
  s.hud.appendChild(chip);
  s.ctx.ui.flashHint = (t) => {
    chip.textContent = t;
    chip.classList.add('show');
  };
  const done = placeObject(s.table, s.layer, { body: CRATE, name: 'Ящик' });
  assert.ok(s.hud.querySelector('.objplace-bar'));
  assert.equal(s.input.key(key('Escape')), true);
  assert.equal(await done, null);
  assert.equal(s.input.mode(), null);
  assert.equal(s.app.sent.length, 0);
  assert.equal(live(s.app).length, 0);
  assert.equal(s.ctx.scene.children.length, 0);
  assert.equal(s.hud.querySelector('.objplace-bar'), null);
  assert.equal(chip.classList.contains('show'), false);
  assert.equal(s.app.frames.length, 0);
});

test('a press and a pull size a circle by its radius', async () => {
  const s = stage();
  const done = placeObject(s.table, s.layer, { body: CIRCLE, name: 'Лёд' });
  s.pull([2, 2], [8, 10]);
  await done;
  const item = added(s.app)[0];
  assert.deepEqual(item.p, [2, 0, 2]);
  assert.deepEqual(item.body.area, { shape: 'circle', r: 10 });
  assert.equal(live(s.app).length, 0);
});

test('a press and a pull size a rectangle by its length and width', async () => {
  const s = stage();
  const done = placeObject(s.table, s.layer, { body: RECT, name: 'Барьер' });
  s.pull([0, 0], [3, 8]);
  await done;
  assert.deepEqual(added(s.app)[0].body.area, { shape: 'rect', len: 16, w: 6 });
});

test('a plain click places a zone at the size of its item', async () => {
  const s = stage();
  const done = placeObject(s.table, s.layer, { body: CIRCLE, name: 'Лёд' });
  s.click(3, 3);
  await done;
  assert.deepEqual(added(s.app)[0].body.area, { shape: 'circle', r: 1.5 });
});

test('the ghost of a zone takes the size it is pulled to', () => {
  const s = stage();
  void placeObject(s.table, s.layer, { body: CIRCLE, name: 'Лёд' });
  s.input.down(ptr(0, 0));
  s.input.move(ptr(0, 9));
  s.input.frame();
  assert.deepEqual(live(s.app).map((g) => g.body.area), [{ shape: 'circle', r: 9 }]);
});

test('sizing follows the turn of the zone and stays inside the limits', () => {
  assert.equal(sizable({ shape: 'circle', r: 1 }), true);
  assert.equal(sizable({ shape: 'cone', len: 3, half: 0.5 }), false);
  // turned by 90°, the front lies along +X
  assert.deepEqual(sizedArea({ shape: 'rect', len: 1, w: 1 }, [0, 0, 0], [3, 0, 1], Math.PI / 2), { shape: 'rect', len: 6, w: 2 });
  assert.deepEqual(sizedArea({ shape: 'circle', r: 1 }, [0, 0, 0], [500, 0, 0], 0), { shape: 'circle', r: 60 });
  assert.deepEqual(sizedArea({ shape: 'circle', r: 1 }, [0, 0, 0], [0, 0, 0], 0), { shape: 'circle', r: 0.1 });
});

test('a refusal names the cap that was reached', () => {
  const store = (n) => ({ objects: () => Array.from({ length: n }, (_, i) => ({ id: `x${i}` })) });
  const limit = { ok: false, code: 'limit' };
  assert.equal(refusalText(limit, store(300), [{ body: CRATE }]), 'Предел объектов на сцене: 300');
  assert.equal(refusalText(limit, store(10), [{ body: CIRCLE }]), 'Предел зон на сцене: 60');
  const model = { kind: 'shape', shape: { kind: 'model', asset: 'a', yaw: 0, height: 2, color: '#888888' } };
  assert.equal(refusalText(limit, store(10), [{ body: model }]), 'Предел моделей на сцене: 12');
  assert.equal(refusalText({ ok: false, code: 'not-found' }), 'Этого объекта уже нет');
  assert.match(refusalText({ ok: false, code: 'timeout' }), /^Не получилось: /);
});

test('a refused placing is told and nothing is answered', async () => {
  const s = stage({ answer: { ok: false, code: 'limit' }, objects: [] });
  const done = placeObject(s.table, s.layer, { body: CIRCLE, name: 'Лёд' });
  s.click(1, 1);
  assert.equal(await done, null);
  assert.deepEqual(s.app.toasts, ['Предел зон на сцене: 60']);
});

test('a body that has no ghost is not placed', async () => {
  const s = stage();
  assert.equal(await placeObject(s.table, s.layer, { body: { kind: 'piece' }, name: 'Шкаф' }), null);
  assert.equal(s.input.mode(), null);
});
