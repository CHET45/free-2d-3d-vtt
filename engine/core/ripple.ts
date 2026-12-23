// Water that ripples: a material with a normal map (`m.water`) reads it twice, the two waves run across each other, so
// the surface stirs in place and does not slide by like a belt. The loop is decorative (`b.animate`) and asks for a frame
// only while some of the water was in the last one.

import * as THREE from 'three';

const LINE = 'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;';
const WAVES = `vec3 mapN = texture2D( normalMap, vNormalMapUv + rippleAt * vec2( 0.014, 0.022 ) ).xyz + texture2D( normalMap, vNormalMapUv * 1.37 - rippleAt * vec2( 0.021, 0.009 ) ).xyz - 1.0;
	mapN.xy *= 1.4;`;

/** The normal map's part of the shader with the two waves; pure, for the tests. Throws on a three.js whose text changed. */
export function waves(chunk: string): string {
  if (chunk.split(LINE).length !== 2) throw new Error('ripple: three.js normal map chunk changed; update waves');
  return chunk.replace(LINE, WAVES);
}

const clocks = new WeakMap<THREE.Material, { value: number }>();

/** The clock of a material's waves; the first call teaches the material to ripple. */
function clockOf(material: THREE.MeshStandardMaterial): { value: number } {
  const known = clocks.get(material);
  if (known) return known;
  const clock = { value: 0 };
  clocks.set(material, clock);
  const chunk = waves(THREE.ShaderChunk.normal_fragment_maps);
  // the text of this hook is the material's key in three's cache of programs
  material.onBeforeCompile = (shader) => {
    shader.uniforms.rippleAt = clock;
    shader.fragmentShader = `uniform float rippleAt;\n${shader.fragmentShader.replace('#include <normal_fragment_maps>', chunk)}`;
  };
  material.needsUpdate = true;
  return clock;
}

/** The loop of these surfaces for `b.animate`; throws when one of them has no normal map to ripple. */
export function rippleLoop(surfaces: readonly THREE.Mesh[]): (t: number) => boolean {
  const own = new Set<{ value: number }>();
  let seen = true;
  for (const mesh of surfaces) {
    const m = mesh.material as THREE.MeshStandardMaterial;
    if (Array.isArray(m) || m.isMeshStandardMaterial !== true || !m.normalMap) throw new Error('ripple: a mesh with one material that has a normal map, such as m.water');
    own.add(clockOf(m));
    mesh.onBeforeRender = () => {
      seen = true;
    };
  }
  return (t) => {
    // out of sight it asks for nothing; the frame that shows it again wakes it
    if (t > 0 && !seen) return false;
    seen = false;
    for (const clock of own) clock.value = t;
    return true;
  };
}
