// Two hands on one number: hit points, temporary hit points and counters changed by steps from what each page saw.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, afterEach, beforeEach, test } from 'node:test';
import { PROTOCOL, type UndoHead } from '../shared/protocol.ts';
import { JOURNAL_FILE } from './journal-store.ts';
import { connectClient, GM_COOKIE, makeAbility, makeChar, makeToken, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import type { TestClient, TestTable } from './testkit.ts';

let t: TestTable, gm: TestClient, mio: TestClient, dir: string;
after(removeScratch);
beforeEach(async () => {
  dir = scratch('vitals');
  const vit = (hp: number, hpTemp = 0) => ({ hp, hpMax: 20, hpTemp, counters: [{ id: 'ce', name: 'ПЭ', cur: 6, max: 8, reset: 'none' as const, pinned: true }] });
  writeCampaign(path.join(dir, 'campaign'), {
    chars: [
      makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', name: 'Рин', vitals: vit(10, 3), abilities: ['strike'] }),
      makeChar('wolf', { kind: 'npc', unique: false, name: 'Волк', vitals: vit(10) }),
    ],
    abilities: [makeAbility('strike', { name: 'Удар', target: { kind: 'self' } })],
    table: { scene: 'example', tokens: [makeToken('t-rin', 'rin'), makeToken('w1', 'wolf', { vitals: vit(10) })] },
  });
  await open();
});
afterEach(shut);

async function open(scene?: string): Promise<void> {
  t = await startTable({ campaignDir: path.join(dir, 'campaign'), stateDir: path.join(dir, 'state'), ...(scene ? { scene } : {}) });
  gm = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  mio = await connectClient(t.url, { role: 'player', name: 'Мио', protocol: PROTOCOL });
}
async function shut(): Promise<void> {
  gm.close();
  mio.close();
  await t.close();
}

/** What the sheet of Рин says to the GM after all that was sent. */
async function rin(): Promise<{ hp: number; hpTemp: number; ce: number }> {
  await gm.sync();
  const c = gm.all('delta').flatMap(([d]) => (d as { chars?: Array<{ id: string; vitals: { hp: number; hpTemp: number; counters: Array<{ cur: number }> } }> }).chars ?? []).filter((x) => x.id === 'rin').at(-1)!;
  return { hp: c.vitals.hp, hpTemp: c.vitals.hpTemp, ce: c.vitals.counters[0].cur };
}

test('the GM and the player press at once, both having seen the same number: both count', async () => {
  const seen = { hp: 10, hpTemp: 3 };
  const answers = await Promise.all([
    gm.request('char:patch', { id: 'rin', set: { vitals: { hp: 8, hpTemp: 0, was: seen } } }),
    mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 9, was: { hp: 10 } } } }),
    mio.request('char:patch', { id: 'rin', set: { counters: [{ op: 'set', id: 'ce', cur: 5, was: 6 }] } }),
    gm.request('char:patch', { id: 'rin', set: { counters: [{ op: 'set', id: 'ce', cur: 3, was: 6 }] } }),
  ]);
  assert.ok(answers.every((r) => r.ok), JSON.stringify(answers));
  assert.deepEqual(await rin(), { hp: 7, hpTemp: 0, ce: 2 });
});

test('a figurine with hit points of its own; the GM takes back his own step and not the other', async () => {
  const other = await connectClient(t.url, { role: 'gm', protocol: PROTOCOL }, { cookie: GM_COOKIE });
  try {
    for (const [c, hp] of [[gm, 7], [other, 9]] as const) assert.ok((await c.request('token:patch', { id: 'w1', vitals: { hp, was: { hp: 10 } } })).ok);
    const hp = async () => {
      await gm.sync();
      return gm.all('delta').flatMap(([d]) => (d as { tokens?: Array<{ id: string; vitals: { hp: number } }> }).tokens ?? []).at(-1)!.vitals.hp;
    };
    assert.equal(await hp(), 6);
    const back = async () => {
      await gm.sync();
      const { back: top } = gm.all('undo').at(-1)![0] as UndoHead;
      assert.ok((await gm.request('undo:step', { n: top!.n })).ok);
      return top!.label;
    };
    assert.equal(await back(), 'урон 1\nВолк', 'the change as it landed');
    assert.equal(await hp(), 7);
    assert.equal(await back(), 'урон 3\nВолк');
    assert.equal(await hp(), 10);
  } finally {
    other.close();
  }
});

test('the same request again makes no second step; a page that sends no `was` sets the number as before', async () => {
  const req = { id: 'rin', set: { vitals: { hp: 9, was: { hp: 10 } } }, rid: 'page-1' };
  assert.ok((await mio.request('char:patch', req)).ok);
  assert.ok((await mio.request('char:patch', req)).ok);
  assert.equal((await rin()).hp, 9);
  assert.ok((await mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 4 } } })).ok);
  assert.equal((await rin()).hp, 4);
});

test('a step is open to the owner while the sheets are locked, and is checked as every number', async () => {
  gm.emit('settings', { lockSheets: true });
  await gm.sync();
  assert.ok((await mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 9, was: { hp: 10 } }, counters: [{ op: 'set', id: 'ce', cur: 5, was: 6 }] } })).ok);
  assert.deepEqual(await rin(), { hp: 9, hpTemp: 3, ce: 5 });
  for (const was of [5, { hp: '10' }, { hp: 1e9 }, { hpMax: 3 }]) {
    const r = await mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 9, was } } });
    assert.ok(!r.ok && r.code === 'bad-input', JSON.stringify(was));
  }
});

