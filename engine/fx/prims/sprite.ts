// A camera-facing glow around the object's position: halos, the star of a hit, a ring.
import * as THREE from 'three';
import { commonUniforms, finish, fxMaterial, ORDER, STYLE_GLSL } from './glsl.ts';
import type { Prim } from './index.ts';

const VERTEX = /* glsl */ `
uniform float uSize;
uniform float uRot;
varying vec2 vUv;
void main() {
  vUv = position.xy * 2.0;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float c = cos(uRot);
  float s = sin(uRot);
  mv.xy += vec2(c * position.x - s * position.y, s * position.x + c * position.y) * uSize;
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
${STYLE_GLSL}
uniform float uShape;
uniform float uSharp;
varying vec2 vUv;
void main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  float fall = pow(1.0 - r, 1.0 + uSharp * 4.0);
  float i = fall;
  int shape = int(uShape + 0.5);
  if (shape == 1) {
    float a = atan(vUv.y, vUv.x);
    float rays = pow(abs(cos(a * 2.0)), 24.0 * (1.0 + uSharp)) * (1.0 - r);
    i = max(fall * 0.8, rays);
  } else if (shape == 2) {
    i = 1.0 - smoothstep(0.0, 0.12 + 0.2 * (1.0 - uSharp), abs(r - 0.7));
  }
  vec4 col = styleColor(uStyle, uColor, uColor2, i, vUv * 0.5 + 0.5);
  ${finish('col.rgb', 'col.a * uAlpha')}
}
`;

/**
 * Uniforms besides the common ones: uSize (diameter, metres), uShape (SPRITE_SHAPE), uSharp (0 soft .. 1 hard),
 * uRot (radians in the screen plane). The object's position is the centre; its rotation and scale do nothing.
 */
export function spriteMaker(parent: THREE.Object3D, noise: THREE.Texture): { make(): Prim; dispose(): void } {
  const geometry = new THREE.PlaneGeometry(1, 1);
  return {
    make() {
      const uniforms = { ...commonUniforms(noise), uSize: { value: 1 }, uShape: { value: 0 }, uSharp: { value: 0 }, uRot: { value: 0 } };
      const object = new THREE.Mesh(geometry, fxMaterial(VERTEX, FRAGMENT, uniforms));
      object.name = 'fx-sprite';
      object.renderOrder = ORDER.other;
      object.frustumCulled = false;
      object.visible = false;
      parent.add(object);
      return { object, uniforms };
    },
    dispose: () => geometry.dispose(),
  };
}
