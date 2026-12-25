// The walls and the doors of a raised map. The server says which pieces of the walls this viewer knows (`walls:parts`;
// a player: those his characters saw) and how the doors in sight stand (`WallsView.doors`); the page asks for the pieces
// anew whenever one of them may have changed. A click on a door opens or closes it, as on the flat page.
//
// Walls higher than one looks over go down by pieces when they stand in the way of the view (cutaway.ts), to the height
// of the low ones, a door with its leaf and its lintel as one of them. Under a floor looked at they reach it (`WallLid`).

import * as THREE from 'three';
import { openLeaves, type Bar } from '../../shared/walls.ts';
import { WALL_HIGH } from '../../shared/map2d.ts';
import type { DoorView, KnownWalls } from '../../shared/protocol.ts';
import type { MapSight } from '../fog/view.ts';
import type { Table3D } from '../table/stage3d.ts';
import { WALL_FOOT } from '../surfaces.ts';
import { refusalText } from '../table/ui/errors.ts';
import { addBox, barsOf, noBoxes, type BoxArrays, type BoxStyle } from './boxes.ts';
import { inTheWay, pieces, screenOf, type Look, type P3, type Screen } from './cutaway.ts';
import type { RaisedFog } from './fog.ts';
import { wallAlong } from './outline.ts';
import { SLAB } from './slab.ts';
import { t } from '../../shared/i18n.ts';

const rgb = (hex: string): [number, number, number] => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
/** Low enough to look over at the figurines behind it, and as thick as the rim the fog leaves open (fog/view.ts). */
const WALL: BoxStyle = { thick: 0.25, high: WALL_HIGH, past: 0.125, side: rgb('#6f6a61'), top: rgb('#3b3833') };
const LOW: BoxStyle = { ...WALL, high: 0.5 };
const POST: BoxStyle = { thick: 0.31, high: 1.26, past: 0.155, side: rgb('#6d5236'), top: rgb('#4a3825') };
const LEAF: BoxStyle = { thick: 0.07, high: 1.1, side: rgb('#a87339'), top: rgb('#7a522a') };
/** A door the GM alone opens; closed and secret it stands in a wall and shows round it. */
const KEPT: BoxStyle = { ...LEAF, side: rgb('#8f5fb0'), top: rgb('#6f478b') };
const SECRET: BoxStyle = { ...KEPT, thick: 0.29, high: 1.23 };
/** The highest door, metres; under a lower wall it ends just below its top. */
const DOOR = 2.1;
/** Under so much wall over a door there is a lintel, metres. */
const LINTEL = 0.15;
/** A piece goes down or up in this many seconds. */
const DROP_S = 0.22;
/** The camera moves this far before the walls are looked at again, metres. */
const STIR = 0.05;

/** The boxes stand this deep in the floor, metres: no lit seam under them. */
const SUNK = 0.004;

/** Under the figurines (100) and over the things (90), as on the flat page. */
const INPUT_ORDER = 95;
/** The pieces are asked for at most this often, ms: a walk changes the view several times a second. */
const ASK_MS = 300;

/** The two short lines at the ends of a doorway, for its posts. */
function posts(b: { a: readonly [number, number]; b: readonly [number, number] }): Array<{ a: [number, number]; b: [number, number] }> {
  const len = Math.hypot(b.b[0] - b.a[0], b.b[1] - b.a[1]);
  const [ux, uz] = [((b.b[0] - b.a[0]) / len) * 0.001, ((b.b[1] - b.a[1]) / len) * 0.001];
  return [b.a, b.b].map(([x, z]) => ({ a: [x - ux, z - uz], b: [x + ux, z + uz] }));
}

function geometryOf(b: BoxArrays): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.normal, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(b.color, 3));
  g.setAttribute('near', new THREE.Float32BufferAttribute(b.near, 4));
  g.setIndex(b.index);
  return g;
}

