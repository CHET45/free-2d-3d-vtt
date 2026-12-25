// What the usual script of frame-bench.mjs cannot see: a table where something goes on. Labels of places over a camera that
// stands and one that moves, figures with a skeleton in their model, a table full of things one of which changes with every
// frame, a pointer over them, portraits on cards as they load, and ten figures walking in the fog of war.
//
// The functions of PAGE run in the page. What the server would say of a thing is given to the page as the server says it,
// a frame of its socket, so that every frame has exactly one change and no limit of the server stands in the way.

/** Put into the page before it loads: `__socket.hear(event, data)` is a message of the server. */
export const LISTEN = `(() => {
  const Native = WebSocket;
  let last = null;
  window.WebSocket = class extends Native {
    constructor(...a) { super(...a); last = this; }
  };
  window.__socket = { hear: (event, data) => last.dispatchEvent(new MessageEvent('message', { data: '42' + JSON.stringify([event, data]) })) };
})()`;

const LABELS = 40;
const THINGS = 280;
const FIGURES = 12;
const CARDS = 10;

/** A figure in one mesh on `joints` bones, a tube that leans with them, as the bytes of a GLB; `clip`: with a clip of its rest pose. */
export function bonedModel({ clip = false, joints = 60, around = 40, along = 120 } = {}) {
  const count = (around + 1) * (along + 1);
  const position = new Float32Array(count * 3), normal = new Float32Array(count * 3), weight = new Float32Array(count * 4), joint = new Uint8Array(count * 4);
  const index = new Uint16Array(around * along * 6);
  for (let j = 0, v = 0; j <= along; j++) {
    const y = (1.7 * j) / along, r = 0.16 + 0.1 * Math.sin((j / along) * 9), bone = Math.min(joints - 1.001, (j / along) * (joints - 1));
    for (let i = 0; i <= around; i++, v++) {
      const a = (2 * Math.PI * i) / around;
      position.set([r * Math.sin(a), y, r * Math.cos(a)], v * 3);
      normal.set([Math.sin(a), 0, Math.cos(a)], v * 3);
      joint.set([Math.floor(bone), Math.floor(bone) + 1, 0, 0], v * 4);
      weight.set([1 - (bone % 1), bone % 1, 0, 0], v * 4);
    }
  }
  for (let j = 0, k = 0; j < along; j++) {
    for (let i = 0; i < around; i++, k += 6) {
      const a = j * (around + 1) + i, b = a + around + 1;
      index.set([a, a + 1, b, a + 1, b + 1, b], k);
    }
  }
  const inverse = new Float32Array(joints * 16), step = 1.7 / (joints - 1);
  for (let n = 0; n < joints; n++) inverse.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -n * step, 0, 1], n * 16);
  const time = new Float32Array([0]), turn = new Float32Array([0, 0, Math.sin(0.01), Math.cos(0.01)]);
  const parts = [position, normal, joint, weight, index, inverse, time, turn];
  const accessors = [
    { type: 'VEC3', componentType: 5126, count, min: [-0.26, 0, -0.26], max: [0.26, 1.7, 0.26] }, { type: 'VEC3', componentType: 5126, count },
    { type: 'VEC4', componentType: 5121, count }, { type: 'VEC4', componentType: 5126, count }, { type: 'SCALAR', componentType: 5123, count: index.length },
    { type: 'MAT4', componentType: 5126, count: joints }, { type: 'SCALAR', componentType: 5126, count: 1, min: [0], max: [0] }, { type: 'VEC4', componentType: 5126, count: 1 },
  ].map((a, i) => ({ bufferView: i, ...a }));
  let length = 0;
  const bufferViews = parts.map((p) => {
    const view = { buffer: 0, byteOffset: length, byteLength: p.byteLength };
    length += Math.ceil(p.byteLength / 4) * 4;
    return view;
  });
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: 'body', mesh: 0, skin: 0 },
      ...Array.from({ length: joints }, (_, n) => ({ name: `bone-${n}`, translation: [0, n === 0 ? 0 : step, 0], ...(n + 1 < joints ? { children: [n + 2] } : {}) })),
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, JOINTS_0: 2, WEIGHTS_0: 3 }, indices: 4, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.3, 0.25, 0.6, 1], metallicFactor: 0, roughnessFactor: 0.7 } }],
    skins: [{ joints: Array.from({ length: joints }, (_, n) => n + 1), inverseBindMatrices: 5, skeleton: 1 }],
    ...(!clip ? {} : { animations: [{
      name: 'Idle', samplers: Array.from({ length: joints }, () => ({ input: 6, output: 7 })),
      channels: Array.from({ length: joints }, (_, n) => ({ sampler: n, target: { node: n + 1, path: 'rotation' } })),
    }] }),
    accessors, bufferViews, buffers: [{ byteLength: length }],
  }));
  const text = Math.ceil(json.length / 4) * 4;
  const out = Buffer.alloc(28 + text + length);
  out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(text, 12); out.writeUInt32LE(0x4e4f534a, 16);
  out.fill(0x20, 20, 20 + text);
  json.copy(out, 20);
  out.writeUInt32LE(length, 20 + text); out.writeUInt32LE(0x004e4942, 24 + text);
  parts.forEach((p, i) => Buffer.from(p.buffer, p.byteOffset, p.byteLength).copy(out, 28 + text + bufferViews[i].byteOffset));
  return out;
}

