// The zone layer on the bench: the real table and store on a fake socket, the app context completed with what the layer
// reads (the scene, the camera, the switches, the device, the levels). The server clock of the bench is Date.now(), so a
// test moves the time by replacing Date.now for a moment.

import { dom, click, text } from '../ui/fake-html.mjs';
import { snapshot, tableBench } from '../ui/bench.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import * as THREE from 'three';
import { rawOf, viewV2 } from './view-kit.mjs';

const { createZoneLayer } = await import('./zones.ts');

beforeEach(() => dom.reset());

const W = 800;
const H = 600;
const LOOK = { body: 'flat', pattern: 'plain', fill: 0.5, edge: 0.8, motion: 'still' };
const BODY_KEYS = ['area', 'h', 'look', 'color'];

/** A zone as a player's page gets it; `o` may carry the members of the body (area, h, look as a partial, color). */
function zone(id, o = {}) {
  const rest = Object.fromEntries(Object.entries(o).filter(([k]) => !BODY_KEYS.includes(k)));
  return viewV2({
    view: 'public', rev: 1, id,
    body: { kind: 'zone', area: o.area ?? { shape: 'circle', r: 2 }, h: o.h ?? 2, look: { ...LOOK, ...(o.look ?? {}) }, color: o.color ?? '#ff6600' },
    name: 'Огонь', note: '', p: [0, 0, 0], ry: 0, s: 1, solid: false, walk: false, aura: null, wreck: null,
    rounds: null, by: '', since: Date.now() - 10_000, wear: 0, ...rest,
  });
}

/** The same object as the game master's page gets it. */
const gmView = (v, extra = {}) => viewV2({
  ...rawOf(v), view: 'gm', tpl: null, base: null, gmNotes: '', hidden: false, gone: false, hp: 0, hpMax: 0, tough: 0, shatter: false,
  ability: null, cast: null, ...extra,
});

/** A plain object with an aura. */
const thing = (id, extra = {}) => viewV2({
  ...rawOf(zone(id)), body: { kind: 'shape', shape: { parts: [] } }, name: 'Бочка',
  aura: { r: 1.5, h: 1, look: { ...LOOK, body: 'haze' }, color: '#33ccff' }, ...extra,
});

function setup({ role = 'player', name = 'Аня', device = {}, state = {}, pattern, built, pose } = {}) {
  const b = tableBench({ role, name });
  const ctx = b.app.ctx;
  const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 500);
  camera.position.set(0, 14, 14);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  b.hiddenAbove = Infinity;
  ctx.scene = new THREE.Scene();
  ctx.rig.camera = camera;
  ctx.device = { coarse: false, reducedMotion: false, weak: false, ...device };
  Object.assign(ctx.state, { labels: true, motion: true, quality: true, cutaway: true, ...state });
  ctx.shownAt = (y) => y < b.hiddenAbove;
  if (built) ctx.built = built;
  b.you = { role, name };
  b.selected = [];
  const o = { select: (id) => b.selected.push(id) };
  if (pattern) o.pattern = pattern;
  if (pose) o.pose = pose;
  b.layer = createZoneLayer(b.table, o);
  b.show = (objects) => {
    const s = snapshot({ you: b.you });
    s.table.env = { block: true, undo: null, redo: null, objects };
    b.connect(s);
    b.layer.sync();
    b.frame();
  };
  b.change = (d) => {
    b.delta(d);
    b.layer.sync();
    b.frame();
  };
  b.frame = (time = 0) => {
    const drew = b.layer.tick(1 / 60, time);
    b.layer.place(W, H);
    return drew;
  };
  b.group = () => ctx.scene.getObjectByName('zones');
  b.zone = (id) => ctx.scene.getObjectByName(`zone-${id}`);
  b.aura = (id) => ctx.scene.getObjectByName(`aura-${id}`);
  b.chips = () => b.hud.querySelectorAll('.obj-chip');
  b.chip = (id) => b.hud.querySelector(`.obj-chip[data-id="${id}"]`);
  return b;
}

