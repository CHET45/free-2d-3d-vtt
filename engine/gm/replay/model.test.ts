import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import type { ChronicleLine } from '../../../shared/chronicle.ts';
import type { MaskAction, SceneMask } from '../../../shared/mask.ts';
import type { Id, Vec3 } from '../../../shared/model.ts';
import { applyLine, buildReplay, clockText, shownTo, viewOf } from './model.ts';
import type { ReplayState } from './model.ts';

const read = (name: string): ChronicleLine[] =>
  fs.readFileSync(new URL(`../../../fixtures/chronicle/${name}`, import.meta.url), 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));

const present = [
  { token: 't-rin', char: 'rin', name: 'Рин', p: [3, 0, 4] as [number, number, number], ry: 0, hidden: false, label: null },
  { token: 't-statue', char: 'statue', name: 'Статуя', p: [2, 0, 2] as [number, number, number], ry: 1, hidden: false, label: null },
];

describe('an old chronicle without a snapshot', () => {
  const r = buildReplay(read('old.jsonl'), { present });

  test('its start is read off the lines: first places, hiding, hit points before their first change, the round', () => {
    assert.equal(r.start, 'inferred');
    const s = r.initial;
    assert.deepEqual(s.tokens.get('t-rin')?.p, [0, 0, 0], 'the start of its first move');
    assert.equal(s.tokens.get('t-rin')?.char, 'rin', 'the character from the table of now');
    assert.equal(s.tokens.get('t-curse')?.char, 'curse', 'the character from its removal');
    assert.deepEqual(s.tokens.get('t-curse')?.hp, { hp: 20 });
    assert.equal(s.tokens.get('t-shade')?.hidden, true, 'shown later: hidden at the start');
    assert.deepEqual(s.tokens.get('t-shade')?.p, [9, 0, 9], 'placed by its later move');
    assert.equal(s.tokens.has('t-new'), false, 'added during the session');
    assert.deepEqual(s.chars.get('rin'), { hp: 12 });
    assert.equal(s.round, 1);
    assert.equal(s.tokens.get('t-statue')?.guessed, true, 'never mentioned: where it stands now');
  });

  test('pauses are shortened, dry previews and connections are not played', () => {
    const kinds = r.events.map((e) => e.line.kind);
    assert.ok(!kinds.includes('connect') && !kinds.includes('end'));
    assert.equal(r.events.filter((e) => e.line.kind === 'cast').length, 2);
    const round = r.events.find((e) => e.line.kind === 'turn:round')!;
    const cast = r.events.find((e) => e.line.kind === 'cast')!;
    // 88.5 s of the evening between the hit point change and the round play as 3 s
    assert.equal(round.rt - cast.rt, 500 + 3000);
    assert.equal(r.duration, r.events.at(-1)!.rt);
    assert.equal(buildReplay(read('old.jsonl'), { gap: Infinity }).duration, 207000 - 100000);
  });

  test('the table at a moment: moves, hit points, the round, hiding, figurines added and removed', () => {
    const at = (n: number) => r.events.find((e) => e.line.n === n)!.rt;
    const s = r.stateAt(at(5));
    assert.deepEqual(s.tokens.get('t-rin')?.p, [3, 0, 4]);
    assert.deepEqual(s.tokens.get('t-curse')?.hp, { hp: 13 });
    assert.equal(s.round, 1);
    const later = r.stateAt(at(12));
    assert.equal(later.round, 2);
    assert.equal(later.tokens.get('t-shade')?.hidden, false);
    assert.deepEqual(later.chars.get('rin'), { hp: 9 });
    assert.equal(later.tokens.has('t-curse'), false);
    assert.equal(later.tokens.get('t-new')?.hidden, true);
    // the start is not changed by reading a later moment
    assert.deepEqual(r.stateAt(0).tokens.get('t-rin')?.p, [0, 0, 0]);
    assert.deepEqual(r.marks.rounds, [{ rt: at(6), round: 2 }]);
    assert.equal(r.marks.casts.length, 2);
    assert.deepEqual(r.scenes, [{ rt: 0, scene: 'harbour', title: 'Завод' }]);
  });

  test('the evening\'s clock of a moment runs on inside a shortened pause and stops at the next event', () => {
    const cast = r.events.find((e) => e.line.n === 5)!;
    assert.equal(r.atOf(cast.rt), 111500);
    assert.equal(r.atOf(cast.rt + 1000), 112500);
    const round = r.events.find((e) => e.line.n === 6)!;
    assert.equal(r.atOf(round.rt), 200000);
  });

  test('as a player: no hidden figurine, no cast or roll only the GM saw, only the numbers of their own sheets', () => {
    const me = { name: 'Мио', chars: new Set(['rin']) };
    const at = (n: number) => r.events.find((e) => e.line.n === n)!;
    const before = (n: number) => r.stateAt(at(n).rt - 1);
    assert.equal(shownTo(at(4), before(4), me), true);
    assert.equal(shownTo(at(5), before(5), me), false, 'the curse\'s hit points are the GM\'s');
    assert.equal(shownTo(at(9), before(9), me), true);
    assert.equal(shownTo(at(10), before(10), me), false, 'a roll for the GM');
    assert.equal(shownTo(at(11), before(11), me), false, 'added hidden');
    assert.equal(shownTo(at(13), before(13), me), false, 'a cast only the GM saw');
    assert.equal(shownTo(at(13), before(13), null), true, 'the GM saw everything');
    const seen = viewOf(r.stateAt(at(11).rt), me);
    assert.equal(seen.tokens.has('t-new'), false);
    assert.equal(seen.tokens.get('t-curse')?.hp, undefined);
    assert.ok(seen.chars.has('rin'));
    const early = viewOf(r.stateAt(0), me);
    assert.equal(early.tokens.has('t-shade'), false, 'hidden at the start');
  });
});

