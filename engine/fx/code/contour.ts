// Energy flowing along the silhouette of a figurine. A picture figurine gets a rim around the alpha edge of its picture:
// one quad a little larger than the card, which dilates the picture's alpha and lets flowing noise run up the band
// outside it. A 3D figure or model gets a fresnel shell over each of its meshes, pushed out along the normals. Both
// add light and follow the figurine; brightness and flow are functions of t alone.
import * as THREE from 'three';
import type { TokenActor } from '../../table/tokens/types.ts';
import type { CodeFx } from './api.ts';

/** Shells drawn over a 3D figure at most: the largest meshes first. The high count is the catalogue's draw cost. */
const SHELLS = { high: 6, low: 2 } as const;
/** Directions and rings the rim samples the picture's alpha at. */
const RIM = { high: { dirs: 12, rings: 3 }, low: { dirs: 6, rings: 2 } } as const;
/** The rim quad reaches a little past the glow, so the glow never meets the quad's edge. */
const MARGIN = 1.15;
/** Metres the rim stands in front of its card, towards the screen. */
const LIFT = 0.02;
/** Share of the width a shell is pushed out by. */
const THICK = 0.45;
/** How deep the brightness dips on a breath. */
const BREATH = 0.3;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

const NOISE_GLSL = /* glsl */ `
float cHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float cNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(cHash(i), cHash(i + vec2(1.0, 0.0)), u.x), mix(cHash(i + vec2(0.0, 1.0)), cHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float cFlow(vec2 p) {
#ifdef LOW
  return cNoise(p);
#else
  return cNoise(p) * 0.62 + cNoise(p * 2.13 + 7.1) * 0.38;
#endif
}
`;

/** Brightness above 1 goes into the colour: the alpha of an additive blend stops at 1. */
const OUTPUT_GLSL = /* glsl */ `
  gl_FragColor = vec4(col * max(1.0, a), min(a, 1.0));
  #include <colorspace_fragment>
`;

const RIM_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const RIM_FRAGMENT = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uColor;
uniform vec3 uColor2;
uniform float uTime;
uniform float uAlpha;
uniform float uSpeed;
uniform vec2 uMargin;
uniform vec2 uReach;
uniform float uAspect;
varying vec2 vUv;
${NOISE_GLSL}
float cAlpha(vec2 p) {
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) return 0.0;
  return smoothstep(0.3, 0.7, texture2D(uMap, p).a);
}
void main() {
  vec2 p = vUv * (1.0 + 2.0 * uMargin) - uMargin;
  float a0 = cAlpha(p);
  float t = uTime * uSpeed;
  float n = cFlow(vec2(p.x * uAspect * 5.0, p.y * 3.0 - t * 1.6));
  // a weighted blur of the alpha around the point: smooth where a nearest-sample search would step
  float sum = 0.0;
  float weight = 0.0;
  float inner = 1.0;
  for (int r = 1; r <= RINGS; r++) {
    float f = float(r) / float(RINGS);
    float w = 1.0 - f + 1.0 / float(RINGS);
    for (int i = 0; i < DIRS; i++) {
      // the ring turns with the flow, so the samples never leave still copies of the silhouette
      float ang = 6.2831853 * (float(i) + 0.5 * float(r)) / float(DIRS) + n * 4.0;
      vec2 dir = vec2(cos(ang), sin(ang));
      sum += cAlpha(p + dir * uReach * f) * w;
      weight += w;
      if (r == 1) inner = min(inner, cAlpha(p + dir * uReach * 0.12));
    }
  }
  float near = clamp(sum / weight * 2.4, 0.0, 1.0);
  float tongue = cFlow(vec2(p.x * uAspect * 9.0 + 3.7, p.y * 1.5 - t * 2.3));
  float outer = near * (1.0 - a0);
  float band = outer * smoothstep(0.15, 0.85, n * 0.8 + outer * 0.5);
  float lick = a0 * (1.0 - inner) * 0.35 * (0.4 + n);
  float hot = clamp(smoothstep(0.55, 0.95, n * tongue * 1.6 + outer * 0.3) * outer, 0.0, 1.0);
  vec3 col = mix(uColor, uColor2, hot);
  float a = clamp(band + lick, 0.0, 1.0) * uAlpha;
  if (a < 0.003) discard;
${OUTPUT_GLSL}
}
`;

const SHELL_VERTEX = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
uniform float uThick;
varying vec3 vNormal;
varying vec3 vView;
varying vec3 vWorld;
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 world = modelMatrix * vec4(transformed, 1.0);
  vec3 n = normalize(mat3(modelMatrix) * objectNormal);
  world.xyz += n * uThick;
  vNormal = n;
  vWorld = world.xyz;
  vView = cameraPosition - world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const SHELL_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uColor2;
uniform float uTime;
uniform float uAlpha;
uniform float uSpeed;
varying vec3 vNormal;
varying vec3 vView;
varying vec3 vWorld;
${NOISE_GLSL}
void main() {
  float facing = abs(dot(normalize(vNormal), normalize(vView)));
  float rim = pow(1.0 - facing, 1.6);
  float t = uTime * uSpeed;
  vec2 q = vec2((vWorld.x + vWorld.z) * 4.0, vWorld.y * 3.0 - t * 1.6);
  float n = cFlow(q);
  float tongue = cFlow(q * vec2(1.8, 0.5) + vec2(3.7, -t * 0.7));
  float band = rim * smoothstep(0.1, 0.9, n * 0.9 + rim * 0.4) * 1.3;
  float hot = clamp(smoothstep(0.55, 0.95, n * tongue * 1.6 + rim * 0.3) * rim, 0.0, 1.0);
  vec3 col = mix(uColor, uColor2, hot);
  float a = clamp(band, 0.0, 1.0) * uAlpha;
  if (a < 0.003) discard;
${OUTPUT_GLSL}
}
`;

