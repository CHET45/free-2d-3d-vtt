import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { FIGURE_CATALOG, HUMAN_HEIGHT, defaultFigure, figureKey, randomFigure } from '../../../shared/figure.ts';
import { acquireFigureGeometry, bakeFigure, createAssembledFigure } from './assemble.ts';
import { createFigureMaterial, createOutlineMaterial, patchSkin } from './material.ts';
import { FIGURE_TRIANGLES_MAX, PARTS, SLOT_BUDGET } from './parts/index.ts';
import { createPen } from './pen.ts';
import { BUILDS, HEADS, rigFor } from './rig.ts';

function env(over = {}) {
  return {
    assetUrl: (id) => '/media/' + id, quality: true, weak: false, lighting: 'day', anisotropy: 4,
    viewport: new THREE.Vector2(1280, 720), invalidate() {}, ...over,
  };
}

const ids = (key) => FIGURE_CATALOG[key].map((p) => p.id);
const slotOf = (key) => (key === 'extra' ? 'extra' : key);
const skin = (opacity, tintAmount = 0) => ({ opacity, tint: new THREE.Color(1, 0, 0), tintAmount });

/** A figure with nothing on it but the body, the head and the face of dots. */
function bare(build = 'medium', head = 'round') {
  return { ...defaultFigure(), build, head, hair: 'none', headwear: 'none', facewear: 'none', held: 'none', offhand: 'none', back: 'none', extras: [] };
}

/** The spec with one part chosen, so that only that part changes against the default figure. */
function withPart(spec, key, id) {
  if (key === 'extra') return { ...spec, extras: [id] };
  return { ...spec, [key]: id };
}

/** The checks every baked figure has to pass. */
function sound(baked, label) {
  const n = baked.position.length / 3;
  assert.equal(baked.normal.length, n * 3, `${label}: normals`);
  assert.equal(baked.color.length, n * 3, `${label}: colours`);
  assert.equal(baked.onormal.length, n * 3, `${label}: outline normals`);
  assert.equal(baked.glow.length, n, `${label}: glow`);
  assert.equal(baked.index.length, baked.triangles * 3, `${label}: index`);
  for (const name of ['position', 'normal', 'color', 'onormal', 'glow']) {
    assert.ok(baked[name].every((v) => Number.isFinite(v)), `${label}: ${name} finite`);
  }
  assert.ok(baked.index.every((i) => i < n), `${label}: indices in range`);
}

/**
 * Every triangle that has an area faces the way its vertex normals point, so the front-sided figure material
 * draws the outside of every shape, mirrored copies included.
 */
function facesOutward(baked, label) {
  const p = baked.position;
  const nr = baked.normal;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const face = new THREE.Vector3();
  const mean = new THREE.Vector3();
  let wrong = 0;
  for (let t = 0; t < baked.index.length; t += 3) {
    const [i, j, k] = [baked.index[t], baked.index[t + 1], baked.index[t + 2]];
    a.fromArray(p, i * 3);
    b.fromArray(p, j * 3);
    c.fromArray(p, k * 3);
    face.subVectors(b, a).cross(c.sub(a));
    if (face.length() < 1e-9) continue;
    mean.set(nr[i * 3] + nr[j * 3] + nr[k * 3], nr[i * 3 + 1] + nr[j * 3 + 1] + nr[k * 3 + 1], nr[i * 3 + 2] + nr[j * 3 + 2] + nr[k * 3 + 2]);
    if (face.dot(mean) <= 0) wrong++;
  }
  assert.equal(wrong, 0, `${label}: triangles facing inwards`);
}

function meshes(visual) {
  const found = [];
  visual.object.traverse((o) => {
    if (o.isMesh) found.push(o);
  });
  return found;
}
const bodyOf = (visual) => meshes(visual).find((m) => m.material.isMeshToonMaterial);
const outlineOf = (visual) => meshes(visual).find((m) => !m.material.isMeshToonMaterial);

/** What three.js hands to onBeforeCompile for a material of that kind, after the material's hook has run. */
function compiled(material, lib) {
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib[lib].vertexShader, fragmentShader: THREE.ShaderLib[lib].fragmentShader };
  material.onBeforeCompile(shader, null);
  return shader;
}

// ── Catalogue and recipes ──────────────────────────────────────────────────────

