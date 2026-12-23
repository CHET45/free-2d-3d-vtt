// What figurines are drawn with: the two-tone figure material, its outline, and the patch that lets any material
// take a skin.

import * as THREE from 'three';
import { simpleKey } from '../../world/simple-shading.ts';
import { mixed, type TimeMix } from '../../world/time.ts';
import type { Skin } from './types.ts';

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];
interface Uniform<T> { value: T }

/** The share of its own colour a lit figurine shows where no light reaches it. */
const FLOOR = { day: 0.06, dusk: 0.14, night: 0.34 } as const;
/** One object for every lit material, so that one write moves them all. */
const uFloor: Uniform<number> = { value: FLOOR.day };

const COMMON = '#include <common>';
const EMISSIVE = '#include <emissivemap_fragment>';
const OPAQUE = '#include <opaque_fragment>';
const BEGIN = '#include <begin_vertex>';
const PROJECT = '#include <project_vertex>';
const OUTLINE = 0x14161a;
/** Width of the outline in CSS pixels, the same near and far. */
const OUTLINE_PX = 1.5;
/** While a cut-out fades out completely its alpha test must stay compiled in. */
const LEAST_ALPHA_TEST = 1e-4;

/** The tint of every patched material: its own, whichever of its programs is drawing. */
const tints = new WeakMap<THREE.Material, Uniform<THREE.Vector4>>();

interface Unskinned {
  opacity: number;
  transparent: boolean;
  depthWrite: boolean;
  alphaTest: number;
  alphaToCoverage: boolean;
}
/** What a material was before its first skin: a fade is laid on top of that, and taken off again. */
const unskinned = new WeakMap<THREE.Material, Unskinned>();

/**
 * A chunk or a value that this three.js does not have costs the effect that needs it. The figurine is then
 * drawn without that effect, which is better than a shader that does not compile.
 */
function edit(shader: Shader, tint: Uniform<THREE.Vector4>, floor: boolean, glow: boolean): void {
  let source = shader.fragmentShader;
  if (!source.includes(COMMON)) return;
  let uniforms = '';
  if (source.includes(OPAQUE) && source.includes('vec3 outgoingLight')) {
    uniforms += '\nuniform vec4 uTint;';
    // the include moves to a line of its own: three.js resolves one only at the start of a line
    source = source.replace(OPAQUE, `outgoingLight = mix( outgoingLight, uTint.rgb, uTint.a );\n${OPAQUE}`);
    shader.uniforms.uTint = tint;
  }
  const emits = source.includes(EMISSIVE) && source.includes('vec3 totalEmissiveRadiance');
  const vertex = shader.vertexShader;
  // a varying the fragment shader reads but the vertex shader never writes would not link
  const glows = glow && emits && vertex.includes(COMMON) && vertex.includes(BEGIN);
  if (emits && (floor || glows)) {
    const terms: string[] = [];
    if (floor) {
      uniforms += '\nuniform float uFloor;';
      shader.uniforms.uFloor = uFloor;
      terms.push('uFloor');
    }
    if (glows) {
      uniforms += '\nvarying float vGlow;';
      shader.vertexShader = vertex
        .replace(COMMON, `${COMMON}\nattribute float glow;\nvarying float vGlow;`)
        .replace(BEGIN, `${BEGIN}\nvGlow = glow;`);
      terms.push('vGlow');
    }
    const share = terms.length > 1 ? `( ${terms.join(' + ')} )` : terms[0];
    source = source.replace(EMISSIVE, `${EMISSIVE}\ntotalEmissiveRadiance += diffuseColor.rgb * ${share};`);
  }
  shader.fragmentShader = source.replace(COMMON, COMMON + uniforms);
}

/**
 * Adds the tint mix, and for a lit material (`floor`) the light floor, to any mesh material; `glow` adds the
 * share of its own colour each vertex shows whatever the light, read from the geometry's `glow` attribute.
 * A hook and a program key the material already has keep working. Patching twice changes nothing.
 */
export function patchSkin<T extends THREE.Material>(material: T, o: { floor: boolean; glow?: boolean }): T {
  if (tints.has(material)) return material;
  const tint: Uniform<THREE.Vector4> = { value: new THREE.Vector4(0, 0, 0, 0) };
  tints.set(material, tint);
  const floor = o.floor;
  const glow = o.glow === true;
  const hook = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  // three.js tells programs apart by the text of the hook unless the material has a key of its own. That text is
  // about to become the wrapper below, the same for every material, so the older hook's text stands in for it.
  // (a standard material's own key is that text and the mark of the simple light, which is added below anyway)
  const plain = key === THREE.Material.prototype.customProgramCacheKey || key === THREE.MeshStandardMaterial.prototype.customProgramCacheKey;
  const olderKey = plain ? () => hook.toString() : () => key.call(material);
  material.onBeforeCompile = (shader, renderer) => {
    hook.call(material, shader, renderer);
    edit(shader, tint, floor, glow);
  };
  material.customProgramCacheKey = () => `${olderKey()}|skin${floor ? '+floor' : ''}${glow ? '+glow' : ''}${simpleKey(material)}`;
  return material;
}

