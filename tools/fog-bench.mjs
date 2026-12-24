// Times a move under the fog of war of a 3D scene on a synthetic warehouse: 40 figurines, 8 of them characters of the
// players, 60 things, 10 of them burning, 3 of those in hands. By day, in the dark without a lamp, and in the dark with
// them: what the move takes on the server's main thread (`Fog.move`) and what the worker takes for the cells of one
// character and, after a torch moved, for those of all.
//
//   node tools/fog-bench.mjs [moves]     moves per case, default 60

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openFog } from '../server/fog.ts';
import { record } from '../server/objects-testkit.ts';
import { makeChar, makeToken } from '../server/testkit.ts';
import { memoryWorld } from '../server/world.ts';
import { defaultSettings } from '../shared/model.ts';
import { syntheticWarehouse } from '../shared/sight/testkit.ts';

const moves = Number(process.argv[2] ?? 60);
const scene = syntheticWarehouse();
const dir = mkdtempSync(path.join(tmpdir(), 'fog-bench-'));

let seed = 7;
const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
/** A spot on the floor of the first `rooms` rooms: a party and what it meets are never far apart. */
const spot = (rooms = 6) => {
  const rm = scene.rooms[Math.floor(rnd() * rooms)];
  return [rm.x0 + 1 + rnd() * 11, 0, rm.z0 + 1 + rnd() * 3.5];
};
const FIGURES = Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, char: `c${i}`, p: spot() }));
const box = { body: { kind: 'shape', shape: { kind: 'parts', parts: [{ kind: 'box', size: [0.4, 0.4, 0.4], at: [0, 0, 0], color: '#808080' }] } } };
const THINGS = Array.from({ length: 60 }, (_, i) => {
  const o = record(`o${i}`, { ...box, p: spot() });
  if (i >= 10) return o;
  // the first three in hands: of the character who moves in the last case, of another one, of an enemy
  if (i < 3) o.carrier = { kind: 'token', id: `t${[0, 1, 20][i]}`, offset: [0, 0, 0], ry: 0 };
  return { ...o, traits: { ...o.traits, light: { r: 9, tone: 'fire', on: true } } };
});
const SCENE = {
  hash: 'bench', triangles: scene.triangles, frames: new Map(),
  geometry: { mesh: { vertices: new Float32Array(0), indices: new Uint32Array(0), solids: new Uint32Array(0) }, origin: [0, 0, 0], frames: [] },
};

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const p95 = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.95)];
const ms = (t) => t.toFixed(1).padStart(6);

async function run(name, { dark, lamps, mover }) {
  const things = THINGS.map((o) => (lamps || !o.traits.light ? o : { ...o, traits: { ...o.traits, light: { ...o.traits.light, on: false } } }));
  const world = memoryWorld({
    chars: FIGURES.map((f, i) => makeChar(f.char, i < 8 ? { kind: 'pc', owner: `Игрок ${i % 4}` } : { kind: 'npc', owner: null })),
    tokens: FIGURES.map((f) => makeToken(f.id, f.char, { p: f.p })),
    campaign: { ...defaultSettings(), fog: true, ...(dark ? { dark: { when: 'always', range: 9.144 } } : {}) },
    clock: () => Date.now(),
  });
  world.setEnv({ ...world.env, objects: things }, things.map((x) => x.id));
  const fog = openFog({
    world, sight: { current: () => SCENE, occluders: () => ({ rev: 1, boxes: [], splitters: [] }), onChange: () => () => {} },
    file: path.join(dir, `${name.length}-${dark}-${lamps}.bin`), tmpDir: dir, log: () => {}, notice: () => {}, clock: () => Date.now(), saveMs: 3_600_000,
  });
  await fog.settled();
  const main = [], one = [], all = [];
  let at = world.token(mover).p;
  for (let i = 0; i < moves + 5; i++) {
    // a step or two away and back
    const p = [at[0] + (i % 2 ? 1.5 : 0), 0, at[2] + (i % 4 > 1 ? 1 : 0)];
    world.putToken({ ...world.token(mover), p }, { positionOnly: true, final: true });
    const s = performance.now();
    fog.move(mover, true, Date.now());
    const m = performance.now();
    await fog.settled();
    const e = performance.now();
    if (i >= 5) { main.push(m - s); one.push(fog.stats().cellsMs); all.push(e - m); }
  }
  console.log(`${name.padEnd(44)} main ${ms(median(main))} / ${ms(p95(main))}   cells of the last character ${ms(median(one))} / ${ms(p95(one))}   until all are answered ${ms(median(all))} / ${ms(p95(all))} ms`);
  await fog.close();
}

console.log(`${scene.triangles.length / 9} triangles, 40 figurines, 8 with sight, 60 things; median / 95th of ${moves} moves`);
await run('light', { dark: false, lamps: true, mover: 't3' });
await run('dark, no lamp burns', { dark: true, lamps: false, mover: 't3' });
await run('dark, 10 lamps, a character without one', { dark: true, lamps: true, mover: 't3' });
await run('dark, 10 lamps, a character with a torch', { dark: true, lamps: true, mover: 't0' });
rmSync(dir, { recursive: true, force: true });