test('ten of damage dealt to one who had two take ten from him who was healed meanwhile', async () => {
  assert.ok((await gm.request('char:patch', { id: 'rin', set: { vitals: { hp: 2, hpTemp: 0 } } })).ok);
  assert.ok((await mio.request('char:patch', { id: 'rin', set: { vitals: { hp: 20, was: { hp: 2 } } } })).ok);
  assert.ok((await gm.request('char:patch', { id: 'rin', set: { vitals: { hp: 0, hpTemp: 0, was: { hp: 2, hpTemp: 0 }, over: { hp: -8 } } } })).ok);
  assert.equal((await rin()).hp, 10);
});

test('only what must not be done twice is remembered over a restart: a plain value and a typed text write no journal', async () => {
  const set = (rid: string, set: object) => mio.request('char:patch', { id: 'rin', set, rid });
  assert.ok((await set('plain-1', { vitals: { hp: 8 } })).ok);
  assert.ok((await set('step-1', { vitals: { hp: 7, was: { hp: 8 } } })).ok);
  assert.ok((await set('line-1', { ops: [{ op: 'add', list: 'pages', item: { id: 'pg-1', title: 'Лес', text: '' } }] })).ok);
  assert.ok((await set('text-1', { ops: [{ op: 'patch', list: 'pages', id: 'pg-1', set: { text: 'Тёмный' } }] })).ok);
  const said = { text: 'Я тут', to: 'all', rid: 'say-1' };
  assert.ok((await mio.request('say', said)).ok);
  await shut();
  const { made, lines } = JSON.parse(fs.readFileSync(path.join(dir, 'campaign', JOURNAL_FILE), 'utf8'));
  assert.deepEqual(made.map((m: string) => m.split('|')[1]), ['step-1', 'line-1', 'say-1']);
  assert.equal(lines.filter((l: { kind: string }) => l.kind === 'say').length, 1);
  await open();
  assert.ok((await mio.request('say', said)).ok);
  assert.equal(gm.all('journal').length, 0, 'the message came once');
});

test('a roll and a cast whose answers were lost with the server are not done again by the next one; a preview is', async () => {
  const roll = { formula: '1d20', label: 'Меч', vis: 'all', from: { kind: 'free', ref: '' }, rid: 'roll-1' };
  assert.ok((await mio.request('roll', roll)).ok);
  const cast = { ability: 'strike', caster: 't-rin', aim: { token: null, point: null, targets: [], dest: null }, rid: 'cast-1' };
  assert.ok((await mio.request('cast', cast)).ok);
  assert.ok((await gm.request('cast', { ...cast, dry: true, rid: 'dry-1' })).ok);
  await shut();
  const { made } = JSON.parse(fs.readFileSync(path.join(dir, 'campaign', JOURNAL_FILE), 'utf8'));
  assert.deepEqual(made.map((m: string) => m.split('|')[1]).filter((rid: string) => /^(roll|cast|dry)-/.test(rid)), ['roll-1', 'cast-1']);
  await open();
  assert.deepEqual(await mio.request('roll', roll), { ok: true }, 'done, and nothing more is known of it');
  assert.deepEqual(await mio.request('cast', cast), { ok: true });
  await gm.sync();
  assert.deepEqual([mio.all('roll:throw').length, gm.all('cast').length], [0, 0]);
});

test('a rest and a condition whose answer was lost with the server are not done again after the restart', async () => {
  assert.ok((await gm.request('char:patch', { id: 'rin', set: { ops: [{ op: 'counter', id: 'ce', reset: 'short' }] } })).ok);
  const rest = { id: 'rin', set: { ops: [{ op: 'rest', kind: 'short' }] }, rid: 'rest-1' };
  const prone = { id: 'rin', set: { ops: [{ op: 'condition', id: 'prone', set: {} }] }, rid: 'cond-1' };
  const wolf = { id: 'w1', conditions: [{ id: 'prone', set: {} }], rid: 'cond-2' };
  assert.ok((await mio.request('char:patch', rest)).ok);
  assert.equal((await rin()).ce, 8);
  assert.ok((await mio.request('char:patch', prone)).ok);
  assert.ok((await gm.request('token:patch', wolf)).ok);
  await shut();
  const { made } = JSON.parse(fs.readFileSync(path.join(dir, 'campaign', JOURNAL_FILE), 'utf8'));
  assert.deepEqual(made.map((m: string) => m.split('|')[1]), ['rest-1', 'cond-1', 'cond-2']);
  await open();
  assert.ok((await mio.request('char:patch', { id: 'rin', set: { counters: [{ op: 'set', id: 'ce', cur: 3, was: 8 }] } })).ok);
  assert.ok((await mio.request('char:patch', rest)).ok);
  assert.equal((await rin()).ce, 3, 'what was spent since stays spent');
});

for (const scene of [undefined, 'other']) {
  test(`a step made by the server before is not made again after a restart${scene ? ' with a move to another scene' : ''}, whatever others did; one it never got is`, async () => {
    const step = { id: 'rin', set: { vitals: { hp: 9, was: { hp: 10 } } } };
    assert.ok((await mio.request('char:patch', { ...step, rid: 'page-1' })).ok);
    await shut();
    await open(scene);
    // another hand takes three before the page is back; the page has lost the answer and says it all again
    assert.ok((await gm.request('char:patch', { id: 'rin', set: { vitals: { hp: 6, was: { hp: 9 } } } })).ok);
    assert.ok((await mio.request('char:patch', { ...step, rid: 'page-1' })).ok);
    assert.equal((await rin()).hp, 6);
    assert.ok((await mio.request('char:patch', { ...step, rid: 'page-2' })).ok);
    assert.equal((await rin()).hp, 5);
    // the id is the sender's own
    assert.ok((await gm.request('char:patch', { ...step, rid: 'page-1' })).ok);
    assert.equal((await rin()).hp, 4);
  });
}
