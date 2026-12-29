// The sight geometry on the server: none without a file and a GM page (fail closed); the GM page's bytes checked,
// written to campaign/sight/<scene>.bin and reused after a restart; a file the tool rewrote is read again; and the
// occluders following a door's state over real sockets.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import WebSocket from 'ws';
import type { Mech } from '../shared/model.ts';
import { LIMITS } from '../shared/limits.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { ObjectOp } from '../shared/protocol.ts';
import { encodeSight, sightBuildOf, sightHash, stampBuild } from '../shared/sight/file.ts';
import type { SightGeometry } from '../shared/sight/file.ts';
import { buildSolids } from '../shared/sight/solids.ts';
import { piece } from './objects-testkit.ts';
import { frameSelfCheck } from './frames.ts';
import { openSight } from './sight.ts';
import { connectClient, fakeClock, GM_COOKIE, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';

after(removeScratch);

const DOOR: Mech = { kind: 'door', hinge: [-0.5, 0], angle: 1.571 };

/** A wall 4 m long, 3 m high, 25 cm thick, with a door frame at (4, 0, 2). */
function geometry(wallLength = 4): SightGeometry {
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
    const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]];
    return quads.flatMap(([a, b, c, d]) => [...v[a], ...v[b], ...v[c], ...v[a], ...v[c], ...v[d]]);
  };
  const { mesh } = buildSolids([box(0, 0, 0, wallLength, 3, 0.25)]);
  return { mesh, origin: [0, 0, 0], frames: [{ key: 'door-hub', origin: [4, 0, 2], min: [-0.5, 0, -0.05], max: [0.5, 2.2, 0.05], mech: DOOR }] };
}

function campaign(prefix: string) {
  const root = scratch(prefix);
  const campaignDir = path.join(root, 'campaign');
  writeCampaign(campaignDir, { files: { 'tables/example.json': JSON.stringify({ v: 1, scene: 'example', tokens: [] }) } });
  return { root, campaignDir, stateDir: path.join(root, 'state'), file: path.join(campaignDir, 'sight', 'example.bin') };
}

const gmOf = (url: string) => connectClient(url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });

describe('the sight geometry of the scene', () => {
  test('without a file and a GM page the server holds none, and the console says how to make it', async () => {
    const c = campaign('sight-none');
    const t = await startTable(c);
    try {
      assert.equal(t.table.sight.current(), null);
      assert.equal(t.table.sight.bytes(), null);
      assert.ok(t.table.report().some((l) => l.includes('node tools/sight.mjs example')));
      const gm = await gmOf(t.url);
      assert.deepEqual(await gm.request('sight:get', {}), { ok: true, hash: null, data: null });
      assert.deepEqual(await gm.request('sight:check', { hash: '0123456789abcdef', build: '' }), { ok: true, need: true, stale: false });
      gm.close();
    } finally {
      await t.close();
    }
  });

  test('the GM page sends its build once; the file is written and reused after a restart; players may not ask', async () => {
    const c = campaign('sight-put');
    const bytes = encodeSight(geometry());
    const hash = sightHash(bytes);
    let t = await startTable(c);
    try {
      const gm = await gmOf(t.url);
      const mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
      assert.deepEqual(await mio.request('sight:check', { hash, build: '' }), { ok: false, code: 'forbidden' });
      assert.deepEqual(await mio.request('sight:get', {}), { ok: false, code: 'forbidden' });
      assert.deepEqual(await gm.request('sight:check', { hash, build: '' }), { ok: true, need: true, stale: false });
      assert.deepEqual(await gm.request('sight:put', { data: bytes, build: '' }), { ok: true, hash, tris: 12 });
      assert.deepEqual(new Uint8Array(fs.readFileSync(c.file)), bytes);
      assert.deepEqual(await gm.request('sight:check', { hash, build: '' }), { ok: true, need: false, stale: false });
      const held = t.table.sight.current();
      assert.equal(held?.hash, hash);
      assert.equal(held?.triangles.length, 12 * 9);
      const got = await gm.request('sight:get', {});
      assert.ok(got.ok && got.hash === hash && got.data !== null);
      assert.deepEqual(new Uint8Array(got.data), bytes);
      gm.close();
      mio.close();
    } finally {
      await t.close();
    }
    // a restart: the file is there before any GM page
    t = await startTable(c);
    try {
      assert.equal(t.table.sight.current()?.hash, hash);
      assert.ok(t.table.report().some((l) => l.includes('треугольников: 12')));
      const gm = await gmOf(t.url);
      assert.deepEqual(await gm.request('sight:check', { hash, build: '' }), { ok: true, need: false, stale: false });
      gm.close();
    } finally {
      await t.close();
    }
  });

  test('broken bytes of the served build are refused and drop what was held; a file rewritten on disk is read again at the next check', async () => {
    const c = campaign('sight-bad');
    const first = encodeSight(geometry());
    const t = await startTable(c);
    try {
      const gm = await gmOf(t.url);
      assert.equal((await gm.request('sight:put', { data: first, build: '' })).ok, true);
      const bad = first.slice(0, first.length - 4);
      const refused = await gm.request('sight:put', { data: bad, build: '' });
      assert.equal(refused.ok, false);
      assert.ok(!refused.ok && refused.code === 'bad-input');
      // the page of the build served could not give its geometry: the old one does not stay in force
      assert.equal(t.table.sight.current(), null);
      assert.equal(fs.existsSync(c.file), false);
      assert.ok(t.log.some((l) => l.includes('Геометрия обзора убрана')));
      // the tool wrote another build while the server ran
      const second = encodeSight(geometry(6));
      fs.writeFileSync(c.file, second);
      const later = new Date(Date.now() + 5000);
      fs.utimesSync(c.file, later, later);
      assert.deepEqual(await gm.request('sight:check', { hash: sightHash(second), build: '' }), { ok: true, need: false, stale: false });
      assert.equal(t.table.sight.current()?.hash, sightHash(second));
      gm.close();
    } finally {
      await t.close();
    }
  });

  test('a broken file at start leaves the server without geometry and says so', async () => {
    const c = campaign('sight-corrupt');
    fs.mkdirSync(path.dirname(c.file), { recursive: true });
    fs.writeFileSync(c.file, Buffer.from('not a sight file at all'));
    const t = await startTable(c);
    try {
      assert.equal(t.table.sight.current(), null);
      assert.ok(t.log.some((l) => l.includes('испорчена')));
    } finally {
      await t.close();
    }
  });
});

