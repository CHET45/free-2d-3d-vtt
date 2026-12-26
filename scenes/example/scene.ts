import * as THREE from 'three';
import { defineScene, metricPlane, mulberry32, plaque, range, room, stairs, type SceneBuilder, type SceneDef } from '../../engine';
import { t } from '../../shared/i18n.ts';
import './words-en.ts';

/**
 * Example scene: a roadside tavern with a gallery, a fireplace, a trapdoor and the yard outside.
 * It shows every engine feature; copy what you need into your own scene.
 *
 * Local coordinates, metres: x runs left → right along the front, z from the back wall (z = 0)
 * to the front wall with the door (z = 10), y is up, the floor top is y = 0.
 *
 * Fog of war: everything built with a kit blocks sight (the walls, the gallery deck, the stairs, the crates, the
 * fireplace, the roof, the ceiling, the ground, the trees); the railing, the bottle shelves, the bar stools and the fence let the view
 * through with `kit.sighted(() => …, false)`. The objects (bar, tables, chest, well) hide by their states, not by their
 * triangles. Where the GM makes it dark, the fireplace and the candles light what is round them (`b.lamp`).
 * The fireplace and the pond are heard near them (`b.sound`).
 */

export const W = 14;
export const D = 10;
export const H = 6;
export const GALLERY_Y = 3.2;
export const GALLERY_D = 3.5;
export const DOOR = { x: 10, width: 1.6, height: 2.4 };
export const FIREPLACE = { x: 7, z: 0.8 };
export const TRAPDOOR = { x: 3.2, z: 8.4, size: 1 };
export const STAIRS = { x0: 12.4, x1: 13.8, zTop: GALLERY_D, zBottom: 9 };

function building(b: SceneBuilder) {
  const { m } = b;
  const tavern = room(b, {
    outline: [[0, 0], [W, 0], [W, D], [0, D]],
    height: H,
    cut: 1.2,
    // Wall i runs from outline[i] to outline[i + 1]: 0 back, 1 right, 2 front, 3 left
    openings: [
      { wall: 2, at: W - DOOR.x, width: DOOR.width, height: DOOR.height },
      { wall: 2, at: W - 4, width: 1.2, height: 2.1, sill: 0.9 },
      { wall: 3, at: D - 2, width: 1.2, height: 2.1, sill: 0.9 },
      { wall: 1, at: 1.8, width: 1.2, height: 2.1, sill: 0.9 },
    ],
    outer: m.siding,
    inner: m.plaster,
    trim: m.darkWood,
    floor: m.floor,
  });

  // Gable roof: two slopes and the triangular ends, shown only with the cutaway off
  const rise = 2.4;
  const run = D / 2 + 0.6;
  const a = Math.atan2(rise, D / 2);
  const ridge = H + rise;
  const slope = run / Math.cos(a);
  const gable = new THREE.ExtrudeGeometry(
    new THREE.Shape([new THREE.Vector2(0, H), new THREE.Vector2(D, H), new THREE.Vector2(D / 2, ridge)]),
    { depth: 0.25, bevelEnabled: false },
  ).rotateY(-Math.PI / 2);
  b.roof.box(W + 1.2, 0.18, slope, m.roof, W / 2, ridge - (run / 2) * Math.tan(a), D / 2 + run / 2, 0, a);
  b.roof.box(W + 1.2, 0.18, slope, m.roof, W / 2, ridge - (run / 2) * Math.tan(a), D / 2 - run / 2, 0, -a);
  b.roof.add(gable, m.siding, 0, 0, 0);
  b.roof.add(gable, m.siding, W + 0.25, 0, 0);
  gable.dispose();
  b.roof.span(-0.3, ridge - 0.05, D / 2 - 0.15, W + 0.3, ridge + 0.15, D / 2 + 0.15, m.darkWood);

  // Plank ceiling under the roof, seen only from below: b.ceiling fades it in while the camera looks up under it.
  // Its edges and the beam ends sit inside the plaster; tops and bottoms stand clear of the cornice and the wall top,
  // and every beam top is buried in the boards, so no two faces lie flush
  const ceiling = b.ceiling('gallery');
  ceiling.span(0.01, H - 0.14, 0.01, W - 0.01, H - 0.03, D - 0.01, m.deck);
  for (const x of [1.9, 4.5, 9.5, 12.1]) ceiling.span(x - 0.11, H - 0.38, 0.005, x + 0.11, H - 0.11, D - 0.005, m.beam);
  ceiling.span(0.005, H - 0.34, D / 2 - 0.09, W - 0.005, H - 0.125, D / 2 + 0.09, m.beam);

  // Sign over the door: hung on the front wall, so it hides with the wall in the cutaway
  const sign = new THREE.CanvasTexture(plaque(t('«Сонный барсук»')));
  sign.colorSpace = THREE.SRGBColorSpace;
  const board = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 0.06), [
    m.darkWood, m.darkWood, m.darkWood, m.darkWood,
    new THREE.MeshStandardMaterial({ map: sign, roughness: 0.8 }), m.darkWood,
  ]);
  board.position.set(DOOR.x, 3.0, D + 0.32);
  board.castShadow = true;
  tavern.walls[2].add(board);
}

