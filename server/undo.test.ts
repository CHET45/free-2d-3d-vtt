// Ctrl+Z of the GM over the wire: one order of steps of every kind, a press taken back whole, and what a player changed
// after it left as it is.

import assert from 'node:assert/strict';
import path from 'node:path';
import { after, afterEach, describe, test } from 'node:test';
import type { Condition, Id, Token } from '../shared/model.ts';
import { PROTOCOL } from '../shared/protocol.ts';
import type { Requests, UndoHead } from '../shared/protocol.ts';
import { printTable } from '../shared/stable-json.ts';
import type { CharGm, ObjectView, TokenView, TurnView } from '../shared/view.ts';
import { crate, zone } from './objects-testkit.ts';
import { tokenPatch } from './ops.ts';
import type { TableSocket } from './table-types.ts';
import { connectClient, GM_COOKIE, makeChar, makeToken, removeScratch, scratch, startTable, testHooks, writeCampaign } from './testkit.ts';
import type { TestClient, TestTable } from './testkit.ts';
import { createUndo, STEPS_KEPT } from './undo.ts';
import type { WallMap } from './walls.ts';
import { memoryWorld } from './world.ts';

const open: Array<() => Promise<void>> = [];
// a test that failed half way leaves its table to this
afterEach(async () => {
  for (const close of open.splice(0)) await close();
});
after(removeScratch);

const vit = (hp: number, hpMax = 20, hpTemp = 0) => ({ hp, hpMax, hpTemp, counters: [] });
const MAP: WallMap = { walls: [{ a: [10, 0], b: [10, 4] }, { a: [10, 4], b: [10, 6], door: 'mid' }, { a: [10, 6], b: [10, 10] }], w: 20, h: 10 };

interface Room { t: TestTable; gm: TestClient; close(): Promise<void> }
async function room(name: string, o: { map?: WallMap; tokens?: Token[]; flat?: true } = {}): Promise<Room> {
  const root = scratch(name);
  const dir = path.join(root, 'campaign');
  writeCampaign(dir, {
    chars: [
      makeChar('hero', { kind: 'pc', unique: true, owner: 'Один', name: 'Герой', vitals: vit(20) }),
      makeChar('guard', { kind: 'npc', unique: false, name: 'Страж', vitals: vit(20) }),
      makeChar('boss', { kind: 'npc', unique: true, name: 'Вожак', vitals: vit(40, 40) }),
    ],
    files: { 'tables/example.json': printTable({ scene: 'example', tokens: o.tokens ?? [
      makeToken('t-hero', 'hero', { p: [2, 0, 2] }),
      makeToken('t-a', 'guard', { p: [4, 0, 4], label: 'Страж 1', vitals: vit(20) }),
      makeToken('t-b', 'guard', { p: [6, 0, 4], label: 'Страж 2', vitals: vit(20, 20, 3) }),
      makeToken('t-boss', 'boss', { p: [6, 0, 8] }),
    ] }) },
  });
  const t = await startTable({ campaignDir: dir, stateDir: path.join(root, 'state'), chronicle: false, ...(o.map ? { map: o.map } : {}), ...(o.map || o.flat ? { sceneKind: '2d' as const } : {}) });
  const gm = await master(t);
  open.push(() => t.close());
  return { t, gm, close: async () => { gm.close(); await t.close(); } };
}
const master = (t: TestTable) => connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
const join = (t: TestTable, name: string) => connectClient(t.url, { role: 'player', name, protocol: PROTOCOL });