describe('the occluders of the objects\' states', () => {
  test('a door hides as built before the GM touches it, while closed or locked, and stops hiding open; each change is told', async () => {
    const c = campaign('sight-door');
    const clock = fakeClock();
    const t = await startTable({ ...c, clock: clock.now });
    let gm: TestClient | null = null;
    try {
      gm = await gmOf(t.url);
      assert.deepEqual(t.table.sight.occluders().boxes, [], 'no geometry, no frames');
      const told: string[] = [];
      t.table.sight.onChange((w) => told.push(w));
      assert.equal((await gm.request('sight:put', { data: encodeSight(geometry()), build: '' })).ok, true);
      assert.deepEqual(told, ['geometry', 'occluders']);
      // built closed and never touched: no record yet, the frame says how it was built
      assert.deepEqual(t.table.sight.occluders().boxes.map((b) => b.id), ['door-hub']);
      const send = async (op: ObjectOp) => {
        clock.advance(2000);
        const ack = await gm!.request('object:set', { op });
        if (!ack.ok) assert.fail(JSON.stringify(ack));
      };
      await send({ kind: 'add', items: [piece('door-hub', { name: 'Дверь', mech: DOOR })] });
      const closed = t.table.sight.occluders();
      assert.equal(told.length, 2, 'the adopted record stands as built: nothing changed');
      assert.equal(closed.boxes.length, 1);
      assert.deepEqual(closed.boxes[0], { id: 'door-hub', center: [4, 1.1, 2], half: [0.5, 1.1, 0.05], yaw: 0 });
      assert.deepEqual(closed.splitters.map((b) => b.id), ['door-hub']);
      await send({ kind: 'state', id: 'door-hub', to: 'open' });
      const open = t.table.sight.occluders();
      assert.deepEqual(open.boxes, []);
      assert.equal(open.splitters.length, 1, 'an open door still splits the cells');
      assert.equal(open.rev, closed.rev + 1);
      await send({ kind: 'state', id: 'door-hub', to: 'locked' });
      assert.equal(t.table.sight.occluders().boxes.length, 1);
      assert.deepEqual(told, ['geometry', 'occluders', 'occluders', 'occluders']);
      // a rename changes nothing the fog cares about
      await send({ kind: 'patch', id: 'door-hub', set: { name: 'Дубовая дверь' } });
      assert.equal(told.length, 4);
    } finally {
      gm?.close();
      await t.close();
    }
  });
});

