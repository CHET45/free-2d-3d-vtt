import { PROTOCOL } from '../shared/protocol.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import type { Character, Token } from '../shared/model.ts';
import type { CastEvent, JournalEntry } from '../shared/protocol.ts';
import { printTable } from '../shared/stable-json.ts';
import type { AbilityView, CharSheet } from '../shared/view.ts';
import { barCells, cellInfo } from '../engine/table/state/cells.ts';
import { ENERGY_WORDS } from '../engine/table/state/magic.ts';
import { cells } from '../engine/table/state/panel.ts';
import {
  connectClient, fakeClock, GM_COOKIE, makeAbility, makeChar, makeToken, manualTimers, removeScratch, scratch, startTable, writeCampaign,
} from './testkit.ts';
import type { TestClient, TestTable } from './testkit.ts';

after(removeScratch);

// Master plan H1 over real sockets: the GM, Мио (P1, Рин's owner) and Катя (P2). Мио's page reads Рин's panel from his
// own snapshot, as the bottom panel does (barCells, cells, cellInfo), and casts what its third cell holds; the cast plays
// on all three screens and is a line of each journal. Under «Стоп» the same cell is refused and nobody hears of it.

function chars(): Character[] {
  const rin = makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', abilities: ['spark'] });
  rin.bar = { rows: 1, cols: 6, cells: [{ kind: 'roll', roll: 'init' }, null, { kind: 'technique', id: 'spark' }] };
  return [rin, makeChar('kai', { kind: 'pc', unique: true, owner: 'Катя', name: 'Кай' })];
}

function tokens(): Token[] {
  return [makeToken('t-rin', 'rin', { p: [0, 0, 0] }), makeToken('t-kai', 'kai', { p: [2, 0, 0] })];
}

interface Room { t: TestTable; clock: ReturnType<typeof fakeClock>; clients: TestClient[] }

async function room(): Promise<Room> {
  const root = scratch('cast-cell-session');
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, {
    chars: chars(),
    abilities: [makeAbility('spark', { name: 'Вспышка' })],
    files: { 'tables/example.json': printTable({ scene: 'example', tokens: tokens() }) },
  });
  const clock = fakeClock();
  const t = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), clock: clock.now, timers: manualTimers() });
  return { t, clock, clients: [] };
}

async function join(r: Room, who: 'gm' | string): Promise<TestClient> {
  const c = who === 'gm'
    ? await connectClient(r.t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE })
    : await connectClient(r.t.url, { role: 'player', name: who, protocol: PROTOCOL });
  r.clients.push(c);
  return c;
}

/** What Мио's panel holds at the position `at`, read off his snapshot as the page reads it. */
function cellOf(p1: TestClient, at: number) {
  const rin = p1.snapshot.table.chars.find((c) => c.id === 'rin') as CharSheet;
  assert.equal(rin.view, 'sheet', 'Мио gets Рин\'s sheet');
  const abilities = new Map(p1.snapshot.table.abilities.map((a) => [a.id, a as AbilityView]));
  const grid = cells(barCells(rin), 6, 1);
  const c = grid[at];
  assert.equal(c.kind, 'cell');
  return cellInfo(rin, c.kind === 'cell' ? c.cell : { kind: 'technique', id: '' }, { ability: (id) => abilities.get(id), statLabels: [], magic: ENERGY_WORDS });
}

const casts = (c: TestClient): CastEvent[] => c.all('cast').map((a) => a[0] as CastEvent);
const castLines = (c: TestClient): JournalEntry[] => c.all('journal').map((a) => a[0] as JournalEntry).filter((e) => e.kind === 'cast');

describe('a technique cast from a cell of the bottom panel', () => {
  test('plays on the GM\'s, Мио\'s and Катя\'s screens and is a line of each journal', async () => {
    const r = await room();
    try {
      const gm = await join(r, 'gm');
      const p1 = await join(r, 'Мио');
      const p2 = await join(r, 'Катя');
      const info = cellOf(p1, 2);
      assert.equal(info.name, 'Вспышка');
      assert.equal(info.cast, 'spark');
      r.clock.advance(2_000);
      const ack = await p1.request('cast', { ability: info.cast, caster: 't-rin', aim: { token: 't-kai', targets: [] } });
      assert.ok(ack.ok, JSON.stringify(ack));
      await Promise.all([gm.sync(), p1.sync(), p2.sync()]);
      for (const [who, c] of [['GM', gm], ['P1', p1], ['P2', p2]] as const) {
        assert.deepEqual(casts(c).map((e) => [e.name, e.caster.token]), [['Вспышка', 't-rin']], `${who} plays the cast`);
        const lines = castLines(c);
        assert.equal(lines.length, 1, `${who} has its journal line`);
        assert.equal(lines[0].kind === 'cast' && lines[0].cast.ability, 'Вспышка');
      }
    } finally {
      for (const c of r.clients) c.close();
      await r.t.close();
    }
  });

});