const PAGE = {
  /** `n` places more, round the entrance, with their labels. */
  labels(n) {
    const { ctx, built } = __scene;
    const at = ctx.spawnPoint(), first = built.places[0];
    for (let i = 0; i < n; i++) {
      const target = at.clone();
      target.x += (i % 8) * 1.5 - 5;
      target.z += Math.floor(i / 8) * 1.5 - 4;
      built.places.push({ ...first, id: `bench-${i}`, name: `Place ${i + 1}`, level: built.levels[0].def.id, target, proxies: [] });
    }
    ctx.ui.setPlaces(built.places, built.levels.map((l) => ({ id: l.def.id, name: l.def.name })));
  },
  labelsAway() {
    const { ctx, built } = __scene;
    built.places.splice(0, built.places.length, ...built.places.filter((p) => !p.id.startsWith('bench-')));
    ctx.ui.setPlaces(built.places, built.levels.map((l) => ({ id: l.def.id, name: l.def.name })));
  },
  /** Figures of this page alone, a row of six to every 1.5 m. */
  crowd(prefix, looks) {
    const at = __scene.ctx.spawnPoint();
    looks.forEach((look, i) => __tokens.layer.manager.upsert({
      id: `${prefix}${i}`, char: `${prefix}${i}`, name: `Figure ${i + 1}`, monogram: 'F', subtitle: '', portrait: null,
      look: { kind: 'figure', image: null, model: null, modelYaw: 0, standee: null, figure: null, scale: 1, color: '#3366cc', ...look },
      p: [at.x + (i % 6) * 1.5 - 3.75, at.y, at.z + Math.floor(i / 6) * 1.5 - 1], ry: i, hidden: false, pc: false, hp: null, own: false, canMove: false, blocked: null,
    }));
  },
  crowdAway(prefix, n) {
    for (let i = 0; i < n; i++) __tokens.layer.manager.remove(`${prefix}${i}`);
  },
  ready(prefix, n) {
    const { manager } = __tokens.layer;
    return Array.from({ length: n }, (_, i) => manager.handle(`${prefix}${i}`)?.kind);
  },
  async file(base64, kind) {
    const r = await __objects.table.upload(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]), kind, Infinity);
    if (!r.ok) throw new Error(`upload: ${r.code}`);
    return r.id;
  },
  /** A picture as a portrait is: much of it soft, some of it fine. */
  async portrait(i, w, h) {
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const g = c.getContext('2d');
    const sky = g.createLinearGradient(0, 0, w, h);
    sky.addColorStop(0, `hsl(${i * 36} 60% 60%)`);
    sky.addColorStop(1, `hsl(${i * 36 + 60} 50% 25%)`);
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    for (let k = 0; k < 900; k++) {
      g.strokeStyle = `hsl(${(k * 37 + i * 20) % 360} 60% ${30 + (k % 50)}%)`;
      g.beginPath();
      g.arc((k * 7919) % w, (k * 104729) % h, 10 + (k % 90), 0, 7);
      g.stroke();
    }
    const blob = await new Promise((done) => c.toBlob(done, 'image/webp', 0.9));
    const r = await __objects.table.upload(blob, 'image', Infinity);
    if (!r.ok) throw new Error(`upload: ${r.code}`);
    return r.id;
  },
  /** `n` small things of the page alone, in a field round the entrance. */
  things(n) {
    const at = __scene.ctx.spawnPoint();
    const objects = Array.from({ length: n }, (_, i) => ({
      view: 'public', id: `bench-${i}`, rev: 1, name: `Box ${i}`, note: '', p: [at.x + (i % 20) * 0.6 - 6, at.y, at.z + Math.floor(i / 20) * 0.6 - 4], ry: 0, s: 1,
      solid: true, walk: false, since: 0, wear: 0, wreck: null,
      body: { kind: 'shape', shape: { kind: 'parts', parts: [
        { kind: 'box', size: [0.3, 0.3, 0.3], at: [0, 0, 0], color: '#8a6d4b' }, { kind: 'cyl', r: 0.1, h: 0.2, at: [0, 0.3, 0], color: '#708090' }] } },
    }));
    __socket.hear('delta', { objects });
    return __objects.table.store.objects().length;
  },
  thingsAway(n) {
    __socket.hear('delta', { gone: { objects: Array.from({ length: n }, (_, i) => `bench-${i}`) } });
  },
  /** With every animation frame until `__stop()`: a thing is named anew, or put elsewhere; or the pointer moves over them all. */
  every(what) {
    const { store } = __objects.table;
    const canvas = __scene.renderer.domElement;
    let i = 0, on = true;
    const step = () => {
      if (!on) return;
      i++;
      const v = store.object(`bench-${i % 100}`);
      if (what === 'name') __socket.hear('delta', { objects: [{ ...v, rev: v.rev + 1, name: `Box ${i}` }] });
      if (what === 'place') __socket.hear('delta', { objects: [{ ...v, rev: v.rev + 1, ry: v.ry + 0.3 }] });
      if (what === 'pointer') {
        const box = canvas.getBoundingClientRect();
        const clientX = box.left + box.width * (0.5 + 0.2 * Math.sin(i / 20)), clientY = box.top + box.height * (0.5 + 0.2 * Math.cos(i / 31));
        canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, clientX, clientY }));
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    window.__stop = () => { on = false; };
  },
  /** The camera over the entrance, or with its back to it. */
  look(away) {
    const { ctx, rig } = __scene;
    const target = ctx.spawnPoint(), position = target.clone();
    position.y += 5;
    position.z += 9;
    if (away) target.set(position.x, position.y - 2, position.z + 9);
    rig.flyTo({ position, target }, true, true);
  },
};
/** The expression that calls a function of PAGE. */
export const call = (name, ...args) => `(${PAGE[name].toString().replace(/^(async )?/, '$1function ')})(${args.map((a) => JSON.stringify(a)).join(', ')})`;

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(page, expression, seconds = 60) {
  for (let i = 0; !await page.run(expression); i++) {
    if (i > seconds * 10) throw new Error(`the page did not come to: ${expression.slice(0, 80)}`);
    await wait(100);
  }
}

