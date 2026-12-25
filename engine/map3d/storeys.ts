// The floors of a map raised, one over the other. The state of them and the buttons are those of the flat page
// (engine/floors); here each floor the viewer knows of is a level of the scene: a slab with its picture, its grid, its
// darkness, its walls and doors. They come and go while the page runs, as the server tells of them; a floor the viewer
// has not heard of leaves no trace in the scene. The floor looked at hides those over it.

import * as THREE from 'three';
import { FLOOR_SLACK, WALL_HIGH, type FloorsView, type ScenePage } from '../../shared/map2d.ts';
import { createFloors, type Floor, type Floors } from '../floors/core.ts';
import { createLeft } from '../floors/left.ts';
import { mountFloorSwitcher, type FloorSwitcher } from '../floors/switcher.ts';
import type { MapSight } from '../fog/view.ts';
import { makePlace, type Place } from '../scene.ts';
import type { Table3D } from '../table/stage3d.ts';
import { makeGrid } from './floor.ts';
import { attachFloorFog, type RaisedFog } from './fog.ts';
import { edgeAlong, solidAt } from './outline.ts';
import { makeSlab, SLAB, type Slab } from './slab.ts';
import { attachRaisedWalls, type RaisedWalls, type WallFloor } from './walls.ts';
import { PLACE_RISE, PLACE_VIEW } from './scene.ts';

/** Between the top of a wall and the slab over it, metres: faces that touch would flicker. */
const CLEAR = 0.02;

/** What a player never saw is looked for in steps so long along a way, metres. */
const DARK_STEP = 0.2;

/** The id of a floor among the levels of the scene. */
const levelId = (id: string): string => `floor-${id}`;

export interface RaisedFloors {
  floors: Floors;
  buttons: FloorSwitcher;
  /** The floor of the map a place of the scene is on; null: the map itself. */
  floorOf(place: Place): string | null;
}

/** A floor as it stands in the scene. */
interface Storey {
  floor: Floor & { id: string };
  /** All the slab and what lies on it are made of: another one is built anew. */
  text: string;
  group: THREE.Group;
  slab: Slab;
  grid: THREE.LineSegments;
  fog: ReturnType<typeof attachFloorFog>;
  /** They reach no higher than the floor above. */
  walls: RaisedWalls & { high: number };
  places: Place[];
}

