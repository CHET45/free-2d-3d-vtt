// A cloud of particles whose motion is a closed form of time: any moment can be drawn without stepping through the
// ones before it, so seeking and joining late show the same picture.
import * as THREE from 'three';
import { mulberry32 } from '../../../shared/rng.ts';
import { commonUniforms, finish, fxMaterial, ORDER, STYLE_GLSL } from './glsl.ts';
import type { Prim } from './index.ts';

/** Most particles one system draws. */
export const PARTICLE_MAX = 300;
const SEEDS = 512;

const VERTEX = /* glsl */ `
attribute vec4 aSeed;
uniform float uT;
uniform float uDur;
uniform float uLife;
uniform float uMode;
uniform float uEmit;
uniform float uPath;
uniform float uRadius;
uniform float uSpeed;
uniform float uGravity;
uniform float uSize;
uniform float uStretch;
uniform vec3 uOrigin;
uniform vec3 uTo;
uniform vec3 uCtrl;
uniform vec4 uSeed;
uniform vec4 uArea[2];
varying vec2 vUv;
varying float vA;
const vec3 UP = vec3(0.0, 1.0, 0.0);
const float TAU = 6.2831853;

vec3 bez(vec3 a, vec3 b, vec3 c, float t) {
  float u = 1.0 - t;
  return u * u * a + 2.0 * u * t * b + t * t * c;
}

vec3 areaSpot(vec2 r) {
  int kind = int(uArea[0].x + 0.5);
  vec3 o = uArea[0].yzw;
  vec2 d = uArea[1].xy;
  vec2 side = vec2(-d.y, d.x);
  float a = uArea[1].z;
  float b = uArea[1].w;
  vec2 p;
  if (kind == 1) {
    float ang = r.x * TAU;
    p = vec2(cos(ang), sin(ang)) * a * sqrt(r.y);
  } else if (kind == 2) {
    float ang = (r.x * 2.0 - 1.0) * b;
    p = (d * cos(ang) + side * sin(ang)) * a * sqrt(r.y);
  } else if (kind == 3) {
    p = d * (r.y * a) + side * ((r.x - 0.5) * b);
  } else {
    p = d * ((r.y - 0.5) * a) + side * ((r.x - 0.5) * b);
  }
  return o + vec3(p.x, 0.0, p.y);
}

vec3 place(float a, float u, vec4 s, vec3 o, vec3 dir) {
  int mode = int(uMode + 0.5);
  bool inArea = uArea[0].x > 0.5;
  vec2 dd = vec2(cos(TAU * s.y), sin(TAU * s.y)) * sqrt(s.z);
  vec3 spot = inArea ? areaSpot(s.yz) : o + vec3(dd.x, 0.0, dd.y) * uRadius;
  if (mode == 0) return o + dir * uSpeed * a * (1.0 - u * 0.5) - UP * uGravity * a * a * 0.5;
  if (mode == 1) return mix(o + dir * uRadius, o, u * u);
  if (mode == 2) return spot + UP * (uSpeed * a - uGravity * a * a * 0.5);
  if (mode == 3) return spot + UP * (uRadius - uSpeed * a - uGravity * a * a * 0.5);
  if (mode == 4) {
    float phi = TAU * s.z + uSpeed * a / max(uRadius, 0.01);
    return o + vec3(cos(phi), (s.y - 0.5) * 0.6, sin(phi)) * uRadius * (0.6 + 0.4 * s.w);
  }
  vec3 start = inArea ? spot : o + dir * uRadius * 0.15;
  return mix(start, uTo, u) + dir * uRadius * 0.15 * sin(3.14159265 * u);
}

void main() {
  vUv = position.xy * 2.0;
  vec4 s = fract(aSeed + uSeed);
  float born = uEmit * s.x * max(uDur - uLife, 0.0);
  float a = uT - born;
  if (a < 0.0 || a > uLife) {
    vA = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float u = a / uLife;
  float cz = 2.0 * s.z - 1.0;
  float sz = sqrt(max(0.0, 1.0 - cz * cz));
  vec3 dir = vec3(sz * cos(TAU * s.y), cz, sz * sin(TAU * s.y));
  vec3 o = uPath > 0.5 ? bez(uOrigin, uCtrl, uTo, clamp(born / max(uDur, 0.0001), 0.0, 1.0)) : uOrigin;
  vec3 p = place(a, u, s, o, dir);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float size = uSize * sqrt(max(0.0, 1.0 - u));
  vec2 corner = position.xy * size;
  if (uStretch > 0.0) {
    float a2 = min(a + 0.03, uLife);
    vec2 v = (modelViewMatrix * vec4(place(a2, a2 / uLife, s, o, dir), 1.0)).xy - mv.xy;
    float len = length(v);
    if (len > 0.00001) {
      vec2 ax = v / len;
      vec2 ay = vec2(-ax.y, ax.x);
      float stretch = 1.0 + uStretch * len / max(size, 0.0001) * 4.0;
      corner = ax * corner.x * stretch + ay * corner.y;
    }
  }
  mv.xy += corner;
  vA = smoothstep(0.0, 0.1, u) * (1.0 - smoothstep(0.6, 1.0, u));
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
${STYLE_GLSL}
uniform float uSprite;
uniform vec4 uSeed;
varying vec2 vUv;
varying float vA;
void main() {
  float r = length(vUv);
  int sprite = int(uSprite + 0.5);
  float i;
  if (sprite == 0) {
    i = 1.0 - smoothstep(0.0, 1.0, r);
  } else if (sprite == 1) {
    i = 1.0 - smoothstep(0.0, 1.0, abs(vUv.y) * 3.0 + abs(vUv.x) * 0.4);
  } else if (sprite == 2) {
    float a = atan(vUv.y, vUv.x);
    i = max(0.0, 1.0 - r) * (0.5 + 0.5 * pow(abs(cos(a * 3.0)), 6.0));
  } else if (sprite == 3) {
    i = (1.0 - smoothstep(0.2, 1.0, r)) * 0.7;
  } else {
    float tri = max(abs(vUv.x) * 1.732 + vUv.y, -vUv.y * 2.0);
    i = 1.0 - smoothstep(0.8, 1.0, tri);
  }
  vec4 col = styleColor(uStyle, uColor, uColor2, i, vUv * 0.5 + 0.5 + uSeed.xy);
  ${finish('col.rgb', 'col.a * vA * uAlpha')}
}
`;

