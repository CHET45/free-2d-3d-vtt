import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { applySkin, createFigureMaterial, patchSkin, setFigureLighting } from './material.ts';

// The edits are matched by what they do, not by their spelling: the figure builder of stage B adds its glow
// into the floor line (S2 §5.2 writes `diffuseColor.rgb * (uFloor + vGlow)`), and S2 spaces the tint line otherwise.
const TINT_LINE = /outgoingLight\s*=\s*mix\(\s*outgoingLight\s*,\s*uTint\.rgb\s*,\s*uTint\.a\s*\)\s*;/g;
const FLOOR_LINE = /totalEmissiveRadiance\s*\+=\s*diffuseColor\.rgb\s*\*[^;\n]*\buFloor\b[^;\n]*;/g;
const TINT_UNIFORM = /\buniform\s+vec4\s+uTint\s*;/g;
const FLOOR_UNIFORM = /\buniform\s+float\s+uFloor\s*;/g;

const skin = (opacity, tintAmount = 0, tint = new THREE.Color(1, 0, 0)) => ({ opacity, tint, tintAmount });
/** A lit material with the skin patch and nothing shared, for tests that only read its shader. */
const lit = () => patchSkin(new THREE.MeshToonMaterial(), { floor: true });

/** What three.js hands to onBeforeCompile for a material of that kind, after the material's hook has run. */
function compiled(material, lib, fragment = THREE.ShaderLib[lib].fragmentShader) {
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib[lib].vertexShader, fragmentShader: fragment };
  material.onBeforeCompile(shader, null);
  return shader;
}

const count = (text, part) => (typeof part === 'string' ? text.split(part).length - 1 : (text.match(part) ?? []).length);
const where = (text, part) => (typeof part === 'string' ? text.indexOf(part) : text.search(part));

test('the figure material: two tones from a 2 x 1 gradient, colours from the vertices', () => {
  const m = createFigureMaterial();
  assert.ok(m.isMeshToonMaterial);
  assert.equal(m.vertexColors, true);
  const map = m.gradientMap;
  assert.deepEqual([...map.image.data], [150, 255]);
  assert.deepEqual([map.image.width, map.image.height], [2, 1]);
  assert.equal(map.format, THREE.RedFormat);
  assert.equal(map.magFilter, THREE.NearestFilter);
  assert.equal(map.minFilter, THREE.NearestFilter);
  m.dispose();
});

