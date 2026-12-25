// Times a move on a flat map with walls: a house of 600 walls on 90 × 60 m, half of its doors open, 40 figurines, 8 of
// them characters of 4 players, 20 lights: 12 lamps of the map and 8 things, 3 of those in hands. By day, in the dark
// without a light, and in the dark with them: what a step takes on the server for all four pages (the eyes, whom each
// player sees, the views), how long the view sent is, and what a page takes to work out the soft end of the light.
//
//   node tools/walls-bench.mjs [moves] [--tv]     moves per case, default 60; --tv: 6 characters of 6 players, and what a
//                                                screen for a television, which looks through all of them, takes besides

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { softness } from '../engine/fog/soft.ts';
import { record } from '../server/objects-testkit.ts';
import { openBackups } from '../server/store/backups.ts';
import { makeChar, makeToken } from '../server/testkit.ts';
import { openWalls } from '../server/walls.ts';
import { memoryWorld } from '../server/world.ts';
import { defaultSettings } from '../shared/model.ts';
import { TV } from '../shared/view.ts';

const tv = process.argv.includes('--tv');
const moves = Number(process.argv[2] ?? 60) || 60;
const [PCS, OWNERS] = tv ? [6, 6] : [8, 4];
const [W, H, CELL] = [90, 60, 6];
const dir = mkdtempSync(path.join(tmpdir(), 'walls-bench-'));

let seed = 7;
const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

/** Rooms of 6 × 6 m, each side a wall, a door and a wall; pillars make up the number. */
const walls = [];
const doors = [];
for (let x = 0; x <= W; x += CELL) for (let z = 0; z <= H; z += CELL) {
  for (const [dx, dz] of [[1, 0], [0, 1]]) {
    const at = (n) => [x + dx * n, z + dz * n];
    if (x + dx * CELL > W || z + dz * CELL > H || walls.length + 3 > 600) continue;
    const door = `d${walls.length}`;
    walls.push({ a: at(0), b: at(2) }, { a: at(2), b: at(4), door }, { a: at(4), b: at(CELL) });
    if (rnd() < 0.5) doors.push(door);
  }
}
while (walls.length < 600) {
  const [x, z] = [1 + rnd() * (W - 2), 1 + rnd() * (H - 2)];
  walls.push({ a: [x, z], b: [x + 0.4, z + 0.4] });
}
const spot = () => [Math.floor(rnd() * 8) * CELL + 1 + rnd() * 4, 0, Math.floor(rnd() * 6) * CELL + 1 + rnd() * 4];
const FIGURES = Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, char: `c${i}`, p: spot() }));
const LAMPS = Array.from({ length: 12 }, () => {
  const [x, , z] = spot();
  return { floor: null, at: [x, z], r: 9 };
});
const THINGS = Array.from({ length: 8 }, (_, i) => {
  const o = record(`o${i}`, { p: spot() });
  if (i < 3) o.carrier = { kind: 'token', id: `t${[0, 1, 20][i]}`, offset: [0, 0, 0], ry: 0 };
  return { ...o, traits: { ...o.traits, light: { r: 9, tone: 'fire', on: true } } };
});
const PLAYERS = Array.from({ length: OWNERS }, (_, i) => ({ role: 'player', name: `Игрок ${i}`, key: `игрок ${i}` }));

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const p95 = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.95)];
const ms = (t) => t.toFixed(1).padStart(6);

async function run(name, { dark = false, lit = false, mover, far = 1.5 }) {
  const world = memoryWorld({
    chars: FIGURES.map((f, i) => makeChar(f.char, i < PCS ? { kind: 'pc', owner: `Игрок ${i % OWNERS}` } : { kind: 'npc', owner: null })),
    tokens: FIGURES.map((f) => makeToken(f.id, f.char, { p: f.p })), campaign: defaultSettings(),
  });
  if (lit) world.setEnv({ ...world.env, objects: THINGS }, THINGS.map((x) => x.id));
  const own = path.join(dir, name.replace(/\W/g, '') + Math.random().toString(36).slice(2));
  const table = await openWalls({
    scene: 'bench', world, light: () => undefined, fog: { rev: () => 0, closed: () => false }, onNotice: () => {},
    env: { campaignDir: own, tmpDir: path.join(own, 'tmp'), backups: openBackups(path.join(own, 'backups'), Date.now), clock: Date.now, nextRev: () => 1, log: () => {}, pollMs: 0 },
  });
  table.setMap({ walls, w: W, h: H, ...(dark ? { sight: 9 } : {}), ...(lit ? { lamps: LAMPS } : {}) });
  for (const d of doors) table.setDoor(d, true);
  table.follow(new Set());
  const [server, page, bytes, screen] = [[], [], [], []];
  const from = FIGURES[mover].p;
  for (let i = 0; i < moves + 10; i++) {
    const to = i % 2 === 0 ? [from[0] + far, 0, from[2]] : from;
    world.putToken({ ...world.token(FIGURES[mover].id), p: [to[0] + i * 0.001, 0, to[2]] });
    const start = performance.now();
    table.follow(new Set());
    const viewOf = (a) => {
      for (const t of world.tokens()) table.unseen(a, t.p, `t:${t.id}`);
      return table.view(a);
    };
    const views = PLAYERS.map(viewOf);
    const took = performance.now() - start;
    const more = performance.now();
    const all = tv ? viewOf(TV) : null;
    const tookMore = performance.now() - more;
    // the first ones are the engine warming up
    if (i < 10) continue;
    server.push(took);
    if (all) screen.push([tookMore, JSON.stringify(all).length]);
    bytes.push(JSON.stringify(views[0]).length);
    if (!views[0].fade) continue;
    const drawn = performance.now();
    softness(views[0].areas, views[0].fade, W, H);
    page.push(performance.now() - drawn);
  }
  console.log(`${name.padEnd(46)}${ms(median(server))} ${ms(p95(server))}   ${(median(bytes) / 1024).toFixed(0).padStart(4)} KB   ${page.length ? ms(median(page)) : '     –'}${tv ? `   television ${ms(median(screen.map((x) => x[0])))} ms ${(median(screen.map((x) => x[1])) / 1024).toFixed(0).padStart(4)} KB` : ''}`);
}

console.log(`${walls.length} walls, ${doors.length} doors open, ${FIGURES.length} figurines, ${PCS} of them characters of ${OWNERS} players`);
console.log(`${''.padEnd(46)}server, ms: median, p95; view of one player; page, ms`);
await run('by day', { mover: 2 });
await run('dark, nothing burns', { dark: true, mover: 2 });
await run('dark, 20 lights, a step without a torch', { dark: true, lit: true, mover: 2 });
await run('dark, 20 lights, a step with a torch in hand', { dark: true, lit: true, mover: 0 });
await run('dark, 20 lights, 30 m in one move', { dark: true, lit: true, mover: 2, far: 30 });
await run('dark, 20 lights, 30 m with a torch in hand', { dark: true, lit: true, mover: 0, far: 30 });
rmSync(dir, { recursive: true, force: true });
