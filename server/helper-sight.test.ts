// Whom a step of the GM's helper stops at when his page does not show everybody: under the fog of war of a 3D scene and past
// the walls of a flat map nobody loses a turn whom some player sees or whose character it is; those the GM alone knows of are
// passed over. What the helper must not learn is looked for in all his page ever got.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { defaultSettings } from '../shared/model.ts';
import type { Vec3 } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Delta, FogStatus, JournalEntry, TurnOp } from '../shared/protocol.ts';
import { encodeSight } from '../shared/sight/file.ts';
import { buildSolids } from '../shared/sight/solids.ts';
import { printPlayers } from '../shared/stable-json.ts';
import { newPlayerKey } from '../shared/validate.ts';
import type { TurnView } from '../shared/view.ts';
import { twoRooms } from './fog-testkit.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient } from './testkit.ts';
import type { WallMap } from './walls.ts';

after(removeScratch);

const KEYS = { Мио: newPlayerKey(), Катя: newPlayerKey() };
/** Two rooms with a wall between, and a closet in a corner of the second that nobody looks into. */
const MAP: WallMap = { walls: [{ a: [10, 0], b: [10, 10] }, { a: [16, 6], b: [20, 6] }, { a: [16, 6], b: [16, 10] }], w: 20, h: 10 };
const PLACES: Record<'fog' | 'walls', Record<'ilya' | 'lurker' | 'guard' | 'rin', Vec3>> = {
  fog: { ilya: [1, 0, 1], lurker: [8, 0, 4], guard: [6, 0, 4.5], rin: [9, 0, 1] },
  walls: { ilya: [5, 0, 5], lurker: [16, 0, 5], guard: [15, 0, 5], rin: [15, 0, 1] },
};

function turnOf(c: TestClient): TurnView {
  let turn = c.snapshot.table.turn!;
  for (const [d] of c.all('delta') as Array<[Delta]>) if (d.turn) turn = d.turn;
  return turn;
}
/** «2/ilya ?»: the round, whom the page marks, and «?» while it says that one goes whom it does not show. */
const goes = (c: TestClient): string => {
  const { round, queue } = turnOf(c);
  return `${round}/${queue?.at?.slice(2) ?? '-'}${queue?.unseen ? ' ?' : ''}`;
};
const strip = (c: TestClient) => turnOf(c).queue!.list.map((s) => `${s.token.slice(2)}${s.known ? ' (known)' : ''}`);
const line = (gm: TestClient) => (gm.all('journal') as Array<[JournalEntry]>).flatMap(([e]) => (e.kind === 'service' ? [e.text] : [])).at(-1);