describe('only the build served may change the geometry, and a geometry that cannot serve leaves none', () => {
  const OLD = '1111111111111111';
  const NEW = '2222222222222222';

  test('a page of another build neither replaces nor drops the geometry; the served build does; a server that cannot tell its build lets none', async () => {
    const c = campaign('sight-stale');
    let served: string | null = NEW;
    const t = await startTable({ ...c, sightBuild: async () => served });
    try {
      const gm = await gmOf(t.url);
      const fresh = encodeSight(geometry(6));
      const old = encodeSight(geometry(4));
      assert.deepEqual(await gm.request('sight:check', { hash: sightHash(fresh), build: NEW }), { ok: true, need: true, stale: false });
      assert.equal((await gm.request('sight:put', { data: fresh, build: NEW })).ok, true);
      // an open tab of the build before: told it is stale, and nothing it sends changes the geometry or the file
      assert.deepEqual(await gm.request('sight:check', { hash: sightHash(old), build: OLD }), { ok: true, need: false, stale: true });
      const put = await gm.request('sight:put', { data: old, build: OLD });
      assert.ok(!put.ok && put.code === 'stale');
      const drop = await gm.request('sight:drop', { build: OLD, why: 'failed' });
      assert.ok(!drop.ok && drop.code === 'stale');
      assert.equal(t.table.sight.current()?.hash, sightHash(fresh));
      // the server stamps the bytes with the build of the page that sent them
      assert.deepEqual(new Uint8Array(fs.readFileSync(c.file)), stampBuild(fresh, NEW));
      // a page without the meta (an old build) is stale too
      assert.deepEqual(await gm.request('sight:check', { hash: sightHash(old), build: '' }), { ok: true, need: false, stale: true });
      // the page served now carries no build id: no page may change anything, and no geometry serves (K3a, N1)
      served = null;
      assert.deepEqual(await gm.request('sight:check', { hash: sightHash(old), build: NEW }), { ok: true, need: false, stale: true });
      assert.ok(!(await gm.request('sight:put', { data: old, build: NEW })).ok);
      assert.equal(t.table.sight.current(), null);
      assert.deepEqual(new Uint8Array(fs.readFileSync(c.file)), stampBuild(fresh, NEW), 'the file stays');
      gm.close();
    } finally {
      await t.close();
    }
  });

  test('a page of the served build that cannot give its geometry drops it: none held, the file removed, none after a restart', async () => {
    const c = campaign('sight-drop');
    const t = await startTable({ ...c, sightBuild: async () => NEW });
    try {
      const gm = await gmOf(t.url);
      assert.equal((await gm.request('sight:put', { data: encodeSight(geometry()), build: NEW })).ok, true);
      const told: string[] = [];
      t.table.sight.onChange((w) => told.push(w));
      assert.deepEqual(await gm.request('sight:drop', { build: NEW, why: 'over' }), { ok: true, dropped: true });
      assert.equal(t.table.sight.current(), null);
      assert.equal(fs.existsSync(c.file), false);
      assert.deepEqual(told, ['geometry', 'occluders'], 'the untouched door has no frame any more');
      assert.ok(t.log.some((l) => l.includes('больше предела')));
      // every connect of that page drops again: nothing left, nothing told
      assert.deepEqual(await gm.request('sight:drop', { build: NEW, why: 'over' }), { ok: true, dropped: false });
      assert.equal(told.length, 2);
      gm.close();
    } finally {
      await t.close();
    }
    const again = await startTable({ ...c, sightBuild: async () => NEW });
    try {
      assert.equal(again.table.sight.current(), null);
    } finally {
      await again.close();
    }
  });

  test('a geometry without a static triangle is no geometry: refused, dropping what was held; such a file is not read', async () => {
    const c = campaign('sight-empty');
    const empty: SightGeometry = { ...geometry(), mesh: { vertices: new Float32Array(0), indices: new Uint32Array(0), solids: Uint32Array.from([0]) } };
    const bytes = encodeSight(empty);
    let t = await startTable(c);
    try {
      const gm = await gmOf(t.url);
      assert.equal((await gm.request('sight:put', { data: encodeSight(geometry()), build: '' })).ok, true);
      const put = await gm.request('sight:put', { data: bytes, build: '' });
      assert.ok(!put.ok && put.code === 'bad-input' && /ни одного треугольника/.test(put.msg ?? ''));
      assert.equal(t.table.sight.current(), null);
      assert.equal(fs.existsSync(c.file), false);
      assert.deepEqual(await gm.request('sight:get', {}), { ok: true, hash: null, data: null });
      gm.close();
    } finally {
      await t.close();
    }
    // the tool of an older engine wrote an empty file: the server does not take it
    fs.mkdirSync(path.dirname(c.file), { recursive: true });
    fs.writeFileSync(c.file, bytes);
    t = await startTable(c);
    try {
      assert.equal(t.table.sight.current(), null);
      assert.ok(t.log.some((l) => l.includes('ни одного треугольника')));
      assert.ok(t.table.report().some((l) => l.includes('Геометрии обзора нет')));
    } finally {
      await t.close();
    }
  });

  test('a file over the cap is no geometry, and the next valid upload replaces it without anyone deleting it', async () => {
    const c = campaign('sight-huge');
    fs.mkdirSync(path.dirname(c.file), { recursive: true });
    fs.writeFileSync(c.file, Buffer.alloc(LIMITS.sight.bytes + 1));
    const t = await startTable(c);
    try {
      assert.equal(t.table.sight.current(), null);
      assert.ok(t.log.some((l) => l.includes('слишком большой файл')));
      const gm = await gmOf(t.url);
      const bytes = encodeSight(geometry());
      assert.deepEqual(await gm.request('sight:put', { data: bytes, build: '' }), { ok: true, hash: sightHash(bytes), tris: 12 });
      assert.deepEqual(new Uint8Array(fs.readFileSync(c.file)), bytes);
      gm.close();
    } finally {
      await t.close();
    }
  });
});