const drawables = (root) => {
  const out = [];
  root.traverse((n) => {
    if (n.isMesh || n.isLine) out.push(n);
  });
  return out;
};
const parts = (group) => drawables(group).map((m) => m.name);
const part = (group, name) => group.getObjectByName(name);
const worldBox = (o) => {
  o.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(o);
};

/** Runs fn with the server clock moved by `ms`. */
function later(ms, fn) {
  const real = Date.now;
  Date.now = () => real() + ms;
  try {
    return fn();
  } finally {
    Date.now = real;
  }
}

test('the group zones sits under the scene root, and nothing of a zone casts a shadow or answers a ray', () => {
  const b = setup();
  b.show([zone('z1', { look: { body: 'haze' } })]);
  assert.equal(b.group().parent, b.app.ctx.scene);
  const meshes = drawables(b.group());
  assert.equal(meshes.length, 3);
  for (const m of meshes) {
    assert.equal(m.castShadow, false);
    assert.equal(m.receiveShadow, false);
    const hits = [];
    m.raycast(new THREE.Raycaster(new THREE.Vector3(0, 10, 0), new THREE.Vector3(0, -1, 0)), hits);
    assert.equal(hits.length, 0);
  }
});

test('the meshes of each body for every area shape: a dome over anything but a circle is a wall', () => {
  const areas = [
    { shape: 'circle', r: 2 },
    { shape: 'rect', len: 4, w: 2 },
    { shape: 'cone', len: 4, half: 0.5 },
    { shape: 'line', len: 6, w: 1 },
    { shape: 'poly', pts: [[0, 0], [3, 0], [3, 2], [1, 3], [0, 2]] },
  ];
  const want = {
    flat: ['zone-mark', 'zone-edge'],
    haze: ['zone-mark', 'zone-volume', 'zone-edge'],
    wall: ['zone-wall', 'zone-edge'],
  };
  for (const area of areas) {
    for (const body of ['flat', 'haze', 'wall', 'dome']) {
      const b = setup();
      b.show([zone('z', { area, look: { body } })]);
      const expected = body === 'dome' ? (area.shape === 'circle' ? ['zone-dome', 'zone-edge'] : want.wall) : want[body];
      assert.deepEqual(parts(b.zone('z')).sort(), [...expected].sort(), `${body} over ${area.shape}`);
      for (const m of drawables(b.zone('z'))) {
        assert.ok(m.geometry.getAttribute('position').count > 0, `${m.name} of ${body} over ${area.shape} has vertices`);
        assert.equal(m.material.depthWrite, false);
        assert.equal(m.material.transparent, true);
      }
    }
  }
});

test('a flat mark: 2 cm above p, the colour, opacity fill, a band with opacity edge, posed by p, ry and s', () => {
  const b = setup();
  b.show([zone('z1', { area: { shape: 'rect', len: 4, w: 1 }, p: [3, 1.5, -2], ry: Math.PI / 2, s: 1.5, color: '#00ff00' })]);
  const g = b.zone('z1');
  const mark = part(g, 'zone-mark');
  const edge = part(g, 'zone-edge');
  assert.ok(mark.material instanceof THREE.MeshBasicMaterial);
  assert.equal(mark.material.color.getHexString(), new THREE.Color('#00ff00').getHexString());
  assert.ok(Math.abs(mark.material.opacity - 0.5) < 1e-9);
  assert.ok(Math.abs(edge.material.opacity - 0.8) < 1e-9);
  assert.equal(mark.material.map, null);
  const box = worldBox(mark);
  assert.ok(Math.abs(box.max.y - 1.52) < 1e-6, `mark at ${box.max.y}`);
  // forward (+Z of the object) points along world +X at ry π/2; the length 4 scaled by 1.5
  assert.ok(Math.abs(box.max.x - box.min.x - 6) < 1e-6);
  assert.ok(Math.abs(box.max.z - box.min.z - 1.5) < 1e-6);
  assert.ok(Math.abs((box.max.x + box.min.x) / 2 - 3) < 1e-6);
  const band = worldBox(edge);
  // a band 6 cm wide centred on the outline
  assert.ok(Math.abs(band.max.x - box.max.x - 0.03) < 1e-3);
});

