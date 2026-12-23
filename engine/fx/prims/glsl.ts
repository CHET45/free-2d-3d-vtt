// What every primitive's shader shares: the style ramp, the common uniforms, the material settings, and the numbers
// that name a shape or mode inside a uniform. Blocks write these numbers, so they live in one place.
import * as THREE from 'three';
import type { Style } from '../../../shared/fx/vocab.ts';

/** uStyle: the index of the style in STYLES. Switching style is a uniform, never a new shader. */
export const STYLE_INDEX: Readonly<Record<Style, number>> = {
  energy: 0, cursed: 1, fire: 2, lightning: 3, smoke: 4, ink: 5, light: 6, solid: 7,
};
/** Styles drawn with additive blending; the others blend normally. */
export const ADDITIVE: ReadonlySet<Style> = new Set<Style>(['energy', 'fire', 'lightning', 'light']);

/** sprite uShape */
export const SPRITE_SHAPE = { halo: 0, star: 1, ring: 2 } as const;
/** particles uMode */
export const PARTICLE_MODE = { burst: 0, gather: 1, rise: 2, fall: 3, orbit: 4, stream: 5 } as const;
/** particles uSprite */
export const PARTICLE_SPRITE = { dot: 0, spark: 1, flake: 2, smoke: 3, shard: 4 } as const;
/** particles uArea[0].x: the kind of the aimed shape; 0 spreads over a disc of uRadius around the origin instead. */
export const AREA_KIND = { none: 0, circle: 1, cone: 2, line: 3, rect: 4 } as const;
/** disc uShape */
export const DISC_SHAPE = { circle: 0, ring: 1, sector: 2, box: 3 } as const;
/** disc uAppear.x */
export const DISC_APPEAR = { grow: 0, fade: 1, draw: 2 } as const;
/** disc uVanish.x; `shrink` is drawn by lowering uGrow. */
export const DISC_VANISH = { fade: 0, shrink: 1, burn: 2 } as const;
/** ribbon uTaper */
export const RIBBON_TAPER = { none: 0, tail: 1, ends: 2 } as const;
/** mesh uRevealMode */
export const REVEAL_MODE = { up: 0, down: 1, weave: 2 } as const;

/** Render order: discs under meshes under the rest; aiming (11) and the ruler (12) draw over all of them. */
export const ORDER = { disc: 6, mesh: 7, other: 8 } as const;

export function commonUniforms(noise: THREE.Texture): Record<string, THREE.IUniform> {
  return {
    uColor: { value: new THREE.Color(1, 1, 1) },
    uColor2: { value: new THREE.Color(1, 1, 1) },
    uAlpha: { value: 1 },
    uStyle: { value: 0 },
    uTime: { value: 0 },
    uNoise: { value: noise },
  };
}

/** Effects keep their own brightness under the grade and through fog, and never write depth. */
export function fxMaterial(vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>, side: THREE.Side = THREE.FrontSide): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: false,
    side,
  });
}

/**
 * Fragment chunk: the common uniforms and styleColor(style, colour, colour2, i, q). `i` runs from 0 at the edge to
 * 1 at the core; `q` is a surface coordinate for the style's own moving pattern. Returns the colour and an alpha factor.
 */
export const STYLE_GLSL = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uColor2;
uniform float uAlpha;
uniform float uStyle;
uniform float uTime;
uniform sampler2D uNoise;

float fxNoise(vec2 q) {
  return texture2D(uNoise, q).r;
}

vec4 styleColor(float style, vec3 c, vec3 c2, float i, vec2 q) {
  i = clamp(i, 0.0, 1.0);
  int s = int(style + 0.5);
  if (s == 0) {
    float n = fxNoise(q * 0.5 + vec2(uTime * 0.15, -uTime * 0.1));
    float k = clamp(i * (0.8 + 0.4 * n), 0.0, 1.0);
    return vec4(mix(c, c2, smoothstep(0.55, 1.0, k)), k);
  }
  if (s == 1) {
    float n = fxNoise(q * 0.7 + vec2(0.0, -uTime * 0.3));
    float edge = 0.12 + 0.3 * n;
    float rim = 1.0 - smoothstep(0.25, 0.7, i + 0.2 * n);
    return vec4(mix(c2, c * 1.4, rim), smoothstep(edge, edge + 0.12, i));
  }
  if (s == 2) {
    float n = fxNoise(q * 0.8 + vec2(0.0, -uTime * 0.9));
    float k = clamp(i + (n - 0.5) * 0.5, 0.0, 1.0);
    vec3 col = k < 0.5 ? mix(vec3(0.25, 0.02, 0.0), c, k * 2.0) : mix(c, c2, (k - 0.5) * 2.0);
    return vec4(col, smoothstep(0.08, 0.35, k));
  }
  if (s == 3) {
    float f = floor(uTime * 18.0);
    float n = fxNoise(q * 1.5 + vec2(f * 0.37, f * 0.71));
    float core = step(0.72, i + 0.25 * n);
    float halo = smoothstep(0.0, 0.6, i) * (0.35 + 0.65 * step(0.45, n));
    return vec4(mix(c, c2, core), max(core, halo));
  }
  if (s == 4) {
    float n = fxNoise(q * 0.4 + vec2(uTime * 0.05, -uTime * 0.08));
    vec3 grey = vec3(dot(c, vec3(0.299, 0.587, 0.114)));
    return vec4(mix(mix(c, grey, 0.5), c2, 0.5 * i), smoothstep(0.0, 0.8, i) * (0.45 + 0.4 * n));
  }
  if (s == 5) {
    float n = fxNoise(q * 1.2);
    float e = 0.18 + 0.25 * n;
    return vec4(mix(c, c2, 0.85), smoothstep(e, e + 0.06, i));
  }
  if (s == 6) {
    return vec4(mix(c, c2, i * i), i);
  }
  return vec4(mix(c, c2, smoothstep(0.6, 0.95, i)), smoothstep(0.08, 0.14, i));
}
`;

/** End of every fragment shader: alpha cut and the output colour space. */
export function finish(color: string, alpha: string): string {
  return /* glsl */ `
  float fxA = ${alpha};
  if (fxA < 0.003) discard;
  gl_FragColor = vec4(${color}, fxA);
  #include <colorspace_fragment>
`;
}
