// The three.js drawing of the dice layer: its own small renderer, scene and camera on a transparent canvas, so the
// game scene is never touched. Meshes are the solids of shapes.ts with every face's number painted into one texture
// per kind and look; the high preset adds a soft shadow on an invisible floor and reflections from a room light probe.

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { uiScale } from '../shell/ui-scale.ts';
import type { DiceView } from './layer.ts';
import { MATERIAL_LOOK, type DiceLook } from './look.ts';
import { cross, dot, len, sub } from './math.ts';
import { faceLabel, labelText, shapeOf, type LabelStyle, type ShapeKind } from './shapes.ts';

const CELL = 128;
/** The camera: nearly straight down, so the top face is the one that faces the player; tilted enough to see solids. */
const FOV = 30;
const CAMERA = new THREE.Vector3(0, 15, 4.2);

interface Kit { geometry: THREE.BufferGeometry; texture: THREE.CanvasTexture }

/** Paints the number of every face of a die into one atlas; one cell a face. */
function paintAtlas(kind: ShapeKind, style: LabelStyle, look: DiceLook): { canvas: HTMLCanvasElement; cols: number; rows: number } {
  const s = shapeOf(kind);
  const n = s.faces.length;
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const canvas = document.createElement('canvas');
  canvas.width = cols * CELL;
  canvas.height = rows * CELL;
  const g = canvas.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = look.body;
  g.fillRect(0, 0, canvas.width, canvas.height);
  const grain = MATERIAL_LOOK[look.material].grain;
  if (grain !== 'none') {
    // a fixed pattern, so the same look always looks the same
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    g.globalAlpha = grain === 'speckle' ? 0.18 : 0.12;
    for (let i = 0; i < (grain === 'speckle' ? 900 : 60); i++) {
      g.fillStyle = rnd() < 0.5 ? '#000' : '#fff';
      if (grain === 'speckle') g.fillRect(rnd() * canvas.width, rnd() * canvas.height, 2, 2);
      else g.fillRect(0, rnd() * canvas.height, canvas.width, 1 + rnd() * 3);
    }
    g.globalAlpha = 1;
  }
  g.fillStyle = look.digits;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  s.faces.forEach((f, i) => {
    const cx = ((i % cols) + 0.5) * CELL;
    const cy = (Math.floor(i / cols) + 0.5) * CELL;
    const right = cross(f.up, f.normal);
    const far = Math.max(...f.verts.map((v) => len(sub(s.verts[v], f.center))));
    const half = CELL * 0.48;
    if (s.readDown) {
      // the d4: a number at each corner, its top toward the corner
      f.verts.forEach((v, k) => {
        const d = sub(s.verts[v], f.center);
        const u = dot(d, right) / far;
        const w = dot(d, f.up) / far;
        g.save();
        g.translate(cx + u * half * 0.58, cy - w * half * 0.58);
        g.rotate(Math.atan2(u, w));
        g.font = `bold ${Math.round(CELL * 0.2)}px system-ui, sans-serif`;
        g.fillText(labelText(kind, style, faceLabel(s, i, k)), 0, 0);
        g.restore();
      });
      return;
    }
    const text = labelText(kind, style, faceLabel(s, i));
    // the inscribed circle of the face, relative to its corners' reach
    const inner = Math.min(...f.verts.map((v, k) => {
      const a = s.verts[v];
      const b = s.verts[f.verts[(k + 1) % f.verts.length]];
      const e = sub(b, a);
      const t = Math.max(0, Math.min(1, dot(sub(f.center, a), e) / dot(e, e)));
      return len(sub(f.center, [a[0] + e[0] * t, a[1] + e[1] * t, a[2] + e[2] * t]));
    })) / far;
    const digits = text.replace('.', '').length;
    const size = half * inner * (digits > 1 ? 1.05 : 1.35);
    g.font = `bold ${Math.round(size)}px system-ui, sans-serif`;
    // a kite (d10) carries its number nearer the wide end
    const lift = kind === 10 ? -0.12 * half : 0;
    g.fillText(text, cx, cy - lift);
  });
  return { canvas, cols, rows };
}