function gallery(b: SceneBuilder) {
  const { m } = b;
  const up = b.kit('gallery');
  const low = b.kit();
  // The deck is the floor between the levels: it blocks sight both ways, as do the posts and the beam under it
  up.span(0, GALLERY_Y - 0.2, 0, W, GALLERY_Y, GALLERY_D, m.deck);
  // Posts and beam under the edge (they stand on the ground floor)
  for (const x of [2.2, 6.2, 10.2]) low.span(x - 0.12, 0, GALLERY_D - 0.24, x + 0.12, GALLERY_Y - 0.2, GALLERY_D, m.darkWood);
  low.span(0, GALLERY_Y - 0.45, GALLERY_D - 0.22, W, GALLERY_Y - 0.2, GALLERY_D, m.beam);
  // Railing, open where the stairs arrive: one sees between its bars and over it
  up.sighted(() => {
    for (let x = 0.15; x < STAIRS.x0; x += 0.6) up.span(x - 0.03, GALLERY_Y, GALLERY_D - 0.08, x + 0.03, GALLERY_Y + 0.95, GALLERY_D - 0.02, m.darkWood);
    up.span(0, GALLERY_Y + 0.95, GALLERY_D - 0.12, STAIRS.x0, GALLERY_Y + 1.02, GALLERY_D, m.darkWood);
  }, false);
  // Crates and a chest up there. The chest is an object: the table can move, damage or hide it
  up.block(0.8, 0.8, 0.8, m.lightWood, 1.2, GALLERY_Y, 0.8, 0.1);
  up.block(0.6, 0.6, 0.6, m.lightWood, 1.3, GALLERY_Y + 0.8, 0.85, -0.3);
  b.object({ id: 'chest', name: t('Сундук'), note: t('Тёмный деревянный сундук, по крышке идёт медная полоса.'), level: 'gallery' }, (k) => {
    k.block(1.0, 0.55, 0.6, m.darkWood, 4.0, GALLERY_Y, 0.6);
    k.span(3.5, GALLERY_Y + 0.55, 0.28, 4.5, GALLERY_Y + 0.62, 0.92, m.brass);
  });
  // Two beds
  for (const x of [8.2, 10.6]) {
    up.block(1.0, 0.45, 2.0, m.darkWood, x, GALLERY_Y, 1.1);
    up.block(0.9, 0.12, 1.9, m.cloth, x, GALLERY_Y + 0.45, 1.1);
  }

  // Stairs along the right wall, climbing towards the back; they block sight like any solid flight
  const mid = (STAIRS.x0 + STAIRS.x1) / 2;
  stairs(b, { from: [mid, STAIRS.zBottom], to: [mid, STAIRS.zTop], width: STAIRS.x1 - STAIRS.x0, y1: GALLERY_Y, steps: 16, material: m.darkWood });
  low.span(STAIRS.x0 - 0.06, 0, STAIRS.zTop, STAIRS.x0, 1.0, STAIRS.zBottom, m.beam);
}

