// Solid shells: orbs, domes, pillars, spikes, hoops. A fresnel rim, a painted body, a reveal cut and a shatter.
import * as THREE from 'three';
import { commonUniforms, finish, fxMaterial, ORDER, STYLE_GLSL } from './glsl.ts';
import type { MeshGeo, Prim } from './index.ts';

const VERTEX = /* glsl */ `
varying vec3 vN;
varying vec3 vW;
varying vec3 vL;
void main() {
  vL = position;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const FRAGMENT = /* glsl */ `
${STYLE_GLSL}
uniform float uRim;
uniform float uOpacity;
uniform sampler2D uPattern;
uniform vec2 uScroll;
uniform float uReveal;
uniform float uRevealMode;
uniform float uBreak;
uniform vec2 uSpan;
varying vec3 vN;
varying vec3 vW;
varying vec3 vL;
void main() {
  float h = clamp((vL.y - uSpan.x) / max(uSpan.y - uSpan.x, 0.0001), 0.0, 1.0);
  int mode = int(uRevealMode + 0.5);
  if (mode == 0 && h > uReveal) discard;
  if (mode == 1 && 1.0 - h > uReveal) discard;
  if (mode == 2) {
    float ang = atan(vL.z, vL.x) / 6.2831853 + 0.5;
    float k = mod(floor(h * 6.0), 2.0) < 0.5 ? ang : 1.0 - ang;
    if (k > uReveal) discard;
  }
  if (uBreak > 0.0 && fxNoise(vW.xz * 0.35 + vW.y * 0.2) < uBreak) discard;
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  float fres = pow(1.0 - abs(dot(N, V)), 2.5);
  vec3 bw = abs(N);
  bw /= (bw.x + bw.y + bw.z);
  vec3 tp = vW * 0.25;
  float pat = texture2D(uPattern, tp.yz + uScroll).a * bw.x + texture2D(uPattern, tp.xz + uScroll).a * bw.y + texture2D(uPattern, tp.xy + uScroll).a * bw.z;
  float i = clamp(uOpacity * pat + fres * uRim, 0.0, 1.0);
  vec4 col = styleColor(uStyle, uColor, uColor2, i, tp.xz + tp.y);
  ${finish('col.rgb', 'col.a * uAlpha')}
}
`;

function makeGeometry(geo: MeshGeo): THREE.BufferGeometry {
  switch (geo) {
    case 'sphere':
      return new THREE.SphereGeometry(1, 32, 16);
    case 'hemisphere':
      return new THREE.SphereGeometry(1, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    case 'cylinder':
      return new THREE.CylinderGeometry(1, 1, 1, 32, 1, true).translate(0, 0.5, 0);
    case 'box':
      return new THREE.BoxGeometry(2, 2, 2);
    case 'cone':
      return new THREE.ConeGeometry(1, 1, 32, 1, true).translate(0, 0.5, 0);
    case 'torus':
      return new THREE.TorusGeometry(1, 0.12, 12, 48).rotateX(Math.PI / 2);
    case 'capsule':
      return new THREE.CapsuleGeometry(0.25, 0.5, 8, 16).translate(0, 0.5, 0);
  }
}

/**
 * Uniforms besides the common ones: uRim (strength of the bright rim), uOpacity (body, 0..1), uPattern
 * (prims.pattern, triplanar in world space) moved by uScroll, uReveal (0..1 shown) cut by uRevealMode
 * (REVEAL_MODE: from the bottom, from the top, in woven bands), uBreak (0..1 of the surface broken away).
 */
export function meshMaker(parent: THREE.Object3D, noise: THREE.Texture, white: THREE.Texture): { make(key: string): Prim; dispose(): void } {
  const geometries = new Map<MeshGeo, THREE.BufferGeometry>();
  const geometryOf = (geo: MeshGeo): THREE.BufferGeometry => {
    let g = geometries.get(geo);
    if (!g) {
      g = makeGeometry(geo);
      g.computeBoundingBox();
      geometries.set(geo, g);
    }
    return g;
  };
  return {
    make(key) {
      const [geo, side] = key.split(':') as [MeshGeo, 'front' | 'back'];
      const geometry = geometryOf(geo);
      const box = geometry.boundingBox as THREE.Box3;
      const uniforms = {
        ...commonUniforms(noise),
        uRim: { value: 1 }, uOpacity: { value: 0.5 }, uPattern: { value: white }, uScroll: { value: new THREE.Vector2() },
        uReveal: { value: 1 }, uRevealMode: { value: 0 }, uBreak: { value: 0 },
        uSpan: { value: new THREE.Vector2(box.min.y, box.max.y) },
      };
      const object = new THREE.Mesh(geometry, fxMaterial(VERTEX, FRAGMENT, uniforms, side === 'back' ? THREE.BackSide : THREE.FrontSide));
      object.name = `fx-mesh-${geo}`;
      object.renderOrder = ORDER.mesh;
      object.frustumCulled = false;
      object.visible = false;
      parent.add(object);
      return { object, uniforms };
    },
    dispose() {
      for (const g of geometries.values()) g.dispose();
      geometries.clear();
    },
  };
}