test('every catalogue id has a recipe and every recipe an id', () => {
  assert.deepEqual(Object.keys(BUILDS).sort(), ids('build').sort());
  assert.deepEqual(Object.keys(HEADS).sort(), ids('head').sort());
  for (const key of Object.keys(FIGURE_CATALOG)) {
    if (key === 'build') continue;
    assert.ok(PARTS[key], `recipes of ${key}`);
    assert.deepEqual(Object.keys(PARTS[key]).sort(), ids(key).sort(), key);
    for (const entry of Object.values(PARTS[key])) assert.equal(typeof entry.build, 'function');
  }
  assert.deepEqual(Object.keys(PARTS).sort(), Object.keys(FIGURE_CATALOG).filter((k) => k !== 'build').sort());
});

test('every part alone on every build: finite, sound and within the budget of its slot', () => {
  for (const build of ids('build')) {
    for (const key of Object.keys(PARTS)) {
      for (const id of ids(key)) {
        const baked = bakeFigure(withPart(bare(build), key, id));
        sound(baked, `${build} ${key} ${id}`);
        const added = baked.perSlot[slotOf(key)];
        assert.ok(added <= SLOT_BUDGET[slotOf(key)], `${build} ${key} ${id}: ${added} triangles over ${SLOT_BUDGET[slotOf(key)]}`);
        if (key === 'held') {
          const left = bakeFigure({ ...bare(build), offhand: id });
          assert.ok(left.perSlot.offhand <= SLOT_BUDGET.held, `${build} offhand ${id}: ${left.perSlot.offhand}`);
        }
      }
    }
    const body = bakeFigure(bare(build));
    assert.ok(body.perSlot.body > 0 && body.perSlot.body <= SLOT_BUDGET.body, `${build} body: ${body.perSlot.body}`);
  }
});

test('a part that is "none" draws nothing, and a hood keeps the hair from being drawn', () => {
  for (const key of ['hair', 'headwear', 'facewear', 'back', 'held']) {
    assert.equal(bakeFigure(withPart(bare(), key, 'none')).perSlot[key], 0, key);
  }
  assert.equal(bakeFigure(withPart(bare(), 'face', 'none')).perSlot.face, 0);
  const long = { ...bare(), hair: 'long' };
  assert.equal(bakeFigure({ ...long, headwear: 'hood' }).perSlot.hair, 0);
  const capped = bakeFigure({ ...long, headwear: 'cap' }).perSlot.hair;
  const free = bakeFigure(long).perSlot.hair;
  assert.ok(capped > 0 && capped < free, `under a cap ${capped}, without ${free}`);
});

test('300 random figures stay in budget, stand on the floor, stay under 2.3 m and bake the same twice', () => {
  for (let i = 0; i < 300; i++) {
    const spec = randomFigure(`figure ${i}`, i % 3 === 0 ? 'creature' : 'person');
    const baked = bakeFigure(spec);
    const label = figureKey(spec);
    sound(baked, label);
    assert.ok(baked.triangles <= FIGURE_TRIANGLES_MAX, `${label}: ${baked.triangles} triangles`);
    assert.ok(Math.abs(baked.min[1]) <= 0.01, `${label}: lowest point at ${baked.min[1]}`);
    assert.ok(baked.max[1] <= 2.3, `${label}: top at ${baked.max[1]}`);
    if (i % 10 === 0) {
      facesOutward(baked, label);
      const again = bakeFigure(structuredClone(spec));
      for (const name of ['position', 'normal', 'color', 'onormal', 'glow', 'index']) {
        assert.deepEqual(Buffer.from(again[name].buffer), Buffer.from(baked[name].buffer), `${label}: ${name} again`);
      }
    }
  }
});

test('every part faces outwards on the medium build', () => {
  for (const key of Object.keys(PARTS)) {
    for (const id of ids(key)) facesOutward(bakeFigure(withPart(bare(), key, id)), `${key} ${id}`);
  }
  facesOutward(bakeFigure({ ...bare(), offhand: 'shield' }), 'shield on the left');
});

test('the bare head tops out at 1.7 m on every build and head', () => {
  for (const build of ids('build')) {
    for (const head of ids('head')) {
      const baked = bakeFigure(bare(build, head));
      assert.ok(Math.abs(baked.max[1] - HUMAN_HEIGHT) <= 0.001, `${build} ${head}: top at ${baked.max[1]}`);
      assert.ok(Math.abs(baked.min[1]) <= 0.01, `${build} ${head}: feet at ${baked.min[1]}`);
    }
  }
});

