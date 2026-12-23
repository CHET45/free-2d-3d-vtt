// Rain and snow: one drawing each, a cloud of small cards in a cube that goes along with the view. The shader moves
// them, the cube is wrapped round the camera, so a drop stands still in the world while the camera turns; the page
// gives one clock and one position a frame. Under what the scene built nothing falls: a picture of the heights from
// straight above (`cover`), drawn when the weather comes and when the scene changes, holds the roofs even while the
// page hides them to look inside.
//
// Nothing here casts, is met by a ray or is written into the depth.

import * as THREE from 'three';

/** Cards at full detail (the setting «Частицы» takes its share). */
export const FLAKES = 3200;
/** The sides of the cube, metres: the smallest that holds what the camera looks at. */
export const CUBES = [28, 56, 112] as const;
/** The clock starts over after this many seconds: far from the numbers a float of the shader rounds. */
const CLOCK_S = 600;
/** The layer of what keeps the rain off; the camera of the heights sees it alone. */
export const COVER_LAYER = 28;
const COVER_PX = 1024;
/** The heights are drawn again at most this often, seconds: a scene that moves all the time must not cost a pass a frame. */
const COVER_EVERY_S = 0.7;

/** The side of the cube for a camera `focus` metres from what it looks at. */
export function cubeFor(focus: number): number {
  return CUBES.find((side) => side >= focus * 1.6) ?? CUBES[CUBES.length - 1];
}

const VERTEX = /* glsl */ `
attribute vec4 seed;
uniform float side;
uniform vec3 middle;
uniform float time;
uniform vec3 fall;
uniform float sway;
uniform vec2 size;
uniform float pixel;
uniform sampler2D cover;
uniform vec4 coverRect;
uniform vec2 coverHeight;
uniform vec4 within;
varying vec2 vUv;
varying float vShare;

void main() {
  vUv = uv;
  vec3 at = seed.xyz * side + fall * time * ( 0.8 + 0.4 * seed.w );
  at.xz += sway * sin( time * ( 0.7 + seed.w ) + seed.zx * 40.0 );
  vec3 corner = middle - 0.5 * side;
  at = mod( at - corner, side ) + corner;

  bool hidden = at.x < within.x || at.z < within.y || at.x > within.z || at.z > within.w;
  vec2 c = ( at.xz - coverRect.xy ) / coverRect.zw;
  if ( coverHeight.y > 0.0 && c.x > 0.0 && c.y > 0.0 && c.x < 1.0 && c.y < 1.0 ) {
    float d = texture2D( cover, c ).x;
    if ( d < 1.0 && at.y < coverHeight.x - d * coverHeight.y ) hidden = true;
  }

  vec3 toEye = cameraPosition - at;
  float dist = length( toEye );
  // the edge of the cube and what flies into the lens fade out
  vec3 off = abs( at - middle ) / ( 0.5 * side );
  vShare = smoothstep( 1.0, 0.75, max( off.x, max( off.y, off.z ) ) ) * smoothstep( 1.2, 6.0, dist );
  // a card thinner than a pixel is drawn a pixel wide and paler instead: it would flicker
  float grow = side / 28.0;
  float wide = max( size.x * grow, dist * pixel * 1.2 );
  vShare *= max( 0.35, size.x * grow / wide );
  vec3 along = sway > 0.0 ? vec3( viewMatrix[0].y, viewMatrix[1].y, viewMatrix[2].y ) : normalize( fall );
  vec3 across = normalize( cross( along, toEye ) + vec3( 1e-5, 0.0, 0.0 ) );
  float tall = sway > 0.0 ? wide : size.y * grow;
  at += across * position.x * wide + along * position.y * tall;
  gl_Position = hidden ? vec4( 2.0, 2.0, 2.0, 1.0 ) : projectionMatrix * viewMatrix * vec4( at, 1.0 );
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 tone;
uniform float strength;
uniform float sway;
varying vec2 vUv;
varying float vShare;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float a = sway > 0.0 ? smoothstep( 1.0, 0.35, length( p ) ) : ( 1.0 - p.x * p.x ) * smoothstep( 1.0, 0.2, abs( p.y ) );
  gl_FragColor = vec4( tone, a * vShare * strength );
}`;