function furniture(b: SceneBuilder) {
  const { m } = b;
  const k = b.kit();
  // Bar counter along the left wall, shelves with bottles behind it. Every kit call inside b.object belongs to that
  // object; the id is where the table keeps its state, so it stays the same when the file is edited
  b.object({ id: 'bar', name: t('Стойка'), note: t('Длинная деревянная стойка трактирщика.') }, (bar) => {
    bar.span(1.6, 0, 3.8, 2.2, 1.1, 7.6, m.darkWood);
    bar.span(1.5, 1.1, 3.7, 2.3, 1.16, 7.7, m.lightWood);
  });
  // The shelves, the bottles and the stools are small: the view passes them
  k.sighted(() => {
    for (const y of [1.3, 1.8]) {
      k.span(0.02, y, 4.0, 0.4, y + 0.04, 7.4, m.darkWood);
      for (let z = 4.2; z < 7.3; z += 0.35) k.cyl(0.05, 0.05, 0.26, z % 0.7 < 0.35 ? m.glass : m.ceramic, 0.2, y + 0.04, z, 8);
    }
    for (let z = 4.2; z < 7.6; z += 1.1) {
      k.cyl(0.18, 0.18, 0.05, m.leather, 2.7, 0.75, z, 12);
      k.cyl(0.03, 0.05, 0.75, m.darkWood, 2.7, 0, z, 6);
    }
  }, false);
  // Round tables with stools and candles: one object each, the stools with their table
  const tables: Array<[number, number]> = [[5.2, 6.4], [8.4, 7.6], [8.6, 5.0]];
  tables.forEach(([x, z], n) => {
    b.object({ id: `table-${n + 1}`, name: t('Круглый стол'), note: t('Круглый стол с четырьмя табуретами, на нём свеча.') }, (set) => {
      set.cyl(0.6, 0.6, 0.06, m.lightWood, x, 0.74, z, 20);
      set.cyl(0.07, 0.1, 0.74, m.darkWood, x, 0, z, 8);
      set.cyl(0.04, 0.04, 0.12, m.candle, x, 0.8, z, 8);
      set.cyl(0.002, 0.013, 0.055, m.flame, x, 0.925, z, 6);
      // it shines and flickers by itself, wherever the GM moves its table; in a dark tavern one sees round it
      b.lamp(x, 0.98, z, 3, { color: 0xffc070, power: 0.3, flicker: 0.4 });
      for (let i = 0; i < 4; i++) {
        const ang = i * (Math.PI / 2) + 0.4;
        const sx = x + Math.cos(ang) * 0.95;
        const sz = z + Math.sin(ang) * 0.95;
        set.cyl(0.2, 0.2, 0.05, m.lightWood, sx, 0.45, sz, 12);
        set.cyl(0.03, 0.04, 0.45, m.darkWood, sx, 0, sz, 6);
      }
    });
  });
  return tables;
}

