import { defineScene, metricPlane, room } from '../../engine';

/**
 * Local coordinates in metres: x to the right, z from the back wall towards the viewer, y up.
 * Floor top is y = 0. See scenes/example/scene.ts for stairs, a second level, animations and more.
 */

const W = 10;
const D = 8;

export default defineScene({
  title: 'Новая сцена',
  subtitle: 'Название кампании',
  lighting: 'day', // 'day' | 'dusk' | 'night'
  origin: [-W / 2, 0, -D / 2], // centre the room in the world
  views: [
    // The first view is where the camera starts; "closed" closes walls and roof (an outside view)
    { id: 'overview', label: 'Общий план', position: [8, 13, 15], target: [0, 0.5, 0] },
    { id: 'outside', label: 'Снаружи', position: [16, 8, 20], target: [0, 1.5, 0], closed: true },
  ],
  build(b) {
    const { m } = b;

    // Walls with a door, a floor, a ceiling seen from outside
    room(b, {
      outline: [[0, 0], [W, 0], [W, D], [0, D]],
      height: 3.5,
      openings: [{ wall: 2, at: W / 2, width: 1.4, height: 2.3 }],
      outer: m.siding,
      inner: m.plaster,
      trim: m.darkWood,
      floor: m.floor,
      ceiling: m.roof,
    });

    // Ground around, in world coordinates
    b.scenery.add(metricPlane(120, 120), m.grass, 0, -0.04, 0);

    // Furniture: static parts go into a kit and get merged into a few meshes. Wrapped in b.object, they become a thing
    // the table can move, damage or hide; the id is where its state is kept, so do not change it later
    b.object({ id: 'table', name: 'Стол', note: 'Простой деревянный стол.' }, (k) => {
      k.block(1.6, 0.06, 0.9, m.lightWood, W / 2, 0.74, D / 2); // table top
      for (const [dx, dz] of [[-0.7, -0.35], [0.7, -0.35], [-0.7, 0.35], [0.7, 0.35]]) {
        k.block(0.07, 0.74, 0.07, m.darkWood, W / 2 + dx, 0, D / 2 + dz);
      }
    });

    // A clickable place: name, what players see, camera target and offset
    b.place({
      id: 'table', name: 'Стол', note: 'Простой деревянный стол.',
      at: [W / 2, 0.8, D / 2], view: [2.5, 2.5, 3.5],
    });

    // Where figurines enter the scene: outside the door
    b.spawn(W / 2, 0, D + 2);
  },
});