/** What each falls like: metres a second, metres of sway, the card in metres, how strongly it shows. */
const KINDS = {
  rain: { fall: [1.4, -13, 0.8], sway: 0, size: [0.014, 0.55], strength: 0.5 },
  snow: { fall: [0.35, -1.15, 0.2], sway: 0.35, size: [0.085, 0.085], strength: 0.9 },
} as const;
type Kind = keyof typeof KINDS;

export interface Precipitation {
  /** Everything under these roots that casts, or that is given whole (`all`), keeps the rain off from now on. */
  markCover(root: THREE.Object3D, all?: boolean): void;
  /** Something of the scene changed: the heights are due. */
  stale(): void;
  /** How much of each falls, 0..1 with the detail in it. */
  show(rain: number, snow: number): void;
  /** Whether anything falls now. */
  readonly falling: boolean;
  /** The colour of the drops and flakes, as the screen shows it. */
  tone(color: THREE.Color): void;
  /** One frame: the clock, the cube round the view, the heights when they are due. */
  frame(dt: number, camera: THREE.PerspectiveCamera, target: THREE.Vector3, height: number): void;
  /** For the checks: passes of the heights drawn, the side of the cube, the cards of each. */
  stats(): { covers: number; side: number; rain: number; snow: number };
}

export interface PrecipitationOptions {
  /** What is built, world metres: what the picture of the heights holds. */
  bounds: THREE.Box3;
  /** Nothing falls outside `bounds`: a room or a map on a table has no weather around it. */
  only: boolean;
  /** What the page hides to look inside (roofs, ceilings, upper walls, levels): shown while the heights are drawn. */
  hides(): Iterable<THREE.Object3D>;
}