test('haze is the mark and a volume at half the fill, both sides drawn; wall and dome take the pattern', () => {
  const tex = new THREE.Texture();
  const b = setup({ pattern: () => tex });
  b.show([
    zone('h', { look: { body: 'haze', pattern: 'veil' }, h: 3 }),
    zone('w', { look: { body: 'wall', pattern: 'grid' }, area: { shape: 'rect', len: 2, w: 2 }, p: [10, 0, 0] }),
    zone('d', { look: { body: 'dome', pattern: 'hex' }, area: { shape: 'circle', r: 2.5 }, p: [-10, 0, 0] }),
  ]);
  const volume = part(b.zone('h'), 'zone-volume');
  assert.ok(Math.abs(volume.material.opacity - 0.25) < 1e-9);
  assert.equal(volume.material.side, THREE.DoubleSide);
  assert.ok(Math.abs(worldBox(volume).max.y - 3) < 1e-6);
  const wall = part(b.zone('w'), 'zone-wall');
  assert.ok(wall.material.map);
  assert.ok(Math.abs(wall.material.opacity - 0.5) < 1e-9);
  const dome = part(b.zone('d'), 'zone-dome');
  assert.ok(dome.material.map);
  assert.equal(dome.material.side, THREE.DoubleSide);
  assert.ok(Math.abs(worldBox(dome).max.y - 2.5) < 1e-3);
  // a patterned dome keeps a plain shell under its pattern, so it reads as a volume and not as its floor line alone
  const shell = part(b.zone('d'), 'zone-dome-shell');
  assert.equal(shell.material.map, null);
  assert.ok(Math.abs(shell.material.opacity - 0.5) < 1e-9);
  assert.ok(dome.material.opacity > shell.material.opacity);
});

test('a pattern is a clone of the texture, which is never disposed; plain asks for none', () => {
  const tex = new THREE.Texture();
  let disposed = 0;
  tex.addEventListener('dispose', () => disposed++);
  const asked = [];
  const b = setup({ pattern: (name) => (asked.push(name), tex) });
  b.show([zone('z1', { look: { pattern: 'sigil' } }), zone('z2', { look: { pattern: 'plain' }, p: [5, 0, 0] })]);
  assert.deepEqual(asked, ['sigil']);
  const map = part(b.zone('z1'), 'zone-mark').material.map;
  assert.ok(map);
  assert.notEqual(map, tex);
  assert.equal(map.source, tex.source);
  assert.equal(part(b.zone('z2'), 'zone-mark').material.map, null);
  let cloneDisposed = 0;
  map.addEventListener('dispose', () => cloneDisposed++);
  b.change({ gone: { objects: ['z1', 'z2'] } });
  b.layer.dispose();
  assert.equal(disposed, 0);
  assert.equal(cloneDisposed, 1);
});

test('without the option, with a function that throws or answers null, a zone is drawn without a map', () => {
  for (const pattern of [undefined, () => { throw new Error('no prims'); }, () => null]) {
    const b = setup({ pattern });
    assert.doesNotThrow(() => b.show([zone('z1', { look: { body: 'dome', pattern: 'runes', motion: 'spin' } })]));
    for (const m of drawables(b.zone('z1'))) assert.equal(m.material.map ?? null, null);
    assert.doesNotThrow(() => {
      for (let i = 0; i < 20; i++) b.frame(i * 50);
    });
  }
});

test('nothing before since; then a fade of 0.4 s; a zone that arrived long ago is whole at once', () => {
  const b = setup();
  const since = Date.now() + 60_000;
  b.show([zone('z1', { since })]);
  const g = b.zone('z1');
  assert.ok(!g || g.visible === false);
  assert.equal(b.chips().filter((c) => !c.hidden).length, 0);
  assert.equal(b.frame(), false);

  const mark = () => part(b.zone('z1'), 'zone-mark');
  later(60_200, () => {
    assert.equal(b.frame(), true);
    assert.equal(b.zone('z1').visible, true);
    const o = mark().material.opacity;
    assert.ok(o > 0.05 && o < 0.45, `half way in: ${o}`);
    assert.equal(b.chips().filter((c) => !c.hidden).length, 1);
  });
  later(61_000, () => {
    assert.equal(b.frame(), true);
    assert.ok(Math.abs(mark().material.opacity - 0.5) < 1e-9);
    assert.equal(b.frame(), false);
  });
});