describe('a chronicle that starts with a snapshot', () => {
  const head = read('old.jsonl')[0];
  const lines = [
    head,
    { n: 2, at: 100000, t: '21:00:00', who: 'server', kind: 'snapshot', round: 4,
      tokens: [{ token: 't-rin', char: 'rin', name: 'Рин', p: [7, 0, 7], ry: 0.5, hidden: false, label: null },
        { token: 't-imp', char: 'imp', name: 'Бес', p: [1, 0, 1], ry: 0, hidden: true, label: 'Бес 2', hp: { hp: 5, hpMax: 5, hpTemp: 0 } }],
      chars: [{ char: 'rin', name: 'Рин', hp: 10, hpMax: 15, hpTemp: 0 }] },
    { n: 3, at: 101000, t: '21:00:01', who: 'gm', kind: 'token:move', token: 't-rin', name: 'Рин', from: [7, 0, 7], to: [8, 0, 7] },
    { n: 4, at: 102000, t: '21:00:02', who: 'gm', kind: 'vitals', char: 'imp', token: 't-imp', name: 'Бес 2', changes: [{ field: 'hp', from: 5, to: 2 }] },
  ] as ChronicleLine[];
  const r = buildReplay(lines, { present });

  test('the start is the snapshot, and only what it holds', () => {
    assert.equal(r.start, 'snapshot');
    assert.deepEqual([...r.initial.tokens.keys()], ['t-rin', 't-imp']);
    assert.deepEqual(r.initial.tokens.get('t-rin')?.p, [7, 0, 7]);
    assert.equal(r.initial.round, 4);
    assert.deepEqual(r.initial.chars.get('rin'), { hp: 10, hpMax: 15, hpTemp: 0 });
    const end = r.stateAt(r.duration);
    assert.deepEqual(end.tokens.get('t-rin')?.p, [8, 0, 7]);
    assert.deepEqual(end.tokens.get('t-imp')?.hp, { hp: 2, hpMax: 5, hpTemp: 0 });
    assert.equal(end.tokens.get('t-rin')?.ry, Math.atan2(1, 0), 'turned along its move');
  });

  test('a part on another scene empties the table until its own snapshot', () => {
    const more = [
      ...lines,
      { n: 5, at: 103000, t: '21:00:03', who: 'server', kind: 'scene:switch', to: 'example', title: 'Пример' },
      { n: 6, at: 103500, t: '21:00:03', who: 'server', kind: 'end', session: '2026-11-20-1' },
      { ...head, n: 7, at: 110000, scene: 'example', title: 'Пример', part: 2 },
      { n: 8, at: 110000, t: '21:00:10', who: 'server', kind: 'snapshot', round: 4, tokens: [{ token: 't-rin', char: 'rin', name: 'Рин', p: [0, 0, 0], ry: 0, hidden: false, label: null }], chars: [] },
    ] as ChronicleLine[];
    const two = buildReplay(more);
    const switched = two.events.find((e) => e.line.n === 7)!;
    assert.equal(two.stateAt(switched.rt - 1).scene, 'harbour');
    assert.equal(two.stateAt(two.duration).scene, 'example');
    assert.deepEqual([...two.stateAt(two.duration).tokens.keys()], ['t-rin']);
    assert.deepEqual(two.scenes.map((s) => s.scene), ['harbour', 'example']);
  });
});