function buildGeometry(kind: ShapeKind, cols: number, rows: number): THREE.BufferGeometry {
  const s = shapeOf(kind);
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  s.faces.forEach((f, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const right = cross(f.up, f.normal);
    const far = Math.max(...f.verts.map((v) => len(sub(s.verts[v], f.center))));
    const uvOf = (v: number): [number, number] => {
      const d = sub(s.verts[v], f.center);
      const u = (dot(d, right) / far) * 0.48;
      const w = (dot(d, f.up) / far) * 0.48;
      return [(col + 0.5 + u) / cols, 1 - (row + 0.5 - w) / rows];
    };
    for (let k = 1; k < f.verts.length - 1; k++) {
      for (const v of [f.verts[0], f.verts[k], f.verts[k + 1]]) {
        pos.push(...s.verts[v]);
        nor.push(...f.normal);
        uv.push(...uvOf(v));
      }
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * A page that is put away (`pagehide`) gives its context back at once instead of waiting for the collector, and a
 * context the browser takes away (`webglcontextlost`) is reported by `lost()`; the layer makes a new view on the
 * next throw either way.
 */
export function createDiceView(o: { antialias: boolean }): DiceView {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: o.antialias, powerPreference: 'default' });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const canvas = renderer.domElement;
  canvas.className = 'dice-canvas';
  let isLost = false;
  let disposed = false;
  const onLost = (e: Event): void => {
    // no restore is asked for: the layer replaces a lost view with a new one on the next throw
    e.preventDefault();
    isLost = true;
  };
  canvas.addEventListener('webglcontextlost', onLost);
  const onPageHide = (): void => {
    isLost = true;
    renderer.forceContextLoss();
  };
  window.addEventListener('pagehide', onPageHide);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const env = pmrem.fromScene(room, 0.04);
  scene.environment = env.texture;
  room.dispose();
  pmrem.dispose();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x404048, 0.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.bias = -0.0008;
  // the whole tray: a wide strip is about 35 units across at floor level
  Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 12, bottom: -12, near: 1, far: 40 });
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun, sun.target);
  const floorGeometry = new THREE.PlaneGeometry(200, 200);
  const floorMaterial = new THREE.ShadowMaterial({ opacity: 0.32 });
  const floor = new THREE.Mesh(floorGeometry, floorMaterial);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const camera = new THREE.PerspectiveCamera(FOV, 2, 0.5, 100);
  camera.position.copy(CAMERA);
  camera.lookAt(0, 0, 0);

  const kits = new Map<string, Kit>();
  /** One group per throw: its meshes and their materials (shared geometry and textures live in `kits`). */
  const groups = new Map<number, { group: THREE.Group; meshes: THREE.Mesh[]; materials: THREE.MeshStandardMaterial[] }>();
  let nextGroup = 1;
  let center = new THREE.Vector3();
  let width = 0;
  let height = 0;

  const kitFor = (kind: ShapeKind, style: LabelStyle, look: DiceLook): Kit => {
    const key = `${kind}|${style}|${look.body}|${look.digits}|${look.material}`;
    let kit = kits.get(key);
    if (!kit) {
      const atlas = paintAtlas(kind, style, look);
      const texture = new THREE.CanvasTexture(atlas.canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      kit = { geometry: buildGeometry(kind, atlas.cols, atlas.rows), texture };
      kits.set(key, kit);
    }
    return kit;
  };

  /** Where a ray through a point of the screen meets the floor. */
  const onFloor = (x: number, y: number): THREE.Vector3 => {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(x, y), camera);
    const hit = new THREE.Vector3();
    ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit);
    return hit;
  };

  const removeGroup = (id: number): void => {
    const g = groups.get(id);
    if (!g) return;
    scene.remove(g.group);
    for (const mat of g.materials) mat.dispose();
    groups.delete(id);
  };

  return {
    canvas,
    resize(w, h) {
      if (w !== width || h !== height) {
        width = w;
        height = h;
        renderer.setSize(w, h, false);
        camera.aspect = w / Math.max(1, h);
        camera.updateProjectionMatrix();
      }
      camera.updateMatrixWorld();
      // the near edge is the narrow one; a die stands about a unit tall, so the far edge keeps room for its top
      const near = onFloor(1, -1);
      const far = onFloor(0, 1);
      center = new THREE.Vector3(0, 0, (near.z + far.z) / 2);
      sun.target.position.copy(center);
      sun.position.set(center.x + 5, 14, center.z + 7);
      return { halfX: Math.max(2, Math.abs(near.x) - 0.3), halfZ: Math.max(1.5, (near.z - far.z) / 2 - 0.9) };
    },
    add(dice, look, quality, scale, at) {
      // the preset of the newest throw sets the renderer's: a change of «Качество» shows from the next throw
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality === 'high' ? 1.5 : 1) * uiScale());
      renderer.setSize(width, height, false);
      renderer.shadowMap.enabled = quality === 'high';
      sun.castShadow = quality === 'high';
      floor.visible = quality === 'high';
      const m = MATERIAL_LOOK[look.material];
      const group = new THREE.Group();
      group.position.set(center.x + at.x, 0, center.z + at.z);
      group.scale.setScalar(scale);
      const materials: THREE.MeshStandardMaterial[] = [];
      const meshes = dice.map((d) => {
        const kit = kitFor(d.kind, d.style, look);
        const mat = new THREE.MeshStandardMaterial({
          map: kit.texture,
          roughness: m.roughness,
          metalness: m.metalness,
          transparent: m.opacity < 1,
          opacity: m.opacity,
          envMapIntensity: quality === 'high' ? 1 : 0.6,
        });
        materials.push(mat);
        const mesh = new THREE.Mesh(kit.geometry, mat);
        mesh.castShadow = quality === 'high';
        group.add(mesh);
        return mesh;
      });
      scene.add(group);
      const id = nextGroup++;
      groups.set(id, { group, meshes, materials });
      return id;
    },
    pose(id, i, p, q) {
      const mesh = groups.get(id)?.meshes[i];
      if (!mesh) return;
      mesh.position.set(p[0], p[1], p[2]);
      mesh.quaternion.set(q[0], q[1], q[2], q[3]);
    },
    settle(id, kept) {
      const g = groups.get(id);
      if (!g) return;
      kept.forEach((k, i) => {
        const mat = g.materials[i];
        if (k || !mat) return;
        mat.transparent = true;
        mat.opacity = 0.35;
        mat.needsUpdate = true;
      });
    },
    remove: removeGroup,
    render() {
      if (isLost || disposed) return;
      renderer.render(scene, camera);
    },
    lost: () => isLost,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const id of [...groups.keys()]) removeGroup(id);
      for (const kit of kits.values()) {
        kit.geometry.dispose();
        kit.texture.dispose();
      }
      kits.clear();
      floorGeometry.dispose();
      floorMaterial.dispose();
      env.dispose();
      sun.shadow.map?.dispose();
      renderer.dispose();
      canvas.removeEventListener('webglcontextlost', onLost);
      window.removeEventListener('pagehide', onPageHide);
    },
  };
}
