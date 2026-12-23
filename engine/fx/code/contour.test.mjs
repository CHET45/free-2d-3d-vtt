// The contour effect: energy along the silhouette of a figurine. A rim from the alpha edge of a picture figurine,
// a fresnel shell around the meshes of a 3D one; it follows the figurine and draws as a function of time alone.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { CODE_FX } from '../../../shared/fx/code-catalog.ts';
import { validateFx } from '../../../shared/fx/validate.ts';
import { FT } from '../../../shared/units.ts';
import { createTokenView } from '../../table/tokens/view.ts';
import { createCodeInstance } from './run.ts';

const PARAMS = {
  on: { base: 'caster', part: 'feet', offset: [0, 0, 0] },
  color: '#7a5cff',
  color2: '#e6deff',
  width: 0.5 * FT,
  power: 1,
  speed: 1,
  pulse: 0.6,
  in: 0.4,
  out: 0.8,
};

/** A figurine drawn as a picture card: the body node holds a unit quad scaled to the card, with the picture as its map. */
function standeeBody() {
  const body = new THREE.Group();
  const texture = new THREE.Texture();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ map: texture, alphaTest: 0.5 }));
  quad.name = 'standee';
  quad.scale.set(0.8, 1.8, 1);
  body.add(quad);
  return { body, quad, texture };
}

/** A 3D figure: a body mesh and its outline over the same geometry, as the figure builder makes them. */
function figureBody() {
  const body = new THREE.Group();
  const geometry = new THREE.CapsuleGeometry(0.3, 1, 4, 8).translate(0, 0.8, 0);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
  mesh.name = 'body';
  const outline = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.BackSide }));
  outline.name = 'outline';
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6).translate(0, 1.6, 0), new THREE.MeshStandardMaterial());
  body.add(mesh, outline, head);
  return { body, mesh, outline, head };
}

function actorOf(kind, body, o = {}) {
  const at = new THREE.Vector3(2, 0, -1);
  const actor = {
    id: 'tok-1',
    get visible() { return o.visible ?? true; },
    height: 1.8,
    radius: 0.4,
    kind,
    facing: () => 0,
    feet: (out) => out.copy(at),
    pose: () => ({}),
  };
  if (body !== undefined) actor.drawn = () => body;
  return actor;
}

function env(actor, o = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  if (o.body && o.inScene !== false) scene.add(o.body);
  const life = o.life ?? 30;
  return {
    host: { scene, camera, shownAt: () => o.shown ?? true },
    block: { index: 0, type: 'code', life, p: { dur: life }, code: { effect: 'contour', p: o.params ?? PARAMS } },
    inst: { block: 0, r: 0, f: -1, t0: 0, t1: life, seed: 5 },
    life,
    quality: o.quality ?? 'high',
    level: 'full',
    rand: () => 0.5,
    place: (_p, out) => out.set(2, 0, -1),
    figure: () => (actor === null ? null : { token: 'tok-1', actor, height: 1.8, radius: 0.4 }),
    pose: () => null,
  };
}

const groupOf = (e) => e.host.scene.children.find((c) => c.name === 'fx-code-contour');
const meshesOf = (e) => {
  const out = [];
  groupOf(e)?.traverse((o) => { if (o.isMesh) out.push(o); });
  return out;
};

function snapshot(e) {
  return meshesOf(e).map((m) => ({
    visible: m.visible,
    matrix: Array.from(m.matrixWorld.elements),
    uniforms: Object.fromEntries(Object.entries(m.material.uniforms).filter(([, u]) => typeof u.value === 'number').map(([k, u]) => [k, u.value])),
  }));
}

test('the catalogue: a figurine anchor on the caster by default, a lasting duration, colours and sizes through params', () => {
  const d = CODE_FX.contour;
  assert.ok(d, 'contour is a code effect');
  assert.equal(d.params.on.kind, 'anchor');
  assert.equal(d.params.on.def, 'caster');
  assert.equal(d.params.on.figure, true);
  assert.deepEqual([...d.params.on.allow].sort(), ['caster', 'target'], 'a code block never fans out: "targets" would never validate (H2 review, minor 1)');
  assert.equal(d.params.color.kind, 'color');
  assert.equal(d.params.width.unit, 'ft');
  assert.equal(d.dur[2], 30, 'it may last as long as a cast may');
});