function fireplace(b: SceneBuilder) {
  const { m } = b;
  const k = b.kit();
  const { x } = FIREPLACE;
  // The masonry and the chimney are kit geometry, so they block sight
  k.span(x - 1.2, 0, 0, x - 0.75, 1.6, 0.8, m.stone);
  k.span(x + 0.75, 0, 0, x + 1.2, 1.6, 0.8, m.stone);
  k.span(x - 1.3, 1.6, 0, x + 1.3, 2.0, 0.9, m.stone);
  k.span(x - 0.75, 0, 0, x + 0.75, 1.6, 0.25, m.stone);
  k.span(x - 1.3, 0, 0.8, x + 1.3, 0.08, 1.4, m.stone);
  k.span(x - 0.55, 0, 0.3, x + 0.55, 0.06, 0.75, m.embers);
  k.span(x - 0.6, 2.0, 0, x + 0.6, H, 0.55, m.stone);
  for (const dz of [-0.12, 0.12]) k.rod(new THREE.Vector3(x - 0.45, 0.12, 0.52 + dz), new THREE.Vector3(x + 0.45, 0.16, 0.5 - dz), 0.07, m.darkWood, 7);

  // Fire light: brighter by night, flickering, and what one sees by when the GM makes the tavern dark
  b.lamp(x, 0.62, 0.86, 8, { color: 0xff8a3c, power: 0.5, flicker: 1 });
  // its crackle, heard nearer and fainter, once the page was touched
  b.sound(x, 0.4, 0.5, 'fire', { r: 9, volume: 0.45 });
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.55, 10), m.flame);
  flame.position.set(x, 0.42, 0.52);
  b.level().add(flame);
  // placed at the flame: past 30 m from the camera it flickers 8 times a second, past 60 m it rests (engine/parts.ts)
  b.animate((t) => {
    const f = 0.8 + Math.sin(t * 9.1) * 0.08 + Math.sin(t * 23.7) * 0.06 + Math.sin(t * 3.3) * 0.06;
    flame.scale.set(1, f * 1.1, 1);
    m.embers.emissiveIntensity = 0.9 + (f - 0.8) * 2;
  }, { at: flame });
}

function trapdoor(b: SceneBuilder) {
  const { m } = b;
  const { x, z, size } = TRAPDOOR;
  const hole = new THREE.Mesh(new THREE.PlaneGeometry(size - 0.08, size - 0.08).rotateX(-Math.PI / 2), m.slot);
  hole.position.set(x, 0.004, z);
  // Under the shut lid there is nothing to see, and from afar the hole would show through it: they lie 3 cm apart
  hole.visible = false;
  // The hinge sits on the back edge; the lid lifts towards the bar
  const hinge = new THREE.Group();
  hinge.position.set(x, 0, z - size / 2);
  const lid = new THREE.Mesh(new THREE.BoxGeometry(size, 0.06, size), m.darkWood);
  lid.position.set(0, 0, size / 2);
  lid.castShadow = lid.receiveShadow = true;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.012, 6, 16), m.darkSteel);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(0, 0.035, size - 0.15);
  hinge.add(lid, ring);
  b.level().add(hole, hinge);

  // One-shot animation: open, hold, close. The GM can run it on every screen at once.
  let time = -1;
  const OPEN = 1.0;
  const HOLD = 4.0;
  b.action({
    id: 'trapdoor',
    label: t('Люк в погреб'),
    tip: t('Показать, как открывается люк'),
    focus: { place: 'trapdoor' },
    start() {
      time = 0;
      hole.visible = true;
    },
    update(dt) {
      if (time < 0) return false;
      time += dt;
      const k = time < OPEN ? time / OPEN : time < OPEN + HOLD ? 1 : Math.max(0, 1 - (time - OPEN - HOLD) / OPEN);
      hinge.rotation.x = -1.9 * k * k * (3 - 2 * k);
      if (time > OPEN * 2 + HOLD) time = -1;
      hole.visible = time >= 0;
      return time >= 0;
    },
  });
}