/** The rows of a busy table at one preset. `play`: a script of engine/perf in the page. */
export async function busyRows(page, play, { presets, frames }) {
  const rows = [];
  const calm = { idle: 0 };
  const step = async (preset, name, how, what = null) => {
    const row = { frames, name: `${preset} · ${name}`, ...calm, ...how };
    // the first frames compile and upload
    await play([{ do: 'preset', id: preset }, { do: 'toggle', id: 'labels', on: true }, { do: 'hold', frames: 30, ...calm }]);
    if (what !== null) await page.run(call('every', what));
    const r = await play([{ do: 'preset', id: preset }, { do: 'toggle', id: 'labels', on: true }, row]);
    if (what !== null) await page.run('__stop()');
    rows.push(...r.steps);
  };
  const hold = { do: 'hold' }, orbit = { do: 'orbit' };
  const models = [];
  for (const clip of [false, true]) models.push(await page.run(call('file', bonedModel({ clip }).toString('base64'), 'model')));
  const portraits = [];
  for (let i = 0; i < CARDS; i++) portraits.push(await page.run(call('portrait', i, 2048, 3072)));
  const notes = [];
  for (const preset of presets) {
    await page.run(call('look', false));
    await page.run(call('labels', LABELS));
    await step(preset, `${LABELS} labels, the camera stands`, hold);
    await step(preset, `${LABELS} labels, the camera goes round`, orbit);
    await page.run(call('labelsAway'));

    for (const [i, model] of models.entries()) {
      const name = `${FIGURES} models with bones${i === 1 ? ' and a clip' : ''}`;
      await page.run(call('crowd', 'boned-', Array.from({ length: FIGURES }, () => ({ kind: 'model', model }))));
      await until(page, `(${call('ready', 'boned-', FIGURES)}).every((k) => k === 'model')`);
      await step(preset, name, orbit);
      await page.run(call('look', true));
      await step(preset, `${name}, behind the camera`, hold);
      await page.run(call('look', false));
      await page.run(call('crowdAway', 'boned-', FIGURES));
    }

    await play([{ do: 'preset', id: preset }, { do: 'hold', frames: 10, ...calm }]);
    // the cards come as at the start of a game: the longest frame of their loading, and what they hold on the card
    const load = await page.run(`(async () => {
      let last = performance.now(), longest = 0, on = true;
      const tick = (now) => { longest = Math.max(longest, now - last); last = now; if (on) requestAnimationFrame(tick); };
      const before = __tokens.layer.manager.stats().textureBytes, from = performance.now();
      requestAnimationFrame(tick);
      ${call('crowd', 'card-', portraits.map((image) => ({ kind: 'standee', image })))};
      // the card of letters that stands in for a picture is wider than these pictures
      const pictures = () => __scene.scene.getObjectsByProperty('name', 'standee').filter((o) => Math.abs(o.scale.x / o.scale.y - 0.7) > 0.01).length;
      while (pictures() < ${CARDS}) {
        if (performance.now() - from > 60000) throw new Error('the portraits did not come');
        await new Promise((done) => setTimeout(done, 20));
      }
      const took = performance.now() - from;
      await new Promise((done) => setTimeout(done, 1500));
      on = false;
      return { took, longest, bytes: __tokens.layer.manager.stats().textureBytes - before };
    })()`);
    notes.push(`${preset} · ${CARDS} portraits: ${Math.round(load.took)} ms to come, the longest frame ${Math.round(load.longest)} ms, ${Math.round(load.bytes / 1048576)} MB on the card`);
    await step(preset, `${CARDS} portraits`, orbit);
    await page.run(call('crowdAway', 'card-', CARDS));

    await page.run(call('things', THINGS));
    await step(preset, `${THINGS} things at rest`, hold);
    await step(preset, `${THINGS} things, one named anew every frame`, hold, 'name');
    await step(preset, `${THINGS} things, one turned every frame`, hold, 'place');
    await step(preset, `${THINGS} things, the pointer over them`, hold, 'pointer');
    await page.run(call('thingsAway', THINGS));
  }
  return { rows, notes };
}

