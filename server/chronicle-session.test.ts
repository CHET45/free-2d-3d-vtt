import { PROTOCOL } from '../shared/protocol.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import type { Character, Token } from '../shared/model.ts';
import type { Requests } from '../shared/protocol.ts';
import { printTable } from '../shared/stable-json.ts';
import { readChronicleFile } from './chronicle.ts';
import type { ChronicleLine } from './chronicle.ts';
import {
  connectClient, fakeClock, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign,
} from './testkit.ts';
import type { FakeClock, TestClient, TestTable } from './testkit.ts';

after(removeScratch);

const pack = { hp: 9, hpMax: 9, hpTemp: 0, counters: [] };

function chars(): Character[] {
  return [
    makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['spark'] }),
    makeChar('curse', { kind: 'npc', unique: false, name: 'Проклятие', vitals: pack }),
    makeChar('guard', { kind: 'npc', unique: true, name: 'Страж' }),
  ];
}

function tokens(): Token[] {
  return [
    makeToken('t-rin', 'rin', { p: [0, 0, 0] }),
    makeToken('t-c1', 'curse', { p: [-4, 0, 0], label: 'Проклятие 1', vitals: pack }),
    makeToken('t-c2', 'curse', { p: [-4, 0, 2], label: 'Проклятие 2', vitals: pack }),
    makeToken('t-guard', 'guard', { p: [6, 0, 0], hidden: true }),
  ];
}

interface Room { t: TestTable; dir: string; clock: FakeClock; clients: TestClient[] }

async function room(): Promise<Room> {
  const root = scratch('chronicle-session');
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, {
    chars: chars(), abilities: [makeAbility('spark')], files: { 'tables/example.json': printTable({ scene: 'example', tokens: tokens() }) },
  });
  const clock = fakeClock();
  const t = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), clock: clock.now, recording: true });
  return { t, dir, clock, clients: [] };
}

async function join(r: Room, who: 'gm' | string): Promise<TestClient> {
  const c = who === 'gm'
    ? await connectClient(r.t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE })
    : await connectClient(r.t.url, { role: 'player', name: who, protocol: PROTOCOL });
  r.clients.push(c);
  return c;
}

async function ok<E extends keyof Requests>(r: Room, c: TestClient, event: E, req: unknown): Promise<Requests[E]['res']> {
  r.clock.advance(2_000);
  const ack = await c.request(event, req);
  assert.ok(ack.ok, `${event} ${JSON.stringify(req)}: ${JSON.stringify(ack)}`);
  return ack as unknown as Requests[E]['res'];
}

/** Closes everything and reads every file of the chronicle, in order. */
async function finish(r: Room): Promise<ChronicleLine[]> {
  for (const c of r.clients) c.close();
  await r.t.close();
  const dir = path.join(r.dir, 'chronicle');
  return fs.readdirSync(dir).sort().flatMap((f) => readChronicleFile(path.join(dir, f)).lines);
}


const PLACES = { places: [{ name: 'Колодец', p: [0, 0, 0] }, { name: 'Камин', p: [10, 0, 0] }, { name: 'Тайник', p: [6, 0, 6] }] };

