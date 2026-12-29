// The screen of the table for a television: the GM's link opens it, it sees what the players' characters see together, and
// it asks for nothing. For everybody else nothing changes: a watcher without the link sees in the fog what he saw before.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { MapWall } from '../shared/map2d.ts';
import { defaultSettings } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { FogSeen, FogStatus, RollEvent, Snapshot, TvLink, WallsView } from '../shared/protocol.ts';
import { applyDiff, decodeIds } from '../shared/sight/codec.ts';
import { encodeSight } from '../shared/sight/file.ts';
import { buildSolids } from '../shared/sight/solids.ts';
import { twoRooms } from './fog-testkit.ts';
import { LEGACY, REQUEST_SPEC } from './request-spec.ts';
import { connectClient, GM_COOKIE, makeAbility, makeChar, makeToken, refusal, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';
import type { WallMap } from './walls.ts';

/** Closes what a failed test left open: a server on the line holds the whole run. */
const left = new Set<() => Promise<void>>();
after(async () => {
  for (const close of left) await close();
  removeScratch();
});

const MIO = 'MioMioMioMioMioMioMio0';
const PICTURE = `${'a1'.repeat(10)}.webp`;
const WALLS: MapWall[] = [{ a: [5, 0], b: [5, 5] }];
const FLAT: WallMap = { walls: WALLS, w: 20, h: 5 };

type Kind = 'fog' | 'flat' | 'open';

/**
 * Ilya of one player in the west room, Rin of another behind the wall. A shade beside Rin, a lurker the GM hid beside Ilya.
 */
async function room(o: { kind?: Kind; keyed?: boolean; campaignDir?: string; log?: boolean; pollMs?: number } = {}) {
  const kind = o.kind ?? 'fog';
  const campaignDir = o.campaignDir ?? path.join(scratch('tv'), 'campaign');
  if (o.campaignDir === undefined) {
    writeCampaign(campaignDir, {
      settings: { ...defaultSettings(), ...(kind === 'fog' ? { fog: true } : {}) },
      chars: [
        makeChar('ilya', { kind: 'pc', owner: 'Мио', name: 'Илья', gmNotes: 'zqsecret', notes: 'zqown', abilities: ['blast'] }),
        makeChar('rin', { kind: 'pc', owner: 'Катя', name: 'Рин' }),
        makeChar('shade', { kind: 'npc', name: 'Тень', gmNotes: 'zqsecret' }), makeChar('lurker', { kind: 'npc', name: 'zqsecret' }),
      ],
      abilities: [makeAbility('blast', { name: 'Взрыв', target: { kind: 'point', area: { shape: 'circle', radius: 5 } }, range: null })],
      table: { scene: 'example', tokens: [
        makeToken('t-ilya', 'ilya', { p: [1, 0, 1] }), makeToken('t-rin', 'rin', { p: [9, 0, 1] }), makeToken('t-shade', 'shade', { p: [8, 0, 1] }),
        makeToken('t-lurker', 'lurker', { p: [2, 0, 1], hidden: true }),
      ] },
      files: {
        ...(kind === 'fog' ? { 'sight/example.bin': encodeSight({ mesh: buildSolids([twoRooms(true)]).mesh, origin: [0, 0, 0], frames: [] }) } : {}),
        ...(o.keyed ? { 'players.json': JSON.stringify({ v: 1, players: [{ name: 'Мио', key: MIO }] }) } : {}),
      },
    });
  }
  fs.mkdirSync(path.join(campaignDir, 'assets'), { recursive: true });
  fs.copyFileSync(path.join(import.meta.dirname, '..', 'scenes', 'example-2d', 'map.webp'), path.join(campaignDir, 'assets', PICTURE));
  const t = await startTable({ campaignDir, stateDir: path.join(path.dirname(campaignDir), 'state'), recording: o.log, pollMs: o.pollMs, ...(kind === 'flat' ? { sceneKind: '2d' as const, map: FLAT } : {}) });
  const clients: TestClient[] = [];
  const join = async (auth: object, more?: { cookie?: string }) => {
    const c = await connectClient(t.url, { protocol: PROTOCOL, ...auth }, more);
    clients.push(c);
    return c;
  };
  const gm = await join({ role: 'gm' }, { cookie: GM_COOKIE });
  if (kind === 'fog') while (!(gm.all('fog:status') as Array<[FogStatus]>).some(([s]) => s.geometry)) await sleep(10);
  await t.table.fog.settled();
  const done = async (): Promise<void> => {
    if (!left.delete(done)) return;
    for (const c of clients) c.close();
    await t.close();
  };
  left.add(done);
  return {
    t, gm, join, campaignDir, done,
    /** The GM makes the link, or makes it anew: its key. */
    async link(): Promise<string> {
      const told = gm.next('tv');
      assert.deepEqual(await gm.request('tv:set', { op: { kind: 'new' } }), { ok: true });
      return ((await told)[0] as TvLink).key;
    },
    tv: (key: string) => join({ tv: true, key }),
  };
}
const ids = (s: Snapshot): string[] => s.table.tokens.map((x) => x.id).sort();
/** Everything a page was told, but for the moments of the clock. */
const heard = (c: TestClient): unknown => JSON.parse(JSON.stringify(
  c.events.filter((e) => e.event !== 'roster').map((e) => (e.event === 'snapshot' ? [{ ...(e.args[0] as Snapshot), now: 0 }] : [e.event, ...e.args])),
  (_k, v: unknown) => (v instanceof ArrayBuffer ? [...new Uint8Array(v)] : ArrayBuffer.isView(v) ? [...new Uint8Array(v.buffer, v.byteOffset, v.byteLength)] : v),
));
const explored = (c: TestClient): Uint32Array => {
  let out: Uint32Array = new Uint32Array(0);
  for (const [s] of c.all('fog:seen') as Array<[FogSeen]>) {
    const list = decodeIds(new Uint8Array(s.explored.ids as unknown as ArrayBuffer));
    out = s.explored.whole ? list : applyDiff(out, { added: list, removed: new Uint32Array(0) });
  }
  return out;
};
async function until(ok: () => boolean, what: string): Promise<void> {
  for (let n = 0; n < 800; n++) {
    if (ok()) return;
    await sleep(10);
  }
  assert.fail(`timed out waiting for ${what}`);
}

describe('a watcher without the link', () => {
  for (const kind of ['fog', 'flat', 'open'] as const) {
    test(`is told the same before the GM made the link, after it and while a television is on: ${kind}`, async () => {
      const r = await room({ kind });
      const look = async (auth: object = { name: '' }) => {
        const c = await r.join(auth);
        await sleep(350);
        await c.sync();
        c.close();
        return heard(c);
      };
      try {
        const before = await look();
        assert.deepEqual((before as Array<[Snapshot]>)[0][0].table.tokens.length, kind === 'open' ? 3 : 0, 'in the fog he sees nobody');
        const key = await r.link();
        assert.deepEqual(await look(), before);
        const tv = await r.tv(key);
        await tv.sync();
        assert.equal(tv.snapshot.table.tokens.length, 3);
        assert.deepEqual(await look(), before);
        // the key without the word of a television is no key at all, and that word without a key opens nothing
        assert.deepEqual(await look({ name: '', key }), before);
        assert.equal(await refusal(r.t.url, { protocol: PROTOCOL, tv: true }), 'key');
      } finally {
        await r.done();
      }
    });

    test(`has no eyes: «смотрите сюда» and the GM's camera name him no spot where he sees nothing: ${kind}`, async () => {
      const r = await room({ kind });
      try {
        const mio = await r.join({ name: 'Мио' });
        const watcher = await r.join({ name: '' });
        r.gm.emit('mark', { p: [2, 0, 2], look: true });
        r.gm.emit('look', { position: [2, 10, 10], target: [2, 0, 2] });
        await until(() => mio.all('mark').length === 1 && mio.all('look').length === 1, 'the mark at the player\'s page');
        await watcher.sync();
        assert.deepEqual([watcher.all('mark').length, watcher.all('look').length], kind === 'open' ? [1, 1] : [0, 0]);
      } finally {
        await r.done();
      }
    });
  }
});

describe('what the television sees', () => {
  test('in the fog of war: what any of the characters sees and all that they explored, and nothing of the GM', async () => {
    const r = await room();
    try {
      const [mio, katya] = [await r.join({ name: 'Мио' }), await r.join({ name: 'Катя' })];
      const tv = await r.tv(await r.link());
      assert.deepEqual([ids(mio.snapshot), ids(katya.snapshot), ids(tv.snapshot)], [['t-ilya'], ['t-rin', 't-shade'], ['t-ilya', 't-rin', 't-shade']]);
      assert.deepEqual(tv.snapshot.you, { role: 'spectator', name: '', tv: { sound: false } });
      await until(() => explored(tv).length > 0 && explored(mio).length > 0 && explored(katya).length > 0, 'the cells');
      const both = [...new Set([...explored(mio), ...explored(katya)])].sort((a, b) => a - b);
      assert.deepEqual([...explored(tv)], both);

      // every character as a card, never as a sheet; no ability, no list of the GM's, not a word of his
      assert.deepEqual([...new Set(tv.snapshot.table.chars.map((c) => c.view))], ['card']);
      assert.deepEqual(tv.snapshot.table.abilities, []);
      for (const key of ['players', 'tv', 'knocks', 'playSession', 'encounters', 'party', 'asks', 'asked']) assert.equal(key in tv.snapshot, false, key);
      assert.deepEqual([tv.snapshot.roster, tv.snapshot.link, tv.snapshot.problems, tv.snapshot.journal], [[], null, [], []]);

      // the shade walks out of the sight of Rin: the television loses it too, and learns no more of it than she does
      assert.equal((await r.gm.request('token:move', { id: 't-rin', p: [9, 0, 4], ry: 0, final: true })).ok, true);
      await r.gm.request('char:patch', { id: 'ilya', set: { owner: null } });
      await tv.sync();
      await until(() => JSON.stringify(tv.all('delta').at(-1)).includes('gone'), 'the figurine of nobody going');
      const seen = JSON.stringify(heard(tv));
      for (const secret of ['zqsecret', 'zqown', 't-lurker']) assert.equal(seen.includes(secret), false, secret);
    } finally {
      await r.done();
    }
  });

  test('past the walls of a flat map: the areas and the memory of all, the figurines, a cast one player sees', async () => {
    const r = await room({ kind: 'flat' });
    try {
      const [mio, katya] = [await r.join({ name: 'Мио' }), await r.join({ name: 'Катя' })];
      const tv = await r.tv(await r.link());
      assert.deepEqual([ids(mio.snapshot), ids(tv.snapshot)], [['t-ilya'], ['t-ilya', 't-rin', 't-shade']]);
      const [a, b, all] = [mio, katya, tv].map((c) => c.snapshot.walls as WallsView);
      assert.deepEqual(all.areas, [...a.areas, ...b.areas]);
      const bits = (v: WallsView) => Buffer.from(v.seen.bits, 'base64');
      assert.deepEqual([...bits(all)], [...bits(a)].map((x, i) => x | bits(b)[i]));

      const watcher = await r.join({ name: '' });
      const played = tv.next('cast');
      const cast = await mio.request('cast', { ability: 'blast', caster: 't-ilya', aim: { point: [2, 0, 3] } });
      assert.equal(cast.ok, true);
      assert.equal('gm' in ((await played)[0] as object), false);
      for (const c of [mio, katya, watcher]) await c.sync();
      assert.deepEqual([mio, katya, watcher].map((c) => c.all('cast').length), [1, 0, 0]);
      // a cast of the figurine the GM hid is his alone
      assert.equal((await r.gm.request('cast', { ability: 'blast', caster: 't-lurker', aim: { point: [2, 0, 3] } })).ok, true);
      await tv.sync();
      assert.equal(tv.all('cast').length, 1);
    } finally {
      await r.done();
    }
  });

  test('rolls, pictures, messages and revealed things: what is for everybody, never what is for one', async () => {
    const r = await room({ kind: 'open' });
    try {
      const mio = await r.join({ name: 'Мио' });
      const tv = await r.tv(await r.link());
      const roll = async (c: TestClient, vis: string) => {
        const res = await c.request('roll', { formula: '1d20', label: vis, vis });
        assert.equal(res.ok, true);
        if (res.ok) await c.request('roll:landed', { id: res.id });
      };
      for (const vis of ['me', 'gm', 'all']) await roll(mio, vis);
      await roll(r.gm, 'gm');
      await r.gm.request('picture:show', { asset: PICTURE, title: 'письмо', to: ['Мио'] });
      await r.gm.request('picture:show', { asset: PICTURE, title: 'карта', to: null });
      await r.gm.request('picture:hide', {});
      await r.gm.request('say', { to: 'gm', names: ['Мио'], text: 'шёпот' });
      await r.gm.request('say', { to: 'all', text: 'всем' });
      const thing = (id: string) => ({ id, title: id, level: 'ground', object: { kind: 'box' }, view: { place: 'hall' } });
      r.gm.emit('reveal', thing('door'), true, ['Мио']);
      r.gm.emit('reveal', thing('gate'), true, null);
      r.gm.emit('look', { position: [0, 10, 10], target: [0, 0, 0] });
      await r.gm.sync();
      await until(() => tv.all('look').length === 1, 'the camera of the GM');
      assert.deepEqual((tv.all('roll') as Array<[RollEvent]>).map(([x]) => x.label), ['all']);
      assert.deepEqual(tv.all('picture').map(([p]) => (p as { title: string } | null)?.title ?? null), ['карта', null]);
      assert.deepEqual((tv.all('reveal') as Array<[{ id: string }]>).map(([x]) => x.id), ['gate']);
      assert.deepEqual([tv.all('journal'), tv.all('journal:history'), tv.all('notice'), tv.all('roster')], [[], [], [], []]);
    } finally {
      await r.done();
    }
  });
});

test('it asks for nothing: every request but the clock is refused, and nothing changes', async () => {
  const r = await room({ kind: 'open' });
  try {
    const tv = await r.tv(await r.link());
    for (const event of Object.keys(REQUEST_SPEC) as Array<keyof typeof REQUEST_SPEC>) {
      const res = await tv.request(event, event === 'rename' ? { to: 'Мио', carry: true } : { id: 't-ilya', p: [3, 0, 3], ry: 0, final: true });
      assert.equal(!res.ok && res.code, 'forbidden', event);
    }
    for (const event of Object.keys(LEGACY)) if (event !== 'time') tv.emit(event, { p: [1, 0, 1], camLock: true });
    await tv.sync();
    await r.gm.sync();
    assert.deepEqual([r.gm.all('mark'), r.gm.all('settings'), r.gm.all('token:move')], [[], [], []]);
  } finally {
    await r.done();
  }
});

test('of a fallen foe it is told whether the turn will pass him over, and nobody else is told that it is a question', async () => {
  const r = await room({ kind: 'fog' });
  try {
    const ok = async (event: 'turn:set' | 'token:move' | 'token:patch' | 'campaign:patch', req: unknown) => {
      const res = await r.gm.request(event, req as never);
      assert.equal(res.ok, true, `${event}: ${JSON.stringify(res)}`);
      await r.gm.sync();
      await r.t.table.fog.settled();
      await sleep(60);
    };
    const mio = await r.join({ name: 'Мио' });
    const katya = await r.join({ name: 'Катя' });
    const key = await r.link();
    const tv = await r.tv(key);
    await ok('campaign:patch', { policy: { showWounds: true } });
    await ok('turn:set', { op: { kind: 'queue', on: true } });
    await ok('turn:set', { op: { kind: 'join', tokens: ['t-ilya', 't-shade', 't-rin'] } });
    for (const [token, init] of [['t-ilya', 20], ['t-shade', 15], ['t-rin', 10]] as const) await ok('turn:set', { op: { kind: 'init', token, init } });
    const shade = async () => {
      const page = await r.tv(key);
      page.close();
      return page.snapshot.table.turn?.queue?.list.find((s) => s.token === 't-shade');
    };
    const at = async () => (await r.join({ role: 'gm' }, { cookie: GM_COOKIE })).snapshot.table.turn?.queue?.at;
    // both met him; one of them left and did not see him fall
    await ok('token:move', { id: 't-ilya', p: [9, 0, 3], ry: 0, final: true });
    await ok('token:move', { id: 't-ilya', p: [1, 0, 1], ry: 0, final: true });
    await ok('token:patch', { id: 't-shade', vitals: { hp: 0, hpMax: 10 } });
    assert.deepEqual(await shade(), { token: 't-shade' });
    await ok('turn:set', { op: { kind: 'at', token: 't-ilya' } });
    await ok('turn:set', { op: { kind: 'pass' } });
    assert.equal(await at(), 't-shade', 'the turn stops at him');
    // he comes back and sees it: now everybody knows, and the television hears of it by itself
    await ok('token:move', { id: 't-ilya', p: [9, 0, 3], ry: 0, final: true });
    assert.deepEqual(await shade(), { token: 't-shade', over: true });
    const told = tv.all('delta').map(([d]) => (d as { turn?: Snapshot['table']['turn'] }).turn).filter((x) => x !== undefined).at(-1);
    assert.equal(told?.queue?.list.find((s) => s.token === 't-shade')?.over, true);
    await ok('turn:set', { op: { kind: 'at', token: 't-ilya' } });
    await ok('turn:set', { op: { kind: 'pass' } });
    assert.equal(await at(), 't-rin', 'and passes him over');
    for (const c of [mio, katya]) assert.equal(JSON.stringify(c.events).includes('"over"'), false);
  } finally {
    await r.done();
  }
});

test('a fallen foe is not passed over for it while the turn is with a player who never saw him fall', async () => {
  const r = await room({ kind: 'fog' });
  try {
    const ok = async (event: 'turn:set' | 'token:move' | 'token:patch' | 'campaign:patch', req: unknown) => {
      const res = await r.gm.request(event, req as never);
      assert.equal(res.ok, true, `${event}: ${JSON.stringify(res)}`);
      await r.gm.sync();
      await r.t.table.fog.settled();
      await sleep(60);
    };
    const mio = await r.join({ name: 'Мио' });
    await r.join({ name: 'Катя' });
    const tv = await r.tv(await r.link());
    await ok('campaign:patch', { policy: { showWounds: true } });
    await ok('turn:set', { op: { kind: 'queue', on: true } });
    await ok('turn:set', { op: { kind: 'join', tokens: ['t-ilya', 't-shade', 't-rin'] } });
    for (const [token, init] of [['t-ilya', 20], ['t-shade', 15], ['t-rin', 10]] as const) await ok('turn:set', { op: { kind: 'init', token, init } });
    // he falls before the eyes of Катя; Мио never met him
    await ok('token:patch', { id: 't-shade', vitals: { hp: 0, hpMax: 10 } });
    const shade = () => tv.all('delta').map(([d]) => (d as { turn?: Snapshot['table']['turn'] }).turn).filter((x) => x !== undefined).at(-1)?.queue?.list.find((x) => x.token === 't-shade');
    const at = async () => (await r.join({ role: 'gm' }, { cookie: GM_COOKIE })).snapshot.table.turn?.queue?.at;
    await ok('turn:set', { op: { kind: 'at', token: 't-rin' } });
    assert.deepEqual(shade(), { token: 't-shade', over: true }, 'the turn of one who saw it');
    await ok('turn:set', { op: { kind: 'at', token: 't-ilya' } });
    assert.deepEqual(shade(), { token: 't-shade' });
    const turn = mio.snapshot.table.turn?.round ?? 1;
    const done = await mio.request('turn:set', { op: { kind: 'done', round: turn, at: 't-ilya' } });
    assert.equal(done.ok, true, JSON.stringify(done));
    assert.equal(await at(), 't-shade', 'the turn he ends himself stops at the fallen one');
  } finally {
    await r.done();
  }
});

describe('the link', () => {
  test('a new one and a link switched off throw the screen out at once; the sound is the GM\u2019s word', async () => {
    const r = await room({ kind: 'open' });
    try {
      assert.equal(r.gm.snapshot.tv, undefined);
      assert.equal((await r.gm.request('tv:set', { op: { kind: 'sound', on: true } })).ok, false, 'no link, no sound');
      const old = await r.link();
      const tv = await r.tv(old);
      await until(() => (r.gm.all('tv').at(-1) as [TvLink])[0].screens === 1, 'the count of the screens');
      const told = tv.next('tv:sound');
      assert.equal((await r.gm.request('tv:set', { op: { kind: 'sound', on: true } })).ok, true);
      assert.deepEqual(await told, [true]);

      const gone = tv.dropped();
      const key = await r.link();
      assert.notEqual(key, old);
      await gone;
      assert.deepEqual(tv.all('bye'), [['tv']]);
      const old2 = { protocol: PROTOCOL, tv: true, key: old };
      assert.equal(await refusal(r.t.url, old2), 'key');
      const next = await r.tv(key);
      assert.deepEqual(next.snapshot.you.tv, { sound: true }, 'the sound stays with a new link');

      const off = next.dropped();
      const mio = await r.join({ name: 'Мио' });
      assert.equal((await r.gm.request('tv:set', { op: { kind: 'off' } })).ok, true);
      await off;
      assert.equal(await refusal(r.t.url, { protocol: PROTOCOL, tv: true, key }), 'key');
      assert.equal(r.gm.all('tv').at(-1)?.[0], null);
      await mio.sync();
      assert.equal(mio.socket.connected, true, 'a player stays');
      assert.equal(JSON.stringify(mio.events).includes(key), false);
      assert.equal((await mio.request('tv:set', { op: { kind: 'new' } })).ok, false, 'it is the GM\u2019s alone');
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(r.campaignDir, 'players.json'), 'utf8')), { v: 1, players: [] });
    } finally {
      await r.done();
    }
  });

  test('it opens a table of personal links too, and does not close one of typed names; the map is given to it', async () => {
    for (const keyed of [true, false]) {
      const r = await room({ kind: 'open', keyed });
      try {
        const key = await r.link();
        const tv = await r.tv(key);
        assert.deepEqual(tv.snapshot.you, { role: 'spectator', name: '', tv: { sound: false } });
        const mio = await r.join(keyed ? { key: MIO } : { name: 'Мио' });
        assert.equal(mio.snapshot.you.name, 'Мио');
        assert.equal(r.t.table.admits({ key }), true);
        // another player on the roster, and the first one taken off: the television stays
        await r.gm.request('players:set', { op: { kind: 'add', name: 'Катя' } });
        await tv.sync();
        assert.equal(tv.socket.connected, true);
        assert.equal(await refusal(r.t.url, { protocol: PROTOCOL, tv: true, key: MIO }), 'key', 'the key of a player is no television\u2019s');
        await r.gm.request('tv:set', { op: { kind: 'off' } });
        assert.equal(r.t.table.admits({ key }), false);
      } finally {
        await r.done();
      }
    }
  });

  test('the key is in no log, no journal and no line of the chronicle, and outlives the server', async () => {
    const r = await room({ kind: 'open', log: true });
    const key = await r.link();
    await r.gm.request('journal:service', { on: true });
    const tv = await r.tv(key);
    await tv.sync();
    await r.gm.sync();
    assert.equal(JSON.stringify(r.gm.events.filter((e) => e.event.startsWith('journal'))).includes(key), false);
    await r.done();
    assert.equal(r.t.log.join('\n').includes(key), false);
    const files = fs.readdirSync(r.campaignDir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
    assert.deepEqual(files.filter((f) => fs.readFileSync(f).includes(key)).map((f) => path.basename(f)), ['players.json']);

    const again = await room({ kind: 'open', campaignDir: r.campaignDir });
    try {
      assert.equal((await again.tv(key)).snapshot.table.tokens.length, 3);
    } finally {
      await again.done();
    }
  });
});

