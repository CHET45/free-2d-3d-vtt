// The walls and the doors of a raised map. The server says which pieces of the walls this viewer knows (`walls:parts`;
// a player: those his characters saw) and how the doors in sight stand (`WallsView.doors`); the page asks for the pieces
// anew whenever one of them may have changed. A click on a door opens or closes it, as on the flat page.

import * as THREE from 'three';
import { openLeaves } from '../../shared/walls.ts';
import type { DoorView, KnownWalls } from '../../shared/protocol.ts';
import type { MapSight } from '../fog/view.ts';
import type { Table3D } from '../table/stage3d.ts';
import { refusalText } from '../table/ui/errors.ts';
import { addBox, barsOf, noBoxes, type BoxArrays, type BoxStyle } from './boxes.ts';
import type { RaisedFog } from './fog.ts';
import { t } from '../../shared/i18n.ts';

const rgb = (hex: string): [number, number, number] => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
/** Low enough to look over at the figurines behind it, and as thick as the rim the fog leaves open (fog/view.ts). */
const WALL: BoxStyle = { thick: 0.25, high: 1.2, past: 0.125, side: rgb('#6f6a61'), top: rgb('#3b3833') };
const LOW: BoxStyle = { ...WALL, high: 0.5 };
const POST: BoxStyle = { thick: 0.31, high: 1.26, past: 0.155, side: rgb('#6d5236'), top: rgb('#4a3825') };
const LEAF: BoxStyle = { thick: 0.07, high: 1.1, side: rgb('#a87339'), top: rgb('#7a522a') };
/** A door the GM alone opens; closed and secret it stands in a wall and shows round it. */
const KEPT: BoxStyle = { ...LEAF, side: rgb('#8f5fb0'), top: rgb('#6f478b') };
const SECRET: BoxStyle = { ...KEPT, thick: 0.29, high: 1.23 };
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

/** @param secretTip the GM's words over a closed secret door */
export function attachRaisedWalls(table: Table3D, sight: MapSight, fog: RaisedFog, size: { w: number; h: number }, secretTip?: string): void {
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
    ctx.scene.add(m);
    return m;
  };
  const walls = mesh('map-walls');
  const fill = (m: THREE.Mesh, b: BoxArrays): void => {
    m.geometry.dispose();
    m.geometry = geometryOf(b);
    m.visible = b.index.length > 0;
  };

  // ── The pieces ──
  let have = '';
  function build(k: KnownWalls): void {
    const text = JSON.stringify(k);
    if (text === have) return;
    have = text;
    const b = noBoxes();
    for (const bar of barsOf(k.walls)) addBox(b, bar, WALL);
    for (const bar of barsOf(k.low)) addBox(b, bar, LOW);
    for (const bar of barsOf(k.doors)) for (const post of posts(bar)) addBox(b, post, POST);
    fill(walls, b);
    ctx.markDirty();
  }

  let wanted = false;
  let asking = false;
  async function ask(): Promise<void> {
    wanted = true;
    if (asking) return;
    asking = true;
    while (wanted) {
      wanted = false;
      const r = await wire.request<KnownWalls>('walls:parts', {});
      // no answer: the next event or the snapshot of a reconnect asks again
      if (r.ok) build({ walls: r.walls, low: r.low, doors: r.doors });
      await new Promise((done) => setTimeout(done, ASK_MS));
    }
    asking = false;
  }
  for (const event of ['snapshot', 'walls', 'mask']) wire.on(event, () => void ask());

  // ── The leaves of the doors in sight ──
  const leaves = new Map<string, THREE.Mesh>();
  function showDoors(): void {
    const now = new Map(sight.doors().filter((d) => gm || !fog.closed((d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2)).map((d) => [d.id, d]));
    let changed = false;
    for (const [id, m] of leaves) {
      if (now.has(id)) continue;
      m.removeFromParent();
      m.geometry.dispose();
      leaves.delete(id);
      changed = true;
    }
    for (const [id, d] of now) {
      let m = leaves.get(id);
      const text = JSON.stringify(d);
      if (m && m.userData.text === text) continue;
      if (!m) leaves.set(id, (m = mesh(`map-door-${id}`)));
      const b = noBoxes();
      for (const bar of d.open ? openLeaves(d) : [d]) addBox(b, bar, d.secret && !d.open ? SECRET : d.gm ? KEPT : LEAF);
      fill(m, b);
      m.userData.text = text;
      m.userData.door = d;
      changed = true;
    }
    if (changed) ctx.markDirty();
  }
  sight.onChange(showDoors);
  fog.onChange(showDoors);

  const ray = new THREE.Raycaster();
  const at = (px: number, py: number): DoorView | null => {
    if (leaves.size === 0) return null;
    ray.ray.copy(ctx.rig.rayAt(px, py));
    // a wall before the door takes the click
    const hit = ray.intersectObjects([walls, ...leaves.values()], false)[0];
    return (hit?.object.userData.door as DoorView | undefined) ?? null;
  };
  ctx.input.layer({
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
  }, INPUT_ORDER);
}