async function ok<E extends keyof Requests>(c: TestClient, event: E, req: Requests[E]['req'], step?: string): Promise<Requests[E]['res']> {
  const r = await c.request(event, step === undefined ? req : { ...req, step });
  assert.equal(r.ok, true, `${event}: ${JSON.stringify(r)}`);
  return r as Requests[E]['res'];
}
/** What the GM's page shows as the next steps. */
async function head(gm: TestClient): Promise<UndoHead> {
  await gm.sync();
  return gm.all('undo').at(-1)![0] as UndoHead;
}
async function press(gm: TestClient, again = false): Promise<Requests['undo:step']['res']> {
  const top = (await head(gm))[again ? 'again' : 'back'];
  assert.ok(top, 'nothing to take back');
  return ok(gm, 'undo:step', { n: top.n, ...(again ? { again } : {}) });
}
/** The table as a page that comes now gets it. */
async function look(t: TestTable) {
  const c = await master(t);
  c.close();
  const tokens = new Map<Id, TokenView>(c.snapshot.table.tokens.map((x) => [x.id, x]));
  return { tokens, hp: (id: Id) => tokens.get(id)?.vitals?.hp, sheet: (id: Id) => c.snapshot.table.chars.find((x) => x.id === id) as CharGm, turn: c.snapshot.table.turn, s: c.snapshot };
}
const hurt = (gm: TestClient, token: Id, hp: number, step?: string) => ok(gm, 'token:patch', { id: token, vitals: { hp } }, step);
const poisoned = (left: number, of = left): Condition => ({ id: 'poisoned', n: null, rounds: { left, of } });