test('a zone that went is taken off the scene with its chip, at once; one that comes back is drawn again', () => {
  const b = setup();
  b.show([zone('z1'), zone('z2', { p: [4, 0, 0], name: 'Лёд' })]);
  const geometries = drawables(b.zone('z1')).map((m) => m.geometry);
  let disposed = 0;
  for (const g of geometries) g.addEventListener('dispose', () => disposed++);
  assert.equal(b.chips().length, 2);
  b.change({ gone: { objects: ['z1'] } });
  assert.equal(b.zone('z1'), undefined);
  assert.equal(disposed, geometries.length);
  assert.deepEqual(b.chips().map((c) => c.dataset.id), ['z2']);
  assert.ok(b.zone('z2'));
  b.change({ objects: [zone('z1')] });
  assert.ok(b.zone('z1'));
  assert.equal(b.chips().length, 2);
});

test('a destroyed zone fades in 0.4 s and is then gone with its chip', () => {
  const b = setup();
  b.show([zone('z1')]);
  b.change({ objects: [zone('z1', { rev: 2, wreck: { at: Date.now() - 200, colors: [], pieces: [] } })] });
  const o = part(b.zone('z1'), 'zone-mark').material.opacity;
  assert.ok(o > 0.05 && o < 0.45, `half way out: ${o}`);
  assert.equal(b.frame(), true);
  later(1000, () => {
    b.frame();
    assert.ok(!b.zone('z1') || b.zone('z1').visible === false);
    assert.equal(b.chips().filter((c) => !c.hidden).length, 0);
    assert.equal(b.frame(), false);
  });
});

test('a hidden zone on the GM page: 40 %, a dashed outline', () => {
  const b = setup({ role: 'gm', name: 'Мастер' });
  b.show([gmView(zone('z1'), { hidden: true }), gmView(zone('z2', { p: [6, 0, 0] }))]);
  const hidden = b.zone('z1');
  const shown = b.zone('z2');
  assert.ok(Math.abs(part(hidden, 'zone-mark').material.opacity - 0.2) < 1e-9);
  assert.ok(Math.abs(part(hidden, 'zone-edge').material.opacity - 0.32) < 1e-9);
  assert.ok(Math.abs(part(shown, 'zone-mark').material.opacity - 0.5) < 1e-9);
  assert.equal(part(hidden, 'zone-edge').userData.dashed, true);
  assert.equal(part(shown, 'zone-edge').userData.dashed, false);
  // dashes leave gaps: fewer metres of band than the whole outline
  const length = (m) => m.geometry.getAttribute('position').count;
  assert.notEqual(length(part(hidden, 'zone-edge')), length(part(shown, 'zone-edge')));
  assert.equal(b.chip('z1').dataset.hidden, '');
});

test('chips: the name, the counter in rounds, a click selects; they hide with their level', () => {
  const b = setup();
  b.show([zone('z1'), zone('z2', { name: 'Туман', rounds: { left: 3, of: 5 }, p: [0, 4, 0] })]);
  assert.equal(text(b.chip('z1')), 'Огонь');
  assert.equal(text(b.chip('z2')), 'Туман · ещё 3 р.');
  assert.equal(b.chip('z1').hidden, false);
  assert.ok(b.chip('z1').style.getPropertyValue('transform').includes('translate('));
  click(b.chip('z1'));
  assert.deepEqual(b.selected, ['z1'], 'a zone that is not lasting is selected by its chip');
  assert.equal(b.chip('z1').getAttribute('tabindex'), null);

  b.hiddenAbove = 3;
  b.frame();
  assert.equal(b.zone('z2').visible, false);
  assert.equal(b.chip('z2').hidden, true);
  assert.equal(b.zone('z1').visible, true);
  assert.equal(b.chip('z1').hidden, false);

  b.change({ objects: [zone('z2', { rev: 2, name: 'Туман', rounds: { left: 1, of: 5 }, p: [0, 4, 0] })] });
  assert.equal(text(b.chip('z2')), 'Туман · последний раунд');
});