/** The colours of the corners under the fog of the floor beside them (`near` of boxes.ts). */
function wallMaterial(fog: RaisedFog, size: { w: number; h: number }): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uMapFog: { value: fog.texture }, uMapSize: { value: new THREE.Vector2(size.w, size.h) },
      uFogColor: { value: fog.color.clone().convertLinearToSRGB() }, uFogShare: { value: fog.opacity },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 near;\nvarying vec4 vNearFog;\nuniform vec2 uMapSize;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvNearFog = near / uMapSize.xyxy;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vNearFog;\nuniform sampler2D uMapFog;\nuniform vec3 uFogColor;\nuniform float uFogShare;')
      // over the finished colour, as the fog lies over the finished floor
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
float mapFog = min( texture2D( uMapFog, vec2( vNearFog.x, 1.0 - vNearFog.y ) ).a, texture2D( uMapFog, vec2( vNearFog.z, 1.0 - vNearFog.w ) ).a );
gl_FragColor.rgb = mix( gl_FragColor.rgb, uFogColor, mapFog * uFogShare );`);
  };
  m.customProgramCacheKey = () => 'map-wall';
  return m;
}

/** The styles of a map whose walls are this high: of a wall, of a door in it. */
function stylesFor(high: number) {
  const door = Math.min(DOOR, high - 0.1);
  const lintel = high - door > LINTEL;
  return {
    wall: { ...WALL, high },
    low: { ...LOW, high: Math.min(LOW.high, high) },
    post: { ...POST, high: lintel ? door + 0.06 : high + 0.06 },
    leaf: { ...LEAF, high: door },
    kept: { ...KEPT, high: door },
    secret: { ...SECRET, high: high + 0.03 },
    lintel: lintel ? { ...WALL, past: 0, from: door + 0.03, high } : null,
  };
}

/** A piece of the walls that goes down as one: its corners in the geometry, high and low. */
interface Standing {
  screen: Screen;
  from: number;
  to: number;
  high: number[];
  low: number[];
}

/** The floor of the map the walls stand on. */
export interface WallFloor {
  /** Null: the map itself. */
  id: string | null;
  /** Metres. */
  y: number;
  parent: THREE.Object3D;
  /** Whether it is the one looked at: the doors of another are out of reach. */
  here(): boolean;
  /** Whether a height is on it. */
  has(y: number): boolean;
}

/** The floor above, while it is looked at: the walls under it reach it, and nothing goes down. */
export interface WallLid {
  /** Metres from the floor to the underside of the slab above. */
  high: number;
  covers(x: number, z: number): boolean;
}

export interface RaisedWalls {
  lid(over: WallLid | null): void;
  /** How far from a spot along (dx, dz), a unit, to the first wall or closed door the viewer knows of, up to `far` metres; Infinity: farther. */
  stop(x: number, z: number, dx: number, dz: number, far: number): number;
  dispose(): void;
}

/** @param secretTip the GM's words over a closed secret door */
export function attachRaisedWalls(table: Table3D, sight: MapSight, fog: RaisedFog, size: { w: number; h: number }, high: number, on: WallFloor, secretTip?: string): RaisedWalls {
  let live = true;
  const offs: Array<() => void> = [];
  const own = stylesFor(high);
  let lid: { over: WallLid; style: ReturnType<typeof stylesFor> } | null = null;
  const styleOf = ({ a, b }: Bar): typeof own => (lid?.over.covers((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) ? lid.style : own);
  /** Only what one does not look over goes down. */
  const drops = high > WALL_HIGH + 1e-6;
  const { ctx, store } = table;
  const { wire } = store;
  const gm = table.role === 'gm';
  const material = wallMaterial(fog, size);
  const mesh = (name: string): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> => {
    const m = new THREE.Mesh(new THREE.BufferGeometry(), material);
    m.name = name;
    m.castShadow = m.receiveShadow = true;
    m.position.y = -SUNK;
    m.frustumCulled = false;
    m.visible = false;
    // nobody is put on top of it (surfaces.ts)
    m.userData[WALL_FOOT] = on.y;
    on.parent.add(m);
    return m;
  };
  const walls = mesh('map-walls');
  const fill = (m: THREE.Mesh, b: BoxArrays): void => {
    m.geometry.dispose();
    m.geometry = geometryOf(b);
    // of the full height: a click asks it, and the corners move later
    m.geometry.computeBoundingSphere();
    m.visible = b.index.length > 0;
  };

  // ── What goes down ──
  /** How far down each piece is, 0..1, by its place: a wall built anew stands as the one before it did. */
  const down = new Map<string, number>();
  const keyOf = ({ a, b }: Bar): string => [...a, ...b].map((n) => n.toFixed(2)).join();
  /** The lines that make rooms: the known walls and doorways. */
  let around: Bar[] = [];
  /** The known walls that are not looked over. */
  let solid: Bar[] = [];
  let standing: Standing[] = [];
  /** The leaves that go down with their doorway; `share`: what is left of the height then. */
  const hung = new Map<THREE.Mesh, { door: DoorView; screen: Screen; share: number }>();
  let sinking = false;
  /** The camera, what it looks at: as they were when the walls were last looked at; null: look again. */
  let looked: number[] | null = null;
  const onFloor = ([x, y, z]: P3): P3 => [x, y - on.y, z];
  const look = (): Look => ({
    eye: onFloor(ctx.rig.camera.position.toArray()), target: onFloor(ctx.rig.controls.target.toArray()),
    feet: store.tokens().filter((k) => on.has(k.p[1])).map((k) => onFloor(k.p)),
  });
  /** Moves every piece towards where it belongs; `dt` null: at once. True while one moves. */
  const settle = (at: Look, dt: number | null): boolean => {
    let moved = false;
    /** The posts, the lintel and the leaf of a door are one piece and take one step. */
    const stepped = new Map<string, number>();
    const step = (screen: Screen): number => {
      const key = keyOf(screen);
      const done = stepped.get(key);
      if (done !== undefined) return done;
      const was = down.get(key) ?? 0;
      const goal = inTheWay(screen, at) ? 1 : 0;
      const now = dt === null ? goal : goal > was ? Math.min(goal, was + dt / DROP_S) : Math.max(goal, was - dt / DROP_S);
      down.set(key, now);
      stepped.set(key, now);
      return now;
    };
    const place = walls.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (const s of standing) {
      const share = step(s.screen);
      let changed = false;
      for (let i = s.from; i < s.to; i++) {
        const y = Math.fround(s.high[i - s.from] + (s.low[i - s.from] - s.high[i - s.from]) * share);
        if (place.getY(i) === y) continue;
        place.setY(i, y);
        changed = true;
      }
      if (changed) moved = place.needsUpdate = true;
    }
    for (const [m, h] of hung) {
      const y = 1 + (h.share - 1) * step(h.screen);
      if (m.scale.y === y) continue;
      m.scale.y = y;
      moved = true;
    }
    return moved;
  };
  const again = (): void => {
    looked = null;
    ctx.redraw();
  };
  if (drops) {
    offs.push(store.on('tokens', again));
    let at = look();
    offs.push(ctx.addFrame({
      tick(dt) {
        if (!on.parent.visible || lid !== null) {
          looked = null;
          return false;
        }
        const now = [...ctx.rig.camera.position.toArray(), ...ctx.rig.controls.target.toArray()];
        const still = looked;
        if (still === null || now.some((n, i) => Math.abs(n - still[i]) > STIR)) {
          looked = now;
          at = look();
        } else if (!sinking) {
          return false;
        }
        sinking = settle(at, ctx.device.reducedMotion ? null : dt);
        return sinking;
      },
    }));
  }
  // ── The pieces ──
  let have: { k: KnownWalls; text: string } | null = null;
  function build(k: KnownWalls): void {
    const text = JSON.stringify(k);
    if (text === have?.text) return;
    have = { k, text };
    const b = noBoxes();
    const doors = barsOf(k.doors);
    solid = barsOf(k.walls);
    around = [...solid, ...doors];
    standing = [];
    /** Boxes that go down as one: `low` gives the height of each corner then, from its height now. */
    const add = (bar: Bar, tall: number, boxes: () => void, low: (y: number) => number): void => {
      const from = b.position.length / 3;
      boxes();
      const to = b.position.length / 3;
      if (!drops || lid !== null || from === to) return;
      const heights = Array.from({ length: to - from }, (_, i) => b.position[(from + i) * 3 + 1]);
      standing.push({ screen: screenOf(bar, tall, around), from, to, high: heights, low: heights.map(low) });
    };
    for (const bar of drops ? pieces(barsOf(k.walls), around) : barsOf(k.walls)) add(bar, high, () => addBox(b, bar, styleOf(bar).wall), (y) => Math.min(y, WALL.high));
    for (const bar of barsOf(k.low)) addBox(b, bar, own.low);
    for (const bar of doors) {
      const style = styleOf(bar);
      add(bar, high, () => posts(bar).forEach((post) => addBox(b, post, style.post)), (y) => Math.min(y, POST.high));
      // into the slab: a lintel laid flat would hang between the posts
      if (style.lintel) add(bar, high, () => addBox(b, bar, style.lintel as BoxStyle), () => -SLAB / 2);
    }
    fill(walls, b);
    for (const h of hung.values()) h.screen = screenOf(h.door, high, around);
    settle(look(), null);
    again();
    ctx.markDirty();
  }

  let wanted = false;
  let asking = false;
  async function ask(): Promise<void> {
    wanted = true;
    if (asking || !live) return;
    asking = true;
    while (wanted) {
      wanted = false;
      const r = await wire.request<KnownWalls>('walls:parts', on.id === null ? {} : { floor: on.id });
      if (!live) return;
      // no answer: the next event or the snapshot of a reconnect asks again
      if (r.ok) build({ walls: r.walls, low: r.low, doors: r.doors });
      await new Promise((done) => setTimeout(done, ASK_MS));
    }
    asking = false;
  }
  for (const event of ['snapshot', 'walls', 'mask']) wire.on(event, () => void ask());
  // a floor the page came to know later: the snapshot is behind it
  if (store.phase() === 'ready') void ask();

  // ── The leaves of the doors in sight ──
  const leaves = new Map<string, THREE.Mesh>();
  function showDoors(): void {
    if (!live) return;
    const now = new Map(sight.doors().filter((d) => (d.floor ?? null) === on.id).filter((d) => gm || !fog.closed((d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2)).map((d) => [d.id, d]));
    let changed = false;
    for (const [id, m] of leaves) {
      if (now.has(id)) continue;
      m.removeFromParent();
      m.geometry.dispose();
      leaves.delete(id);
      hung.delete(m);
      changed = true;
    }
    for (const [id, d] of now) {
      let m = leaves.get(id);
      const text = JSON.stringify(d);
      if (m && m.userData.text === text) continue;
      if (!m) leaves.set(id, (m = mesh(`map-door-${id}`)));
      const b = noBoxes();
      const style = styleOf(d);
      for (const bar of d.open ? openLeaves(d) : [d]) addBox(b, bar, d.secret && !d.open ? style.secret : d.gm ? style.kept : style.leaf);
      fill(m, b);
      m.scale.y = 1;
      hung.delete(m);
      if (drops && lid === null) hung.set(m, { door: d, screen: screenOf(d, high, around), share: d.secret && !d.open ? SECRET.high / style.secret.high : LEAF.high / style.leaf.high });
      m.userData.text = text;
      m.userData.door = d;
      changed = true;
    }
    if (changed) {
      again();
      ctx.markDirty();
    }
  }
  // the walls of a floor above are in the group of its level, which the page looks through already
  if (on.id === null) offs.push(ctx.addScreens(() => [walls, ...leaves.values()]));
  offs.push(sight.onChange(showDoors), fog.onChange(showDoors));
  showDoors();

  const ray = new THREE.Raycaster();
  const at = (px: number, py: number): DoorView | null => {
    if (leaves.size === 0 || !on.here()) return null;
    ray.ray.copy(ctx.rig.rayAt(px, py));
    // a wall before the door takes the click
    const hit = ray.intersectObjects([walls, ...leaves.values()], false)[0];
    return (hit?.object.userData.door as DoorView | undefined) ?? null;
  };
  offs.push(ctx.input.layer({
    hover(p) {
      const d = at(p.x, p.y);
      if (!d) return null;
      if (d.gm && !gm) return { tip: t('Дверь: открывает ведущий') };
      return { tip: secretTip && d.secret && !d.open ? secretTip : d.open ? t('Закрыть дверь') : t('Открыть дверь'), cursor: 'pointer' };
    },
    click(p) {
      const d = at(p.x, p.y);
      if (!d) return false;
      void wire.request('door:set', { id: d.id, open: !d.open }).then((r) => {
        if (!r.ok) ctx.ui.flashHint(refusalText(r));
      });
      return true;
    },
  }, INPUT_ORDER));

  return {
    lid(over) {
      if (over === null && lid === null) return;
      lid = over && { over, style: stylesFor(over.high) };
      const was = have;
      have = null;
      if (was) build(was.k);
      for (const m of leaves.values()) m.userData.text = '';
      showDoors();
    },
    stop: (x, z, dx, dz, far) => wallAlong(
      [...solid, ...[...leaves.values()].map((m) => m.userData.door as DoorView).filter((d) => !d.open)], x, z, dx, dz, far,
    ),
    dispose() {
      live = false;
      for (const off of offs) off();
      for (const m of [walls, ...leaves.values()]) {
        m.removeFromParent();
        m.geometry.dispose();
      }
      material.dispose();
      ctx.markDirty();
    },
  };
}
