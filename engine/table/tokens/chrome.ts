// What every figurine has, whatever its kind: a base disc with a notch at its facing, and the rings that
// show which figurine is under the pointer, which is selected and which are marked.

import * as THREE from 'three';
import { layOn } from './math.ts';

export const BASE_HEIGHT = 0.05;
/** Radius of the top face of the shared base, before a figurine scales it to its own. */
const BASE_RADIUS = 0.3;
const BASE_FOOT = 0.32;
const BASE_SEGMENTS = 32;
/** The notch: how far it sticks out beyond the rim, its half-width, and how deep it is rooted in the disc. */
const NOTCH_OUT = 0.1;
const NOTCH_HALF = 0.09;
/** Share of the owner's colour the top face keeps: a dark centre inside a bright rim. */
const TOP_SHADE = 0.16;
/** The soft dark spot a figurine stands in, on any graphics setting: [radius against the base's own, darkness]. */
const SPOT_RINGS: readonly (readonly [number, number])[] = [[0, 0.75], [1, 0.75], [1.5, 0.5], [2.1, 0.2], [2.9, 0]];
const SPOT_SEGMENTS = 24;
/** Over all that lies on a map's floor: its lines, its fog, the pictures of flat things (objects/pictures.ts), metres. */
const SPOT_Y = 0.045;
/** How solid a ghost is: a hidden token on the GM's screen, a placement preview. The figure on the base takes the same. */
export const GHOST_OPACITY = 0.45;
/** A token whose character card has not arrived has no colour of its own yet. */
export const BARE_COLOR = '#8a8f98';
/** Rings lie just above the base. */
const RING_LIFT = 0.06;
/** Rings are drawn over the scene, just under the distance read-out. */
const RING_ORDER = 9;

export interface TokenBase {
  readonly mesh: THREE.Mesh;
  /** `radius` in metres. `ghost`: a hidden token on the GM's screen, a placement preview. */
  set(color: string, radius: number, ghost: boolean): void;
  dispose(): void;
}

/** Where a ring lies: the feet, and the unit normal of the surface under them (+Y when absent). */
export interface RingSpot { at: THREE.Vector3; radius: number; up?: THREE.Vector3 }

export interface Rings {
  readonly group: THREE.Group;
  setHover(at: THREE.Vector3 | null, radius: number, up?: THREE.Vector3): void;
  setSelected(at: THREE.Vector3 | null, radius: number, color: string, up?: THREE.Vector3): void;
  /** The four wedges round the figurine whose turn it is. */
  setTurn(at: THREE.Vector3 | null, radius: number, up?: THREE.Vector3): void;
  /** Thin rings of one named group, one per item. An empty list hides the group. */
  setMarks(group: string, items: Iterable<RingSpot>, color: number): void;
  dispose(): void;
}