describe('only a geometry stamped with the served build serves (N1), and a dropped file that cannot be removed stays dropped (N2)', () => {
  const OLD = '1111111111111111';
  const NEW = '2222222222222222';

  /** A store over a scratch folder, as the table opens it. */
  async function store(o: { served?: () => string | null; every?: number; fault?: (step: 'remove' | 'tombstone') => void; file?: string } = {}) {
    const root = scratch('sight-store');
    const file = o.file ?? path.join(root, 'sight', 'example.bin');
    const tmpDir = path.join(root, 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const log: string[] = [];
    const told: string[] = [];
    const s = await openSight({
      file, tmpDir, log: (l) => log.push(l), objects: () => [],
      build: o.served ? async () => o.served!() : undefined, buildEvery: o.every, fault: o.fault,
    });
    s.onChange((w) => told.push(w));
    return { s, file, log, told };
  }
  const write = (file: string, bytes: Uint8Array) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
  };

  test('a file of another build is held but does not serve; a check of the served build with the same hash restamps it instead of an upload', async () => {
    const bytes = encodeSight({ ...geometry(), build: OLD });
    const hash = sightHash(bytes);
    const file = path.join(scratch('sight-restamp'), 'example.bin');
    write(file, bytes);
    const { s, log, told } = await store({ served: () => NEW, file });
    try {
      assert.equal(s.current(), null, 'stamped with the build before: fail closed');
      assert.equal(s.bytes(), null);
      assert.ok(log.some((l) => l.includes('от другой сборки')));
      assert.equal(s.occluders().boxes.length, 1, 'the frames are held: the untouched door is known');
      assert.deepEqual(await s.check(hash, NEW), { need: false, stale: false });
      assert.equal(s.current()?.hash, hash);
      assert.equal(sightBuildOf(new Uint8Array(fs.readFileSync(file))), NEW, 'the file is restamped');
      assert.equal(sightBuildOf(s.bytes()!), NEW);
      assert.deepEqual(told, ['geometry']);
      assert.ok(log.some((l) => l.includes('перепечатан')));
      // a check of another hash from the served build: the page uploads
      assert.deepEqual(await s.check('0123456789abcdef', NEW), { need: true, stale: false });
    } finally {
      s.close();
    }
  });

  test('the served build changing while the server runs stops the geometry serving without any request (timer), and its return brings it back', async () => {
    let served: string | null = NEW;
    const { s, told } = await store({ served: () => served, every: 10 });
    try {
      assert.equal((await s.put(encodeSight(geometry()), NEW)).ok, true);
      assert.ok(s.current() !== null);
      told.length = 0;
      const until = async (want: boolean) => {
        for (let i = 0; i < 200 && (s.current() !== null) !== want; i++) await new Promise((r) => setTimeout(r, 5));
      };
      served = '3333333333333333';
      await until(false);
      assert.equal(s.current(), null, 'a rebuild while running: the old build no longer serves');
      served = null;
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(s.current(), null, 'a served page without an id serves none');
      served = NEW;
      await until(true);
      assert.ok(s.current() !== null);
      assert.deepEqual(told, ['geometry', 'geometry']);
    } finally {
      s.close();
    }
  });

  test('a file the tool stamped with the served build serves at start; an SGT1 file of the engine before does not, and the page is asked for its geometry', async () => {
    const file = path.join(scratch('sight-start'), 'example.bin');
    const bytes = encodeSight({ ...geometry(), build: NEW });
    write(file, bytes);
    const a = await store({ served: () => NEW, file });
    assert.equal(a.s.current()?.hash, sightHash(bytes));
    assert.deepEqual([...(a.s.bytes() ?? [])], [...bytes]);
    a.s.close();
    // the same bytes in the format before: magic SGT1, version 1
    const old = bytes.slice();
    old.set([0x53, 0x47, 0x54, 0x31], 0);
    new DataView(old.buffer).setUint32(4, 1, true);
    write(file, old);
    const b = await store({ served: () => NEW, file });
    assert.equal(b.s.current(), null);
    assert.ok(b.log.some((l) => l.includes('SGT1')));
    assert.deepEqual(await b.s.check(sightHash(bytes), NEW), { need: true, stale: false });
    b.s.close();
  });

  test('a second server on the same campaign stamps its own build: a stale tab check reads the file again and it stops serving here', async () => {
    const { s, file } = await store({ served: () => NEW });
    try {
      const bytes = encodeSight(geometry());
      assert.equal((await s.put(bytes, NEW)).ok, true);
      // the other server's page restamped it for its build
      fs.writeFileSync(file, stampBuild(bytes, OLD));
      const later = new Date(Date.now() + 5000);
      fs.utimesSync(file, later, later);
      assert.deepEqual(await s.check(sightHash(bytes), OLD), { need: false, stale: true });
      assert.equal(s.current(), null);
      assert.equal(sightBuildOf(new Uint8Array(fs.readFileSync(file))), OLD, 'a stale tab restamps nothing');
      // this server's page checks in: restamped back, serving again
      assert.deepEqual(await s.check(sightHash(bytes), NEW), { need: false, stale: false });
      assert.ok(s.current() !== null);
    } finally {
      s.close();
    }
  });

  test('N2: a drop whose file cannot be removed blanks it; a file that can be neither removed nor blanked is never read again in this run', async () => {
    let locked = false;
    let blankable = true;
    const { s, file, log } = await store({
      served: () => NEW,
      fault: (step) => {
        if (locked && step === 'remove') throw new Error('EBUSY: resource busy or locked');
        if (locked && step === 'tombstone' && !blankable) throw new Error('EBUSY: resource busy or locked');
      },
    });
    try {
      const bytes = encodeSight(geometry());
      assert.equal((await s.put(bytes, NEW)).ok, true);
      locked = true;
      assert.deepEqual(await s.drop(NEW, 'failed'), { ok: true, dropped: true });
      assert.equal(s.current(), null);
      assert.equal(fs.readFileSync(file).length, 0, 'blanked in place');
      assert.ok(log.some((l) => l.includes('очищен')));
      assert.deepEqual(await s.check(sightHash(bytes), NEW), { need: true, stale: false });
      assert.equal(s.current(), null, 'an empty file is no geometry');
      // the page uploads again: the file is written over the blank and serves
      locked = false;
      assert.equal((await s.put(bytes, NEW)).ok, true);
      assert.ok(s.current() !== null);
      // now neither removed nor blanked: the file keeps the old bytes, yet this run never takes them again
      locked = true;
      blankable = false;
      assert.deepEqual(await s.drop(NEW, 'over'), { ok: true, dropped: true });
      assert.deepEqual([...fs.readFileSync(file)], [...stampBuild(bytes, NEW)]);
      assert.deepEqual(await s.check(sightHash(bytes), NEW), { need: true, stale: false });
      assert.equal(s.current(), null);
      assert.deepEqual(await s.check(sightHash(bytes), NEW), { need: true, stale: false });
      assert.equal(s.current(), null, 'still dropped');
      assert.ok(log.some((l) => l.includes('не удалён и не очищен')));
      // a new upload of the served build clears the tombstone
      locked = false;
      assert.equal((await s.put(bytes, NEW)).ok, true);
      assert.ok(s.current() !== null);
    } finally {
      s.close();
    }
  });
});