test('extras are drawn in catalogue order, whatever order the spec keeps them in', () => {
  const a = bakeFigure({ ...bare(), extras: ['tail', 'scarf'] });
  const b = bakeFigure({ ...bare(), extras: ['scarf', 'tail'] });
  assert.deepEqual(Buffer.from(a.position.buffer), Buffer.from(b.position.buffer));
  assert.ok(a.perSlot.extra > 0);
});

test('a held item follows its hand: the right one at −X, the left one at +X', () => {
  const right = bakeFigure({ ...bare(), held: 'sword' });
  const left = bakeFigure({ ...bare(), offhand: 'sword' });
  const plain = bakeFigure(bare());
  assert.ok(right.min[0] < plain.min[0], `the sword reaches past the right hand: ${right.min[0]} against ${plain.min[0]}`);
  assert.ok(right.max[0] === plain.max[0], 'and leaves the left side as it was');
  assert.ok(Math.abs(right.min[0] + left.max[0]) < 1e-4, `mirrored: ${right.min[0]} and ${left.max[0]}`);
});

test('colours are linear, glow marks the orb, and the dark paint stays dark', () => {
  const spec = { ...bare(), held: 'orb', colors: { ...defaultFigure().colors, accent: '#ff0000' } };
  const baked = bakeFigure(spec);
  let glowing = 0;
  for (let i = 0; i < baked.glow.length; i++) {
    if (baked.glow[i] > 0) {
      glowing++;
      assert.equal(baked.glow[i], Math.fround(0.8));
      assert.deepEqual([baked.color[i * 3], baked.color[i * 3 + 1], baked.color[i * 3 + 2]], [1, 0, 0]);
    }
  }
  assert.ok(glowing > 0);
  const skinColor = new THREE.Color(spec.colors.skin);
  let found = false;
  for (let i = 0; i < baked.glow.length && !found; i++) {
    found = [0, 1, 2].every((k) => Math.abs(baked.color[i * 3 + k] - skinColor.toArray()[k]) < 1e-6);
  }
  assert.ok(found, 'the skin colour is stored in the linear working space');
});

// ── Body frames ────────────────────────────────────────────────────────────────

test('rig: every build is as tall as a human, and its frames sit where the body is', () => {
  for (const build of ids('build')) {
    for (const head of ids('head')) {
      const rig = rigFor(build, head);
      assert.equal(rig.height, HUMAN_HEIGHT);
      assert.ok(Math.abs(rig.headY + rig.headR * rig.headScale[1] - HUMAN_HEIGHT) < 1e-9);
      assert.ok(rig.neckY < rig.headY && rig.shoulderY < rig.neckY && rig.chestY < rig.shoulderY);
      assert.ok(rig.waistY < rig.chestY && rig.hipY < rig.waistY);
      const { armR, armL, handR, handL } = rig.frames;
      assert.ok(armR.p[0] < 0 && handR.p[0] < armR.p[0], 'the right arm hangs at −X, a little outwards');
      assert.deepEqual([-armL.p[0], armL.p[1], armL.p[2]], [...armR.p]);
      assert.deepEqual([-handL.p[0], handL.p[1], handL.p[2]], [...handR.p]);
      assert.deepEqual([handL.r[0], -handL.r[1] + 0, -handL.r[2]], [...handR.r]);
      const reach = Math.hypot(handR.p[0] - armR.p[0], handR.p[1] - armR.p[1], handR.p[2] - armR.p[2]);
      assert.ok(Math.abs(reach - rig.armLength) < 1e-9);
    }
  }
  assert.deepEqual(rigFor('medium', 'round').frames.root, { p: [0, 0, 0], r: [0, 0, 0] });
});

// ── Pen ────────────────────────────────────────────────────────────────────────

test('pen: a mirrored shape lands across X = 0 and still faces outwards', () => {
  const pen = createPen(rigFor('medium', 'round'), defaultFigure().colors);
  pen.reset();
  pen.on('handR').paint('accent').box(0.1, 0.2, 0.05).at(0.02, 0.1, 0.03).turn(0.2, 0.3, 0.1).mirror();
  const single = pen.triangles();
  assert.equal(single, 24, 'a box and its mirrored copy');
  const baked = pen.bake();
  sound(baked, 'mirrored box');
  facesOutward(baked, 'mirrored box');
  let sumX = 0;
  for (let i = 0; i < baked.position.length; i += 3) sumX += baked.position[i];
  assert.ok(Math.abs(sumX) < 1e-4, 'the copy is the reflection');
  assert.ok(Math.abs(baked.min[0] + baked.max[0]) < 1e-5);
});

