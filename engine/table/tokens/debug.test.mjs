// The debug crowd: the reference mix of S2's budget (figures, standees and models of one GLB made in memory) and
// the window handle. The layer and the app are fakes; the model goes through the real GLB check and loader.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { figureKey } from '../../../shared/figure.ts';
import { GLB_PLAYER, describeGlb, glbProblem, glbWarnings } from '../../../shared/glb.ts';
import { isAssetId } from '../../../shared/ids.ts';
import { acquireModel, createModelFigure } from '../figure/model.ts';
import { STRESS_MODEL, installTokenDebug, stressModel } from './debug.ts';

globalThis.window ??= globalThis;

function stage() {
  const shown = new Map();
  const layer = {
    manager: {
      upsert: (d) => shown.set(d.id, d),
      remove: (id) => shown.delete(id),
      stats: () => ({ tokens: shown.size, drawCalls: 0, triangles: 0, textureBytes: 0 }),
    },
  };
  const ctx = {
    spawnPoint: () => new THREE.Vector3(1, 0, 2),
    groundBelow: (v) => new THREE.Vector3(v.x, 0.5, v.z),
  };
  const extras = new Map();
  const files = new Map();
  const off = installTokenDebug({ ctx, layer, extras, files });
  return { shown, extras, files, off, api: window.__tokens };
}

const kinds = (displays) => {
  const count = { figure: 0, standee: 0, model: 0 };
  for (const d of displays) count[d.look.kind] += 1;
  return count;
};

test('the reference model: one GLB of 3 parts and 20 000 triangles that a player could upload too', () => {
  const bytes = stressModel();
  const facts = describeGlb(bytes);
  assert.equal(facts.readable, true);
  assert.equal(facts.triangles, 20_000);
  assert.equal(facts.draws, 3);
  assert.equal(facts.materials, 3);
  assert.equal(facts.external, false);
  assert.deepEqual(facts.unsupported, []);
  assert.equal(glbProblem(facts, GLB_PLAYER), null);
  assert.deepEqual(glbWarnings(facts), []);
  assert.deepEqual(stressModel(), bytes, 'the same bytes every time');
  assert.ok(isAssetId(STRESS_MODEL) && STRESS_MODEL.endsWith('.glb'));
});

test('the reference model loads as a figure of 1.7 m whose faces all look outwards', async () => {
  const url = URL.createObjectURL(new Blob([stressModel()], { type: 'model/gltf-binary' }));
  const env = {
    assetUrl: (id) => (id === STRESS_MODEL ? url : `/media/${id}`),
    quality: true, weak: false, lighting: 'day', anisotropy: 4, viewport: new THREE.Vector2(1280, 720), invalidate() {},
  };
  // released, the template would be kept on a 30 s timer that holds the test process open
  const { template } = await acquireModel(STRESS_MODEL, env);
  URL.revokeObjectURL(url);
  assert.deepEqual(template.stats, { triangles: 20_000, drawCalls: 3, textureBytes: 0 });
  assert.ok(Math.abs(template.metrics.height - 1.7) < 1e-6);

  const figure = createModelFigure(template, 0, env);
  figure.object.updateMatrixWorld(true);
  const meshes = [];
  figure.object.traverse((o) => {
    if (o.isMesh) meshes.push(o);
  });
  assert.equal(meshes.length, 3);
  assert.equal(new Set(meshes.map((m) => m.material.color.getHexString())).size, 3, 'three colours');
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const centre = new THREE.Vector3();
  const face = new THREE.Vector3();
  const out = new THREE.Vector3();
  for (const mesh of meshes) {
    const pos = mesh.geometry.getAttribute('position');
    const index = mesh.geometry.getIndex();
    mesh.geometry.computeBoundingBox();
    mesh.geometry.boundingBox.getCenter(centre);
    let inward = 0;
    for (let i = 0; i < index.count; i += 3) {
      a.fromBufferAttribute(pos, index.getX(i));
      b.fromBufferAttribute(pos, index.getX(i + 1));
      c.fromBufferAttribute(pos, index.getX(i + 2));
      face.subVectors(c, b).cross(out.subVectors(a, b));
      out.copy(a).add(b).add(c).divideScalar(3).sub(centre);
      if (face.dot(out) < -1e-12) inward += 1;
    }
    assert.equal(inward, 0, `${mesh.name}: faces turned inwards`);
  }
  figure.dispose();
});

