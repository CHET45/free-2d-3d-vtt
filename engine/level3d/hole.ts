// A round hole in what stands before a figurine: the walls of a level out of a file are told from nothing else, so what is
// cut is told by its place. It is a cone from the eye round the figure, on the eye's side of it, over a low stub that keeps
// the plan of the walls to be read. The materials leave those pixels out (three products a pixel, and only while a hole is
// open: the program without it comes back when it closes), and the rays of the pointer pass by the same measure. What one
// walks on, a flight of stairs above all, stays whole (climb.ts).
//
// The inside of a wall shows where it is cut: there its back faces are drawn, flat and in the colour of the dark, so that
// the cut is closed and tells nothing of a wall nobody saw. What is behind is drawn as it is, the dark of the fog included;
// the shadows and the sight know nothing of it.

import * as THREE from 'three';
import { FOG_COLOR } from '../fog/color.ts';
import { WALKED } from '../surfaces.ts';
import { keeps } from './climb.ts';
import type { Climb } from './climb.ts';

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

/** The wall that stays before a figure: up to so much of its height, and never higher than this, metres. */
const STUB = 0.55;
const STUB_MOST = 1;
/** The hole is so much wider than half the figure's height, metres. */
const ROOM = 0.9;
/** A wall is before the figure when it is nearer than its middle by this, metres over the floor. */
const BEFORE = 0.2;
/** The eye so near to right over the figure has no wall before it, metres. */
const OVER = 0.3;

/** The inside of a wall that goes on past the figure is closed so far in, metres. */
const DEEP = 1.5;
/** A mesh this near to where the hole cuts is ready for it: the eye and the figure move on between two looks, metres. */
const NEAR = 0.5;
/** The same of the stub, for a step he goes down, metres. */
const LOWER = 0.2;
/** A point of its rim is a little within it, a part of the way out. */
const RIM = 0.98;
/** No lid over the figure is as good as one so high, metres. */
const FAR = 1e4;

const MAIN = 'void main() {';
/** Within the circle `act` is done with what is cut and with how far before the figure it is; without it, `out`. */
const lines = (act: string, out = ''): string => `uniform vec4 seeAt;
uniform vec4 seeUp;
uniform vec4 seeBack;
uniform vec4 seeX;
uniform vec4 seeZ;
uniform highp sampler2D seeWalk;
uniform float seeLow;
${MAIN}
	vec2 seeOff = gl_FragCoord.xy - seeAt.xy;
	if ( dot( seeOff, seeOff ) < seeAt.z ) {
		vec4 seeP = vec4( gl_FragCoord.xy, 1.0, gl_FragCoord.w );
		float seeFront = dot( seeBack, seeP );
		float seeOver = dot( seeUp, seeP );
		bool seeCut = seeFront > 0.0 && seeOver > 0.0 && seeOver < seeAt.w * gl_FragCoord.w;
		if ( seeCut ) {
			vec4 seeKept = texture2D( seeWalk, vec2( dot( seeX, seeP ), dot( seeZ, seeP ) ) / gl_FragCoord.w );
			float seeY = seeLow + seeOver / gl_FragCoord.w;
			seeCut = ( seeY <= seeKept.x || seeY >= seeKept.y ) && ( seeY <= seeKept.z || seeY >= seeKept.w );
		}
		${act}
	}${out}
`;
const CUT = lines('if ( seeCut ) discard;');
const INSIDE = lines(`if ( seeCut || seeFront < ${(-DEEP).toFixed(1)} * gl_FragCoord.w ) discard;`, ' else discard;');

/** The one the hole is made for: his feet, his height and what is over him that stays whole, a floor or a ceiling, metres. */
export interface Figure { feet: THREE.Vector3; height: number; lid: number }

export interface Hole {
  /** Where it is for this eye on a canvas of so many pixels; `share`: how much of its width is open. */
  aim(camera: THREE.PerspectiveCamera, width: number, height: number, figure: Figure, share: number): void;
  /** What one walks on, which is never cut, on the storey of the figure from the next aim on; null: nobody knows. */
  walk(climb: Climb | null): void;
  /** Whether a wall at a point would be cut, the hole full open. */
  cuts(p: THREE.Vector3): boolean;
  /** A point of its rim beside the figure, at an angle from the right hand of the eye, into `out`. */
  rim(out: THREE.Vector3, angle: number): THREE.Vector3;
  /** What stands before the figure of what is under these is drawn with the hole from now on: said anew as he and the eye move, for what is far from it costs nothing; null: nothing is. */
  open(roots: Iterable<THREE.Object3D> | null): void;
}