test('a lasting zone reads as every lasting effect: «Барьер ∞»; its chip opens the details, «Снять» only for the GM and its caster', () => {
  const dome = (extra = {}) => zone('z9', { name: 'Барьер', by: 'Аня', look: { body: 'dome' }, ...extra });
  const mine = setup({ name: 'Аня' });
  mine.show([dome()]);
  assert.equal(text(mine.chip('z9')), 'Барьер ∞');
  assert.ok(mine.chip('z9').title.includes('Длится: пока не снимут'));
  click(mine.chip('z9'));
  assert.deepEqual(mine.selected, [], 'a lasting zone opens its details instead');
  assert.ok(text(mine.chip('z9')).includes('От: Аня'));
  const drop = mine.chip('z9').querySelector('.obj-chip-drop');
  assert.ok(drop, 'the player whose cast left it may take it off');
  click(drop);
  assert.deepEqual(mine.socket.requests('object:set'), [{ op: { kind: 'remove', ids: ['z9'] } }]);

  const other = setup({ name: 'Катя' });
  other.show([dome()]);
  click(other.chip('z9'));
  assert.equal(other.chip('z9').querySelector('.obj-chip-drop'), null);

  const gm = setup({ role: 'gm', name: '' });
  gm.show([gmView(dome({ by: '' }), { cast: { id: 'c1', token: 't1', char: 'ilya' } })]);
  assert.equal(text(gm.chip('z9')), 'Барьер ∞');
  click(gm.chip('z9'));
  assert.ok(gm.chip('z9').querySelector('.obj-chip-drop'));
});

test('with «Подписи» off a chip is a dot of 14 px in the zone colour with the name as its title, and still selects', () => {
  const b = setup({ state: { labels: false } });
  b.show([zone('z1', { color: '#123456', rounds: { left: 2, of: 2 } })]);
  const chip = b.chip('z1');
  assert.ok(chip.hasAttribute('data-dot'));
  assert.equal(text(chip), '');
  assert.ok(chip.title.startsWith('Огонь · ещё 2 р.'));
  assert.equal(chip.style.getPropertyValue('width'), '14px');
  assert.equal(chip.style.getPropertyValue('background'), '#123456');
  assert.equal(chip.hidden, false);

  b.app.ctx.state.labels = true;
  assert.equal(b.frame(), true);
  assert.ok(!chip.hasAttribute('data-dot'));
  assert.equal(text(chip), 'Огонь · ещё 2 р.');
});

test('while a tool mode is on the chips let the pointer through', () => {
  const b = setup();
  const listeners = [];
  let mode = null;
  b.app.ctx.input.onMode = (fn) => (listeners.push(fn), () => {});
  b.app.ctx.input.mode = () => mode;
  b.layer.dispose();
  b.layer = createZoneLayer(b.table, { select: (id) => b.selected.push(id) });
  b.show([zone('z1')]);
  assert.equal(b.chip('z1').style.getPropertyValue('pointer-events'), 'auto');
  mode = 'ruler';
  for (const fn of listeners) fn('ruler');
  assert.equal(b.chip('z1').style.getPropertyValue('pointer-events'), 'none');
  mode = null;
  for (const fn of listeners) fn(null);
  assert.equal(b.chip('z1').style.getPropertyValue('pointer-events'), 'auto');
});