describe('store operations run one at a time, and a change is told against what was told last (fix round 1, M1)', () => {
  const B1 = '1111111111111111';
  const B2 = '2222222222222222';
  const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

  /** A store whose served build answers after `lag` ms; `seen` holds what serves at each 'geometry' told. */
  async function slowStore(o: { served: () => string | null; lag: number; every?: number }) {
    const root = scratch('sight-serial');
    const file = path.join(root, 'sight', 'example.bin');
    const tmpDir = path.join(root, 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const s = await openSight({
      file, tmpDir, log: () => {}, objects: () => [],
      build: async () => {
        const now = o.served();
        await tick(o.lag);
        return now;
      },
      buildEvery: o.every,
    });
    const seen: Array<string | null> = [];
    s.onChange((w) => {
      if (w === 'geometry') seen.push(s.current()?.hash ?? null);
    });
    return { s, file, seen };
  }
  /** Every tell names a change (no two alike in a row), and the last one told is what serves now. */
  const toldTruly = (seen: Array<string | null>, now: string | null, before: string | null) => {
    [before, ...seen].forEach((x, i, all) => {
      if (i > 0) assert.notEqual(x, all[i - 1], `tell ${i} repeats ${String(x)}: ${JSON.stringify(seen)}`);
    });
    assert.equal(seen.length > 0 ? seen[seen.length - 1] : before, now, `told ${JSON.stringify(seen)}, serving ${String(now)}`);
  };

  test('a production rebuild seen by the timer in the middle of the new page\'s check: told null, then the geometry again; the listeners end up right', async () => {
    let served = B1;
    const { s, seen } = await slowStore({ served: () => served, lag: 15, every: 4 });
    try {
      const bytes = encodeSight(geometry());
      const hash = sightHash(bytes);
      assert.equal((await s.put(bytes, B1)).ok, true);
      seen.length = 0;
      // the rebuild: the served build moves on, and the page of the new build checks in at once
      served = B2;
      assert.deepEqual(await s.check(hash, B2), { need: false, stale: false });
      await tick(60);
      assert.equal(s.current()?.hash, hash);
      toldTruly(seen, hash, hash);
    } finally {
      s.close();
    }
  });

  test('the timer and a stale tab\'s check both see the same rebuild: it is told once', async () => {
    let served = B1;
    const { s, seen } = await slowStore({ served: () => served, lag: 10, every: 3 });
    try {
      const bytes = encodeSight(geometry());
      assert.equal((await s.put(bytes, B1)).ok, true);
      seen.length = 0;
      served = B2;
      // the old tab reconnects while the timer looks too
      assert.deepEqual(await s.check(sightHash(bytes), B1), { need: false, stale: true });
      await tick(60);
      assert.equal(s.current(), null);
      toldTruly(seen, null, sightHash(bytes));
      assert.deepEqual(seen, [null]);
    } finally {
      s.close();
    }
  });

  test('a check that arrives while a drop runs cannot read the dropped file back', async () => {
    const { s, file, seen } = await slowStore({ served: () => B1, lag: 5 });
    try {
      const bytes = encodeSight(geometry());
      const hash = sightHash(bytes);
      assert.equal((await s.put(bytes, B1)).ok, true);
      seen.length = 0;
      // another GM tab reconnects in the middle of the drop
      const [dropped, checked] = await Promise.all([s.drop(B1, 'failed'), (async () => {
        await tick(1);
        return s.check(hash, B1);
      })()]);
      assert.deepEqual(dropped, { ok: true, dropped: true });
      assert.deepEqual(checked, { need: true, stale: false });
      assert.equal(s.current(), null);
      assert.equal(fs.existsSync(file), false);
      toldTruly(seen, null, hash);
    } finally {
      s.close();
    }
  });

  test('a slow served build does not pile up timer looks: one in flight at a time', async () => {
    let asked = 0;
    const root = scratch('sight-pile');
    const tmpDir = path.join(root, 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const s = await openSight({
      file: path.join(root, 'example.bin'), tmpDir, log: () => {}, objects: () => [],
      build: async () => {
        asked++;
        await tick(40);
        return B1;
      },
      buildEvery: 2,
    });
    try {
      const at = asked;
      await tick(100);
      // 100 ms of a 2 ms timer with 40 ms answers: about three looks, not fifty
      assert.ok(asked - at <= 4, `asked ${asked - at} times`);
    } finally {
      s.close();
    }
  });
});

describe('only an authenticated GM socket may send a frame as large as the sight geometry (fix round 1, M2)', () => {
  /** A bare WebSocket speaking Engine.IO 4, so a frame goes out exactly as written. */
  function bare(url: string, cookie?: string) {
    const ws = new WebSocket(`${url.replace(/^http/, 'ws')}/socket.io/?EIO=4&transport=websocket`, { headers: cookie ? { cookie } : {} });
    const got: string[] = [];
    const waiters: Array<{ prefix: string; resolve(m: string): void }> = [];
    ws.on('message', (data) => {
      const m = data.toString();
      if (m === '2') ws.send('3');
      got.push(m);
      for (let i = 0; i < waiters.length; i++) {
        if (!m.startsWith(waiters[i].prefix)) continue;
        waiters.splice(i, 1)[0].resolve(m);
        i--;
      }
    });
    const closed = new Promise<number>((resolve) => ws.on('close', (code) => resolve(code)));
    ws.on('error', () => {});
    const next = (prefix: string) => new Promise<string>((resolve, reject) => {
      const had = got.find((m) => m.startsWith(prefix));
      if (had) return resolve(had);
      waiters.push({ prefix, resolve });
      setTimeout(() => reject(new Error(`no ${prefix} in ${got.map((g) => g.slice(0, 30)).join(' | ')}`)), 5000).unref();
    });
    return { ws, next, closed };
  }
  /** Nine megabytes: over the cap of an open socket, under the GM's. */
  const BIG = 9_000_000;
  const outcome = (closed: Promise<number>, ms = 3000) => Promise.race([closed, new Promise<string>((r) => setTimeout(() => r('open'), ms).unref())]);

  test('a socket that has not joined, and a player, are cut at the transport when a frame is over the open cap; a GM socket is not', async () => {
    assert.ok(LIMITS.frameBytes.open < BIG && BIG < LIMITS.frameBytes.gm);
    const c = campaign('sight-frame');
    const t = await startTable(c);
    try {
      // not joined: the frame is refused before it is read whole (1009: message too big)
      const anon = bare(t.url);
      await anon.next('0{');
      anon.ws.send(`4${'x'.repeat(BIG)}`);
      assert.equal(await outcome(anon.closed), 1009);

      const player = bare(t.url);
      await player.next('0{');
      player.ws.send(`40${JSON.stringify({ role: 'player', name: 'Мио', protocol: PROTOCOL })}`);
      await player.next('40{');
      player.ws.send(`42["say",{"text":"${'x'.repeat(BIG)}"}]`);
      assert.equal(await outcome(player.closed), 1009);

      // a GM whose cookie is wrong has not joined either
      const fake = bare(t.url, 'gmkey=wrong');
      await fake.next('0{');
      fake.ws.send(`40${JSON.stringify({ role: 'gm', protocol: PROTOCOL })}`);
      await fake.next('44');
      fake.ws.send(`4${'x'.repeat(BIG)}`);
      assert.equal(await outcome(fake.closed), 1009);

      // the GM: the frame is read and answered (the hash is not a hash: refused as a request, the link stays)
      const gm = bare(t.url, GM_COOKIE);
      await gm.next('0{');
      gm.ws.send(`40${JSON.stringify({ role: 'gm', protocol: PROTOCOL })}`);
      await gm.next('40{');
      gm.ws.send(`420["sight:check",{"hash":"${'a'.repeat(BIG)}","build":""}]`);
      const ack = await gm.next('430');
      assert.match(ack, /"ok":false/);
      assert.equal(await outcome(gm.closed, 300), 'open');
      gm.ws.close();
    } finally {
      await t.close();
    }
  });
});

describe('fix round 2: the upgrade from polling is capped from its first frame; the caps fail closed; a hung step never holds the store', () => {
  const BIG = 9_000_000;
  const outcome = (closed: Promise<number>, ms = 3000) => Promise.race([closed, new Promise<string>((r) => setTimeout(() => r('open'), ms).unref())]);

  /** An Engine.IO 4 session begun over polling, as Socket.IO clients begin; then its WebSocket upgrade. */
  async function polling(url: string, cookie?: string) {
    const headers: Record<string, string> = cookie ? { cookie } : {};
    const open = await (await fetch(`${url}/socket.io/?EIO=4&transport=polling`, { headers })).text();
    const sid = (JSON.parse(open.slice(1)) as { sid: string }).sid;
    const q = `EIO=4&transport=polling&sid=${encodeURIComponent(sid)}`;
    return {
      sid,
      post: async (packet: string) => {
        const r = await fetch(`${url}/socket.io/?${q}`, { method: 'POST', headers: { ...headers, 'content-type': 'text/plain;charset=UTF-8' }, body: packet });
        assert.equal(r.status, 200);
      },
      /** Polls until a packet starting with `prefix` came. */
      until: async (prefix: string) => {
        for (let i = 0; i < 20; i++) {
          const body = await (await fetch(`${url}/socket.io/?${q}`, { headers })).text();
          const hit = body.split('\x1e').find((p) => p.startsWith(prefix));
          if (hit) return hit;
        }
        throw new Error(`no ${prefix}`);
      },
      upgrade: () => {
        const ws = new WebSocket(`${url.replace(/^http/, 'ws')}/socket.io/?EIO=4&transport=websocket&sid=${encodeURIComponent(sid)}`, { headers });
        const got: string[] = [];
        const waiters: Array<{ prefix: string; resolve(m: string): void }> = [];
        ws.on('message', (data) => {
          const m = data.toString();
          if (m === '2') ws.send('3');
          got.push(m);
          for (let i = 0; i < waiters.length; i++) {
            if (!m.startsWith(waiters[i].prefix)) continue;
            waiters.splice(i, 1)[0].resolve(m);
            i--;
          }
        });
        ws.on('error', () => {});
        const closed = new Promise<number>((resolve) => ws.on('close', (code) => resolve(code)));
        const opened = new Promise<void>((resolve) => ws.on('open', () => resolve()));
        const next = (prefix: string) => new Promise<string>((resolve, reject) => {
          const had = got.find((m) => m.startsWith(prefix));
          if (had) return resolve(had);
          waiters.push({ prefix, resolve });
          setTimeout(() => reject(new Error(`no ${prefix} in ${got.map((g) => g.slice(0, 30)).join(' | ')}`)), 5000).unref();
        });
        return { ws, opened, closed, next };
      },
    };
  }

  test('a socket begun over polling cannot send an oversize first frame on its upgrade; a GM still can after joining', async () => {
    const c = campaign('sight-upgrade');
    const t = await startTable(c);
    try {
      // not joined: the very first frame of the upgrade WebSocket, before any probe
      const anon = await polling(t.url);
      const up = anon.upgrade();
      await up.opened;
      up.ws.send(`4${'x'.repeat(BIG)}`);
      assert.equal(await outcome(up.closed), 1009);

      // a player joined over polling, then upgrading
      const player = await polling(t.url);
      await player.post(`40${JSON.stringify({ role: 'player', name: 'Мио', protocol: PROTOCOL })}`);
      await player.until('40{');
      const pu = player.upgrade();
      await pu.opened;
      // squeezed to a few bytes: the limit is on what it unfolds to
      assert.match(pu.ws.extensions, /permessage-deflate/);
      pu.ws.send(`4${'x'.repeat(BIG)}`);
      assert.equal(await outcome(pu.closed), 1009);

      // the GM joined over polling, upgrades as a client does (probe, upgrade), then sends a large request
      const gm = await polling(t.url, GM_COOKIE);
      await gm.post(`40${JSON.stringify({ role: 'gm', protocol: PROTOCOL })}`);
      await gm.until('40{');
      const gu = gm.upgrade();
      await gu.opened;
      gu.ws.send('2probe');
      await gu.next('3probe');
      gu.ws.send('5');
      gu.ws.send(`420["sight:check",{"hash":"${'a'.repeat(BIG)}","build":""}]`);
      assert.match(await gu.next('430'), /"ok":false/);
      assert.equal(await outcome(gu.closed, 300), 'open');
      gu.ws.close();
    } finally {
      await t.close();
    }
  });

  test('without the transport hooks the caps fail closed: every socket, the GM too, keeps one cap, and the log says so', async () => {
    const c = campaign('sight-capless');
    const t = await startTable({ ...c, frameCheck: async () => 'no _maxPayload on the ws receiver' });
    try {
      assert.ok(t.log.some((l) => l.includes('no _maxPayload') && l.includes(String(LIMITS.frameBytes.whole))), t.log.join('\n'));
      const ws = new WebSocket(`${t.url.replace(/^http/, 'ws')}/socket.io/?EIO=4&transport=websocket`, { headers: { cookie: GM_COOKIE } });
      ws.on('error', () => {});
      const closed = new Promise<number>((resolve) => ws.on('close', (code) => resolve(code)));
      const got: string[] = [];
      ws.on('message', (d) => got.push(d.toString()));
      await new Promise<void>((resolve) => ws.on('open', () => resolve()));
      ws.send(`40${JSON.stringify({ role: 'gm', protocol: PROTOCOL })}`);
      for (let i = 0; i < 100 && !got.some((m) => m.startsWith('40{')); i++) await new Promise((r) => setTimeout(r, 20));
      ws.send(`420["sight:check",{"hash":"${'a'.repeat(BIG)}","build":""}]`);
      assert.equal(await outcome(closed, 20_000), 1009);
    } finally {
      await t.close();
    }
  });

  test('the self-check passes with the ws and Engine.IO installed here', async () => {
    assert.equal(await frameSelfCheck(), null);
  });

  test('one failed look at the served build changes nothing; a build that really changed drops the geometry; none was ever named, none serves', async () => {
    let served: () => Promise<string | null> = () => Promise.reject(new Error('EBUSY'));
    const root = scratch('sight-busy');
    const tmpDir = path.join(root, 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const seen: string[] = [];
    const bytes = encodeSight(geometry());
    const [OLD, NEW] = ['1111111111111111', '2222222222222222'];
    fs.writeFileSync(path.join(root, 'example.bin'), stampBuild(bytes, NEW));
    const s = await openSight({ file: path.join(root, 'example.bin'), tmpDir, log: () => {}, objects: () => [], build: () => served(), buildEvery: 5 });
    try {
      s.onChange((what) => seen.push(what));
      assert.equal(s.current(), null, 'no build was named yet: fail closed');
      const until = async (want: boolean) => {
        for (let i = 0; i < 200 && (s.current() !== null) !== want; i++) await new Promise((r) => setTimeout(r, 5));
      };
      served = async () => NEW;
      await until(true);
      assert.equal(s.current()?.hash, sightHash(bytes));
      seen.length = 0;
      served = () => Promise.reject(new Error('EBUSY'));
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(s.current()?.hash, sightHash(bytes), 'the build last named stays');
      assert.deepEqual(await s.check(sightHash(bytes), NEW), { need: false, stale: false });
      assert.deepEqual(await s.check(sightHash(bytes), OLD), { need: false, stale: true });
      assert.deepEqual(seen, [], 'nobody hears of it');
      served = async () => '3333333333333333';
      await until(false);
      assert.equal(s.current(), null);
      assert.deepEqual(seen, ['geometry']);
    } finally {
      s.close();
    }
  });

  test('a served build that never answers is given up after a while: the one last named stays, and the queue goes on', async () => {
    const root = scratch('sight-hung');
    const tmpDir = path.join(root, 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    let hang = false;
    const s = await openSight({
      file: path.join(root, 'example.bin'), tmpDir, log: () => {}, objects: () => [],
      build: () => (hang ? new Promise<string>(() => {}) : Promise.resolve('1111111111111111')),
      buildMs: 50,
    });
    // the deadline of a step keeps no process awake, and Node 22 ends a test nothing keeps awake
    const awake = setInterval(() => {}, 1_000);
    try {
      assert.equal((await s.put(encodeSight(geometry()), '1111111111111111')).ok, true);
      hang = true;
      const at = Date.now();
      assert.deepEqual(await s.check('0123456789abcdef', '1111111111111111'), { need: true, stale: false });
      assert.ok(Date.now() - at < 2000);
      assert.ok(s.current() !== null);
      hang = false;
      assert.deepEqual(await s.check('0123456789abcdef', '1111111111111111'), { need: true, stale: false });
    } finally {
      clearInterval(awake);
      s.close();
    }
  });

  test('a step stuck in the file system is given up after a while: its caller is refused and the next step runs', async () => {
    const root = scratch('sight-stuck');
    const tmpDir = path.join(root, 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    let stuck = false;
    const s = await openSight({
      file: path.join(root, 'example.bin'), tmpDir, log: () => {}, objects: () => [],
      fault: (step) => (stuck && step === 'remove' ? new Promise<void>(() => {}) : undefined),
      stepMs: 1000, // long enough for an ordinary step on a loaded machine; the stuck one never ends
    });
    const awake = setInterval(() => {}, 1_000);
    try {
      const bytes = encodeSight(geometry());
      assert.equal((await s.put(bytes, '')).ok, true);
      stuck = true;
      await assert.rejects(s.drop('', 'failed'), /timed out|не успел/);
      stuck = false;
      // the queue goes on
      const r = await s.check(sightHash(bytes), '');
      assert.equal(r.stale, false);
    } finally {
      clearInterval(awake);
      s.close();
    }
  });
});