test('stress(40, "mix") is the reference mix: 16 figures, 16 standees, 8 models', () => {
  const { shown, extras, off, api } = stage();
  assert.equal(api.stress(), 40);
  assert.deepEqual(kinds(extras.values()), { figure: 16, standee: 16, model: 8 });
  assert.deepEqual([...shown.keys()], [...extras.keys()]);
  assert.deepEqual([...extras.keys()].slice(0, 3), ['stress_0', 'stress_1', 'stress_2']);
  off();
});

test('the figures of the crowd are assembled ones, each of its own random figure', () => {
  const { extras, off, api } = stage();
  api.stress(40, 'figure');
  const figures = [...extras.values()];
  assert.deepEqual(kinds(figures), { figure: 40, standee: 0, model: 0 });
  assert.ok(figures.every((d) => d.look.figure !== null));
  assert.ok(new Set(figures.map((d) => figureKey(d.look.figure))).size >= 30, 'figures that differ');
  off();
});

test('the models of the crowd point at the model made in memory, served to this screen alone', async () => {
  const { extras, files, off, api } = stage();
  assert.equal(files.size, 0, 'nothing is made before a model is asked for');
  api.stress(3, 'model');
  assert.ok([...extras.values()].every((d) => d.look.kind === 'model' && d.look.model === STRESS_MODEL));
  const url = files.get(STRESS_MODEL);
  assert.match(url, /^blob:/);
  const served = new Uint8Array(await (await fetch(url)).arrayBuffer());
  assert.deepEqual(served, stressModel());
  api.stress(2, 'model');
  assert.equal(files.get(STRESS_MODEL), url, 'one file for every model of the crowd');
  off();
  assert.equal(files.has(STRESS_MODEL), false);
  await assert.rejects(fetch(url), 'the file is given up with the crowd');
});

test('standees are monogram cards; a second call goes on with the mix where the first stopped', () => {
  const { extras, off, api } = stage();
  api.stress(4, 'standee');
  assert.deepEqual(kinds(extras.values()), { figure: 0, standee: 4, model: 0 });
  assert.ok([...extras.values()].every((d) => d.look.image === null && d.portrait === null));
  api.clear();
  assert.equal(api.stress(3), 3);
  assert.equal(api.stress(7), 10);
  assert.deepEqual(kinds(extras.values()), { figure: 4, standee: 4, model: 2 });
  assert.equal(new Set(extras.keys()).size, 10);
  api.clear();
  api.stress(5, 'pawn');
  assert.deepEqual(kinds(extras.values()), { figure: 2, standee: 2, model: 1 }, 'a kind that is gone is taken for the mix');
  off();
});

test('the crowd stands on the floor on a grid round the entry point and cannot be moved', () => {
  const { extras, off, api } = stage();
  api.stress(9);
  const list = [...extras.values()];
  assert.ok(list.every((d) => d.p[1] === 0.5 && !d.canMove && !d.own && !d.hidden));
  assert.deepEqual(list[0].p, [1 - 3.5 * 1.2, 0.5, 2]);
  assert.deepEqual(list[8].p, [1 - 3.5 * 1.2, 0.5, 2 + 1.2]);
  off();
});

test('clear takes the crowd away; taking the handle down clears it too', () => {
  const { shown, extras, off, api } = stage();
  api.stress(5);
  api.clear();
  assert.equal(shown.size, 0);
  assert.equal(extras.size, 0);
  api.stress(5);
  off();
  assert.equal(shown.size, 0);
  assert.equal(window.__tokens, undefined);
});
