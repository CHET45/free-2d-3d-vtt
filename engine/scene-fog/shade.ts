// The fog of war in the materials of a 3D scene: a surface nobody of the viewer's has explored is painted in the
// colour of the darkness, an explored one is dimmed and loses most of its colour, one seen now and one the server knows
// no surface at are drawn as they are. The states come from a volume texture (field.ts), read once or twice a pixel.
//
// Every material of what the scene built gets the same few lines in its own shader, over whatever hook it has already;
// all of them share the uniforms, so a new state is one upload. A three.js whose shader text has no place for the lines
// throws when the scene is taken, before anything is drawn with them, and the page goes on without the darkness.

import * as THREE from 'three';
import { FOG_COLOR } from '../fog/color.ts';
import { simpleKey } from '../world/simple-shading.ts';
import type { FogField, LayerSpan } from './field.ts';

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

/** How much of its colour and of its light an explored surface keeps. */
const KEEP_COLOR = 0.35;
const KEEP_LIGHT = 0.45;
/** Metres to either side of a surface where its voxel is asked for: a face on the border of two belongs to one. */
const OFF = 0.02;

const VERTEX_HEAD = /void main\(\) \{/;
const VERTEX_AT = '#include <project_vertex>';
/** A sprite places itself. */
const SPRITE_AT = /gl_Position = projectionMatrix \* mvPosition;/;
const FRAGMENT_AT = '#include <opaque_fragment>';

const PARS = `
uniform highp sampler3D sightFog;
uniform vec4 sightGrid;
uniform vec2 sightStep;
uniform vec3 sightDark;
uniform bool sightNone;
varying vec3 vSightView;
int sightState( const in vec3 p, const in int face ) {
	if ( sightNone ) return 1;
	ivec3 q = ivec3( floor( ( floor( p * sightStep.x + sightGrid.w ) - sightGrid.xyz ) / sightStep.y ) );
	if ( any( lessThan( q, ivec3( 0 ) ) ) || any( greaterThanEqual( q, textureSize( sightFog, 0 ) ) ) ) return 0;
	ivec2 t = ivec2( texelFetch( sightFog, q, 0 ).rg * 255.0 + 0.5 );
	if ( face < 0 ) return max( max( max( t.x & 3, ( t.x >> 2 ) & 3 ), max( ( t.x >> 4 ) & 3, t.x >> 6 ) ), max( t.y & 3, ( t.y >> 2 ) & 3 ) );
	return ( ( face < 4 ? t.x : t.y ) >> ( ( face & 3 ) * 2 ) ) & 3;
}
`;

/** World point of the pixel, the side it faces, its state; a point or a line has no side and takes the best of its voxel. */
const body = (loose: boolean, dark: string): string => `
int sightIs;
{
	vec3 sightP = cameraPosition + ( vec4( vSightView, 0.0 ) * viewMatrix ).xyz;
	${loose ? 'sightIs = sightState( sightP, -1 );' : `vec3 sightN = normalize( cross( dFdx( sightP ), dFdy( sightP ) ) );
	vec3 sightA = abs( sightN );
	int sightFace = sightA.y >= sightA.x && sightA.y >= sightA.z ? ( sightN.y >= 0.0 ? 2 : 3 )
		: sightA.x >= sightA.z ? ( sightN.x >= 0.0 ? 0 : 1 ) : ( sightN.z >= 0.0 ? 4 : 5 );
	sightIs = sightState( sightP - sightN * ${OFF.toFixed(3)}, sightFace );
	if ( sightIs == 0 ) sightIs = sightState( sightP + sightN * ${OFF.toFixed(3)}, sightFace );
	// a wall seen from within, where it is cut open (engine/level3d/hole.ts), is as well known as its outer side
	if ( sightIs == 0 && ! gl_FrontFacing ) sightIs = sightState( sightP + sightN * ${OFF.toFixed(3)}, sightFace ^ 1 );`}
	if ( sightIs == 1 ) outgoingLight = ${dark};
	else if ( sightIs == 2 ) outgoingLight = mix( vec3( dot( outgoingLight, vec3( 0.2126, 0.7152, 0.0722 ) ) ), outgoingLight, ${KEEP_COLOR} ) * ${KEEP_LIGHT};
}
`;

/** The haze of the distance would draw the dark things as grey shapes, the nearer the blacker: in the dark there is none. */
const HAZE_AT = '#include <fog_fragment>';
const HAZE = `if ( sightIs != 1 ) {\n${HAZE_AT}\n}`;

/** The shader with the lines of the fog; one without a place for them throws. `added`: what it draws is added to the picture, so in the dark it is nothing. */
export function patchText(shader: Pick<Shader, 'vertexShader' | 'fragmentShader'>, loose: boolean, added = false): void {
  const { vertexShader: vertex, fragmentShader: fragment } = shader;
  const placed = vertex.includes(VERTEX_AT) ? VERTEX_AT : SPRITE_AT.exec(vertex)?.[0];
  if (placed === undefined || !VERTEX_HEAD.test(vertex) || !VERTEX_HEAD.test(fragment) || !fragment.includes(FRAGMENT_AT)) {
    throw new Error('scene-fog: the shader of a scene material has no place for the fog of war; update patchText');
  }
  shader.vertexShader = vertex.replace(VERTEX_HEAD, 'varying vec3 vSightView;\n$&').replace(placed, `${placed}\nvSightView = mvPosition.xyz;`);
  shader.fragmentShader = fragment.replace(VERTEX_HEAD, `${PARS}$&`).replace(FRAGMENT_AT, `${body(loose, added ? 'vec3( 0.0 )' : 'sightDark')}${FRAGMENT_AT}`).replace(HAZE_AT, HAZE);
}

export interface SceneShade {
  /** Teaches every material under these to read the fog; called again it takes the new ones alone. */
  take(roots: Iterable<THREE.Object3D>): void;
  /** The field to shade by; 'dark': nothing is explored anywhere; null: everything as it is drawn. */
  show(field: FogField | 'dark' | null): void;
  /** The bytes of these layers of the field changed: they alone go to the video card. */
  changed(layers: LayerSpan, renderer: Pick<THREE.WebGLRenderer, 'copyTextureToTexture'>): void;
}

/** three's own shader of each kind of material the fog reaches; any other (a scene's own program) is left as it is. */
const SHADERS: Record<string, keyof typeof THREE.ShaderLib> = {
  MeshBasicMaterial: 'basic', MeshLambertMaterial: 'lambert', MeshPhongMaterial: 'phong', MeshStandardMaterial: 'physical', MeshPhysicalMaterial: 'physical',
  MeshToonMaterial: 'toon', MeshMatcapMaterial: 'matcap', PointsMaterial: 'points', SpriteMaterial: 'sprite', LineBasicMaterial: 'basic', LineDashedMaterial: 'dashed',
};
const loose = (m: THREE.Material): boolean => (m as THREE.PointsMaterial).isPointsMaterial === true
  || (m as THREE.SpriteMaterial).isSpriteMaterial === true || (m as THREE.LineBasicMaterial).isLineBasicMaterial === true;

export function createSceneShade(): SceneShade {
  const empty = volume(new Uint8Array(2), 1, 1, 1);
  empty.needsUpdate = true;
  const uniforms = {
    sightFog: { value: empty },
    /** The corner of the texture in voxels, and the shift of the grid. */
    sightGrid: { value: new THREE.Vector4() },
    /** Voxels to a metre, voxels to a texel. */
    sightStep: { value: new THREE.Vector2(1, 1) },
    sightDark: { value: new THREE.Color(FOG_COLOR) },
    /** Everything is dark: the shape of the scene is still to come. */
    sightNone: { value: false },
  };
  /** The bytes of the field again, as a texture that never goes to the card itself: its layers are copied from it. */
  let source = empty;
  const span = new THREE.Box3();
  const taken = new WeakSet<THREE.Material>();

  function teach(material: THREE.Material): void {
    const shaderId = SHADERS[material.type];
    if (taken.has(material) || shaderId === undefined) return;
    const free = loose(material);
    const added = material.blending === THREE.AdditiveBlending || material.blending === THREE.CustomBlending;
    // asked of three's own text first: past this point an error would stop the drawing
    const { vertexShader, fragmentShader } = THREE.ShaderLib[shaderId];
    patchText({ vertexShader, fragmentShader }, free, added);
    taken.add(material);
    const hook = material.onBeforeCompile;
    const key = material.customProgramCacheKey;
    // the older hook's text tells its program apart, as in engine/table/figure/material.ts `patchSkin`
    const plain = key === THREE.Material.prototype.customProgramCacheKey || key === THREE.MeshStandardMaterial.prototype.customProgramCacheKey;
    const olderKey = plain ? () => `${hook.toString()}${simpleKey(material)}` : () => key.call(material);
    material.onBeforeCompile = (shader, renderer) => {
      hook.call(material, shader, renderer);
      try {
        patchText(shader, free, added);
      } catch (e) {
        console.warn(e, material.name);
        return;
      }
      Object.assign(shader.uniforms, uniforms);
    };
    material.customProgramCacheKey = () => `${olderKey()}${added ? '|added' : ''}|fog`;
    material.needsUpdate = true;
  }

  return {
    take(roots) {
      for (const root of roots) {
        root.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
          if (m === undefined) return;
          for (const x of Array.isArray(m) ? m : [m]) teach(x);
        });
      }
    },
    show(field) {
      const was = uniforms.sightFog.value;
      uniforms.sightNone.value = field === 'dark';
      if (field === null || field === 'dark') {
        uniforms.sightFog.value = source = empty;
      } else {
        const dims = field.dims as [number, number, number];
        uniforms.sightFog.value = volume(field.data, ...dims);
        uniforms.sightFog.value.needsUpdate = true;
        source = volume(field.data, ...dims);
        uniforms.sightGrid.value.set(field.min[0], field.min[1], field.min[2], field.shift);
        uniforms.sightStep.value.set(1 / field.size, field.coarse);
      }
      if (was !== empty) was.dispose();
    },
    changed([from, to], renderer) {
      if (source === empty) return;
      const { width, height } = source.image;
      span.min.set(0, 0, from);
      span.max.set(width, height, to);
      // a texture not on the card yet goes there whole first, with these layers in it
      renderer.copyTextureToTexture(source, uniforms.sightFog.value, span, span.min);
    },
  };
}

function volume(data: Uint8Array, w: number, h: number, d: number): THREE.Data3DTexture {
  const t = new THREE.Data3DTexture(data, w, h, d);
  t.format = THREE.RGFormat;
  t.type = THREE.UnsignedByteType;
  t.minFilter = t.magFilter = THREE.NearestFilter;
  // two bytes to a texel: rows of any width
  t.unpackAlignment = 1;
  t.generateMipmaps = false;
  return t;
}