test('on a weak device with «Качество» off the flat zones of a level are two meshes, without a pattern; a volume is drawn on its own', () => {
  const built = { levels: [{ def: { id: 'ground', y: 0 }, group: new THREE.Group() }, { def: { id: 'roof', y: 3 }, group: new THREE.Group() }], origin: new THREE.Vector3() };
  const tex = new THREE.Texture();
  const b = setup({ device: { weak: true }, state: { quality: false }, pattern: () => tex, built });
  b.show([
    zone('a', { look: { body: 'flat', pattern: 'grid', motion: 'spin' } }),
    zone('b', { look: { body: 'haze', pattern: 'veil' }, p: [5, 0, 0] }),
    zone('c', { look: { body: 'wall' }, area: { shape: 'cone', len: 3, half: 0.6 }, p: [-5, 0.5, 0] }),
    zone('d', { look: { body: 'dome' }, p: [0, 3.2, 0] }),
    thing('t1', { p: [0, 0, 6] }),
  ]);
  const merged = ['zones-level-0', 'zones-level-1'].map((n) => b.group().getObjectByName(n)).filter(Boolean);
  const meshes = merged.flatMap((g) => drawables(g));
  assert.equal(meshes.length, 2, 'the one flat zone, on the ground level');
  assert.equal(meshes.filter((m) => m.isLineSegments).length, 1);
  for (const m of meshes) {
    assert.equal(m.material.map ?? null, null);
    assert.equal(m.material.vertexColors, true);
    assert.equal(m.castShadow, false);
  }
  assert.equal(b.zone('a'), undefined);
  // the dome, the wall and the haze stand up from the floor: each whole, its floor mark with it (the barrier's bug)
  for (const id of ['b', 'c', 'd']) assert.ok(b.zone(id), id);
  assert.ok(part(b.zone('d'), 'zone-dome'));
  assert.ok(part(b.zone('d'), 'zone-edge'));
  assert.equal(b.chips().length, 4);
  // no motion asks for a frame
  let drawn = 0;
  for (let i = 0; i < 60; i++) if (b.frame((i * 1000) / 60)) drawn++;
  assert.equal(drawn, 0);
  // the upper level hides as a whole
  b.hiddenAbove = 2;
  b.frame();
  const shown = drawables(b.group()).filter((m) => {
    for (let n = m; n; n = n.parent) if (!n.visible) return false;
    return true;
  });
  assert.equal(shown.some((m) => m.name === 'zone-dome'), false, 'the dome on the upper level hides with it');

  b.app.ctx.state.quality = true;
  assert.equal(b.frame(), true);
  assert.deepEqual(parts(b.zone('b')).sort(), ['zone-edge', 'zone-mark', 'zone-volume']);
  assert.ok(part(b.zone('b'), 'zone-mark').material.map);
  assert.equal(b.group().getObjectByName('zones-fill'), undefined);

  b.app.ctx.state.quality = false;
  assert.equal(b.frame(), true);
  assert.ok(b.zone('b'));
  assert.equal(b.zone('a'), undefined);
});

test('an aura follows its object, hides with it, and goes with a wreck', () => {
  const b = setup();
  b.show([thing('t1', { p: [2, 0, 1] })]);
  const aura = b.aura('t1');
  assert.ok(aura);
  assert.deepEqual(parts(aura).sort(), ['zone-edge', 'zone-mark', 'zone-volume']);
  assert.deepEqual(aura.position.toArray(), [2, 0, 1]);
  const box = worldBox(part(aura, 'zone-mark'));
  assert.ok(Math.abs(box.max.x - box.min.x - 3) < 0.01);
  assert.equal(b.chips().length, 0);

  b.change({ objects: [thing('t1', { rev: 2, p: [5, 0, -3], ry: 1 })] });
  assert.deepEqual(b.aura('t1').position.toArray(), [5, 0, -3]);
  assert.equal(b.aura('t1').rotation.y, 1);

  b.hiddenAbove = -1;
  b.frame();
  assert.equal(b.aura('t1').visible, false);
  b.hiddenAbove = Infinity;

  b.change({ objects: [thing('t1', { rev: 3, p: [5, 0, -3], wreck: { at: Date.now(), colors: [], pieces: [] } })] });
  assert.equal(b.aura('t1'), undefined);
});

test('an aura takes the pose the object layer draws, so it glides with its object', () => {
  const glide = { at: null };
  const b = setup({ pose: () => glide.at });
  b.show([thing('t1', { p: [2, 0, 1] })]);
  assert.deepEqual(b.aura('t1').position.toArray(), [2, 0, 1]);

  b.change({ objects: [thing('t1', { rev: 2, p: [6, 0, 1] })] });
  glide.at = { p: [3, 0, 1], ry: 0.5 };
  assert.equal(b.frame(), true);
  assert.deepEqual(b.aura('t1').position.toArray(), [3, 0, 1]);
  assert.equal(b.aura('t1').rotation.y, 0.5);
  assert.equal(b.frame(), false);

  glide.at = { p: [6, 0, 1], ry: 0 };
  assert.equal(b.frame(), true);
  assert.deepEqual(b.aura('t1').position.toArray(), [6, 0, 1]);

  glide.at = null;
  assert.equal(b.frame(), false);
  assert.deepEqual(b.aura('t1').position.toArray(), [6, 0, 1]);
});