const WALKERS = 10;
/** Ten figures and the hero whose eyes the page has go across the scene and back, each on a path of the server. */
export async function fogRows(page, play, { presets, frames }, { gms, hero, tokens, at: [x, y, z] }) {
  const rows = [];
  let there = false;
  const go = async () => {
    there = !there;
    const [from, to] = there ? [-4, 4] : [4, -4];
    // the server takes few paths a second from one connection
    await Promise.all([hero, ...tokens.slice(0, WALKERS)].map((id, i) => gms[Math.floor(i / 3)].request('token:move', {
      id, p: [x + to, y, z + i * 0.4 - 2], final: true,
      path: { speed: 2, segs: [{ kind: 'run', up: [0, 1, 0], points: [[x + from, y, z + i * 0.4 - 2], [x + to, y, z + i * 0.4 - 2]] }] },
    }).then((r) => { if (!r.ok) throw new Error(`token:move: ${r.code}`); })));
  };
  for (const preset of presets) {
    await page.run(call('look', false));
    await play([{ do: 'preset', id: preset }, { do: 'hold', frames: 30, idle: 0 }]);
    await go();
    const r = await play([{ do: 'preset', id: preset }, { do: 'hold', frames, idle: 0, name: `${preset} · ${WALKERS} figures walk in the fog` }]);
    rows.push(...r.steps);
    // the way is eight metres at two a second
    await wait(5000);
  }
  return rows;
}