export function createPrecipitation(renderer: THREE.WebGLRenderer, scene: THREE.Scene, o: PrecipitationOptions): Precipitation {
  const card = new THREE.PlaneGeometry(1, 1);
  const geometryFor = (): THREE.InstancedBufferGeometry => {
    const g = new THREE.InstancedBufferGeometry();
    g.index = card.index;
    g.setAttribute('position', card.attributes.position);
    g.setAttribute('uv', card.attributes.uv);
    g.setAttribute('seed', seeds);
    g.instanceCount = 0;
    return g;
  };
  const values = new Float32Array(FLAKES * 4);
  for (let i = 0; i < values.length; i++) values[i] = Math.random();
  const seeds = new THREE.InstancedBufferAttribute(values, 4);

  const size = o.bounds.getSize(new THREE.Vector3());
  const top = o.bounds.max.y + 1;
  const deep = size.y + 2;
  const shared = {
    side: { value: CUBES[0] as number },
    middle: { value: new THREE.Vector3() },
    time: { value: 0 },
    pixel: { value: 0.001 },
    tone: { value: new THREE.Color(1, 1, 1) },
    cover: { value: null as THREE.Texture | null },
    coverRect: { value: new THREE.Vector4(o.bounds.min.x, o.bounds.min.z, size.x, size.z) },
    /** The top of the picture and how deep it goes; 0: there is no picture. */
    coverHeight: { value: new THREE.Vector2(top, 0) },
    within: { value: o.only ? new THREE.Vector4(o.bounds.min.x, o.bounds.min.z, o.bounds.max.x, o.bounds.max.z) : new THREE.Vector4(-1e6, -1e6, 1e6, 1e6) },
  };
  const make = (kind: Kind): THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial> => {
    const k = KINDS[kind];
    const mesh = new THREE.Mesh(geometryFor(), new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        fall: { value: new THREE.Vector3(...k.fall) },
        sway: { value: k.sway },
        size: { value: new THREE.Vector2(...k.size) },
        strength: { value: k.strength },
      },
      vertexShader: VERTEX, fragmentShader: FRAGMENT,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false,
    }));
    mesh.name = kind;
    mesh.frustumCulled = false;
    mesh.renderOrder = 900;
    mesh.raycast = () => {};
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  };
  const meshes = { rain: make('rain'), snow: make('snow') };

  // ── The heights ────────────────────────────────────────────────────────────
  const eye = new THREE.OrthographicCamera(-size.x / 2, size.x / 2, size.z / 2, -size.z / 2, 0, deep);
  eye.layers.set(COVER_LAYER);
  eye.position.set((o.bounds.min.x + o.bounds.max.x) / 2, top, (o.bounds.min.z + o.bounds.max.z) / 2);
  // straight down, the picture's v running against z
  eye.rotation.x = -Math.PI / 2;
  eye.updateMatrixWorld();
  const plain = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, fog: false, colorWrite: false });
  let covered = 0;
  let due = true;
  let waited = COVER_EVERY_S;
  let covers = 0;
  let target: THREE.WebGLRenderTarget | null = null;

  const drawCover = (): void => {
    due = false;
    waited = 0;
    if (covered === 0) return;
    covers++;
    if (target === null) {
      target = new THREE.WebGLRenderTarget(COVER_PX, COVER_PX, { depthTexture: new THREE.DepthTexture(COVER_PX, COVER_PX), generateMipmaps: false });
      shared.cover.value = target.depthTexture;
      // v grows towards the back of the scene, the rectangle is read from its front
      shared.coverRect.value.set(o.bounds.min.x, o.bounds.max.z, size.x, -size.z);
      shared.coverHeight.value.y = deep;
    }
    const hidden: THREE.Object3D[] = [];
    for (const h of o.hides()) {
      if (h.visible) continue;
      h.visible = true;
      hidden.push(h);
    }
    const before = { target: renderer.getRenderTarget(), over: scene.overrideMaterial, background: scene.background, shadows: renderer.shadowMap.render };
    // the shadow maps are the frame's business: a render of the heights must not take their turn
    renderer.shadowMap.render = () => {};
    scene.overrideMaterial = plain;
    scene.background = null;
    try {
      renderer.setRenderTarget(target);
      renderer.render(scene, eye);
    } finally {
      renderer.setRenderTarget(before.target);
      scene.overrideMaterial = before.over;
      scene.background = before.background;
      renderer.shadowMap.render = before.shadows;
      for (const h of hidden) h.visible = false;
    }
  };

  const look = new THREE.Vector3();
  return {
    markCover(root, all = false) {
      root.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (!m.isMesh || !(all || m.castShadow)) return;
        m.layers.enable(COVER_LAYER);
        covered++;
      });
      due = true;
    },
    stale() {
      due = true;
    },
    show(rain, snow) {
      for (const [kind, share] of [['rain', rain], ['snow', snow]] as const) {
        const count = Math.round(FLAKES * Math.min(1, Math.max(0, share)));
        meshes[kind].geometry.instanceCount = count;
        meshes[kind].visible = count > 0;
      }
    },
    get falling() {
      return meshes.rain.visible || meshes.snow.visible;
    },
    tone(color) {
      shared.tone.value.copy(color);
    },
    frame(dt, camera, focus, height) {
      shared.time.value = (shared.time.value + dt) % CLOCK_S;
      waited += dt;
      if (due && waited >= COVER_EVERY_S) drawCover();
      const away = camera.position.distanceTo(focus);
      const side = cubeFor(away);
      shared.side.value = side;
      camera.getWorldDirection(look);
      shared.middle.value.copy(camera.position).addScaledVector(look, side * 0.42);
      shared.pixel.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / Math.max(1, height);
    },
    stats: () => ({ covers, side: shared.side.value, rain: meshes.rain.visible ? meshes.rain.geometry.instanceCount : 0, snow: meshes.snow.visible ? meshes.snow.geometry.instanceCount : 0 }),
  };
}