/** Mio helps, Katya's page is not open: Ilya of his in the one room; the guard and Rin of hers in the other, and one the GM hid. Ilya goes. */
async function fight(where: 'fog' | 'walls', o: { guard?: Vec3; wounds?: true } = {}) {
  const campaignDir = path.join(scratch(`helper-${where}`), 'campaign');
  const at = { ...PLACES[where], ...(o.guard ? { guard: o.guard } : {}) };
  writeCampaign(campaignDir, {
    settings: { ...defaultSettings(), ...(where === 'fog' ? { fog: true } : {}), policy: { ...defaultSettings().policy, showWounds: o.wounds === true } },
    chars: [
      makeChar('ilya', { kind: 'pc', owner: 'Мио', name: 'Илья' }), makeChar('rin', { kind: 'pc', owner: 'Катя', name: 'Рин' }),
      makeChar('guard', { kind: 'npc', name: 'Страж' }), makeChar('lurker', { kind: 'npc', name: 'Засада' }),
    ],
    table: { scene: 'example', tokens: (['ilya', 'lurker', 'guard', 'rin'] as const).map((id) => makeToken(`t-${id}`, id, { p: at[id], ...(id === 'lurker' ? { hidden: true } : {}) })) },
    files: {
      ...(where === 'fog' ? { 'sight/example.bin': encodeSight({ mesh: buildSolids([twoRooms()]).mesh, origin: [0, 0, 0], frames: [] }) } : {}),
      'players.json': printPlayers({ players: [{ name: 'Мио', key: KEYS.Мио, helps: ['turns'] }, { name: 'Катя', key: KEYS.Катя }] }),
    },
  });
  const t = await startTable({ campaignDir, chronicle: false, ...(where === 'walls' ? { sceneKind: '2d' as const, map: MAP } : {}) });
  const clients: TestClient[] = [];
  const keep = async (c: Promise<TestClient>) => { clients.push(await c); return c; };
  const player = (name: 'Мио' | 'Катя') => keep(connectClient(t.url, { role: 'player', name: '', key: KEYS[name], protocol: PROTOCOL }));
  const gm = await keep(connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE }));
  if (where === 'fog') while (!(gm.all('fog:status') as Array<[FogStatus]>).some(([s]) => s.geometry)) await wait(10);
  const ok = async (c: TestClient, event: Parameters<TestClient['request']>[0], req: unknown) => {
    const r = await c.request(event, req);
    assert.equal(r.ok, true, `${event}: ${JSON.stringify(r)}`);
    for (const x of clients) await x.sync();
  };
  const turn = (c: TestClient, op: TurnOp) => ok(c, 'turn:set', { op });
  await turn(gm, { kind: 'queue', on: true });
  await turn(gm, { kind: 'join', tokens: ['t-ilya', 't-lurker', 't-guard', 't-rin'] });
  for (const [token, init] of [['t-ilya', 20], ['t-lurker', 17], ['t-guard', 15], ['t-rin', 10]] as const) await turn(gm, { kind: 'init', token, init });
  await turn(gm, { kind: 'at', token: 't-ilya' });
  const mio = await player('Мио');
  return {
    gm, mio, player, turn,
    /** «Следующий ход» of his page, as it stands there. */
    press: () => {
      const { round, queue } = turnOf(mio);
      return turn(mio, { kind: 'pass', round, at: queue!.at, ...(queue!.unseen ? { unseen: true as const } : {}) });
    },
    /** The guard falls. */
    fell: () => ok(gm, 'token:patch', { id: 't-guard', vitals: { hp: 0, hpMax: 10 } }),
    go: (id: string, p: Vec3) => ok(gm, 'token:move', { id: `t-${id}`, p, ry: 0, final: true }),
    async done() {
      for (const c of clients) c.close();
      await t.close();
    },
  };
}