test('a span of the replay reads as minutes and seconds, with hours when it is that long', () => {
  assert.equal(clockText(0), '0:00');
  assert.equal(clockText(65_400), '1:05');
  assert.equal(clockText(3_907_000), '1:05:07');
});

describe('the fog drawn by hand', () => {
  const FOG: MaskAction = { kind: 'poly', mode: 'close', points: [[15, 15], [25, 15], [25, 25], [15, 25]] };
  const FOGGED: SceneMask = { base: 'open', actions: [FOG] };
  const IN_FOG: Vec3 = [20, 0, 20];
  const NOW = Date.UTC(2026, 11, 10, 20, 0, 0);
  const line = (n: number, body: object): ChronicleLine => ({ n, at: NOW + n, t: '20:00:00', who: 'gm', ...body } as ChronicleLine);

  test('a player\'s replay leaves out somebody else\'s figurine under the fog and its moves, and keeps his own', () => {
    const s: ReplayState = {
      tokens: new Map([
        ['t-rin', { token: 't-rin', char: 'rin', name: 'Рин', p: IN_FOG, ry: 0, hidden: false, label: null }],
        ['t-shade', { token: 't-shade', char: 'shade', name: 'Тень', p: IN_FOG, ry: 0, hidden: false, label: null }],
        ['t-guard', { token: 't-guard', char: 'guard', name: 'Страж', p: [0, 0, 0], ry: 0, hidden: false, label: null }],
      ]),
      chars: new Map(), round: null, scene: 'example',
    };
    const mio = { name: 'Мио', chars: new Set<Id>(['rin']) };
    assert.deepEqual([...viewOf(s, mio).tokens.keys()].sort(), ['t-guard', 't-rin', 't-shade'], 'no fog yet');
    applyLine(s, line(1, { kind: 'mask', op: { kind: 'fill', base: FOGGED.base } }));
    applyLine(s, line(2, { kind: 'mask', op: { kind: 'add', action: FOG } }));
    assert.deepEqual([...viewOf(s, mio).tokens.keys()].sort(), ['t-guard', 't-rin']);
    assert.equal(viewOf(s, null).tokens.size, 3, 'the GM');
    const move = line(5, { kind: 'token:move', token: 't-shade', name: 'Тень', from: IN_FOG, to: [21, 0, 21] });
    assert.equal(shownTo({ i: 0, rt: 0, line: move }, s, mio), false);
    const secret = { i: 0, rt: 0, line: line(5, { kind: 'message', to: 'gm', text: 'тихо', names: ['мио'] }) };
    assert.deepEqual([shownTo(secret, s, mio), shownTo(secret, s, { ...mio, name: 'Катя' })], [true, false], 'a private line of the GM');
    applyLine(s, line(6, { kind: 'mask', op: { kind: 'fill', base: 'open' } }));
    assert.equal(viewOf(s, mio).tokens.size, 3);
  });

  test('a cast that touched the fog plays only for the owners of its figurines, as the table sent it', () => {
    const s: ReplayState = {
      tokens: new Map([
        ['t-rin', { token: 't-rin', char: 'rin', name: 'Рин', p: IN_FOG, ry: 0, hidden: false, label: null }],
        ['t-kei', { token: 't-kei', char: 'kei', name: 'Кэй', p: [0, 0, 3], ry: 0, hidden: false, label: null }],
        ['t-guard', { token: 't-guard', char: 'guard', name: 'Страж', p: [0, 0, 0], ry: 0, hidden: false, label: null }],
      ]),
      chars: new Map(), round: null, scene: 'example', mask: FOGGED,
    };
    const mio = { name: 'Мио', chars: new Set<Id>(['rin']) };
    const katya = { name: 'Катя', chars: new Set<Id>(['kei']) };
    const cast = (n: number, target: string, point: Vec3) => ({ i: 0, rt: 0, line: line(n, {
      kind: 'cast', id: `c${n}`, ability: 'ward', title: 'Оберег', caster: { token: 't-guard', name: 'Страж', p: [0, 0, 0] },
      targets: [{ token: target, name: target }], unseen: [], point, audience: 'all', dry: false, over: null,
    }) });
    const atRin = cast(1, 't-rin', IN_FOG);
    assert.deepEqual([shownTo(atRin, s, mio), shownTo(atRin, s, katya), shownTo(atRin, s, null)], [true, false, true]);
    const atKei = cast(2, 't-kei', [0, 0, 3]);
    assert.deepEqual([shownTo(atKei, s, mio), shownTo(atKei, s, katya)], [true, true], 'a cast in the open, as before');
  });
});