test('a hidden object on the GM page has its aura at 40 %; a gone piece has none', () => {
  const b = setup({ role: 'gm', name: 'Мастер' });
  b.show([gmView(thing('t1'), { hidden: true }), gmView(thing('t2', { p: [4, 0, 0] }), { gone: true })]);
  assert.ok(Math.abs(part(b.aura('t1'), 'zone-mark').material.opacity - 0.2) < 1e-9);
  assert.equal(b.aura('t2'), undefined);
});

test('tick asks for a redraw at most ten times a second while «Анимация» is on, and never otherwise', () => {
  const run = (o) => {
    const b = setup(o);
    b.show([zone('z1', { look: { motion: 'spin', pattern: 'runes' } }), zone('z2', { look: { motion: 'pulse' }, p: [5, 0, 0] })]);
    let drawn = 0;
    for (let i = 0; i < 60; i++) if (b.frame((i * 1000) / 60)) drawn++;
    return { b, drawn };
  };
  const tex = new THREE.Texture();
  const on = run({ pattern: () => tex });
  assert.ok(on.drawn > 0 && on.drawn <= 10, `${on.drawn} redraws`);
  assert.equal(run({ state: { motion: false }, pattern: () => tex }).drawn, 0);
  assert.equal(run({ device: { reducedMotion: true }, pattern: () => tex }).drawn, 0);
  assert.equal(run({ device: { weak: true }, state: { quality: false }, pattern: () => tex }).drawn, 0);
  // a weak device with «Качество» on still moves
  assert.ok(run({ device: { weak: true }, pattern: () => tex }).drawn > 0);
  // out of view: nothing to move
  const b = setup({ pattern: () => tex });
  b.hiddenAbove = -1;
  b.show([zone('z1', { look: { motion: 'spin', pattern: 'runes' } })]);
  let drawn = 0;
  for (let i = 0; i < 60; i++) if (b.frame((i * 1000) / 60)) drawn++;
  assert.equal(drawn, 0);
});

test('the three motions: spin turns the map, drift scrolls it, pulse changes the opacity by up to a fifth', () => {
  const tex = new THREE.Texture();
  const b = setup({ pattern: () => tex });
  b.show([
    zone('s', { look: { motion: 'spin', pattern: 'runes' } }),
    zone('d', { look: { motion: 'drift', pattern: 'flames' }, p: [5, 0, 0] }),
    zone('p', { look: { motion: 'pulse' }, p: [-5, 0, 0] }),
  ]);
  const map = (id) => part(b.zone(id), 'zone-mark').material.map;
  b.frame(1000);
  const turn = map('s').rotation;
  const offset = map('d').offset.clone();
  const opacities = [];
  for (let t = 1100; t <= 2000; t += 100) {
    b.frame(t);
    opacities.push(part(b.zone('p'), 'zone-mark').material.opacity);
  }
  // 0.05 turns a second over 1 s
  assert.ok(Math.abs(map('s').rotation - turn - 0.1 * Math.PI) < 1e-6, `${map('s').rotation - turn}`);
  assert.ok(offset.distanceTo(map('d').offset) > 0);
  assert.ok(Math.min(...opacities) >= 0.4 - 1e-9 && Math.max(...opacities) <= 0.5 + 1e-9);
  assert.ok(Math.max(...opacities) - Math.min(...opacities) > 0.01);
});

test('dispose takes the group and every chip away', () => {
  const b = setup();
  b.show([zone('z1'), thing('t1', { p: [3, 0, 0] })]);
  b.layer.dispose();
  assert.equal(b.group(), undefined);
  assert.equal(b.chips().length, 0);
  assert.doesNotThrow(() => b.layer.sync());
});