function yard(b: SceneBuilder) {
  const { m } = b;
  // Scenery uses world coordinates: the tavern's origin is at (-7, 0, -5)
  // The ground is a plane; the fog takes it as a slab under its face, so the yard has a surface to be seen
  const ground = metricPlane(160, 160);
  b.scenery.add(ground, m.grass, 0, -0.04, 0);
  ground.dispose();
  const k = b.kit();
  k.span(DOOR.x - 0.9, -0.03, D, DOOR.x + 0.9, 0.0, D + 16, m.dirt);
  k.span(DOOR.x - 1.1, -0.04, D, DOOR.x + 1.1, 0.12, D + 0.9, m.stone);
  // Fence posts and a well; one sees through the fence
  k.sighted(() => {
    for (let x = -6; x <= 20; x += 2) k.span(x - 0.06, 0, D + 7.9, x + 0.06, 1.0, D + 8.02, m.darkWood);
    k.span(-6, 0.75, D + 7.92, DOOR.x - 1, 0.85, D + 8.0, m.darkWood);
    k.span(DOOR.x + 1, 0.75, D + 7.92, 20, 0.85, D + 8.0, m.darkWood);
  }, false);
  b.object({ id: 'well', name: t('Колодец'), note: t('Старый каменный колодец под деревянным навесом.') }, (w) => {
    w.cyl(0.9, 0.95, 0.8, m.stone, 17, 0, D + 4, 16);
    w.cyl(0.75, 0.75, 0.05, m.slot, 17, 0.78, D + 4, 16);
    for (const dx of [-0.85, 0.85]) w.span(17 + dx - 0.05, 0.8, D + 3.95, 17 + dx + 0.05, 2.2, D + 4.05, m.darkWood);
    w.span(16.0, 2.2, D + 3.3, 18.0, 2.3, D + 4.7, m.roof);
  });

  // A pond by the fence: the ground shows through the water, and it ripples while «Анимация» is on
  const pond = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape().absellipse(0, 0, 2.7, 1.9, 0, Math.PI * 2, false, 0), 24).rotateX(-Math.PI / 2), m.water);
  pond.position.set(1.5, 0.02, D + 4.6);
  pond.receiveShadow = true;
  b.level().add(pond);
  b.passThrough(pond);
  b.ripple(pond);
  b.sound(1.5, 0, D + 4.6, 'drip', { r: 8, volume: 0.25 });
  const stones = mulberry32(11);
  k.sighted(() => {
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2 + range(stones, -0.05, 0.05);
      const r = range(stones, 0.22, 0.4);
      k.cyl(r * 0.7, r, range(stones, 0.14, 0.26), m.stone, 1.5 + Math.cos(a) * 2.8, -0.04, D + 4.6 + Math.sin(a) * 2, 7);
    }
  }, false);

  // Trees around, none on the path
  const rnd = mulberry32(5);
  const trunk = new THREE.CylinderGeometry(0.16, 0.24, 2.6, 7);
  const crown = new THREE.ConeGeometry(1.6, 4.2, 8);
  for (let i = 0; i < 40; i++) {
    const ang = range(rnd, 0, Math.PI * 2);
    const r = range(rnd, 16, 55);
    const wx = Math.cos(ang) * r;
    const wz = Math.sin(ang) * r;
    if (Math.abs(wx - 3) < 4 && wz > 4) continue;
    const s = range(rnd, 0.8, 1.5);
    b.scenery.push(wx, 0, wz, rnd() * 6);
    b.scenery.add(trunk.clone().scale(s, s, s), m.bark, 0, 1.3 * s, 0);
    b.scenery.add(crown.clone().scale(s, s, s), m.cedar, 0, 3.6 * s, 0);
    b.scenery.add(crown.clone().scale(s * 0.75, s * 0.8, s * 0.75), m.cedar, 0, 5.2 * s, 0);
    b.scenery.pop();
  }
}

/** The building in world coordinates: a phone held upright steps back until all of it is in sight. */
const TAVERN = { min: [-W / 2, 0, -D / 2], max: [W / 2, H, D / 2] } satisfies SceneDef['bounds'];

