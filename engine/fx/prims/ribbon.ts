// A strip along a quadratic curve: trails, beams, cuts, lightning. The shader bends it, so moving it costs a few
// uniforms and no geometry upload.
import * as THREE from 'three';
import { commonUniforms, finish, fxMaterial, ORDER, STYLE_GLSL } from './glsl.ts';
import type { Prim } from './index.ts';

const SEGMENTS = 32;

const VERTEX = /* glsl */ `
attribute float aT;
attribute float aSide;
uniform vec3 uA;
uniform vec3 uB;
uniform vec3 uC;
uniform float uWidth;
uniform float uTaper;
uniform vec2 uWin;
uniform float uJit[8];
uniform float uJitAmp;
uniform float uPulse;
uniform float uFacing;
uniform vec3 uNormal;
varying float vT;
varying float vK;
varying float vSide;

vec3 curve(float t) {
  float u = 1.0 - t;
  return u * u * uA + 2.0 * u * t * uB + t * t * uC;
}

void main() {
  float t = mix(uWin.x, uWin.y, aT);
  vec3 p = curve(t);
  vec3 tg = 2.0 * (1.0 - t) * (uB - uA) + 2.0 * t * (uC - uB);
  if (dot(tg, tg) < 1e-10) tg = vec3(1.0, 0.0, 0.0);
  tg = normalize(tg);
  vec3 wp = (modelMatrix * vec4(p, 1.0)).xyz;
  vec3 across = uFacing > 0.5 ? cross(tg, uNormal) : cross(tg, cameraPosition - wp);
  if (dot(across, across) < 1e-10) across = vec3(0.0, 1.0, 0.0);
  across = normalize(across);
  float x = clamp(t, 0.0, 1.0) * 7.0;
  int i0 = int(floor(x));
  int i1 = min(i0 + 1, 7);
  p += across * mix(uJit[i0], uJit[i1], fract(x)) * sin(3.14159265 * t) * uJitAmp;
  float w = uWidth * uPulse;
  int taper = int(uTaper + 0.5);
  if (taper == 1) w *= aT;
  else if (taper == 2) w *= sin(3.14159265 * clamp(t, 0.0, 1.0));
  p += across * aSide * w * 0.5;
  vT = t;
  vK = aT;
  vSide = aSide;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
${STYLE_GLSL}
varying float vT;
varying float vK;
varying float vSide;
void main() {
  float i = (1.0 - abs(vSide)) * smoothstep(0.0, 0.03, vK) * smoothstep(0.0, 0.03, 1.0 - vK);
  vec4 col = styleColor(uStyle, uColor, uColor2, i, vec2(vT * 3.0 - uTime * 2.0, vSide * 0.5));
  ${finish('col.rgb', 'col.a * uAlpha')}
}
`;

/**
 * Uniforms besides the common ones: uA (start), uB (control point), uC (end) of the curve in world metres;
 * uWin (vec2: the stretch of the curve that is drawn, 0..1 each; the strip is spread over it), uWidth (metres),
 * uTaper (RIBBON_TAPER: thin at the start of the window behind a head, or thin at both ends of the curve),
 * uJit (8 offsets −1..1 along the curve) times uJitAmp (metres), uPulse (width factor, default 1),
 * uFacing (0: turns its face to the camera; 1: lies across uNormal).
 */
export function ribbonMaker(parent: THREE.Object3D, noise: THREE.Texture): { make(): Prim; dispose(): void } {
  const geometry = new THREE.BufferGeometry();
  const n = SEGMENTS + 1;
  const t = new Float32Array(n * 2);
  const side = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    t[i * 2] = t[i * 2 + 1] = i / SEGMENTS;
    side[i * 2] = -1;
    side[i * 2 + 1] = 1;
  }
  const index: number[] = [];
  for (let i = 0; i < SEGMENTS; i++) {
    const a = i * 2;
    index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3));
  geometry.setAttribute('aT', new THREE.BufferAttribute(t, 1));
  geometry.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
  geometry.setIndex(index);
  return {
    make() {
      const uniforms = {
        ...commonUniforms(noise),
        uA: { value: new THREE.Vector3() }, uB: { value: new THREE.Vector3() }, uC: { value: new THREE.Vector3() },
        uWidth: { value: 0.3 }, uTaper: { value: 0 }, uWin: { value: new THREE.Vector2(0, 1) },
        uJit: { value: new Array<number>(8).fill(0) }, uJitAmp: { value: 0 }, uPulse: { value: 1 },
        uFacing: { value: 0 }, uNormal: { value: new THREE.Vector3(0, 1, 0) },
      };
      const object = new THREE.Mesh(geometry, fxMaterial(VERTEX, FRAGMENT, uniforms, THREE.DoubleSide));
      object.name = 'fx-ribbon';
      object.renderOrder = ORDER.other;
      object.frustumCulled = false;
      object.visible = false;
      parent.add(object);
      return { object, uniforms };
    },
    dispose: () => geometry.dispose(),
  };
}