describe('a step of the GM taken back', () => {
  test('«Урон всем», a request for each, goes back whole by one press and comes again by another', async () => {
    const { t, gm, close } = await room('undo-group');
    await hurt(gm, 't-a', 15, 's1');
    await ok(gm, 'token:patch', { id: 't-b', vitals: { hp: 18, hpTemp: 0 } }, 's1');
    await ok(gm, 'char:patch', { id: 'hero', set: { vitals: { hp: 15 } } }, 's1');
    assert.deepEqual((await head(gm)).back?.label, 'урон 5\nфигурок: 3');
    assert.deepEqual(await press(gm), { ok: true, label: 'урон 5\nфигурок: 3', done: true, left: [] });
    let now = await look(t);
    assert.deepEqual([now.hp('t-a'), now.hp('t-b'), now.tokens.get('t-b')?.vitals?.hpTemp, now.sheet('hero').vitals.hp], [20, 20, 3, 20]);
    assert.equal((await head(gm)).back, null);
    await press(gm, true);
    now = await look(t);
    assert.deepEqual([now.hp('t-a'), now.hp('t-b'), now.tokens.get('t-b')?.vitals?.hpTemp, now.sheet('hero').vitals.hp], [15, 18, 0, 15]);
    assert.equal((await head(gm)).again, null);
    await press(gm);
    assert.equal((await look(t)).hp('t-a'), 20);
    await close();
  });

  test('the name of one figurine: a player reads it with the figurine and not before, and the step gives the old one back', async () => {
    const { t, gm, close } = await room('undo-name', { tokens: [
      makeToken('t-a', 'guard', { p: [4, 0, 4], label: 'Страж 1', vitals: vit(20) }), makeToken('t-b', 'guard', { p: [6, 0, 4], label: 'Страж 2', vitals: vit(20), hidden: true }),
    ] });
    const player = await join(t, 'Один');
    await ok(gm, 'token:patch', { id: 't-b', label: 'Засада' });
    await ok(gm, 'token:patch', { id: 't-a', label: 'Часовой' });
    await player.sync();
    const heard = () => JSON.stringify([player.snapshot, player.events]);
    assert.ok(heard().includes('Часовой'));
    assert.equal(heard().includes('Засада') || heard().includes('Страж 2'), false, 'nothing of a hidden one');
    assert.equal(((await player.request('token:patch', { id: 't-a', label: 'Я' })) as { code?: string }).code, 'forbidden');
    assert.equal(((await gm.request('token:patch', { id: 't-a', label: 'ш'.repeat(41) })) as { code?: string }).code, 'bad-input');
    await ok(gm, 'token:patch', { id: 't-b', hidden: false });
    await player.sync();
    assert.ok(heard().includes('Засада'));
    assert.equal(heard().includes('Страж 2'), false, 'nor what it was called while hidden');
    await press(gm);
    assert.deepEqual((await head(gm)).back?.label, 'имя фигурки\nСтраж 1');
    await press(gm);
    assert.equal((await look(t)).tokens.get('t-a')?.label, 'Страж 1');
    await press(gm);
    assert.equal((await look(t)).tokens.get('t-b')?.label, 'Страж 2');
    player.close();
    await close();
  });

  test('hit points a player changed since get only the difference back, and one who wrote the old number back is left alone', async () => {
    const { t, gm, close } = await room('undo-player');
    const one = await join(t, 'Один');
    const hero = (hp: number, c = gm) => ok(c, 'char:patch', { id: 'hero', set: { vitals: { hp } } });
    await hero(10);
    await hero(13, one);
    assert.deepEqual((await press(gm)).left, [{ why: 'part', who: 'Герой' }]);
    assert.equal((await look(t)).sheet('hero').vitals.hp, 20, 'never over the highest');
    await hero(5);
    await hero(2, one);
    await press(gm);
    assert.equal((await look(t)).sheet('hero').vitals.hp, 17);
    await hero(9);
    await hero(17, one);
    assert.deepEqual(await press(gm), { ok: true, label: 'урон 8\nГерой', done: false, left: [] });
    assert.equal((await look(t)).sheet('hero').vitals.hp, 17);
    assert.deepEqual(await head(gm), { back: null, again: null });
    one.close();
    await close();
  });

  test('a condition put on goes; one taken off returns with the rounds that passed since, or not at all when they are over', async () => {
    const { t, gm, close } = await room('undo-conditions');
    await ok(gm, 'token:patch', { id: 't-a', conditions: [{ id: 'poisoned', set: { rounds: 3 } }] });
    assert.equal((await head(gm)).back?.label, 'состояние «Отравлен»\nСтраж 1');
    await press(gm);
    assert.equal((await look(t)).tokens.get('t-a')?.conditions, undefined);
    await press(gm, true);
    await ok(gm, 'turn:set', { op: { kind: 'queue', on: true } });
    await ok(gm, 'turn:set', { op: { kind: 'pass' } });
    await ok(gm, 'token:patch', { id: 't-a', conditions: [{ id: 'poisoned', set: null }] });
    // the round of a player's turn, which is no step of the GM's
    const one = await join(t, 'Один');
    await ok(one, 'turn:set', { op: { kind: 'done', round: 1, at: 't-hero' } });
    assert.equal((await head(gm)).back?.label, 'снято «Отравлен»\nСтраж 1');
    await press(gm);
    assert.deepEqual((await look(t)).tokens.get('t-a')?.conditions, [poisoned(2, 3)]);
    await press(gm, true);
    for (const round of [2, 3]) await ok(one, 'turn:set', { op: { kind: 'done', round, at: 't-hero' } });
    assert.deepEqual(await press(gm), { ok: true, label: 'снято «Отравлен»\nСтраж 1', done: false, left: [{ why: 'over', who: 'Страж 1' }] });
    one.close();
    await close();
  });

  test('a player who took the condition on himself anew keeps it', async () => {
    const { t, gm, close } = await room('undo-kept');
    const one = await join(t, 'Один');
    const cond = (c: TestClient, n: number) => ok(c, 'char:patch', { id: 'hero', set: { ops: [{ op: 'condition', id: 'exhaustion', set: { n } }] } });
    await cond(gm, 1);
    await cond(one, 2);
    assert.deepEqual((await press(gm)).left, [{ why: 'changed', who: 'Герой' }]);
    assert.deepEqual((await look(t)).sheet('hero').conditions, [{ id: 'exhaustion', n: 2, rounds: null }]);
    one.close();
    await close();
  });

  test('removed figures return with their place, states and turn; the others gone on, a slot is found again', async () => {
    const { t, gm, close } = await room('undo-removed');
    await ok(gm, 'token:patch', { id: 't-a', vitals: { hp: 7 }, hidden: true, conditions: [{ id: 'poisoned', set: { rounds: 3 } }] });
    await ok(gm, 'turn:set', { op: { kind: 'queue', on: true } });
    await ok(gm, 'turn:set', { op: { kind: 'join', tokens: ['t-a', 't-b', 't-boss'] } });
    for (const [token, init] of [['t-a', 15], ['t-b', 15], ['t-boss', 20], ['t-hero', 3]] as const) await ok(gm, 'turn:set', { op: { kind: 'init', token, init } });
    await ok(gm, 'turn:set', { op: { kind: 'at', token: 't-a' } });
    const before = await look(t);
    await ok(gm, 'token:remove', { ids: ['t-a', 't-boss'] });
    assert.equal((await head(gm)).back?.label, 'убрана фигурка\nфигурок: 2');
    assert.deepEqual((await press(gm)).left, []);
    let now = await look(t);
    const bare = (x: TokenView | undefined) => ({ ...x, rev: 0 });
    assert.deepEqual(bare(now.tokens.get('t-a')), bare(before.tokens.get('t-a')));
    assert.deepEqual(now.turn?.queue, before.turn?.queue);
    // the same, but the turn has gone on since: a player ended his
    await ok(gm, 'turn:set', { op: { kind: 'at', token: 't-hero' } });
    await ok(gm, 'token:remove', { ids: ['t-a'] });
    const one = await join(t, 'Один');
    await ok(one, 'turn:set', { op: { kind: 'done', round: 1, at: 't-hero' } });
    await press(gm);
    now = await look(t);
    assert.deepEqual(now.turn?.queue?.list.map((s) => s.token), ['t-boss', 't-a', 't-b', 't-hero']);
    assert.deepEqual([now.turn?.round, now.turn?.queue?.at], [2, 't-boss']);
    assert.deepEqual(now.tokens.get('t-a')?.conditions, [poisoned(2, 3)]);
    one.close();
    await close();
  });

  test('the last of the order removed on its turn: nobody goes, the next turn is a new round; the steps back give the turn back as it was', async () => {
    const { t, gm, close } = await room('undo-spent');
    const one = await join(t, 'Один');
    await ok(gm, 'turn:set', { op: { kind: 'queue', on: true } });
    await ok(gm, 'turn:set', { op: { kind: 'join', tokens: ['t-a', 't-b'] } });
    for (const [token, init] of [['t-hero', 15], ['t-a', 10], ['t-b', 5]] as const) await ok(gm, 'turn:set', { op: { kind: 'init', token, init } });
    await ok(gm, 'turn:set', { op: { kind: 'at', token: 't-b' } });
    const before = (await look(t)).turn;
    await ok(gm, 'token:remove', { ids: ['t-b'] });
    const spent = (await look(t)).turn;
    assert.deepEqual([spent?.round, spent?.queue?.at, spent?.queue?.spent], [1, null, true]);
    await one.sync();
    const his = one.all('delta').flatMap(([d]) => (d as { turn?: TurnView }).turn ?? []).at(-1)?.queue;
    assert.deepEqual([his?.at, his && 'spent' in his], [null, false]);
    await ok(gm, 'turn:set', { op: { kind: 'pass', round: 1, at: null } });
    const next = (await look(t)).turn;
    assert.deepEqual([next?.round, next?.queue?.at], [2, 't-hero']);
    await press(gm);
    assert.deepEqual((await look(t)).turn, spent);
    await press(gm);
    assert.deepEqual((await look(t)).turn, before);
    // the order changed since: the one who went comes back to his turn all the same
    await ok(gm, 'token:remove', { ids: ['t-b'] }, 'gone');
    await ok(one, 'char:patch', { id: 'hero', set: { vitals: { hp: 19 } } });
    await ok(gm, 'turn:set', { op: { kind: 'init', token: 't-a', init: 20 } });
    await press(gm);
    await press(gm);
    assert.equal((await look(t)).turn?.queue?.at, 't-b');
    one.close();
    await close();
  });

  test('what a removed figure held is in its hand again', async () => {
    const { t, gm, close } = await room('undo-hand');
    const { ids: [box] } = await ok(gm, 'object:set', { op: { kind: 'add', items: [crate('Ящик')] } });
    const given = await gm.request('object:set', { op: { kind: 'give', id: box, to: 't-a' } });
    assert.equal(given.ok, true, JSON.stringify(given));
    const carrier = async () => { const o = (await look(t)).s.table.env?.objects.find((x) => x.id === box); return o && 'carrier' in o ? o.carrier?.id : undefined; };
    assert.equal(await carrier(), 't-a');
    await ok(gm, 'token:remove', { ids: ['t-a'] });
    assert.equal(await carrier(), undefined);
    await press(gm);
    assert.equal(await carrier(), 't-a');
    await press(gm);
    assert.equal(await carrier(), undefined, 'the giving is the step before');
    await close();
  });

  test('a unique character who came back meanwhile is not doubled, and one deleted does not return; the rest of the step does', async () => {
    const { t, gm, close } = await room('undo-unique');
    await ok(gm, 'token:remove', { ids: ['t-hero', 't-a', 't-boss'] });
    const one = await join(t, 'Один');
    await ok(one, 'token:add', { char: 'hero', at: [[1, 0, 1]] });
    await ok(gm, 'char:delete', { id: 'boss' });
    const r = await press(gm);
    assert.deepEqual([r.done, r.left], [true, [{ why: 'there', who: 'Герой' }, { why: 'gone', who: 'Вожак' }]]);
    const now = await look(t);
    assert.deepEqual([...now.tokens.values()].filter((x) => x.char === 'hero').length, 1);
    assert.ok(now.tokens.has('t-a'));
    one.close();
    await close();
  });

  test('a figure put on goes again, unless somebody moved or hurt it since', async () => {
    const { t, gm, close } = await room('undo-added');
    const { ids: [id] } = await ok(gm, 'token:add', { char: 'guard', at: [[1, 0, 9]] });
    await press(gm);
    assert.equal((await look(t)).tokens.has(id), false);
    await press(gm, true);
    assert.deepEqual((await look(t)).tokens.get(id)?.p, [1, 0, 9]);
    await close();
  });

  test('an aura is a step: put on, changed and taken off, there and back', async () => {
    const { t, gm, close } = await room('undo-aura');
    const aura = async () => (await look(t)).tokens.get('t-a')?.aura;
    const [small, large] = [{ r: 5, color: '#ff8800' }, { r: 30, color: '#3366ff', gm: true as const }];
    for (const id of ['t-a', 't-b']) await ok(gm, 'token:patch', { id, aura: small }, 's1');
    assert.equal((await head(gm)).back?.label, 'аура\nфигурок: 2');
    await ok(gm, 'token:patch', { id: 't-a', aura: large }, 's2');
    await ok(gm, 'token:patch', { id: 't-a', aura: null }, 's3');
    assert.equal(await aura(), undefined);
    await press(gm);
    assert.deepEqual(await aura(), large);
    await press(gm);
    assert.deepEqual(await aura(), small);
    await press(gm);
    assert.equal(await aura(), undefined);
    await press(gm, true);
    assert.deepEqual(await aura(), small);
    await close();
  });

  test('the height of a figurine is a step: raised, changed and put down, there and back', async () => {
    const { t, gm, close } = await room('undo-height', { flat: true });
    const height = async () => (await look(t)).tokens.get('t-a')?.height;
    await ok(gm, 'token:patch', { id: 't-a', height: 30 }, 's1');
    assert.equal((await head(gm)).back?.label.startsWith('высота'), true);
    await ok(gm, 'token:patch', { id: 't-a', height: 60 }, 's2');
    await ok(gm, 'token:patch', { id: 't-a', height: 0 }, 's3');
    assert.equal(await height(), undefined);
    await press(gm);
    assert.equal(await height(), 60);
    await press(gm);
    assert.equal(await height(), 30);
    await press(gm);
    assert.equal(await height(), undefined);
    // «На этаж…» of the GM's menu: the move and the height gone with it are one press
    await ok(gm, 'token:patch', { id: 't-a', height: 30 }, 's4');
    await ok(gm, 'token:move', { id: 't-a', p: [4, 3, 4], final: true }, 's5');
    await ok(gm, 'token:patch', { id: 't-a', height: 0 }, 's5');
    const at = async () => { const x = (await look(t)).tokens.get('t-a')!; return [x.p[1], x.height]; };
    assert.deepEqual(await at(), [3, undefined]);
    await press(gm);
    assert.deepEqual(await at(), [0, 30]);
    await close();
  });

  test('the hit points of a figurine opened to the players: a step there and back', async () => {
    const { t, gm, close } = await room('undo-open-hp');
    const open = async () => (await look(t)).tokens.get('t-a')?.openHp;
    await ok(gm, 'token:patch', { id: 't-a', openHp: true }, 's1');
    assert.equal(await open(), true);
    assert.equal((await head(gm)).back?.label.startsWith('хиты для игроков'), true);
    await press(gm);
    assert.equal(await open(), undefined);
    await press(gm, true);
    assert.equal(await open(), true);
    await close();
  });

  test('the fall of a figurine told to the players: a step there and back', async () => {
    const { t, gm, close } = await room('undo-told-down');
    const told = async () => (await look(t)).tokens.get('t-a')?.toldDown;
    await ok(gm, 'token:patch', { id: 't-a', vitals: { hp: 0 } }, 's1');
    await ok(gm, 'token:patch', { id: 't-a', toldDown: true }, 's2');
    assert.equal(await told(), true);
    assert.equal((await head(gm)).back?.label.startsWith('что пал, для игроков'), true);
    await press(gm);
    assert.equal(await told(), undefined);
    await press(gm, true);
    assert.equal(await told(), true);
    await close();
  });

  test('figurines of one sheet: the one that kept the numbers open goes, they stay open; a step back gives it its own', async () => {
    const { t, gm, close } = await room('undo-open-twin');
    const char = await ok(gm, 'char:create', { kind: 'npc', name: 'Вожак', init: { unique: true } });
    const [a] = (await ok(gm, 'token:add', { char: char.id, at: [[1, 0, 1]] })).ids;
    const [b] = (await ok(gm, 'token:add', { char: char.id, at: [[3, 0, 1]] })).ids;
    assert.notEqual(a, b);
    const open = async () => { const { tokens } = await look(t); return [a, b].map((id) => tokens.get(id) && tokens.get(id)!.openHp === true); };
    await ok(gm, 'token:patch', { id: a, openHp: true }, 's1');
    assert.deepEqual(await open(), [true, false]);
    await ok(gm, 'token:remove', { ids: [a] }, 's2');
    assert.deepEqual(await open(), [undefined, true]);
    assert.match((await head(gm)).back?.label ?? '', /^убрана фигурка\nВожак/);
    await press(gm);
    assert.deepEqual(await open(), [true, false]);
    await press(gm, true);
    assert.deepEqual(await open(), [undefined, true]);
    await close();
  });

  test('a prepared encounter put down goes whole by one press and comes again by another', async () => {
    const { t, gm, close } = await room('encounter');
    const pack = await ok(gm, 'encounter:save', { name: 'Стража', tokens: ['t-a', 't-b'] });
    const figures = [30, 32].map((x) => ({ char: 'guard', p: [x, 0, 30] as [number, number, number], ry: 0, label: null }));
    const before = (await look(t)).tokens.size;
    await ok(gm, 'encounter:place', { id: pack.id, figures });
    assert.equal((await look(t)).tokens.size, before + 2);
    await press(gm);
    assert.equal((await look(t)).tokens.size, before);
    await press(gm, true);
    assert.equal((await look(t)).tokens.size, before + 2, 'and it stands there again');
    await close();
  });
  test('an encounter that comes into the order of turns goes with it by one press; the fallen come back with their places', async () => {
    const { t, gm, close } = await room('encounter-turns');
    const pack = await ok(gm, 'encounter:save', { name: 'Стража', tokens: ['t-a', 't-b'] });
    await ok(gm, 'encounter:set', { id: pack.id, turns: true });
    const figures = [30, 32].map((x) => ({ char: 'guard', p: [x, 0, 30] as [number, number, number], ry: 0, label: null }));
    const { ids } = await ok(gm, 'encounter:place', { id: pack.id, figures });
    const begun = (await look(t)).turn?.queue?.list ?? [];
    assert.deepEqual(begun.map((s) => s.token).sort(), [...ids, 't-hero'].sort());
    await press(gm);
    const gone = await look(t);
    assert.deepEqual([gone.turn?.queue, ids.some((id) => gone.tokens.has(id))], [undefined, false]);
    await press(gm, true);
    assert.deepEqual((await look(t)).turn?.queue?.list, begun);

    // «Убрать павших»: more than one request takes at once are one step still
    for (const id of ids) await ok(gm, 'token:patch', { id, vitals: { hp: 0 } });
    for (const id of ids) await ok(gm, 'token:remove', { ids: [id] }, 'press-1');
    assert.deepEqual((await look(t)).turn?.queue?.list.map((s) => s.token), ['t-hero']);
    await press(gm);
    const back = await look(t);
    // and the GM is told that the turn steps over them (`over`)
    assert.deepEqual(back.turn?.queue?.list, begun.map((s) => (ids.includes(s.token) ? { ...s, over: true } : s)));
    assert.deepEqual(ids.map((id) => back.hp(id)), [0, 0]);
    await close();
  });
  test('a drag is one step from where the hand took the figure; a player who led it on keeps it there', async () => {
    const { t, gm, close } = await room('undo-move');
    for (const x of [3, 4, 5]) gm.emit('token:move', { id: 't-hero', p: [x, 0, 2], ry: 1, final: false });
    await ok(gm, 'token:move', { id: 't-hero', p: [6, 0, 2], ry: 1, final: true });
    assert.equal((await head(gm)).back?.label, 'перемещение\nГерой');
    const one = await join(t, 'Один');
    await press(gm);
    let hero = (await look(t)).tokens.get('t-hero');
    assert.deepEqual([hero?.p, hero?.ry], [[2, 0, 2], 0]);
    await one.sync();
    assert.deepEqual((one.all('token:move').at(-1)![0] as { p: number[] }).p, [2, 0, 2], 'the pages hear of it as of any move');
    await press(gm, true);
    await ok(one, 'token:move', { id: 't-hero', p: [8, 0, 2], ry: 1, final: true });
    const r = await press(gm);
    assert.deepEqual([r.done, r.left], [false, [{ why: 'changed', who: 'Герой' }]]);
    hero = (await look(t)).tokens.get('t-hero');
    assert.deepEqual(hero?.p, [8, 0, 2]);
    assert.equal(JSON.stringify(one.events).includes('"undo"'), false, 'a player hears nothing of the steps');
    one.close();
    await close();
  });
});

