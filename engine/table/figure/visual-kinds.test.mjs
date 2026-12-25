// How a slot routes looks of kind figure and model: what stands in while a model loads, the fallback chain, the
// tries after a failure of the connection, what is released. The figure builder and the model loader are stand-ins
// here, so these cases hold whatever the real ones draw.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mock, test } from 'node:test';
import * as THREE from 'three';
import { defaultFigure, randomFigure, stepPart } from '../../../shared/figure.ts';
import { fakeBitmap, installCanvas, installNetwork, settle } from './fake-dom.mjs';
import { createPawn } from './pawn.ts';

const stub = (source) => `data:text/javascript,${encodeURIComponent(source)}`;
const STAND_INS = {
  '/engine/table/figure/assemble.ts': stub('export const createAssembledFigure = (spec, env) => globalThis.__kinds.figure(spec, env);'),
  '/engine/table/figure/model.ts': stub(
    'export const modelSide = (env) => (env.weak || !env.quality ? 512 : 1024);\n' +
    'export const acquireModel = (id, env) => globalThis.__kinds.acquire(id, env);\n' +
      'export const createModelFigure = (template, yaw, env) => globalThis.__kinds.model(template, yaw, env);',
  ),
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL ?? '';
    if (parent.endsWith('/engine/table/figure/visual.ts') && specifier.startsWith('./')) {
      const target = new URL(specifier, parent).href;
      const hit = Object.keys(STAND_INS).find((tail) => target.endsWith(tail));
      if (hit) return { url: STAND_INS[hit], format: 'module', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { createVisualSlot } = await import('./visual.ts');

mock.timers.enable({ apis: ['setTimeout'] });
installCanvas();
const net = installNetwork();

const MODEL = '0123456789abcdef0123.glb';
const OTHER_MODEL = 'fedcba98765432100123.glb';
const NO_LINK = 'Модель не загрузилась: нет связи';
const BROKEN = 'Файл модели повреждён';
const NOT_CHOSEN = 'Модель не выбрана';

/** Every visual the stand-ins made, in order. */
const made = [];

function fakeVisual(kind, about) {
  const v = {
    kind,
    about,
    object: new THREE.Group(),
    metrics: { height: 1.7, chest: 1, head: 1.5, hand: [-0.3, 1, 0], radius: kind === 'model' ? 0.5 : 0.3 },
    billboard: false,
    disposed: 0,
    skin: null,
    quality: null,
    setSkin(s) {
      v.skin = { opacity: s.opacity, tintAmount: s.tintAmount };
    },
    setQuality(high) {
      v.quality = high;
    },
    stats: () => ({ triangles: kind === 'model' ? 900 : 300, drawCalls: 1, textureBytes: 0 }),
    dispose() {
      v.disposed++;
    },
  };
  made.push(v);
  return v;
}

const kinds = {
  /** The specs the figure builder was given. */
  figures: [],
  /** The ids the model loader was asked for. */
  acquires: [],
  /** The template and yaw of every model figure made. */
  models: [],
  /** What the loader answers for an id. */
  answer: () => new Promise(() => {}),
  figure(spec) {
    kinds.figures.push(spec);
    return fakeVisual('figure', spec);
  },
  acquire(id) {
    kinds.acquires.push(id);
    return kinds.answer(id);
  },
  model(template, yaw) {
    kinds.models.push([template, yaw]);
    return fakeVisual('model', { template, yaw });
  },
};
globalThis.__kinds = kinds;

function fresh(answer = () => new Promise(() => {})) {
  kinds.figures.length = 0;
  kinds.acquires.length = 0;
  kinds.models.length = 0;
  kinds.answer = answer;
}

/** A parsed model as the loader hands it out: counts its releases. */
function template(id = MODEL, side = 1024) {
  const t = { template: { id, facts: null, stats: { triangles: 900, drawCalls: 1, textureBytes: 0 }, metrics: null, skinned: false, side }, released: 0 };
  t.release = () => {
    t.released++;
  };
  return t;
}

function deferred() {
  const d = {};
  d.promise = new Promise((resolve, reject) => {
    d.resolve = resolve;
    d.reject = reject;
  });
  return d;
}

const loadError = (message, retry) => Object.assign(new Error(message), { retry });

function env(over = {}) {
  const e = {
    assetUrl: (id) => '/media/' + id, quality: true, weak: false, lighting: 'day', anisotropy: 4,
    viewport: new THREE.Vector2(1280, 720), frames: 0,
    invalidate() {
      e.frames++;
    },
    ...over,
  };
  return e;
}

function look(over = {}) {
  return { kind: 'model', color: '#3f7d4e', scale: 1, figure: null, image: null, model: MODEL, standee: null, modelYaw: 0, ...over };
}

const person = (name = 'Рин', portrait = null) => ({ name, portrait });
const skin = (opacity) => ({ opacity, tint: new THREE.Color(1, 0, 0), tintAmount: 0 });

let serial = 0;
const freshPicture = () => (++serial).toString(16).padStart(20, '0') + '.png';
const url = (id) => '/media/' + id;

function child(slot) {
  assert.equal(slot.object.children.length, 1);
  return slot.object.children[0];
}

function meshesOf(object) {
  const found = [];
  object.traverse((o) => {
    if (o.isMesh) found.push(o);
  });
  return found;
}

/** True when the slot draws the pawn of that colour: pawns of one colour share their geometry. */
function isPawnOf(slot, color) {
  const pawn = createPawn(color, env());
  const theirs = new Set(meshesOf(pawn.object).map((m) => m.geometry));
  const same = meshesOf(child(slot)).some((m) => theirs.has(m.geometry));
  pawn.dispose();
  return same;
}

function watch(slot) {
  const seen = { count: 0 };
  slot.onChange(() => seen.count++);
  return seen;
}

// ── Figures ──────────────────────────────────────────────────────────────────

test('a figure look without a figure: the default figure in the colour of the look, at once', async () => {
  fresh();
  const e = env();
  const before = net.requests.length;
  const slot = createVisualSlot(look({ kind: 'figure', model: null }), person(), e);
  assert.deepEqual(kinds.figures, [defaultFigure('#3f7d4e')]);
  assert.equal(slot.kind, 'figure');
  assert.equal(slot.status, 'ready');
  assert.equal(slot.problem, null);
  assert.equal(slot.billboard, false);
  assert.equal(child(slot), made.at(-1).object);
  await settle();
  assert.deepEqual(kinds.acquires, []);
  assert.equal(net.requests.length, before);
  assert.equal(e.frames, 0);
  const shown = made.at(-1);
  slot.dispose();
  assert.equal(shown.disposed, 1);
});

test('a stored figure is built from a copy; a change of colour leaves it alone, a change of a part builds again', () => {
  fresh();
  const spec = randomFigure('Аня');
  const mine = look({ kind: 'figure', model: null, figure: spec });
  const slot = createVisualSlot(mine, person(), env());
  const seen = watch(slot);
  assert.deepEqual(kinds.figures, [spec]);
  assert.notEqual(kinds.figures[0], spec);

  slot.setLook({ ...mine, color: '#101010', image: freshPicture(), modelYaw: 90, standee: { frame: 'card', focus: [0.5, 0.5] } }, person('Другое имя'));
  assert.equal(kinds.figures.length, 1, 'nothing the figure draws has changed');
  assert.equal(seen.count, 0);

  const first = made.at(-1);
  const stepped = stepPart(spec, 'hair', 1);
  slot.setLook({ ...mine, figure: stepped }, person());
  assert.deepEqual(kinds.figures.at(-1), stepped);
  assert.equal(first.disposed, 1);
  assert.equal(child(slot), made.at(-1).object);
  assert.equal(seen.count, 1);

  // the same figure with its keys in another order is the same figure
  slot.setLook({ ...mine, figure: Object.fromEntries(Object.entries(stepped).reverse()) }, person());
  assert.equal(kinds.figures.length, 2);
  assert.equal(seen.count, 1);
  slot.dispose();
});

test('without a stored figure the colour of the look dresses the default figure: a new colour builds it again', () => {
  fresh();
  const slot = createVisualSlot(look({ kind: 'figure', model: null }), person(), env());
  const seen = watch(slot);
  const first = made.at(-1);
  slot.setLook(look({ kind: 'figure', model: null, color: '#224466' }), person());
  assert.deepEqual(kinds.figures.map((s) => s.colors.top), ['#3f7d4e', '#224466']);
  assert.equal(first.disposed, 1);
  assert.equal(seen.count, 1);
  slot.setLook(look({ kind: 'figure', model: null, color: '#224466', scale: 2 }), person());
  assert.equal(kinds.figures.length, 2, 'a new size is not a new figure');
  assert.equal(seen.count, 2);
  assert.ok(Math.abs(slot.metrics.height - (1.7 * 2 + 0.05)) < 1e-9);
  slot.dispose();
});

// ── Models ───────────────────────────────────────────────────────────────────

test('a model: the pawn in the colour of the look while it loads, then the model with its yaw', async () => {
  const d = deferred();
  fresh(() => d.promise);
  const e = env();
  const slot = createVisualSlot(look({ modelYaw: 90, scale: 2 }), person(), e);
  assert.deepEqual(kinds.acquires, [MODEL]);
  assert.equal(slot.kind, 'pawn');
  assert.equal(slot.status, 'loading');
  assert.equal(slot.problem, null);
  assert.ok(isPawnOf(slot, '#3f7d4e'));
  const seen = watch(slot);

  const t = template();
  d.resolve(t);
  await settle();
  assert.equal(slot.kind, 'model');
  assert.equal(slot.status, 'ready');
  assert.equal(slot.problem, null);
  assert.deepEqual(kinds.models, [[t.template, 90]]);
  assert.equal(child(slot), made.at(-1).object);
  assert.ok(Math.abs(slot.metrics.radius - 1) < 1e-9, 'the measures are those of the model at the size of the look');
  assert.deepEqual(slot.stats(), { triangles: 900, drawCalls: 1, textureBytes: 0 });
  assert.equal(seen.count, 1);
  assert.equal(e.frames, 1, 'a frame is asked for when the model arrives');
  assert.deepEqual(kinds.acquires, [MODEL]);

  const shown = made.at(-1);
  slot.dispose();
  assert.equal(shown.disposed, 1);
  assert.equal(t.released, 1);
  slot.dispose();
  assert.equal(t.released, 1, 'safe to dispose twice');
});

test('a model raised in quality gets its sharper textures once they are there; lowered, it keeps what it has', async () => {
  const loads = [];
  fresh(() => {
    const d = deferred();
    loads.push(d);
    return d.promise;
  });
  const e = env();
  e.quality = false;
  const slot = createVisualSlot(look(), person(), e);
  const small = template(MODEL, 512);
  loads[0].resolve(small);
  await settle();
  assert.equal(made.at(-1).about.template, small.template);

  e.quality = true;
  slot.setQuality(true);
  assert.equal(kinds.acquires.length, 2, 'the sharper copy is asked for');
  e.quality = false;
  slot.setQuality(false);
  const late = template(MODEL, 1024);
  loads[1].resolve(late);
  await settle();
  assert.equal(made.at(-1).about.template, small.template, 'lowered while it loaded: the load called off changes nothing');
  assert.equal(late.released, 1, 'and its copy goes back');

  e.quality = true;
  slot.setQuality(true);
  assert.equal(kinds.acquires.length, 3);
  assert.equal(made.at(-1).about.template, small.template, 'the one it has is drawn meanwhile');
  const sharp = template(MODEL, 1024);
  loads[2].resolve(sharp);
  await settle();
  assert.equal(slot.kind, 'model');
  assert.equal(made.at(-1).about.template, sharp.template);
  assert.equal(child(slot), made.at(-1).object);
  assert.equal(small.released, 1, 'the copy before goes back');
  assert.equal(sharp.released, 0);

  e.quality = false;
  slot.setQuality(false);
  assert.equal(kinds.acquires.length, 3, 'nothing is loaded to look worse');
  assert.equal(made.at(-1).about.template, sharp.template);
  slot.dispose();
  assert.equal(sharp.released, 1);
});

test('a model that cannot be shown falls back to the picture, else to the stored figure, else to the pawn', async () => {
  fresh(() => Promise.reject(loadError(BROKEN, false)));
  const picture = freshPicture();
  net.serve(url(picture), fakeBitmap(600, 800));

  const e = env();
  const withPicture = createVisualSlot(look({ image: picture }), person('Рин'), e);
  const seen = watch(withPicture);
  await settle();
  assert.equal(withPicture.kind, 'standee');
  assert.equal(withPicture.status, 'fallback');
  assert.equal(withPicture.problem, BROKEN);
  assert.equal(withPicture.billboard, true);
  assert.equal(child(withPicture).material.map.image.callsOf('drawImage').length, 1, 'the picture itself, once it came');
  assert.equal(seen.count, 2, 'the fallback, then its picture');
  assert.equal(e.frames, 2);

  const portrait = freshPicture();
  net.serve(url(portrait), fakeBitmap(300, 400));
  const withPortrait = createVisualSlot(look(), person('Аня', portrait), env());
  await settle();
  assert.equal(withPortrait.kind, 'standee');
  assert.equal(net.count(url(portrait)), 1);

  const spec = randomFigure('Борис');
  const withFigure = createVisualSlot(look({ figure: spec }), person(), env());
  await settle();
  assert.equal(withFigure.kind, 'figure');
  assert.deepEqual(kinds.figures, [spec]);
  assert.equal(withFigure.status, 'fallback');
  assert.equal(withFigure.problem, BROKEN);

  const bare = createVisualSlot(look({ color: '#aa3300' }), person(), env());
  const bareSeen = watch(bare);
  await settle();
  assert.equal(bare.kind, 'pawn');
  assert.ok(isPawnOf(bare, '#aa3300'));
  assert.equal(bare.status, 'fallback');
  assert.equal(bare.problem, BROKEN);
  assert.equal(bareSeen.count, 1, 'the pawn that stood in stays; only the status is news');
  for (const slot of [withPicture, withPortrait, withFigure, bare]) slot.dispose();
});

test('a picture of the fallback that fails keeps the reason of the model', async () => {
  fresh(() => Promise.reject(loadError(BROKEN, false)));
  const picture = freshPicture();
  const slot = createVisualSlot(look({ image: picture }), person('Юки'), env());
  await settle();
  assert.equal(slot.kind, 'standee');
  assert.equal(slot.status, 'fallback');
  assert.equal(slot.problem, BROKEN);
  assert.equal(net.count(url(picture)), 1);
  slot.dispose();
});

test('a look of kind model without a model: the fallback at once, and nothing is asked for', () => {
  fresh();
  const slot = createVisualSlot(look({ model: null, color: '#123456' }), person(), env());
  assert.deepEqual(kinds.acquires, []);
  assert.equal(slot.status, 'fallback');
  assert.equal(slot.problem, NOT_CHOSEN);
  assert.ok(isPawnOf(slot, '#123456'));
  const spec = randomFigure('Вера');
  const figure = createVisualSlot(look({ model: null, figure: spec }), person(), env());
  assert.equal(figure.kind, 'figure');
  assert.equal(figure.problem, NOT_CHOSEN);
  slot.dispose();
  figure.dispose();
});

test('a failure of the file is not tried again; a failure of the connection is tried after 2, 8 and 30 seconds', async () => {
  fresh(() => Promise.reject(loadError(BROKEN, false)));
  const broken = createVisualSlot(look(), person(), env());
  await settle();
  assert.equal(broken.problem, BROKEN);
  mock.timers.tick(600_000);
  await settle();
  broken.retry();
  await settle();
  assert.equal(kinds.acquires.length, 1);
  broken.dispose();

  fresh(() => Promise.reject(loadError(NO_LINK, true)));
  const offline = createVisualSlot(look(), person(), env());
  const seen = watch(offline);
  await settle();
  assert.equal(offline.status, 'fallback');
  assert.equal(offline.problem, NO_LINK);
  let asked = 1;
  for (const wait of [2_000, 8_000, 30_000]) {
    mock.timers.tick(wait - 1);
    await settle();
    assert.equal(kinds.acquires.length, asked, `not before ${wait} ms`);
    mock.timers.tick(1);
    await settle();
    assert.equal(kinds.acquires.length, ++asked, `after ${wait} ms`);
    assert.equal(offline.status, 'fallback');
  }
  mock.timers.tick(600_000);
  await settle();
  assert.equal(kinds.acquires.length, 4);
  assert.equal(seen.count, 1, 'the same failure is told once');
  offline.dispose();
});

test('the connection comes back: the model takes the place of the fallback', async () => {
  const t = template();
  let calls = 0;
  fresh(() => (++calls === 1 ? Promise.reject(loadError(NO_LINK, true)) : Promise.resolve(t)));
  const e = env();
  const slot = createVisualSlot(look({ figure: randomFigure('Гена') }), person(), e);
  const seen = watch(slot);
  await settle();
  assert.equal(slot.kind, 'figure');
  const fallback = made.at(-1);
  mock.timers.tick(2_000);
  await settle();
  assert.equal(slot.kind, 'model');
  assert.equal(slot.status, 'ready');
  assert.equal(slot.problem, null);
  assert.equal(fallback.disposed, 1);
  assert.equal(seen.count, 2);
  assert.equal(e.frames, 2, 'one frame for the fallback, one for the model');
  mock.timers.tick(600_000);
  await settle();
  assert.equal(calls, 2, 'nothing is tried after a success');
  slot.dispose();
  assert.equal(t.released, 1);
});

test('retry() asks for a model at once, also after the slot gave up, and not while it loads', async () => {
  fresh(() => Promise.reject(loadError(NO_LINK, true)));
  const slot = createVisualSlot(look(), person(), env());
  await settle();
  for (const wait of [2_000, 8_000, 30_000]) {
    mock.timers.tick(wait);
    await settle();
  }
  assert.equal(kinds.acquires.length, 4);
  const d = deferred();
  kinds.answer = () => d.promise;
  slot.retry();
  await settle();
  assert.equal(kinds.acquires.length, 5);
  slot.retry();
  await settle();
  assert.equal(kinds.acquires.length, 5, 'one request at a time');
  d.resolve(template());
  await settle();
  assert.equal(slot.kind, 'model');
  slot.retry();
  await settle();
  assert.equal(kinds.acquires.length, 5, 'nothing failed');
  slot.dispose();
});

test('a new yaw turns the model without loading it again; a new colour while it loads recolours the pawn', async () => {
  const d = deferred();
  fresh(() => d.promise);
  const slot = createVisualSlot(look(), person(), env());
  const seen = watch(slot);
  slot.setLook(look({ color: '#224466' }), person());
  assert.ok(isPawnOf(slot, '#224466'));
  assert.equal(slot.status, 'loading');
  assert.equal(seen.count, 1);

  const t = template();
  d.resolve(t);
  await settle();
  const first = made.at(-1);
  slot.setLook(look({ color: '#224466', modelYaw: 180 }), person());
  assert.deepEqual(kinds.models.map(([, yaw]) => yaw), [0, 180]);
  assert.equal(first.disposed, 1);
  assert.deepEqual(kinds.acquires, [MODEL]);
  assert.equal(t.released, 0);
  assert.equal(seen.count, 3);

  slot.setLook(look({ color: '#000000', modelYaw: 180, image: freshPicture(), figure: randomFigure('Дана') }), person('Кто-то', freshPicture()));
  assert.equal(kinds.models.length, 2, 'what stands in for the model does not matter while it is shown');
  assert.equal(seen.count, 3);
  slot.dispose();
});

test('another model: the first is let go after its figure, the second is loaded', async () => {
  const first = template(MODEL);
  const later = deferred();
  fresh((id) => (id === MODEL ? Promise.resolve(first) : later.promise));
  const slot = createVisualSlot(look(), person(), env());
  await settle();
  const shown = made.at(-1);
  slot.setLook(look({ model: OTHER_MODEL }), person());
  assert.equal(shown.disposed, 1);
  assert.equal(first.released, 1);
  assert.equal(slot.kind, 'pawn');
  assert.equal(slot.status, 'loading');
  assert.deepEqual(kinds.acquires, [MODEL, OTHER_MODEL]);
  const second = template(OTHER_MODEL);
  later.resolve(second);
  await settle();
  assert.equal(kinds.models.at(-1)[0], second.template);
  slot.dispose();
  assert.equal(second.released, 1);
});

test('a model that arrives for a look that changed, or for a disposed slot, is let go and attaches nothing', async () => {
  const d = deferred();
  fresh(() => d.promise);
  const slot = createVisualSlot(look(), person('Рин'), env());
  slot.setLook(look({ kind: 'standee' }), person('Рин'));
  assert.equal(slot.kind, 'standee');
  const t = template();
  d.resolve(t);
  await settle();
  assert.equal(t.released, 1);
  assert.equal(slot.kind, 'standee');
  assert.deepEqual(kinds.models, []);
  slot.dispose();

  const late = deferred();
  fresh(() => late.promise);
  const gone = createVisualSlot(look(), person(), env());
  gone.dispose();
  const t2 = template();
  late.resolve(t2);
  await settle();
  assert.equal(t2.released, 1);
  assert.equal(gone.object.children.length, 0);
  assert.deepEqual(kinds.models, []);
});

test('a failure for a look that changed is not told and not tried again', async () => {
  const d = deferred();
  fresh(() => d.promise);
  const slot = createVisualSlot(look(), person(), env());
  slot.setLook(look({ kind: 'figure', model: null }), person());
  const seen = watch(slot);
  d.reject(loadError(NO_LINK, true));
  await settle();
  mock.timers.tick(600_000);
  await settle();
  assert.equal(slot.status, 'ready');
  assert.equal(slot.problem, null);
  assert.equal(seen.count, 0);
  assert.equal(kinds.acquires.length, 1);
  slot.dispose();
});

test('the fallback follows the look while the reason of the model stays', async () => {
  fresh(() => Promise.reject(loadError(BROKEN, false)));
  const slot = createVisualSlot(look(), person('Рин'), env());
  await settle();
  assert.equal(slot.kind, 'pawn');
  const spec = randomFigure('Женя');
  slot.setLook(look({ figure: spec }), person('Рин'));
  assert.equal(slot.kind, 'figure');
  assert.equal(slot.problem, BROKEN);
  const picture = freshPicture();
  net.serve(url(picture), fakeBitmap(600, 800));
  slot.setLook(look({ figure: spec, image: picture }), person('Рин'));
  assert.equal(slot.kind, 'standee');
  assert.equal(slot.status, 'fallback');
  assert.equal(slot.problem, BROKEN);
  await settle();
  assert.equal(child(slot).material.map.image.callsOf('drawImage').length, 1);
  assert.equal(slot.problem, BROKEN);
  assert.equal(kinds.acquires.length, 1, 'the model is not asked for again');
  slot.dispose();
});

test('a model with a new id after a failure is asked for, and its old reason goes', async () => {
  fresh((id) => (id === MODEL ? Promise.reject(loadError(BROKEN, false)) : new Promise(() => {})));
  const slot = createVisualSlot(look(), person(), env());
  await settle();
  assert.equal(slot.problem, BROKEN);
  const seen = watch(slot);
  slot.setLook(look({ model: OTHER_MODEL }), person());
  assert.equal(slot.status, 'loading');
  assert.equal(slot.problem, null);
  assert.equal(seen.count, 1, 'the pawn stays; the status is news');
  assert.deepEqual(kinds.acquires, [MODEL, OTHER_MODEL]);
  slot.dispose();
});

test('the skin and the quality reach the model when it arrives', async () => {
  const d = deferred();
  fresh(() => d.promise);
  const slot = createVisualSlot(look(), person(), env());
  slot.setSkin(skin(0.4));
  slot.setQuality(false);
  d.resolve(template());
  await settle();
  const shown = made.at(-1);
  assert.equal(shown.kind, 'model');
  assert.deepEqual(shown.skin, { opacity: 0.4, tintAmount: 0 });
  assert.equal(shown.quality, false);
  slot.dispose();
});

test('a change of kind swaps the child and lets go of what the old kind held', async () => {
  const t = template();
  fresh(() => Promise.resolve(t));
  const slot = createVisualSlot(look({ kind: 'figure', model: MODEL }), person(), env());
  assert.deepEqual(kinds.acquires, [], 'the model of a figure look is not loaded');
  slot.setLook(look(), person());
  await settle();
  assert.equal(slot.kind, 'model');
  slot.setLook(look({ kind: 'standee' }), person('Рин'));
  assert.equal(slot.kind, 'standee');
  assert.equal(t.released, 1);
  slot.setLook(null, person());
  assert.ok(isPawnOf(slot, '#8a8f98'));
  slot.dispose();
});