test('the checker takes a contour block and refuses bad parameters', () => {
  const SELF = { kind: 'self' };
  const check = (block) => {
    const out = [];
    const value = validateFx({ blocks: [block, { type: 'sound', at: 0 }] }, { target: SELF, range: null }, '/fx', out);
    return { value, errors: out.filter((i) => i.level === 'error') };
  };
  const good = check({ type: 'code', effect: 'contour', dur: 30, params: { width: 1, color: '#ff0000' } });
  assert.deepEqual(good.errors, []);
  assert.ok(good.value);
  const cases = [
    [{ width: 40 }, 'range', '/fx/blocks/0/params/width'],
    [{ power: -1 }, 'range', '/fx/blocks/0/params/power'],
    [{ widht: 1 }, 'unknown-key', '/fx/blocks/0/params/widht'],
    [{ color: 'red' }, 'color', '/fx/blocks/0/params/color'],
    [{ on: 'point' }, 'anchor', '/fx/blocks/0/params/on'],
  ];
  for (const [params, code, path] of cases) {
    const { value, errors } = check({ type: 'code', effect: 'contour', params });
    assert.equal(value, null, path);
    assert.ok(errors.some((i) => i.code === code && i.path === path), `${path}: ${JSON.stringify(errors)}`);
  }
  const long = check({ type: 'code', effect: 'contour', dur: 31 });
  assert.ok(long.errors.some((i) => i.code === 'range' && i.path === '/fx/blocks/0/dur'));
});

test('a picture figurine gets one rim quad around the card, built from the picture, slightly in front of it', () => {
  const { body, quad, texture } = standeeBody();
  const e = env(actorOf('standee', body), { body });
  const inst = createCodeInstance(e);
  inst.update(1, 1 / 30);
  const meshes = meshesOf(e);
  assert.equal(meshes.length, 1);
  const rim = meshes[0];
  assert.equal(rim.material.uniforms.uMap.value, texture, 'the rim reads the alpha of the picture');
  assert.equal(rim.material.blending, THREE.AdditiveBlending);
  assert.equal(rim.material.depthWrite, false);
  // the rim covers the card and reaches out by the width on every side
  const corners = [[-0.5, 0], [0.5, 1]].map(([x, y]) => new THREE.Vector3(x, y, 0).applyMatrix4(rim.matrixWorld));
  const card = [[-0.5, 0], [0.5, 1]].map(([x, y]) => new THREE.Vector3(x, y, 0).applyMatrix4(quad.matrixWorld));
  const w = 0.5 * FT;
  assert.ok(corners[0].x <= card[0].x - w + 1e-6 && corners[1].x >= card[1].x + w - 1e-6, 'wider than the card by the width');
  assert.ok(corners[0].y <= card[0].y - w + 1e-6 && corners[1].y >= card[1].y + w - 1e-6, 'taller than the card by the width');
  assert.ok(corners[0].z > card[0].z, 'in front of the card');
  inst.release();
  assert.equal(groupOf(e), undefined);
  assert.notEqual(quad.material.map, null, 'the picture is not the effect\'s to dispose');
});

test('the rim follows the card: moved or turned, the rim is where the card is', () => {
  const { body, quad } = standeeBody();
  const e = env(actorOf('standee', body), { body });
  const inst = createCodeInstance(e);
  inst.update(1, 1 / 30);
  body.position.set(3, 0, 4);
  body.rotation.y = 1.1;
  inst.update(1, 1 / 30);
  const rim = meshesOf(e)[0];
  const centre = new THREE.Vector3(0, 0.5, 0);
  const a = centre.clone().applyMatrix4(rim.matrixWorld);
  const b = centre.clone().applyMatrix4(quad.matrixWorld);
  assert.ok(a.distanceTo(b) < 0.05, `${a.toArray()} vs ${b.toArray()}`);
  inst.release();
});