describe('the entrance at /tv', () => {
  type Asked = ReturnType<Awaited<ReturnType<typeof room>>['t']['table']['tvAsk']>;
  const asker = (r: Awaited<ReturnType<typeof room>>) => (body: unknown, headers: Record<string, string> = {}, remoteAddress = '192.168.1.7'): Asked =>
    r.t.table.tvAsk({ headers: { host: 'table.local', ...headers }, socket: { remoteAddress } } as never, body);
  const code = (a: Asked): string => (a?.body as { code: string }).code;
  const secret = (a: Asked): string => (a?.body as { secret: string }).secret;
  const tvOf = (file: string): string | undefined => (JSON.parse(fs.readFileSync(file, 'utf8')) as { tv?: { key: string } }).tv?.key;

  test('the GM types the code: the page gets the link, made now when there was none, and it opens the screen', async () => {
    const r = await room({ kind: 'open' });
    try {
      const ask = asker(r);
      const file = path.join(r.campaignDir, 'players.json');
      const page = ask({});
      const other = ask({}, {}, '192.168.1.8');
      // a code typed wrong makes no link and tells why
      const wrong = await r.gm.request('tv:connect', { code: code(page) === '0000' ? '9999' : '0000' });
      assert.deepEqual([wrong.ok, !wrong.ok && wrong.code, !wrong.ok && typeof wrong.msg], [false, 'not-found', 'string']);
      assert.equal(fs.existsSync(file) && tvOf(file) !== undefined, false);
      assert.deepEqual(await r.gm.request('tv:connect', { code: code(page) }), { ok: true });
      const key = (ask({ secret: secret(page) })?.body as { key: string }).key;
      assert.equal(tvOf(file), key, 'the key is on the disk before the page has it');
      const tv = await r.tv(key);
      assert.deepEqual(tv.snapshot.you, { role: 'spectator', name: '', tv: { sound: false } });
      // the second television gets the same link, and the first one stays
      assert.deepEqual(await r.gm.request('tv:connect', { code: code(other) }), { ok: true });
      assert.deepEqual(ask({ secret: secret(other) }, {}, '192.168.1.8')?.body, { key });
      await tv.sync();
      assert.equal(tv.socket.connected, true);
      assert.equal(r.t.log.join('\n').includes(key), false);
      assert.equal((await r.gm.request('tv:connect', { code: code(page) })).ok, false, 'a code works once');
    } finally {
      await r.done();
    }
  });

  test('a link that did not reach the file is not left at the table: the refusal is true, and the same code works later', async () => {
    const r = await room({ kind: 'open', pollMs: 1000 });
    try {
      const ask = asker(r);
      const file = path.join(r.campaignDir, 'players.json');
      await r.link();
      assert.equal((await r.gm.request('tv:set', { op: { kind: 'off' } })).ok, true);
      const page = ask({});
      // the file is changed by hand and not read yet: the write leaves it alone
      fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8')}\n`);
      const res = await r.gm.request('tv:connect', { code: code(page) });
      assert.equal(!res.ok && res.code, 'conflict', JSON.stringify(res));
      await r.gm.sync();
      assert.equal(r.gm.all('tv').at(-1)?.[0], null, 'no link is told of');
      assert.deepEqual(ask({ secret: secret(page) })?.body, { code: code(page) });
      let again = res;
      for (let i = 0; i < 200 && !again.ok; i++) {
        await sleep(100);
        ask({ secret: secret(page) });
        again = await r.gm.request('tv:connect', { code: code(page) });
      }
      assert.deepEqual(again, { ok: true });
      assert.equal(tvOf(file), (ask({ secret: secret(page) })?.body as { key: string }).key);
    } finally {
      await r.done();
    }
  });

  test('nobody but the GM connects a television, and nothing of the waiting pages is told to the table', async () => {
    const r = await room({ kind: 'open' });
    try {
      const ask = asker(r);
      const mio = await r.join({ name: 'Мио' });
      const page = ask({});
      const res = await mio.request('tv:connect', { code: code(page) });
      assert.equal(!res.ok && res.code, 'forbidden');
      for (const bad of [{}, { code: 7 }, { code: '12' }, { code: '12345' }, { code: ' 123' }, { code: '١٢٣٤' }, { code: code(page), all: true }]) {
        const said = await r.gm.request('tv:connect', bad as never);
        assert.equal(!said.ok && said.code, 'bad-input', JSON.stringify(bad));
      }
      assert.deepEqual(ask({ secret: secret(page) })?.body, { code: code(page) });
      for (const c of [mio, r.gm]) assert.equal(JSON.stringify(c.events).includes(secret(page)), false);
      assert.equal(r.t.log.join('\n').includes(secret(page)), false);
    } finally {
      await r.done();
    }
  });

  test('a page of another site gets no code; who comes through the tunnel is told by the address before it', async () => {
    const r = await room({ kind: 'open' });
    try {
      const ask = asker(r);
      assert.equal(ask({}, { origin: 'https://elsewhere.example' }), null);
      assert.equal(ask({}, { origin: 'null' }), null);
      assert.equal(ask({}, { origin: 'http://table.local' })?.code, 200);
      for (let i = 0; i < 3; i++) assert.equal(ask({}, { 'x-forwarded-for': '203.0.113.5' }, '127.0.0.1')?.code, 200);
      assert.equal(ask({}, { 'x-forwarded-for': '203.0.113.5' }, '127.0.0.1')?.code, 429);
      assert.equal(ask({}, { 'x-forwarded-for': '203.0.113.6' }, '127.0.0.1')?.code, 200);
      // whoever holds more than his share gives a place up, twice; then each has one
      for (const n of [7, 8]) assert.equal(ask({}, { 'x-forwarded-for': `203.0.113.${n}` }, '127.0.0.1')?.code, 200);
      assert.equal(ask({}, { 'x-forwarded-for': '203.0.113.9' }, '127.0.0.1')?.code, 429, 'the places of those outside are taken');
      assert.equal(ask({})?.code, 200, 'the room\u2019s are not');
    } finally {
      await r.done();
    }
  });

  test('a link made anew right after the code gives the page nothing; the table started again knows none of the pages', async () => {
    const r = await room({ kind: 'open' });
    try {
      const ask = asker(r);
      const page = ask({});
      assert.equal((await r.gm.request('tv:connect', { code: code(page) })).ok, true);
      const key = await r.link();
      assert.deepEqual(ask({ secret: secret(page) }), { code: 410, body: { error: 'gone' } });
      const waits = ask({});
      await r.done();
      const again = await room({ campaignDir: r.campaignDir, kind: 'open' });
      const asked = asker(again);
      assert.equal(asked({ secret: secret(waits) })?.code, 410);
      assert.equal((await again.gm.request('tv:connect', { code: code(waits) })).ok, false);
      assert.equal((await again.gm.request('tv:connect', { code: code(asked({})) })).ok, true);
      assert.equal(tvOf(path.join(r.campaignDir, 'players.json')), key, 'the link is as it was');
      await again.done();
    } finally {
      await r.done();
    }
  });
});
