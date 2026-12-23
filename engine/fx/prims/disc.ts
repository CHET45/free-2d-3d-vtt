// A shape lying on the ground: circle, ring, cone sector or box, with a painted fill and an outline that can grow,
// be drawn along, fade or burn away.
import * as THREE from 'three';
import { commonUniforms, finish, fxMaterial, ORDER, STYLE_GLSL } from './glsl.ts';
import type { Prim } from './index.ts';

const VERTEX = /* glsl */ `
uniform float uShape;
uniform vec2 uSize;
varying vec2 vQ;
void main() {
  vec2 ext = uShape > 2.5 ? uSize * 0.5 : vec2(uSize.x);
  vQ = position.xy * 2.0 * ext;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vQ.x, 0.03, vQ.y, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
${STYLE_GLSL}
uniform float uShape;
uniform vec2 uSize;
uniform float uInner;
uniform float uHalf;
uniform float uFill;
uniform float uEdge;
uniform float uGrow;
uniform vec2 uAppear;
uniform vec2 uVanish;
uniform sampler2D uPattern;
uniform float uPolar;
uniform float uSpin;
uniform float uPulse;
varying vec2 vQ;
void main() {
  float g = max(uGrow, 0.0001);
  vec2 q = vQ;
  float r = length(q);
  float ang = atan(q.x, q.y);
  float R = uSize.x * g;
  float d;
  float along;
  int shape = int(uShape + 0.5);
  if (shape == 0) {
    d = r - R;
    along = r / R;
  } else if (shape == 1) {
    d = max(r - R, uInner * g - r);
    along = r / R;
  } else if (shape == 2) {
    d = max(r - R, (abs(ang) - uHalf) * r);
    along = r / R;
  } else {
    vec2 h = max(uSize * 0.5 * g, vec2(0.0001));
    vec2 e = abs(q) - h;
    d = max(e.x, e.y);
    along = max(abs(q.x) / h.x, abs(q.y) / h.y);
    R = max(h.x, h.y);
  }
  float px = 0.04 + R * 0.012;
  if (d > px) discard;
  float edge = 1.0 - smoothstep(0.0, px, abs(d));
  float inside = 1.0 - smoothstep(-px * 0.5, 0.0, d);
  float cs = cos(uSpin);
  float sn = sin(uSpin);
  vec2 rq = vec2(cs * q.x - sn * q.y, sn * q.x + cs * q.y);
  vec2 puv = uPolar > 0.5 ? vec2(atan(rq.x, rq.y) / 6.2831853 + 0.5, r / max(R, 0.001)) : rq / max(R * 2.0, 0.001) + 0.5;
  float pat = texture2D(uPattern, puv).a;
  float show = 1.0;
  int appear = int(uAppear.x + 0.5);
  if (appear == 0) {
    show = step(along, uAppear.y * 1.0001);
  } else if (appear == 1) {
    show = uAppear.y;
  } else {
    edge *= step(ang / 6.2831853 + 0.5, uAppear.y);
    inside *= uAppear.y;
  }
  int vanish = int(uVanish.x + 0.5);
  if (vanish == 0) {
    show *= 1.0 - uVanish.y;
  } else if (vanish == 2) {
    if (-d < uVanish.y * R * (0.6 + 0.8 * fxNoise(q * 0.15))) discard;
  }
  float i = max(edge * uEdge, inside * uFill * pat) * uPulse * show;
  vec4 col = styleColor(uStyle, uColor, uColor2, i, q * 0.1);
  ${finish('col.rgb', 'col.a * uAlpha')}
}
`;

/**
 * Lies in the object's XZ plane, 3 cm up; local +Z is the shape's forward. Uniforms besides the common ones:
 * uShape (DISC_SHAPE); uSize (metres: x is the radius of circle, ring and sector; a box is x wide and y long,
 * centred on the object); uInner (inner radius of a ring); uHalf (half the apex angle of a sector, radians);
 * uFill, uEdge (0..1); uGrow (scale of the whole shape, 0..1: shrinking); uAppear and uVanish (vec2: mode from
 * DISC_APPEAR / DISC_VANISH and progress 0..1); uPattern (prims.pattern), uPolar (1 wraps it around the centre),
 * uSpin (radians), uPulse (brightness factor, default 1).
 */
export function discMaker(parent: THREE.Object3D, noise: THREE.Texture, white: THREE.Texture): { make(): Prim; dispose(): void } {
  const geometry = new THREE.PlaneGeometry(1, 1);
  return {
    make() {
      const uniforms = {
        ...commonUniforms(noise),
        uShape: { value: 0 }, uSize: { value: new THREE.Vector2(1, 1) }, uInner: { value: 0 }, uHalf: { value: Math.PI / 4 },
        uFill: { value: 0.35 }, uEdge: { value: 1 }, uGrow: { value: 1 },
        uAppear: { value: new THREE.Vector2(1, 1) }, uVanish: { value: new THREE.Vector2(0, 0) },
        uPattern: { value: white }, uPolar: { value: 0 }, uSpin: { value: 0 }, uPulse: { value: 1 },
      };
      const material = fxMaterial(VERTEX, FRAGMENT, uniforms, THREE.DoubleSide);
      // the ground under a mark is at the same depth: pull the mark forward instead of lifting it further
      material.polygonOffset = true;
      material.polygonOffsetFactor = -2;
      material.polygonOffsetUnits = -2;
      const object = new THREE.Mesh(geometry, material);
      object.name = 'fx-disc';
      object.renderOrder = ORDER.disc;
      object.frustumCulled = false;
      object.visible = false;
      parent.add(object);
      return { object, uniforms };
    },
    dispose: () => geometry.dispose(),
  };
}