test('pen: every primitive is closed where it should be, stretched and turned it still faces outwards', () => {
  const pen = createPen(rigFor('athletic', 'oval'), defaultFigure().colors);
  pen.reset();
  pen.on('chest').paint('top', 0.8);
  pen.sphere(0.1).stretch(1, 0.5, 2).at(0.1, 0, 0);
  pen.dome(0.2, 1.9).turn(-0.4, 0, 0);
  pen.capsule(0.05, 0.3).turn(0, 0, 1);
  pen.cylinder(0.05, 0.08, 0.2).at(0, -0.2, 0);
  pen.cone(0.05, 0.2).stretch(1, 1, -1);
  pen.box(0.1, 0.1, 0.1).stretch(-1, 1, 1);
  pen.torus(0.1, 0.02).turn(Math.PI / 2, 0, 0);
  pen.lathe([[0, 0.3], [0.1, 0.25], [0.12, 0.1], [0, 0]]);
  pen.rod([0, 0, 0], [0.2, -0.3, 0.1], 0.04, 0.02);
  pen.tube([[0, 0, 0], [0, -0.2, -0.2], [0.1, -0.5, -0.3]], 0.05, 0.02);
  const baked = pen.bake();
  sound(baked, 'primitives');
  facesOutward(baked, 'primitives');
  assert.equal(baked.triangles, pen.triangles());
});

test('pen: the normals of every closed primitive point out of it, also mirrored and stretched inside out', () => {
  const shapes = {
    sphere: (pen) => pen.sphere(0.1),
    dome: (pen) => pen.dome(0.2, 1.9),
    capsule: (pen) => pen.capsule(0.05, 0.3),
    cylinder: (pen) => pen.cylinder(0.05, 0.08, 0.2),
    cone: (pen) => pen.cone(0.05, 0.2),
    box: (pen) => pen.box(0.1, 0.2, 0.3),
    lathe: (pen) => pen.lathe([[0, 0.3], [0.1, 0.25], [0.12, 0.1], [0, 0]]),
    rod: (pen) => pen.rod([0, 0, 0], [0.2, -0.3, 0.1], 0.04, 0.02),
  };
  for (const [name, draw] of Object.entries(shapes)) {
    for (const variant of ['plain', 'mirrored', 'inside out']) {
      const pen = createPen(rigFor('medium', 'round'), defaultFigure().colors);
      pen.reset();
      const shape = draw(pen.on('handR')).turn(0.3, -0.2, 0.5);
      if (variant === 'mirrored') shape.mirror();
      if (variant === 'inside out') shape.stretch(-1, 1, 1);
      const baked = pen.bake();
      const n = baked.position.length / 3;
      const copies = variant === 'mirrored' ? 2 : 1;
      for (let copy = 0; copy < copies; copy++) {
        const from = (copy * n) / copies;
        const to = ((copy + 1) * n) / copies;
        const centre = [0, 0, 0];
        for (let i = from; i < to; i++) for (let k = 0; k < 3; k++) centre[k] += baked.position[i * 3 + k] / (to - from);
        for (let i = from; i < to; i++) {
          const away = [0, 1, 2].map((k) => baked.position[i * 3 + k] - centre[k]);
          const dot = away.reduce((sum, d, k) => sum + d * baked.normal[i * 3 + k], 0);
          assert.ok(dot > -1e-6, `${name} ${variant}: normal ${i} points inwards`);
        }
      }
      facesOutward(baked, `${name} ${variant}`);
    }
  }
});

test('pen: outline normals are shared by the vertices of one corner and point away from the shape', () => {
  const pen = createPen(rigFor('medium', 'round'), defaultFigure().colors);
  pen.reset();
  pen.box(0.2, 0.4, 0.1);
  const baked = pen.bake();
  const corners = new Map();
  for (let i = 0; i < baked.position.length / 3; i++) {
    const key = [0, 1, 2].map((k) => Math.round(baked.position[i * 3 + k] * 1e4)).join(',');
    const on = [0, 1, 2].map((k) => baked.onormal[i * 3 + k]);
    if (!corners.has(key)) corners.set(key, on);
    assert.deepEqual(on, corners.get(key), 'one outline normal per corner');
    for (let k = 0; k < 3; k++) assert.ok(Math.sign(on[k]) === Math.sign(baked.position[i * 3 + k]), 'out of the box');
    assert.ok(Math.abs(Math.hypot(...on) - 1) < 1e-5);
  }
  assert.equal(corners.size, 8);
});

