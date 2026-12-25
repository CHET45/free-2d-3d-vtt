// engine/world/sun-shadows.ts
// The sun's shadows as two cached maps. The scene's map is the sun's own: everything the scene built that casts (marked
// with SCENE_CASTER_LAYER by `markScene`), over the whole map, rendered only when the scene changes (a door, a wall the
// cutaway flipped, a casting ambient loop, the settings). The moving map belongs to a second light of the same
// direction and no intensity: only what the table adds (figurines, rigs, table objects, effects), over a square that
// follows the view (shadow-fit.ts), rendered when one of them moves or the square moves. Every material shades the
// sun with the darker of the two maps (`patchShadowPair`), so a figurine's shadow falls into the scene's as one.
//
// The passes are three.js's own (`WebGLShadowMap.render`), told which light to render and which casters count: the
// scene's map sees the scene's layer only; the moving map sees every layer while the scene's casters stand aside for
// the pass. Hiding a map part from the view (engine/parts.ts) never touches the scene's map.

import * as THREE from 'three';
import { fitFor, needRect, type Fit, type Rect } from './shadow-fit.ts';

/** The layer of the scene's casters: the scene's map draws them alone. */
export const SCENE_CASTER_LAYER = 30;
/**
 * How far from the camera the moving map follows the view: REACH_TIMES the distance to what the camera looks at, within
 * MOVING_NEAR_M and MOVING_FAR_M. Past it the scene's map alone shades: a figurine that far is a few pixels tall.
 */
export const MOVING_FAR_M = 90;
export const MOVING_NEAR_M = 25;
export const REACH_TIMES = 3;
/** Room above and below the scene's box for what the table adds (a leaping rig), metres. */
const HEADROOM_M = 20;
/** Room for what stands on the highest floor of a map, metres. */
const FLOOR_ROOM_M = 5;

/** The start of the directional lights' loop (the source keeps blank lines that the build drops). */
const PAIR_BEFORE = /\t#pragma unroll_loop_start\s*\n\s*for \( int i = 0; i < NUM_DIR_LIGHTS; i \+\+ \) \{/;
const PAIR_LINE = '#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )';
const PAIR_ARGS = (i: number) =>
  `directionalShadowMap[ ${i} ], directionalLightShadows[ ${i} ].shadowMapSize, directionalLightShadows[ ${i} ].shadowIntensity, directionalLightShadows[ ${i} ].shadowBias, directionalLightShadows[ ${i} ].shadowRadius, vDirectionalShadowCoord[ ${i} ]`;

/**
 * Teaches every lit material the sun's pair of maps: the first two directional lights that cast are the sun and its
 * moving map, and both shade with the darker of their two maps. A scene adds no directional light that casts. A sun
 * shadow of no strength (shadows turned off after they were on, lights.ts) samples neither map.
 */
export function patchShadowPair(): void {
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  if (chunk.includes('sunPairShadow')) return;
  if (!PAIR_BEFORE.test(chunk) || chunk.split(PAIR_LINE).length !== 2) throw new Error('sun-shadows: three.js lights chunk changed; update patchShadowPair');
  THREE.ShaderChunk.lights_fragment_begin = chunk
    .replace(PAIR_BEFORE, (loop) => `\t#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS >= 2
\tfloat sunPairShadow = receiveShadow && directionalLightShadows[ 0 ].shadowIntensity > 0.0 ? min( getShadow( ${PAIR_ARGS(0)} ), getShadow( ${PAIR_ARGS(1)} ) ) : 1.0;
\t#endif
${loop}`)
    .replace(PAIR_LINE, `#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS >= 2 && ( UNROLLED_LOOP_INDEX < 2 )
\t\tdirectLight.color *= directLight.visible ? sunPairShadow : 1.0;
\t\t#elif defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )`);
}

export interface SunShadows {
  /** The light of the moving map: the sun's direction, no light of its own. */
  readonly moving: THREE.DirectionalLight;
  /** Everything under `root` that casts now is the scene's: called once, after the scene is built. */
  markScene(root: THREE.Object3D): void;
  /** The sun stands elsewhere now: both maps are fitted to it again and due. */
  aim(): void;
  /** Before a render: which maps to render with it. The moving map is also due when its square moved (`fit`). */
  due(scene: boolean, moving: boolean): void;
  /**
   * Moves the moving map's square to the view when the view left it; true when it moved (the map is then due). `focus`:
   * metres from the camera to what it looks at.
   */
  fit(camera: THREE.PerspectiveCamera, focus: number): boolean;
  /** Something that casts stands as high as `top` (world metres) from now on: a floor of a map the viewer came to know. */
  raise(top: number): void;
  /** Passes rendered since the page loaded, and the square of the moving map (sun space, metres). */
  stats(): { scene: number; moving: number; fit: Fit | null };
}

/**
 * The pair of maps for `sun` over `bounds` (what is built, world metres). Takes over `renderer.shadowMap.render`: three
 * calls it on every render, and it renders only the maps `due` asked for.
 */
