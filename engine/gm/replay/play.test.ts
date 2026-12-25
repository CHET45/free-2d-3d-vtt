import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import type { ChronicleLine } from '../../../shared/chronicle.ts';
import { normalizeLook } from '../../../shared/figure.ts';
import type { Delta, Snapshot, TokenMove } from '../../../shared/protocol.ts';
import { HOOKS } from '../../../shared/schema.ts';
import { parseAbilityFile } from '../../../shared/validate.ts';
import { buildReplay } from './model.ts';
import { createPlayer } from './play.ts';

const lines = (): ChronicleLine[] =>
  fs.readFileSync(new URL('../../../fixtures/chronicle/old.jsonl', import.meta.url), 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));

const strike = parseAbilityFile(JSON.parse(fs.readFileSync(new URL('../../../fixtures/campaign/abilities/cursed-strike.json', import.meta.url), 'utf8')), 'cursed-strike', HOOKS);
assert.ok(strike.ok);

const sheet = (id: string, name: string, unique: boolean, hp: number) =>
  ({ view: 'gm', rev: 1, id, name, unique, kind: unique ? 'pc' : 'npc', owner: null, look: normalizeLook({}), vitals: { hp, hpMax: 30, hpTemp: 0, counters: [] } });

function base(): Snapshot {
  return {
    protocol: 1, now: 0, scene: 'harbour', you: { role: 'gm', name: '' }, reveals: [], props: [], settings: {}, roster: [], link: null,
    casts: [], problems: [], fxCatalog: 1, journal: [],
    table: {
      campaign: {}, abilities: [{ ...strike.ok ? strike.value : {}, view: 'gm', rev: 1, effective: 'approved' }],
      chars: [sheet('rin', 'Рин', true, 30), sheet('curse', 'Проклятье', false, 30), sheet('shade', 'Тень', true, 30)],
      tokens: [{ rev: 1, id: 't-rin', char: 'rin', p: [3, 0, 4], ry: 0, label: null, hidden: false, vitals: null }],
      turn: { round: 9 },
    },
  } as unknown as Snapshot;
}

function setup(from = lines()) {
  const sent: Array<[string, unknown]> = [];
  let clock = 1_000_000;
  const replay = buildReplay(from, { present: [{ token: 't-rin', char: 'rin', name: 'Рин', p: [3, 0, 4], ry: 0, hidden: false, label: null }] });
  const player = createPlayer({ replay, base: base(), emit: (e, v) => sent.push([e, v]), now: () => clock });
  const of = <T>(kind: string) => sent.filter(([e]) => e === kind).map(([, v]) => v as T);
  const rtOf = (n: number) => replay.events.find((e) => e.line.n === n)!.rt;
  return { sent, player, replay, of, rtOf, tick: (ms: number) => (clock += ms) };
}