describe('the helper’s step where he does not see everybody', () => {
  for (const where of ['fog', 'walls'] as const) {
    test(`${where}: it stops at another player’s character and at an enemy she sees, and tells him that alone`, async () => {
      const f = await fight(where);
      try {
        const { gm, mio } = f;
        assert.deepEqual([goes(mio), strip(mio)], ['1/ilya', ['ilya']]);
        await f.press();
        assert.deepEqual([goes(gm), goes(mio)], ['1/guard', '1/ilya ?']);
        assert.equal(line(gm), 'Мио: следующий ход: Страж; пропущены невидимые игрокам: Засада');
        // a press of a second page that still shows his own turn
        await f.turn(mio, { kind: 'pass', round: 1, at: 't-ilya' });
        assert.equal(goes(gm), '1/guard');
        await f.press();
        assert.deepEqual([goes(gm), goes(mio)], ['1/rin', '1/ilya ?']);
        await f.press();
        assert.deepEqual([goes(gm), goes(mio)], ['2/ilya', '2/ilya']);
        assert.equal(line(gm), 'Мио: раунд 2, следующий ход: Илья');
        await f.turn(mio, { kind: 'back' });
        assert.deepEqual([goes(gm), goes(mio)], ['1/rin', '1/ilya ?']);
        assert.equal(line(gm), 'Мио: раунд 1, предыдущий ход: Рин');
        // the GM gives the turn to the one he hid, who stands above: the helper's page stays as it was, and goes on from there
        const heard = mio.all('delta').length;
        await f.turn(gm, { kind: 'at', token: 't-lurker' });
        assert.deepEqual([goes(gm), goes(mio), mio.all('delta').length], ['1/lurker', '1/ilya ?', heard]);
        await f.press();
        assert.deepEqual([goes(gm), goes(mio)], ['2/ilya', '2/ilya']);
        await f.turn(mio, { kind: 'back' });
        assert.deepEqual([goes(gm), goes(mio)], ['1/rin', '1/ilya ?'], 'back to the one he passed the turn from');
        await f.turn(gm, { kind: 'at', token: 't-guard' });
        assert.doesNotMatch(JSON.stringify([mio.snapshot, mio.events]), /guard|Страж|lurker|Засада|t-rin/);
        const katya = await f.player('Катя');
        assert.deepEqual([goes(katya), strip(katya)], ['1/guard', ['guard', 'rin']], 'a player who does not help is told nothing more');
        await f.turn(gm, { kind: 'at', token: 't-ilya' });
        assert.equal(goes(katya), '1/guard', 'given by hand to one she does not see: her page stays as it was');
      } finally {
        await f.done();
      }
    });
  }

  test('one out of everybody’s sight whom a player remembers keeps its turn; one the helper remembers is marked on his page', async () => {
    const f = await fight('walls');
    try {
      const { gm, mio } = f;
      const katya = await f.player('Катя');
      await f.go('guard', [18, 0, 8]);
      assert.deepEqual(strip(katya), ['guard (known)', 'rin']);
      await f.press();
      assert.deepEqual([goes(gm), goes(mio)], ['1/guard', '1/ilya ?']);
      await f.go('guard', [5, 0, 3]);
      assert.deepEqual([goes(mio), strip(mio)], ['1/guard', ['ilya', 'guard']]);
      await f.go('guard', [18, 0, 8]);
      assert.deepEqual([goes(mio), strip(mio)], ['1/guard', ['ilya', 'guard (known)']]);
      await f.press();
      assert.deepEqual([goes(gm), goes(mio)], ['1/rin', '1/guard ?']);
    } finally {
      await f.done();
    }
  });

  test('one who fell is passed over where every player who knows of him knows it, and nowhere else: the step tells of no fall', async () => {
    const CLOSET: Vec3 = [18, 0, 8];
    /** The presses of the helper round the order, as the GM's page and his own show them. */
    const round = async (f: Awaited<ReturnType<typeof fight>>) => {
      const out: string[] = [];
      for (let i = 0; i < 3; i++) {
        await f.press();
        out.push(`${goes(f.gm)} | ${goes(f.mio)}`);
      }
      return out;
    };
    const AT_GUARD = ['1/guard | 1/ilya ?', '1/rin | 1/ilya ?', '2/ilya | 2/ilya'];
    const PAST_HIM = ['1/rin | 1/ilya ?', '2/ilya | 2/ilya', '2/rin | 2/ilya ?'];
    const cases = [
      // the helper does not see him: that he fell, and that Рин sees it, is no news for him
      { what: 'Рин sees him fallen, the wounds open', wounds: true, fell: true, order: AT_GUARD },
      { what: 'Рин sees him, the wounds kept back', fell: true, order: AT_GUARD },
      { what: 'Рин remembers him alive', wounds: true, away: true, fell: true, order: AT_GUARD },
      { what: 'nobody ever saw him, fallen', guard: CLOSET, wounds: true, fell: true, order: PAST_HIM },
      { what: 'nobody ever saw him, alive', guard: CLOSET, wounds: true, order: PAST_HIM },
    ] as const;
    for (const c of cases) {
      const f = await fight('walls', { ...('guard' in c ? { guard: c.guard } : {}), ...('wounds' in c ? { wounds: true } : {}) });
      try {
        await f.player('Катя');
        if ('away' in c) await f.go('guard', CLOSET);
        if ('fell' in c) await f.fell();
        assert.deepEqual(await round(f), c.order, c.what);
        assert.doesNotMatch(JSON.stringify([f.mio.snapshot, f.mio.events]), /guard|Страж|lurker|Засада|"down"/, c.what);
      } finally {
        await f.done();
      }
    }
    // before his own eyes: passed over when his page says so, as by the GM's button, and not when it does not
    for (const wounds of [true, false]) {
      const f = await fight('walls', { guard: [5, 0, 3], ...(wounds ? { wounds: true as const } : {}) });
      try {
        await f.fell();
        await f.press();
        assert.equal(goes(f.gm), wounds ? '1/rin' : '1/guard');
        assert.equal(JSON.stringify(f.mio.events).includes('"down"'), wounds);
        await f.turn(f.gm, { kind: 'at', token: 't-ilya' });
        await f.turn(f.gm, { kind: 'pass' });
        await f.turn(f.gm, { kind: 'pass' });
        assert.equal(goes(f.gm), wounds ? '1/rin' : '1/guard', 'the GM’s own');
      } finally {
        await f.done();
      }
    }
  });
});