/** The spans as the video card reads them: the place of a point along the sides of the grid, each from 0 to 1. */
function textureOf({ spans, nx, nz }: Pick<Climb, 'spans' | 'nx' | 'nz'>): THREE.DataTexture {
  const map = new THREE.DataTexture(spans, nx, nz, THREE.RGBAFormat, THREE.FloatType);
  map.needsUpdate = true;
  return map;
}
/** A grid where nothing is walked on. */
const NOWHERE: Climb = { x: 0, z: 0, cell: 1, nx: 1, nz: 1, spans: new Float32Array([1, 0, 1, 0]) };

/** All under a root but the things of the table one may walk on, which hang in the group of their level. */
export function eachPart(o: THREE.Object3D, each: (o: THREE.Object3D) => void): void {
  if (o.userData[WALKED] === true) return;
  each(o);
  for (const child of o.children) eachPart(child, each);
}

export function createHole(): Hole {
  const uniforms = {
    /** The middle, pixels, the square of the radius, and how far over the stub the lid is, metres. */
    seeAt: { value: new THREE.Vector4() },
    /** What a pixel is multiplied by for its height over the stub and for how far on the eye's side it is, both by its depth. */
    seeUp: { value: new THREE.Vector4() },
    seeBack: { value: new THREE.Vector4() },
    /** The same for its place on the grid of what one walks on, and how high the stub is, world metres. */
    seeX: { value: new THREE.Vector4() },
    seeZ: { value: new THREE.Vector4() },
    seeWalk: { value: textureOf(NOWHERE) },
    seeLow: { value: 0 },
  };
  let walked = NOWHERE;
  const eye = new THREE.Vector3();
  const back = new THREE.Vector3();
  const middle = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const [east, south] = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1)];
  const [right, upright] = [new THREE.Vector3(), new THREE.Vector3()];
  const v = new THREE.Vector3();
  const toClip = new THREE.Matrix4();
  let [low, high, wide, tall, room, radius] = [0, 0, 0, 0, 0, 0];

  /** The place of a point along a direction from `zero`, as a product with (x, y, 1, 1 / depth) of its pixel. */
  function along(out: THREE.Vector4, dir: THREE.Vector3, zero: number, camera: THREE.PerspectiveCamera): void {
    const p = camera.projectionMatrix.elements;
    v.copy(dir).transformDirection(camera.matrixWorldInverse);
    out.set(2 * v.x / (wide * p[0]), 2 * v.y / (tall * p[5]), v.x * (p[8] - 1) / p[0] + v.y * (p[9] - 1) / p[5] - v.z, dir.dot(eye) - zero);
  }
  /** The pixel of a point; false: it is behind the eye. */
  function pixel(p: THREE.Vector3): boolean {
    v.copy(p).applyMatrix4(toClip);
    v.set((v.x + 1) * wide / 2, (v.y + 1) * tall / 2, v.z);
    return v.z < 1;
  }

  // a wall stands on a floor: its underside, seen from within, lies on it
  const inside = new THREE.MeshBasicMaterial({ color: FOG_COLOR, side: THREE.BackSide, fog: false, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -2 });
  inside.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader.replace(MAIN, INSIDE);
  };
  const part = new THREE.Vector4();
  const linings = new Map<THREE.Mesh, THREE.Mesh>();
  function line(mesh: THREE.Mesh): void {
    const lining = new THREE.Mesh(mesh.geometry, inside);
    lining.raycast = () => {};
    lining.layers.mask = mesh.layers.mask;
    // after the scene, which hides most of it, and in no more of the picture than the circle: a wall may fill the screen
    lining.renderOrder = 1;
    lining.onBeforeRender = (renderer) => {
      const { x, y, z } = uniforms.seeAt.value;
      const r = Math.ceil(Math.sqrt(z));
      renderer.state.setScissorTest(true);
      renderer.state.scissor(part.set(Math.floor(x) - r, Math.floor(y) - r, 2 * r + 1, 2 * r + 1));
    };
    lining.onAfterRender = (renderer) => renderer.state.setScissorTest(false);
    mesh.add(lining);
    lining.updateMatrixWorld(true);
    linings.set(mesh, lining);
  }

  const box = new THREE.Box3();
  const ray = new THREE.Ray();
  /** Whether something of a mesh may be cut, now or a moment later: it stands over the stub and not far from the line from the figure to the eye. */
  function meets(mesh: THREE.Mesh): boolean {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    box.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld);
    if (box.isEmpty() || box.max.y <= low - LOWER) return false;
    if (box.expandByScalar(room + NEAR).containsPoint(middle)) return true;
    ray.origin.copy(middle);
    ray.direction.subVectors(eye, middle).normalize();
    return ray.intersectBox(box, v) !== null && v.distanceTo(middle) <= eye.distanceTo(middle);
  }

  const taught = new WeakSet<THREE.Material>();
  let drawn = new Set<THREE.Material>();
  function teach(m: THREE.Material): void {
    if (taught.has(m)) return;
    taught.add(m);
    const [hook, key] = [m.onBeforeCompile, m.customProgramCacheKey];
    m.onBeforeCompile = (shader: Shader, renderer) => {
      hook.call(m, shader, renderer);
      // three keeps one set of uniforms for all the programs of a material
      Object.assign(shader.uniforms, uniforms);
      if (drawn.has(m)) shader.fragmentShader = shader.fragmentShader.replace(MAIN, CUT);
    };
    // the key the material had, which may be the text of the hook it had
    const was = Object.create(m, { onBeforeCompile: { value: hook } }) as THREE.Material;
    m.customProgramCacheKey = () => key.call(was) + (drawn.has(m) ? '|hole' : '');
  }

  return {
    aim(camera, width, height, { feet, height: size, lid }, share) {
      [wide, tall] = [width, height];
      eye.setFromMatrixPosition(camera.matrixWorld);
      toClip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      low = feet.y + Math.min(STUB_MOST, size * STUB);
      high = lid;
      room = size / 2 + ROOM;
      right.setFromMatrixColumn(camera.matrixWorld, 0);
      upright.setFromMatrixColumn(camera.matrixWorld, 1);
      back.subVectors(eye, feet).setY(0);
      const away = back.length();
      back.divideScalar(away || 1);
      middle.copy(feet).setY(feet.y + size / 2);
      const depth = v.copy(middle).applyMatrix4(camera.matrixWorldInverse).z * -1;
      radius = away > OVER && depth > 0 ? room * camera.projectionMatrix.elements[5] * tall / 2 / depth : 0;
      pixel(middle);
      uniforms.seeAt.value.set(v.x, v.y, (radius * share) ** 2, Math.min(high - low, FAR));
      along(uniforms.seeUp.value, up, low, camera);
      along(uniforms.seeBack.value, back, back.dot(feet) + BEFORE, camera);
      const { x, z, cell, nx, nz } = walked;
      along(uniforms.seeX.value, east, x, camera);
      along(uniforms.seeZ.value, south, z, camera);
      uniforms.seeX.value.divideScalar(cell * nx);
      uniforms.seeZ.value.divideScalar(cell * nz);
      uniforms.seeLow.value = low;
    },
    walk(climb) {
      if (walked === (climb ?? NOWHERE)) return;
      walked = climb ?? NOWHERE;
      uniforms.seeWalk.value.dispose();
      uniforms.seeWalk.value = textureOf(walked);
    },
    cuts(p) {
      if (radius === 0 || p.y <= low || p.y >= high || back.dot(p) <= back.dot(middle) + BEFORE || keeps(walked, p) || !pixel(p)) return false;
      const { x, y } = uniforms.seeAt.value;
      return (v.x - x) ** 2 + (v.y - y) ** 2 < radius ** 2;
    },
    rim: (out, angle) => out.copy(middle).addScaledVector(right, Math.cos(angle) * room * RIM).addScaledVector(upright, Math.sin(angle) * room * RIM),
    open(roots) {
      const now = new Set<THREE.Material>(roots === null ? [] : drawn);
      const lined = new Set<THREE.Mesh>();
      for (const root of roots ?? []) {
        eachPart(root, (o) => {
          if (!(o instanceof THREE.Mesh) || o.material === inside) return;
          const materials = [o.material].flat() as THREE.Material[];
          // the copies of an instanced mesh are not told apart
          const many = o instanceof THREE.InstancedMesh;
          if (!many && !meets(o)) return;
          for (const m of materials) now.add(m);
          if (!many && materials.every((m) => !m.transparent)) lined.add(o);
        });
      }
      for (const [mesh, lining] of linings) {
        if (lined.has(mesh)) continue;
        lining.removeFromParent();
        linings.delete(mesh);
      }
      for (const mesh of lined) if (!linings.has(mesh)) line(mesh);
      const was = drawn;
      drawn = now;
      for (const m of now) teach(m);
      for (const m of [...was, ...now]) if (was.has(m) !== now.has(m)) m.needsUpdate = true;
    },
  };
}
