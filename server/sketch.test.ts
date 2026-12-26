// The drawing by hand over the wire: who draws and erases what, and that a player gets only what lies on
// the map he knows.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { Vec2 } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import { SKETCH } from '../shared/sketch.ts';
import type { SketchChange, SketchPoint, SketchView } from '../shared/sketch.ts';
import { printTable } from '../shared/stable-json.ts';
import { stretch } from './map-fit.ts';
import { connectClient, fakeClock, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestTable } from './testkit.ts';
import type { WallMap } from './walls.ts';

after(removeScratch);

const OPEN: WallMap = { walls: [], w: 20, h: 10 };
/** Cut in two at x = 10 with a door in the middle. */
const HALVES: WallMap = { walls: [{ a: [10, 0], b: [10, 4] }, { a: [10, 4], b: [10, 6], door: 'mid' }, { a: [10, 6], b: [10, 10] }], w: 20, h: 10 };
const ACROSS: Vec2[] = [[5, 5], [15, 5]];

async function open(name: string, map: WallMap | undefined, clock?: () => number): Promise<{ t: TestTable; dir: string; again(): Promise<TestTable> }> {
  const root = scratch(name);
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, {
    chars: [makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин' }), makeChar('kei', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кэй' })],
    files: { 'tables/example.json': printTable({ scene: 'example', tokens: [makeToken('t-rin', 'rin', { p: [5, 0, 5] }), makeToken('t-kei', 'kei', { p: [15, 0, 2] })] }) },
  });
  const again = () => startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), chronicle: false, map, clock });
  return { dir, t: await again(), again };
}
const join = (t: TestTable, name: string) => connectClient(t.url, { role: 'player', name, protocol: PROTOCOL });
const joinGm = (t: TestTable) => connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
type Client = Awaited<ReturnType<typeof join>>;
/** What a page holds after its snapshot and every change since. */
const holds = (c: Client): SketchView[] => {
  const m = new Map((c.snapshot.sketch ?? []).map((l) => [l.id, l]));
  for (const [e] of c.all('sketch') as Array<[SketchChange]>) {
    for (const id of e.drop ?? []) m.delete(id);
    for (const l of e.put ?? []) m.set(l.id, l);
  }
  return [...m.values()];
};
const draw = async (c: Client, points: SketchPoint[], color = 0): Promise<string> => {
  const r = await c.request('sketch:draw', { color, points });
  assert.equal(r.ok, true, JSON.stringify(r));
  return (r as unknown as { id: string }).id;
};