export default defineScene({
  title: t('Таверна «Сонный барсук»'),
  subtitle: t('Пример сцены'),
  lighting: 'day',
  origin: [-W / 2, 0, -D / 2],
  levels: [
    { id: 'ground', name: t('Зал'), y: 0 },
    { id: 'gallery', name: t('Галерея'), y: GALLERY_Y },
  ],
  views: [
    { id: 'overview', label: t('Общий план'), tip: t('Сбросить камеру'), position: [10, 17, 21], target: [0, 1, 0.5], holds: TAVERN },
    { id: 'hall', label: t('Зал'), tip: t('Скрыть галерею и осмотреть зал'), position: [3, 13, 15], target: [0, 0, 0.5], level: 'ground' },
    { id: 'gallery', label: t('Галерея'), tip: t('Приблизиться к галерее'), position: [-2, 9.5, 8], target: [-1, GALLERY_Y, -3.8] },
    { id: 'outside', label: t('Снаружи'), tip: t('Таверна целиком, с крышей'), position: [24, 11, 30], target: [0, 2.5, 0], closed: true, holds: TAVERN },
  ],
  bounds: { min: [-60, -1, -60], max: [60, 15, 60] },
  shadow: { radius: 22 },
  fog: [80, 260],
  build(b) {
    building(b);
    gallery(b);
    const tables = furniture(b);
    fireplace(b);
    trapdoor(b);
    yard(b);

    // Places: what players can click; notes say only what a character plainly sees
    b.place({
      id: 'entrance', name: t('Вход'), note: t('Тяжёлая дубовая дверь, над ней вывеска с барсуком.'),
      at: [DOOR.x, 1, D - 0.6], view: [3, 3.5, 6],
      boxes: [{ min: [DOOR.x - 1, 0, D - 1], max: [DOOR.x + 1, 2.4, D + 0.5] }],
    });
    b.place({
      id: 'bar', name: t('Стойка'), note: t('Длинная стойка, за ней полки с бутылками и кувшинами.'),
      at: [1.8, 1, 5.7], view: [4.5, 3.5, 3],
      boxes: [{ min: [0, 0, 3.7], max: [2.4, 2.2, 7.7] }],
    });
    b.place({
      id: 'fireplace', name: t('Камин'), note: t('Каменный камин, в нём потрескивают поленья.'),
      at: [FIREPLACE.x, 1, 0.8], view: [2.5, 2.2, 5],
      boxes: [{ min: [FIREPLACE.x - 1.3, 0, 0], max: [FIREPLACE.x + 1.3, 2, 1.4] }],
    });
    b.place({
      id: 'tables', name: t('Столы'), note: t('Три круглых стола с табуретами, на каждом свеча.'),
      at: [7.4, 0.8, 6.3], view: [3, 5, 6],
      boxes: tables.map(([x, z]) => ({ min: [x - 1.2, 0, z - 1.2], max: [x + 1.2, 1, z + 1.2] })),
    });
    b.place({
      id: 'stairs', name: t('Лестница'), note: t('Крутая деревянная лестница на галерею.'),
      at: [13.1, 1.6, 6.2], view: [-4, 3, 5],
      boxes: [{ min: [STAIRS.x0, 0, STAIRS.zTop], max: [STAIRS.x1, GALLERY_Y, STAIRS.zBottom] }],
    });
    b.place({
      id: 'trapdoor', name: t('Люк в полу'), note: t('Квадратный люк с железным кольцом.'),
      at: [TRAPDOOR.x, 0.2, TRAPDOOR.z], view: [1.6, 4.2, 1.3],
    });
    b.place({
      id: 'gallery', name: t('Галерея'), level: 'gallery', note: t('Деревянная галерея над залом: две кровати, ящики и сундук.'),
      at: [6, GALLERY_Y + 0.6, 1.6], view: [1, 4, 7],
      boxes: [{ min: [0, GALLERY_Y, 0], max: [W, GALLERY_Y + 1.6, GALLERY_D] }],
    });
    b.place({
      id: 'well', name: t('Колодец'), note: t('Старый каменный колодец под навесом.'),
      at: [17, 1, D + 4], view: [4, 4, 5],
    });

    // Where figurines enter the scene
    b.spawn(DOOR.x + 0.5, 0, D + 3);
  },
});