/** A share between 0 and 1; `otherwise` for a value that is no number. */
function share(v: number, otherwise: number): number {
  if (v >= 1) return 1;
  if (v <= 0) return 0;
  return v > 0 ? v : otherwise;
}

/**
 * Writes a skin into a material: the tint (patched materials only), opacity, blending and depth writing.
 * A material that was translucent or alpha-tested before stays so; the skin is laid on top.
 */
export function applySkin(material: THREE.Material, skin: Skin): void {
  tints.get(material)?.value.set(skin.tint.r, skin.tint.g, skin.tint.b, share(skin.tintAmount, 0));

  let was = unskinned.get(material);
  if (!was) {
    was = {
      opacity: material.opacity,
      transparent: material.transparent,
      depthWrite: material.depthWrite,
      alphaTest: material.alphaTest,
      alphaToCoverage: material.alphaToCoverage,
    };
    unskinned.set(material, was);
  }
  const k = share(skin.opacity, 1);
  const faded = k < 1;
  const transparent = was.transparent || faded;
  // coverage is made from the alpha test alone: with it a faded picture would come out solid again
  const coverage = was.alphaToCoverage && !faded;
  if (material.transparent !== transparent || material.alphaToCoverage !== coverage) {
    material.transparent = transparent;
    material.alphaToCoverage = coverage;
    // both are compiled into the program
    material.needsUpdate = true;
  }
  material.depthWrite = was.depthWrite && !faded;
  material.opacity = was.opacity * k;
  // the shader tests alpha after the opacity is multiplied in, so the threshold has to shrink with it
  if (was.alphaTest > 0) material.alphaTest = Math.max(was.alphaTest * k, LEAST_ALPHA_TEST);
}

/** Light floor of every patched lit material: 0.06 by day, 0.14 at dusk, 0.34 at night. */
export function setFigureLighting(preset: 'day' | 'dusk' | 'night'): void {
  uFloor.value = FLOOR[preset];
}

/** The same between two times of day. */
export function mixFigureLighting(mix: TimeMix): void {
  uFloor.value = mixed(mix, (time) => FLOOR[time]);
}

let gradient: THREE.DataTexture | null = null;
let gradientUsers = 0;

/** Two tones with the border where the light grazes the surface. */
function takeGradient(): THREE.DataTexture {
  gradientUsers++;
  if (gradient === null) {
    gradient = new THREE.DataTexture(new Uint8Array([150, 255]), 2, 1, THREE.RedFormat);
    gradient.magFilter = THREE.NearestFilter;
    gradient.minFilter = THREE.NearestFilter;
    gradient.needsUpdate = true;
  }
  return gradient;
}

function dropGradient(): void {
  if (--gradientUsers > 0 || gradient === null) return;
  gradient.dispose();
  gradient = null;
}

/**
 * A new toon material for one figure: colours from the vertices, the skin patch with the light floor and the glow.
 * All of them compile to one program and share one gradient; dispose the material to give its share back.
 */
export function createFigureMaterial(): THREE.MeshToonMaterial {
  const material = patchSkin(new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: takeGradient() }), { floor: true, glow: true });
  const release = (): void => {
    // three.js lets a material be disposed again and again; the gradient is given back once
    material.removeEventListener('dispose', release);
    dropGradient();
  };
  material.addEventListener('dispose', release);
  return material;
}

/**
 * A new outline material bound to that viewport vector: back faces in the outline colour, pushed out in screen space
 * along the geometry's `onormal`, so the line is as wide 30 m away as 5 m away. All of them compile to one program.
 */
export function createOutlineMaterial(viewport: THREE.Vector2): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ color: OUTLINE, side: THREE.BackSide });
  const uViewport: Uniform<THREE.Vector2> = { value: viewport };
  material.onBeforeCompile = (shader) => {
    const source = shader.vertexShader;
    // without the chunks the hull stays where the body is, hidden behind it
    if (!source.includes(COMMON) || !source.includes(PROJECT)) return;
    shader.uniforms.uViewport = uViewport;
    shader.vertexShader = source
      .replace(COMMON, `${COMMON}\nattribute vec3 onormal;\nuniform vec2 uViewport;`)
      .replace(
        PROJECT,
        `${PROJECT}
vec3 oN = normalMatrix * onormal;
float oLen = length( oN.xy );
// a viewport that has no size yet must not divide by zero
if ( oLen > 1e-5 ) gl_Position.xy += ( oN.xy / oLen ) * ( ${OUTLINE_PX.toFixed(1)} * 2.0 / max( uViewport, vec2( 1.0 ) ) ) * gl_Position.w;`,
      );
  };
  material.customProgramCacheKey = () => 'figure-outline';
  return material;
}