/**
 * Uniforms besides the common ones, all in world metres and seconds:
 * uT (age of the system), uDur (emission window plus life), uLife (one particle), uMode (PARTICLE_MODE),
 * uEmit (0: all born at once, 1: spread over uDur − uLife), uOrigin, uTo (where a stream flows), uCtrl and uPath
 * (1: the origin travels the curve uOrigin, uCtrl, uTo, as sparks behind a projectile), uRadius, uSpeed, uGravity,
 * uSize, uStretch (0..1), uSprite (PARTICLE_SPRITE), uSeed (vec4 from the instance seed), uArea[2] (setAreaUniform).
 */
export function particlesMaker(parent: THREE.Object3D, noise: THREE.Texture): { make(): Prim; dispose(): void } {
  const quad = new THREE.PlaneGeometry(1, 1);
  const rnd = mulberry32(1337);
  const seeds = new Float32Array(SEEDS * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = rnd();
  const seedAttr = new THREE.InstancedBufferAttribute(seeds, 4);
  const geometries: THREE.InstancedBufferGeometry[] = [];
  return {
    make() {
      // drawRange and instanceCount belong to the geometry: each system needs its own, over the shared attributes
      const geometry = new THREE.InstancedBufferGeometry();
      geometry.setIndex(quad.index);
      geometry.setAttribute('position', quad.getAttribute('position'));
      geometry.setAttribute('aSeed', seedAttr);
      geometry.instanceCount = 1;
      geometries.push(geometry);
      const uniforms = {
        ...commonUniforms(noise),
        uT: { value: 0 }, uDur: { value: 1 }, uLife: { value: 1 }, uMode: { value: 0 }, uEmit: { value: 0 }, uPath: { value: 0 },
        uRadius: { value: 1 }, uSpeed: { value: 1 }, uGravity: { value: 0 }, uSize: { value: 0.1 }, uStretch: { value: 0 },
        uSprite: { value: 0 },
        uOrigin: { value: new THREE.Vector3() }, uTo: { value: new THREE.Vector3() }, uCtrl: { value: new THREE.Vector3() },
        uSeed: { value: new THREE.Vector4() },
        uArea: { value: [new THREE.Vector4(), new THREE.Vector4()] },
      };
      const object = new THREE.Mesh(geometry, fxMaterial(VERTEX, FRAGMENT, uniforms));
      object.name = 'fx-particles';
      object.renderOrder = ORDER.other;
      object.frustumCulled = false;
      object.visible = false;
      parent.add(object);
      return { object, uniforms };
    },
    dispose() {
      for (const g of geometries) g.dispose();
      quad.dispose();
    },
  };
}