/** Once per page. `fog`: the one over the map itself. */
export function raiseFloors(table: Table3D, page: ScenePage, sight: MapSight, fog: RaisedFog, o: { gridOn(): boolean; secretTip?: string }): RaisedFloors {
  const { ctx, store } = table;
  const { size, map } = page;
  const gm = table.role === 'gm';
  const floors = createFloors({ places: map.places, image: page.image }, map.ground);
  const buttons = mountFloorSwitcher(ctx.ui.hud, floors, ctx.input, { held: () => ctx.rig.isLocked() || ctx.input.dragging() });
  const base: readonly Place[] = [...ctx.built.places];
  const wallHeight = map.wallHeight ?? WALL_HIGH;
  let storeys: Storey[] = [];
  let ground: Storey['walls'] | null = null;

  /** From the i-th floor to the slab above it, metres. */
  const roomOf = (i: number): number => {
    const list = floors.list();
    return i + 1 < list.length ? list[i + 1].y - list[i].y - SLAB - CLEAR : Infinity;
  };
  /** How high the walls of the i-th floor stand. */
  const highOf = (i: number): number => Math.min(wallHeight, roomOf(i));
  const wallsOf = (id: string | null, y: number, parent: THREE.Object3D, over: RaisedFog, high: number): Storey['walls'] => {
    const on: WallFloor = { id, y, parent, here: () => floors.now().id === id, has: (at) => floors.list()[floors.of(at)].id === id };
    return { high, ...attachRaisedWalls(table, sight, over, size, high, on, o.secretTip) };
  };
  const layGrid = (s: Pick<Storey, 'group' | 'slab'>): THREE.LineSegments => {
    const lines = makeGrid(ctx, page, { parent: s.group, drawn: s.slab.drawn() });
    lines.visible = o.gridOn();
    return lines;
  };
  const drop = (s: Pick<Storey, 'grid'>): void => {
    s.grid.removeFromParent();
    s.grid.geometry.dispose();
    (s.grid.material as THREE.Material).dispose();
  };

  function build(floor: Storey['floor'], text: string, high: number): Storey {
    const group = new THREE.Group();
    group.name = `level-${levelId(floor.id)}`;
    group.position.y = floor.y;
    let s: Storey | null = null;
    const slab = makeSlab(ctx, group, size, floor, () => {
      if (s === null) return;
      drop(s);
      s.grid = layGrid(s);
      // who stands under it is seen or not by what is drawn, and the walls there reach it
      cover();
      ctx.storeys.show(floors.at());
    });
    const over = attachFloorFog(table, sight, size, { id: floor.id, parent: group, picture: slab.picture });
    s = {
      floor, text, group, slab, fog: over,
      grid: layGrid({ group, slab }),
      walls: wallsOf(floor.id, floor.y, group, over, high),
      places: floor.places.map((p) => makePlace(
        { id: p.id, name: p.name, note: p.note, at: [p.at[0], floor.y + PLACE_RISE, p.at[1]], view: PLACE_VIEW }, levelId(floor.id), p.gm === true, ctx.built.picking, ctx.built.origin,
      )),
    };
    return s;
  }
  function forget(s: Storey): void {
    s.walls.dispose();
    s.fog.dispose();
    drop(s);
    s.slab.dispose();
  }

  /** The scene follows the list. */
  function raise(): void {
    const before = new Map(storeys.map((s) => [s.floor.id, s]));
    storeys = floors.list().flatMap((f, i): Storey[] => {
      if (f.id === null) return [];
      const text = JSON.stringify(f);
      const high = highOf(i);
      const was = before.get(f.id);
      if (was?.text !== text) return [build({ ...f, id: f.id }, text, high)];
      before.delete(f.id);
      if (was.walls.high !== high) {
        was.walls.dispose();
        was.walls = wallsOf(f.id, f.y, was.group, was.fog, high);
      }
      return [was];
    });
    for (const s of before.values()) forget(s);
    if (ground?.high !== highOf(0)) {
      ground?.dispose();
      ground = wallsOf(null, 0, ctx.scene, fog, highOf(0));
    }
    ctx.storeys.set(
      storeys.map((s) => ({ def: { id: levelId(s.floor.id), name: s.floor.name, y: s.floor.y, slack: FLOOR_SLACK }, group: s.group })),
      [...base, ...storeys.flatMap((s) => s.places)],
      floors.list()[0].name,
    );
  }

  /** The walls under the floor looked at close the house up to it. */
  function cover(): void {
    [ground, ...storeys.map((s) => s.walls)].forEach((walls, i) => {
      const over = i < floors.at() ? storeys[i] : undefined;
      walls?.lid(over ? { high: roomOf(i), covers: (x, z) => solidAt(over.slab.drawn(), x, z) } : null);
    });
  }

  // those over the floor looked at are hidden: a while after it was left the picture of such a one is let go
  const left = createLeft<Storey>((s) => s.slab.free());

  /** The height the camera is over: the same look goes with it to another floor. */
  let lift = 0;
  function look(): void {
    const at = floors.at();
    for (const s of storeys.slice(0, at)) s.slab.load();
    left(storeys, (s) => storeys.indexOf(s) < at);
    cover();
    ctx.storeys.show(at);
    const { y } = floors.now();
    const by = y - lift;
    lift = y;
    if (by === 0 || ctx.rig.isLocked()) return;
    const up = (v: THREE.Vector3): THREE.Vector3 => v.clone().setY(v.y + by);
    ctx.rig.flyTo({ position: up(ctx.rig.camera.position), target: up(ctx.rig.controls.target) }, ctx.device.reducedMotion);
  }

  ctx.storeys.lead({
    go(i) {
      if (!ctx.input.dragging()) floors.show(i);
    },
    // a floor between it and the one looked at, where that one is drawn
    covered(p) {
      const on = floors.of(p.y);
      return on < floors.at() && storeys.slice(on, floors.at()).some((s) => solidAt(s.slab.drawn(), p.x, p.z));
    },
    floorEnd([x, y, z], dx, dz, far) {
      const s = storeys[floors.of(y) - 1];
      const end = Math.min(
        s ? edgeAlong(s.slab.drawn(), x, z, dx, dz, far) : Infinity,
        (s ? s.walls : ground)?.stop(x, z, dx, dz, far) ?? Infinity,
      );
      if (gm) return end;
      // the fog drawn by hand opens round his own figurine alone: under it there is nothing to go by
      const drawn = !s && !fog.closed(x, z);
      const last = Math.min(end, far);
      for (let r = 0; r < last; r += DARK_STEP) {
        const [px, pz] = [x + dx * r, z + dz * r];
        if (sight.unknown(px, pz, s?.floor.id ?? null) || (drawn && fog.closed(px, pz))) return r;
      }
      return end;
    },
  });
  let known: readonly Floor[] | null = null;
  const follow = (): void => {
    if (known !== floors.list()) {
      known = floors.list();
      raise();
    }
    look();
  };
  follow();
  floors.onChange(follow);
  store.wire.on('snapshot', (s: { floors?: FloorsView }) => floors.take(s?.floors ?? null));
  store.wire.on('floors', (v: FloorsView | null) => floors.take(v));
  store.on('settings', () => {
    for (const s of storeys) s.grid.visible = o.gridOn();
  });
  // a mark on a floor out of sight
  store.wire.on('mark', (m: { p: readonly number[] }) => buttons.hint(floors.of(m.p[1])));

  return {
    floors, buttons,
    floorOf: (place) => storeys.find((s) => s.places.includes(place))?.floor.id ?? null,
  };
}