test('a 3D figure gets a fresnel shell over each of its meshes, the outline excluded, sharing their geometry', () => {
  const { body, mesh, head } = figureBody();
  const e = env(actorOf('figure', body), { body });
  const inst = createCodeInstance(e);
  inst.update(1, 1 / 30);
  const shells = meshesOf(e);
  assert.equal(shells.length, 2);
  assert.deepEqual(new Set(shells.map((s) => s.geometry)), new Set([mesh.geometry, head.geometry]));
  for (const s of shells) {
    assert.equal(s.material.blending, THREE.AdditiveBlending);
    assert.ok(s.material.uniforms.uThick.value > 0, 'pushed out from the body');
  }
  body.position.set(-1, 0.5, 2);
  inst.update(1, 1 / 30);
  const shell = shells.find((s) => s.geometry === mesh.geometry);
  assert.deepEqual(Array.from(shell.matrixWorld.elements), Array.from(mesh.matrixWorld.elements), 'it follows the figure');
  const geometry = mesh.geometry;
  let disposed = false;
  geometry.addEventListener('dispose', () => (disposed = true));
  inst.release();
  assert.equal(disposed, false, 'the figure\'s geometry is not the effect\'s to dispose');
});

test('a skinned model gets a skinned shell bound to the same skeleton', () => {
  const body = new THREE.Group();
  const bone = new THREE.Bone();
  const skeleton = new THREE.Skeleton([bone]);
  const geometry = new THREE.BoxGeometry(0.5, 1.6, 0.3);
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(geometry.attributes.position.count * 4).fill(0), 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Array(geometry.attributes.position.count * 4).fill(0).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
  const skinned = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial());
  skinned.add(bone);
  skinned.bind(skeleton);
  body.add(skinned);
  const e = env(actorOf('model', body), { body });
  const inst = createCodeInstance(e);
  inst.update(1, 1 / 30);
  const [shell] = meshesOf(e);
  assert.ok(shell.isSkinnedMesh);
  assert.equal(shell.skeleton, skeleton);
  assert.deepEqual(Array.from(shell.bindMatrix.elements), Array.from(skinned.bindMatrix.elements));
  inst.release();
});

test('the visual swapped under the effect (a picture that finished loading) is traced anew', () => {
  const body = new THREE.Group();
  const { body: pawnBody } = figureBody();
  const pawn = pawnBody.children[0];
  body.add(pawn);
  let kind = 'pawn';
  const actor = actorOf('pawn', body);
  Object.defineProperty(actor, 'kind', { get: () => kind });
  const e = env(actor, { body });
  const inst = createCodeInstance(e);
  inst.update(1, 1 / 30);
  assert.equal(meshesOf(e).length, 1);
  assert.ok(meshesOf(e)[0].material.uniforms.uThick);
  body.remove(pawn);
  const { quad, texture } = standeeBody();
  body.add(quad);
  kind = 'standee';
  inst.update(1.1, 1.1 / 30);
  const meshes = meshesOf(e);
  assert.equal(meshes.length, 1);
  assert.equal(meshes[0].material.uniforms.uMap.value, texture);
  inst.release();
});

test('a function of t alone: the same t gives the same state whatever came before', () => {
  for (const make of [() => standeeBody().body, () => figureBody().body]) {
    const ba = make();
    const a = env(actorOf(ba.children[0].name === 'standee' ? 'standee' : 'figure', ba), { body: ba });
    const bb = make();
    const b = env(actorOf(bb.children[0].name === 'standee' ? 'standee' : 'figure', bb), { body: bb });
    const ia = createCodeInstance(a);
    const ib = createCodeInstance(b);
    ia.update(2.2, 2.2 / 30);
    ib.update(29, 29 / 30);
    ib.update(0.1, 0.1 / 30);
    ib.update(2.2, 2.2 / 30);
    assert.deepEqual(snapshot(b), snapshot(a));
    ia.release();
    ib.release();
  }
});

test('it flares up, breathes and fades: the brightness follows in, out and power', () => {
  const { body } = figureBody();
  const e = env(actorOf('figure', body), { body });
  const inst = createCodeInstance(e);
  const alpha = (t) => {
    inst.update(t, t / 30);
    return meshesOf(e)[0].material.uniforms.uAlpha.value;
  };
  assert.equal(alpha(0), 0, 'nothing at the start');
  assert.ok(alpha(0.2) > 0 && alpha(0.2) < alpha(1), 'rising');
  assert.ok(alpha(15) > 0.5, 'steady in the middle');
  assert.equal(alpha(30), 0, 'gone at the end');
  inst.release();
  const strong = env(actorOf('figure', figureBody().body), { params: { ...PARAMS, power: 2 } });
  const weak = env(actorOf('figure', figureBody().body), { params: { ...PARAMS, power: 1 } });
  const s = createCodeInstance(strong);
  const w = createCodeInstance(weak);
  s.update(15, 0.5);
  w.update(15, 0.5);
  near(meshesOf(strong)[0].material.uniforms.uAlpha.value, 2 * meshesOf(weak)[0].material.uniforms.uAlpha.value);
  s.release();
  w.release();
});