describe('one order of steps', () => {
  test('hit points, an object, a round, a door, a line and the fog are taken back newest first, and done again', async () => {
    const { t, gm, close } = await room('undo-order', { map: MAP });
    const labels: string[] = [];
    const step = async () => labels.push((await head(gm)).back!.label);
    await hurt(gm, 't-a', 15);
    await step();
    const { ids: [box] } = await ok(gm, 'object:set', { op: { kind: 'add', items: [crate('Ящик')] } });
    await step();
    await ok(gm, 'turn:set', { op: { kind: 'next' } });
    await step();
    await ok(gm, 'door:set', { id: 'mid', open: true });
    await step();
    await ok(gm, 'sketch:draw', { color: 1, points: [[1, 1], [2, 2]] });
    await step();
    await ok(gm, 'mask:set', { op: { kind: 'add', action: { kind: 'stroke', mode: 'close', r: 1, points: [[5, 5]] } } });
    await step();
    assert.deepEqual(labels.map((l) => l.split('\n')[0].split(' «')[0]), ['урон 5', labels[1].split(' «')[0], 'раунд 2', 'дверь открыта', 'линия карандаша', 'мазок тумана']);
    const all = async () => {
      const x = await look(t);
      return [x.hp('t-a'), x.s.table.env?.objects.some((o) => o.id === box) ?? false, x.turn?.round ?? 1, x.s.walls?.doors.find((d) => d.id === 'mid')?.open, x.s.sketch?.length ?? 0, x.s.mask?.actions.length ?? 0];
    };
    const full = [15, true, 2, true, 1, 1];
    assert.deepEqual(await all(), full);
    const empty = [20, false, 1, false, 0, 0];
    for (let i = labels.length - 1; i >= 0; i--) {
      assert.equal((await press(gm)).label, labels[i]);
      assert.deepEqual(await all(), full.map((x, k) => (k < i ? x : empty[k])));
    }
    assert.equal((await head(gm)).back, null);
    for (let i = 0; i < labels.length; i++) assert.equal((await press(gm, true)).label, labels[i]);
    assert.deepEqual(await all(), full);
    assert.equal((await head(gm)).again, null);
    await close();
  });

  const lastingOf = (o: ObjectView | undefined) => (o !== undefined && 'traits' in o ? o.traits?.lasting ?? null : null);
  test('a zone that a round ended comes back with that round and its count, there and back again', async () => {
    const { t, gm, close } = await room('undo-zone');
    const { ids: [fog] } = await ok(gm, 'object:set', { op: { kind: 'add', items: [zone('Туман', { rounds: 1 })] } });
    await ok(gm, 'turn:set', { op: { kind: 'next' } });
    const now = async () => {
      const x = await look(t);
      return [x.turn?.round ?? 1, lastingOf(x.s.table.env?.objects.find((o) => o.id === fog))];
    };
    const there = [1, { left: 1, of: 1 }];
    const over = await now();
    assert.notDeepEqual(over, there);
    await press(gm);
    assert.deepEqual(await now(), there);
    await press(gm, true);
    assert.deepEqual(await now(), over);
    await press(gm);
    assert.deepEqual(await now(), there);
    await close();
  });

  test('«Закончить бой» is a step: the round, the order and the conditions it took off', async () => {
    const { t, gm, close } = await room('undo-end');
    await ok(gm, 'token:patch', { id: 't-a', conditions: [{ id: 'poisoned', set: { rounds: 5 } }] });
    await ok(gm, 'turn:set', { op: { kind: 'queue', on: true } });
    await ok(gm, 'turn:set', { op: { kind: 'next' } });
    const before = await look(t);
    await ok(gm, 'turn:set', { op: { kind: 'end', conditions: true } });
    assert.equal((await look(t)).tokens.get('t-a')?.conditions, undefined);
    assert.equal((await press(gm)).label, 'конец боя');
    const now = await look(t);
    assert.deepEqual(now.turn, before.turn);
    assert.deepEqual(now.tokens.get('t-a')?.conditions, before.tokens.get('t-a')?.conditions);
    // the round before it goes back too, and the condition counts with it
    assert.equal((await press(gm)).label, 'раунд 2');
    assert.deepEqual((await look(t)).tokens.get('t-a')?.conditions, [poisoned(5)]);
    await close();
  });

  test('two GM pages share the order; a press for a step no longer on top is refused; a new step ends what could be done again', async () => {
    const { t, gm, close } = await room('undo-two');
    const second = await master(t);
    await hurt(gm, 't-a', 15);
    const was = (await head(gm)).back!;
    await hurt(second, 't-b', 10);
    assert.deepEqual(await head(gm), await head(second));
    assert.deepEqual(await gm.request('undo:step', { n: was.n }), { ok: false, code: 'stale' });
    assert.equal((await press(gm)).label, 'урон 10\nСтраж 2');
    assert.ok((await head(second)).again);
    await hurt(second, 't-a', 14);
    assert.equal((await head(gm)).again, null);
    second.close();
    await close();
  });

  test('a player may not ask for it', async () => {
    const { t, gm, close } = await room('undo-forbidden');
    const one = await join(t, 'Один');
    await hurt(gm, 't-a', 15);
    const r = await one.request('undo:step', { n: (await head(gm)).back!.n });
    assert.deepEqual([r.ok, 'code' in r && r.code], [false, 'forbidden']);
    one.close();
    await close();
  });

  test('a session begun anew forgets the steps', async () => {
    const { gm, close } = await room('undo-anew');
    await hurt(gm, 't-a', 3);
    await ok(gm, 'session:control', { action: 'start', rev: gm.snapshot.playSession!.rev });
    assert.deepEqual(await head(gm), { back: null, again: null });
    await close();
  });

  test('the memory is bounded: the oldest steps are forgotten', async () => {
    const w = memoryWorld({ chars: [makeChar('guard', { unique: false })], tokens: [makeToken('t-a', 'guard', { vitals: vit(100, 100) })] });
    const opEnv = { now: () => 0, newId: () => 'x', random: () => 0, hooks: testHooks() };
    const undo = createUndo({ world: w, opEnv, drawn: () => false, door: () => null, tell() {}, dealt() {}, dealtAt: () => 0, gift() {} });
    const s = { data: { actor: { role: 'gm' } } } as unknown as TableSocket;
    for (let i = 1; i <= STEPS_KEPT + 5; i++) {
      const req = { id: 't-a', vitals: { hp: 100 - i } };
      const wrote = undo.watch(s, 'token:patch', req, null)!;
      tokenPatch(w, { role: 'gm' }, req, opEnv);
      wrote({ ok: true });
    }
    let n = 0;
    for (let top = undo.head().back; top !== null; top = undo.head().back, n++) await undo.run(s, { n: top.n }, {} as never, { durable: false, wait: null });
    assert.deepEqual([n, w.token('t-a')?.vitals?.hp], [STEPS_KEPT, 95]);
  });
});