/** The puck of the old wooden doll, resting on the floor, with a wedge at +Z that shows where the figurine faces. */
function buildBaseGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const shades: number[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const face = (p: readonly number[], q: readonly number[], r: readonly number[], shade = 1) => {
    normal.crossVectors(b.fromArray(q).sub(a.fromArray(p)), c.fromArray(r).sub(a)).normalize();
    for (const corner of [p, q, r]) {
      positions.push(corner[0], corner[1], corner[2]);
      normals.push(normal.x, normal.y, normal.z);
      shades.push(shade, shade, shade);
    }
  };
  // Cut the forward arc out of both caps and replace it with the notch. The old separate prism overlapped the
  // cylinder's cap, so their coplanar faces fought for every pixel at the join (especially on scaled-up bases).
  const angle = Math.asin(NOTCH_HALF / BASE_RADIUS);
  const arc = (radius: number, y: number) => Array.from({ length: BASE_SEGMENTS + 1 }, (_, i) => {
    const t = angle + (Math.PI * 2 - angle * 2) * i / BASE_SEGMENTS;
    return [Math.sin(t) * radius, y, Math.cos(t) * radius];
  });
  const top = arc(BASE_RADIUS, BASE_HEIGHT);
  const foot = arc(BASE_FOOT, 0);
  for (let i = 0; i < BASE_SEGMENTS; i++) face([0, BASE_HEIGHT, 0], top[i], top[i + 1], TOP_SHADE);
  face([0, BASE_HEIGHT, 0], top[BASE_SEGMENTS], top[0], TOP_SHADE);
  const tip = BASE_FOOT + NOTCH_OUT;
  face(top[BASE_SEGMENTS], [0, BASE_HEIGHT, tip], top[0]);
  top.push([0, BASE_HEIGHT, tip]);
  foot.push([0, 0, tip]);
  for (let i = 0; i < top.length; i++) {
    const j = (i + 1) % top.length;
    face([0, 0, 0], foot[j], foot[i]);
    face(top[i], foot[i], foot[j]);
    face(top[i], foot[j], top[j]);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

/** A disc whose darkness is in its corners: no texture to draw or to load. */
function buildSpotGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  const across = SPOT_SEGMENTS + 1;
  SPOT_RINGS.forEach(([r, dark], ring) => {
    for (let i = 0; i < across; i++) {
      const t = (i / SPOT_SEGMENTS) * Math.PI * 2;
      positions.push(Math.sin(t) * r * BASE_RADIUS, SPOT_Y, Math.cos(t) * r * BASE_RADIUS);
      colors.push(0, 0, 0, dark);
      if (ring === 0 || i === SPOT_SEGMENTS) continue;
      const out = ring * across + i;
      const inner = out - across;
      index.push(inner, out, out + 1);
      if (ring > 1) index.push(inner, out + 1, inner + 1);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}

// One geometry for every base and one material per colour, both counted: the last base to go takes them along,
// so a table that was filled and emptied holds nothing on the graphics card.
let baseGeometry: THREE.BufferGeometry | null = null;
let spotGeometry: THREE.BufferGeometry | null = null;
let spotMaterial: THREE.MeshBasicMaterial | null = null;
let baseUses = 0;
const baseMaterials = new Map<string, { material: THREE.MeshStandardMaterial; uses: number }>();

/** Triangles of one base, for the layer's statistics. */
export const BASE_TRIANGLES = BASE_SEGMENTS * 4 + 8 + SPOT_SEGMENTS * (SPOT_RINGS.length * 2 - 3);

const materialKey = (color: string, ghost: boolean) => `${color.toLowerCase()}${ghost ? ' ghost' : ''}`;

function acquireMaterial(color: string, ghost: boolean): THREE.MeshStandardMaterial {
  const key = materialKey(color, ghost);
  let entry = baseMaterials.get(key);
  if (!entry) {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, color, roughness: 0.5 });
    if (ghost) Object.assign(material, { transparent: true, opacity: GHOST_OPACITY, depthWrite: false });
    entry = { material, uses: 0 };
    baseMaterials.set(key, entry);
  }
  entry.uses += 1;
  return entry.material;
}

function releaseMaterial(key: string): void {
  const entry = baseMaterials.get(key);
  if (!entry) return;
  entry.uses -= 1;
  if (entry.uses > 0) return;
  entry.material.dispose();
  baseMaterials.delete(key);
}

export function createBase(): TokenBase {
  baseGeometry ??= buildBaseGeometry();
  spotGeometry ??= buildSpotGeometry();
  spotMaterial ??= new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
  baseUses += 1;
  let key = materialKey(BARE_COLOR, false);
  const mesh = new THREE.Mesh(baseGeometry, acquireMaterial(BARE_COLOR, false));
  mesh.name = 'token-base';
  mesh.receiveShadow = true;
  // it goes, turns and hides with the base, and nobody can point at it
  const spot = new THREE.Mesh(spotGeometry, spotMaterial);
  spot.name = 'token-spot';
  spot.raycast = () => {};
  mesh.add(spot);
  let disposed = false;
  return {
    mesh,
    set(color, radius, ghost) {
      if (disposed) return;
      const next = materialKey(color, ghost);
      if (next !== key) {
        mesh.material = acquireMaterial(color, ghost);
        releaseMaterial(key);
        key = next;
      }
      mesh.scale.set(radius / BASE_RADIUS, 1, radius / BASE_RADIUS);
      spot.visible = !ghost;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      releaseMaterial(key);
      baseUses -= 1;
      if (baseUses > 0) return;
      baseGeometry?.dispose();
      baseGeometry = null;
      spotGeometry?.dispose();
      spotGeometry = null;
      spotMaterial?.dispose();
      spotMaterial = null;
    },
  };
}

/** Four flat wedges at the corners of a base of radius 1, their points to it, each in a white edge: the 2D map has the same (engine2d/tokens/paint.ts). */
function buildTurnGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  for (const [tip, out, half, color] of [[1.42, 2.06, 0.42, new THREE.Color('#fff6f0')], [1.54, 1.99, 0.29, new THREE.Color('#e0654f')]] as const) {
    for (const at of [1, 3, 5, 7]) {
      const x = Math.sin(at * Math.PI / 4);
      const z = Math.cos(at * Math.PI / 4);
      positions.push(x * tip, 0, z * tip, x * out + z * half, 0, z * out - x * half, x * out - z * half, 0, z * out + x * half);
      for (let i = 0; i < 3; i++) colors.push(color.r, color.g, color.b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

export function createRings(): Rings {
  const group = new THREE.Group();
  group.name = 'token-rings';
  const overlay = (color: number, opacity = 1) => new THREE.MeshBasicMaterial({
    color, opacity, side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true, toneMapped: false,
  });
  // radii in units of a base radius: a ring is scaled to the figurine it lies around
  const flatRing = (inner: number, outer: number, segments: number) => new THREE.RingGeometry(inner, outer, segments).rotateX(-Math.PI / 2);
  const ring = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = RING_ORDER;
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  };
  // a ring lies on the surface under the feet: lifted along its normal, its plane turned into the surface
  const lay = (mesh: THREE.Mesh, at: THREE.Vector3 | null, radius: number, up?: THREE.Vector3) => {
    mesh.visible = at !== null;
    if (!at) return;
    const spot = layOn([at.x, at.y, at.z], up ? [up.x, up.y, up.z] : undefined, RING_LIFT);
    mesh.position.fromArray(spot.p);
    mesh.quaternion.fromArray(spot.q);
    mesh.scale.set(radius, 1, radius);
  };

  const hoverMaterial = overlay(0xffffff, 0.7);
  const hover = ring(flatRing(1.12, 1.22, 48), hoverMaterial);
  const selectedMaterial = overlay(0xffffff);
  const selected = ring(flatRing(1.28, 1.44, 48), selectedMaterial);
  const turnMaterial = overlay(0xffffff);
  turnMaterial.vertexColors = true;
  const turn = ring(buildTurnGeometry(), turnMaterial);
  turn.name = 'token-turn';
  let selectedColor = '';
  const white = new THREE.Color(0xffffff);
  const markGeometry = flatRing(1.05, 1.16, 40);
  const marks = new Map<string, { material: THREE.MeshBasicMaterial; meshes: THREE.Mesh[] }>();

  return {
    group,
    setHover: (at, radius, up) => lay(hover, at, radius, up),
    setSelected(at, radius, color, up) {
      lay(selected, at, radius, up);
      if (!at || color === selectedColor) return;
      selectedColor = color;
      selectedMaterial.color.set(color).lerp(white, 0.25);
    },
    setTurn: (at, radius, up) => lay(turn, at, radius, up),
    setMarks(name, items, color) {
      let entry = marks.get(name);
      if (!entry) {
        entry = { material: overlay(color), meshes: [] };
        marks.set(name, entry);
      }
      entry.material.color.setHex(color);
      let used = 0;
      for (const item of items) {
        const mesh = entry.meshes[used] ?? ring(markGeometry, entry.material);
        entry.meshes[used] = mesh;
        lay(mesh, item.at, item.radius, item.up);
        used += 1;
      }
      for (let i = used; i < entry.meshes.length; i++) entry.meshes[i].visible = false;
    },
    dispose() {
      group.removeFromParent();
      group.clear();
      hover.geometry.dispose();
      selected.geometry.dispose();
      markGeometry.dispose();
      turn.geometry.dispose();
      turnMaterial.dispose();
      hoverMaterial.dispose();
      selectedMaterial.dispose();
      for (const entry of marks.values()) entry.material.dispose();
      marks.clear();
    },
  };
}