test('pen: reset puts the frame back at the root, the paint at dark and the glow at zero', () => {
  const pen = createPen(rigFor('medium', 'round'), defaultFigure().colors);
  pen.on('head').paint('accent').glow(0.5);
  pen.reset();
  pen.box(0.1, 0.1, 0.1);
  const baked = pen.bake();
  const dark = new THREE.Color('#23252b');
  assert.ok(Math.abs(baked.color[0] - dark.r) < 1e-6 && Math.abs(baked.color[2] - dark.b) < 1e-6);
  assert.equal(baked.glow[0], 0);
  assert.ok(Math.abs(baked.max[1] - 0.05) < 1e-6, 'at the root frame');
});

// ── Geometry, materials, the visual ───────────────────────────────────────────

test('acquireFigureGeometry shares one geometry per figure key and disposes it with the last user', () => {
  const spec = { ...bare('heavy', 'angular'), hair: 'bun', colors: { ...defaultFigure().colors, top: '#123456' } };
  const a = acquireFigureGeometry(spec);
  const b = acquireFigureGeometry(structuredClone(spec));
  assert.equal(b.value, a.value);
  const g = a.value.geometry;
  for (const name of ['position', 'normal', 'color', 'onormal', 'glow']) assert.ok(g.getAttribute(name), name);
  assert.equal(g.getAttribute('glow').itemSize, 1);
  assert.ok(g.index);
  assert.ok(g.boundingSphere && g.boundingSphere.radius > 0.8);
  assert.equal(a.value.triangles, g.index.count / 3);
  assert.equal(a.value.rig.hipY, BUILDS.heavy.hipY);
  const other = acquireFigureGeometry({ ...spec, hair: 'short' });
  assert.notEqual(other.value.geometry, g);
  let disposed = 0;
  g.addEventListener('dispose', () => disposed++);
  a.release();
  a.release();
  other.release();
  assert.equal(disposed, 0);
  b.release();
  assert.equal(disposed, 1);
  const c = acquireFigureGeometry(spec);
  assert.notEqual(c.value.geometry, g);
  c.release();
});

test('patchSkin with glow: the vertex shader passes the glow on and the floor line adds it', () => {
  const m = patchSkin(new THREE.MeshToonMaterial(), { floor: true, glow: true });
  const { vertexShader: v, fragmentShader: f } = compiled(m, 'toon');
  assert.match(v, /attribute\s+float\s+glow\s*;/);
  assert.match(v, /varying\s+float\s+vGlow\s*;/);
  assert.ok(v.indexOf('#include <begin_vertex>') < v.search(/vGlow\s*=\s*glow\s*;/));
  assert.match(f, /varying\s+float\s+vGlow\s*;/);
  assert.match(f, /totalEmissiveRadiance\s*\+=\s*diffuseColor\.rgb\s*\*\s*\(\s*uFloor\s*\+\s*vGlow\s*\)\s*;/);
  const plain = patchSkin(new THREE.MeshToonMaterial(), { floor: true });
  assert.notEqual(m.customProgramCacheKey(), plain.customProgramCacheKey());
  assert.doesNotMatch(compiled(plain, 'toon').vertexShader, /vGlow/);

  const glowOnly = patchSkin(new THREE.MeshToonMaterial(), { floor: false, glow: true });
  assert.match(compiled(glowOnly, 'toon').fragmentShader, /totalEmissiveRadiance\s*\+=\s*diffuseColor\.rgb\s*\*\s*vGlow\s*;/);

  const figure = createFigureMaterial();
  assert.match(compiled(figure, 'toon').vertexShader, /vGlow\s*=\s*glow\s*;/);
  figure.dispose();
});