describe('a replay played into a page', () => {
  test('it starts with a snapshot of the start: figurines found by name, hit points of then, the round of then', () => {
    const s = setup();
    const snap = s.of<Snapshot>('snapshot')[0];
    assert.ok(snap);
    const tokens = new Map(snap.table.tokens.map((t) => [t.id, t]));
    assert.deepEqual(tokens.get('t-rin')?.p, [0, 0, 0]);
    assert.equal(tokens.get('t-shade')?.char, 'shade', 'named only in the chronicle: found by the name of a sheet');
    assert.equal(tokens.get('t-shade')?.hidden, true);
    assert.equal(tokens.get('t-curse')?.vitals?.hp, 20, 'a template figurine\'s own hit points');
    const rin = snap.table.chars.find((c) => c.id === 'rin');
    assert.equal(rin && 'vitals' in rin ? rin.vitals.hp : null, 12);
    assert.deepEqual(snap.table.turn, { round: 1 });
    assert.deepEqual(snap.casts, []);
    assert.equal(snap.table.env, undefined, 'the things of the scene are not replayed');
    assert.deepEqual(s.player.unknown(), []);
  });

  test('playing on: a move glides, a cast plays, hit points and the round come as deltas, a roll is shown', () => {
    const s = setup();
    s.player.advance(s.rtOf(3));
    const move = s.of<TokenMove>('token:move')[0];
    assert.equal(move.id, 't-rin');
    assert.deepEqual(move.p, [3, 0, 4]);
    assert.deepEqual(move.path?.segs[0].points, [[0, 0, 0], [3, 0, 4]]);
    assert.equal(move.path?.dur, 1500, 'a burst of 5 s glides for at most 1.5 s');
    assert.equal(s.of<Delta>('delta').length, 0, 'the glide is the move; no delta moves it again');
    s.player.advance(s.rtOf(6) - s.rtOf(3), 4);
    const cast = s.of<{ targets: Array<{ token: string }>; caster: { p: number[] } }>('cast')[0];
    assert.deepEqual(cast.targets.map((t) => t.token), ['t-curse']);
    assert.deepEqual(cast.caster.p, [3, 0, 4]);
    const deltas = s.of<Delta>('delta');
    assert.ok(deltas.some((d) => d.tokens?.some((t) => t.id === 't-curse' && t.vitals?.hp === 13)));
    assert.ok(deltas.some((d) => d.turn?.round === 2));
    s.player.advance(s.replay.duration);
    assert.equal(s.of<{ total: number }>('roll')[0].total, 17);
    assert.ok(s.of<Delta>('delta').some((d) => d.gone?.tokens?.includes('t-curse')));
    assert.equal(s.player.advance(10), false, 'at the end');
  });

  test('as a player: no hidden figurine, no cast or roll only the GM saw, no hit points of another\'s sheet', () => {
    const s = setup();
    s.player.setViewer({ name: 'Мио', chars: new Set(['rin']) });
    const snap = s.of<Snapshot>('snapshot').at(-1)!;
    assert.ok(!snap.table.tokens.some((t) => t.id === 't-shade'));
    s.player.advance(s.replay.duration);
    assert.equal(s.of('roll').length, 0, 'the GM\'s roll');
    assert.equal(s.of('cast').length, 1, 'only the cast everyone saw');
    assert.ok(!s.of<Delta>('delta').some((d) => d.tokens?.some((t) => t.id === 't-new')), 'added hidden');
  });

  test('a target kept from a viewer without a character is said to be unseen only when the GM had hidden it', () => {
    const hide = { n: 3.5, at: 110500, t: '21:00:10', who: 'gm', kind: 'token:hide', token: 't-shade', name: 'Тень', hidden: true } as ChronicleLine;
    const walled = lines().flatMap((l) => (l.kind === 'cast' && l.n === 4 ? [hide, { ...l, targets: [], unseen: [{ token: 't-curse', name: 'Проклятье' }, { token: 't-shade', name: 'Тень' }] }] : [l]));
    const s = setup(walled as ChronicleLine[]);
    s.player.seek(s.rtOf(5));
    const line = s.of<Snapshot>('snapshot').at(-1)!.journal.find((j) => j.kind === 'cast');
    assert.ok(line?.kind === 'cast');
    assert.deepEqual(line.cast.targets.map((x) => x.token), ['t-curse']);
    assert.deepEqual(line.cast.gm?.unseen.map((x) => x.token), ['t-shade']);
  });

  test('a cast recorded with whom the players saw is told as the live journal told it', () => {
    // a scene without walls: the curse stands in the fog drawn by hand, and nothing flags it
    const told = (extra: object) => {
      const s = setup(lines().map((l) => (l.kind === 'cast' && l.n === 4 ? { ...l, targets: [], unseen: [{ token: 't-curse', name: 'Проклятье' }, { token: 't-shade', name: 'Тень' }], ...extra } : l)) as ChronicleLine[]);
      s.player.seek(s.rtOf(5));
      const line = s.of<Snapshot>('snapshot').at(-1)!.journal.find((j) => j.kind === 'cast');
      assert.ok(line?.kind === 'cast');
      return [line.cast.targets.map((x) => x.token), line.cast.gm?.unseen.map((x) => x.token), line.cast.gm?.missed];
    };
    assert.deepEqual(told({ seen: ['t-shade'] }), [['t-shade'], ['t-curse'], undefined]);
    assert.deepEqual(told({ seen: [], missed: true }), [[], ['t-curse', 't-shade'], true]);
  });

  test('a jump back sends the table of that moment, and a cast played again is a new event on the page', () => {
    const s = setup();
    s.player.advance(s.rtOf(4));
    const first = s.of<{ id: string }>('cast')[0].id;
    s.player.seek(s.rtOf(3));
    const snap = s.of<Snapshot>('snapshot').at(-1)!;
    assert.deepEqual(snap.table.tokens.find((t) => t.id === 't-rin')?.p, [3, 0, 4]);
    assert.equal(s.sent.filter(([e]) => e === 'cast:stop').length, 2, 'casts stop at every jump');
    s.player.advance(s.rtOf(4) - s.rtOf(3));
    const again = s.of<{ id: string }>('cast')[1].id;
    assert.notEqual(again, first);
    assert.equal(s.player.rt(), s.rtOf(4));
    assert.ok(!snap.journal.some((j) => j.kind === 'cast'), 'the journal up to the moment');
    s.player.seek(s.rtOf(5));
    assert.ok(s.of<Snapshot>('snapshot').at(-1)!.journal.some((j) => j.kind === 'cast'));
  });
});