function fxMaterial(vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, number | boolean>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    defines,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: false,
  });
}

/** Drawn and attached to a scene: every node up to the root is visible, and the root is a scene. */
function shownInScene(o: THREE.Object3D): boolean {
  let node: THREE.Object3D | null = o;
  let top: THREE.Object3D = o;
  while (node) {
    if (!node.visible) return false;
    top = node;
    node = node.parent;
  }
  return (top as THREE.Scene).isScene === true;
}

/** The card of a picture figurine: the quad named 'standee' with its picture as the map. */
function cardOf(body: THREE.Object3D): THREE.Mesh | null {
  let found: THREE.Mesh | null = null;
  body.traverse((o) => {
    if (found || !(o as THREE.Mesh).isMesh || o.name !== 'standee') return;
    const material = (o as THREE.Mesh).material as THREE.MeshBasicMaterial;
    if (!Array.isArray(material) && material.map) found = o as THREE.Mesh;
  });
  return found;
}

/** The meshes a shell can trace, the outline left out, the largest first. */
function meshesOf(body: THREE.Object3D, most: number): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  body.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (o as THREE.InstancedMesh).isInstancedMesh || o.name === 'outline') return;
    if (!mesh.geometry?.getAttribute('position')) return;
    out.push(mesh);
  });
  const size = (m: THREE.Mesh): number => m.geometry.getAttribute('position').count;
  // a stable order: by size, ties by the order of the traversal
  return out.map((m, i) => ({ m, i })).sort((a, b) => size(b.m) - size(a.m) || a.i - b.i).slice(0, most).map((x) => x.m);
}

const noRaycast = (): void => {};

/** Its world matrix is set by hand, from the figure it traces, every update and again right before it is drawn. */
function handPlaced<T extends THREE.Object3D>(o: T, place: () => void): T {
  o.matrixAutoUpdate = false;
  o.matrixWorldAutoUpdate = false;
  o.frustumCulled = false;
  o.raycast = noRaycast;
  o.onBeforeRender = place;
  return o;
}

