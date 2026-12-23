// A painting in cursed ink that opens into a grey sub-dimension: an upright surface turned to the camera, which spreads
// open from its middle like an ink blot with a ragged brushed rim and a few splashes past it, a grey wash swirling slowly
// inside and, optionally, a thin ink frame drawn round it. A figurine can step back into it (it shrinks a little, greys,
// and is gone with its ring and name until the end) or step out of it; small and centred at the hand, it is the mouth a
// thing comes out of or goes into. It closes at the end. One plane with its own shader; a function of t alone. The way
// "back" is the way from this screen's camera to the figurine, taken once when the effect starts, so the painting is
// seen from the front on every screen.
import * as THREE from 'three';
import { HAND } from '../../../shared/objects/carry.ts';
import type { CodeFx } from './api.ts';

/** The walk through starts when the painting is this far open. */
const WALK_AT = 0.7;
/** How small the figurine gets at the surface, and how grey. */
const SHRINK = 0.85;
const GREY = 0.6;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (k: number): number => k * k * (3 - 2 * k);

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform float uOpen;
uniform float uTime;
uniform float uFrame;
uniform float uAspect;
uniform float uSeed;
uniform vec3 uInk;
uniform vec3 uWash;
varying vec2 vUv;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}

void main() {
  vec2 q = vUv * 2.0 - 1.0;
  vec2 w = vec2(q.x, q.y * uAspect);
  float ang = atan(q.y, q.x);
  float r = length(q);
  // the blot: a ragged edge that grows with uOpen
  float rag = fbm(vec2(ang * 1.6 + uSeed, uSeed) + w * 1.4) - 0.5;
  float R = uOpen * (0.9 + 0.32 * rag);
  float d = r - R;
  float blot = 1.0 - smoothstep(-0.01, 0.02, d);
  // splashes just past the edge
  float splash = step(0.8, noise(w * 9.0 + uSeed * 13.0)) * step(0.0, d) * (1.0 - smoothstep(0.0, 0.14, d)) * smoothstep(0.2, 0.6, uOpen);
  // inside: the grey space, a wash turning slowly, darker towards the rim, with a faint far horizon
  float c = cos(uTime * 0.25);
  float s = sin(uTime * 0.25);
  vec2 sw = mat2(c, -s, s, c) * w;
  float wash = fbm(sw * 2.2 + uSeed);
  vec3 col = uWash * (0.38 + 0.5 * wash) * (1.0 - 0.4 * smoothstep(0.0, 1.0, r / max(R, 0.001)));
  float horizon = 1.0 - smoothstep(0.0, 0.035, abs(q.y + 0.3 + 0.08 * (fbm(vec2(q.x * 2.5, uSeed)) - 0.5)));
  col = mix(col, uInk, 0.35 * horizon);
  // the brushed rim, dry streaks along it
  float rimW = 0.18 + 0.12 * fbm(vec2(ang * 5.0, uSeed * 3.0));
  float rim = smoothstep(-rimW, -rimW * 0.25, d);
  float streak = fbm(vec2(ang * 14.0, r * 3.0) + uSeed);
  col = mix(col, uInk, clamp(rim * (0.75 + 0.6 * streak), 0.0, 1.0));
  // the painting: rice paper inside a thin ink frame, both drawn from the top as it opens
  float frame = 0.0;
  float paper = 0.0;
  vec2 e = abs(q);
  float edge = 1.0 - max(e.x, e.y);
  if (uFrame > 0.0) {
    float band = 1.0 - smoothstep(0.012, 0.03, abs(edge - 0.035));
    float along = fract(atan(q.x, q.y) / 6.2831853 + 1.0);
    frame = band * step(along, uFrame) * (0.65 + 0.35 * noise(vec2(along * 40.0, uSeed)));
    paper = step(0.035, edge) * smoothstep(0.0, 0.5, uFrame) * 0.92;
  }
  vec3 paperColor = mix(uWash, vec3(0.93, 0.9, 0.82), 0.8) * (0.94 + 0.06 * noise(w * 40.0));
  float alpha = max(max(blot, splash), max(frame, paper));
  if (alpha < 0.01) discard;
  // paper under the ink of the splashes and the frame, the opening over all of them
  vec3 outColor = paper > 0.0 && max(splash, frame) <= 0.0 ? paperColor : uInk;
  outColor = mix(outColor, col, blot);
  gl_FragColor = vec4(outColor, alpha);
  #include <colorspace_fragment>
}`;

/** The uniforms a caller drives: how open (0..1), the time of the wash, how much of the frame is drawn (0: none). */
export interface InkUniforms {
  uOpen: { value: number };
  uTime: { value: number };
  uFrame: { value: number };
}

/**
 * The painted surface alone, a unit plane facing +Z: for the code effect and for the object layer, where a thing put back
 * into a stash goes into a small one (engine/table/objects/layer.ts). The caller owns the geometry and the material.
 */
export function inkSurface(o: { ink: string; wash: string; aspect: number; seed: number }): {
  mesh: THREE.Mesh; uniforms: InkUniforms; geometry: THREE.PlaneGeometry; material: THREE.ShaderMaterial;
} {
  const uniforms = {
    uOpen: { value: 0 },
    uTime: { value: 0 },
    uFrame: { value: 0 },
    uAspect: { value: o.aspect },
    uSeed: { value: o.seed },
    uInk: { value: new THREE.Color(o.ink) },
    uWash: { value: new THREE.Color(o.wash) },
  };
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms,
    transparent: true, depthWrite: false, depthTest: true, fog: false, toneMapped: false, side: THREE.DoubleSide,
  });
  const geometry = new THREE.PlaneGeometry(1, 1);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.visible = false;
  return { mesh, uniforms, geometry, material };
}

export const inkPortal: CodeFx<'ink-portal'> = {
  create(env, p) {
    const who = env.figure(p.on);
    const width = p.width;
    const height = width * p.tall;
    const ink = inkSurface({ ink: p.color, wash: p.color2, aspect: p.tall, seed: env.rand() * 10 });
    env.own(ink.material);
    env.own(ink.geometry);
    const { uniforms, mesh: surface } = ink;
    env.root.add(surface);

    // the way from this screen's camera to the figurine, on the ground, taken once
    const feet = new THREE.Vector3();
    env.place(p.on, feet);
    const away = new THREE.Vector3(feet.x - env.camera.position.x, 0, feet.z - env.camera.position.z);
    if (away.lengthSq() < 1e-8) away.set(0, 0, -1);
    away.normalize();
    surface.rotation.set(0, Math.atan2(-away.x, -away.z), 0);
    const back = p.back;
    const centre = new THREE.Vector3();

    const walkFrom = p.open * WALK_AT;
    return {
      update(t) {
        const life = env.life;
        env.place(p.on, feet);
        const opening = smooth(clamp01(t / p.open));
        const closing = Number.isFinite(life) ? smooth(clamp01((life - t) / p.close)) : 1;
        const open = Math.min(opening, closing);
        uniforms.uOpen.value = open;
        uniforms.uTime.value = t;
        uniforms.uFrame.value = p.frame ? smooth(clamp01((t - p.open * 0.3) / p.open)) * closing : 0;

        if (p.hand) {
          const ry = who?.actor ? who.actor.facing() : 0;
          // right = forward × up, as shared/objects/carry.ts handPoint: the hand a thing given into the hand sits in
          const fx = Math.sin(ry);
          const fz = Math.cos(ry);
          centre.set(feet.x - fz * HAND.side + fx * HAND.forward, feet.y + HAND.up, feet.z + fx * HAND.side + fz * HAND.forward);
        } else {
          centre.set(feet.x, feet.y + height / 2, feet.z);
        }
        centre.addScaledVector(away, back);
        surface.position.copy(centre);
        surface.scale.set(width, height, 1);
        surface.visible = open > 0.001;

        // the figurine stepping through: towards the surface and gone, or out of it and back in its place
        const actor = who?.actor ?? null;
        if (actor && p.pass !== 'none') {
          const u = smooth(clamp01((t - walkFrom) / p.walk));
          const inside = p.pass === 'in' ? u : 1 - u;
          if (inside > 0) {
            const pose = actor.pose();
            pose.move(away.x * back * inside, 0, away.z * back * inside);
            pose.scale(1 - (1 - SHRINK) * inside, 1 - (1 - SHRINK) * inside, 1 - (1 - SHRINK) * inside);
            pose.tint(p.color2, GREY * inside);
            const seen = 1 - clamp01((inside - 0.6) / 0.4);
            pose.fade(seen);
            if (seen <= 0) pose.hideChrome();
          }
        }
        env.root.visible = env.host.shownAt(feet.y);
      },
    };
  },
};