test('the figure material: the light floor and the tint sit where the shader has what they read', () => {
  const m = createFigureMaterial();
  const { fragmentShader: f, uniforms } = compiled(m, 'toon');
  assert.equal(count(f, TINT_UNIFORM), 1);
  assert.equal(count(f, FLOOR_UNIFORM), 1);
  assert.equal(count(f, FLOOR_LINE), 1);
  assert.equal(count(f, TINT_LINE), 1);

  const at = (part) => {
    assert.equal(count(f, part), 1, String(part));
    return where(f, part);
  };
  assert.ok(at(TINT_UNIFORM) < at('void main()'));
  assert.ok(at(FLOOR_UNIFORM) < at('void main()'));
  assert.ok(at('vec4 diffuseColor') < at(FLOOR_LINE));
  assert.ok(at('#include <color_fragment>') < at(FLOOR_LINE), 'the floor is a share of the vertex colour');
  assert.ok(at('vec3 totalEmissiveRadiance') < at(FLOOR_LINE));
  assert.ok(at(FLOOR_LINE) < at('vec3 outgoingLight'));
  assert.ok(at('vec3 outgoingLight') < at(TINT_LINE));
  assert.ok(at(TINT_LINE) < at('#include <opaque_fragment>'));
  // three.js resolves an include only where it starts a line
  assert.match(f, /^[ \t]*#include +<opaque_fragment>/m);
  assert.match(f, /^[ \t]*#include +<common>/m);

  assert.ok(uniforms.uTint.value.isVector4);
  assert.deepEqual(uniforms.uTint.value.toArray(), [0, 0, 0, 0]);
  assert.equal(typeof uniforms.uFloor.value, 'number');
  m.dispose();
});

test('every figure material compiles to one program and keeps its own tint', () => {
  const a = createFigureMaterial();
  const b = createFigureMaterial();
  assert.equal(a.customProgramCacheKey(), b.customProgramCacheKey());
  const ua = compiled(a, 'toon').uniforms;
  const ub = compiled(b, 'toon').uniforms;
  assert.notEqual(ua.uTint, ub.uTint);
  assert.equal(ua.uFloor, ub.uFloor, 'one floor for all');
  assert.equal(compiled(a, 'toon').uniforms.uTint, ua.uTint, 'a second program of one material reads the same tint');
  a.dispose();
  b.dispose();
});

test('an unlit material gets the tint and no floor, and another program than a lit one', () => {
  const card = patchSkin(new THREE.MeshBasicMaterial(), { floor: false });
  const { fragmentShader: f, uniforms } = compiled(card, 'basic');
  assert.equal(count(f, TINT_LINE), 1);
  assert.equal(count(f, TINT_UNIFORM), 1);
  assert.ok(f.indexOf('vec3 outgoingLight') < where(f, TINT_LINE));
  assert.ok(where(f, TINT_LINE) < f.indexOf('#include <opaque_fragment>'));
  assert.equal(count(f, 'uFloor'), 0);
  assert.equal(uniforms.uFloor, undefined);
  assert.ok(uniforms.uTint.value.isVector4);

  const flat = patchSkin(new THREE.MeshToonMaterial(), { floor: false });
  const lit = patchSkin(new THREE.MeshToonMaterial(), { floor: true });
  assert.notEqual(flat.customProgramCacheKey(), lit.customProgramCacheKey());
  assert.equal(count(compiled(flat, 'toon').fragmentShader, 'uFloor'), 0);
});

test('a lit material of another kind takes the same edits', () => {
  const m = patchSkin(new THREE.MeshStandardMaterial(), { floor: true });
  const f = compiled(m, 'standard').fragmentShader;
  assert.equal(count(f, FLOOR_LINE), 1);
  assert.equal(count(f, TINT_LINE), 1);
  assert.ok(f.indexOf('vec3 totalEmissiveRadiance') < where(f, FLOOR_LINE));
  assert.ok(f.indexOf('vec3 outgoingLight') < where(f, TINT_LINE));
});

test('a chunk that three.js no longer has costs that effect, never a shader that does not compile', () => {
  const source = THREE.ShaderLib.toon.fragmentShader;

  const noTint = compiled(lit(), 'toon', source.replace('#include <opaque_fragment>', '#include <output_fragment>'));
  assert.equal(count(noTint.fragmentShader, 'uTint'), 0);
  assert.equal(noTint.uniforms.uTint, undefined);
  assert.equal(count(noTint.fragmentShader, FLOOR_LINE), 1);
  assert.equal(count(noTint.fragmentShader, FLOOR_UNIFORM), 1);

  const noFloor = compiled(lit(), 'toon', source.replace('#include <emissivemap_fragment>', '#include <emissive_fragment>'));
  assert.equal(count(noFloor.fragmentShader, 'uFloor'), 0);
  assert.equal(noFloor.uniforms.uFloor, undefined);
  assert.equal(count(noFloor.fragmentShader, TINT_LINE), 1);

  const bare = source.replace('#include <common>', '#include <shared>');
  const nothing = compiled(lit(), 'toon', bare);
  assert.equal(nothing.fragmentShader, bare);
  assert.deepEqual(nothing.uniforms, {});
});

test('patchSkin keeps the hook and the key a material already had', () => {
  const m = new THREE.MeshStandardMaterial();
  let sawTint = null;
  m.onBeforeCompile = (shader) => {
    sawTint = shader.fragmentShader.includes('uTint');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float mine;');
  };
  m.customProgramCacheKey = () => 'mine';
  assert.equal(patchSkin(m, { floor: true }), m);
  const f = compiled(m, 'standard').fragmentShader;
  assert.equal(sawTint, false, 'the older hook runs first');
  assert.equal(count(f, 'uniform float mine;'), 1);
  assert.equal(count(f, TINT_LINE), 1);
  assert.ok(m.customProgramCacheKey().includes('mine'));

  const other = new THREE.MeshStandardMaterial();
  other.customProgramCacheKey = () => 'other';
  patchSkin(other, { floor: true });
  assert.notEqual(other.customProgramCacheKey(), m.customProgramCacheKey());
});

test('two older hooks without a key of their own never end up in one program', () => {
  const a = new THREE.MeshStandardMaterial();
  a.onBeforeCompile = (shader) => {
    shader.fragmentShader += '\n// first';
  };
  const b = new THREE.MeshStandardMaterial();
  b.onBeforeCompile = (shader) => {
    shader.fragmentShader += '\n// second';
  };
  patchSkin(a, { floor: true });
  patchSkin(b, { floor: true });
  assert.notEqual(a.customProgramCacheKey(), b.customProgramCacheKey());
  assert.ok(compiled(a, 'standard').fragmentShader.endsWith('// first'));
  assert.ok(compiled(b, 'standard').fragmentShader.endsWith('// second'));
});

test('a shader without the values the edits read is left without them', () => {
  const source = THREE.ShaderLib.toon.fragmentShader;

  const noLight = compiled(lit(), 'toon', source.replace('vec3 outgoingLight', 'vec3 leavingLight'));
  assert.equal(count(noLight.fragmentShader, 'uTint'), 0);
  assert.equal(noLight.uniforms.uTint, undefined);
  assert.equal(count(noLight.fragmentShader, FLOOR_LINE), 1);

  const noGlow = compiled(lit(), 'toon', source.replace('vec3 totalEmissiveRadiance', 'vec3 emitted'));
  assert.equal(count(noGlow.fragmentShader, 'uFloor'), 0);
  assert.equal(noGlow.uniforms.uFloor, undefined);
  assert.equal(count(noGlow.fragmentShader, TINT_LINE), 1);
});

test('a material is patched once, however often it is asked', () => {
  const m = new THREE.MeshBasicMaterial();
  patchSkin(m, { floor: false });
  const key = m.customProgramCacheKey();
  patchSkin(m, { floor: false });
  assert.equal(m.customProgramCacheKey(), key);
  assert.equal(count(compiled(m, 'basic').fragmentShader, TINT_UNIFORM), 1);
});

test('setFigureLighting moves the floor of every lit material at once', () => {
  const a = createFigureMaterial();
  const floor = compiled(a, 'toon').uniforms.uFloor;
  try {
    setFigureLighting('night');
    assert.equal(floor.value, 0.34);
    setFigureLighting('dusk');
    assert.equal(floor.value, 0.14);
    setFigureLighting('day');
    assert.equal(floor.value, 0.06);
  } finally {
    setFigureLighting('day');
    a.dispose();
  }
});

test('applySkin writes the tint and clamps its amount', () => {
  const m = createFigureMaterial();
  const tint = compiled(m, 'toon').uniforms.uTint.value;
  applySkin(m, skin(1, 0.4, new THREE.Color(0.2, 0.4, 0.6)));
  assert.deepEqual(tint.toArray().map((v) => Math.round(v * 1e6) / 1e6), [0.2, 0.4, 0.6, 0.4]);
  applySkin(m, skin(1, 7));
  assert.equal(tint.w, 1);
  applySkin(m, skin(1, -1));
  assert.equal(tint.w, 0);
  assert.equal(m.transparent, false, 'a tint alone does not make a figure blend');
  m.dispose();
});

test('applySkin: a fade turns blending on and depth writing off, and asks for the other program once', () => {
  const m = createFigureMaterial();
  const v0 = m.version;
  applySkin(m, skin(1));
  assert.deepEqual([m.transparent, m.depthWrite, m.opacity, m.version], [false, true, 1, v0]);

  applySkin(m, skin(0.5));
  assert.deepEqual([m.transparent, m.depthWrite, m.opacity, m.version], [true, false, 0.5, v0 + 1]);
  applySkin(m, skin(0.3));
  assert.deepEqual([m.transparent, m.depthWrite, m.opacity, m.version], [true, false, 0.3, v0 + 1]);

  applySkin(m, skin(1));
  assert.deepEqual([m.transparent, m.depthWrite, m.opacity, m.version], [false, true, 1, v0 + 2]);
  applySkin(m, skin(2));
  assert.deepEqual([m.transparent, m.opacity, m.version], [false, 1, v0 + 2]);
  applySkin(m, skin(-1));
  assert.deepEqual([m.transparent, m.opacity], [true, 0]);
  m.dispose();
});

test('applySkin: a number that is none leaves the figure solid and untinted', () => {
  const m = createFigureMaterial();
  const tint = compiled(m, 'toon').uniforms.uTint.value;
  const v0 = m.version;
  applySkin(m, skin(Number.NaN, Number.NaN));
  assert.deepEqual([m.transparent, m.depthWrite, m.opacity, m.version], [false, true, 1, v0]);
  assert.equal(tint.w, 0);
  m.dispose();
});

test('applySkin: a cut-out keeps its shape while it fades', () => {
  const m = patchSkin(new THREE.MeshBasicMaterial({ alphaTest: 0.5, alphaToCoverage: true }), { floor: false });
  applySkin(m, skin(0.45));
  assert.ok(Math.abs(m.alphaTest - 0.225) < 1e-12, 'the test is made after the opacity is multiplied in');
  assert.equal(m.alphaToCoverage, false, 'coverage would turn the faded picture solid again');
  applySkin(m, skin(0));
  assert.ok(m.alphaTest > 0, 'the alpha test is not compiled out');
  applySkin(m, skin(1));
  assert.deepEqual([m.alphaTest, m.alphaToCoverage, m.transparent], [0.5, true, false]);

  const plain = patchSkin(new THREE.MeshBasicMaterial(), { floor: false });
  applySkin(plain, skin(0.5));
  assert.equal(plain.alphaTest, 0);
  assert.equal(plain.alphaToCoverage, false);
});

test('applySkin on a material that was never patched: it fades, on top of what it was', () => {
  const solid = new THREE.MeshStandardMaterial();
  applySkin(solid, skin(0.5, 1));
  assert.deepEqual([solid.transparent, solid.depthWrite, solid.opacity], [true, false, 0.5]);
  applySkin(solid, skin(1, 1));
  assert.deepEqual([solid.transparent, solid.depthWrite, solid.opacity], [false, true, 1]);

  const glass = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.6, depthWrite: false });
  const v0 = glass.version;
  applySkin(glass, skin(1));
  assert.deepEqual([glass.transparent, glass.depthWrite, glass.opacity, glass.version], [true, false, 0.6, v0]);
  applySkin(glass, skin(0.5));
  assert.deepEqual([glass.transparent, glass.depthWrite, glass.version], [true, false, v0]);
  assert.ok(Math.abs(glass.opacity - 0.3) < 1e-12);
});

test('the gradient is shared and goes with the last figure material', () => {
  const a = createFigureMaterial();
  const b = createFigureMaterial();
  const gradient = a.gradientMap;
  assert.equal(b.gradientMap, gradient);
  let disposed = 0;
  gradient.addEventListener('dispose', () => disposed++);
  a.dispose();
  a.dispose();
  assert.equal(disposed, 0, 'a material that is disposed twice gives its share back once');
  b.dispose();
  assert.equal(disposed, 1);

  const c = createFigureMaterial();
  assert.notEqual(c.gradientMap, gradient);
  c.dispose();
});