test('patchSkin with glow: without the vertex chunks the glow is left out on both sides', () => {
  const m = patchSkin(new THREE.MeshToonMaterial(), { floor: true, glow: true });
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.toon.vertexShader.replace('#include <begin_vertex>', '#include <other_vertex>'),
    fragmentShader: THREE.ShaderLib.toon.fragmentShader,
  };
  m.onBeforeCompile(shader, null);
  assert.doesNotMatch(shader.vertexShader, /glow/i);
  assert.doesNotMatch(shader.fragmentShader, /vGlow/);
  assert.match(shader.fragmentShader, /totalEmissiveRadiance\s*\+=\s*diffuseColor\.rgb\s*\*\s*uFloor\s*;/);
});

test('the outline material: dark, back faces, pushed out along the outline normal by the viewport', () => {
  const viewport = new THREE.Vector2(800, 600);
  const a = createOutlineMaterial(viewport);
  const b = createOutlineMaterial(new THREE.Vector2(10, 10));
  assert.ok(a.isMeshBasicMaterial);
  assert.equal(a.side, THREE.BackSide);
  assert.equal(a.color.getHex(), 0x14161a);
  assert.equal(a.customProgramCacheKey(), b.customProgramCacheKey(), 'one program for every outline');
  const { vertexShader: v, uniforms } = compiled(a, 'basic');
  assert.match(v, /attribute\s+vec3\s+onormal\s*;/);
  assert.match(v, /uniform\s+vec2\s+uViewport\s*;/);
  assert.ok(v.indexOf('#include <project_vertex>') < v.indexOf('normalMatrix * onormal'));
  assert.match(v, /gl_Position\.xy\s*\+=/);
  assert.equal(uniforms.uViewport.value, viewport, 'bound to the vector the owner keeps current');
});

test('createAssembledFigure: body and outline over one shared geometry, measured at scale 1', () => {
  const spec = randomFigure('measured');
  const figure = createAssembledFigure(spec, env());
  assert.equal(figure.kind, 'figure');
  assert.equal(figure.billboard, false);
  const body = bodyOf(figure);
  const outline = outlineOf(figure);
  assert.equal(body.geometry, outline.geometry);
  assert.equal(outline.material.side, THREE.BackSide);
  const rig = rigFor(spec.build, spec.head);
  assert.equal(figure.metrics.height, HUMAN_HEIGHT);
  assert.equal(figure.metrics.chest, rig.chestY);
  assert.equal(figure.metrics.head, rig.headY);
  assert.deepEqual(figure.metrics.hand, [...rig.frames.handR.p]);
  assert.equal(figure.metrics.radius, 0.3);
  assert.equal(body.castShadow, true);
  assert.equal(body.receiveShadow, false);
  assert.equal(outline.castShadow, false);
  assert.equal(outline.visible, true);

  const triangles = body.geometry.index.count / 3;
  assert.deepEqual(figure.stats(), { triangles: triangles * 3, drawCalls: 3, textureBytes: 0 });
  figure.setQuality(false);
  assert.equal(outline.visible, false);
  assert.equal(body.castShadow, false);
  assert.deepEqual(figure.stats(), { triangles, drawCalls: 1, textureBytes: 0 });
  figure.setQuality(true);

  figure.setSkin(skin(0.5));
  assert.equal(outline.visible, false, 'no outline while faded');
  assert.equal(body.material.opacity, 0.5);
  figure.setSkin(skin(1));
  assert.equal(outline.visible, true);
  figure.dispose();
});

test('createAssembledFigure: quality off from the start; dispose gives everything back once', () => {
  const spec = { ...bare('slim', 'oval'), colors: { ...defaultFigure().colors, hair: '#010203' } };
  const figure = createAssembledFigure(spec, env({ quality: false }));
  assert.equal(bodyOf(figure).castShadow, false);
  assert.equal(outlineOf(figure).visible, false);
  const geometry = bodyOf(figure).geometry;
  let disposed = 0;
  geometry.addEventListener('dispose', () => disposed++);
  for (const m of meshes(figure)) m.material.addEventListener('dispose', () => disposed++);
  figure.dispose();
  figure.dispose();
  assert.equal(disposed, 3);
});

test('two figures of one spec share the geometry and own their materials', () => {
  const spec = randomFigure('twins', 'creature');
  const a = createAssembledFigure(spec, env());
  const b = createAssembledFigure(structuredClone(spec), env());
  assert.equal(bodyOf(a).geometry, bodyOf(b).geometry);
  assert.notEqual(bodyOf(a).material, bodyOf(b).material);
  assert.equal(bodyOf(a).material.customProgramCacheKey(), bodyOf(b).material.customProgramCacheKey());
  a.dispose();
  b.dispose();
});