export const contour: CodeFx<'contour'> = {
  create(env, p) {
    const who = env.figure(p.on);
    const actor: TokenActor | null = who?.actor ?? null;
    if (!who || !actor) return { update() {} };
    const low = env.quality === 'low';
    const rimLook = low ? RIM.low : RIM.high;

    const shared = {
      uColor: { value: new THREE.Color(p.color) },
      uColor2: { value: new THREE.Color(p.color2) },
      uTime: { value: 0 },
      uAlpha: { value: 0 },
      uSpeed: { value: p.speed },
    };
    const lowDefine: Record<string, boolean> = low ? { LOW: true } : {};
    let rimMaterial: THREE.ShaderMaterial | null = null;
    let rimGeometry: THREE.PlaneGeometry | null = null;
    let shellMaterial: THREE.ShaderMaterial | null = null;
    let capsule: THREE.CapsuleGeometry | null = null;

    const rimParts = (): { material: THREE.ShaderMaterial; geometry: THREE.PlaneGeometry } => {
      rimMaterial ??= env.own(fxMaterial(RIM_VERTEX, RIM_FRAGMENT, {
        ...shared,
        uMap: { value: null },
        uMargin: { value: new THREE.Vector2() },
        uReach: { value: new THREE.Vector2() },
        uAspect: { value: 1 },
      }, { ...lowDefine, DIRS: rimLook.dirs, RINGS: rimLook.rings }));
      rimMaterial.side = THREE.DoubleSide;
      rimGeometry ??= env.own(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0));
      return { material: rimMaterial, geometry: rimGeometry };
    };
    const shellParts = (): THREE.ShaderMaterial => {
      shellMaterial ??= env.own(fxMaterial(SHELL_VERTEX, SHELL_FRAGMENT, { ...shared, uThick: { value: p.width * THICK } }, lowDefine));
      return shellMaterial;
    };

    /** What is traced now: the card, the meshes, or nothing (the capsule). Compared by identity on every update. */
    let traced: THREE.Object3D[] = [];
    let tracedMap: THREE.Texture | null = null;
    let drawn: THREE.Object3D[] = [];
    let place: Array<() => void> = [];

    const clear = (): void => {
      for (const o of drawn) o.removeFromParent();
      drawn = [];
      place = [];
    };

    const local = new THREE.Matrix4();
    const scale = new THREE.Vector3();

    function traceCard(card: THREE.Mesh): void {
      const { material, geometry } = rimParts();
      const u = material.uniforms;
      u.uMap.value = (card.material as THREE.MeshBasicMaterial).map;
      const rim = new THREE.Mesh(geometry, material);
      rim.name = 'contour-rim';
      const put = (): void => {
        card.updateWorldMatrix(true, false);
        const e = card.matrixWorld.elements;
        const sx = Math.hypot(e[0], e[1], e[2]) || 1;
        const sy = Math.hypot(e[4], e[5], e[6]) || 1;
        const sz = Math.hypot(e[8], e[9], e[10]) || 1;
        const rx = p.width / sx;
        const ry = p.width / sy;
        (u.uReach.value as THREE.Vector2).set(rx, ry);
        (u.uMargin.value as THREE.Vector2).set(rx * MARGIN, ry * MARGIN);
        u.uAspect.value = sx / sy;
        const mx = rx * MARGIN;
        const my = ry * MARGIN;
        local.makeScale(1 + 2 * mx, 1 + 2 * my, 1).setPosition(0, -my, LIFT / sz);
        rim.matrixWorld.multiplyMatrices(card.matrixWorld, local);
      };
      handPlaced(rim, put);
      env.root.add(rim);
      drawn = [rim];
      place = [put];
    }

    function traceMeshes(meshes: THREE.Mesh[]): void {
      const material = shellParts();
      for (const source of meshes) {
        const skinned = (source as THREE.SkinnedMesh).isSkinnedMesh === true;
        let shell: THREE.Mesh;
        if (skinned) {
          const from = source as THREE.SkinnedMesh;
          const to = new THREE.SkinnedMesh(source.geometry, material);
          to.bindMode = from.bindMode;
          to.bind(from.skeleton, from.bindMatrix);
          shell = to;
        } else {
          shell = new THREE.Mesh(source.geometry, material);
        }
        shell.name = 'contour-shell';
        const put = (): void => {
          source.updateWorldMatrix(true, false);
          shell.matrixWorld.copy(source.matrixWorld);
        };
        handPlaced(shell, put);
        env.root.add(shell);
        drawn.push(shell);
        place.push(put);
      }
    }

    /** Neither a card nor meshes to trace: a capsule of the figurine's size, at its feet. */
    function traceCapsule(): void {
      const material = shellParts();
      capsule ??= env.own(new THREE.CapsuleGeometry(0.5, 1, 4, 12));
      const shell = new THREE.Mesh(capsule, material);
      shell.name = 'contour-capsule';
      const feet = { base: p.on.base, part: 'feet' as const, offset: p.on.offset };
      const at = new THREE.Vector3();
      const put = (): void => {
        env.place(feet, at);
        const h = actor ? actor.height : who!.height;
        const r = (actor ? actor.radius : who!.radius) * 0.9;
        scale.set(2 * r, h / 2, 2 * r);
        shell.matrixWorld.makeScale(scale.x, scale.y, scale.z).setPosition(at.x, at.y + h / 2, at.z);
      };
      handPlaced(shell, put);
      env.root.add(shell);
      drawn = [shell];
      place = [put];
    }

    /** The visual may be swapped under the effect (a picture that finished loading): trace it anew when it changed. */
    function sync(): THREE.Object3D | null {
      const body = actor!.drawn ? actor!.drawn() : undefined;
      if (body === null) {
        if (traced.length > 0 || drawn.length > 0) clear();
        traced = [];
        return null;
      }
      if (body === undefined) {
        if (drawn.length === 0) traceCapsule();
        return null;
      }
      const card = actor!.kind === 'standee' ? cardOf(body) : null;
      const next: THREE.Object3D[] = card ? [card] : meshesOf(body, low ? SHELLS.low : SHELLS.high);
      const map = card ? (card.material as THREE.MeshBasicMaterial).map : null;
      const same = next.length === traced.length && next.every((o, i) => o === traced[i]) && map === tracedMap && drawn.length > 0;
      if (!same) {
        clear();
        traced = next;
        tracedMap = map;
        if (card) traceCard(card);
        else if (next.length > 0) traceMeshes(next as THREE.Mesh[]);
        else traceCapsule();
      }
      return body;
    }

    const feet = { base: p.on.base, part: 'feet' as const, offset: p.on.offset };
    const at = new THREE.Vector3();

    return {
      update(t) {
        const body = sync();
        const rise = p.in > 0 ? clamp01(t / p.in) : 1;
        const fall = p.out > 0 ? clamp01((env.life - t) / p.out) : 1;
        const breath = p.pulse > 0 ? 1 - BREATH * (0.5 - 0.5 * Math.cos(2 * Math.PI * p.pulse * t)) : 1;
        const alpha = Math.min(rise, fall) * breath * p.power;
        shared.uTime.value = t;
        shared.uAlpha.value = alpha;
        env.place(feet, at);
        const shown = alpha > 0 && actor!.visible && env.host.shownAt(at.y) && (body === null ? true : shownInScene(body));
        for (const put of place) put();
        for (const o of drawn) o.visible = shown;
      },
      dispose() {
        clear();
      },
    };
  },
};