test('colours come from the parameters', () => {
  const { body } = standeeBody();
  const e = env(actorOf('standee', body), { body, params: { ...PARAMS, color: '#ff0000', color2: '#00ff00' } });
  const inst = createCodeInstance(e);
  inst.update(1, 1 / 30);
  const u = meshesOf(e)[0].material.uniforms;
  assert.equal(u.uColor.value.getHexString(), 'ff0000');
  assert.equal(u.uColor2.value.getHexString(), '00ff00');
  inst.release();
});

test('low quality: fewer samples and one octave on the rim, fewer shells on a figure', () => {
  const s = standeeBody().body;
  const high = env(actorOf('standee', s), { body: s });
  const s2 = standeeBody().body;
  const low = env(actorOf('standee', s2), { body: s2, quality: 'low' });
  const ih = createCodeInstance(high);
  const il = createCodeInstance(low);
  ih.update(1, 1 / 30);
  il.update(1, 1 / 30);
  const rh = meshesOf(high)[0].material;
  const rl = meshesOf(low)[0].material;
  assert.ok(rl.defines.LOW, 'the low path is compiled in');
  assert.ok(!rh.defines.LOW);
  assert.ok(rl.defines.DIRS < rh.defines.DIRS, 'fewer directions around the edge');
  ih.release();
  il.release();

  const many = new THREE.Group();
  for (let i = 0; i < 9; i++) many.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1 + i * 0.01, 0.1), new THREE.MeshStandardMaterial()));
  const fh = env(actorOf('model', many), { body: many });
  const ifh = createCodeInstance(fh);
  ifh.update(1, 1 / 30);
  const many2 = many.clone();
  const fl = env(actorOf('model', many2), { body: many2, quality: 'low' });
  const ifl = createCodeInstance(fl);
  ifl.update(1, 1 / 30);
  assert.ok(meshesOf(fh).length <= CODE_FX.contour.cost.draws, 'within the declared cost');
  assert.ok(meshesOf(fl).length < meshesOf(fh).length, 'fewer shells on low');
  assert.ok(meshesOf(fl)[0].material.defines.LOW);
  ifh.release();
  ifl.release();
});

test('hidden with its figurine, its level or a faded body', () => {
  const a = standeeBody().body;
  const hiddenActor = env(actorOf('standee', a, { visible: false }), { body: a });
  const b = standeeBody().body;
  const hiddenLevel = env(actorOf('standee', b), { body: b, shown: false });
  const c = standeeBody().body;
  const faded = env(actorOf('standee', c), { body: c });
  c.visible = false;
  for (const e of [hiddenActor, hiddenLevel, faded]) {
    const inst = createCodeInstance(e);
    inst.update(5, 5 / 30);
    assert.ok(meshesOf(e).every((m) => !m.visible));
    inst.release();
  }
});

test('without the figurine on this screen it draws nothing and fails nothing; without a traceable body a capsule shell stands in', () => {
  const none = env(null);
  const inst = createCodeInstance(none);
  inst.update(3, 0.1);
  assert.equal(meshesOf(none).length, 0);
  inst.release();
  const bare = env(actorOf('pawn', undefined));
  const i2 = createCodeInstance(bare);
  i2.update(3, 0.1);
  const meshes = meshesOf(bare);
  assert.equal(meshes.length, 1);
  assert.ok(meshes[0].visible);
  i2.release();
});

test('a token view lends its drawn body to effects, and nothing once it is gone', () => {
  const display = {
    id: 'tok-1', char: 'ch-1', name: 'A', monogram: 'A', subtitle: '', look: null, portrait: null, p: [0, 0, 0], ry: 0,
    hidden: false, pc: true, hp: null, own: false, canMove: false, blocked: null,
  };
  const view = createTokenView(display, { frame: 0 });
  const drawn = view.handle.drawn();
  assert.ok(drawn && drawn.isObject3D);
  let inRoot = false;
  view.root.traverse((o) => { if (o === drawn) inRoot = true; });
  assert.ok(inRoot, 'the body node of the token');
  view.dispose();
  assert.equal(view.handle.drawn(), null);
});

function near(a, b, eps = 1e-6) {
  assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
}