export function createSunShadows(renderer: THREE.WebGLRenderer, scene: THREE.Scene, sun: THREE.DirectionalLight, bounds: THREE.Box3): SunShadows {
  patchShadowPair();
  const moving = new THREE.DirectionalLight(0xffffff, 0);
  moving.name = 'sun-moving-shadows';
  moving.shadow.bias = sun.shadow.bias;
  moving.shadow.normalBias = sun.shadow.normalBias;
  moving.shadow.radius = sun.shadow.radius;
  moving.shadow.mapSize.copy(sun.shadow.mapSize);
  scene.add(moving, moving.target);

  // The sun's space: where the moving light looks from, the same until the sun stands elsewhere (`aim`)
  // a camera: its lookAt turns -z to the target, as the light shadow camera does
  const eye = new THREE.OrthographicCamera();
  const toSun = new THREE.Matrix4();
  const box = bounds.clone();
  box.min.y -= HEADROOM_M;
  box.max.y += HEADROOM_M;
  const sceneRect: Rect = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const v = new THREE.Vector3();
  const cam = moving.shadow.camera;
  const aim = (): void => {
    moving.position.copy(sun.position);
    moving.target.position.copy(sun.target.position);
    moving.updateMatrixWorld();
    moving.target.updateMatrixWorld();
    eye.position.copy(moving.position);
    eye.lookAt(moving.target.position);
    eye.updateMatrixWorld();
    toSun.copy(eye.matrixWorld).invert();
    Object.assign(sceneRect, { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
    let nearest = Infinity;
    let farthest = -Infinity;
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(toSun);
      sceneRect.minX = Math.min(sceneRect.minX, v.x);
      sceneRect.maxX = Math.max(sceneRect.maxX, v.x);
      sceneRect.minY = Math.min(sceneRect.minY, v.y);
      sceneRect.maxY = Math.max(sceneRect.maxY, v.y);
      // the camera looks down -z: depth is -z
      nearest = Math.min(nearest, -v.z);
      farthest = Math.max(farthest, -v.z);
    }
    cam.near = Math.max(0.1, nearest - 1);
    cam.far = farthest + 1;
  };
  aim();

  const sceneCasters: THREE.Object3D[] = [];
  const sceneEye = new THREE.Camera();
  sceneEye.layers.set(SCENE_CASTER_LAYER);
  const movingEye = new THREE.Camera();
  movingEye.layers.enableAll();
  let dueScene = true;
  let dueMoving = true;
  let current: Fit | null = null;
  const passes = { scene: 0, moving: 0 };
  const aside: THREE.Object3D[] = [];

  const shadowMap = renderer.shadowMap;
  const original = shadowMap.render.bind(shadowMap);
  shadowMap.render = (lights, root, camera) => {
    // shadows are off without a compile (lights.ts): nothing samples the maps, and what is due waits until they are on
    if (sun.shadow.intensity === 0) return;
    const sceneNow = dueScene && lights.includes(sun);
    const movingNow = dueMoving && lights.includes(moving);
    dueScene = false;
    dueMoving = false;
    if (sceneNow) {
      shadowMap.needsUpdate = true;
      original([sun], root, sceneEye);
      passes.scene++;
    }
    if (movingNow) {
      // the scene's casters stand aside: the moving map holds only what the table adds
      for (const o of sceneCasters) {
        if (!o.castShadow) continue;
        o.castShadow = false;
        aside.push(o);
      }
      try {
        shadowMap.needsUpdate = true;
        original([moving], root, movingEye);
        passes.moving++;
      } finally {
        for (const o of aside) o.castShadow = true;
        aside.length = 0;
      }
    }
    void camera;
  };

  const corners: Array<[number, number]> = Array.from({ length: 8 }, () => [0, 0]);
  return {
    moving,
    markScene(root) {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!(m.isMesh || (o as THREE.Line).isLine || (o as THREE.Points).isPoints) || !o.castShadow) return;
        o.layers.enable(SCENE_CASTER_LAYER);
        sceneCasters.push(o);
      });
      dueScene = true;
    },
    aim() {
      aim();
      current = null;
      dueScene = true;
      dueMoving = true;
    },
    due(sceneMap, movingMap) {
      // the moving map follows the sun: its size, and whether shadows are on at all
      if (moving.castShadow !== sun.castShadow) moving.castShadow = sun.castShadow;
      moving.shadow.intensity = sun.shadow.intensity;
      if (!moving.shadow.mapSize.equals(sun.shadow.mapSize)) {
        moving.shadow.mapSize.copy(sun.shadow.mapSize);
        moving.shadow.map?.dispose();
        moving.shadow.map = null;
        movingMap = true;
      }
      if (sceneMap) dueScene = true;
      if (movingMap) dueMoving = true;
    },
    raise(top) {
      const high = Math.max(bounds.max.y + HEADROOM_M, top + FLOOR_ROOM_M);
      if (high === box.max.y) return;
      box.max.y = high;
      aim();
      current = null;
      dueScene = dueMoving = true;
    },
    fit(camera, focus) {
      const far = Math.min(camera.far, MOVING_FAR_M, Math.max(MOVING_NEAR_M, REACH_TIMES * focus));
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      let k = 0;
      for (const d of [camera.near, far]) {
        const h = d * tan;
        const w = h * camera.aspect;
        for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          v.set(sx * w, sy * h, -d).applyMatrix4(camera.matrixWorld).applyMatrix4(toSun);
          corners[k][0] = v.x;
          corners[k][1] = v.y;
          k++;
        }
      }
      const need = needRect(corners, sceneRect);
      if (!need) return false;
      const next = fitFor(need, current, moving.shadow.mapSize.x);
      if (next === current) return false;
      current = next;
      cam.left = next.minX;
      cam.right = next.minX + next.size;
      cam.bottom = next.minY;
      cam.top = next.minY + next.size;
      cam.updateProjectionMatrix();
      dueMoving = true;
      return true;
    },
    stats: () => ({ ...passes, fit: current ? { ...current } : null }),
  };
}
