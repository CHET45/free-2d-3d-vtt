// engine/world/simple-shading.ts
// The setting «Освещение: простое» (settings/quality.ts `shading`): every MeshStandardMaterial keeps its object (lots
// of code holds and changes them) and is compiled cheaper while it is on. Its program then lights the colour by the sun,
// the sky and the lamps alone — no highlights, no reflections of the environment, no bump or normal maps, no
// derivatives — several times cheaper per pixel where the browser draws without the video card (software.ts). Metals
// keep their colour instead of going black without the reflections they live on.
//
// The chunks of three.js are patched once with branches under SIMPLE_LIGHT (guarded: a three.js whose text changed
// throws, as `patchShadowPair` does); the setting adds that define to the physical shader and to the program cache
// key of every standard material (`simpleKey`, which the materials with keys of their own add too). The page drops the
// scene's environment while it is on (lights.ts `setShading`) and marks every material for an update on a switch.

import * as THREE from 'three';

const DEFINE = '#define SIMPLE_LIGHT\n';

/** The render equations of the simple light, appended to lights_physical_pars_fragment and put in place of three's. */
const SIMPLE_EQUATIONS = `
#ifdef SIMPLE_LIGHT

void RE_Direct_Simple( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	reflectedLight.directDiffuse += dotNL * directLight.color * BRDF_Lambert( material.diffuseColor );
}

void RE_IndirectDiffuse_Simple( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}

void RE_IndirectSpecular_Simple( const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
}

#undef RE_Direct
#undef RE_IndirectDiffuse
#undef RE_IndirectSpecular
#define RE_Direct				RE_Direct_Simple
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Simple
#define RE_IndirectSpecular		RE_IndirectSpecular_Simple

#endif
`;

/** What the patch relies on in each chunk; a three.js without it throws. */
const EQUATION_DEFINES = [
  '#define RE_Direct\t\t\t\tRE_Direct_Physical',
  '#define RE_IndirectDiffuse\t\tRE_IndirectDiffuse_Physical',
  '#define RE_IndirectSpecular\t\tRE_IndirectSpecular_Physical',
];
const EQUATION_HEADS = [
  'void RE_Direct_Physical( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight )',
  'void RE_IndirectDiffuse_Physical( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight )',
  'void RE_IndirectSpecular_Physical( const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight)',
];
/** The roughness from the derivatives of the normal (lights_physical_fragment). */
const GEOMETRY_ROUGHNESS = /vec3 dxy = max\( abs\( dFdx\( nonPerturbedNormal \) \), abs\( dFdy\( nonPerturbedNormal \) \) \);\s*\n\s*float geometryRoughness = max\( max\( dxy\.x, dxy\.y \), dxy\.z \);/;
/** The lookup of the multiple scattering table (lights_fragment_begin), used by the full light alone. */
const SCATTERING = /#ifdef STANDARD(\s*\n\s*float dotNVms)/;
/**
 * A point light that does not reach the pixel (lights_fragment_begin): three asks its whole equation for nothing. Left out,
 * lamps a few metres wide cost only where they shine.
 */
const POINT_LIGHT = /(PointLight pointLight;[\s\S]*?\n\t\t)(RE_Direct\( directLight,[^\n]*)/;
const PATCHED = 'RE_Direct_Simple';

export interface ShaderText {
  lights_physical_pars_fragment: string;
  lights_physical_fragment: string;
  lights_fragment_begin: string;
  normal_fragment_maps: string;
}

/**
 * The chunks with the simple branches added; pure, for the tests. Chunks already patched come back as they are; a
 * chunk without what the patch relies on throws.
 */
export function patchChunks(c: ShaderText): ShaderText {
  if (c.lights_physical_pars_fragment.includes(PATCHED)) return c;
  const changed = () => new Error('simple-shading: three.js light chunks changed; update patchChunks');
  const pars = c.lights_physical_pars_fragment;
  if (!EQUATION_DEFINES.every((d) => pars.split(d).length === 2) || !EQUATION_HEADS.every((h) => pars.split(h).length === 2)) throw changed();
  if (!GEOMETRY_ROUGHNESS.test(c.lights_physical_fragment)) throw changed();
  if ((c.lights_fragment_begin.match(new RegExp(SCATTERING.source, 'g')) ?? []).length !== 1) throw changed();
  if (!POINT_LIGHT.test(c.lights_fragment_begin)) throw changed();
  if (!c.normal_fragment_maps.includes('USE_BUMPMAP') || !c.normal_fragment_maps.includes('USE_NORMALMAP_TANGENTSPACE')) throw changed();
  return {
    lights_physical_pars_fragment: `${pars}${SIMPLE_EQUATIONS}`,
    lights_physical_fragment: c.lights_physical_fragment.replace(GEOMETRY_ROUGHNESS, (full) => `#ifdef SIMPLE_LIGHT
float geometryRoughness = 0.0;
#else
${full}
#endif`),
    lights_fragment_begin: c.lights_fragment_begin.replace(SCATTERING, '#if defined( STANDARD ) && ! defined( SIMPLE_LIGHT )$1')
      .replace(POINT_LIGHT, '$1if ( directLight.visible ) $2'),
    normal_fragment_maps: `#ifndef SIMPLE_LIGHT\n${c.normal_fragment_maps}\n#endif\n`,
  };
}

let on = false;
let fullShader: string | null = null;
const fullKey = THREE.Material.prototype.customProgramCacheKey;

/** Whether the simple light is on now. */
export function simpleShading(): boolean {
  return on;
}

/** The program cache key's mark of the simple light for a material: '|simple' on a standard material while it is on. */
export function simpleKey(material: THREE.Material): string {
  return on && (material as THREE.MeshStandardMaterial).isMeshStandardMaterial === true ? '|simple' : '';
}

/** Patches three's chunks once and gives standard materials the mark in their program key. Called again, nothing. */
export function installSimpleShading(): void {
  if (fullShader !== null) return;
  const chunks = THREE.ShaderChunk as unknown as ShaderText;
  Object.assign(THREE.ShaderChunk, patchChunks({
    lights_physical_pars_fragment: chunks.lights_physical_pars_fragment,
    lights_physical_fragment: chunks.lights_physical_fragment,
    lights_fragment_begin: chunks.lights_fragment_begin,
    normal_fragment_maps: chunks.normal_fragment_maps,
  }));
  fullShader = THREE.ShaderLib.physical.fragmentShader;
  // the default key is the text of the material's hook; a standard material adds the mark of the simple light to it
  THREE.MeshStandardMaterial.prototype.customProgramCacheKey = function (this: THREE.MeshStandardMaterial): string {
    return `${fullKey.call(this)}${simpleKey(this)}`;
  };
}

/**
 * Turns the simple light on or off for programs compiled from now on; true when it changed. The caller marks the
 * materials for an update (lights.ts `setShading`).
 */
export function setSimpleShading(next: boolean): boolean {
  installSimpleShading();
  if (next === on) return false;
  on = next;
  THREE.ShaderLib.physical.fragmentShader = on ? `${DEFINE}${fullShader}` : (fullShader as string);
  return true;
}