describe('the pencil on the table', () => {
  test('a line reaches everybody and stays after a restart; a player erases his own alone, the GM any', async () => {
    const { t, dir, again } = await open('sketch-own', OPEN);
    const [gm, mio, katya] = [await joinGm(t), await join(t, 'Мио'), await join(t, 'Катя')];
    const his = await draw(mio, ACROSS, 2);
    const gms = await draw(gm, [[1, 1]]);
    await katya.request('sketch:erase', { ids: ['none-such'] });
    assert.deepEqual(holds(katya), [{ id: his, color: 2, parts: [ACROSS] }, { id: gms, color: 0, parts: [[[1, 1]]] }]);
    assert.deepEqual(holds(mio).map((l) => l.mine ?? false), [true, false]);
    assert.equal(JSON.stringify(holds(gm)).includes('мио'), false);

    assert.deepEqual(await katya.request('sketch:erase', { ids: [his, gms] }), { ok: true, erased: 0 });
    assert.deepEqual(await mio.request('sketch:erase', { ids: [his, gms] }), { ok: true, erased: 1 });
    await draw(mio, ACROSS);
    assert.deepEqual(await katya.request('sketch:clear', {}), { ok: true, erased: 0 });
    assert.equal(holds(gm).length, 2);
    for (const c of [gm, mio, katya]) c.close();
    await t.close();
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'sketches', 'example.json'), 'utf8')).lines.length, 2);
    const copies = () => fs.existsSync(path.join(dir, 'backups', 'sketches', 'example')) ? fs.readdirSync(path.join(dir, 'backups', 'sketches', 'example')).filter((n) => n.includes('.cleared')) : [];
    assert.deepEqual(copies(), []);

    const t2 = await again();
    try {
      const gm2 = await joinGm(t2);
      const mio2 = await join(t2, 'Мио');
      assert.deepEqual(mio2.snapshot.sketch?.map((l) => l.mine ?? false), [false, true]);
      assert.deepEqual(await gm2.request('sketch:clear', {}), { ok: true, erased: 2 });
      // the file is there a moment before its bytes are
      const whole = () => copies().some((n) => fs.statSync(path.join(dir, 'backups', 'sketches', 'example', n)).size > 0);
      for (let n = 0; n < 200 && !whole(); n++) await wait(10);
      assert.equal(copies().length, 1, 'the drawing waits in the backups');
      assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'backups', 'sketches', 'example', copies()[0]), 'utf8')).lines.length, 2);
      await mio2.request('sketch:erase', { ids: ['none-such'] });
      assert.deepEqual(holds(mio2), []);
      gm2.close();
      mio2.close();
    } finally {
      await t2.close();
    }
  });

  test('what the players wipe off is copied once a minute, what the GM wipes off always; the last copy is there at the end', async () => {
    const clock = fakeClock();
    const { t, dir } = await open('sketch-copies', OPEN, clock.now);
    const copies = () => fs.readdirSync(path.join(dir, 'backups', 'sketches', 'example')).filter((n) => n.includes('.cleared')).length;
    const [gm, mio, katya] = [await joinGm(t), await join(t, 'Мио'), await join(t, 'Катя')];
    const wipe = async (c: Client) => {
      await draw(c, ACROSS);
      clock.advance(1_000);
      assert.deepEqual(await c.request('sketch:clear', {}), { ok: true, erased: 1 });
    };
    for (const c of [mio, mio, katya]) await wipe(c);
    clock.advance(60_000);
    await wipe(katya);
    await wipe(gm);
    await wipe(gm);
    for (const c of [gm, mio, katya]) c.close();
    await t.close();
    assert.equal(copies(), 4);
  });

  test('a player draws while the GM lets the players, within the limits, and a watcher never', async () => {
    const { t } = await open('sketch-limits', OPEN);
    try {
      const [gm, mio, watcher] = [await joinGm(t), await join(t, 'Мио'), await join(t, '')];
      const line = { color: 1, points: ACROSS };
      assert.equal((await watcher.request('sketch:draw', line)).ok, false);
      for (const bad of [{ ...line, color: 99 }, { ...line, points: [] }, { ...line, points: Array.from({ length: SKETCH.linePoints + 1 }, () => [1, 1]) }]) {
        const r = await mio.request('sketch:draw', bad as typeof line);
        assert.equal(!r.ok && r.code, 'bad-input');
      }
      const long = await mio.request('sketch:draw', { color: 0, points: [[0, 0], [SKETCH.length + 1, 0]] });
      assert.equal(!long.ok && long.code, 'limit');
      assert.equal((await gm.request('campaign:patch', { policy: { playerDraw: false } })).ok, true);
      const no = await mio.request('sketch:draw', line);
      assert.equal(!no.ok && no.code, 'forbidden');
      assert.equal((await gm.request('sketch:draw', line)).ok, true);
      for (const c of [gm, mio, watcher]) c.close();
    } finally {
      await t.close();
    }
  });

  test('of a line under the fog drawn by hand a player gets what lies outside it, its author all of it', async () => {
    const { t } = await open('sketch-fog', OPEN);
    try {
      const [gm, mio, katya] = [await joinGm(t), await join(t, 'Мио'), await join(t, 'Катя')];
      await gm.request('mask:set', { op: { kind: 'add', action: { kind: 'poly', mode: 'close', points: [[10, 0], [20, 0], [20, 10], [10, 10]] } } });
      const secret = await draw(gm, [[12, 1], [18, 1]]);
      const his = await draw(mio, ACROSS);
      assert.deepEqual(holds(mio), [{ id: his, color: 0, parts: [ACROSS], mine: true }]);
      await katya.request('sketch:erase', { ids: ['none-such'] });
      const [cut] = holds(katya);
      assert.equal(cut.id, his);
      assert.ok(cut.parts.flat().every(([x]) => x <= 10.001) && cut.parts[0].at(-1)![0] > 9.5);
      assert.equal(JSON.stringify([katya.all('sketch'), katya.snapshot]).includes(secret), false);
      await gm.request('mask:set', { op: { kind: 'undo' } });
      await katya.request('sketch:erase', { ids: ['none-such'] });
      assert.deepEqual(holds(katya).map((l) => [l.id, l.parts]).sort(), [[secret, [[[12, 1], [18, 1]]]], [his, [ACROSS]]].sort());
      for (const c of [gm, mio, katya]) c.close();
    } finally {
      await t.close();
    }
  });

  test('on a map with walls the drawing lies on what a player saw, and shows further on as he sees more', async () => {
    const { t } = await open('sketch-walls', HALVES);
    try {
      const [gm, mio] = [await joinGm(t), await join(t, 'Мио')];
      await draw(gm, ACROSS);
      await mio.request('sketch:erase', { ids: ['none-such'] });
      const far = (): number => Math.max(...holds(mio).flatMap((l) => l.parts.flat()).map(([x]) => x));
      assert.ok(far() > 9 && far() <= 10.3, `${far()}`);
      await gm.request('door:set', { id: 'mid', open: true });
      await gm.request('door:set', { id: 'mid', open: false });
      await mio.request('sketch:erase', { ids: ['none-such'] });
      assert.equal(far(), 15, 'what was seen once keeps its drawing');
      gm.close();
      mio.close();
    } finally {
      await t.close();
    }
  });

  test('the drawing goes with the picture when the map gets another size', async () => {
    const { t } = await open('sketch-fit', OPEN);
    try {
      const gm = await joinGm(t);
      await draw(gm, ACROSS);
      await t.table.fitMap(stretch(2, 1));
      const mio = await join(t, 'Мио');
      assert.deepEqual(mio.snapshot.sketch?.[0].parts, [[[10, 5], [30, 5]]]);
      gm.close();
      mio.close();
    } finally {
      await t.close();
    }
  });

  test('on a 3D scene a line keeps the heights of its floors, for everybody; there is no file until there is a line', async () => {
    const { t, dir } = await open('sketch-3d', undefined);
    const gm = await joinGm(t);
    const mio = await join(t, 'Мио');
    assert.equal(fs.existsSync(path.join(dir, 'sketches')), false);
    const up: SketchPoint[] = [[-5, 5, 0], [-2.5, 5, 1.25], [0, 5, 3]];
    await draw(gm, up);
    await mio.request('sketch:erase', { ids: ['none-such'] });
    assert.deepEqual(holds(mio).map((l) => l.parts), [[up]]);
    gm.close();
    mio.close();
    await t.close();
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'sketches', 'example.json'), 'utf8')).lines[0].points, up);
  });

  test('a flat map has one floor: heights sent to it are left out', async () => {
    const { t } = await open('sketch-flat', OPEN);
    const gm = await joinGm(t);
    await draw(gm, [[1, 1, 2], [3, 1, 2]]);
    await gm.request('sketch:erase', { ids: ['none-such'] });
    assert.deepEqual(holds(gm)[0].parts, [[[1, 1], [3, 1]]]);
    gm.close();
    await t.close();
  });
});