describe('the chronicle of a session', () => {
  test('moves, a cast, a sheet, a fight, figurines, a mark and switches make the expected lines; players get none of it', async () => {
    const r = await room();
    const gm = await join(r, 'gm');
    const mio = await join(r, 'Мио');
    await ok(r, gm, 'chronicle:places', PLACES);

    // a drag of three frames is one line, from where the drag began; a hand gives no round numbers
    for (const p of [[1.0413, 0, 0.0271], [2.4387, 0, 0.0138]]) mio.emit('token:move', { id: 't-rin', p, final: false });
    await mio.sync();
    await ok(r, mio, 'token:move', { id: 't-rin', p: [3.1, 0, 0], final: true });
    // a turn on the spot is no line
    await ok(r, mio, 'token:move', { id: 't-rin', p: [3.1, 0, 0], ry: 1, final: true });

    await ok(r, mio, 'cast', { ability: 'spark', caster: 't-rin', aim: { token: 't-c1', targets: [] } });
    // the GM's dry preview is no event of the session
    await ok(r, gm, 'cast', { ability: 'spark', caster: 't-c2', aim: { token: 't-rin', targets: [] }, dry: true });
    await ok(r, gm, 'token:patch', { id: 't-c1', vitals: { hp: 4 } });
    await ok(r, mio, 'char:patch', { id: 'rin', set: { counters: [{ op: 'add', name: 'ПЭ', cur: 3, max: 4 }] } });

    await ok(r, gm, 'turn:set', { op: { kind: 'next' } });
    await ok(r, gm, 'turn:set', { op: { kind: 'next' } });
    await ok(r, gm, 'token:add', { char: 'curse', at: [[10, 0, 1]] });
    await ok(r, gm, 'token:remove', { ids: ['t-c2'] });
    await ok(r, gm, 'turn:set', { op: { kind: 'back' } });
    gm.emit('mark', { p: [6, 0, 6.5], look: false });
    gm.emit('settings', { camLock: true });
    await gm.sync();
    await mio.sync();

    for (const c of [mio]) {
      const text = JSON.stringify(c.events);
      assert.ok(!text.includes('Тайник') && !text.includes('chronicle'), 'nothing of the chronicle reaches a player');
    }
    const lines = await finish(r);

    const kinds = lines.map((l) => l.kind).filter((k) => k !== 'connect' && k !== 'disconnect');
    assert.deepEqual(kinds, [
      'session',
      'snapshot',
      'token:move',
      'cast',
      'vitals',
      'vitals',
      'turn:round',
      'turn:round',
      'token:add',
      'token:remove',
      'turn:round',
      'mark',
      'switch',
      'end',
    ]);

    const by = (kind: string) => lines.filter((l) => l.kind === kind) as unknown as Array<Record<string, unknown>>;
    assert.deepEqual(by('token:move')[0], {
      ...by('token:move')[0], who: 'player', player: 'Мио', token: 't-rin', name: 'Рин', from: [0, 0, 0], to: [3.1, 0, 0], place: 'Колодец, 3,1 м',
    });
    const cast = by('cast')[0];
    assert.equal(cast.title, makeAbility('spark').name);
    assert.equal(cast.ability, 'spark');
    assert.deepEqual(cast.caster, { token: 't-rin', name: 'Рин', p: [3.1, 0, 0], place: 'Колодец, 3,1 м' });
    assert.deepEqual(cast.targets, [{ token: 't-c1', name: 'Проклятие 1' }]);
    assert.equal(cast.who, 'player');
    const [hp, counter] = by('vitals');
    assert.deepEqual([hp.who, hp.token, hp.name, hp.changes], ['gm', 't-c1', 'Проклятие 1', [{ field: 'hp', from: 9, to: 4 }]]);
    assert.equal(counter.char, 'rin');
    assert.deepEqual((counter.changes as Array<Record<string, unknown>>).map((c) => [c.field, c.name, c.cur, c.max]), [['counter:add', 'ПЭ', 3, 4]]);
    assert.deepEqual(by('turn:round').map((l) => [l.round, l.who]), [[2, 'gm'], [3, 'gm'], [2, 'gm']]);
    assert.equal(by('token:add')[0].place, 'Камин, 1,0 м');
    assert.equal(by('token:add')[0].name, 'Проклятие 3');
    assert.deepEqual(by('token:remove')[0].p, [-4, 0, 2]);
    assert.deepEqual(by('switch')[0].changes, [{ key: 'camLock', from: false, to: true }]);
    assert.equal(by('mark')[0].place, 'Тайник, 0,5 м');
    assert.deepEqual(lines.filter((l) => l.kind === 'connect').map((l) => [l.who, l.player]), [['gm', undefined], ['player', 'Мио']]);
    lines.forEach((l, i) => assert.equal(l.n, i + 1, 'numbered without a gap'));
  });

  test('a drag cut short by a dropped page ends where the figurine stands; the next move starts there', async () => {
    const r = await room();
    const gm = await join(r, 'gm');
    const mio = await join(r, 'Мио');
    for (const p of [[1, 0, 0], [2, 0, 0]]) mio.emit('token:move', { id: 't-rin', p, final: false });
    await mio.sync();
    const gone = gm.next('roster');
    mio.close();
    await gone;
    await ok(r, gm, 'token:move', { id: 't-rin', p: [5, 0, 0], final: true });
    const moves = (await finish(r)).filter((l) => l.kind === 'token:move') as unknown as Array<Record<string, unknown>>;
    assert.deepEqual(moves.map((l) => [l.who, l.from, l.to]), [['player', [0, 0, 0], [2, 0, 0]], ['gm', [2, 0, 0], [5, 0, 0]]]);
  });

  test('a refused final move of a figurine another screen drags leaves that drag alone', async () => {
    const r = await room();
    const gm = await join(r, 'gm');
    const katya = await join(r, 'Катя');
    for (const p of [[1, 0, 0], [2, 0, 0]]) gm.emit('token:move', { id: 't-rin', p, final: false });
    await gm.sync();
    const refused = await katya.request('token:move', { id: 't-rin', p: [9, 0, 0], final: true });
    assert.equal(refused.ok, false);
    await ok(r, gm, 'token:move', { id: 't-rin', p: [5, 0, 0], final: true });
    const moves = (await finish(r)).filter((l) => l.kind === 'token:move') as unknown as Array<Record<string, unknown>>;
    assert.deepEqual(moves.map((l) => [l.who, l.from, l.to]), [['gm', [0, 0, 0], [5, 0, 0]]]);
  });

  test('a rename is written under the old name, and the characters it carried with it', async () => {
    const r = await room();
    const mio = await join(r, 'Мио');
    await ok(r, mio, 'rename', { to: 'Мия', carry: true });
    await ok(r, mio, 'token:move', { id: 't-rin', p: [1, 0, 0], final: true });
    const lines = (await finish(r)).filter((l) => !['connect', 'disconnect', 'session', 'snapshot', 'end'].includes(l.kind));
    assert.deepEqual(lines.map((l) => [l.kind, l.player]), [['rename', 'Мио'], ['char:owner', 'Мио'], ['token:move', 'Мия']]);
    assert.deepEqual((lines[0] as unknown as { carried: number }).carried, 1);
  });

  test('a chronicle that fails costs its lines and nothing else: a patch and a cast answer ok and reach every screen', async () => {
    const root = scratch('chronicle-session');
    const dir = path.join(root, 'campaign');
    writeCampaign(dir, {
      chars: chars(), abilities: [makeAbility('spark')], files: { 'tables/example.json': printTable({ scene: 'example', tokens: tokens() }) },
    });
    const clock = fakeClock();
    const t = await startTable({
      campaignDir: dir, stateDir: path.join(root, 'state'), clock: clock.now, recording: true,
      probe: { chronicle: () => { throw new Error('the chronicle broke'); } },
    });
    const r: Room = { t, dir, clock, clients: [] };
    let lines: ChronicleLine[] = [];
    try {
      const gm = await join(r, 'gm');
      const mio = await join(r, 'Мио');
      const deltas = gm.all('delta').length;
      await ok(r, gm, 'token:patch', { id: 't-c1', vitals: { hp: 4 } });
      await gm.sync();
      assert.ok(gm.all('delta').length > deltas, 'the patch was fanned out');
      const cast = mio.next('cast');
      const ack = await ok(r, mio, 'cast', { ability: 'spark', caster: 't-rin', aim: { token: 't-c1', targets: [] } });
      assert.equal(((await cast)[0] as { id: string }).id, ack.id, 'the cast plays on the screens');
      await ok(r, mio, 'token:move', { id: 't-rin', p: [2, 0, 0], final: true });
      assert.equal(t.log.filter((l) => l.startsWith('Летопись: сбой')).length, 1, 'told once');
      assert.equal(gm.all('notice').length, 0, 'the GM gets no error notice');
    } finally {
      lines = await finish(r);
    }
    assert.deepEqual(lines.filter((l) => !['connect', 'disconnect', 'session', 'snapshot', 'end'].includes(l.kind)), [], 'no line of what failed');
  });

  test('only the GM may send the places', async () => {
    const r = await room();
    const mio = await join(r, 'Мио');
    r.clock.advance(2_000);
    const ack = await mio.request('chronicle:places', PLACES);
    assert.deepEqual(ack, { ok: false, code: 'forbidden' });
    const lines = await finish(r);
    assert.ok(!JSON.stringify(lines).includes('Колодец'));
  });

  test('reveals, traps, hiding all and scene actions are written; the console names the file', async () => {
    const r = await room();
    const gm = await join(r, 'gm');
    const reveal = { id: 'stash', title: 'Тайник за камнем', level: 'ground', object: { metadata: {} }, view: { place: 'fireplace' } };
    gm.emit('reveal', reveal, true, ['Мио']);
    gm.emit('prop', { id: 'grate', title: 'Решётка', level: 'ground', height: 2, object: { metadata: {} }, keys: [[1, 0], [2, 1]] });
    gm.emit('anim', 'door');
    gm.emit('hide', 'stash');
    gm.emit('hideAll');
    await gm.sync();
    assert.ok(r.t.table.report().some((l) => /^Летопись: chronicle\/\d{4}-\d\d-\d\d-1\.jsonl$/.test(l)));
    const lines = await finish(r);
    const kinds = lines.map((l) => l.kind).filter((k) => !['connect', 'disconnect', 'session', 'snapshot', 'end'].includes(k));
    assert.deepEqual(kinds, ['reveal', 'trap', 'anim', 'hide', 'hide:all']);
    const shown = lines.find((l) => l.kind === 'reveal') as unknown as { title: string; to: string[] };
    assert.deepEqual([shown.title, shown.to], ['Тайник за камнем', ['Мио']]);
  });
});
